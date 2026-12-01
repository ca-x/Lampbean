use std::{net::IpAddr, path::PathBuf, time::Duration};

use lettre::{
    Address, AsyncSmtpTransport, AsyncTransport, Message, Tokio1Executor,
    message::{Attachment, MultiPart, SinglePart, header::ContentType},
    transport::smtp::{
        authentication::Credentials,
        client::{Tls, TlsParameters},
    },
};
use rd_store::ApiError;
use serde::{Deserialize, Serialize};
use tokio::io::AsyncReadExt;

const CONNECT_TIMEOUT: Duration = Duration::from_secs(12);
const SEND_TIMEOUT: Duration = Duration::from_secs(90);
// The Kindle email limit includes Base64 and MIME overhead.
const ATTACHMENT_LIMIT: u64 = 34 * 1024 * 1024;

#[derive(Deserialize)]
pub(super) struct Draft {
    pub revision: i64,
    recipient: String,
    sender: String,
    host: String,
    port: u16,
    #[serde(default)]
    username: String,
    password: Option<String>,
}

#[derive(Deserialize, Serialize)]
pub(super) struct Config {
    recipient: String,
    sender: String,
    host: String,
    port: u16,
    username: String,
    password: String,
}

#[derive(Serialize)]
pub(super) struct Summary<'a> {
    recipient: &'a str,
    sender: &'a str,
    host: &'a str,
    port: u16,
    username: &'a str,
    has_password: bool,
}

fn address(value: &str) -> Result<Address, ApiError> {
    value
        .parse()
        .map_err(|_| ApiError::bad("Enter a valid email address."))
}

impl Draft {
    pub(super) fn validate(self, previous: Option<Config>) -> Result<Config, ApiError> {
        let recipient = address(self.recipient.trim())?;
        if !recipient.domain().eq_ignore_ascii_case("kindle.com") {
            return Err(ApiError::bad("Enter the device’s @kindle.com address."));
        }
        let sender = address(self.sender.trim())?;
        let host = self.host.trim().trim_end_matches('.').to_ascii_lowercase();
        if host.len() > 253
            || !host.contains('.')
            || !host.split('.').all(|label| {
                !label.is_empty()
                    && label.len() <= 63
                    && !label.starts_with('-')
                    && !label.ends_with('-')
                    && label
                        .bytes()
                        .all(|b| b.is_ascii_alphanumeric() || b == b'-')
            })
            || !matches!(self.port, 465 | 587)
        {
            return Err(ApiError::bad(
                "Use an SMTP server name with TLS 465 or STARTTLS 587.",
            ));
        }
        let unchanged = previous.as_ref().is_some_and(|saved| {
            saved.host == host
                && saved.port == self.port
                && saved.sender.eq_ignore_ascii_case(sender.as_ref())
                && saved.username == self.username.trim()
        });
        let password = self
            .password
            .filter(|value| !value.is_empty())
            .or_else(|| previous.filter(|_| unchanged).map(|saved| saved.password));
        let Some(password) = password.filter(|value| value.len() <= 1024 && !value.contains('\0'))
        else {
            return Err(ApiError::bad("Enter the SMTP password or app password."));
        };
        let username = self.username.trim();
        if username.len() > 320 || username.chars().any(char::is_control) {
            return Err(ApiError::bad("Enter a valid SMTP username."));
        }
        Ok(Config {
            recipient: recipient.to_string(),
            sender: sender.to_string(),
            host,
            port: self.port,
            username: username.to_owned(),
            password,
        })
    }
}

impl Config {
    pub(super) fn summary(&self) -> Summary<'_> {
        Summary {
            recipient: &self.recipient,
            sender: &self.sender,
            host: &self.host,
            port: self.port,
            username: &self.username,
            has_password: true,
        }
    }

    async fn relay(
        &self,
        allow_private: bool,
    ) -> Result<AsyncSmtpTransport<Tokio1Executor>, ApiError> {
        let lookup = tokio::net::lookup_host((self.host.as_str(), self.port));
        let addresses = tokio::time::timeout(CONNECT_TIMEOUT, lookup)
            .await
            .map_err(|_| connection_error())?
            .map_err(|_| connection_error())?;
        let ip = addresses
            .map(|address| address.ip().to_canonical())
            .filter(|ip| rd_remote::credentialed_destination(*ip, allow_private))
            .min_by_key(|ip| ip.is_ipv6())
            .ok_or_else(|| ApiError::bad("The SMTP server address is blocked by this library."))?;
        let params =
            TlsParameters::new_rustls(self.host.clone()).map_err(|_| connection_error())?;
        let tls = if self.port == 465 {
            Tls::Wrapper(params)
        } else {
            Tls::Required(params)
        };
        Ok(self.transport(ip, self.port, tls))
    }

    fn transport(&self, ip: IpAddr, port: u16, tls: Tls) -> AsyncSmtpTransport<Tokio1Executor> {
        let user = if self.username.is_empty() {
            &self.sender
        } else {
            &self.username
        };
        // Connect to the validated address and verify TLS against the original host name.
        AsyncSmtpTransport::<Tokio1Executor>::builder_dangerous(ip.to_string())
            .port(port)
            .tls(tls)
            .timeout(Some(CONNECT_TIMEOUT))
            .credentials(Credentials::new(user.clone(), self.password.clone()))
            .build()
    }

    pub(super) async fn test(&self, allow_private: bool) -> Result<(), ApiError> {
        let relay = self.relay(allow_private).await?;
        let connected = tokio::time::timeout(CONNECT_TIMEOUT, relay.test_connection())
            .await
            .map_err(|_| connection_error())?
            .map_err(|_| connection_error())?;
        if !connected {
            return Err(connection_error());
        }
        Ok(())
    }

    fn message(&self, name: String, mime: &str, bytes: Vec<u8>) -> Result<Message, ApiError> {
        let content_type = ContentType::parse(mime).map_err(ApiError::internal)?;
        Message::builder()
            .from(address(&self.sender)?.into())
            .to(address(&self.recipient)?.into())
            .subject("Lampbean")
            .multipart(
                MultiPart::mixed()
                    .singlepart(SinglePart::plain(String::from("Sent from Lampbean.")))
                    .singlepart(Attachment::new(name).body(bytes, content_type)),
            )
            .map_err(ApiError::internal)
    }

    pub(super) async fn send(
        &self,
        allow_private: bool,
        file: PathBuf,
        name: String,
        mime: &str,
    ) -> Result<(), ApiError> {
        let input = tokio::fs::File::open(file)
            .await
            .map_err(|_| ApiError::missing())?;
        let size = input.metadata().await.map_err(ApiError::internal)?.len();
        if size == 0 || size > ATTACHMENT_LIMIT {
            return Err(ApiError::bad(
                "Kindle email accepts books up to 34 MiB in Lampbean.",
            ));
        }
        let mut bytes = Vec::with_capacity(size as usize);
        input
            .take(ATTACHMENT_LIMIT + 1)
            .read_to_end(&mut bytes)
            .await
            .map_err(ApiError::internal)?;
        if bytes.len() as u64 != size {
            return Err(ApiError::conflict(
                "The book changed before it could be sent.",
            ));
        }
        let message = self.message(name, mime, bytes)?;
        let relay = self.relay(allow_private).await?;
        tokio::time::timeout(SEND_TIMEOUT, relay.send(message))
            .await.map_err(|_| ApiError::bad("The mail server did not confirm delivery. Check Kindle before trying again."))?
            .map_err(|_| ApiError::bad("The mail server did not accept the book. Check the sender and attachment limits."))?;
        Ok(())
    }
}

fn connection_error() -> ApiError {
    ApiError::bad(
        "Could not sign in to the SMTP server. Check the address, TLS setting and app password.",
    )
}

#[cfg(test)]
mod tests {
    use super::*;
    use base64::{Engine, engine::general_purpose::STANDARD};
    use lettre::transport::smtp::client::Certificate;
    use tokio::{
        io::{AsyncBufReadExt, AsyncWriteExt, BufReader},
        net::TcpListener,
    };
    use tokio_rustls::{
        TlsAcceptor,
        rustls::{ServerConfig, crypto::ring, pki_types::PrivatePkcs8KeyDer},
    };

    fn draft() -> Draft {
        Draft {
            revision: 1,
            recipient: "reader@kindle.com".into(),
            sender: "reader@example.test".into(),
            host: "smtp.example.test".into(),
            port: 465,
            username: String::new(),
            password: Some("fixture-password".into()),
        }
    }

    #[test]
    fn settings_require_kindle_recipient_and_a_new_secret_for_a_new_relay() {
        let previous = draft().validate(None).unwrap();
        let summary = serde_json::to_value(previous.summary()).unwrap();
        assert_eq!(summary["has_password"], true);
        assert!(summary.get("password").is_none());
        let mut updated = draft();
        updated.host = "smtp.other.test".into();
        updated.password = None;
        assert!(updated.validate(Some(previous)).is_err());

        let mut wrong_recipient = draft();
        wrong_recipient.recipient = "reader@kindle.com.example".into();
        assert!(wrong_recipient.validate(None).is_err());
    }

    #[tokio::test]
    async fn verified_smtp_transport_delivers_the_attachment() {
        let config = draft().validate(None).unwrap();
        let key = rcgen::generate_simple_self_signed(vec![config.host.clone()]).unwrap();
        let cert = key.cert.der().clone();
        let server = ServerConfig::builder_with_provider(ring::default_provider().into())
            .with_safe_default_protocol_versions()
            .unwrap()
            .with_no_client_auth()
            .with_single_cert(
                vec![cert.clone()],
                PrivatePkcs8KeyDer::from(key.signing_key.serialize_der()).into(),
            )
            .unwrap();
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let socket = listener.local_addr().unwrap();
        let receiver = tokio::spawn(async move {
            let (stream, _) = listener.accept().await.unwrap();
            let mut io = BufReader::new(
                TlsAcceptor::from(Arc::new(server))
                    .accept(stream)
                    .await
                    .unwrap(),
            );
            io.get_mut()
                .write_all(b"220 smtp.example.test fixture\r\n")
                .await
                .unwrap();
            let mut line = String::new();
            let mut data = String::new();
            let mut transmitting = false;
            let mut authenticated = false;
            loop {
                line.clear();
                if io.read_line(&mut line).await.unwrap() == 0 {
                    break;
                }
                let reply: &[u8] = if transmitting {
                    if line == ".\r\n" {
                        transmitting = false;
                        b"250 queued\r\n"
                    } else {
                        data.push_str(&line);
                        continue;
                    }
                } else if line.starts_with("EHLO ") {
                    b"250-smtp.example.test\r\n250 AUTH PLAIN\r\n"
                } else if let Some(payload) = line.strip_prefix("AUTH PLAIN ") {
                    assert_eq!(
                        STANDARD.decode(payload.trim()).unwrap(),
                        b"\0reader@example.test\0fixture-password"
                    );
                    authenticated = true;
                    b"235 authenticated\r\n"
                } else if line == "DATA\r\n" {
                    assert!(authenticated);
                    transmitting = true;
                    b"354 send content\r\n"
                } else if line == "QUIT\r\n" {
                    io.get_mut().write_all(b"221 bye\r\n").await.unwrap();
                    break;
                } else {
                    assert!(
                        line.starts_with("MAIL FROM:<reader@example.test>")
                            || line.starts_with("RCPT TO:<reader@kindle.com>")
                    );
                    b"250 ok\r\n"
                };
                io.get_mut().write_all(reply).await.unwrap();
            }
            data
        });
        let trust = Certificate::from_der(cert.to_vec()).unwrap();
        let params = TlsParameters::builder(config.host.clone())
            .add_root_certificate(trust)
            .build_rustls()
            .unwrap();
        let relay = config.transport(socket.ip(), socket.port(), Tls::Wrapper(params));
        let payload = vec![0, 1, 2, 253, 254, 255];
        relay
            .send(
                config
                    .message(
                        "sample.epub".into(),
                        "application/epub+zip",
                        payload.clone(),
                    )
                    .unwrap(),
            )
            .await
            .unwrap();
        let data = tokio::time::timeout(CONNECT_TIMEOUT, receiver)
            .await
            .unwrap()
            .unwrap();
        assert!(data.contains("sample.epub"));
        assert!(data.contains("application/epub+zip"));
        assert!(data.contains(&STANDARD.encode(payload)));
    }

    #[tokio::test]
    async fn starttls_is_required_before_authentication() {
        let config = draft().validate(None).unwrap();
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let socket = listener.local_addr().unwrap();
        let receiver = tokio::spawn(async move {
            let (stream, _) = listener.accept().await.unwrap();
            let mut io = BufReader::new(stream);
            io.get_mut().write_all(b"220 fixture\r\n").await.unwrap();
            let mut line = String::new();
            io.read_line(&mut line).await.unwrap();
            assert!(line.starts_with("EHLO "));
            io.get_mut()
                .write_all(b"250-fixture\r\n250 AUTH PLAIN\r\n")
                .await
                .unwrap();
            line.clear();
            // A relay advertising AUTH without STARTTLS must not see the password.
            assert_eq!(io.read_line(&mut line).await.unwrap(), 0);
        });
        let params = TlsParameters::new_rustls(config.host.clone()).unwrap();
        let relay = config.transport(socket.ip(), socket.port(), Tls::Required(params));
        assert!(relay.test_connection().await.is_err());
        tokio::time::timeout(CONNECT_TIMEOUT, receiver)
            .await
            .unwrap()
            .unwrap();
    }

    use std::sync::Arc;
}
