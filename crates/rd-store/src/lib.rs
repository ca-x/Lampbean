//! SQLite persistence and owner-scoped reader routes. Mount the router under /api/v1.
mod accounts;
mod auth;
mod avatars;
mod client_sessions;
mod collections;
mod devices;
mod entities;
mod error;
mod events;
mod folders;
mod library;
mod models;
mod notes;
mod reading;
mod reading_plan;
mod remote_import;
mod routes;
mod search;
mod stats;
mod sync;

pub use auth::{SESSION_COOKIE, ScopedUser, session_cookie};
pub use error::{ApiError, observe_sqlite_error, sqlite_busy_total};
pub use events::Subscription;
pub use models::*;
pub use routes::router;
pub use sync::{
    Change, ChangeOp, Entity, Hlc, Mutation, MutationData, PullPage, PushRequest, PushResult,
    Receipt,
};

use sea_orm::{
    ConnectionTrait, DatabaseConnection, DatabaseTransaction, SqlxSqliteConnector, TransactionTrait,
};
use serde::{Deserialize, Serialize};
use sqlx::{
    SqlitePool,
    sqlite::{SqliteConnectOptions, SqlitePoolOptions, SqliteSynchronous},
};
use std::{
    fmt,
    path::{Path, PathBuf},
    sync::Arc,
    time::Duration,
};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Mode {
    Local,
    Server,
}

/// Public instance state used to route a reader to setup or login.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub struct StoreStatus {
    pub mode: Mode,
    pub registered: bool,
}

#[derive(Clone)]
pub struct Store {
    db: DatabaseConnection,
    events: events::Events,
    root: Arc<PathBuf>,
    mode: Mode,
    bootstrap: Option<Arc<str>>,
}

impl fmt::Debug for Store {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("Store")
            .field("root", &self.root)
            .field("mode", &self.mode)
            .finish_non_exhaustive()
    }
}

type Tx = DatabaseTransaction;
pub(crate) type Result<T> = std::result::Result<T, ApiError>;

const MIGRATIONS: &[&str] = &[
    include_str!("../migrations/001_accounts_library.sql"),
    include_str!("../migrations/002_search_sync_stats.sql"),
    include_str!("../migrations/003_account_controls.sql"),
    include_str!("../migrations/004_existing_library.sql"),
    include_str!("../migrations/005_collections_devices_goals.sql"),
    include_str!("../migrations/006_registration.sql"),
    include_str!("../migrations/007_folders.sql"),
    include_str!("../migrations/008_profiles_clients.sql"),
    include_str!("../migrations/009_shelf_last_read.sql"),
    include_str!("../migrations/010_live_credentials.sql"),
    include_str!("../migrations/011_remote_shelves.sql"),
    include_str!("../migrations/012_mcp_keys.sql"),
    include_str!("../migrations/013_reading_plan.sql"),
    include_str!("../migrations/014_online_catalog.sql"),
    include_str!("../migrations/015_read_later.sql"),
];

impl Store {
    /// Open the SQLite library, applying pending migrations atomically.
    ///
    /// WAL commits use FULL synchronization by default. Setting
    /// `LAMPBEAN_SQLITE_DURABILITY=normal` can lose recent commits on power loss.
    /// `LAMPBEAN_SQLITE_MMAP_MIB` sets the read mapping limit from 0 to 64 MiB.
    /// The default is 64 MiB on 64-bit Linux and 0 elsewhere.
    ///
    /// # Errors
    /// Returns an error for invalid settings, unavailable storage or incompatible migrations.
    pub async fn open(root: &Path, mode: Mode) -> Result<Self> {
        tokio::fs::create_dir_all(root)
            .await
            .map_err(ApiError::internal)?;
        let options = SqliteConnectOptions::new()
            .filename(root.join("lampbean.sqlite3"))
            .create_if_missing(true)
            .foreign_keys(true)
            .synchronous(durability()?)
            .pragma("mmap_size", mmap_bytes()?.to_string())
            .busy_timeout(Duration::from_secs(15));
        let pool = SqlitePoolOptions::new()
            .max_connections(8)
            .connect_with(options)
            .await?;
        enable_wal(&pool).await?;
        let mut tx = pool.begin_with("BEGIN IMMEDIATE").await?;
        sqlx::query("CREATE TABLE IF NOT EXISTS rd_store_migrations(version INTEGER PRIMARY KEY, applied_at INTEGER NOT NULL DEFAULT (unixepoch()))")
            .execute(&mut *tx).await?;
        let versions: Vec<i64> =
            sqlx::query_scalar("SELECT version FROM rd_store_migrations ORDER BY version")
                .fetch_all(&mut *tx)
                .await?;
        if versions.len() > MIGRATIONS.len()
            || versions.iter().copied().ne(1..=versions.len() as i64)
        {
            return Err(ApiError::internal("unsupported rd-store migration history"));
        }
        for (index, migration) in MIGRATIONS.iter().enumerate().skip(versions.len()) {
            sqlx::raw_sql(migration).execute(&mut *tx).await?;
            if index + 1 == 4 {
                search::migrate_terms(&mut tx).await?;
            }
            sqlx::query("INSERT INTO rd_store_migrations(version) VALUES(?)")
                .bind(index as i64 + 1)
                .execute(&mut *tx)
                .await?;
        }
        tx.commit().await?;
        let mut store = Self {
            events: events::Events::default(),
            db: SqlxSqliteConnector::from_sqlx_sqlite_pool(pool),
            root: Arc::new(root.to_owned()),
            mode,
            bootstrap: None,
        };
        if mode == Mode::Local {
            store.bootstrap = Some(Arc::from(store.prepare_local().await?));
        }
        Ok(store)
    }

    /// ORM connection used for domain operations.
    pub fn db(&self) -> &DatabaseConnection {
        &self.db
    }
    /// The very same pool used by the ORM.
    pub fn pool(&self) -> &SqlitePool {
        self.db.get_sqlite_connection_pool()
    }
    pub fn root(&self) -> &Path {
        &self.root
    }
    pub fn mode(&self) -> Mode {
        self.mode
    }
    /// One-time local bootstrap secret to pass to the launcher.
    pub fn local_token(&self) -> Option<&str> {
        self.bootstrap.as_deref()
    }

    async fn write(&self) -> Result<Tx> {
        let tx = self.db.begin().await?;
        // SeaORM 1.1 begins a deferred SQLite transaction. A write statement before the
        // first read reserves the writer lock across processes without changing any row.
        tx.execute_unprepared("UPDATE rd_store_migrations SET version = version WHERE 0")
            .await?;
        Ok(tx)
    }
}

// WAL persists in the file header. A journal-mode transition needs an exclusive
// lock and SQLite may return BUSY immediately even with busy_timeout configured.
async fn enable_wal(pool: &SqlitePool) -> Result<()> {
    let deadline = tokio::time::Instant::now() + Duration::from_secs(15);
    let mut delay = Duration::from_millis(5);
    loop {
        match sqlx::query_scalar::<_, String>("PRAGMA journal_mode=WAL")
            .fetch_one(pool)
            .await
        {
            Ok(mode) if mode == "wal" => return Ok(()),
            Ok(mode) => {
                return Err(ApiError::internal(format!(
                    "SQLite selected journal mode {mode}"
                )));
            }
            Err(error) => {
                let code = error::sqlite_code(&error);
                if !matches!(code, Some(5 | 6)) || tokio::time::Instant::now() >= deadline {
                    return Err(error.into());
                }
                observe_sqlite_error(&error);
                tokio::time::sleep(delay).await;
                delay = (delay * 2).min(Duration::from_millis(200));
            }
        }
    }
}

fn durability() -> Result<SqliteSynchronous> {
    const NAME: &str = "LAMPBEAN_SQLITE_DURABILITY";
    match std::env::var(NAME) {
        Err(std::env::VarError::NotPresent) => Ok(SqliteSynchronous::Full),
        Ok(s) if s.eq_ignore_ascii_case("full") => Ok(SqliteSynchronous::Full),
        Ok(s) if s.eq_ignore_ascii_case("normal") => Ok(SqliteSynchronous::Normal),
        _ => Err(ApiError::internal(format!("{NAME} must be full or normal"))),
    }
}

fn mmap_bytes() -> Result<u64> {
    const NAME: &str = "LAMPBEAN_SQLITE_MMAP_MIB";
    // Cold shelf reads benefit on 64-bit Linux. Keep other targets opt-in.
    let mib = match std::env::var(NAME) {
        Err(std::env::VarError::NotPresent) => {
            if cfg!(all(target_os = "linux", target_pointer_width = "64")) {
                64
            } else {
                0
            }
        }
        value => value
            .ok()
            .and_then(|v| v.parse::<u64>().ok())
            .filter(|&n| n <= 64)
            .ok_or_else(|| ApiError::internal(format!("{NAME} must be 0 to 64 MiB")))?,
    };
    Ok(mib * 1024 * 1024)
}

fn new_id() -> String {
    uuid::Uuid::now_v7().to_string()
}
fn now_millis() -> i64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis() as i64
}
fn now() -> i64 {
    now_millis() / 1000
}
pub fn valid_id(id: &str) -> Result<()> {
    if id.is_empty()
        || id.len() > 160
        || id
            .chars()
            .any(|c| c.is_control() || c.is_whitespace() || c == '/')
    {
        return Err(ApiError::bad("invalid identifier"));
    }
    Ok(())
}

fn encode<T: Serialize>(value: &T) -> Result<String> {
    serde_json::to_string(value).map_err(ApiError::internal)
}
fn decode<T: serde::de::DeserializeOwned>(value: &str) -> Result<T> {
    serde_json::from_str(value).map_err(ApiError::internal)
}
