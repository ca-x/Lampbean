mod common;

use axum::http::StatusCode;
use common::*;
use rd_store::{Mode, Store};
use serde_json::{Value, json};

async fn folder(api: &Api, token: &str, name: &str, parent: Option<&str>) -> String {
    let row = api
        .post("/folders", token, json!({"name":name,"parent_id":parent}))
        .await;
    assert_eq!(row["name"], name.trim());
    assert_eq!(row["parent_id"], json!(parent));
    text(&row, "id").to_owned()
}

#[tokio::test]
async fn folders_are_persistent_and_moves_preserve_the_subtree() {
    let (root, api, token, _) = local().await;
    let top = folder(&api, &token, "  History  ", None).await;
    let child = folder(&api, &token, "Cities", Some(&top)).await;
    let leaf = folder(&api, &token, "Maps", Some(&child)).await;
    let child_path = format!("/folders/{child}");
    api.call(
        "PATCH",
        &child_path,
        &token,
        json!({"parent_id":null,"name":"Places"}),
    )
    .await
    .expect(StatusCode::OK);
    drop(api);
    let api = Api::new(Store::open(root.path(), Mode::Local).await.unwrap());
    assert_eq!(
        api.get(&child_path, &token).await,
        json!({"id":child,"name":"Places","parent_id":null})
    );
    assert_eq!(
        api.get(&format!("/folders/{leaf}"), &token).await["parent_id"],
        child
    );
    assert_eq!(
        api.get("/folders", &token).await.as_array().unwrap().len(),
        3
    );
    api.call("DELETE", &child_path, &token, Value::Null)
        .await
        .expect(StatusCode::NO_CONTENT);
    assert_eq!(
        api.get(&format!("/folders/{leaf}"), &token).await["parent_id"],
        Value::Null
    );
}

async fn move_books(api: &Api, token: &str, target: Option<&str>, ids: &[&str]) -> Reply {
    api.call(
        "PUT",
        "/folders/books",
        token,
        json!({"folder_id":target, "doc_ids":ids}),
    )
    .await
}

#[tokio::test]
async fn grouping_is_atomic_and_empty_folder_deletion_rechecks_current_contents() {
    let (root, api, token, owner) = local().await;
    let second_client = Api::new(Store::open(root.path(), Mode::Local).await.unwrap());
    let parent = folder(&api, &token, "Nature", None).await;
    let source = folder(&api, &token, "Loose notes", Some(&parent)).await;
    let a = api
        .store
        .import(&owner.id, book("Shore", 4))
        .await
        .unwrap()
        .id;
    let b = api
        .store
        .import(&owner.id, book("Water", 4))
        .await
        .unwrap()
        .id;
    move_books(&api, &token, Some(&parent), &[&a])
        .await
        .expect(StatusCode::NO_CONTENT);
    move_books(&api, &token, Some(&source), &[&b])
        .await
        .expect(StatusCode::NO_CONTENT);
    let request = json!({"anchor_id":a,"parent_id":parent,"doc_ids":[b],"name":"Tides"});
    let mut invalid = request.clone();
    invalid["doc_ids"] = json!([b, "missing"]);
    api.call("POST", "/folders/group", &token, invalid)
        .await
        .expect(StatusCode::NOT_FOUND);
    assert_eq!(
        api.get("/folders", &token).await.as_array().unwrap().len(),
        2
    );
    let grouped = api.post("/folders/group", &token, request.clone()).await;
    let group = text(&grouped["folder"], "id");
    assert_eq!(grouped["folder"]["parent_id"], parent);
    assert_eq!(grouped["empty_folders"][0]["id"], source);
    for id in [&a, &b] {
        assert_eq!(
            api.get(&format!("/docs/{id}"), &token).await["folder_id"],
            group
        );
    }
    api.call("POST", "/folders/group", &token, request)
        .await
        .expect(StatusCode::CONFLICT);
    let move_out = json!({"folder_id":parent,"doc_ids":[a,b]});
    let receipt = api
        .call(
            "PUT",
            "/folders/books?report_empty=true",
            &token,
            move_out.clone(),
        )
        .await;
    assert_eq!(
        receipt.expect(StatusCode::OK).json()["empty_folders"],
        json!([grouped["folder"]])
    );
    let replay = api
        .call("PUT", "/folders/books?report_empty=true", &token, move_out)
        .await;
    assert_eq!(replay.json()["empty_folders"], json!([]));
    let guarded = format!("/folders/{group}?if_empty=true");
    // The confirmation is open on one device while another files a book, or creates a child.
    move_books(&second_client, &token, Some(group), &[&a])
        .await
        .expect(StatusCode::NO_CONTENT);
    api.call("DELETE", &guarded, &token, Value::Null)
        .await
        .expect(StatusCode::CONFLICT);
    let child = folder(&second_client, &token, "Insets", Some(group)).await;
    let moved = api
        .call(
            "PUT",
            "/folders/books?report_empty=true",
            &token,
            json!({"folder_id":null,"doc_ids":[a]}),
        )
        .await;
    assert_eq!(moved.json()["empty_folders"], json!([]));
    api.call("DELETE", &guarded, &token, Value::Null)
        .await
        .expect(StatusCode::CONFLICT);
    api.call("DELETE", &format!("/folders/{child}"), &token, Value::Null)
        .await
        .expect(StatusCode::NO_CONTENT);
    api.call("DELETE", &guarded, &token, Value::Null)
        .await
        .expect(StatusCode::NO_CONTENT);
    assert_eq!(
        api.get(&format!("/docs/{b}"), &token).await["folder_id"],
        parent
    );
}

#[tokio::test]
async fn parallel_reparenting_cannot_make_a_cycle_or_leave_a_dangling_book() {
    let (root, a, token, owner) = local().await;
    let b = Api::new(Store::open(root.path(), Mode::Local).await.unwrap());
    let left = folder(&a, &token, "Left", None).await;
    let right = folder(&a, &token, "Right", None).await;
    let left_path = format!("/folders/{left}");
    let right_path = format!("/folders/{right}");
    let (x, y) = tokio::join!(
        a.call("PATCH", &left_path, &token, json!({"parent_id":right})),
        b.call("PATCH", &right_path, &token, json!({"parent_id":left})),
    );
    let (outer, inner) = if x.status == StatusCode::OK {
        y.expect(StatusCode::CONFLICT);
        (&right, &left)
    } else {
        x.expect(StatusCode::CONFLICT);
        y.expect(StatusCode::OK);
        (&left, &right)
    };
    assert_eq!(
        a.get(&format!("/folders/{inner}"), &token).await["parent_id"],
        *outer
    );
    let grandchild = folder(&a, &token, "Deep", Some(inner)).await;
    let outer_path = format!("/folders/{outer}");
    for cycle in [outer, &grandchild] {
        a.call("PATCH", &outer_path, &token, json!({"parent_id":cycle}))
            .await
            .expect(StatusCode::CONFLICT);
    }
    assert_eq!(
        a.get(&outer_path, &token).await.get("parent_id"),
        Some(&Value::Null)
    );

    let book = a.store.import(&owner.id, book("Race", 8)).await.unwrap();
    let selection = [book.id.as_str()];
    let (remove, moved) = tokio::join!(
        a.call("DELETE", &outer_path, &token, Value::Null),
        move_books(&b, &token, Some(outer), &selection),
    );
    remove.expect(StatusCode::NO_CONTENT);
    assert!(matches!(
        moved.status,
        StatusCode::NO_CONTENT | StatusCode::NOT_FOUND
    ));
    assert_eq!(
        a.get(&format!("/docs/{}", book.id), &token)
            .await
            .get("folder_id"),
        Some(&Value::Null)
    );
    assert_eq!(
        b.get(&format!("/folders/{inner}"), &token)
            .await
            .get("parent_id"),
        Some(&Value::Null)
    );
}

#[tokio::test]
async fn placements_survive_trash_restore_and_promote_without_changing_categories() {
    let (root, api, token, owner) = local().await;
    let parent = folder(&api, &token, "Reading", None).await;
    let child = folder(&api, &token, "This month", Some(&parent)).await;
    let deeper = folder(&api, &token, "Next", Some(&child)).await;
    let one = api
        .store
        .import(&owner.id, book("One", 10))
        .await
        .unwrap()
        .id;
    let two = api
        .store
        .import(&owner.id, book("Two", 10))
        .await
        .unwrap()
        .id;
    let first = format!("/docs/{one}");
    let second = format!("/docs/{two}");
    assert_eq!(
        api.get(&first, &token).await.get("folder_id"),
        Some(&Value::Null)
    );
    let category = api
        .post("/collections", &token, json!({"name":"Travel"}))
        .await;
    let group = format!("/collections/{}/docs", text(&category, "id"));
    api.call("POST", &group, &token, json!({"doc_ids":[one,two]}))
        .await
        .expect(StatusCode::NO_CONTENT);
    let cursor = api.post("/sync/pull", &token, json!({})).await["cursor"].clone();

    move_books(&api, &token, Some(&child), &[&one, &two, &one])
        .await
        .expect(StatusCode::NO_CONTENT);
    move_books(&api, &token, Some(&child), &[&one, &two])
        .await
        .expect(StatusCode::NO_CONTENT);
    let changes = api
        .post("/sync/pull", &token, json!({"since":cursor}))
        .await;
    let both = changes["changes"].as_array().unwrap();
    assert_eq!(both.len(), 2);
    assert!(
        both.iter()
            .all(|c| c["entity"] == "document" && c["data"]["folder_id"] == child)
    );
    assert_eq!(api.get("/docs?folder_id=", &token).await, json!([]));
    assert_eq!(
        api.get(&format!("/docs?folder_id={child}"), &token).await,
        api.get(&group, &token).await
    );
    assert_eq!(
        api.store
            .import(&owner.id, book("One", 10))
            .await
            .unwrap()
            .folder_id
            .as_deref(),
        Some(child.as_str())
    );
    api.call("DELETE", &first, &token, Value::Null)
        .await
        .expect(StatusCode::NO_CONTENT);
    assert_eq!(api.get("/trash", &token).await[0]["folder_id"], child);
    assert_eq!(api.get(&group, &token).await.as_array().unwrap().len(), 1);
    drop(api);
    let api = Api::new(Store::open(root.path(), Mode::Local).await.unwrap());
    assert_eq!(api.get("/trash", &token).await[0]["folder_id"], child);
    let before_delete = api.post("/sync/pull", &token, json!({})).await["cursor"].clone();
    api.call("DELETE", &format!("/folders/{child}"), &token, Value::Null)
        .await
        .expect(StatusCode::NO_CONTENT);
    assert_eq!(
        api.get(&format!("/folders/{deeper}"), &token).await["parent_id"],
        parent
    );
    let changes = api
        .post("/sync/pull", &token, json!({"since":before_delete}))
        .await;
    let rows = changes["changes"].as_array().unwrap();
    assert_eq!(rows.len(), 2);
    assert!(
        rows.iter()
            .any(|r| r["id"] == one && r["op"] == "delete" && r["data"]["folder_id"] == parent)
    );
    assert!(
        rows.iter()
            .any(|r| r["id"] == two && r["op"] == "upsert" && r["data"]["folder_id"] == parent)
    );
    assert_eq!(api.get("/trash", &token).await[0]["folder_id"], parent);
    assert_eq!(
        api.post(&format!("/trash/{one}/restore"), &token, json!(null))
            .await["folder_id"],
        parent
    );
    assert_eq!(api.get(&second, &token).await["folder_id"], parent);
    move_books(&api, &token, None, &[&one, &two])
        .await
        .expect(StatusCode::NO_CONTENT);
    assert_eq!(
        api.get("/docs?folder_id=", &token).await,
        api.get(&group, &token).await
    );
    assert_eq!(api.get(&group, &token).await.as_array().unwrap().len(), 2);
}

#[tokio::test]
async fn foreign_objects_keys_and_invalid_batches_cannot_mutate_the_library() {
    let root = tempfile::TempDir::new().unwrap();
    let api = Api::new(Store::open(root.path(), Mode::Server).await.unwrap());
    let admin = api.register("admin").await;
    let a = text(&admin, "token");
    let member = api.member(a, "member").await;
    let b = text(&member, "token");
    let mine = folder(&api, a, "Shared name", None).await;
    let theirs = folder(&api, b, "Shared name", None).await;
    let owner = text(&admin["user"], "id");
    let live = api
        .store
        .import(owner, book("My book", 2))
        .await
        .unwrap()
        .id;
    let trash = api.store.import(owner, book("Trash", 2)).await.unwrap().id;
    let foreign = api
        .store
        .import(text(&member["user"], "id"), book("My book", 2))
        .await
        .unwrap()
        .id;
    let live_path = format!("/docs/{live}");
    let mine_path = format!("/folders/{mine}");
    let foreign_path = format!("/folders/{theirs}");
    api.call("DELETE", &format!("/docs/{trash}"), a, Value::Null)
        .await
        .expect(StatusCode::NO_CONTENT);
    assert_eq!(api.get("/folders", a).await.as_array().unwrap().len(), 1);
    let cursor = api.post("/sync/pull", a, json!({})).await["cursor"].clone();
    for id in [&trash, &foreign, "missing"] {
        api.call(
            "PUT",
            "/reading-list/books",
            a,
            json!({"doc_ids":[live,id],"read_later":true}),
        )
        .await
        .expect(StatusCode::NOT_FOUND);
        assert_eq!(api.get(&live_path, a).await["read_later"], false);
        move_books(&api, a, Some(&mine), &[&live, id])
            .await
            .expect(StatusCode::NOT_FOUND);
    }
    for (method, path, body) in [
        ("GET", foreign_path.clone(), Value::Null),
        ("GET", format!("/docs?folder_id={theirs}"), Value::Null),
        ("PATCH", foreign_path.clone(), json!({"name":"intruder"})),
        ("DELETE", foreign_path.clone(), Value::Null),
        (
            "POST",
            "/folders".into(),
            json!({"name":"bad","parent_id":theirs}),
        ),
        (
            "PATCH",
            mine_path.clone(),
            json!({"parent_id":theirs,"name":"bad"}),
        ),
        (
            "PUT",
            "/folders/books".into(),
            json!({"doc_ids":[live],"folder_id":theirs}),
        ),
        (
            "PATCH",
            live_path.clone(),
            json!({"title":"bad","folder_id":theirs}),
        ),
    ] {
        api.call(method, &path, a, body)
            .await
            .expect(StatusCode::NOT_FOUND);
    }
    for name in [" ".to_string(), "a\nb".into(), "文".repeat(67)] {
        api.call("POST", "/folders", a, json!({"name":name}))
            .await
            .expect(StatusCode::BAD_REQUEST);
    }
    api.call("PATCH", &mine_path, a, json!({}))
        .await
        .expect(StatusCode::BAD_REQUEST);
    api.call("PUT", "/folders/books", a, json!({"doc_ids":[live]}))
        .await
        .expect(StatusCode::UNPROCESSABLE_ENTITY);
    move_books(&api, a, None, &[])
        .await
        .expect(StatusCode::BAD_REQUEST);
    move_books(&api, a, None, &vec![live.as_str(); 257])
        .await
        .expect(StatusCode::BAD_REQUEST);
    let read = api
        .post("/keys", a, json!({"name":"reader","scope":"read"}))
        .await;
    let opds = api
        .post("/keys", a, json!({"name":"catalog","scope":"opds"}))
        .await;
    let read = text(&read, "token");
    assert_eq!(
        api.get("/folders", read).await,
        api.get("/folders", a).await
    );
    assert_eq!(api.get(&mine_path, read).await["id"], mine);
    move_books(&api, read, Some(&mine), &[&live])
        .await
        .expect(StatusCode::FORBIDDEN);
    api.call("DELETE", &mine_path, read, Value::Null)
        .await
        .expect(StatusCode::FORBIDDEN);
    api.call("GET", "/folders", text(&opds, "token"), Value::Null)
        .await
        .expect(StatusCode::FORBIDDEN);
    api.call("GET", "/folders", "", Value::Null)
        .await
        .expect(StatusCode::UNAUTHORIZED);
    assert_eq!(api.get(&mine_path, a).await["name"], "Shared name");
    assert_eq!(api.get(&live_path, a).await["title"], "My book");
    assert_eq!(
        api.get(&live_path, a).await.get("folder_id"),
        Some(&Value::Null)
    );
    assert_eq!(
        api.post("/sync/pull", a, json!({"since":cursor})).await["changes"],
        json!([])
    );
}

#[tokio::test]
async fn sibling_collisions_roll_back_promotion_and_allow_a_child_to_take_the_deleted_name() {
    let (_root, api, token, owner) = local().await;
    let existing = folder(&api, &token, "Atlas", None).await;
    let group = folder(&api, &token, "Group", None).await;
    let child = folder(&api, &token, "ATLAS", Some(&group)).await;
    let same = folder(&api, &token, "Group", Some(&group)).await;
    let doc = api
        .store
        .import(&owner.id, book("Index", 2))
        .await
        .unwrap()
        .id;
    move_books(&api, &token, Some(&group), &[&doc])
        .await
        .expect(StatusCode::NO_CONTENT);
    api.call("POST", "/folders", &token, json!({"name":" atlas "}))
        .await
        .expect(StatusCode::CONFLICT);
    let path = format!("/folders/{group}");
    api.call("PATCH", &path, &token, json!({"name":"Atlas"}))
        .await
        .expect(StatusCode::CONFLICT);
    api.call("DELETE", &path, &token, Value::Null)
        .await
        .expect(StatusCode::CONFLICT);
    assert_eq!(
        api.get(&format!("/folders/{same}"), &token).await["parent_id"],
        group
    );
    assert_eq!(
        api.get(&format!("/docs/{doc}"), &token).await["folder_id"],
        group
    );
    api.call(
        "DELETE",
        &format!("/folders/{existing}"),
        &token,
        Value::Null,
    )
    .await
    .expect(StatusCode::NO_CONTENT);
    api.call("DELETE", &path, &token, Value::Null)
        .await
        .expect(StatusCode::NO_CONTENT);
    for id in [child, same] {
        assert_eq!(
            api.get(&format!("/folders/{id}"), &token)
                .await
                .get("parent_id"),
            Some(&Value::Null)
        );
    }
}

#[tokio::test]
async fn older_sync_clients_preserve_placement_and_new_clients_can_move_to_root() {
    let (_root, api, token, owner) = local().await;
    let doc = api
        .store
        .import(&owner.id, book("Old title", 12))
        .await
        .unwrap();
    let initial = api.post("/sync/pull", &token, json!({})).await["changes"][0].clone();
    let folder = folder(&api, &token, "New shelf", None).await;
    move_books(&api, &token, Some(&folder), &[&doc.id])
        .await
        .expect(StatusCode::NO_CONTENT);
    let request = |op: &str, base: &Value, data: Value| {
        json!({"device_id":"tablet","changes":[{"entity":"document","id":doc.id,"doc_id":doc.id,
              "op":"upsert","op_id":op,"base_seq":base,"data":data}]})
    };
    let mut old = initial["data"].clone();
    old.as_object_mut().unwrap().remove("folder_id");
    old["title"] = json!("Old client edit");
    let legacy = request("legacy", &initial["seq"], old);
    let receipt = api.post("/sync/push", &token, legacy.clone()).await;
    assert_eq!(api.post("/sync/push", &token, legacy).await, receipt);
    let path = format!("/docs/{}", doc.id);
    assert_eq!(api.get(&path, &token).await["title"], "Old client edit");
    assert_eq!(api.get(&path, &token).await["folder_id"], folder);
    let mut stale = initial["data"].clone();
    stale["title"] = json!("Modern snapshot edit");
    api.post(
        "/sync/push",
        &token,
        request("stale-full", &initial["seq"], stale),
    )
    .await;
    assert_eq!(api.get(&path, &token).await["folder_id"], folder);
    api.post(
        "/sync/push",
        &token,
        request("root", &initial["seq"], json!({"folder_id":null})),
    )
    .await;
    assert_eq!(
        api.get(&path, &token).await.get("folder_id"),
        Some(&Value::Null)
    );
}

#[tokio::test]
async fn sync_write_failure_rolls_back_every_placement_and_allows_the_same_batch_to_retry() {
    let (_root, api, token, owner) = local().await;
    let destination = folder(&api, &token, "Archive", None).await;
    let a = api
        .store
        .import(&owner.id, book("Atlas", 4))
        .await
        .unwrap()
        .id;
    let b = api
        .store
        .import(&owner.id, book("Maps", 4))
        .await
        .unwrap()
        .id;
    let before = api.post("/sync/pull", &token, json!({})).await["cursor"].clone();

    // Fail the second sync append, after the placements and first snapshot were written.
    sqlx::raw_sql(
        "CREATE TABLE fail_append(doc_id TEXT);
        CREATE TRIGGER reject_append BEFORE INSERT ON sync_log
        WHEN NEW.id=(SELECT doc_id FROM fail_append)
        BEGIN SELECT RAISE(ABORT,'simulated storage failure'); END;",
    )
    .execute(api.store.pool())
    .await
    .unwrap();
    sqlx::query("INSERT INTO fail_append VALUES(?)")
        .bind(std::cmp::max(&a, &b))
        .execute(api.store.pool())
        .await
        .unwrap();
    let folder_books = format!("/docs?folder_id={destination}");
    move_books(&api, &token, Some(&destination), &[&a, &b])
        .await
        .expect(StatusCode::INTERNAL_SERVER_ERROR);
    assert_eq!(api.get(&folder_books, &token).await, json!([]));
    assert_eq!(
        api.get("/docs?folder_id=", &token)
            .await
            .as_array()
            .unwrap()
            .len(),
        2
    );
    assert_eq!(
        api.post("/sync/pull", &token, json!({"since":before}))
            .await["changes"],
        json!([])
    );

    sqlx::query("DELETE FROM fail_append")
        .execute(api.store.pool())
        .await
        .unwrap();
    move_books(&api, &token, Some(&destination), &[&a, &b])
        .await
        .expect(StatusCode::NO_CONTENT);
    assert_eq!(
        api.get(&folder_books, &token)
            .await
            .as_array()
            .unwrap()
            .len(),
        2
    );
    assert_eq!(
        api.post("/sync/pull", &token, json!({"since":before}))
            .await["changes"]
            .as_array()
            .unwrap()
            .len(),
        2
    );
}

#[tokio::test]
async fn reading_list_is_independent_of_filing_and_syncs_only_real_changes() {
    let (_root, api, token, owner) = local().await;
    let first = api
        .store
        .import(&owner.id, book("Shore", 3))
        .await
        .unwrap()
        .id;
    let second = api
        .store
        .import(&owner.id, book("River", 2))
        .await
        .unwrap()
        .id;
    let place = folder(&api, &token, "Coast", None).await;
    move_books(&api, &token, Some(&place), &[&first])
        .await
        .expect(StatusCode::NO_CONTENT);
    let cursor = api.post("/sync/pull", &token, json!({})).await["cursor"].clone();
    for _ in 0..2 {
        api.call(
            "PUT",
            "/reading-list/books",
            &token,
            json!({"doc_ids":[first,second,first],"read_later":true}),
        )
        .await
        .expect(StatusCode::NO_CONTENT);
    }
    let delta = api
        .post("/sync/pull", &token, json!({"since":cursor}))
        .await;
    let changes = delta["changes"].as_array().unwrap();
    assert_eq!(changes.len(), 2);
    assert!(changes.iter().all(|c| c["data"]["read_later"] == true));
    api.call(
        "PUT",
        "/reading-list/books",
        &token,
        json!({"doc_ids":[first],"read_later":false}),
    )
    .await
    .expect(StatusCode::NO_CONTENT);
    let book = api.get(&format!("/docs/{first}"), &token).await;
    assert_eq!(book["folder_id"], place);
    assert_eq!(book["read_later"], false);
    assert_eq!(
        api.get(&format!("/docs/{second}"), &token).await["read_later"],
        true
    );
}
