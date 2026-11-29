#![allow(dead_code)] // Individual integration test binaries exercise different API operations.
use axum::{
    Json, Router,
    body::{Body, to_bytes},
    http::{HeaderMap, Request, StatusCode, header},
    routing::{get, post},
};
use rd_store::{Mode, NewDocument, Store, User};
use serde_json::{Value, json};
use tempfile::TempDir;
use tower::ServiceExt;

#[derive(Clone)]
pub struct Api {
    pub store: Store,
    pub app: Router,
}
pub struct Reply {
    pub status: StatusCode,
    pub headers: HeaderMap,
    pub text: String,
}
impl Reply {
    pub fn json(&self) -> Value {
        serde_json::from_str(&self.text).unwrap_or_else(|err| panic!("{err}: {}", self.text))
    }
    pub fn expect(&self, code: StatusCode) -> &Self {
        assert_eq!(self.status, code, "response {}", self.text);
        self
    }
}
impl Api {
    pub fn new(store: Store) -> Self {
        // Exercise the same mount and method merge as rd-api, including a credential-minting route.
        let api = rd_store::router().merge(
            Router::new()
                .route("/docs", post(|_: User| async {}))
                .route("/docs/{id}/file", get(|_: User| async {}))
                .route("/docs/{id}/annotated.pdf", get(|_: User| async {}))
                .route("/bridge", post(|_: User| async {})),
        );
        let app = Router::new()
            .nest("/api/v1", api)
            .route("/opds", get(|u: User| async move { Json(u) }))
            .with_state(store.clone());
        Self { store, app }
    }
    pub async fn call(&self, method: &str, path: &str, token: &str, body: Value) -> Reply {
        let mut req = Request::builder().method(method).uri(if path == "/opds" {
            path.to_owned()
        } else {
            format!("/api/v1{path}")
        });
        if let Some(cookie) = token.strip_prefix("cookie=") {
            req = req.header(header::COOKIE, cookie);
        } else if !token.is_empty() {
            req = req.header(header::AUTHORIZATION, format!("Bearer {token}"));
        }
        let body = if body.is_null() {
            Body::empty()
        } else {
            req = req.header(header::CONTENT_TYPE, "application/json");
            Body::from(body.to_string())
        };
        let response = self
            .app
            .clone()
            .oneshot(req.body(body).unwrap())
            .await
            .unwrap();
        let (parts, body) = response.into_parts();
        Reply {
            status: parts.status,
            headers: parts.headers,
            text: String::from_utf8(to_bytes(body, 16 * 1024 * 1024).await.unwrap().to_vec())
                .unwrap(),
        }
    }
    pub async fn get(&self, path: &str, token: &str) -> Value {
        self.call("GET", path, token, Value::Null)
            .await
            .expect(StatusCode::OK)
            .json()
    }
    pub async fn post(&self, path: &str, token: &str, data: Value) -> Value {
        self.call("POST", path, token, data)
            .await
            .expect(StatusCode::OK)
            .json()
    }
    pub async fn register(&self, name: &str) -> Value {
        self.post("/auth/register", "", credentials(name)).await
    }
    pub async fn member(&self, admin: &str, name: &str) -> Value {
        self.post("/users", admin, credentials(name)).await;
        self.post("/auth/login", "", credentials(name)).await
    }
}
pub async fn local() -> (TempDir, Api, String, User) {
    let root = TempDir::new().unwrap();
    let store = Store::open(root.path(), Mode::Local).await.unwrap();
    let (token, user) = store
        .exchange_local(store.local_token().unwrap())
        .await
        .unwrap();
    (root, Api::new(store), token, user)
}
pub fn credentials(name: &str) -> Value {
    json!({"name":name,"password":"my-test-passphrase"})
}
pub fn book(title: &str, size: i64) -> NewDocument {
    NewDocument {
        hash: blake3::hash(title.as_bytes()).to_hex().to_string(),
        title: title.into(),
        authors: "Ursula".into(),
        lang: "en".into(),
        kind: "fixed".into(),
        format: "PDF".into(),
        pages: 2,
        size,
        parts: vec![
            "Café on the shelf. 这里有一只熊猫。".into(),
            "Second searchable page".into(),
        ],
    }
}
pub fn loc(index: u32) -> Value {
    json!({"v":1,"kind":"fixed","page":index})
}
pub fn note(id: &str, text: &str) -> Value {
    json!({"id":id,"type":"note","note":text,"quote":"original quote","locator_start":loc(0),"locator_end":loc(1),"tags":["reading"]})
}
pub fn text<'a>(v: &'a Value, key: &str) -> &'a str {
    v[key].as_str().unwrap()
}
