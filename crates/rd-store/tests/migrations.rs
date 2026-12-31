mod common;
use common::*;
use rd_store::{Mode, Store};
use sea_orm::{ConnectionTrait, DbBackend, Statement};
use serde_json::json;
use sqlx::{SqlitePool, sqlite::SqliteConnectOptions};
use tempfile::TempDir;

#[tokio::test]
async fn upgrade_populated_v1_preserves_ids_indexes_notes_and_connection_settings() {
    let root = TempDir::new().unwrap();
    let options = SqliteConnectOptions::new()
        .filename(root.path().join("lampbean.sqlite3"))
        .create_if_missing(true);
    let old = SqlitePool::connect_with(options).await.unwrap();
    sqlx::raw_sql("CREATE TABLE rd_store_migrations(version INTEGER PRIMARY KEY,applied_at INTEGER DEFAULT (unixepoch()));
        INSERT INTO rd_store_migrations(version) VALUES(1);
        CREATE TABLE root_owned(value TEXT PRIMARY KEY);INSERT INTO root_owned VALUES('untouched');").execute(&old).await.unwrap();
    sqlx::raw_sql(include_str!("../migrations/001_accounts_library.sql"))
        .execute(&old)
        .await
        .unwrap();
    sqlx::query("INSERT INTO users(id,name,role) VALUES('u','local','admin')")
        .execute(&old)
        .await
        .unwrap();
    let old_key = "previously-issued-reader-token";
    sqlx::query("INSERT INTO api_keys(id,user_id,name,scope,secret_hash,created_at) VALUES('original','u','CLI','read',?,42)")
        .bind(blake3::hash(old_key.as_bytes()).as_bytes().as_slice())
        .execute(&old)
        .await
        .unwrap();
    let hash = blake3::hash(b"old").to_hex().to_string();
    sqlx::query(
        "INSERT INTO documents(id,user_id,hash,title,authors,lang,format,kind,pages,size)
        VALUES('d','u',?,'熊猫的家','Author','zh','pdf','fixed',2,10)",
    )
    .bind(&hash)
    .execute(&old)
    .await
    .unwrap();
    let a = json!({"id":"n","doc_id":"d","type":"note","locator_start":loc(0),"locator_end":null,"quote":"From old DB","note":"Kept",
        "color":"blue","tags":[],"device_id":"old","updated_at":50,"deleted_at":null,"conflict_of":null});
    sqlx::query("INSERT INTO annotations(user_id,doc_id,id,data) VALUES('u','d','n',?)")
        .bind(a.to_string())
        .execute(&old)
        .await
        .unwrap();
    let p = json!({"doc_id":"d","device_id":"old","locator":loc(1),"percent":55.0,"updated_at":60});
    sqlx::query("INSERT INTO progress VALUES('u','d','old',60000,0,?)")
        .bind(p.to_string())
        .execute(&old)
        .await
        .unwrap();
    old.close().await;

    let (a, b) = tokio::join!(
        Store::open(root.path(), Mode::Local),
        Store::open(root.path(), Mode::Local)
    );
    let store = a.unwrap();
    let other = b.unwrap();
    let api = Api::new(store.clone());
    let (token, user) = store
        .exchange_local(store.local_token().unwrap())
        .await
        .unwrap();
    assert_eq!(user.id, "u");
    assert_eq!(api.get("/docs/d", old_key).await["id"], "d");
    assert_eq!(
        api.get("/keys", &token).await,
        json!([{"id":"original","name":"CLI","scope":"read","created_at":42}])
    );
    assert!(store.mcp_user(old_key).await.is_err());
    let document = api.get("/docs/d", &token).await;
    assert_eq!(document["hash"], hash);
    assert_eq!(document["last_read_at"], 60_000);
    assert_eq!(document["read_later"], false);
    assert_eq!(document.get("folder_id"), Some(&serde_json::Value::Null));
    assert_eq!(api.get("/docs/d/progress", &token).await, p);
    assert_eq!(
        api.get("/search?q=%E7%86%8A%E7%8C%AB", &token).await[0]["doc_id"],
        "d"
    );
    let notes = api.get("/annotations?q=Kept", &token).await;
    assert_eq!(notes[0]["id"], "n");
    assert_eq!(notes[0]["author_id"], user.id);
    let snapshot = api.post("/sync/pull", &token, json!({})).await;
    let changes = snapshot["changes"].as_array().unwrap();
    assert_eq!(changes.len(), 3);
    assert_eq!(
        changes[0]["data"].get("folder_id"),
        Some(&serde_json::Value::Null)
    );
    assert_eq!(
        changes[0]["data"].get("last_read_at"),
        Some(&serde_json::Value::Null)
    );
    let old_note = api.get("/docs/d/annotations/n", &token).await;
    assert_eq!(old_note["author_id"], user.id);
    assert_eq!(changes[1]["data"]["seq"], old_note["seq"]);
    assert_eq!(changes[1]["data"]["author_id"], user.id);
    let again = Store::open(root.path(), Mode::Local).await.unwrap();
    assert_eq!(again.pull("u", 0, 10).await.unwrap().changes.len(), 3);
    let versions: Vec<i64> =
        sqlx::query_scalar("SELECT version FROM rd_store_migrations ORDER BY version")
            .fetch_all(store.pool())
            .await
            .unwrap();
    assert_eq!(versions, (1..=15).collect::<Vec<_>>());

    // Both APIs use the same pool, also observable through connection-local temp state.
    assert!(std::ptr::eq(
        store.db().get_sqlite_connection_pool(),
        store.pool()
    ));
    store
        .db()
        .execute(Statement::from_sql_and_values(
            DbBackend::Sqlite,
            "INSERT INTO root_owned VALUES (?)",
            ["sea".into()],
        ))
        .await
        .unwrap();
    let values: Vec<String> = sqlx::query_scalar("SELECT value FROM root_owned ORDER BY value")
        .fetch_all(other.pool())
        .await
        .unwrap();
    assert_eq!(values, ["sea", "untouched"]);
    let mut handles = Vec::new();
    for _ in 0..8 {
        handles.push(store.pool().acquire().await.unwrap());
    }
    for mut connection in handles {
        let fk: i64 = sqlx::query_scalar("PRAGMA foreign_keys")
            .fetch_one(&mut *connection)
            .await
            .unwrap();
        let mode: String = sqlx::query_scalar("PRAGMA journal_mode")
            .fetch_one(&mut *connection)
            .await
            .unwrap();
        assert_eq!((fk, mode.as_str()), (1, "wal"));
    }
}
#[tokio::test]
async fn unknown_or_partial_migration_history_fails_without_applying_later_steps() {
    let root = TempDir::new().unwrap();
    let store = Store::open(root.path(), Mode::Server).await.unwrap();
    sqlx::query("INSERT INTO rd_store_migrations(version) VALUES(55)")
        .execute(store.pool())
        .await
        .unwrap();
    assert!(
        Store::open(root.path(), Mode::Server)
            .await
            .unwrap_err()
            .to_string()
            .contains("unsupported")
    );
    let root = TempDir::new().unwrap();
    let old = SqlitePool::connect_with(
        SqliteConnectOptions::new()
            .filename(root.path().join("lampbean.sqlite3"))
            .create_if_missing(true),
    )
    .await
    .unwrap();
    // Force migration 2 to fail after migration 1 has run.
    sqlx::query("CREATE TABLE sync_log(already_exists TEXT)")
        .execute(&old)
        .await
        .unwrap();
    assert!(Store::open(root.path(), Mode::Server).await.is_err());
    let names: Vec<String> =
        sqlx::query_scalar("SELECT name FROM sqlite_schema WHERE type='table'")
            .fetch_all(&old)
            .await
            .unwrap();
    assert_eq!(names, ["sync_log"]);
}

#[tokio::test]
async fn upgrade_from_v6_preserves_existing_categories_and_enforces_owner_foreign_keys() {
    let root = TempDir::new().unwrap();
    let old = SqlitePool::connect_with(
        SqliteConnectOptions::new()
            .filename(root.path().join("lampbean.sqlite3"))
            .create_if_missing(true),
    )
    .await
    .unwrap();
    sqlx::query("CREATE TABLE rd_store_migrations(version INTEGER PRIMARY KEY, applied_at INTEGER DEFAULT (unixepoch()))")
        .execute(&old).await.unwrap();
    for (index, migration) in [
        include_str!("../migrations/001_accounts_library.sql"),
        include_str!("../migrations/002_search_sync_stats.sql"),
        include_str!("../migrations/003_account_controls.sql"),
        include_str!("../migrations/004_existing_library.sql"),
        include_str!("../migrations/005_collections_devices_goals.sql"),
        include_str!("../migrations/006_registration.sql"),
    ]
    .iter()
    .enumerate()
    {
        sqlx::raw_sql(migration).execute(&old).await.unwrap();
        sqlx::query("INSERT INTO rd_store_migrations(version) VALUES(?)")
            .bind(index as i64 + 1)
            .execute(&old)
            .await
            .unwrap();
    }
    sqlx::raw_sql("INSERT INTO users(id,name,role,password_hash) VALUES('u','A','admin','unused'),('v','B','member','unused');
        INSERT INTO documents(id,user_id,hash,title,authors,lang,format,kind,pages,size)
          VALUES('book','u','abcdef','Existing book','Author','en','pdf','fixed',1,100);
        INSERT INTO collections(id,user_id,name) VALUES('map','u','Maps'),('travel','u','Travel');
        INSERT INTO collection_documents(user_id,collection_id,doc_id) VALUES('u','map','book'),('u','travel','book');")
        .execute(&old).await.unwrap();
    old.close().await;

    let store = Store::open(root.path(), Mode::Server).await.unwrap();
    let token = store.issue_session("u").await.unwrap();
    let api = Api::new(store.clone());
    assert_eq!(api.get("/folders", &token).await, json!([]));
    let root_books = api.get("/docs?folder_id=", &token).await;
    assert_eq!(root_books[0]["id"], "book");
    assert_eq!(
        root_books[0].get("folder_id"),
        Some(&serde_json::Value::Null)
    );
    for category in ["map", "travel"] {
        assert_eq!(
            api.get(&format!("/collections/{category}/docs"), &token)
                .await,
            root_books
        );
    }
    let other = store.issue_session("v").await.unwrap();
    let folder = api
        .post("/folders", &other, json!({"name":"Private folder"}))
        .await;
    let foreign = text(&folder, "id");
    let error =
        sqlx::query("INSERT INTO document_folders(user_id,doc_id,folder_id) VALUES('u','book',?)")
            .bind(foreign)
            .execute(store.pool())
            .await
            .unwrap_err();
    assert!(
        error
            .as_database_error()
            .unwrap()
            .is_foreign_key_violation()
    );
    let error =
        sqlx::query("INSERT INTO folders(id,user_id,name,parent_id) VALUES('new','u','Nested',?)")
            .bind(foreign)
            .execute(store.pool())
            .await
            .unwrap_err();
    assert!(
        error
            .as_database_error()
            .unwrap()
            .is_foreign_key_violation()
    );
}
