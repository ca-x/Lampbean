use axum::{
    Router,
    body::Body,
    extract::Request,
    http::{Response, StatusCode, header},
    routing::any,
};
use bytes::Bytes;
use futures_util::TryStreamExt;
use rd_remote::{Error, Options, RemoteData, open, providers};
use tokio::net::TcpListener;

async fn serve(app: Router) -> String {
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let address = listener.local_addr().unwrap();
    tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });
    format!("http://{address}")
}

fn options(items: &[(&str, &str)]) -> Options {
    items
        .iter()
        .map(|(k, v)| (k.to_string(), v.to_string()))
        .collect()
}

fn reply(status: StatusCode, content: impl Into<Body>) -> Response<Body> {
    Response::builder()
        .status(status)
        .body(content.into())
        .unwrap()
}

async fn bytes(shelf: &dyn RemoteData, path: &str) -> Result<Vec<u8>, Error> {
    let chunks: Vec<Bytes> = shelf.read(path).await?.try_collect().await?;
    Ok(chunks.concat())
}

fn dav_entry(path: &str, dir: bool) -> String {
    let props = if dir {
        "<resourcetype><collection/></resourcetype>"
    } else {
        "<getetag>version-one</getetag><getcontentlength>4</getcontentlength>"
    };
    format!(
        "<response><href>{path}</href><propstat><prop>{props}<getlastmodified>Sun, 01 May 2022 06:39:47 GMT</getlastmodified></prop><status>HTTP/1.1 200 OK</status></propstat></response>"
    )
}

#[tokio::test]
async fn webdav_scans_subfolders_then_downloads_without_forwarding_credentials_to_a_cdn() {
    let cdn = serve(Router::new().fallback(any(|req: Request| async move {
        assert!(req.headers().get(header::AUTHORIZATION).is_none());
        assert_eq!(req.uri().path(), "/content");
        reply(StatusCode::OK, "book")
    })))
    .await;
    let endpoint = serve(Router::new().fallback(any(move |req: Request| {
        let cdn = cdn.clone();
        async move {
            if req.headers().get(header::AUTHORIZATION).is_none() {
                return reply(StatusCode::UNAUTHORIZED, "bad credential");
            }
            let path = req.uri().path();
            if req.method() == "GET" && path == "/dav/library/fiction/work.txt" {
                return Response::builder()
                    .status(StatusCode::FOUND)
                    .header(header::LOCATION, format!("{cdn}/content"))
                    .body(Body::empty())
                    .unwrap();
            }
            assert_eq!(req.method().as_str(), "PROPFIND");
            assert_eq!(req.headers()["depth"], "1");
            let items = match path {
                "/dav/library/" => vec![
                    dav_entry(path, true),
                    dav_entry("/dav/library/fiction/", true),
                    dav_entry("/dav/library/%20notes.bin", false),
                    dav_entry("/dav/library/notes.bin%20", false),
                ],
                "/dav/library/fiction/" => vec![
                    dav_entry(path, true),
                    dav_entry("/dav/library/fiction/work.txt", false),
                ],
                _ => return reply(StatusCode::NOT_FOUND, ""),
            };
            reply(
                StatusCode::MULTI_STATUS,
                format!("<multistatus xmlns='DAV:'>{}</multistatus>", items.concat()),
            )
        }
    })))
    .await;
    let url = format!("{endpoint}/dav");
    let config = options(&[
        ("endpoint", &url),
        ("root", "/library"),
        ("token", "shelf-test"),
    ]);
    let shelf = open("webdav", &config, true).await.unwrap();
    let books = shelf.scan().await.unwrap();
    assert_eq!(books.len(), 1);
    assert_eq!(
        (&*books[0].path, books[0].size, books[0].version.as_deref()),
        ("fiction/work.txt", Some(4), Some("version-one"))
    );
    assert_eq!(
        bytes(shelf.as_ref(), &books[0].path).await.unwrap(),
        b"book"
    );
    assert_eq!(
        bytes(shelf.as_ref(), "../outside.txt").await.unwrap_err(),
        Error::Path
    );
    assert!(matches!(
        open("webdav", &config, false).await,
        Err(Error::Destination)
    ));
    let missing = open(
        "webdav",
        &options(&[
            ("endpoint", &url),
            ("token", "shelf-test"),
            ("root", "missing"),
        ]),
        true,
    )
    .await
    .unwrap();
    assert!(missing.scan().await.is_err());
}

#[tokio::test]
async fn s3_signs_with_each_owners_keys_and_explicit_anonymous_access_sends_no_credentials() {
    let endpoint = serve(Router::new().fallback(any(|req: Request| async move {
        let auth = req.headers().get(header::AUTHORIZATION).map(|v| v.to_str().unwrap());
        let bucket = req.uri().path().trim_matches('/').split('/').next().unwrap();
        match bucket {
            "private" => assert!(auth.unwrap().contains("Credential=owner-id/")),
            "public" => assert!(auth.is_none()),
            other => panic!("unexpected test bucket {other}"),
        }
        if req.uri().query().is_some_and(|q| q.contains("list-type=2")) {
            return reply(StatusCode::OK, "<ListBucketResult><IsTruncated>false</IsTruncated><Contents><Key>novel.txt</Key><LastModified>2026-01-01T00:00:00Z</LastModified><ETag>etag1</ETag><Size>4</Size></Contents></ListBucketResult>");
        }
        assert!(req.uri().path().ends_with("/novel.txt"));
        if req.method() == "HEAD" {
            return Response::builder().status(200).header(header::CONTENT_LENGTH, "4")
                .header(header::ETAG, "etag1").body(Body::empty()).unwrap();
        }
        reply(StatusCode::OK,"book")
    }))).await;
    for (bucket, credentials) in [
        (
            "private",
            options(&[
                ("access_key_id", "owner-id"),
                ("secret_access_key", "owner-secret"),
            ]),
        ),
        ("public", options(&[("skip_signature", "true")])),
    ] {
        let mut config = options(&[("bucket", bucket), ("endpoint", &endpoint)]);
        config.extend(credentials);
        let shelf = open("s3", &config, true).await.unwrap();
        let books = shelf.scan().await.unwrap();
        assert_eq!(books.len(), 1);
        assert_eq!(books[0].path, "novel.txt");
        assert_eq!(shelf.stat("novel.txt").await.unwrap(), books[0]);
        assert_eq!(books[0].size, Some(4));
        assert_eq!(bytes(shelf.as_ref(), "novel.txt").await.unwrap(), b"book");
    }
    for config in [
        options(&[("bucket", "private")]),
        options(&[("bucket", "private"), ("access_key_id", "one-key")]),
        options(&[
            ("bucket", "private"),
            ("skip_signature", "true"),
            ("profile", "default"),
        ]),
        options(&[
            ("bucket", "private"),
            ("skip_signature", "true"),
            ("disable_config_load", "false"),
        ]),
    ] {
        assert!(open("s3", &config, true).await.is_err());
    }
}

#[tokio::test]
async fn swift_uses_the_generic_adapter_for_pagination_and_read() {
    let endpoint = serve(Router::new().fallback(any(|req: Request| async move {
        assert_eq!(req.headers()["x-auth-token"], "swift-owner");
        if req.uri().path() == "/container/book.pdf" { return reply(StatusCode::OK,"book"); }
        assert_eq!(req.uri().path(), "/container/");
        let query = req.uri().query().unwrap();
        if query.contains("marker=") { return reply(StatusCode::OK, "[]"); }
        reply(StatusCode::OK,r#"[{"name":"book.pdf","bytes":4,"hash":"digest","last_modified":"2026-01-01T00:00:00","content_type":"application/pdf"}]"#)
    }))).await;
    let shelf = open(
        "swift",
        &options(&[
            ("container", "container"),
            ("endpoint", &endpoint),
            ("token", "swift-owner"),
        ]),
        true,
    )
    .await
    .unwrap();
    let books = shelf.scan().await.unwrap();
    assert_eq!(books.len(), 1);
    assert_eq!(books[0].version.as_deref(), Some("digest"));
    assert_eq!(
        bytes(shelf.as_ref(), &books[0].path).await.unwrap(),
        b"book"
    );
}

#[tokio::test]
async fn all_catalog_plugins_activate_with_their_published_fields() {
    let catalog = providers();
    for id in ["webdav", "s3", "onedrive", "swift"] {
        assert!(catalog.iter().any(|p| p.id == id));
    }
    assert!(
        !catalog
            .iter()
            .any(|p| ["memory", "fs"].contains(&p.id.as_str()))
    );
    for p in catalog {
        let mut config: Options = p
            .fields
            .iter()
            .filter(|f| f.required)
            .map(|f| {
                let value = if f.kind == "url" {
                    "https://example.org"
                } else {
                    "fixture"
                };
                (f.key.clone(), value.into())
            })
            .collect();
        if p.id == "s3" {
            config.insert("skip_signature".into(), "true".into());
        }
        let result = open(&p.id, &config, false).await;
        assert!(
            result.is_ok(),
            "{} activation failed: {:?}",
            p.id,
            result.err()
        );
    }
}

#[tokio::test]
async fn trusted_extensions_register_a_distinct_remote_data_implementation() {
    use rd_remote::{ByteStream, Field, Provider, RemoteEntry, register_provider};

    struct Channel(String);
    #[async_trait::async_trait]
    impl RemoteData for Channel {
        async fn scan(&self) -> Result<Vec<RemoteEntry>, Error> {
            Ok(vec![RemoteEntry {
                path: "edition.txt".into(),
                size: Some(self.0.len() as u64),
                version: None,
            }])
        }

        async fn read(&self, path: &str) -> Result<ByteStream, Error> {
            if path != "edition.txt" {
                return Err(Error::Missing);
            }
            let chunk = Bytes::copy_from_slice(self.0.as_bytes());
            Ok(Box::pin(futures_util::stream::once(async { Ok(chunk) })))
        }
    }

    let provider = Provider {
        id: "fixture-channel".into(),
        label: "Fixture channel".into(),
        fields: vec![Field {
            key: "edition".into(),
            label: "Edition".into(),
            kind: "text".into(),
            required: true,
            secret: false,
        }],
    };
    register_provider(provider, |options, _private| {
        Ok(Channel(options["edition"].clone()))
    })
    .unwrap();
    assert!(providers().iter().any(|p| p.id == "fixture-channel"));
    for edition in ["spring", "winter"] {
        let shelf = open("fixture-channel", &options(&[("edition", edition)]), false)
            .await
            .unwrap();
        let items = shelf.scan().await.unwrap();
        assert_eq!(
            bytes(shelf.as_ref(), &items[0].path).await.unwrap(),
            edition.as_bytes()
        );
        assert_eq!(shelf.stat("edition.txt").await, Err(Error::Unsupported));
    }
}

#[tokio::test]
async fn opds_applies_endpoint_and_catalog_traversal_limits() {
    let feed = format!(
        "<feed xmlns='http://www.w3.org/2005/Atom'>{}</feed>",
        (0..300)
            .map(|n| format!("<entry><link rel='subsection' href='/{n}'/></entry>"))
            .collect::<String>()
    );
    let endpoint = serve(Router::new().fallback(any(move || {
        let feed = feed.clone();
        async move { feed }
    })))
    .await;
    let config = options(&[("feed_url", &endpoint)]);
    assert!(matches!(
        open("opds", &config, false).await,
        Err(Error::Destination)
    ));
    let shelf = open("opds", &config, true).await.unwrap();
    assert_eq!(shelf.scan().await.unwrap_err(), Error::Limit);
    assert_eq!(
        bytes(shelf.as_ref(), "../private.txt").await.unwrap_err(),
        Error::Path
    );
}

#[tokio::test]
async fn opds_json_groups_navigation_and_acquisition_keep_stable_shelf_identity() {
    let endpoint = serve(Router::new().fallback(any(|req: Request| async move {
        let path = req.uri().path();
        if path == "/books/read" {
            assert_eq!(req.uri().query(), Some("access=fixture"));
            return reply(StatusCode::OK, "book");
        }
        assert!(req.headers()[header::ACCEPT].to_str().unwrap().contains("application/opds+json"));
        let feed = match path {
            "/catalog" => serde_json::json!({"metadata":{"title":"Library"},"navigation":[{"href":"sections/new","type":"application/opds+json","title":"New books"}]}),
            "/sections/new" => serde_json::json!({"metadata":{"title":"New"},"groups":[{"metadata":{"title":"Fiction"},"links":[{"href":"fiction","type":"application/opds+json","rel":"self"}],"publications":[]}]}),
            "/sections/fiction" => serde_json::json!({"metadata":{"title":"Fiction"},"links":[{"rel":["next"],"href":"shelf?page=2"}],"publications":[]}),
            "/sections/shelf" => serde_json::json!({"metadata":{"title":"Shelf"},"publications":[{"metadata":{"title":{"en":"Moonrise"},"identifier":"urn:isbn:fixture","modified":"2026-01-01"},"links":[
                {"href":"/books/read?access=fixture","rel":["alternate","http://opds-spec.org/acquisition/open-access"],"type":"text/plain","length":4},
                {"href":"/store","rel":"http://opds-spec.org/acquisition/buy","type":"application/pdf"},
                {"href":"/unlock","rel":"http://opds-spec.org/acquisition","properties":{"indirectAcquisition":[{"type":"application/pdf"}]},"type":"application/pdf"}
            ]}]}),
            _ => return reply(StatusCode::NOT_FOUND, ""),
        };
        reply(StatusCode::OK,feed.to_string())
    }))).await;
    let shelf = open(
        "opds",
        &options(&[("feed_url", &format!("{endpoint}/catalog"))]),
        true,
    )
    .await
    .unwrap();
    let books = shelf.scan().await.unwrap();
    assert_eq!(books.len(), 1);
    assert!(books[0].path.ends_with("/Moonrise.txt"));
    assert_eq!(books[0].size, Some(4));
    assert_eq!(books[0].version.as_deref(), Some("2026-01-01"));
    assert!(!books[0].path.contains("access"));
    assert_eq!(
        bytes(shelf.as_ref(), &books[0].path).await.unwrap(),
        b"book"
    );
}
