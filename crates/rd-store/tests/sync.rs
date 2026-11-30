mod common;
use axum::http::StatusCode as S;
use common::*;
use rd_store::{Mode, Store};
use serde_json::{Value, json};

fn mutation(doc: &str, id: &str, op: &str, base: i64, data: Value) -> Value {
    json!({"op_id":op,"entity":"annotation","id":id,"doc_id":doc,"op":"upsert","base_seq":base,"data":data})
}
fn batch(device: &str, ops: Vec<Value>) -> Value {
    json!({"device_id":device,"changes":ops})
}

#[tokio::test]
async fn concurrent_edit_replay_and_failure_are_atomic_across_connections() {
    let (root, a, token, user) = local().await;
    let b = Api::new(Store::open(root.path(), Mode::Local).await.unwrap());
    let doc = a.store.import(&user.id, book("Sync", 10)).await.unwrap();
    let id = &doc.id;
    let path = format!("/docs/{id}/annotations");
    let mut draft = note("note-a", "Original");
    draft["author_id"] = json!("another-reader");
    let n = a.post(&path, &token, draft).await;
    assert_eq!(n["author_id"], user.id);
    let seq = n["seq"].as_i64().unwrap();
    let first = batch(
        "desktop",
        vec![mutation(
            id,
            "note-a",
            "desk-1",
            seq,
            json!({"note":"Desktop text"}),
        )],
    );
    let second = batch(
        "phone",
        vec![mutation(
            id,
            "note-a",
            "phone-1",
            seq,
            json!({"note":"Phone text", "author_id":"another-reader"}),
        )],
    );
    let (r1, r2) = tokio::join!(
        a.post("/sync/push", &token, first.clone()),
        b.post("/sync/push", &token, second.clone())
    );
    let results = [&r1["results"][0], &r2["results"][0]];
    assert_eq!(results.iter().filter(|r| r["id"] == "note-a").count(), 1);
    assert_eq!(
        results
            .iter()
            .filter(|r| r["conflict_of"] == "note-a")
            .count(),
        1
    );
    let notes = a.get(&path, &token).await;
    assert_eq!(notes.as_array().unwrap().len(), 2);
    for name in ["Desktop text", "Phone text"] {
        assert!(notes.as_array().unwrap().iter().any(|n| n["note"] == name));
    }
    let before = a.post("/sync/pull", &token, json!({})).await;
    assert_eq!(a.post("/sync/push", &token, first.clone()).await, r1);
    assert_eq!(a.post("/sync/push", &token, second).await, r2);
    let mut altered = first;
    altered["changes"][0]["data"]["note"] = json!("different request");
    a.call("POST", "/sync/push", &token, altered)
        .await
        .expect(S::CONFLICT);
    let rollback = batch(
        "phone",
        vec![
            mutation(id, "new", "rollback-1", 0, note("new", "Should rollback")),
            mutation(
                "missing",
                "bad",
                "rollback-2",
                0,
                note("bad", "inaccessible"),
            ),
        ],
    );
    a.call("POST", "/sync/push", &token, rollback)
        .await
        .expect(S::NOT_FOUND);
    let nothing = a
        .post("/sync/pull", &token, json!({"since":before["cursor"]}))
        .await;
    assert_eq!(nothing["changes"], json!([]));
    assert_eq!(nothing["cursor"], before["cursor"]);
    assert_eq!(a.get(&path, &token).await, notes);
    let create = batch(
        "phone",
        vec![mutation(
            id,
            "new",
            "rollback-1",
            0,
            note("new", "actually committed"),
        )],
    );
    let (same1, same2) = tokio::join!(
        a.post("/sync/push", &token, create.clone()),
        b.post("/sync/push", &token, create)
    );
    assert_eq!(same1, same2);
    assert_eq!(a.get(&path, &token).await.as_array().unwrap().len(), 3);

    let mut cursor = 0;
    let mut sequences = Vec::new();
    loop {
        let page = a
            .post("/sync/pull", &token, json!({"since":cursor,"limit":2}))
            .await;
        for ch in page["changes"].as_array().unwrap() {
            let seq = ch["seq"].as_i64().unwrap();
            assert!(seq > cursor);
            if ch["entity"] == "annotation" {
                assert_eq!(ch["data"]["seq"], seq);
                assert_eq!(ch["data"]["author_id"], user.id);
            }
            sequences.push(seq);
            cursor = seq;
        }
        assert_eq!(page["cursor"], cursor);
        if page["has_more"] == false {
            break;
        }
    }
    assert_eq!(sequences.len(), 5);
}

#[tokio::test]
async fn three_way_merge_preserves_disjoint_fields_and_delete_edit_conflicts() {
    let (_root, api, token, user) = local().await;
    let doc = api
        .store
        .import(&user.id, book("Conflicts", 10))
        .await
        .unwrap();
    let path = format!("/docs/{}/annotations", doc.id);
    let original = api.post(&path, &token, note("n", "Old")).await;
    assert_eq!(original["style"], "highlight");
    let base = original["seq"].as_i64().unwrap();
    let item = format!("{path}/n");
    api.call("PATCH", &item, &token, json!({"color":"red","seq":base}))
        .await
        .expect(S::OK);
    // Full offline records include stale, unchanged color/quote/locators.
    let mut edit = original.clone();
    edit["note"] = json!("New text");
    edit["style"] = json!("wavy");
    let merged = api
        .post(
            "/sync/push",
            &token,
            batch("tablet", vec![mutation(&doc.id, "n", "m", base, edit)]),
        )
        .await;
    assert_eq!(merged["results"][0]["id"], "n");
    let live = api.get(&item, &token).await;
    assert_eq!(live["color"], "red");
    assert_eq!(live["note"], "New text");
    assert_eq!(live["style"], "wavy");
    let mut del = mutation(&doc.id, "n", "del", base, Value::Null);
    del["op"] = json!("delete");
    api.post("/sync/push", &token, batch("phone", vec![del.clone()]))
        .await;
    let after = api.get(&path, &token).await;
    assert_eq!(after.as_array().unwrap().len(), 1);
    assert_eq!(after[0]["conflict_of"], "n");
    assert_eq!(after[0]["note"], "New text");
    api.call("GET", &item, &token, Value::Null)
        .await
        .expect(S::NOT_FOUND);
    api.post("/sync/push", &token, batch("phone", vec![del]))
        .await;
    let late = mutation(&doc.id, "n", "late", base, json!({"note":"Offline draft"}));
    let receipt = api
        .post("/sync/push", &token, batch("desktop", vec![late]))
        .await;
    assert_eq!(receipt["results"][0]["conflict_of"], "n");
    assert_eq!(api.get(&path, &token).await.as_array().unwrap().len(), 2);

    let unrelated = mutation(
        &doc.id,
        "n",
        "foreign-base",
        merged["results"][0]["seq"].as_i64().unwrap() + 10000,
        json!({"note":"Bad"}),
    );
    api.call(
        "POST",
        "/sync/push",
        &token,
        batch("tablet", vec![unrelated]),
    )
    .await
    .expect(S::CONFLICT);
}

#[tokio::test]
async fn device_hlc_and_cumulative_sessions_converge_without_duplicate_time() {
    let (_root, api, token, user) = local().await;
    let doc = api
        .store
        .import(&user.id, book("Reading", 10))
        .await
        .unwrap();
    let id = &doc.id;
    let p = |op: &str, ms: i64, percent: f64| json!({"op_id":op,"entity":"progress","id":"phone","doc_id":id,"op":"upsert","base_seq":0,"hlc":{"millis":ms},"data":{"locator":loc(0),"percent":percent}});
    let first = api
        .post(
            "/sync/push",
            &token,
            batch("phone", vec![p("p1", 200, 80.)]),
        )
        .await;
    let older = api
        .post(
            "/sync/push",
            &token,
            batch("phone", vec![p("p2", 100, 10.)]),
        )
        .await;
    assert_eq!(older["results"][0]["seq"], first["results"][0]["seq"]);
    let mut delayed = p("tablet-delayed", 150, 50.);
    delayed["id"] = json!("tablet");
    api.post("/sync/push", &token, batch("tablet", vec![delayed]))
        .await;
    let shelf = api.get("/docs", &token).await;
    assert_eq!(shelf[0]["last_read_at"], 200);
    assert_eq!(shelf[0]["percent"], 80.);
    assert_eq!(
        api.get(&format!("/docs/{id}/progress"), &token).await["percent"],
        80.
    );
    api.call(
        "POST",
        "/sync/push",
        &token,
        batch("tablet", vec![p("wrong-device", 400, 99.)]),
    )
    .await
    .expect(S::BAD_REQUEST);

    let s = json!({"op_id":"session-1","entity":"session","id":"reading-1","doc_id":id,"op":"upsert","base_seq":0,
        "data":{"started_at":1704067190,"last_at":1704067210,"active_secs":20,"days":{"2023-12-31":10,"2024-01-01":10}}});
    let first = api
        .post("/sync/push", &token, batch("phone", vec![s.clone()]))
        .await;
    api.post("/sync/push", &token, batch("phone", vec![s.clone()]))
        .await;
    let mut update = s;
    update["op_id"] = json!("session-2");
    update["base_seq"] = first["results"][0]["seq"].clone();
    update["data"]["last_at"] = json!(1704067220);
    update["data"]["active_secs"] = json!(30);
    update["data"]["days"]["2024-01-01"] = json!(20);
    api.post("/sync/push", &token, batch("phone", vec![update.clone()]))
        .await;
    let book = api.get(&format!("/docs/{id}"), &token).await;
    assert_eq!(book["last_read_at"], 1_704_067_220_000_i64);
    assert_eq!(book["percent"], 80.);
    assert_eq!(
        api.get("/stats/books", &token).await,
        json!([{"doc_id":id,"title":"Reading","seconds":30}])
    );
    assert_eq!(
        api.get("/stats/daily", &token).await,
        json!([{"day":"2023-12-31","seconds":10},{"day":"2024-01-01","seconds":20}])
    );
    update["op_id"] = json!("impossible");
    update["data"]["active_secs"] = json!(45);
    api.call("POST", "/sync/push", &token, batch("phone", vec![update]))
        .await
        .expect(S::BAD_REQUEST);
    let pulse = json!({"doc_id":id,"device_id":"tablet","active":true,"page":0});
    let live = api.post("/sessions/heartbeat", &token, pulse.clone()).await;
    let next = api.post("/sessions/heartbeat", &token, pulse).await;
    assert_eq!(live["id"], next["id"]); // A repeat updates the same live session.
    assert_eq!(
        api.get("/docs", &token).await[0]["last_read_at"],
        next["last_at"].as_i64().unwrap() * 1000
    );
}
