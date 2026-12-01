//! Local BooxDrop discovery and streaming book upload.
use std::{
    net::{Ipv4Addr, SocketAddrV4},
    ops::RangeInclusive,
    path::PathBuf,
    time::Duration,
};

use futures_util::{StreamExt, stream};
use rd_store::ApiError;
use reqwest::{Body, Client, RequestBuilder, StatusCode, multipart};
use serde::{Deserialize, Serialize, de::DeserializeOwned};
use tokio::{fs::File, io::AsyncReadExt};
use tokio_util::io::ReaderStream;

const PORT: u16 = 8085;
const MAX_PROBES: usize = 32;
const PROBE_TIMEOUT: Duration = Duration::from_secs(2);
const UPLOAD_TIMEOUT: Duration = Duration::from_secs(300);
const MAX_REPLY: usize = 8 * 1024;

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub(super) struct Draft {
    pub(super) revision: i64,
    network: String,
    address: Option<Ipv4Addr>,
    to_library: bool,
}

#[derive(Deserialize, Serialize)]
pub(super) struct Config {
    network: String,
    address: Option<Ipv4Addr>,
    to_library: bool,
}

#[derive(Serialize)]
pub(super) struct Device {
    address: Ipv4Addr,
    model: String,
}

struct Network {
    base: u32,
    prefix: u32,
}

impl Network {
    fn parse(value: &str) -> Result<Self, ApiError> {
        let invalid = || ApiError::bad("enter a private IPv4 subnet with a prefix from /24 to /32");
        let (address, prefix) = value.trim().split_once('/').ok_or_else(invalid)?;
        let address: Ipv4Addr = address.parse().map_err(|_| invalid())?;
        let prefix: u32 = prefix
            .parse()
            .ok()
            .filter(|value| (24..=32).contains(value))
            .ok_or_else(invalid)?;
        if !address.is_private() {
            return Err(invalid());
        }
        Ok(Self {
            base: u32::from(address) & (u32::MAX << (32 - prefix)),
            prefix,
        })
    }

    fn hosts(&self) -> RangeInclusive<u32> {
        let last = self.base | ((1_u32 << (32 - self.prefix)) - 1);
        if self.prefix < 31 {
            self.base + 1..=last - 1
        } else {
            self.base..=last
        }
    }

    fn check(&self, address: Option<Ipv4Addr>) -> Result<Option<Ipv4Addr>, ApiError> {
        if address.is_some_and(|ip| !self.hosts().contains(&u32::from(ip))) {
            return Err(ApiError::bad(
                "the device address must be a host in the configured subnet",
            ));
        }
        Ok(address)
    }
}

impl Draft {
    pub(super) fn validate(self) -> Result<Config, ApiError> {
        let network = Network::parse(&self.network)?;
        Ok(Config {
            network: format!("{}/{}", Ipv4Addr::from(network.base), network.prefix),
            address: network.check(self.address)?,
            to_library: self.to_library,
        })
    }
}

impl Config {
    pub(super) async fn discover(&self, client: &Client) -> Result<Vec<Device>, ApiError> {
        let network = Network::parse(&self.network)?;
        let mut devices: Vec<_> = stream::iter(network.hosts().map(Ipv4Addr::from))
            .map(|address| async move { probe(client, SocketAddrV4::new(address, PORT)).await })
            .buffer_unordered(MAX_PROBES)
            .filter_map(std::future::ready)
            .collect()
            .await;
        devices.sort_unstable_by_key(|device| device.address);
        Ok(devices)
    }

    pub(super) async fn send(
        &self,
        client: &Client,
        file: PathBuf,
        name: String,
        mime: &str,
    ) -> Result<(), ApiError> {
        let address = Network::parse(&self.network)?
            .check(self.address)?
            .ok_or_else(|| ApiError::bad("select a Boox device before sending"))?;
        send_to(
            client,
            SocketAddrV4::new(address, PORT),
            self.to_library,
            file,
            name,
            mime,
        )
        .await
    }
}

pub(super) async fn attachment_extension<'a>(
    file: &std::path::Path,
    format: &'a str,
) -> Result<&'a str, ApiError> {
    if format != "fb2" {
        return Ok(format);
    }
    // Imports classify both plain XML and a ZIP containing one FB2 as "fb2".
    // BooxDrop recognizes .fbz for the archived original.
    let mut input = File::open(file).await.map_err(|_| ApiError::missing())?;
    let mut magic = [0; 4];
    input
        .read_exact(&mut magic)
        .await
        .map_err(ApiError::internal)?;
    Ok(if magic == *b"PK\x03\x04" {
        "fbz"
    } else {
        format
    })
}

async fn probe(client: &Client, address: SocketAddrV4) -> Option<Device> {
    tokio::time::timeout(PROBE_TIMEOUT, async {
        let base = format!("http://{address}/api");
        let greeting = read_reply(client.get(format!("{base}/ping"))).await?;
        if std::str::from_utf8(&greeting).ok()?.trim() != "ok" {
            return None;
        }
        let info: DeviceInfo = read_json(client.get(format!("{base}/device"))).await?;
        let model = info.model.trim();
        if model.is_empty() || model.len() > 128 || model.chars().any(char::is_control) {
            return None;
        }
        Some(Device {
            address: *address.ip(),
            model: model.to_owned(),
        })
    })
    .await
    .ok()
    .flatten()
}

#[derive(Deserialize)]
struct DeviceInfo {
    model: String,
}

#[derive(Deserialize)]
struct UploadReply {
    code: Option<i64>,
    successful: Option<bool>,
}

async fn send_to(
    client: &Client,
    address: SocketAddrV4,
    to_library: bool,
    file: PathBuf,
    name: String,
    mime: &str,
) -> Result<(), ApiError> {
    probe(client, address).await.ok_or_else(|| {
        ApiError::bad("could not reach the selected device; open BooxDrop and try again")
    })?;

    let file = File::open(file).await.map_err(|_| ApiError::missing())?;
    let length = file.metadata().await.map_err(ApiError::internal)?.len();
    let part =
        multipart::Part::stream_with_length(Body::wrap_stream(ReaderStream::new(file)), length)
            .file_name(name)
            .mime_str(mime)
            .map_err(ApiError::internal)?;
    let destination = if to_library { "library" } else { "storage" };
    let upload = client
        .post(format!("http://{address}/api/{destination}/upload"))
        .multipart(multipart::Form::new().part("file", part))
        .timeout(UPLOAD_TIMEOUT);
    if read_json::<UploadReply>(upload)
        .await
        .is_some_and(|result| result.code == Some(0) || result.successful == Some(true))
    {
        return Ok(());
    }
    Err(ApiError::bad(
        "BooxDrop did not confirm the upload; check the device before trying again",
    ))
}

async fn read_json<T: DeserializeOwned>(request: RequestBuilder) -> Option<T> {
    serde_json::from_slice(&read_reply(request).await?).ok()
}

async fn read_reply(request: RequestBuilder) -> Option<Vec<u8>> {
    let mut response = request.send().await.ok()?;
    if response.status() != StatusCode::OK {
        return None;
    }
    let mut bytes = Vec::new();
    while let Some(chunk) = response.chunk().await.ok()? {
        if chunk.len() > MAX_REPLY - bytes.len() {
            return None;
        }
        bytes.extend_from_slice(&chunk);
    }
    Some(bytes)
}

#[cfg(test)]
mod tests {
    use super::*;
    use axum::{
        Json, Router,
        extract::{Multipart, OriginalUri},
        routing::{get, post},
    };
    use serde_json::json;
    use std::{io::Write, net::SocketAddr};
    use tokio::{net::TcpListener, task::JoinHandle};

    fn draft(network: &str, address: Option<[u8; 4]>) -> Draft {
        Draft {
            revision: 0,
            network: network.to_owned(),
            address: address.map(Ipv4Addr::from),
            to_library: true,
        }
    }

    #[test]
    fn restricts_targets_to_hosts_in_one_private_subnet() {
        for invalid in [
            "192.168.1.0/23",
            "192.168.1.0/33",
            "::1/32",
            "10.0.0.1",
            "localhost/24",
            "127.0.0.0/24",
            "169.254.169.254/32",
            "8.8.8.8/32",
            "172.32.0.0/24",
        ] {
            assert!(draft(invalid, None).validate().is_err(), "{invalid}");
        }
        for address in [[192, 168, 1, 0], [192, 168, 1, 255], [192, 168, 2, 10]] {
            assert!(draft("192.168.1.10/24", Some(address)).validate().is_err());
        }
        let saved = draft("192.168.1.10/24", Some([192, 168, 1, 20]))
            .validate()
            .unwrap();
        assert_eq!(saved.network, "192.168.1.0/24");
        assert_eq!(Network::parse(&saved.network).unwrap().hosts().count(), 254);
        assert!(
            draft("172.16.2.2/31", Some([172, 16, 2, 3]))
                .validate()
                .is_ok()
        );
        assert!(draft("10.0.0.1/32", Some([10, 0, 0, 1])).validate().is_ok());
    }

    struct Fixture {
        endpoint: SocketAddrV4,
        process: JoinHandle<std::io::Result<()>>,
    }

    impl Fixture {
        async fn start(router: Router) -> Self {
            let listener = TcpListener::bind((Ipv4Addr::LOCALHOST, 0)).await.unwrap();
            let SocketAddr::V4(endpoint) = listener.local_addr().unwrap() else {
                panic!("expected a loopback IPv4 listener");
            };
            Self {
                endpoint,
                process: tokio::spawn(async move { axum::serve(listener, router).await }),
            }
        }
    }

    impl Drop for Fixture {
        fn drop(&mut self) {
            self.process.abort();
        }
    }

    fn client() -> Client {
        Client::builder()
            .no_proxy()
            .redirect(reqwest::redirect::Policy::none())
            .build()
            .unwrap()
    }

    async fn upload(OriginalUri(uri): OriginalUri, mut form: Multipart) -> Json<serde_json::Value> {
        let field = form.next_field().await.unwrap().unwrap();
        assert_eq!(field.name(), Some("file"));
        assert_eq!(field.file_name(), Some("小说.epub"));
        assert_eq!(field.content_type(), Some("application/epub+zip"));
        assert_eq!(field.bytes().await.unwrap().as_ref(), b"exact book bytes");
        assert!(form.next_field().await.unwrap().is_none());
        let reply = match uri.path() {
            "/api/library/upload" => json!({"code": 0}),
            "/api/storage/upload" => json!({"successful": true}),
            _ => unreachable!(),
        };
        Json(reply)
    }

    #[tokio::test]
    async fn matches_booxdrop_discovery_and_both_upload_responses() {
        let fixture = Fixture::start(
            Router::new()
                .route("/api/ping", get(|| async { " ok\n" }))
                .route(
                    "/api/device",
                    get(|| async { Json(json!({"model": "Boox Page"})) }),
                )
                .route("/api/library/upload", post(upload))
                .route("/api/storage/upload", post(upload)),
        )
        .await;
        let client = client();
        let device = probe(&client, fixture.endpoint).await.unwrap();
        assert_eq!(device.address, Ipv4Addr::LOCALHOST);
        assert_eq!(device.model, "Boox Page");
        let mut file = tempfile::NamedTempFile::new().unwrap();
        file.write_all(b"exact book bytes").unwrap();
        for to_library in [true, false] {
            send_to(
                &client,
                fixture.endpoint,
                to_library,
                file.path().to_owned(),
                "小说.epub".into(),
                "application/epub+zip",
            )
            .await
            .unwrap();
        }
    }

    #[tokio::test]
    async fn rejects_unverified_devices_and_explicit_upload_failures() {
        let malformed = Fixture::start(
            Router::new()
                .route("/api/ping", get(|| async { "ok" }))
                .route("/api/device", get(|| async { Json(json!({"model": ""})) })),
        )
        .await;
        let rejected = Fixture::start(
            Router::new()
                .route("/api/ping", get(|| async { "ok" }))
                .route(
                    "/api/device",
                    get(|| async { Json(json!({"model": "Boox"})) }),
                )
                .route(
                    "/api/library/upload",
                    post(|| async { Json(json!({"code": 2, "successful": false})) }),
                ),
        )
        .await;
        let client = client();
        assert!(probe(&client, malformed.endpoint).await.is_none());
        let file = tempfile::NamedTempFile::new().unwrap();
        for endpoint in [malformed.endpoint, rejected.endpoint] {
            assert!(
                send_to(
                    &client,
                    endpoint,
                    true,
                    file.path().to_owned(),
                    "小说.epub".into(),
                    "application/epub+zip",
                )
                .await
                .is_err()
            );
        }
    }

    #[tokio::test]
    async fn keeps_plain_and_archived_fb2_distinct_on_delivery() {
        let file = tempfile::NamedTempFile::new().unwrap();
        for (bytes, extension) in [
            (b"<FictionBook".as_slice(), "fb2"),
            (b"PK\x03\x04".as_slice(), "fbz"),
        ] {
            tokio::fs::write(file.path(), bytes).await.unwrap();
            assert_eq!(
                attachment_extension(file.path(), "fb2").await.unwrap(),
                extension
            );
        }
    }
}
