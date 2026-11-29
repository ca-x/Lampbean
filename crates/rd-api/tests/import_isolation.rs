use axum::{
    Router,
    body::{Body, to_bytes},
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
    let req = Request::get(format!(
        "/api/v1/docs/{}/file",
        first.1["id"].as_str().unwrap()
    ))
    .header("authorization", format!("Bearer {other}"))
    .body(Body::empty())
    .unwrap();
    assert_eq!(
        app.oneshot(req).await.unwrap().status(),
        StatusCode::NOT_FOUND
    );
}
