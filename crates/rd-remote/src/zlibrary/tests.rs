use super::{
    Account, Client, DEFAULT_MIRROR, Error, Format, Reference, RemoteData, Search, Session, decode,
    download_target, mirror_origin, transport,
};
use axum::{
    Json, Router,
    body::to_bytes,
    extract::Request,
    http::StatusCode,
    response::{IntoResponse, Response},
    routing::any,
    serve::Listener,
};
use futures_util::TryStreamExt;
use serde_json::json;
use std::{
    io,
    net::SocketAddr,
    sync::{Arc, Mutex},
};
use tokio::{
    io::{AsyncBufReadExt, AsyncWriteExt, BufReader},
    net::{TcpListener, TcpStream},
};
use tokio_rustls::{
    TlsAcceptor,
    rustls::{self, pki_types::PrivatePkcs8KeyDer},
};

#[test]
fn validates_mirrors_acquisitions_and_proxies() {
    let origin = mirror_origin(DEFAULT_MIRROR).unwrap();
    assert_eq!(
        mirror_origin(" HTTPS://Bücher.Example./ ")
            .unwrap()
            .origin()
            .ascii_serialization(),
        "https://xn--bcher-kva.example"
    );
    for candidate in [
        "http://z-lib.gd",
        "https://z-lib.gd:443",
        "https://z-lib.gd/another",
        "https://z-lib.gd/.",
        "https://z-lib.gd?search=book",
        "https://z-lib.gd#mirror",
        "https://reader@z-lib.gd",
        "https://127.0.0.1",
        "https://127.0.0.1..",
        "https://[::1]",
        "https://nas.local",
        "https://metadata.google.internal",
        "https://printer",
        "https://bad-.example",
        "https://invalid..example",
        "https://reader.example..",
    ] {
        assert_eq!(
            mirror_origin(candidate),
            Err(Error::Destination),
            "{candidate}"
        );
    }
    for candidate in [
        "http://files.example/book.epub",
        "https://nas.local/book.epub",
    ] {
        assert_eq!(download_target(&origin, candidate), Err(Error::Destination));
    }
    assert!(download_target(&origin, "/downloads/book.epub").is_ok());
    for candidate in [
        "http://127.0.0.1:1234",
        "https://proxy.example:443",
        "socks5://proxy.example:8080",
        "socks5h://proxy.example:8080",
    ] {
        assert!(
            Client::new(DEFAULT_MIRROR, Some(candidate), None).is_ok(),
            "{candidate}"
        );
    }
    for candidate in [
        "",
        "not a URL",
        "ftp://proxy.example",
        "http://proxy.example/router",
        "http://proxy.example:0",
    ] {
        assert_eq!(
            Client::new(DEFAULT_MIRROR, Some(candidate), None).unwrap_err(),
            Error::ZLibraryProxySettings
        );
    }
}

#[test]
fn distinguishes_session_quota_and_sign_in_failures() {
    for (status, message, has_session, expected) in [
        (
            StatusCode::BAD_REQUEST,
            "Invalid credentials",
            true,
            Error::ZLibrarySession,
        ),
        (
            StatusCode::BAD_REQUEST,
            "Daily limit reached",
            true,
            Error::ZLibraryQuota,
        ),
        (
            StatusCode::BAD_REQUEST,
            "Authorization failed",
            false,
            Error::ZLibraryLogin,
        ),
        (
            StatusCode::TOO_MANY_REQUESTS,
            "Slow down",
            true,
            Error::ZLibraryRateLimit,
        ),
    ] {
        let data = json!({"success":0, "error":message}).to_string();
        assert_eq!(
            decode::<Account>(status, data.as_bytes(), has_session).err(),
            Some(expected)
        );
    }
}

struct TlsListener(TcpListener, TlsAcceptor);

impl Listener for TlsListener {
    type Io = tokio_rustls::server::TlsStream<TcpStream>;
    type Addr = SocketAddr;

    async fn accept(&mut self) -> (Self::Io, Self::Addr) {
        loop {
            let (socket, address) = self.0.accept().await.unwrap();
            if let Ok(socket) = self.1.accept(socket).await {
                return (socket, address);
            }
        }
    }

    fn local_addr(&self) -> io::Result<SocketAddr> {
        self.0.local_addr()
    }
}

async fn catalog(request: Request) -> Response {
    let (parts, body) = request.into_parts();
    let host = parts.headers.get("host").unwrap().to_str().unwrap();
    let cookie = parts.headers.get("cookie");
    let key = parts.headers.get("remix-userkey");
    if host != "reader.example" {
        assert!(cookie.is_none() && key.is_none() && parts.headers.get("remix-userid").is_none());
        return match host {
            "file.example" => (
                StatusCode::FOUND,
                [("location", "https://cdn.example/book.epub")],
            )
                .into_response(),
            "cdn.example" => {
                ([("content-type", "application/epub+zip")], "ebook fixture").into_response()
            }
            _ => StatusCode::NOT_FOUND.into_response(),
        };
    }
    assert_eq!(parts.headers["source"], "android");
    let path = parts.uri.path();
    if path == "/eapi/user/login" {
        assert!(cookie.is_none() && key.is_none());
        let body = to_bytes(body, 1024).await.unwrap();
        assert!(
            url::form_urlencoded::parse(&body)
                .any(|(name, value)| name == "email" && value == "reader@example.test")
        );
        return Json(json!({"success":1,"user":{"id":42,"remix_userkey":"fixture-session"}}))
            .into_response();
    }
    assert_eq!(key.unwrap(), "fixture-session");
    assert_eq!(
        cookie.unwrap(),
        "remix_userid=42; remix_userkey=fixture-session"
    );
    let book = json!({"id":23,"hash":"ab12cd","title":"Catalog / Example","author":"A. Reader","language":"english","extension":"EPUB","year":"2023","filesize":"512"});
    let data = match path {
        "/eapi/user/profile" => json!({"success":1,"user":{"id":"42"}}),
        "/eapi/book/search" => {
            let body = to_bytes(body, 1024).await.unwrap();
            let fields: std::collections::BTreeMap<_, _> =
                url::form_urlencoded::parse(&body).collect();
            assert_eq!(fields["message"], "Catalog Example");
            assert_eq!(fields["languages[]"], "english");
            assert_eq!(fields["extensions[]"], "epub");
            assert_eq!(fields["page"], "2");
            json!({"success":1,"books":[book.clone(),book,{"id":1,"extension":"mobi"}],"pagination":{"total_pages":3}})
        }
        "/eapi/book/23/ab12cd" => json!({"success":1,"book":book}),
        "/eapi/book/23/ab12cd/file" => {
            json!({"success":1,"file":{"downloadLink":"https://file.example/book.epub"}})
        }
        _ => return StatusCode::NOT_FOUND.into_response(),
    };
    Json(data).into_response()
}

async fn tunnel(
    socket: TcpStream,
    origin: SocketAddr,
    routes: Arc<Mutex<Vec<String>>>,
) -> io::Result<()> {
    let mut reader = BufReader::new(socket);
    let mut line = String::new();
    reader.read_line(&mut line).await?;
    let mut words = line.split_ascii_whitespace();
    assert_eq!(words.next(), Some("CONNECT"));
    let target = words.next().unwrap().to_owned();
    assert!(matches!(
        target.as_str(),
        "reader.example:443" | "file.example:443" | "cdn.example:443"
    ));
    routes.lock().unwrap().push(target);
    loop {
        line.clear();
        if reader.read_line(&mut line).await? == 0 || line == "\r\n" {
            break;
        }
    }
    let mut socket = reader.into_inner();
    let mut upstream = TcpStream::connect(origin).await?;
    socket
        .write_all(b"HTTP/1.1 200 Connection Established\r\n\r\n")
        .await?;
    tokio::io::copy_bidirectional(&mut socket, &mut upstream).await?;
    Ok(())
}

#[tokio::test]
async fn searches_and_streams_files_through_the_same_proxy_without_cdn_credentials() {
    let certified = rcgen::generate_simple_self_signed([
        "reader.example".into(),
        "file.example".into(),
        "cdn.example".into(),
    ])
    .unwrap();
    let certificate = certified.cert.der().clone();
    let key = PrivatePkcs8KeyDer::from(certified.signing_key.serialize_der());
    let tls = rustls::ServerConfig::builder_with_provider(Arc::new(
        rustls::crypto::ring::default_provider(),
    ))
    .with_safe_default_protocol_versions()
    .unwrap()
    .with_no_client_auth()
    .with_single_cert(vec![certificate.clone()], key.into())
    .unwrap();
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let address = listener.local_addr().unwrap();
    let server = tokio::spawn(async move {
        axum::serve(
            TlsListener(listener, TlsAcceptor::from(Arc::new(tls))),
            Router::new().fallback(any(catalog)),
        )
        .await
        .unwrap();
    });
    let proxy = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let proxy_url = format!("http://{}", proxy.local_addr().unwrap());
    let routes = Arc::new(Mutex::new(Vec::new()));
    let keep_routes = routes.clone();
    let proxy = tokio::spawn(async move {
        while let Ok((socket, _)) = proxy.accept().await {
            tokio::spawn(tunnel(socket, address, keep_routes.clone()));
        }
    });
    let http = transport::zlibrary_builder(Some(&proxy_url))
        .unwrap()
        .add_root_certificate(reqwest::Certificate::from_der(&certificate).unwrap())
        .build()
        .unwrap();
    let mut client = Client {
        origin: mirror_origin("https://reader.example").unwrap(),
        http,
        proxied: true,
        session: None,
    };
    let session: Session = client
        .login("reader@example.test", "fixture-passphrase")
        .await
        .unwrap();
    client.session = Some(session);
    client.check().await.unwrap();
    let page = client
        .search(&Search {
            query: "Catalog Example".into(),
            page: 2,
            language: Some("english".into()),
            format: Some(Format::Epub),
        })
        .await
        .unwrap();
    assert!(page.has_more);
    assert_eq!(page.books.len(), 1);
    let book = client
        .book(Reference::parse(&page.books[0].reference).unwrap())
        .await
        .unwrap();
    assert_eq!(book.remote_path(), "23:ab12cd/Catalog _ Example.epub");
    let mut stream = client.read(&book.remote_path()).await.unwrap();
    assert_eq!(stream.try_next().await.unwrap().unwrap(), "ebook fixture");
    assert!(stream.try_next().await.unwrap().is_none());
    let routes = routes.lock().unwrap();
    for target in ["reader.example:443", "file.example:443", "cdn.example:443"] {
        assert!(routes.iter().any(|route| route == target));
    }
    server.abort();
    proxy.abort();
}
