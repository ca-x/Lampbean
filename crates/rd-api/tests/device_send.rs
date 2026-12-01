use axum::{
    Router,
    body::{Body, to_bytes},
    http::{HeaderMap, Request, StatusCode, header},
};
use rd_store::{Mode, Store};
use serde_json::{Value, json};
use tower::ServiceExt;

const SETTINGS: &str = "/api/v1/plugins/device-send";
const BOOX_ENABLE: &str = "/api/v1/plugins/device-send/boox/enabled";
const BOOX_SETTINGS: &str = "/api/v1/plugins/device-send/boox/settings";
const BOOX_DISCOVER: &str = "/api/v1/plugins/device-send/boox/discover";
const KINDLE_ENABLE: &str = "/api/v1/plugins/device-send/kindle/enabled";
const KINDLE_SETTINGS: &str = "/api/v1/plugins/device-send/kindle/settings";

async fn request(
    app: &Router,
    method: &str,
    path: &str,
    headers: &[(&str, &str)],
    content: impl Into<Body>,
) -> (StatusCode, HeaderMap, Value) {
    let mut builder = Request::builder().method(method).uri(path);
    for (key, value) in headers {
        builder = builder.header(*key, *value);
    }
    let reply = app
        .clone()
        .oneshot(builder.body(content.into()).unwrap())
        .await
        .unwrap();
    let (parts, body) = reply.into_parts();
    let bytes = to_bytes(body, 64 * 1024).await.unwrap();
    let json = serde_json::from_slice(&bytes).unwrap_or_default();
    (parts.status, parts.headers, json)
}

async fn api(
    app: &Router,
    token: &str,
    method: &str,
    path: &str,
    payload: Value,
) -> (StatusCode, Value) {
    let auth = format!("Bearer {token}");
    let (status, _, value) = request(
        app,
        method,
        path,
        &[
            ("authorization", &auth),
            ("content-type", "application/json"),
        ],
        payload.to_string(),
    )
    .await;
    (status, value)
}

async fn server(store: &Store) -> Router {
    rd_api::application(store.clone(), 1 << 20).await.unwrap()
}

async fn credentials(app: &Router, signin: &str, account: Value) -> Value {
    let (status, reply) = api(app, "", "POST", signin, account).await;
    assert!(status.is_success(), "{status} {reply}");
    reply
}

fn token(reply: &Value) -> &str {
    reply["token"].as_str().unwrap()
}

async fn book(app: &Router, owner: &str) -> String {
    let auth = format!("Bearer {owner}");
    let (status, _, value) = request(
        app,
        "POST",
        "/api/v1/docs?name=Delivery.txt",
        &[
            ("authorization", &auth),
            ("content-type", "application/octet-stream"),
        ],
        "An owned book for testing delivery permissions.",
    )
    .await;
    assert!(status.is_success(), "{status} {value}");
    value["id"].as_str().unwrap().to_owned()
}

#[tokio::test]
async fn server_plugins_enforce_roles_ownership_and_revisions() {
    let disk = tempfile::tempdir().unwrap();
    let store = Store::open(disk.path(), Mode::Server).await.unwrap();
    let app = server(&store).await;
    let admin = credentials(
        &app,
        "/api/v1/auth/register",
        json!({"name":"first", "password":"fixture-password-first"}),
    )
    .await;
    let admin_token = token(&admin);
    let member_data = json!({"name":"member", "password":"fixture-password-member"});
    assert!(
        api(
            &app,
            admin_token,
            "POST",
            "/api/v1/users",
            member_data.clone()
        )
        .await
        .0
        .is_success()
    );
    let member = credentials(&app, "/api/v1/auth/login", member_data).await;
    let member_token = token(&member);
    let book = book(&app, admin_token).await;
    let kindle_send = format!("/api/v1/docs/{book}/send/kindle");
    let boox_send = format!("/api/v1/docs/{book}/send/boox");
    let read_key = api(
        &app,
        admin_token,
        "POST",
        "/api/v1/keys",
        json!({"name":"reader", "scope":"read"}),
    )
    .await
    .1;
    for (who, expected) in [
        ("", StatusCode::UNAUTHORIZED),
        (token(&read_key), StatusCode::FORBIDDEN),
    ] {
        assert_eq!(
            api(&app, who, "GET", SETTINGS, Value::Null).await.0,
            expected
        );
        assert_eq!(
            api(&app, who, "POST", &kindle_send, json!({"revision":0}))
                .await
                .0,
            expected
        );
    }

    let (_, initial) = api(&app, admin_token, "GET", SETTINGS, Value::Null).await;
    assert_eq!(initial["boox"]["available"], true);
    assert_eq!(initial["boox"]["enabled"], false);
    for (authority, available) in [(admin_token, true), (member_token, false)] {
        let (status, catalog) = api(&app, authority, "GET", "/api/v1/plugins", Value::Null).await;
        assert_eq!(status, StatusCode::OK);
        assert!(catalog.as_array().unwrap().iter().any(|entry| {
            entry["id"] == "boox"
                && entry["capability"] == "device_send"
                && entry["scope"] == "library_account"
                && entry["available"] == available
        }));
    }
    let (_, unauthorized) = api(&app, member_token, "GET", SETTINGS, Value::Null).await;
    assert_eq!(
        unauthorized["boox"],
        json!({"available":false, "enabled":false, "revision":0, "config":null})
    );
    let boox_draft = json!({
        "revision":1, "network":"192.168.77.42/24", "address":"192.168.77.42", "to_library":true
    });
    for (method, path, payload) in [
        ("PUT", BOOX_ENABLE, json!({"revision":0,"enabled":true})),
        ("PUT", BOOX_SETTINGS, boox_draft.clone()),
        ("POST", BOOX_DISCOVER, json!({"revision":1})),
        ("POST", boox_send.as_str(), json!({"revision":1})),
    ] {
        assert_eq!(
            api(&app, member_token, method, path, payload).await.0,
            StatusCode::FORBIDDEN
        );
    }
    assert_eq!(
        api(&app, admin_token, "PUT", BOOX_SETTINGS, boox_draft.clone())
            .await
            .0,
        StatusCode::FORBIDDEN
    );

    let enable = json!({"revision":0, "enabled":true});
    let (a, b) = tokio::join!(
        api(&app, admin_token, "PUT", BOOX_ENABLE, enable.clone()),
        api(&app, admin_token, "PUT", BOOX_ENABLE, enable)
    );
    assert!(matches!(
        (a.0, b.0),
        (StatusCode::OK, StatusCode::CONFLICT) | (StatusCode::CONFLICT, StatusCode::OK)
    ));
    let (status, saved) = api(&app, admin_token, "PUT", BOOX_SETTINGS, boox_draft.clone()).await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(saved["boox"]["config"]["network"], "192.168.77.0/24");
    assert_eq!(saved["boox"]["revision"], 2);
    let second_data = json!({"name":"other admin", "password":"fixture-password-second"});
    let mut second_registration = second_data.clone();
    second_registration["role"] = json!("admin");
    assert!(
        api(
            &app,
            admin_token,
            "POST",
            "/api/v1/users",
            second_registration
        )
        .await
        .0
        .is_success()
    );
    let second = credentials(&app, "/api/v1/auth/login", second_data).await;
    let second_token = token(&second);
    let (_, their_settings) = api(&app, second_token, "GET", SETTINGS, Value::Null).await;
    assert_eq!(
        their_settings["boox"],
        json!({"available":true, "enabled":false, "revision":0, "config":null})
    );
    assert_eq!(
        api(
            &app,
            second_token,
            "POST",
            &boox_send,
            json!({"revision":2})
        )
        .await
        .0,
        StatusCode::NOT_FOUND
    );
    assert_eq!(
        api(&app, admin_token, "PUT", BOOX_SETTINGS, boox_draft)
            .await
            .0,
        StatusCode::CONFLICT
    );
    for path in [BOOX_DISCOVER, &boox_send] {
        assert_eq!(
            api(&app, admin_token, "POST", path, json!({"revision":1}))
                .await
                .0,
            StatusCode::CONFLICT
        );
    }
    assert_eq!(
        api(
            &app,
            admin_token,
            "PUT",
            BOOX_ENABLE,
            json!({"revision":2,"enabled":false})
        )
        .await
        .0,
        StatusCode::OK
    );
    for path in [BOOX_DISCOVER, &boox_send] {
        assert_eq!(
            api(&app, admin_token, "POST", path, json!({"revision":3}))
                .await
                .0,
            StatusCode::FORBIDDEN
        );
    }

    assert_eq!(
        api(
            &app,
            admin_token,
            "PUT",
            KINDLE_ENABLE,
            json!({"revision":0,"enabled":true})
        )
        .await
        .0,
        StatusCode::OK
    );
    assert_eq!(
        api(&app, member_token, "GET", SETTINGS, Value::Null)
            .await
            .1["kindle"],
        json!({"available":true, "enabled":false, "revision":0, "config":null})
    );
    let auth = format!("Bearer {member_token}");
    let (status, _, _) = request(
        &app,
        "PUT",
        KINDLE_ENABLE,
        &[
            ("authorization", &auth),
            ("content-type", "application/json"),
            ("x-lampbean-owner", admin["user"]["id"].as_str().unwrap()),
        ],
        r#"{"revision":0,"enabled":true}"#,
    )
    .await;
    assert_eq!(status, StatusCode::FORBIDDEN);
    assert_eq!(
        api(
            &app,
            member_token,
            "POST",
            &kindle_send,
            json!({"revision":0})
        )
        .await
        .0,
        StatusCode::NOT_FOUND
    );

    // A numeric loopback address is rejected before opening any SMTP connection.
    let (status, _) = api(
        &app,
        admin_token,
        "PUT",
        KINDLE_SETTINGS,
        json!({
            "revision":1, "recipient":"book@kindle.com", "sender":"reader@example.test",
            "host":"127.0.0.1", "port":465, "password":"private-fixture-secret"
        }),
    )
    .await;
    assert_eq!(status, StatusCode::BAD_REQUEST);
    let (_, after_failed_test) = api(&app, admin_token, "GET", SETTINGS, Value::Null).await;
    assert_eq!(
        after_failed_test["kindle"],
        json!({"available":true, "enabled":true, "revision":1, "config":null})
    );
}

#[tokio::test]
async fn local_bridge_redeems_once_and_keeps_the_same_account() {
    let disk = tempfile::tempdir().unwrap();
    let store = Store::open(disk.path(), Mode::Local).await.unwrap();
    let app = server(&store).await;
    let local = credentials(
        &app,
        "/api/v1/auth/local",
        json!({"token": store.local_token().unwrap()}),
    )
    .await;
    let local_token = token(&local);
    let book = book(&app, local_token).await;
    let (_, state) = api(&app, local_token, "GET", SETTINGS, Value::Null).await;
    assert_eq!(state["boox"]["available"], true);
    for target in ["kindle", "boox"] {
        let path = format!("/settings?book={book}&lang=zh-CN#send-to-{target}");
        let (status, handoff) = api(
            &app,
            local_token,
            "POST",
            "/api/v1/bridge",
            json!({"path":path}),
        )
        .await;
        assert_eq!(status, StatusCode::OK);
        let one_use = handoff["url"].as_str().unwrap();
        let (status, headers, _) = request(&app, "GET", one_use, &[], Body::empty()).await;
        assert_eq!(status, StatusCode::SEE_OTHER);
        assert_eq!(headers[header::LOCATION], path);
        assert_eq!(headers[header::CACHE_CONTROL], "no-store");
        let cookie = headers[header::SET_COOKIE].to_str().unwrap();
        let (status, _, me) = request(
            &app,
            "GET",
            "/api/v1/me",
            &[("cookie", cookie.split(';').next().unwrap())],
            Body::empty(),
        )
        .await;
        assert_eq!(status, StatusCode::OK);
        assert_eq!(me["id"], local["user"]["id"]);
        assert_eq!(
            request(&app, "GET", one_use, &[], Body::empty()).await.0,
            StatusCode::UNAUTHORIZED
        );
    }
    for path in [
        format!("/settings?book={book}&lang=en&to=other#send-to-boox"),
        format!("/settings?book={book}&lang=ja#send-to-boox"),
        format!("/settings?book={book}&lang=en#send-to-unknown"),
        "/settings?book=https%3A%2F%2Fexample.test&lang=en#send-to-kindle".into(),
    ] {
        assert_eq!(
            api(
                &app,
                local_token,
                "POST",
                "/api/v1/bridge",
                json!({"path":path})
            )
            .await
            .0,
            StatusCode::BAD_REQUEST
        );
    }
}
