use rd_store::{ApiError, Mode, Store, sqlite_busy_total};
use sea_orm::{ConnectionTrait, TransactionTrait};

#[tokio::test]
async fn counts_busy_and_busy_snapshot_once_through_both_drivers() {
    let root = tempfile::tempdir().unwrap();
    let store = Store::open(root.path(), Mode::Server).await.unwrap();
    let initial = sqlite_busy_total();

    let mut reader = store.pool().begin().await.unwrap();
    sqlx::query("SELECT count(*) FROM users")
        .fetch_one(&mut *reader)
        .await
        .unwrap();
    let writer = store.db().begin().await.unwrap();
    writer
        .execute_unprepared("INSERT INTO users(id,name,role) VALUES('one','one','admin')")
        .await
        .unwrap();
    writer.commit().await.unwrap();
    let snapshot = sqlx::query("UPDATE users SET name='new'")
        .execute(&mut *reader)
        .await
        .unwrap_err();
    assert_eq!(
        snapshot.as_database_error().unwrap().code().as_deref(),
        Some("517")
    );
    let _ = ApiError::from(snapshot);
    reader.rollback().await.unwrap();
    assert_eq!(sqlite_busy_total(), initial + 1);

    let mut writer = store.pool().begin_with("BEGIN IMMEDIATE").await.unwrap();
    let blocked = store.db().begin().await.unwrap();
    blocked
        .execute_unprepared("PRAGMA busy_timeout=0")
        .await
        .unwrap();
    let busy = blocked
        .execute_unprepared("UPDATE users SET name='blocked'")
        .await
        .unwrap_err();
    let _ = ApiError::from(busy);
    blocked
        .execute_unprepared("PRAGMA busy_timeout=15000")
        .await
        .unwrap();
    blocked.rollback().await.unwrap();
    let constraint = sqlx::query("INSERT INTO users(id,name,role) VALUES('one','one','admin')")
        .execute(&mut *writer)
        .await
        .unwrap_err();
    let _ = ApiError::from(constraint);
    writer.rollback().await.unwrap();
    assert_eq!(sqlite_busy_total(), initial + 2);
}

#[tokio::test]
async fn durability_applies_to_every_sqlite_connection() {
    let root = tempfile::tempdir().unwrap();
    let expected = match std::env::var("LAMPBEAN_SQLITE_DURABILITY") {
        Err(std::env::VarError::NotPresent) => 2,
        Ok(v) if v.eq_ignore_ascii_case("full") => 2,
        Ok(v) if v.eq_ignore_ascii_case("normal") => 1,
        _ => {
            let error = Store::open(root.path(), Mode::Server).await.unwrap_err();
            assert!(
                error
                    .to_string()
                    .contains("LAMPBEAN_SQLITE_DURABILITY must be full or normal")
            );
            return;
        }
    };
    let store = Store::open(root.path(), Mode::Server).await.unwrap();
    let mut connections = Vec::new();
    for _ in 0..8 {
        connections.push(store.pool().acquire().await.unwrap());
    }
    for mut conn in connections {
        let synchronous: i64 = sqlx::query_scalar("PRAGMA synchronous")
            .fetch_one(&mut *conn)
            .await
            .unwrap();
        assert_eq!(synchronous, expected);
        #[cfg(all(target_os = "linux", target_pointer_width = "64"))]
        {
            let requested_mib =
                std::env::var("LAMPBEAN_SQLITE_MMAP_MIB").map_or(64, |s| s.parse::<i64>().unwrap());
            let mapped: i64 = sqlx::query_scalar("PRAGMA mmap_size")
                .fetch_one(&mut *conn)
                .await
                .unwrap();
            assert_eq!(mapped, requested_mib * 1024 * 1024);
        }
    }
}
