use axum::{
    Router,
    body::{Body, to_bytes},
    extract::{Request, State},
    http::{StatusCode, header},
    response::{IntoResponse, Response},
    routing::any,
};
use rd_store::{Mode, Store};
use serde_json::{Value, json};
use std::sync::{
    Arc,
    atomic::{AtomicBool, AtomicUsize, Ordering},
};
use tokio::sync::Notify;
use tower::ServiceExt;
use uuid::Uuid;

#[derive(Default)]
struct Dav {
    reads: AtomicUsize,
    edition: AtomicUsize,
    fail: AtomicBool,
    pause: AtomicBool,
    entered: Notify,
    resume: Notify,
}

async fn dav(State(fixture): State<Arc<Dav>>, req: Request) -> Response {
    if req
        .headers()
        .get(header::AUTHORIZATION)
        .and_then(|h| h.to_str().ok())
        != Some("Bearer fixture-account-secret")
    {
        return StatusCode::UNAUTHORIZED.into_response();
    }
    let number = fixture.edition.load(Ordering::SeqCst);
    let text = format!("A reading journal, edition {number}. A new day begins.");
    match (req.method().as_str(), req.uri().path()) {
        ("PROPFIND", "/books/") if !fixture.fail.load(Ordering::SeqCst) => {
            let body=format!("<multistatus xmlns='DAV:'><response><href>/books/journal.txt</href><propstat><prop>
                <resourcetype/><getetag>edition-{number}</getetag><getcontentlength>{}</getcontentlength>
                <getlastmodified>Mon, 30 Nov 2026 06:39:47 GMT</getlastmodified>
                </prop><status>HTTP/1.1 200 OK</status></propstat></response></multistatus>",text.len());
            (StatusCode::MULTI_STATUS, body).into_response()
        }
        ("GET", "/books/journal.txt") => {
            fixture.reads.fetch_add(1, Ordering::SeqCst);
            if fixture.pause.swap(false, Ordering::SeqCst) {
                fixture.entered.notify_one();
                fixture.resume.notified().await;
            }
            text.into_response()
        }
        _ => StatusCode::SERVICE_UNAVAILABLE.into_response(),
    }
}

async fn call(
    app: &Router,
    token: &str,
    method: &str,
    path: &str,
    body: Value,
) -> (StatusCode, Value) {
    let res = app
        .clone()
        .oneshot(
            Request::builder()
                .uri(format!("/api/v1{path}"))
                .method(method)
                .header(header::AUTHORIZATION, format!("Bearer {token}"))
                .header(header::CONTENT_TYPE, "application/json")
                .body(if body.is_null() {
                    Body::empty()
                } else {
                    Body::from(body.to_string())
                })
                .unwrap(),
        )
        .await
        .unwrap();
    let status = res.status();
    let bytes = to_bytes(res.into_body(), 1 << 20).await.unwrap();
    (
        status,
        serde_json::from_slice(&bytes).unwrap_or(Value::Null),
    )
}

async fn ok(app: &Router, token: &str, method: &str, path: &str, body: Value) -> Value {
    let (status, value) = call(app, token, method, path, body).await;
    assert!(status.is_success(), "{method} {path}: {status} {value}");
    value
}

async fn remote_books(app: &Router, token: &str) -> Value {
    ok(app, token, "GET", "/remote/books", Value::Null).await
}
async fn downloads(app: &Router, token: &str) -> Value {
    ok(app, token, "GET", "/remote/history", Value::Null).await
}

#[tokio::test]
async fn remote_files_become_owned_books_with_transactional_placement_and_history() {
    let fixture = Arc::new(Dav::default());
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let endpoint = format!("http://{}/books", listener.local_addr().unwrap());
    let server = Router::new().fallback(any(dav)).with_state(fixture.clone());
    let handle = tokio::spawn(async move { axum::serve(listener, server).await.unwrap() });
    let dir = tempfile::tempdir().unwrap();
    let store = Store::open(dir.path(), Mode::Local).await.unwrap();
    let (token, _) = store
        .exchange_local(store.local_token().unwrap())
        .await
        .unwrap();
    let app = rd_api::application(store.clone(), 1 << 20).await.unwrap();
    let req = json!({"name":"Home books","provider":"webdav","options":{"endpoint":endpoint,"token":"fixture-account-secret"}});
    assert!(
        !call(&app, &token, "POST", "/remote/sources", req.clone())
            .await
            .0
            .is_success()
    );
    let catalog = ok(&app, &token, "GET", "/remote/plugins", Value::Null).await;
    for id in ["s3", "webdav", "onedrive"] {
        assert!(
            catalog
                .as_array()
                .unwrap()
                .iter()
                .any(|p| p["id"] == id && p["enabled"] == false)
        );
    }
    ok(
        &app,
        &token,
        "PUT",
        "/remote/plugins/webdav",
        json!({"enabled":true}),
    )
    .await;
    let src = ok(&app, &token, "POST", "/remote/sources", req).await;
    let sources = ok(&app, &token, "GET", "/remote/sources", Value::Null).await;
    assert!(!sources.to_string().contains("fixture-account-secret"));
    assert_eq!(sources[0]["undownloaded_count"], 1);
    let ciphertext: Vec<u8> = sqlx::query_scalar("SELECT sealed FROM remote_sources")
        .fetch_one(store.pool())
        .await
        .unwrap();
    assert!(!String::from_utf8_lossy(&ciphertext).contains("fixture-account-secret"));
    let path = format!("/remote/sources/{}", src["id"].as_str().unwrap());
    let before = remote_books(&app, &token).await;
    assert_eq!(before[0]["title"], "journal");
    assert_eq!(before[0]["doc_id"], Value::Null);
    let file = format!(
        "/remote/books/{}/download",
        before[0]["id"].as_str().unwrap()
    );
    let folder = ok(
        &app,
        &token,
        "POST",
        "/folders",
        json!({"name":"Book club"}),
    )
    .await;
    assert!(
        !call(&app, &token, "POST", &file, json!({}))
            .await
            .0
            .is_success()
    );
    assert_eq!(
        call(
            &app,
            &token,
            "POST",
            &file,
            json!({"folder_id":"not-an-owned-folder"})
        )
        .await
        .0,
        StatusCode::NOT_FOUND
    );
    assert_eq!(fixture.reads.load(Ordering::SeqCst), 0);
    let destination = json!({"folder_id":folder["id"],"request_id":Uuid::new_v4()});
    let doc = ok(&app, &token, "POST", &file, destination.clone()).await;
    assert_eq!(doc["folder_id"], folder["id"]);
    assert_eq!(doc["cloud_downloaded"], true);
    assert_eq!(
        doc,
        ok(&app, &token, "POST", &file, destination.clone()).await
    );
    assert_eq!(fixture.reads.load(Ordering::SeqCst), 1);
    assert_eq!(
        ok(&app, &token, "GET", "/remote/sources", Value::Null).await[0]["undownloaded_count"],
        0
    );
    assert_eq!(remote_books(&app, &token).await[0]["doc_id"], doc["id"]);
    assert_eq!(downloads(&app, &token).await[0]["folder_name"], "Book club");
    assert_eq!(
        call(&app, &token, "POST", &file, json!({"folder_id":null}))
            .await
            .0,
        StatusCode::CONFLICT
    );
    let docpath = format!("/docs/{}", doc["id"].as_str().unwrap());
    ok(&app, &token, "DELETE", &docpath, Value::Null).await;
    assert!(remote_books(&app, &token).await[0]["doc_id"].is_null());
    assert!(downloads(&app, &token).await[0]["doc_id"].is_null());
    ok(
        &app,
        &token,
        "POST",
        &format!("/trash/{}/restore", doc["id"].as_str().unwrap()),
        Value::Null,
    )
    .await;
    assert_eq!(remote_books(&app, &token).await[0]["doc_id"], doc["id"]);
    // A second application reads the same encrypted credentials and sync receipt.
    let reopened = rd_api::application(store.clone(), 1 << 20).await.unwrap();
    let again = json!({"folder_id":null,"redownload":true,"request_id":Uuid::new_v4()});
    let same = ok(&reopened, &token, "POST", &file, again.clone()).await;
    assert_eq!(same["id"], doc["id"]);
    assert!(same["folder_id"].is_null());
    assert_eq!(fixture.reads.load(Ordering::SeqCst), 2);
    assert_eq!(
        ok(&app, &token, "POST", &file, again.clone()).await["id"],
        doc["id"]
    );
    assert_eq!(downloads(&app, &token).await.as_array().unwrap().len(), 2);
    // A changed edition becomes a new document; the previous edition and its annotations remain accessible.
    fixture.edition.store(2, Ordering::SeqCst);
    let updated = ok(
        &app,
        &token,
        "POST",
        &file,
        json!({"folder_id":folder["id"],"redownload":true}),
    )
    .await;
    assert_ne!(updated["id"], doc["id"]);
    assert_eq!(remote_books(&app, &token).await[0]["doc_id"], updated["id"]);
    assert_eq!(
        ok(&app, &token, "GET", &docpath, Value::Null).await["id"],
        doc["id"]
    );
    fixture.fail.store(true, Ordering::SeqCst);
    assert!(
        !call(&app, &token, "POST", &format!("{path}/sync"), Value::Null)
            .await
            .0
            .is_success()
    );
    assert_eq!(remote_books(&app, &token).await[0]["id"], before[0]["id"]);
    fixture.fail.store(false, Ordering::SeqCst);
    ok(&app, &token, "POST", &format!("{path}/sync"), Value::Null).await;
    // A late response cannot recreate a copy after its plugin has been disabled and re-enabled.
    fixture.pause.store(true, Ordering::SeqCst);
    let work = tokio::spawn({
        let app = app.clone();
        let token = token.clone();
        let file = file.clone();
        async move {
            call(
                &app,
                &token,
                "POST",
                &file,
                json!({"folder_id":null,"redownload":true}),
            )
            .await
        }
    });
    tokio::time::timeout(
        std::time::Duration::from_secs(5),
        fixture.entered.notified(),
    )
    .await
    .unwrap();
    ok(
        &app,
        &token,
        "PUT",
        "/remote/plugins/webdav",
        json!({"enabled":false}),
    )
    .await;
    assert_eq!(remote_books(&app, &token).await, json!([]));
    ok(
        &app,
        &token,
        "PUT",
        "/remote/plugins/webdav",
        json!({"enabled":true}),
    )
    .await;
    fixture.resume.notify_one();
    assert_eq!(work.await.unwrap().0, StatusCode::CONFLICT);
    assert_eq!(downloads(&app, &token).await.as_array().unwrap().len(), 3);
    let updated_path = format!("/docs/{}", updated["id"].as_str().unwrap());
    ok(&app, &token, "DELETE", &updated_path, Value::Null).await;
    ok(
        &app,
        &token,
        "DELETE",
        "/trash",
        json!({"doc_ids":[updated["id"]]}),
    )
    .await;
    assert!(remote_books(&app, &token).await[0]["doc_id"].is_null());
    let fresh = ok(&app, &token, "POST", &file, json!({"folder_id":null})).await;
    assert_ne!(fresh["id"], updated["id"]);
    ok(&app, &token, "DELETE", "/remote/history", Value::Null).await;
    // A retry whose response was lost cannot repopulate a cleared history or move another edition.
    let reads_before = fixture.reads.load(Ordering::SeqCst);
    assert_eq!(
        ok(&app, &token, "POST", &file, again).await["id"],
        doc["id"]
    );
    assert_eq!(fixture.reads.load(Ordering::SeqCst), reads_before);
    assert_eq!(downloads(&app, &token).await, json!([]));
    assert_eq!(remote_books(&app, &token).await[0]["doc_id"], fresh["id"]);
    ok(&app, &token, "DELETE", &path, Value::Null).await;
    assert_eq!(remote_books(&app, &token).await, json!([]));
    assert_eq!(
        ok(&app, &token, "GET", &docpath, Value::Null).await["cloud_downloaded"],
        true
    );
    handle.abort();
}

#[tokio::test]
async fn remote_connections_items_and_history_are_private_to_each_account() {
    let dir = tempfile::tempdir().unwrap();
    let store = Store::open(dir.path(), Mode::Server).await.unwrap();
    let app = rd_api::application(store.clone(), 1 << 20).await.unwrap();
    let a = ok(
        &app,
        "",
        "POST",
        "/auth/register",
        json!({"name":"first","password":"first-password"}),
    )
    .await;
    let owner = a["user"]["id"].as_str().unwrap();
    let token = a["token"].as_str().unwrap();
    ok(
        &app,
        token,
        "POST",
        "/users",
        json!({"name":"second","password":"second-password"}),
    )
    .await;
    let me = ok(
        &app,
        "",
        "POST",
        "/auth/login",
        json!({"name":"second","password":"second-password"}),
    )
    .await;
    let other = me["token"].as_str().unwrap();
    let stale = app
        .clone()
        .oneshot(
            Request::builder()
                .method("PUT")
                .uri("/api/v1/remote/plugins/s3")
                .header(header::AUTHORIZATION, format!("Bearer {other}"))
                .header("x-lampbean-owner", owner)
                .header(header::CONTENT_TYPE, "application/json")
                .body(Body::from(r#"{"enabled":true}"#))
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(stale.status(), StatusCode::FORBIDDEN);

    ok(
        &app,
        token,
        "PUT",
        "/remote/plugins/s3",
        json!({"enabled":true}),
    )
    .await;
    sqlx::query("INSERT INTO remote_sources(id,owner,provider,name,sealed) VALUES('source',?,'s3','Private books',X'00')")
        .bind(owner).execute(store.pool()).await.unwrap();
    sqlx::query("INSERT INTO remote_objects(id,owner,source_id,path,seen) VALUES('entry',?,'source','private.epub',1)")
        .bind(owner).execute(store.pool()).await.unwrap();
    assert_eq!(
        remote_books(&app, token).await[0]["source_name"],
        "Private books"
    );
    assert_eq!(remote_books(&app, other).await, json!([]));
    assert_eq!(
        ok(&app, other, "GET", "/remote/sources", Value::Null).await,
        json!([])
    );
    for (path, method, req) in [
        (
            "/remote/books/entry/download",
            "POST",
            json!({"folder_id":null}),
        ),
        ("/remote/sources/source/sync", "POST", Value::Null),
        ("/remote/sources/source", "DELETE", Value::Null),
    ] {
        assert_eq!(
            call(&app, other, method, path, req).await.0,
            StatusCode::NOT_FOUND
        );
    }
    assert_eq!(
        call(&app, "", "GET", "/remote/history", Value::Null)
            .await
            .0,
        StatusCode::UNAUTHORIZED
    );
}

#[tokio::test]
async fn opds_navigation_pagination_and_acquisition_use_the_owned_shelf() {
    let broken = Arc::new(AtomicBool::new(false));
    let renamed = Arc::new(AtomicBool::new(false));
    let new_title = renamed.clone();
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let endpoint = format!("http://{}/start", listener.local_addr().unwrap());
    let cdn = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let book_url = format!(
        "http://{}/book?signature=fixture",
        cdn.local_addr().unwrap()
    );
    let content = Router::new().fallback(any(|req: Request| async move {
        assert!(req.headers().get(header::AUTHORIZATION).is_none());
        assert_eq!(req.uri().query(), Some("signature=fixture"));
        "Reading from a catalog."
    }));
    let cdn_task = tokio::spawn(async move { axum::serve(cdn, content).await.unwrap() });
    let fail = broken.clone();
    let catalog = Router::new().fallback(any(move |req: Request| {
        let fail = fail.clone();
        let title = if new_title.load(Ordering::SeqCst) { "New title" } else { "Night &amp; Day" };
        let book_url = book_url.clone();
        async move {
            assert_eq!(req.headers()[header::AUTHORIZATION], "Basic dTpw");
            match req.uri().path() {
                "/start" => axum::response::Redirect::temporary("/v1/feed").into_response(),
                "/v1/feed" => r#"<feed xmlns="http://www.w3.org/2005/Atom"><entry xml:base="shelves/"><link rel="subsection" type="application/atom+xml;profile=opds-catalog" href="fiction"/></entry></feed>"#.into_response(),
                "/v1/shelves/fiction" if req.uri().query().is_none() => r#"<feed xmlns="http://www.w3.org/2005/Atom"><link rel="next" href="?page=2"/></feed>"#.into_response(),
                "/v1/shelves/fiction" if fail.load(Ordering::SeqCst) => "<html>Catalog unavailable</html>".into_response(),
                "/v1/shelves/fiction" => format!(r#"<feed xmlns="http://www.w3.org/2005/Atom"><link rel="next" href="?page=2"/><entry><id>urn:test:book</id><title>{title}</title><updated>2026-03-01T00:00:00Z</updated><link rel="http://opds-spec.org/acquisition/open-access" type="text/plain" href="{book_url}"/><link rel="alternate" type="application/atom+xml;type=entry" href="/details"/></entry><entry><link rel="http://opds-spec.org/acquisition/buy" type="application/epub+zip" href="/store"/><link rel="http://opds-spec.org/acquisition" type="application/pdf" href="/unlock"><indirectAcquisition xmlns="http://opds-spec.org/2010/catalog" type="application/pdf"/></link></entry></feed>"#).into_response(),
                _ => StatusCode::NOT_FOUND.into_response(),
            }
        }
    }));
    let task = tokio::spawn(async move { axum::serve(listener, catalog).await.unwrap() });
    let dir = tempfile::tempdir().unwrap();
    let store = Store::open(dir.path(), Mode::Local).await.unwrap();
    let (token, _) = store
        .exchange_local(store.local_token().unwrap())
        .await
        .unwrap();
    let app = rd_api::application(store, 1 << 20).await.unwrap();
    ok(
        &app,
        &token,
        "PUT",
        "/remote/plugins/opds",
        json!({"enabled":true}),
    )
    .await;
    let source = ok(&app,&token,"POST","/remote/sources",json!({
        "name":"Catalog","provider":"opds","options":{"feed_url":endpoint,"username":"u","password":"p"}
    })).await;
    let books = remote_books(&app, &token).await;
    assert_eq!(books.as_array().unwrap().len(), 1);
    assert_eq!(books[0]["title"], "Night & Day");
    assert_eq!(books[0]["format"], "txt");
    assert!(!books.to_string().contains("signature"));
    let sync = format!("/remote/sources/{}/sync", source["id"].as_str().unwrap());
    broken.store(true, Ordering::SeqCst);
    assert!(
        !call(&app, &token, "POST", &sync, Value::Null)
            .await
            .0
            .is_success()
    );
    assert_eq!(remote_books(&app, &token).await, books);
    broken.store(false, Ordering::SeqCst);
    let file = format!(
        "/remote/books/{}/download",
        books[0]["id"].as_str().unwrap()
    );
    let doc = ok(&app, &token, "POST", &file, json!({"folder_id":null})).await;
    assert_eq!(doc["cloud_downloaded"], true);
    assert_eq!(remote_books(&app, &token).await[0]["doc_id"], doc["id"]);
    let history = downloads(&app, &token).await;
    assert_eq!(history[0]["doc_id"], doc["id"]);
    assert!(!history.to_string().contains("signature"));
    renamed.store(true, Ordering::SeqCst);
    ok(&app, &token, "POST", &sync, Value::Null).await;
    let after = remote_books(&app, &token).await;
    assert_eq!(after[0]["id"], books[0]["id"]);
    assert_eq!(after[0]["doc_id"], doc["id"]);
    assert_eq!(after[0]["title"], "New title");
    task.abort();
    cdn_task.abort();
}

#[tokio::test]
async fn zlibrary_requires_activation_and_limits_explicit_proxies_to_administrators() {
    let dir = tempfile::tempdir().unwrap();
    let store = Store::open(dir.path(), Mode::Server).await.unwrap();
    let app = rd_api::application(store.clone(), 1 << 20).await.unwrap();
    let admin = ok(
        &app,
        "",
        "POST",
        "/auth/register",
        json!({"name":"catalog-admin","password":"local-fixture-admin"}),
    )
    .await;
    let admin_token = admin["token"].as_str().unwrap();
    let owner = admin["user"]["id"].as_str().unwrap();
    ok(
        &app,
        admin_token,
        "POST",
        "/users",
        json!({"name":"catalog-reader","password":"local-fixture-member"}),
    )
    .await;
    let member = ok(
        &app,
        "",
        "POST",
        "/auth/login",
        json!({"name":"catalog-reader","password":"local-fixture-member"}),
    )
    .await;
    let member_token = member["token"].as_str().unwrap();
    let plugin = |list: Value| {
        list.as_array()
            .unwrap()
            .iter()
            .find(|plugin| plugin["id"] == "zlibrary")
            .unwrap()
            .clone()
    };
    let catalog = ok(&app, admin_token, "GET", "/remote/plugins", Value::Null).await;
    assert_eq!(plugin(catalog)["enabled"], false);
    let settings = json!({"name":"Catalog","auth":{"method":"session","user_id":"42","user_key":"fixture-session"},"proxy":{"mode":"custom","url":"not a URL"}});
    let path = "/remote/zlibrary/sources";
    let (status, body) = call(&app, admin_token, "POST", path, settings.clone()).await;
    assert_eq!(status, StatusCode::BAD_REQUEST);
    assert!(body.to_string().contains("enable"));
    for token in [admin_token, member_token] {
        ok(
            &app,
            token,
            "PUT",
            "/remote/plugins/zlibrary",
            json!({"enabled":true}),
        )
        .await;
    }
    let catalog = ok(&app, member_token, "GET", "/remote/plugins", Value::Null).await;
    assert_eq!(plugin(catalog)["proxy_editable"], false);
    assert_eq!(
        call(&app, member_token, "POST", path, settings.clone())
            .await
            .0,
        StatusCode::FORBIDDEN
    );
    let (status, body) = call(&app, admin_token, "POST", path, settings).await;
    assert_eq!(status, StatusCode::BAD_REQUEST);
    let message = body.to_string();
    assert!(message.contains("proxy URL is invalid"));
    assert!(!message.contains("fixture-session") && !message.contains("not a URL"));
    assert_eq!(
        ok(&app, admin_token, "GET", "/remote/sources", Value::Null).await,
        json!([])
    );

    sqlx::query("INSERT INTO remote_sources(id,owner,provider,name,sealed) VALUES('catalog',?,'zlibrary','Catalog',X'00')")
        .bind(owner).execute(store.pool()).await.unwrap();
    sqlx::query("INSERT INTO remote_objects(id,owner,source_id,path,external_ref,seen) VALUES('catalog-book',?,'catalog','23:ab12cd/A book.epub','23:ab12cd',0)")
        .bind(owner).execute(store.pool()).await.unwrap();
    let selection = json!({"reference":"23:ab12cd"});
    let path = "/remote/zlibrary/sources/catalog/books";
    let book = ok(&app, admin_token, "POST", path, selection.clone()).await;
    assert_eq!(book["reference"], "23:ab12cd");
    assert_eq!(book["title"], "A book");
    assert_eq!(
        call(&app, member_token, "POST", path, selection.clone())
            .await
            .0,
        StatusCode::NOT_FOUND
    );
    ok(
        &app,
        admin_token,
        "PUT",
        "/remote/plugins/zlibrary",
        json!({"enabled":false}),
    )
    .await;
    assert_eq!(
        call(&app, admin_token, "POST", path, selection).await.0,
        StatusCode::NOT_FOUND
    );
    assert_eq!(remote_books(&app, admin_token).await, json!([]));
}
