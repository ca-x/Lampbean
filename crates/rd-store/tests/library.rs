mod common;
use axum::http::StatusCode as S;
use common::*;
use rd_store::{Mode, Store};
use serde_json::{Value, json};
use tempfile::TempDir;

#[tokio::test]
async fn bulk_trash_validates_the_entire_selection_and_publishes_each_delete_once() {
    let root = TempDir::new().unwrap();
    let a = Api::new(Store::open(root.path(), Mode::Server).await.unwrap());
    let b = Api::new(Store::open(root.path(), Mode::Server).await.unwrap());
    let owner = a.register("owner").await;
    let token = text(&owner, "token");
    let owner_id = text(&owner["user"], "id");
    let other = a.member(token, "other").await;
    let first = a.store.import(owner_id, book("first", 14)).await.unwrap();
    let second = a.store.import(owner_id, book("second", 9)).await.unwrap();
    let foreign = a
        .store
        .import(text(&other["user"], "id"), book("first", 14))
        .await
        .unwrap();
    let cursor = a.store.pull(owner_id, 0, 100).await.unwrap().cursor;
    let batch = json!({"doc_ids":[second.id, first.id, first.id]});

    let key = a
        .post("/keys", token, json!({"name":"reader","scope":"read"}))
        .await;
    for (auth, status) in [("", S::UNAUTHORIZED), (text(&key, "token"), S::FORBIDDEN)] {
        a.call("DELETE", "/docs", auth, batch.clone())
            .await
            .expect(status);
    }
    for (body, status) in [
        (json!({}), S::UNPROCESSABLE_ENTITY),
        (json!({"doc_ids":"book"}), S::UNPROCESSABLE_ENTITY),
        (json!({"doc_ids":[]}), S::BAD_REQUEST),
        (json!({"doc_ids":vec![&first.id; 257]}), S::BAD_REQUEST),
        (json!({"doc_ids":[first.id, ""]}), S::BAD_REQUEST),
        (json!({"doc_ids":[first.id, "missing"]}), S::NOT_FOUND),
        (json!({"doc_ids":[first.id, foreign.id]}), S::NOT_FOUND),
    ] {
        a.call("DELETE", "/docs", token, body).await.expect(status);
    }
    // Fail the second update after the first document and its sync entry were written.
    sqlx::raw_sql(
        "CREATE TRIGGER fail_second_trash BEFORE UPDATE OF deleted_at ON documents
        WHEN NEW.deleted_at IS NOT NULL AND EXISTS (
            SELECT 1 FROM documents WHERE user_id = NEW.user_id AND deleted_at IS NOT NULL
        ) BEGIN SELECT RAISE(ABORT, 'simulated write failure'); END;",
    )
    .execute(a.store.pool())
    .await
    .unwrap();
    a.call("DELETE", "/docs", token, batch.clone())
        .await
        .expect(S::INTERNAL_SERVER_ERROR);
    sqlx::query("DROP TRIGGER fail_second_trash")
        .execute(a.store.pool())
        .await
        .unwrap();
    assert!(
        a.store
            .pull(owner_id, cursor, 100)
            .await
            .unwrap()
            .changes
            .is_empty()
    );
    assert_eq!(a.get("/trash", token).await, json!([]));

    let (one, two) = tokio::join!(
        a.call("DELETE", "/docs", token, batch.clone()),
        b.call("DELETE", "/docs", token, batch.clone()),
    );
    let (success, repeated) = if one.status.is_success() {
        (one, two)
    } else {
        (two, one)
    };
    assert!(success.expect(S::NO_CONTENT).text.is_empty());
    repeated.expect(S::NOT_FOUND);
    let changes = a.store.pull(owner_id, cursor, 100).await.unwrap().changes;
    assert_eq!(changes.len(), 2);
    assert!(changes.iter().all(|c| c.op == rd_store::ChangeOp::Delete));
    assert_ne!(changes[0].doc_id, changes[1].doc_id);
    assert_eq!(a.get("/docs", token).await, json!([]));
    assert_eq!(
        a.get("/docs", text(&other, "token")).await[0]["id"],
        foreign.id
    );
    a.post(&format!("/trash/{}/restore", first.id), token, Value::Null)
        .await;
    a.call("DELETE", "/docs", token, batch)
        .await
        .expect(S::NOT_FOUND);
    assert!(a.store.document(owner_id, &first.id).await.is_ok());
    a.call(
        "DELETE",
        "/docs",
        token,
        json!({"doc_ids":vec![&first.id; 256]}),
    )
    .await
    .expect(S::NO_CONTENT);
}

#[tokio::test]
async fn owner_scoping_applies_to_every_domain_and_admin_data() {
    let root = TempDir::new().unwrap();
    let api = Api::new(Store::open(root.path(), Mode::Server).await.unwrap());
    let admin = api.register("Admin").await;
    let member = api.member(text(&admin, "token"), "Member").await;
    let mt = text(&member, "token");
    let at = text(&admin, "token");
    let doc = api
        .store
        .import(text(&member["user"], "id"), book("Same content", 75))
        .await
        .unwrap();
    let mine = api
        .store
        .import(text(&admin["user"], "id"), book("Same content", 75))
        .await
        .unwrap();
    assert_ne!(mine.id, doc.id);
    let base = format!("/docs/{}", doc.id);
    let annotations = format!("{base}/annotations");
    api.post(&annotations, mt, note("private", "Hidden annotation"))
        .await;
    let progress = json!({"device_id":"phone","locator":loc(1),"percent":60});
    api.call("PUT", &format!("{base}/progress"), mt, progress.clone())
        .await
        .expect(S::OK);
    assert!(api.get("/docs", mt).await[0]["last_read_at"].is_i64());
    assert_eq!(
        api.get("/docs", at).await[0].get("last_read_at"),
        Some(&Value::Null)
    );
    for (method, suffix, body) in [
        ("GET", "", Value::Null),
        ("PATCH", "", json!({"title":"other"})),
        ("DELETE", "", Value::Null),
        ("GET", "/annotations", Value::Null),
        ("POST", "/annotations", note("x", "data")),
        ("GET", "/annotations/private", Value::Null),
        ("DELETE", "/annotations/private", Value::Null),
        ("PATCH", "/annotations/private", json!({"note":"bad"})),
        ("GET", "/progress", Value::Null),
        ("PUT", "/progress", progress),
        ("GET", "/notes.md", Value::Null),
    ] {
        api.call(method, &format!("{base}{suffix}"), at, body)
            .await
            .expect(S::NOT_FOUND);
    }
    api.call(
        "POST",
        "/sessions/heartbeat",
        at,
        json!({"doc_id":doc.id,"device_id":"phone","active":true}),
    )
    .await
    .expect(S::NOT_FOUND);
    for path in [
        "/annotations",
        "/annotations?q=Hidden",
        "/export/notes?format=json",
        "/stats/books",
        "/stats/daily",
        "/search?q=Hidden",
    ] {
        assert_eq!(api.get(path, at).await, json!([]));
    }
    api.call(
        "GET",
        &format!("/search?q=secret&doc={}", doc.id),
        at,
        Value::Null,
    )
    .await
    .expect(S::NOT_FOUND);
    api.call(
        "POST",
        &format!("/trash/{}/restore", doc.id),
        at,
        Value::Null,
    )
    .await
    .expect(S::NOT_FOUND);
    let id = text(&admin["user"], "id");
    assert_eq!(
        api.store
            .book_annotations(id, &doc.id)
            .await
            .unwrap_err()
            .status,
        S::NOT_FOUND
    );
    assert_eq!(
        api.store
            .replace_parts(id, &doc.id, &[(0, "rogue".into())])
            .await
            .unwrap_err()
            .status,
        S::NOT_FOUND
    );
    let changes = api.post("/sync/pull", at, json!({})).await;
    assert!(
        changes["changes"]
            .as_array()
            .unwrap()
            .iter()
            .all(|c| c["doc_id"] == mine.id)
    );
}

#[tokio::test]
async fn concurrent_quota_dedupe_and_restore_charge_exactly_once() {
    let root = TempDir::new().unwrap();
    let a = Api::new(Store::open(root.path(), Mode::Server).await.unwrap());
    let b = Store::open(root.path(), Mode::Server).await.unwrap();
    let user = a.register("Admin").await;
    let id = text(&user["user"], "id");
    let token = text(&user, "token");
    a.call(
        "PATCH",
        &format!("/users/{id}"),
        token,
        json!({"quota_bytes":100}),
    )
    .await
    .expect(S::OK);
    let (one, two) = tokio::join!(
        a.store.import(id, book("one", 100)),
        b.import(id, book("two", 100))
    );
    let (ok, err) = if one.is_ok() { (one, two) } else { (two, one) };
    let first = ok.unwrap();
    assert_eq!(err.unwrap_err().code, "quota_exceeded");
    let dup = b.import(id, book(&first.title, 100)).await.unwrap();
    assert_eq!(first.id, dup.id);
    let restore = format!("/trash/{}/restore", first.id);
    a.call("DELETE", &format!("/docs/{}", first.id), token, Value::Null)
        .await
        .expect(S::NO_CONTENT);
    assert_eq!(a.get("/trash", token).await[0]["id"], first.id);
    let (one, two) = tokio::join!(
        a.store.import(id, book("shared", 60)),
        b.import(id, book("shared", 60))
    );
    let shared = one.unwrap();
    assert_eq!(two.unwrap().id, shared.id);
    assert_eq!(a.get("/docs", token).await.as_array().unwrap().len(), 1);
    a.call("POST", &restore, token, Value::Null)
        .await
        .expect(S::PAYLOAD_TOO_LARGE);
    assert_eq!(
        b.import(id, book(&first.title, 100))
            .await
            .unwrap_err()
            .code,
        "quota_exceeded"
    );
    a.call(
        "DELETE",
        &format!("/docs/{}", shared.id),
        token,
        Value::Null,
    )
    .await
    .expect(S::NO_CONTENT);
    let restored = a.post(&restore, token, Value::Null).await;
    assert_eq!(restored["id"], first.id);
    assert_eq!(a.get("/trash", token).await.as_array().unwrap().len(), 1);
}

#[tokio::test]
async fn metadata_annotations_exports_and_reindexed_pages_follow_trash() {
    let (_root, api, token, user) = local().await;
    let doc = api
        .store
        .import(&user.id, book("Old title", 25))
        .await
        .unwrap();
    let base = format!("/docs/{}", doc.id);
    assert_eq!(api.get(&base, &token).await["format"], "pdf");
    assert_eq!(
        api.get("/search?q=cafe", &token).await[0]["locator"]["page"],
        0
    );
    // Native FTS syntax characters are treated as user text.
    api.call("GET", "/search?q=%22%2A%28%29", &token, Value::Null)
        .await
        .expect(S::OK);
    let cjk = api.get("/search?q=%E7%86%8A%E7%8C%AB", &token).await;
    assert_eq!(cjk[0]["locator"]["page"], 0);
    assert_eq!(cjk[0]["source"], "part");
    assert_eq!(api.get("/search?q=cafe&offset=1", &token).await, json!([]));
    assert!(cjk[0]["quote"].as_str().unwrap().contains("熊猫"));
    api.call(
        "PATCH",
        &base,
        &token,
        json!({"title":"Replacement","authors":"Le Guin"}),
    )
    .await
    .expect(S::OK);
    assert_eq!(api.get("/search?q=Old", &token).await, json!([]));
    let metadata = api.get("/search?q=Guin", &token).await;
    assert_eq!(metadata[0]["title"], "Replacement");
    assert_eq!(metadata[0]["source"], "metadata");
    let parts = [(0, "OCR replacement".to_owned()), (4, "outside".into())];
    assert!(
        api.store
            .replace_parts(&user.id, &doc.id, &parts)
            .await
            .is_err()
    );
    assert_eq!(
        api.get("/search?q=cafe", &token)
            .await
            .as_array()
            .unwrap()
            .len(),
        1
    );
    api.store
        .replace_parts(&user.id, &doc.id, &parts[..1])
        .await
        .unwrap();
    assert_eq!(api.get("/search?q=cafe", &token).await, json!([]));
    assert_eq!(
        api.get("/search?q=OCR", &token).await[0]["locator"]["page"],
        0
    );
    assert_eq!(
        api.get("/search?q=Second", &token).await[0]["locator"]["page"],
        1
    );

    let path = format!("{base}/annotations");
    let note = api.post(&path, &token, note("a", "Thoughtful")).await;
    assert!(note["seq"].as_i64().unwrap() > 0);
    let item = format!("{path}/a");
    api.call(
        "PATCH",
        &item,
        &token,
        json!({"note":"Different","locator_end":null,"tags":["tagone"]}),
    )
    .await
    .expect(S::OK);
    assert!(api.get(&item, &token).await["locator_end"].is_null());
    assert_eq!(
        api.get("/annotations?q=Thoughtful", &token).await,
        json!([])
    );
    assert_eq!(
        api.get("/annotations?q=tagone", &token).await[0]["note"],
        "Different"
    );
    let perbook = api
        .call("GET", &format!("{base}/notes.md"), &token, Value::Null)
        .await;
    assert!(perbook.expect(S::OK).text.contains("## Replacement"));
    assert!(perbook.text.contains("> original quote") && perbook.text.contains("Different"));
    let exported = api.store.book_annotations(&user.id, &doc.id).await.unwrap();
    assert_eq!(
        serde_json::to_value(exported).unwrap(),
        api.get(&path, &token).await
    );
    assert_eq!(
        api.get("/export/notes?format=json", &token).await[0]["id"],
        "a"
    );
    api.call("DELETE", &base, &token, Value::Null)
        .await
        .expect(S::NO_CONTENT);
    assert_eq!(api.get("/annotations", &token).await, json!([]));
    assert_eq!(
        api.store
            .book_annotations(&user.id, &doc.id)
            .await
            .unwrap_err()
            .status,
        S::NOT_FOUND
    );
    assert_eq!(api.get("/search?q=Different", &token).await, json!([]));
    api.post(&format!("/trash/{}/restore", doc.id), &token, Value::Null)
        .await;
    let note_hit = api.get("/search?q=Different", &token).await;
    assert_eq!(note_hit[0]["doc_id"], doc.id);
    assert_eq!(note_hit[0]["source"], "annotation");
    api.call("DELETE", &item, &token, Value::Null)
        .await
        .expect(S::NO_CONTENT);
    assert_eq!(api.get("/search?q=Different", &token).await, json!([]));
    assert_eq!(api.get(&path, &token).await, json!([]));
    assert!(
        api.store
            .book_annotations(&user.id, &doc.id)
            .await
            .unwrap()
            .is_empty()
    );
    let changes = api.post("/sync/pull", &token, json!({})).await;
    assert_eq!(
        changes["changes"].as_array().unwrap().last().unwrap()["op"],
        "delete"
    );
}

#[tokio::test]
async fn device_positions_have_validated_locators_and_independent_history() {
    let (_root, api, token, user) = local().await;
    let doc = api
        .store
        .import(&user.id, book("Reading progress", 3))
        .await
        .unwrap();
    let path = format!("/docs/{}/progress", doc.id);
    assert_eq!(api.get(&path, &token).await, Value::Null);
    for (device, page, percent) in [("phone", 1, 80.), ("tablet", 0, 10.)] {
        api.call(
            "PUT",
            &path,
            &token,
            json!({"device_id":device,"locator":loc(page),"percent":percent}),
        )
        .await
        .expect(S::OK);
    }
    assert_eq!(api.get(&path, &token).await["device_id"], "tablet");
    assert_eq!(
        api.get(&format!("{path}?device_id=phone"), &token).await["percent"],
        80.
    );
    assert_eq!(api.get("/docs", &token).await[0]["percent"], 10.);
    for invalid in [
        loc(2),
        json!({"v":1,"kind":"reflow","section":0}),
        json!({"v":2,"kind":"fixed","page":0}),
        json!({"v":1,"kind":"fixed","page":0,"rect":[0.5,0.1,0.1,0.7]}),
        json!({"v":1,"kind":"fixed","page":0,"doc_hash":"wrong"}),
    ] {
        api.call(
            "PUT",
            &path,
            &token,
            json!({"device_id":"phone","locator":invalid,"percent":1}),
        )
        .await
        .expect(S::BAD_REQUEST);
    }
    api.call(
        "PUT",
        &path,
        &token,
        json!({"device_id":"phone","locator":loc(0),"percent":101}),
    )
    .await
    .expect(S::BAD_REQUEST);
    let mut publication = book("Reflow", 3);
    publication.kind = "reflow".into();
    let reflow = api.store.import(&user.id, publication).await.unwrap();
    let locator = json!({"v":1,"kind":"reflow","section":1,"para":4,"offset":7,"cfi":"/6/8","doc_hash":format!("blake3:{}",reflow.hash)});
    let path = format!("/docs/{}/progress", reflow.id);
    api.call(
        "PUT",
        &path,
        &token,
        json!({"device_id":"tablet","locator":locator,"percent":44}),
    )
    .await
    .expect(S::OK);
    assert_eq!(api.get(&path, &token).await["locator"], locator);
}

#[tokio::test]
async fn expired_trash_reimport_clears_attachments_and_preserves_blob_identity() {
    let (_root, api, token, user) = local().await;
    let source = book("Expired book", 5);
    let doc = api.store.import(&user.id, source.clone()).await.unwrap();
    let path = format!("/docs/{}", doc.id);
    api.post(
        &format!("{path}/annotations"),
        &token,
        note("old", "discarded note"),
    )
    .await;
    api.call(
        "PUT",
        &format!("{path}/progress"),
        &token,
        json!({"device_id":"phone","locator":loc(1),"percent":100}),
    )
    .await
    .expect(S::OK);
    api.call("DELETE", &path, &token, Value::Null)
        .await
        .expect(S::NO_CONTENT);
    sqlx::query("UPDATE documents SET deleted_at=unixepoch()-31*86400 WHERE id=?")
        .bind(&doc.id)
        .execute(api.store.pool())
        .await
        .unwrap();
    assert_eq!(api.get("/trash", &token).await, json!([]));
    api.call(
        "POST",
        &format!("/trash/{}/restore", doc.id),
        &token,
        Value::Null,
    )
    .await
    .expect(S::NOT_FOUND);
    let new = api.store.import(&user.id, source).await.unwrap();
    assert_eq!(new.hash, doc.hash);
    assert_eq!(new.percent, 0.);
    assert_eq!(api.get("/annotations", &token).await, json!([]));
    assert_eq!(api.get("/search?q=discarded", &token).await, json!([]));
    assert_eq!(
        api.get(&format!("/docs/{}/progress", new.id), &token).await,
        Value::Null
    );
}

#[tokio::test]
async fn permanent_removal_keeps_session_totals_tombstones_and_a_fresh_reimport() {
    let (_root, api, token, user) = local().await;
    let source = book("A private reading journal", 40);
    let doc = api.store.import(&user.id, source.clone()).await.unwrap();
    let resource = format!("/docs/{}", doc.id);
    let old_note = api
        .post(
            &format!("{resource}/annotations"),
            &token,
            note("margin", "purge-this-phrase"),
        )
        .await;
    api.call(
        "PUT",
        &format!("{resource}/progress"),
        &token,
        json!({"device_id":"phone","locator":loc(1),"percent":62}),
    )
    .await
    .expect(S::OK);
    let session = json!({"device_id":"phone","changes":[{"op_id":"reading","entity":"session",
        "id":"actual-session","doc_id":doc.id,"op":"upsert","data":{"started_at":1704067200,"last_at":1704067242,"active_secs":42}}]});
    api.post("/sync/push", &token, session).await;
    let before = api.get("/stats/books", &token).await;
    assert_eq!(before[0]["seconds"], 42);
    api.call("DELETE", &resource, &token, Value::Null)
        .await
        .expect(S::NO_CONTENT);
    let since = api.store.pull(&user.id, 0, 100).await.unwrap().cursor;
    let hashes = api
        .store
        .purge_trash(&user.id, vec![doc.id.clone(), doc.id.clone()])
        .await
        .unwrap();
    assert_eq!(hashes, std::slice::from_ref(&doc.hash));
    assert_eq!(api.get("/trash", &token).await, json!([]));
    api.call(
        "POST",
        &format!("/trash/{}/restore", doc.id),
        &token,
        Value::Null,
    )
    .await
    .expect(S::NOT_FOUND);
    assert_eq!(api.get("/stats/books", &token).await, before);
    let pull = api.post("/sync/pull", &token, json!({"since":since})).await;
    let changes = pull["changes"].as_array().unwrap();
    for entity in ["annotation", "progress", "document"] {
        assert!(
            changes
                .iter()
                .any(|c| c["entity"] == entity && c["op"] == "delete" && c["doc_id"] == doc.id)
        );
    }
    assert!(
        !api.post("/sync/pull", &token, json!({}))
            .await
            .to_string()
            .contains("purge-this-phrase")
    );
    let mark = changes
        .iter()
        .find(|c| c["entity"] == "annotation")
        .unwrap();
    let deleted: rd_store::Annotation = serde_json::from_value(mark["data"].clone()).unwrap();
    assert_eq!(deleted.id, "margin");
    assert!(deleted.deleted_at.is_some());
    assert!(deleted.note.is_empty() && deleted.quote.is_empty());
    let reimported = api.store.import(&user.id, source).await.unwrap();
    assert_ne!(reimported.id, doc.id);
    assert_eq!(reimported.hash, doc.hash);
    // Late edits still receive receipts, so another book's queued edit can run.
    let queued = json!({"device_id":"phone", "changes":[
        {"op_id":"late-note","entity":"annotation","id":"margin","doc_id":doc.id,"op":"upsert","base_seq":old_note["seq"],"data":{"note":"late edit"}},
        {"op_id":"late-doc","entity":"document","id":doc.id,"doc_id":doc.id,"op":"upsert","data":{"title":"resurrected"}},
        {"op_id":"live-doc","entity":"document","id":reimported.id,"doc_id":reimported.id,"op":"upsert","data":{"title":"fresh"}}]});
    let result = api.post("/sync/push", &token, queued.clone()).await;
    assert_eq!(result["results"].as_array().unwrap().len(), 3);
    assert_eq!(api.post("/sync/push", &token, queued).await, result);
    assert_eq!(api.get("/annotations", &token).await, json!([]));
    assert_eq!(
        api.get(&format!("/docs/{}/progress", reimported.id), &token)
            .await,
        Value::Null
    );
    assert_eq!(api.get("/docs", &token).await[0]["title"], "fresh");
    assert_eq!(api.get("/stats/books", &token).await, before);
    api.call("DELETE", "/stats", &token, Value::Null)
        .await
        .expect(S::NO_CONTENT);
    assert_eq!(api.get("/stats/books", &token).await, json!([]));
}

#[tokio::test]
async fn concurrent_restore_and_purge_have_one_winner() {
    let (root, a, token, user) = local().await;
    let b = Api::new(Store::open(root.path(), Mode::Local).await.unwrap());
    let book = a
        .store
        .import(&user.id, book("Concurrent restore", 20))
        .await
        .unwrap();
    a.call("DELETE", &format!("/docs/{}", book.id), &token, Value::Null)
        .await
        .expect(S::NO_CONTENT);
    let restore = format!("/trash/{}/restore", book.id);
    let (restore, purge) = tokio::join!(
        a.call("POST", &restore, &token, Value::Null),
        b.store.purge_trash(&user.id, vec![book.id.clone()]),
    );
    match purge {
        Ok(_) => {
            restore.expect(S::NOT_FOUND);
            assert!(a.store.document(&user.id, &book.id).await.is_err());
        }
        Err(error) => {
            assert_eq!(error.status, S::NOT_FOUND);
            restore.expect(S::OK);
            assert_eq!(
                a.store.document(&user.id, &book.id).await.unwrap().id,
                book.id
            );
        }
    }
}
