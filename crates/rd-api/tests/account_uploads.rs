use axum::{
    Router,
    body::{Body, to_bytes},
    http::{Request, StatusCode},
};
use rd_store::{Mode, Store};
use serde_json::{Value, json};
use tower::ServiceExt;

async fn call(
    app: &Router,
    token: &str,
    method: &str,
    path: &str,
    body: Vec<u8>,
) -> (StatusCode, Value) {
    let mime = if method == "PUT" {
        "application/octet-stream"
    } else {
        "application/json"
    };
    let req = Request::builder()
        .method(method)
        .uri(format!("/api/v1{path}"))
        .header("content-type", mime)
        .header("authorization", format!("Bearer {token}"))
        .body(Body::from(body))
        .unwrap();
    let res = app.clone().oneshot(req).await.unwrap();
    let status = res.status();
    let bytes = to_bytes(res.into_body(), 65536).await.unwrap();
    (status, serde_json::from_slice(&bytes).unwrap_or_default())
}
async fn post(app: &Router, token: &str, path: &str, body: Value) -> Value {
    let (status, reply) = call(app, token, "POST", path, body.to_string().into_bytes()).await;
    assert!(status.is_success(), "{status} {reply}");
    reply
}
#[tokio::test]
async fn recorded_prefix_survives_reopening_and_receipts_are_owned() {
    let data = tempfile::tempdir().unwrap();
    let open = || async {
        rd_api::application(
            Store::open(data.path(), Mode::Server).await.unwrap(),
            1 << 20,
        )
        .await
        .unwrap()
    };
    let app = open().await;
    let owner = post(
        &app,
        "",
        "/auth/register",
        json!({"name":"first","password":"test-pass-first"}),
    )
    .await;
    let owner = owner["token"].as_str().unwrap();
    let (status, limits) = call(&app, owner, "GET", "/uploads/limits", vec![]).await;
    assert_eq!(status, StatusCode::OK);
    let native: Value = serde_json::from_str(include_str!("../../../client/nsh.json")).unwrap();
    assert_eq!(limits["extensions"], native["fileTypes"][0]["extensions"]);
    assert!(limits["converters"]["djvu"].is_boolean());
    assert!(limits["converters"]["kindle"].is_boolean());
    post(
        &app,
        owner,
        "/users",
        json!({"name":"second","password":"test-pass-second"}),
    )
    .await;
    let other = post(
        &app,
        "",
        "/auth/login",
        json!({"name":"second","password":"test-pass-second"}),
    )
    .await;
    let other = other["token"].as_str().unwrap();
    let bytes = b"Accession notes for an example book.";
    let sha = ring::digest::digest(&ring::digest::SHA256, bytes)
        .as_ref()
        .iter()
        .map(|b| format!("{b:02x}"))
        .collect::<String>();
    let info = json!({"name":"notes.txt","size":bytes.len(),"sha256":sha});
    let (first, repeat) = tokio::join!(
        post(&app, owner, "/uploads", info.clone()),
        post(&app, owner, "/uploads", info.clone())
    );
    assert_eq!(first, repeat);
    let path = format!("/uploads/{}", first["id"].as_str().unwrap());
    let finish = format!("{path}/finish");
    let chunk = format!("{path}/chunks/0");
    for (method, url) in [
        ("GET", &path),
        ("DELETE", &path),
        ("PUT", &chunk),
        ("POST", &finish),
    ] {
        assert_eq!(
            call(&app, other, method, url, bytes.to_vec()).await.0,
            StatusCode::NOT_FOUND
        );
    }
    assert!(
        !call(&app, owner, "POST", &finish, vec![])
            .await
            .0
            .is_success()
    );
    for _ in 0..2 {
        assert_eq!(
            call(&app, owner, "PUT", &chunk, bytes.to_vec()).await.1["received"],
            bytes.len()
        );
    }
    assert!(
        !call(&app, owner, "PUT", &chunk, vec![b'X'; bytes.len()])
            .await
            .0
            .is_success()
    );
    let reopened = open().await;
    assert_eq!(
        call(&reopened, owner, "GET", &path, vec![]).await.1["received"],
        bytes.len()
    );
    let (a, b) = tokio::join!(
        post(&app, owner, &finish, Value::Null),
        post(&reopened, owner, &finish, Value::Null)
    );
    assert_eq!(a, b);
    let book = format!("/docs/{}", a["doc_id"].as_str().unwrap());
    let sections = format!("{book}/sections?start=0");
    let (status, page) = call(&app, owner, "GET", &sections, vec![]).await;
    assert_eq!(status, StatusCode::OK);
    let (_, metadata) = call(&app, owner, "GET", &book, vec![]).await;
    assert_eq!(page["hash"], metadata["hash"]);
    assert!(
        page["sections"][0]
            .as_str()
            .unwrap()
            .contains("Accession notes")
    );
    assert_eq!(
        call(&app, other, "GET", &sections, vec![]).await.0,
        StatusCode::NOT_FOUND
    );
    let reused = post(&app, owner, "/uploads", info.clone()).await;
    assert_eq!(reused["doc_id"], a["doc_id"]);
    let independent = post(&app, other, "/uploads", info).await;
    assert_ne!(independent["id"], first["id"]);
    let path = format!("/uploads/{}", independent["id"].as_str().unwrap());
    assert!(
        call(
            &app,
            other,
            "PUT",
            &format!("{path}/chunks/0"),
            vec![b'X'; bytes.len()]
        )
        .await
        .0
        .is_success()
    );
    assert!(
        !call(&app, other, "POST", &format!("{path}/finish"), vec![])
            .await
            .0
            .is_success()
    );
    assert!(
        call(&app, other, "DELETE", &path, vec![])
            .await
            .0
            .is_success()
    );
    assert_eq!(
        call(&app, other, "GET", &path, vec![]).await.0,
        StatusCode::NOT_FOUND
    );
    assert!(
        !data
            .path()
            .join("uploads")
            .join(independent["id"].as_str().unwrap())
            .exists()
    );
}
