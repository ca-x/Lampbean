mod common;
use axum::http::StatusCode as S;
use common::*;
use rd_store::{Mode, Store};
use serde_json::{Value, json};
use tempfile::TempDir;

#[tokio::test]
async fn collection_crud_and_batch_membership_are_isolated_and_atomic() {
    let root = TempDir::new().unwrap();
    let api = Api::new(Store::open(root.path(), Mode::Server).await.unwrap());
    let second = Api::new(Store::open(root.path(), Mode::Server).await.unwrap());
    let admin = api.register("Admin").await;
    let me = text(&admin, "token");
    let owner = text(&admin["user"], "id");
    let member = api.member(me, "Member").await;
    let other = text(&member, "token");
    let ours = api
        .post("/collections", me, json!({"name":" Books "}))
        .await;
    let theirs = api
        .post("/collections", other, json!({"name":"Books"}))
        .await;
    let group = format!("/collections/{}", text(&ours, "id"));
    let books = format!("{group}/docs");
    assert_eq!(ours["name"], "Books");
    assert_eq!(ours["doc_count"], 0);
    assert_ne!(ours["id"], theirs["id"]);
    api.call("POST", "/collections", me, json!({"name":"books"}))
        .await
        .expect(S::CONFLICT);
    let own1 = api.store.import(owner, book("One", 3)).await.unwrap();
    let own2 = api.store.import(owner, book("Two", 3)).await.unwrap();
    let foreign = api
        .store
        .import(text(&member["user"], "id"), book("One", 3))
        .await
        .unwrap();
    for (method, path, payload) in [
        ("GET", &group, Value::Null),
        ("PATCH", &group, json!({"name":"Rename"})),
        ("DELETE", &group, Value::Null),
        ("GET", &books, Value::Null),
        ("POST", &books, json!({"doc_ids":[foreign.id]})),
    ] {
        api.call(method, path, other, payload)
            .await
            .expect(S::NOT_FOUND);
    }
    api.call("POST", &books, me, json!({"doc_ids":[own1.id,foreign.id]}))
        .await
        .expect(S::NOT_FOUND);
    assert_eq!(api.get(&books, me).await, json!([]));
    let only = format!("{books}/{}", own1.id);
    let (a, b) = tokio::join!(
        api.call("PUT", &only, me, Value::Null),
        second.call("PUT", &only, me, Value::Null)
    );
    a.expect(S::NO_CONTENT);
    b.expect(S::NO_CONTENT);
    api.call(
        "POST",
        &books,
        me,
        json!({"doc_ids":[own1.id,own2.id,own2.id]}),
    )
    .await
    .expect(S::NO_CONTENT);
    assert_eq!(api.get(&group, me).await["doc_count"], 2);
    assert_eq!(api.get(&books, me).await.as_array().unwrap().len(), 2);
    api.call("DELETE", &format!("/docs/{}", own1.id), me, Value::Null)
        .await
        .expect(S::NO_CONTENT);
    assert_eq!(api.get(&group, me).await["doc_count"], 1);
    assert_eq!(api.get(&books, me).await[0]["id"], own2.id);
    api.post(&format!("/trash/{}/restore", own1.id), me, Value::Null)
        .await;
    assert_eq!(api.get(&group, me).await["doc_count"], 2);
    api.call(
        "DELETE",
        &books,
        me,
        json!({"doc_ids":[own2.id,foreign.id]}),
    )
    .await
    .expect(S::NOT_FOUND);
    assert_eq!(api.get(&group, me).await["doc_count"], 2);
    api.call("DELETE", &books, me, json!({"doc_ids":[own2.id]}))
        .await
        .expect(S::NO_CONTENT);
    api.call("DELETE", &only, me, Value::Null)
        .await
        .expect(S::NO_CONTENT);
    api.call("DELETE", &only, me, Value::Null)
        .await
        .expect(S::NO_CONTENT);
    assert_eq!(api.get(&group, me).await["doc_count"], 0);
    let renamed = api
        .call("PATCH", &group, me, json!({"name":"Renamed"}))
        .await
        .expect(S::OK)
        .json();
    assert_eq!(api.get("/collections", me).await, json!([renamed]));
    api.call("PUT", &only, me, Value::Null)
        .await
        .expect(S::NO_CONTENT);
    api.call("DELETE", &group, me, Value::Null)
        .await
        .expect(S::NO_CONTENT);
    assert_eq!(api.get("/collections", me).await, json!([]));
    assert_eq!(api.get("/collections", other).await, json!([theirs]));
    assert_eq!(api.get("/docs", me).await.as_array().unwrap().len(), 2);
}

#[tokio::test]
async fn device_discovery_keeps_owner_names_and_last_successful_sync() {
    let root = TempDir::new().unwrap();
    let api = Api::new(Store::open(root.path(), Mode::Server).await.unwrap());
    let admin = api.register("Admin").await;
    let me = text(&admin, "token");
    let member = api.member(me, "Member").await;
    let other = text(&member, "token");
    assert_eq!(api.get("/devices", me).await, json!([]));
    let doc = api
        .store
        .import(text(&admin["user"], "id"), book("Devices", 3))
        .await
        .unwrap();
    api.call("PUT", "/devices/phone", me, json!({"name":"My phone"}))
        .await
        .expect(S::OK);
    api.call(
        "PUT",
        "/devices/phone",
        other,
        json!({"name":"Their phone"}),
    )
    .await
    .expect(S::OK);
    api.call(
        "PUT",
        &format!("/docs/{}/progress", doc.id),
        me,
        json!({"device_id":"phone","locator":loc(0),"percent":0}),
    )
    .await
    .expect(S::OK);
    let rows = api.get("/devices", me).await;
    assert_eq!(rows[0]["name"], "My phone");
    assert!(rows[0]["last_sync_at"].is_null());
    api.post("/sync/push", me, json!({"device_id":"phone","changes":[]}))
        .await;
    api.post("/sync/pull", me, json!({"device_id":"tablet"}))
        .await;
    api.call(
        "POST",
        "/sync/pull",
        me,
        json!({"device_id":"invalid-attempt","limit":0}),
    )
    .await
    .expect(S::BAD_REQUEST);
    let rows = api.get("/devices", me).await;
    assert_eq!(rows.as_array().unwrap().len(), 2);
    assert!(
        rows.as_array()
            .unwrap()
            .iter()
            .all(|d| d["last_seen"].is_number() && d["last_sync_at"].is_number())
    );
    assert_eq!(api.get("/devices", other).await[0]["name"], "Their phone");
    let key = api
        .post("/keys", me, json!({"name":"Read","scope":"read"}))
        .await;
    api.call("DELETE", "/stats", text(&key, "token"), Value::Null)
        .await
        .expect(S::FORBIDDEN);
    api.call(
        "PUT",
        "/devices/phone",
        text(&key, "token"),
        json!({"name":"Other"}),
    )
    .await
    .expect(S::FORBIDDEN);
}

fn session(doc: &str, op: &str, id: &str, end: i64, secs: i64, day: &str) -> Value {
    json!({"device_id":"reader","changes":[{"op_id":op,"id":id,"doc_id":doc,"entity":"session","op":"upsert","data":{
        "started_at":end-secs,"last_at":end,"active_secs":secs,"days":{day:secs}}}]})
}

#[tokio::test]
async fn goals_clear_and_replayed_offline_stats_respect_privacy_and_owner() {
    let root = TempDir::new().unwrap();
    let api = Api::new(Store::open(root.path(), Mode::Server).await.unwrap());
    let b = Api::new(Store::open(root.path(), Mode::Server).await.unwrap());
    let admin = api.register("Admin").await;
    let me = text(&admin, "token");
    let owner = text(&admin["user"], "id");
    let member = api.member(me, "Member").await;
    let other = text(&member, "token");
    let ours = api.store.import(owner, book("Ours", 5)).await.unwrap();
    let theirs = api
        .store
        .import(text(&member["user"], "id"), book("Theirs", 5))
        .await
        .unwrap();
    let end = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap()
        .as_secs() as i64;
    let tz = if end.rem_euclid(86400) < 180 {
        "Asia/Shanghai"
    } else {
        "UTC"
    };
    api.call("PATCH", "/me", me, json!({"tz":tz}))
        .await
        .expect(S::OK);
    let goal = api.get("/stats/goal", me).await;
    assert_eq!(goal["minutes"], 30);
    assert_eq!(goal["enabled"], true);
    assert_eq!(goal["achieved"], false);
    let day = text(&goal, "day");
    let previous = chrono::NaiveDate::parse_from_str(day, "%Y-%m-%d")
        .unwrap()
        .pred_opt()
        .unwrap()
        .to_string();
    let past = session(&ours.id, "op-y", "yesterday", end - 86400, 10, &previous);
    api.post("/sync/push", me, past).await;
    let activity = session(&ours.id, "op-t", "today", end, 65, day);
    let original = api.post("/sync/push", me, activity.clone()).await;
    let otherday = api.get("/stats/goal", other).await;
    api.post(
        "/sync/push",
        other,
        session(&theirs.id, "op-t", "today", end, 15, text(&otherday, "day")),
    )
    .await;
    let goal = api
        .call("PUT", "/stats/goal", me, json!({"minutes":1}))
        .await
        .expect(S::OK)
        .json();
    assert_eq!(goal["today_seconds"], 65);
    assert_eq!(goal["streak_days"], 2);
    assert_eq!(goal["achieved"], true);
    api.call("PUT", "/stats/goal", me, json!({"minutes":0}))
        .await
        .expect(S::BAD_REQUEST);
    api.call("PUT", "/stats/goal", me, json!({"enabled":false}))
        .await
        .expect(S::OK);
    let beat = json!({"doc_id":ours.id,"device_id":"phone","active":true});
    assert_eq!(
        api.post("/sessions/heartbeat", me, beat.clone()).await,
        json!({"recorded":false})
    );
    api.post(
        "/sync/push",
        me,
        session(&ours.id, "paused-op", "paused", end, 5, day),
    )
    .await;
    assert_eq!(api.get("/stats/goal", me).await["today_seconds"], 65);
    api.call("PUT", "/stats/goal", me, json!({"enabled":true}))
        .await
        .expect(S::OK);
    assert_eq!(
        api.post("/sessions/heartbeat", me, beat).await["recorded"],
        true
    );
    api.post(
        &format!("/docs/{}/annotations", ours.id),
        me,
        note("kept", "Keep this"),
    )
    .await;
    let late = session(&ours.id, "race", "offline", end - 60, 10, day);
    let (clear, race) = tokio::join!(
        api.call("DELETE", "/stats", me, Value::Null),
        b.call("POST", "/sync/push", me, late)
    );
    clear.expect(S::NO_CONTENT);
    race.expect(S::OK);
    assert_eq!(api.get("/stats/daily", me).await, json!([]));
    assert_eq!(api.get("/stats/books", me).await, json!([]));
    assert_eq!(api.post("/sync/push", me, activity.clone()).await, original);
    let mut retry = activity;
    retry["changes"][0]["op_id"] = json!("late-new");
    retry["changes"][0]["base_seq"] = original["results"][0]["seq"].clone();
    api.post("/sync/push", me, retry).await;
    api.post(
        "/sync/push",
        me,
        session(&ours.id, "unseen-op", "old-offline", end - 600, 10, day),
    )
    .await;
    let goal = api.get("/stats/goal", me).await;
    assert_eq!(goal["minutes"], 1);
    assert_eq!(goal["today_seconds"], 0);
    assert_eq!(goal["streak_days"], 0);
    let all = api.post("/sync/pull", me, json!({})).await;
    let records = all["changes"].as_array().unwrap();
    assert!(
        records
            .iter()
            .any(|c| c["entity"] == "session" && c["id"] == "today" && c["op"] == "delete")
    );
    assert!(
        records
            .iter()
            .filter(|c| c["entity"] == "session")
            .all(|c| c["op"] == "delete" && c["data"].is_null())
    );
    let raw: i64 = sqlx::query_scalar("SELECT count(*) FROM heartbeats WHERE user_id=?")
        .bind(owner)
        .fetch_one(api.store.pool())
        .await
        .unwrap();
    assert_eq!(raw, 0);
    assert_eq!(api.get("/annotations", me).await[0]["id"], "kept");
    assert_eq!(api.get("/docs", me).await[0]["id"], ours.id);
    assert_eq!(api.get("/stats/goal", other).await["minutes"], 30);
    assert_eq!(api.get("/stats/books", other).await[0]["seconds"], 15);
}

#[tokio::test]
async fn reading_plan_survives_disable_and_respects_account_privacy_and_revisions() {
    let root = TempDir::new().unwrap();
    let api = Api::new(Store::open(root.path(), Mode::Server).await.unwrap());
    let second = Api::new(Store::open(root.path(), Mode::Server).await.unwrap());
    let admin = api.register("Reader").await;
    let owner = text(&admin["user"], "id");
    let me = text(&admin, "token");
    let second_session = second.post("/auth/login", "", credentials("Reader")).await;
    let device = text(&second_session, "token");
    let other = api.member(me, "Other reader").await;
    let other_token = text(&other, "token");
    // A second login replaced the browser cookie while the original stats form was open.
    let pending = axum::http::Request::builder()
        .method("PUT")
        .uri("/api/v1/stats/goal")
        .header("cookie", format!("lampbean_session={other_token}"))
        .header("x-lampbean-owner", owner)
        .header("content-type", "application/json")
        .body(axum::body::Body::from(r#"{"enabled":false,"minutes":2}"#))
        .unwrap();
    let rejected = tower::ServiceExt::oneshot(api.app.clone(), pending)
        .await
        .unwrap();
    assert_eq!(rejected.status(), S::FORBIDDEN);
    for token in [me, other_token] {
        let goal = api.get("/stats/goal", token).await;
        assert_eq!(goal["minutes"], 30);
        assert_eq!(goal["enabled"], true);
    }
    let path = "/plugins/reading-plan";
    let draft = json!({"revision":1,"name":" Morning pages ","minutes":15});
    let disabled = json!({"enabled":false,"revision":0,"plan":null});
    assert_eq!(api.get(path, me).await, disabled);

    api.call("GET", path, "", Value::Null)
        .await
        .expect(S::UNAUTHORIZED);
    let key = api
        .post("/keys", me, json!({"name":"Reader key","scope":"read"}))
        .await;
    api.call("GET", path, text(&key, "token"), Value::Null)
        .await
        .expect(S::FORBIDDEN);
    api.call(
        "PUT",
        "/reading-plan",
        me,
        json!({"name":"Plan","minutes":15,"revision":0}),
    )
    .await
    .expect(S::FORBIDDEN);
    api.call("PUT", path, me, json!({"revision":0,"enabled":true}))
        .await
        .expect(S::NO_CONTENT);
    api.call("PUT", "/reading-plan", me, draft.clone())
        .await
        .expect(S::NO_CONTENT);
    second
        .call("PUT", "/reading-plan", device, draft.clone())
        .await
        .expect(S::CONFLICT);
    let doc = api.store.import(owner, book("Novel", 5)).await.unwrap();
    let now = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap()
        .as_secs() as i64;
    if now.rem_euclid(86400) < 180 {
        api.call("PATCH", "/me", me, json!({"tz":"Asia/Shanghai"}))
            .await
            .expect(S::OK);
    }
    let stats = api.get("/stats/goal", me).await;
    api.post(
        "/sync/push",
        me,
        session(
            &doc.id,
            "plan-session",
            "plan",
            now,
            65,
            text(&stats, "day"),
        ),
    )
    .await;
    for invalid in ["\0lead", "inside\0name", "tab\t"] {
        api.call(
            "PUT",
            "/reading-plan",
            me,
            json!({"name":invalid,"minutes":15,"revision":2}),
        )
        .await
        .expect(S::BAD_REQUEST);
    }
    let result = second.get(path, device).await;
    assert_eq!(result["plan"]["name"], "Morning pages");
    assert_eq!(result["plan"]["today_seconds"], 65);
    assert_eq!(api.get(path, other_token).await, disabled);
    api.call("PUT", path, me, json!({"revision":2,"enabled":false}))
        .await
        .expect(S::NO_CONTENT);
    assert_eq!(
        second.get(path, device).await,
        json!({"enabled":false,"revision":3,"plan":null})
    );
    for (revision, status) in [(2, S::CONFLICT), (3, S::FORBIDDEN)] {
        second
            .call(
                "PUT",
                "/reading-plan",
                device,
                json!({"name":"A draft","minutes":12,"revision":revision}),
            )
            .await
            .expect(status);
    }
    assert_eq!(api.get("/stats/goal", me).await["enabled"], true);
    api.call("PUT", "/stats/goal", me, json!({"enabled":false}))
        .await
        .expect(S::OK);
    second
        .call("PUT", path, device, json!({"revision":3,"enabled":true}))
        .await
        .expect(S::NO_CONTENT);
    let kept = api.get(path, me).await;
    assert_eq!(kept["plan"]["name"], "Morning pages");
    assert_eq!(kept["plan"]["minutes"], 15);
    assert_eq!(kept["plan"]["today_seconds"], 65);
    assert_eq!(kept["plan"]["tracking_enabled"], false);
    assert_eq!(api.get("/stats/goal", me).await["minutes"], 30);
}
