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
    let request = Request::get(format!("/api/v1/docs/{}/file", doc["id"].as_str().unwrap()))
        .header("authorization", format!("Bearer {token}"))
        .body(Body::empty())
        .unwrap();
    let response = app.clone().oneshot(request).await.unwrap();
    (
        response.status(),
        to_bytes(response.into_body(), 1024).await.unwrap(),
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
