mod common;
use axum::http::{StatusCode as S, header};
use common::*;
use rd_store::{Mode, Store};
use serde_json::{Value, json};
use tempfile::TempDir;

#[tokio::test]
async fn first_admin_race_keys_invites_and_revocation() {
    let root = TempDir::new().unwrap();
    let a = Api::new(Store::open(root.path(), Mode::Server).await.unwrap());
    let b = Api::new(Store::open(root.path(), Mode::Server).await.unwrap());
    assert_eq!(
        a.get("/status", "").await,
        json!({"registered":false,"mode":"server"})
    );
    let (one, two) = tokio::join!(
        a.call("POST", "/auth/register", "", credentials("Alice")),
        b.call("POST", "/auth/register", "", credentials("Bob"))
    );
    let (first, loser) = if one.status == S::OK {
        (one, two)
    } else {
        (two, one)
    };
    loser.expect(S::FORBIDDEN);
    let signed = first.expect(S::OK).json();
    assert_eq!(signed["user"]["role"], "admin");
    let tok = text(&signed, "token");
    assert_eq!(
        a.store.session_user(tok).await.unwrap().id,
        signed["user"]["id"]
    );
    assert_eq!(
        first.headers[header::SET_COOKIE],
        rd_store::session_cookie(tok)
    );
    let cookie = format!("cookie=lampbean_session={tok}");
    assert_eq!(a.get("/me", &cookie).await["id"], signed["user"]["id"]);
    assert_eq!(a.get("/users", tok).await.as_array().unwrap().len(), 1);
    a.call(
        "DELETE",
        &format!("/users/{}", signed["user"]["id"].as_str().unwrap()),
        tok,
        Value::Null,
    )
    .await
    .expect(S::CONFLICT);

    let invitation = a.post("/invites", tok, json!({})).await;
    let mut registration = credentials("Reader");
    registration["invite"] = invitation["token"].clone();
    let member = a.post("/auth/register", "", registration.clone()).await;
    let mt = text(&member, "token");
    registration["name"] = json!("Another");
    a.call("POST", "/auth/register", "", registration)
        .await
        .expect(S::FORBIDDEN);
    for (method, path, body) in [
        ("GET", "/users", Value::Null),
        ("POST", "/invites", json!({})),
        ("POST", "/users", credentials("Bad")),
        ("PATCH", "/me", json!({"role":"admin"})),
    ] {
        a.call(method, path, mt, body).await.expect(S::FORBIDDEN);
    }
    let key = a
        .post("/keys", tok, json!({"name":"script","scope":"read"}))
        .await;
    let kt = text(&key, "token");
    assert_eq!(
        a.store.session_user(kt).await.unwrap_err().status,
        S::UNAUTHORIZED
    );
    assert_eq!(b.get("/docs", kt).await, json!([]));
    assert!(a.get("/keys", tok).await[0].get("token").is_none());
    for (method, path) in [
        ("GET", "/users"),
        ("GET", "/keys"),
        ("GET", "/auth/sessions"),
        ("POST", "/docs"),
        ("POST", "/bridge"),
        ("POST", "/sync/pull"),
    ] {
        a.call(method, path, kt, json!({}))
            .await
            .expect(S::FORBIDDEN);
    }
    let opds = a
        .post("/keys", mt, json!({"name":"catalog","scope":"opds"}))
        .await;
    let ot = text(&opds, "token");
    a.get("/opds", ot).await;
    a.call("GET", "/docs/x/file", ot, Value::Null)
        .await
        .expect(S::OK);
    a.call("GET", "/docs/x/annotated.pdf", kt, Value::Null)
        .await
        .expect(S::OK);
    a.call("GET", "/docs/x/annotated.pdf", ot, Value::Null)
        .await
        .expect(S::FORBIDDEN);
    a.call("GET", "/docs", ot, Value::Null)
        .await
        .expect(S::FORBIDDEN);
    a.call(
        "GET",
        "/me",
        &format!("cookie=lampbean_session={ot}"),
        Value::Null,
    )
    .await
    .expect(S::UNAUTHORIZED);
    let mcp = a
        .post("/keys", mt, json!({"name":"reader client","scope":"mcp"}))
        .await;
    let mcp_token = text(&mcp, "token");
    assert_eq!(
        b.store.mcp_user(mcp_token).await.unwrap().id,
        member["user"]["id"]
    );
    for token in [mt, kt, ot] {
        assert_eq!(
            a.store.mcp_user(token).await.unwrap_err().status,
            S::UNAUTHORIZED
        );
    }
    a.call("GET", "/docs", mcp_token, Value::Null)
        .await
        .expect(S::FORBIDDEN);
    let revoke = format!("/keys/{}", text(&key, "id"));
    a.call("DELETE", &revoke, mt, Value::Null)
        .await
        .expect(S::NOT_FOUND);
    a.call("DELETE", &revoke, tok, Value::Null)
        .await
        .expect(S::NO_CONTENT);
    b.call("GET", "/docs", kt, Value::Null)
        .await
        .expect(S::UNAUTHORIZED);

    let path = format!("/users/{}", text(&member["user"], "id"));
    a.call(
        "PATCH",
        &path,
        tok,
        json!({"quota_bytes":17,"tz":"Asia/Shanghai"}),
    )
    .await
    .expect(S::OK);
    assert_eq!(b.get("/me", mt).await["quota_bytes"], 17);
    a.call("DELETE", &path, tok, Value::Null)
        .await
        .expect(S::NO_CONTENT);
    assert_eq!(
        b.store.mcp_user(mcp_token).await.unwrap_err().status,
        S::UNAUTHORIZED
    );
    b.call("GET", "/me", mt, Value::Null)
        .await
        .expect(S::UNAUTHORIZED);
    assert_eq!(
        a.store.session_user(mt).await.unwrap_err().status,
        S::UNAUTHORIZED
    );
    b.call("GET", "/opds", ot, Value::Null)
        .await
        .expect(S::UNAUTHORIZED);
    a.call("POST", "/auth/login", "", credentials("reader"))
        .await
        .expect(S::UNAUTHORIZED);
    a.call("PATCH", &path, tok, json!({"disabled":false}))
        .await
        .expect(S::OK);
    let login = a.post("/auth/login", "", credentials("reader")).await;
    a.call("POST", "/auth/logout", text(&login, "token"), Value::Null)
        .await
        .expect(S::NO_CONTENT);
    a.call("GET", "/me", text(&login, "token"), Value::Null)
        .await
        .expect(S::UNAUTHORIZED);
    assert_eq!(
        a.store
            .session_user(text(&login, "token"))
            .await
            .unwrap_err()
            .status,
        S::UNAUTHORIZED
    );
}

#[tokio::test]
async fn environment_and_http_registration_compete_for_one_admin() {
    let root = TempDir::new().unwrap();
    let env = Store::open(root.path(), Mode::Server).await.unwrap();
    let http = Api::new(Store::open(root.path(), Mode::Server).await.unwrap());
    let (provisioned, registration) = tokio::join!(
        env.bootstrap_admin("from-env", "from-env-password".into()),
        http.call("POST", "/auth/register", "", credentials("from-web"))
    );
    let (owner_name, credentials) = if provisioned.unwrap() {
        registration.expect(S::FORBIDDEN);
        (
            "from-env",
            json!({"name":"from-env","password":"from-env-password"}),
        )
    } else {
        registration.expect(S::OK);
        ("from-web", credentials("from-web"))
    };
    let session = http.post("/auth/login", "", credentials).await;
    let users = http.get("/users", text(&session, "token")).await;
    assert_eq!(users.as_array().unwrap().len(), 1);
    assert_eq!(users[0]["name"], owner_name);
    assert_eq!(users[0]["role"], "admin");
}

#[tokio::test]
async fn environment_bootstrap_claims_local_data_and_requires_a_fresh_login() {
    let (root, local, token, owner) = local().await;
    let book = local
        .store
        .import(&owner.id, book("local shelf", 4))
        .await
        .unwrap();
    assert_eq!(
        local
            .store
            .bootstrap_admin("server", "from-env-password".into())
            .await
            .unwrap_err()
            .status,
        S::FORBIDDEN
    );
    let server = Api::new(Store::open(root.path(), Mode::Server).await.unwrap());
    assert!(!server.store.status().await.unwrap().registered);
    assert!(
        server
            .store
            .bootstrap_admin("server", "from-env-password".into())
            .await
            .unwrap()
    );
    assert!(
        !server
            .store
            .bootstrap_admin("replacement", "different-password".into())
            .await
            .unwrap()
    );
    assert_eq!(
        server.store.session_user(&token).await.unwrap_err().status,
        S::UNAUTHORIZED
    );
    let count: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM auth_sessions")
        .fetch_one(server.store.pool())
        .await
        .unwrap();
    assert_eq!(count, 0);
    let login = server
        .post(
            "/auth/login",
            "",
            json!({"name":"server","password":"from-env-password"}),
        )
        .await;
    assert_eq!(login["user"]["id"], owner.id);
    assert_eq!(
        server.get("/docs", text(&login, "token")).await[0]["id"],
        book.id
    );
}

#[tokio::test]
async fn local_token_is_single_use_and_server_claim_preserves_ownership() {
    let root = TempDir::new().unwrap();
    let store = Store::open(root.path(), Mode::Local).await.unwrap();
    let api = Api::new(store.clone());
    let bootstrap = store.local_token().unwrap();
    api.call("GET", "/me", bootstrap, Value::Null)
        .await
        .expect(S::UNAUTHORIZED);
    let (one, two) = tokio::join!(
        api.call("POST", "/auth/local", bootstrap, Value::Null),
        api.call("POST", "/auth/local", "", json!({"token":bootstrap}))
    );
    let (first, loser) = if one.status == S::OK {
        (one, two)
    } else {
        (two, one)
    };
    let session = first.expect(S::OK).json();
    loser.expect(S::UNAUTHORIZED);
    let local_id = text(&session["user"], "id");
    let book = store
        .import(local_id, book("From local reader", 4))
        .await
        .unwrap();
    let second_store = Store::open(root.path(), Mode::Local).await.unwrap();
    let server = Api::new(Store::open(root.path(), Mode::Server).await.unwrap());
    server
        .call("GET", "/me", text(&session, "token"), Value::Null)
        .await
        .expect(S::UNAUTHORIZED);
    server
        .call(
            "POST",
            "/auth/local",
            second_store.local_token().unwrap(),
            Value::Null,
        )
        .await
        .expect(S::UNAUTHORIZED);
    let owner = server.register("admin").await;
    assert_eq!(owner["user"]["id"], local_id);
    assert_eq!(
        server.get("/docs", text(&owner, "token")).await[0]["id"],
        book.id
    );
    let trusted = server.store.issue_session(local_id).await.unwrap();
    assert_eq!(server.get("/me", &trusted).await["name"], "admin");
    server
        .call("GET", "/me", text(&session, "token"), Value::Null)
        .await
        .expect(S::UNAUTHORIZED);
    assert!(
        second_store
            .exchange_local(second_store.local_token().unwrap())
            .await
            .is_err()
    );
    assert!(Store::open(root.path(), Mode::Local).await.is_err());
}

#[tokio::test]
async fn self_registration_is_opt_in_and_two_admins_cannot_remove_the_last_admin() {
    let root = TempDir::new().unwrap();
    let a = Api::new(Store::open(root.path(), Mode::Server).await.unwrap());
    let b = Api::new(Store::open(root.path(), Mode::Server).await.unwrap());
    let first = a.register("first").await;
    let t = text(&first, "token");
    assert_eq!(
        a.get("/settings/registration", t).await,
        json!({"open":false})
    );
    a.call("PATCH", "/settings/registration", t, json!({"open":true}))
        .await
        .expect(S::OK);
    let mut request = credentials("signup");
    request["role"] = json!("admin");
    let member = b.post("/auth/register", "", request).await;
    assert_eq!(member["user"]["role"], "member");
    b.call(
        "PATCH",
        "/settings/registration",
        text(&member, "token"),
        json!({"open":false}),
    )
    .await
    .expect(S::FORBIDDEN);
    a.call("PATCH", "/settings/registration", t, json!({"open":false}))
        .await
        .expect(S::OK);
    b.call("POST", "/auth/register", "", credentials("closed"))
        .await
        .expect(S::FORBIDDEN);
    let mut input = credentials("second");
    input["role"] = json!("admin");
    let created = a.post("/users", t, input).await;
    let second = b.post("/auth/login", "", credentials("second")).await;
    let one = format!("/users/{}", text(&first["user"], "id"));
    let two = format!("/users/{}", text(&created, "id"));
    assert_eq!(a.get(&two, t).await["name"], "second");
    let (r, s) = tokio::join!(
        a.call("PATCH", &one, t, json!({"role":"member"})),
        b.call(
            "PATCH",
            &two,
            text(&second, "token"),
            json!({"role":"member"})
        )
    );
    assert!(matches!(
        (r.status, s.status),
        (S::OK, S::CONFLICT) | (S::CONFLICT, S::OK)
    ));
}
