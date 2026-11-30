use axum::{
    Router,
    body::{Body, Bytes, to_bytes},
    http::{Request, StatusCode},
};
use rd_store::{Mode, Store};
use serde_json::{Value, json};
use tower::ServiceExt;

async fn post(
    app: &Router,
    path: &str,
    token: &str,
    body: Body,
    mime: &str,
) -> (StatusCode, Value) {
    let mut req = Request::post(format!("/api/v1{path}")).header("content-type", mime);
    if !token.is_empty() {
        req = req.header("authorization", format!("Bearer {token}"));
    }
    let response = app.clone().oneshot(req.body(body).unwrap()).await.unwrap();
    let status = response.status();
    let bytes = to_bytes(response.into_body(), 1024 * 1024).await.unwrap();
    (status, serde_json::from_slice(&bytes).unwrap())
}

async fn json_post(app: &Router, path: &str, token: &str, data: Value) -> Value {
    let (status, reply) = post(
        app,
        path,
        token,
        Body::from(data.to_string()),
        "application/json",
    )
    .await;
    assert!(status.is_success(), "{status} {reply}");
    reply
}

async fn original(app: &Router, doc: &Value, token: &str) -> (StatusCode, Bytes) {
    let (status, _, bytes) = asset(app, doc, "file", token).await;
    (status, bytes)
}

async fn asset(
    app: &Router,
    doc: &Value,
    suffix: &str,
    token: &str,
) -> (StatusCode, String, Bytes) {
    let request = Request::get(format!(
        "/api/v1/docs/{}/{suffix}",
        doc["id"].as_str().unwrap()
    ))
    .header("authorization", format!("Bearer {token}"))
    .body(Body::empty())
    .unwrap();
    let response = app.clone().oneshot(request).await.unwrap();
    (
        response.status(),
        response.headers()["content-type"]
            .to_str()
            .unwrap()
            .to_owned(),
        to_bytes(response.into_body(), 4 * 1024 * 1024)
            .await
            .unwrap(),
    )
}

#[tokio::test]
async fn concurrent_owners_keep_their_titles_and_rejected_uploads_leave_no_blob() {
    let root = tempfile::tempdir().unwrap();
    let store = Store::open(root.path(), Mode::Server).await.unwrap();
    let app = rd_api::application(store, 1024 * 1024).await.unwrap();
    let admin = json_post(
        &app,
        "/auth/register",
        "",
        json!({"name":"admin","password":"library-admin-passphrase"}),
    )
    .await;
    let admin = admin["token"].as_str().unwrap();
    json_post(
        &app,
        "/users",
        admin,
        json!({"name":"other","password":"other-library-passphrase","quota_bytes":80}),
    )
    .await;
    let other = json_post(
        &app,
        "/auth/login",
        "",
        json!({"name":"other","password":"other-library-passphrase"}),
    )
    .await;
    let other = other["token"].as_str().unwrap();
    let text = "Accession records from an old shelf.";
    let (first, second) = tokio::join!(
        post(
            &app,
            "/docs?name=Private-title.txt",
            admin,
            Body::from(text),
            "text/plain"
        ),
        post(
            &app,
            "/docs?name=Other-title.txt",
            other,
            Body::from(text),
            "text/plain"
        )
    );
    assert!(
        first.0.is_success() && second.0.is_success(),
        "{first:?} {second:?}"
    );
    assert_eq!(first.1["title"], "Private-title");
    assert_eq!(second.1["title"], "Other-title");
    assert_ne!(first.1["id"], second.1["id"]);
    assert_eq!(first.1["hash"], second.1["hash"]);
    let distinct = "A different, oversized entry. ".repeat(12);
    let hash = blake3::hash(distinct.as_bytes()).to_hex().to_string();
    let (status, _) = post(
        &app,
        "/docs?name=Oversize.txt",
        other,
        Body::from(distinct),
        "text/plain",
    )
    .await;
    assert!(status.is_client_error());
    assert!(!root.path().join("blobs").join(&hash).exists());
    assert!(!root.path().join("parsed").join(&hash).exists());
    assert_eq!(
        original(&app, &first.1, other).await.0,
        StatusCode::NOT_FOUND
    );
    let private = post(
        &app,
        "/docs?name=Private.txt",
        admin,
        Body::from("Only one owner."),
        "text/plain",
    )
    .await;
    assert_eq!(private.0, StatusCode::OK);
    let trash = Request::delete("/api/v1/docs")
        .header("authorization", format!("Bearer {admin}"))
        .header("content-type", "application/json")
        .body(Body::from(
            json!({"doc_ids":[first.1["id"],private.1["id"]]}).to_string(),
        ))
        .unwrap();
    let response = app.clone().oneshot(trash).await.unwrap();
    assert_eq!(response.status(), StatusCode::NO_CONTENT);
    assert!(
        to_bytes(response.into_body(), 1024)
            .await
            .unwrap()
            .is_empty()
    );
    assert_eq!(
        original(&app, &first.1, admin).await.0,
        StatusCode::NOT_FOUND
    );
    assert_eq!(
        original(&app, &second.1, other).await,
        (StatusCode::OK, Bytes::from_static(text.as_bytes()))
    );
    // Both shared and last-live-copy blobs stay available for the 30-day restore.
    for (doc, contents) in [(&first.1, text), (&private.1, "Only one owner.")] {
        let path = format!("/trash/{}/restore", doc["id"].as_str().unwrap());
        let restored = json_post(&app, &path, admin, Value::Null).await;
        assert_eq!(restored["id"], doc["id"]);
        assert_eq!(
            original(&app, doc, admin).await,
            (StatusCode::OK, Bytes::from_static(contents.as_bytes()))
        );
        assert!(
            root.path()
                .join("parsed")
                .join(doc["hash"].as_str().unwrap())
                .join("publication.json")
                .is_file()
        );
    }
}

#[tokio::test]
async fn rendered_ranges_and_validators_remain_scoped_to_the_live_document() {
    let root = tempfile::tempdir().unwrap();
    let store = Store::open(root.path(), Mode::Server).await.unwrap();
    let app = rd_api::application(store, 1024 * 1024).await.unwrap();
    let credentials = json!({"name":"owner","password":"render-test-passphrase"});
    let owner = json_post(&app, "/auth/register", "", credentials).await;
    let owner = owner["token"].as_str().unwrap();
    let other = json!({"name":"other","password":"second-render-test-passphrase"});
    json_post(&app, "/users", owner, other.clone()).await;
    let other = json_post(&app, "/auth/login", "", other).await;
    let other = other["token"].as_str().unwrap();

    let mut png = std::io::Cursor::new(Vec::new());
    image::DynamicImage::new_rgb8(64, 48)
        .write_to(&mut png, image::ImageFormat::Png)
        .unwrap();
    let (status, doc) = post(
        &app,
        "/docs?name=map.png",
        owner,
        Body::from(png.into_inner()),
        "image/png",
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{doc}");
    let path = format!("/api/v1/docs/{}/pages/0/img", doc["id"].as_str().unwrap());

    let get = |token: &str, headers: &[(&str, &str)]| {
        let mut req = Request::get(&path);
        if !token.is_empty() {
            req = req.header("authorization", format!("Bearer {token}"));
        }
        for &(name, value) in headers {
            req = req.header(name, value);
        }
        app.clone().oneshot(req.body(Body::empty()).unwrap())
    };
    let cold = get(owner, &[("range", "bytes=0-7")]).await.unwrap();
    assert_eq!(cold.status(), StatusCode::PARTIAL_CONTENT);
    assert_eq!(
        to_bytes(cold.into_body(), 8).await.unwrap().as_ref(),
        b"\x89PNG\r\n\x1a\n"
    );

    let full = get(owner, &[]).await.unwrap();
    let etag = full.headers()["etag"].to_str().unwrap().to_owned();
    let full = to_bytes(full.into_body(), 1024 * 1024).await.unwrap();
    let partial = get(owner, &[("range", "bytes=-16"), ("if-range", &etag)])
        .await
        .unwrap();
    assert_eq!(partial.status(), StatusCode::PARTIAL_CONTENT);
    assert_eq!(
        partial.headers()["content-range"],
        format!(
            "bytes {}-{}/{}",
            full.len() - 16,
            full.len() - 1,
            full.len()
        )
    );
    assert_eq!(
        to_bytes(partial.into_body(), 16).await.unwrap(),
        full.slice(full.len() - 16..)
    );
    let suffix = get(owner, &[("range", "bytes=-1000000")]).await.unwrap();
    assert_eq!(suffix.status(), StatusCode::PARTIAL_CONTENT);
    assert_eq!(
        to_bytes(suffix.into_body(), full.len()).await.unwrap(),
        full
    );
    let multi = get(owner, &[("range", "bytes=0-3,8-11")]).await.unwrap();
    assert_eq!(multi.status(), StatusCode::OK);
    assert_eq!(to_bytes(multi.into_body(), full.len()).await.unwrap(), full);
    let invalid = get(owner, &[("range", "bytes=1000000-")]).await.unwrap();
    assert_eq!(invalid.status(), StatusCode::RANGE_NOT_SATISFIABLE);
    assert_eq!(
        invalid.headers()["content-range"],
        format!("bytes */{}", full.len())
    );
    let stale = get(
        owner,
        &[("range", "bytes=0-0"), ("if-range", "\"different\"")],
    )
    .await
    .unwrap();
    assert_eq!(stale.status(), StatusCode::OK);
    assert_eq!(to_bytes(stale.into_body(), full.len()).await.unwrap(), full);
    let conditional = [("if-none-match", etag.as_str()), ("range", "bytes=0-7")];
    assert_eq!(
        get(owner, &conditional).await.unwrap().status(),
        StatusCode::NOT_MODIFIED
    );
    assert_eq!(
        get(other, &conditional).await.unwrap().status(),
        StatusCode::NOT_FOUND
    );
    assert_eq!(
        get("", &conditional).await.unwrap().status(),
        StatusCode::UNAUTHORIZED
    );
}

#[tokio::test]
async fn shelf_revalidates_the_returned_json_and_the_current_session() {
    let root = tempfile::tempdir().unwrap();
    let store = Store::open(root.path(), Mode::Server).await.unwrap();
    let app = rd_api::application(store, 1024 * 1024).await.unwrap();
    let admin = json_post(
        &app,
        "/auth/register",
        "",
        json!({"name":"reader","password":"library-reader-passphrase"}),
    )
    .await;
    let token = admin["token"].as_str().unwrap();
    let shelf = |tag: Option<axum::http::HeaderValue>| {
        let mut request = Request::get("/api/v1/docs")
            .header("authorization", format!("Bearer {token}"))
            .header("accept-encoding", "gzip");
        if let Some(tag) = tag {
            request = request.header("if-none-match", tag);
        }
        app.clone().oneshot(request.body(Body::empty()).unwrap())
    };
    let empty = shelf(None).await.unwrap();
    assert_eq!(empty.status(), StatusCode::OK);
    let empty_tag = empty.headers()["etag"].clone();
    assert_eq!(
        shelf(Some(empty_tag.clone())).await.unwrap().status(),
        StatusCode::NOT_MODIFIED
    );

    let (status, _) = post(
        &app,
        "/docs?name=Reading.txt",
        token,
        Body::from("Hello shelf."),
        "text/plain",
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    let full = shelf(Some(empty_tag)).await.unwrap();
    assert_eq!(full.status(), StatusCode::OK);
    assert_eq!(full.headers()["content-encoding"], "gzip");
    let tag = full.headers()["etag"].clone();
    let validated = shelf(Some(tag.clone())).await.unwrap();
    assert_eq!(validated.status(), StatusCode::NOT_MODIFIED);
    assert_eq!(validated.headers()["cache-control"], "private, no-cache");
    assert!(to_bytes(validated.into_body(), 0).await.unwrap().is_empty());

    let logout = Request::post("/api/v1/auth/logout")
        .header("authorization", format!("Bearer {token}"))
        .body(Body::empty())
        .unwrap();
    assert_eq!(
        app.clone().oneshot(logout).await.unwrap().status(),
        StatusCode::NO_CONTENT
    );
    let revoked = shelf(Some(tag)).await.unwrap();
    assert_eq!(revoked.status(), StatusCode::UNAUTHORIZED);
    assert_eq!(revoked.headers()["cache-control"], "no-store");
}

#[tokio::test]
async fn shelf_thumbnail_and_lazy_upgrade_preserve_original_and_owner_boundaries() {
    use base64::{Engine, engine::general_purpose::STANDARD};
    use image::{DynamicImage, GenericImageView, ImageFormat};
    use std::{fs, io::Cursor};

    let root = tempfile::tempdir().unwrap();
    let store = Store::open(root.path(), Mode::Server).await.unwrap();
    let app = rd_api::application(store, 1024 * 1024).await.unwrap();
    let second = Store::open(root.path(), Mode::Server).await.unwrap();
    let other_host = rd_api::application(second, 1024 * 1024).await.unwrap();
    let admin = json_post(
        &app,
        "/auth/register",
        "",
        json!({"name":"owner","password":"long-enough-passphrase"}),
    )
    .await;
    let owner = admin["token"].as_str().unwrap();
    json_post(
        &app,
        "/users",
        owner,
        json!({"name":"reader","password":"another-long-passphrase"}),
    )
    .await;
    let reader = json_post(
        &other_host,
        "/auth/login",
        "",
        json!({"name":"reader","password":"another-long-passphrase"}),
    )
    .await;
    let reader = reader["token"].as_str().unwrap();

    let mut png = Cursor::new(Vec::new());
    DynamicImage::new_rgb8(600, 960)
        .write_to(&mut png, ImageFormat::Png)
        .unwrap();
    let xml = format!(
        r##"<FictionBook xmlns:l="http://www.w3.org/1999/xlink"><description><title-info><book-title>Field guide</book-title><coverpage><image l:href="#cover"/></coverpage></title-info></description><body><section><title><p>Observations</p></title><p>{}</p></section></body><binary id="cover" content-type="image/png">{}</binary></FictionBook>"##,
        "Cumulus clouds above the shore. ".repeat(2000),
        STANDARD.encode(png.get_ref())
    );
    let (status, doc) = post(
        &app,
        "/docs?name=field.fb2",
        owner,
        Body::from(xml.clone()),
        "application/xml",
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{doc}");
    let parsed = root
        .path()
        .join("parsed")
        .join(doc["hash"].as_str().unwrap());
    let manifest = parsed.join("publication.json");
    let text = parsed.join("search-text.json");
    let index = parsed.join("shelf-v1");
    assert!(fs::metadata(&manifest).unwrap().len() < 1024);
    assert!(fs::metadata(&text).unwrap().len() > 60_000);
    let mut metadata: Value = serde_json::from_slice(&fs::read(&manifest).unwrap()).unwrap();
    let original_cover = metadata["cover"].as_str().unwrap().to_owned();
    let first = asset(&app, &doc, "cover", owner).await;
    assert_eq!((first.0, first.1.as_str()), (StatusCode::OK, "image/webp"));
    assert_eq!(
        image::load_from_memory(&first.2).unwrap().dimensions(),
        (200, 320)
    );
    assert_eq!(
        asset(&app, &doc, &original_cover, owner).await.2.as_ref(),
        png.get_ref()
    );

    // Recreate the format written by the previous release, including inline search text.
    metadata["parts"] = serde_json::from_slice(&fs::read(&text).unwrap()).unwrap();
    let old_manifest = serde_json::to_vec(&metadata).unwrap();
    fs::write(&manifest, &old_manifest).unwrap();
    fs::remove_file(&text).unwrap();
    fs::remove_dir_all(&index).unwrap();
    for what in ["cover", "toc"] {
        assert_eq!(
            asset(&other_host, &doc, what, reader).await.0,
            StatusCode::NOT_FOUND
        );
        assert!(!index.exists());
    }
    let (cover, toc) = tokio::join!(
        asset(&app, &doc, "cover", owner),
        asset(&other_host, &doc, "toc", owner)
    );
    assert_eq!(cover, first);
    assert_eq!(toc.0, StatusCode::OK);
    assert_eq!(
        serde_json::from_slice::<Value>(&toc.2).unwrap(),
        metadata["toc"]
    );
    assert_eq!(fs::read(&manifest).unwrap(), old_manifest);
    assert_eq!(original(&app, &doc, owner).await.1.as_ref(), xml.as_bytes());
    assert_eq!(
        asset(&other_host, &doc, &original_cover, owner)
            .await
            .2
            .as_ref(),
        png.get_ref()
    );

    let (status, copy) = post(
        &app,
        "/docs?name=other.fb2",
        reader,
        Body::from(xml),
        "application/xml",
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert_ne!(copy["id"], doc["id"]);
    assert_eq!(copy["hash"], doc["hash"]);
    // Even when a full manifest is unavailable, the published shelf metadata stands alone.
    fs::rename(&manifest, parsed.join("held-by-test.json")).unwrap();
    assert_eq!(asset(&other_host, &copy, "cover", reader).await, first);
    assert_eq!(asset(&app, &copy, "toc", reader).await, toc);
}

#[tokio::test]
async fn purge_checks_ownership_and_live_state_and_reclaims_only_unshared_publications() {
    let root = tempfile::tempdir().unwrap();
    let store = Store::open(root.path(), Mode::Server).await.unwrap();
    let app = rd_api::application(store.clone(), 1024 * 1024)
        .await
        .unwrap();
    let admin = json_post(
        &app,
        "/auth/register",
        "",
        json!({"name":"purge-owner","password":"private-passphrase"}),
    )
    .await;
    let admin = admin["token"].as_str().unwrap();
    let credentials = json!({"name":"second-reader","password":"another-passphrase"});
    json_post(&app, "/users", admin, credentials.clone()).await;
    let other = json_post(&app, "/auth/login", "", credentials).await;
    let other = other["token"].as_str().unwrap();
    let key = json_post(
        &app,
        "/keys",
        admin,
        json!({"name":"reader","scope":"read"}),
    )
    .await;
    let key = key["token"].as_str().unwrap();
    let upload = |token, text| {
        post(
            &app,
            "/docs?name=journal.txt",
            token,
            Body::from(text),
            "text/plain",
        )
    };
    let (_, a) = upload(admin, "Shared private fixture").await;
    let (_, b) = upload(other, "Shared private fixture").await;
    let (_, private) = upload(admin, "Only the first owner has this text").await;
    let (_, late) = upload(admin, "Trashed after the confirmation opens").await;
    let delete = |path: &str, auth: &str, ids: Value| {
        let mut req =
            Request::delete(format!("/api/v1{path}")).header("content-type", "application/json");
        if !auth.is_empty() {
            req = req.header("authorization", format!("Bearer {auth}"));
        }
        let body = Body::from(json!({"doc_ids":ids}).to_string());
        app.clone().oneshot(req.body(body).unwrap())
    };
    let batch = json!([a["id"], private["id"]]);
    assert_eq!(
        delete("/docs", admin, batch.clone())
            .await
            .unwrap()
            .status(),
        StatusCode::NO_CONTENT
    );
    assert_eq!(
        delete("/docs", other, json!([b["id"]]))
            .await
            .unwrap()
            .status(),
        StatusCode::NO_CONTENT
    );
    for (auth, selection, status) in [
        ("", batch.clone(), StatusCode::UNAUTHORIZED),
        (key, batch.clone(), StatusCode::FORBIDDEN),
        (other, batch.clone(), StatusCode::NOT_FOUND),
        (admin, json!([a["id"], b["id"]]), StatusCode::NOT_FOUND),
        (
            admin,
            json!([private["id"], late["id"]]),
            StatusCode::NOT_FOUND,
        ),
        (admin, json!([]), StatusCode::BAD_REQUEST),
    ] {
        assert_eq!(
            delete("/trash", auth, selection).await.unwrap().status(),
            status
        );
    }
    assert_eq!(
        delete("/docs", admin, json!([late["id"]]))
            .await
            .unwrap()
            .status(),
        StatusCode::NO_CONTENT
    );
    assert_eq!(
        delete("/trash", admin, batch).await.unwrap().status(),
        StatusCode::NO_CONTENT
    );
    let exists = |doc: &Value| {
        let hash = doc["hash"].as_str().unwrap();
        (
            root.path().join("blobs").join(hash).is_file(),
            root.path().join("parsed").join(hash).is_dir(),
        )
    };
    assert_eq!(exists(&private), (false, false));
    assert_eq!(exists(&a), (true, true));
    for (doc, token) in [(&b, other), (&late, admin)] {
        let restored = json_post(
            &app,
            &format!("/trash/{}/restore", doc["id"].as_str().unwrap()),
            token,
            Value::Null,
        )
        .await;
        assert_eq!(restored["id"], doc["id"]);
        assert_eq!(original(&app, doc, token).await.0, StatusCode::OK);
    }
    // A second server imports while the final existing copy is purged.
    let second = rd_api::application(
        Store::open(root.path(), Mode::Server).await.unwrap(),
        1024 * 1024,
    )
    .await
    .unwrap();
    assert_eq!(
        delete("/docs", other, json!([b["id"]]))
            .await
            .unwrap()
            .status(),
        StatusCode::NO_CONTENT
    );
    let (purge, (status, fresh)) = tokio::join!(
        delete("/trash", other, json!([b["id"]])),
        post(
            &second,
            "/docs?name=fresh.txt",
            admin,
            Body::from("Shared private fixture"),
            "text/plain"
        ),
    );
    assert_eq!(purge.unwrap().status(), StatusCode::NO_CONTENT);
    assert_eq!(status, StatusCode::OK);
    assert_ne!(fresh["id"], a["id"]);
    assert_eq!(exists(&fresh), (true, true));
    assert_eq!(
        original(&second, &fresh, admin).await.1,
        "Shared private fixture"
    );
}
