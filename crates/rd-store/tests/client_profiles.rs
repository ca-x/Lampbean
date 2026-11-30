mod common;

use axum::{
    body::{Body, to_bytes},
    http::{HeaderMap, HeaderValue, Request, StatusCode as S, header},
};
use common::{Api, credentials, text};
use rd_store::{Mode, Store};
use serde_json::{Value, json};
use tempfile::TempDir;
use tower::ServiceExt;

#[tokio::test]
async fn disconnect_covers_reader_windows_and_unused_tickets_for_one_client() {
    let dir = TempDir::new().unwrap();
    let api = Api::new(Store::open(dir.path(), Mode::Server).await.unwrap());
    let admin = api.register("Owner").await;
    let owner = text(&admin["user"], "id");
    let first = text(&admin, "token");
    let mut login = credentials("Owner");
    login["client_name"] = json!("Phone");
    let native = api.post("/auth/login", "", login).await;
    let token = text(&native, "token");
    let other_user = api.member(first, "Guest").await;
    let mut headers = HeaderMap::new();
    headers.insert(
        header::AUTHORIZATION,
        HeaderValue::from_str(&format!("Bearer {token}")).unwrap(),
    );
    let unused = api
        .store
        .create_client_handoff(owner, &headers, "/settings#account".into())
        .await
        .unwrap();
    let ticket = api
        .store
        .create_client_handoff(owner, &headers, "/reader".into())
        .await
        .unwrap();
    let (child, path) = api.store.redeem_client_handoff(&ticket).await.unwrap();
    assert_eq!(path, "/reader");
    assert!(api.store.redeem_client_handoff(&ticket).await.is_err());
    let rows = api.get("/auth/sessions", &child).await;
    assert_eq!(rows.as_array().unwrap().len(), 2);
    let phone = rows
        .as_array()
        .unwrap()
        .iter()
        .find(|r| r["current"] == true)
        .unwrap();
    assert_eq!(phone["name"], "Phone");
    let path = format!("/auth/sessions/{}", text(phone, "id"));
    api.call("DELETE", &path, text(&other_user, "token"), Value::Null)
        .await
        .expect(S::NOT_FOUND);
    api.call("DELETE", &path, first, Value::Null)
        .await
        .expect(S::NO_CONTENT);
    for revoked in [token, &child] {
        api.call("GET", "/me", revoked, Value::Null)
            .await
            .expect(S::UNAUTHORIZED);
    }
    assert!(api.store.redeem_client_handoff(&unused).await.is_err());
    assert_eq!(
        api.get("/auth/sessions", first)
            .await
            .as_array()
            .unwrap()
            .len(),
        1
    );
}

#[tokio::test]
async fn own_profile_persists_and_password_change_keeps_only_the_current_login() {
    let dir = TempDir::new().unwrap();
    let api = Api::new(Store::open(dir.path(), Mode::Server).await.unwrap());
    let owner = api.register("Reader").await;
    let token = text(&owner, "token");
    assert_eq!(owner["user"]["nickname"], "Reader");
    let second = api.post("/auth/login", "", credentials("Reader")).await;
    let guest = api.member(token, "Guest").await;
    let profile = api
        .call("PATCH", "/me", token, json!({"nickname":"读灯人"}))
        .await
        .expect(S::OK)
        .json();
    assert_eq!(profile["name"], "Reader");
    assert_eq!(profile["nickname"], "读灯人");
    let mut png = std::io::Cursor::new(Vec::new());
    image::DynamicImage::new_rgb8(10, 5)
        .write_to(&mut png, image::ImageFormat::Png)
        .unwrap();
    let upload = Request::put("/api/v1/me/avatar")
        .header(header::AUTHORIZATION, format!("Bearer {token}"))
        .header(header::CONTENT_TYPE, "image/png")
        .body(Body::from(png.into_inner()))
        .unwrap();
    let uploaded = api.app.clone().oneshot(upload).await.unwrap();
    assert_eq!(uploaded.status(), S::OK);
    let profile: Value =
        serde_json::from_slice(&to_bytes(uploaded.into_body(), 8192).await.unwrap()).unwrap();
    let path = profile["avatar_url"].as_str().unwrap();
    let asset = Request::get(path)
        .header(header::AUTHORIZATION, format!("Bearer {token}"))
        .body(Body::empty())
        .unwrap();
    let image = api.app.clone().oneshot(asset).await.unwrap();
    assert_eq!(image.headers()[header::CONTENT_TYPE], "image/png");
    let image = image::load_from_memory(&to_bytes(image.into_body(), 8192).await.unwrap()).unwrap();
    assert_eq!((image.width(), image.height()), (5, 5));
    api.call(
        "GET",
        path.strip_prefix("/api/v1").unwrap(),
        text(&guest, "token"),
        Value::Null,
    )
    .await
    .expect(S::NOT_FOUND);
    let reopened = Api::new(Store::open(dir.path(), Mode::Server).await.unwrap());
    assert_eq!(reopened.get("/me", token).await, profile);
    let mut change = json!({"current_password":"wrong","new_password":"my-new-passphrase"});
    api.call("POST", "/me/password", token, change.clone())
        .await
        .expect(S::BAD_REQUEST);
    assert_eq!(
        api.get("/me", text(&second, "token")).await["nickname"],
        "读灯人"
    );
    change["current_password"] = credentials("Reader")["password"].clone();
    api.call("POST", "/me/password", token, change)
        .await
        .expect(S::NO_CONTENT);
    api.call("GET", "/me", text(&second, "token"), Value::Null)
        .await
        .expect(S::UNAUTHORIZED);
    api.call("POST", "/auth/login", "", credentials("Reader"))
        .await
        .expect(S::UNAUTHORIZED);
    api.post(
        "/auth/login",
        "",
        json!({"name":"Reader","password":"my-new-passphrase"}),
    )
    .await;
    assert_eq!(
        api.get("/me", text(&guest, "token")).await["nickname"],
        "Guest"
    );
    assert!(
        api.call("DELETE", "/me/avatar", token, Value::Null)
            .await
            .expect(S::OK)
            .json()["avatar_url"]
            .is_null()
    );
}
