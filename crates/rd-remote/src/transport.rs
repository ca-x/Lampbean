//! Enforce the same destination policy on service APIs, CDN downloads and redirects.
use std::{io, net::IpAddr, sync::Arc, time::Duration};

use futures_util::StreamExt;
use http::{Method, Request, Response, StatusCode, header};
use opendal::{
    Buffer, HttpBody, HttpTransport,
    raw::{Operation, ServiceOperation},
};
use reqwest::dns::{Addrs, Name, Resolve, Resolving};
use url::{Host, Url};

use crate::Error;

pub(super) const MAX_METADATA_BYTES: u64 = 8 * 1024 * 1024;
const MAX_BOOK_BYTES: u64 = 2 * 1024 * 1024 * 1024;

#[derive(Clone, Copy)]
enum Destinations {
    Public,
    PublicAndPrivate,
    Private,
}

impl Destinations {
    fn new(allow_private: bool) -> Self {
        if allow_private {
            Self::PublicAndPrivate
        } else {
            Self::Public
        }
    }
    fn private_allowed(self) -> bool {
        !matches!(self, Self::Public)
    }
    fn public_allowed(self) -> bool {
        !matches!(self, Self::Private)
    }
}

impl Destinations {
    fn permits(self, ip: IpAddr) -> bool {
        match ip.to_canonical() {
            IpAddr::V4(ip) => {
                let [a, b, c, d] = ip.octets();
                if (a, b, c, d) == (100, 100, 100, 200) {
                    return false;
                }
                if ip.is_private() || ip.is_loopback() || (a == 100 && (64..128).contains(&b)) {
                    return self.private_allowed();
                }
                self.public_allowed()
                    && !(a == 0
                        || a >= 224
                        || ip.is_link_local()
                        || ip.is_documentation()
                        || (a, b) == (198, 18)
                        || (a, b) == (198, 19)
                        || (a, b, c) == (192, 0, 0)
                        || (a, b, c) == (192, 88, 99)
                        || (a, b, c, d) == (168, 63, 129, 16))
            }
            IpAddr::V6(ip) => {
                let [a, b, ..] = ip.segments();
                if matches!((a, b), (0xfd00, 0xec2) | (0xfd20, 0xce)) {
                    return false;
                }
                if ip.is_loopback() || ip.is_unique_local() {
                    return self.private_allowed();
                }
                // Only global unicast. Exclude transition/special prefixes that
                // can map seemingly public IPv6 destinations back to local IPv4.
                self.public_allowed()
                    && (a & 0xe000) == 0x2000
                    && !(a == 0x2001 && (b < 0x200 || b == 0xdb8))
                    && a != 0x2002
                    && !(a == 0x3fff && b < 0x1000)
            }
        }
    }

    fn check(self, url: &Url) -> Result<(), Error> {
        if !matches!(url.scheme(), "http" | "https")
            || !url.username().is_empty()
            || url.password().is_some()
            || url.fragment().is_some()
        {
            return Err(Error::Destination);
        }
        let allowed = match url.host() {
            Some(Host::Ipv4(ip)) => self.permits(ip.into()),
            Some(Host::Ipv6(ip)) => self.permits(ip.into()),
            Some(Host::Domain(name)) => {
                let name = name.trim_end_matches('.');
                !matches!(
                    name,
                    "metadata"
                        | "metadata.google.internal"
                        | "instance-data"
                        | "instance-data.ec2.internal"
                ) && (self.private_allowed()
                    || !(name == "localhost" || name.ends_with(".localhost")))
            }
            None => false,
        };
        allowed.then_some(()).ok_or(Error::Destination)
    }
}

/// Applies the shared outbound destination policy to a concrete socket address.
pub fn credentialed_destination(ip: IpAddr, allow_private: bool) -> bool {
    Destinations::new(allow_private).permits(ip)
}

impl Resolve for Destinations {
    fn resolve(&self, name: Name) -> Resolving {
        resolve(*self, name)
    }
}

fn resolve(policy: Destinations, name: Name) -> Resolving {
    Box::pin(async move {
        // Pass the validated addresses directly to the connector.
        let addresses: Vec<_> = tokio::net::lookup_host((name.as_str(), 0)).await?.collect();
        if addresses.is_empty() || addresses.iter().any(|a| !policy.permits(a.ip())) {
            return Err(
                io::Error::new(io::ErrorKind::PermissionDenied, "blocked destination").into(),
            );
        }
        Ok(Box::new(addresses.into_iter()) as Addrs)
    })
}

struct ProxyResolver(String);

impl Resolve for ProxyResolver {
    fn resolve(&self, name: Name) -> Resolving {
        let policy = if name.as_str().eq_ignore_ascii_case(&self.0) {
            Destinations::PublicAndPrivate
        } else {
            Destinations::Public
        };
        resolve(policy, name)
    }
}

fn policy_for_url(
    url: &Url,
    allow_private: bool,
    authenticated: bool,
) -> Result<Destinations, Error> {
    if authenticated && url.scheme() == "http" {
        return allow_private
            .then_some(Destinations::Private)
            .ok_or(Error::Destination);
    }
    Ok(Destinations::new(allow_private))
}

pub(super) fn validate_url(url: &Url, private: bool, authenticated: bool) -> Result<(), Error> {
    policy_for_url(url, private, authenticated)?.check(url)
}

pub(crate) fn validate_endpoint(
    value: &str,
    private: bool,
    authenticated: bool,
) -> Result<(), Error> {
    let url = Url::parse(value).map_err(|_| Error::Destination)?;
    if url.query().is_some() {
        return Err(Error::Destination);
    }
    validate_url(&url, private, authenticated)
}

pub(crate) struct Transport {
    client: reqwest::Client,
    lan_client: Option<reqwest::Client>,
    scheme: &'static str,
    download: &'static str,
    allow_private: bool,
    authenticated: bool,
}

fn network_error() -> opendal::Error {
    opendal::Error::new(
        opendal::ErrorKind::Unexpected,
        "remote HTTP request failed or was blocked",
    )
}

fn client_builder() -> reqwest::ClientBuilder {
    reqwest::Client::builder()
        .no_proxy()
        .referer(false)
        .redirect(reqwest::redirect::Policy::none())
        .connect_timeout(Duration::from_secs(10))
        .read_timeout(Duration::from_secs(30))
        .timeout(Duration::from_secs(600))
}

fn client(policy: Destinations) -> Result<reqwest::Client, Error> {
    client_builder()
        .dns_resolver(Arc::new(policy))
        .build()
        .map_err(|_| Error::Transport)
}

pub(super) fn zlibrary_builder(proxy: Option<&str>) -> Result<reqwest::ClientBuilder, Error> {
    let Some(proxy) = proxy else {
        return Ok(client_builder().dns_resolver(Arc::new(Destinations::Public)));
    };
    let proxy = Url::parse(proxy.trim()).map_err(|_| Error::ZLibraryProxySettings)?;
    let policy = Destinations::PublicAndPrivate;
    let permitted = match proxy.host() {
        Some(Host::Ipv4(ip)) => policy.permits(ip.into()),
        Some(Host::Ipv6(ip)) => policy.permits(ip.into()),
        // Use the same hostname rules as ordinary configured destinations.
        Some(Host::Domain(host)) => {
            Url::parse(&format!("http://{host}")).is_ok_and(|url| policy.check(&url).is_ok())
        }
        None => false,
    };
    if !permitted
        || !matches!(proxy.scheme(), "http" | "https" | "socks5" | "socks5h")
        || !matches!(proxy.path(), "" | "/")
        || proxy.port() == Some(0)
        || proxy.query().is_some()
        || proxy.fragment().is_some()
    {
        return Err(Error::ZLibraryProxySettings);
    }
    let host = proxy.host_str().ok_or(Error::ZLibraryProxySettings)?;
    let route = reqwest::Proxy::all(proxy.as_str()).map_err(|_| Error::ZLibraryProxySettings)?;
    Ok(client_builder()
        .dns_resolver(Arc::new(ProxyResolver(host.to_owned())))
        .proxy(route))
}

/// Builds a credentialed client bound to the same destination rules as remote shelves.
pub fn credentialed_http_client(url: &Url, allow_private: bool) -> Result<reqwest::Client, Error> {
    let policy = policy_for_url(url, allow_private, true)?;
    policy.check(url)?;
    client(policy)
}

impl Transport {
    pub(crate) fn new(
        allow_private: bool,
        authenticated: bool,
        scheme: &'static str,
        download: &'static str,
    ) -> Result<Self, Error> {
        // A separate connector guarantees an HTTP login allowed for a NAS cannot
        // reach an Internet address returned by a changing or mixed DNS answer.
        let lan_client = (allow_private && authenticated)
            .then(|| client(Destinations::Private))
            .transpose()?;
        Ok(Self {
            client: client(Destinations::new(allow_private))?,
            lan_client,
            allow_private,
            authenticated,
            scheme,
            download,
        })
    }
}

impl HttpTransport for Transport {
    async fn fetch(&self, req: Request<Buffer>) -> opendal::Result<Response<HttpBody>> {
        let (parts, body) = req.into_parts();
        let mut url = Url::parse(&parts.uri.to_string()).map_err(|_| network_error())?;
        let method = parts.method;
        let mut headers = parts.headers;
        let data = body.to_bytes();
        if parts.extensions.get::<Operation>().is_some_and(|op| {
            !matches!(
                op,
                Operation::Read | Operation::List | Operation::Stat | Operation::Info
            )
        }) {
            return Err(network_error());
        }
        if !matches!(method.as_str(), "GET" | "HEAD" | "POST" | "PROPFIND") {
            return Err(network_error());
        }
        // Some providers also label a metadata lookup as Operation::Read. Only
        // their streaming download methods may exceed the metadata page limit.
        let download = parts.extensions.get::<Operation>() == Some(&Operation::Read)
            && parts
                .extensions
                .get::<ServiceOperation>()
                .is_some_and(|op| op.0 == self.download);
        // Graph supplies absolute pagination links. Only Graph may receive this
        // bearer token; a presigned download on a CDN needs no Authorization.
        if self.scheme == "onedrive"
            && headers.contains_key(header::AUTHORIZATION)
            && !(url.scheme() == "https"
                && url.host_str() == Some("graph.microsoft.com")
                && url.port().is_none())
        {
            return Err(network_error());
        }
        for _ in 0..6 {
            let policy = policy_for_url(&url, self.allow_private, self.authenticated)
                .map_err(|_| network_error())?;
            policy.check(&url).map_err(|_| network_error())?;
            let client = if matches!(policy, Destinations::Private) {
                self.lan_client.as_ref().ok_or_else(network_error)?
            } else {
                &self.client
            };
            let response = client
                .request(method.clone(), url.clone())
                .headers(headers.clone())
                .body(data.clone())
                .send()
                .await
                .map_err(|_| network_error())?;
            let status = response.status();
            // Several backends turn a missing remote directory into an empty
            // listing. An unavailable root must not erase a persisted bookshelf.
            if status == StatusCode::NOT_FOUND
                && parts.extensions.get::<Operation>() == Some(&Operation::List)
            {
                return Err(opendal::Error::new(
                    opendal::ErrorKind::NotFound,
                    "remote folder was not found",
                ));
            }
            if matches!(
                status,
                StatusCode::MOVED_PERMANENTLY
                    | StatusCode::FOUND
                    | StatusCode::SEE_OTHER
                    | StatusCode::TEMPORARY_REDIRECT
                    | StatusCode::PERMANENT_REDIRECT
            ) {
                let location = response
                    .headers()
                    .get(header::LOCATION)
                    .and_then(|v| v.to_str().ok())
                    .ok_or_else(network_error)?;
                let next = url.join(location).map_err(|_| network_error())?;
                if url.scheme() == "https" && next.scheme() != "https" {
                    return Err(network_error());
                }
                if next.origin() != url.origin() {
                    // Signed headers, API tokens and login bodies stay at their
                    // original origin. CDN downloads need only the range, if any.
                    if !matches!(method, Method::GET | Method::HEAD) || !data.is_empty() {
                        return Err(network_error());
                    }
                    let range = headers.get(header::RANGE).cloned();
                    headers.clear();
                    if let Some(range) = range {
                        headers.insert(header::RANGE, range);
                    }
                }
                url = next;
                continue;
            }
            let limit =
                if download && matches!(status, StatusCode::OK | StatusCode::PARTIAL_CONTENT) {
                    MAX_BOOK_BYTES
                } else {
                    MAX_METADATA_BYTES
                };
            let length = if method == Method::HEAD {
                Some(0)
            } else {
                response.content_length()
            };
            if length.is_some_and(|n| n > limit) {
                return Err(network_error());
            }
            let mut builder = Response::builder()
                .status(status)
                .extension(url)
                .version(response.version());
            *builder.headers_mut().ok_or_else(network_error)? = response.headers().clone();
            let mut remaining = limit;
            let stream = response.bytes_stream().map(move |chunk| {
                let bytes = chunk.map_err(|_| network_error())?;
                remaining = remaining
                    .checked_sub(bytes.len() as u64)
                    .ok_or_else(network_error)?;
                Ok(Buffer::from(bytes))
            });
            return builder
                .body(HttpBody::new(Box::pin(stream), length))
                .map_err(|_| network_error());
        }
        Err(network_error())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[tokio::test]
    async fn resolver_checks_the_addresses_it_returns_to_the_connector() {
        let host: Name = "localhost".parse().unwrap();
        let public = Destinations::Public;
        let private = Destinations::PublicAndPrivate;
        assert!(public.resolve("localhost".parse().unwrap()).await.is_err());
        let addresses: Vec<_> = private.resolve(host).await.unwrap().collect();
        assert!(!addresses.is_empty() && addresses.iter().all(|a| a.ip().is_loopback()));
    }

    #[tokio::test]
    async fn graph_never_sends_mutations_or_bearer_tokens_to_another_origin() {
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let origin = format!("http://{}", listener.local_addr().unwrap());
        let transport = Transport::new(true, true, "onedrive", "DownloadContent").unwrap();
        let next_page = Request::get(&origin)
            .extension(Operation::List)
            .header(header::AUTHORIZATION, "Bearer test")
            .body(Buffer::new())
            .unwrap();
        let create = Request::post(origin)
            .extension(Operation::CreateDir)
            .body(Buffer::new())
            .unwrap();
        // Drop the listener only after the checks. A mistaken connection must not
        // hang the suite waiting for a server that never responds.
        let checks = async {
            assert!(transport.fetch(next_page).await.is_err());
            assert!(transport.fetch(create).await.is_err());
        };
        tokio::time::timeout(Duration::from_secs(2), checks)
            .await
            .unwrap();
        assert!(
            tokio::time::timeout(Duration::from_millis(10), listener.accept())
                .await
                .is_err()
        );
    }

    #[test]
    fn plaintext_credentials_stay_on_explicit_private_networks() {
        assert!(validate_endpoint("http://example.org", false, true).is_err());
        assert!(validate_endpoint("http://8.8.8.8", true, true).is_err());
        assert!(validate_endpoint("http://10.1.2.3", true, true).is_ok());
        assert!(validate_endpoint("http://8.8.8.8", false, false).is_ok());
        assert!(!Destinations::Private.permits("2606:4700:4700::1111".parse().unwrap()));
        assert!(Destinations::Private.permits("192.168.0.2".parse().unwrap()));
    }

    #[test]
    fn nonpublic_and_platform_addresses() {
        let shared = Destinations::Public;
        let private = Destinations::PublicAndPrivate;
        for address in [
            "169.254.169.254",
            "100.100.100.200",
            "168.63.129.16",
            "::ffff:169.254.1.1",
            "fe80::1",
            "fd00:ec2::254",
            "fd20:ce::254",
            "64:ff9b::a9fe:a9fe",
            "2002:7f00:1::",
            "192.0.0.192",
            "::",
            "0.0.0.0",
        ] {
            let ip = address.parse().unwrap();
            assert!(!shared.permits(ip) && !private.permits(ip), "{address}");
        }
        for address in [
            "127.0.0.1",
            "10.1.2.3",
            "100.64.0.1",
            "::1",
            "fd00::1",
            "::ffff:192.168.1.10",
        ] {
            let ip = address.parse().unwrap();
            assert!(!shared.permits(ip) && private.permits(ip), "{address}");
        }
        for address in ["8.8.8.8", "2606:4700:4700::1111"] {
            assert!(shared.permits(address.parse().unwrap()), "{address}");
        }
    }
}
