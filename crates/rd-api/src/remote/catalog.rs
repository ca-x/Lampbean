//! A complete listing replaces the last successful snapshot in one transaction.
use rd_remote::RemoteEntry;
use rd_store::{ApiError, Store};
use serde::Serialize;
use sqlx::{FromRow, QueryBuilder, Sqlite, SqliteConnection};
use uuid::Uuid;

#[derive(FromRow, Serialize)]
pub(super) struct Source {
    pub id: String,
    name: String,
    provider: String,
    enabled: bool,
    last_synced_at: Option<i64>,
    undownloaded_count: i64,
}

const SOURCES: &str = "SELECT s.id,s.name,s.provider,p.enabled,s.last_synced_at,
    CASE WHEN p.enabled THEN (
        SELECT count(*) FROM remote_objects o WHERE o.source_id=s.id AND o.owner=s.owner
            AND (o.doc_id IS NULL OR NOT EXISTS (
                SELECT 1 FROM documents d WHERE d.id=o.doc_id AND d.user_id=o.owner AND d.deleted_at IS NULL
            ))
    ) ELSE 0 END AS undownloaded_count
    FROM remote_sources s JOIN remote_plugins p ON p.owner=s.owner AND p.provider=s.provider";

pub(super) async fn sources(store: &Store, owner: &str) -> Result<Vec<Source>, ApiError> {
    Ok(
        sqlx::query_as(&format!("{SOURCES} WHERE s.owner=? ORDER BY s.name,s.id"))
            .bind(owner)
            .fetch_all(store.pool())
            .await?,
    )
}

pub(super) async fn source(store: &Store, owner: &str, id: &str) -> Result<Source, ApiError> {
    Ok(
        sqlx::query_as(&format!("{SOURCES} WHERE s.owner=? AND s.id=?"))
            .bind(owner)
            .bind(id)
            .fetch_one(store.pool())
            .await?,
    )
}

#[derive(FromRow)]
pub(super) struct Connection {
    pub id: String,
    pub provider: String,
    pub sealed: Vec<u8>,
    pub generation: i64,
    pub activation: i64,
}

pub(super) async fn connection(
    store: &Store,
    owner: &str,
    id: &str,
) -> Result<Connection, ApiError> {
    Ok(sqlx::query_as(
        "SELECT s.id,s.provider,s.sealed,s.generation,p.activation FROM remote_sources s
        JOIN remote_plugins p ON p.owner=s.owner AND p.provider=s.provider
        WHERE s.owner=? AND s.id=? AND p.enabled=1",
    )
    .bind(owner)
    .bind(id)
    .fetch_one(store.pool())
    .await?)
}

pub(super) struct Scan<'a> {
    pub owner: &'a str,
    pub source: &'a str,
    pub provider: &'a str,
    pub generation: i64,
    pub activation: i64,
}

impl Scan<'_> {
    pub async fn publish(
        &self,
        tx: &mut SqliteConnection,
        files: &[RemoteEntry],
    ) -> Result<(), ApiError> {
        let generation = self.generation + 1;
        let updated = sqlx::query("UPDATE remote_sources SET generation=?,last_synced_at=unixepoch()
            WHERE owner=? AND id=? AND generation=? AND EXISTS (
              SELECT 1 FROM remote_plugins WHERE owner=? AND provider=? AND enabled=1 AND activation=?)")
            .bind(generation).bind(self.owner).bind(self.source).bind(self.generation)
            .bind(self.owner).bind(self.provider).bind(self.activation).execute(&mut *tx).await?;
        if updated.rows_affected() == 0 {
            return Err(ApiError::conflict("connection changed; refresh the shelf"));
        }
        if self.provider == "opds" && self.generation > 0 {
            // Preserve the object's ID and download association when a catalog
            // corrects its display title. The acquisition format remains part of the key.
            let paths: Vec<String> =
                sqlx::query_scalar("SELECT path FROM remote_objects WHERE owner=? AND source_id=?")
                    .bind(self.owner)
                    .bind(self.source)
                    .fetch_all(&mut *tx)
                    .await?;
            let previous: std::collections::HashMap<_, _> = paths
                .into_iter()
                .filter_map(|path| rd_remote::opds_publication_key(&path).map(|key| (key, path)))
                .collect();
            for file in files {
                if let Some(path) =
                    rd_remote::opds_publication_key(&file.path).and_then(|k| previous.get(&k))
                    && path != &file.path
                {
                    sqlx::query("UPDATE remote_objects SET path=?, revision=revision+1 WHERE owner=? AND source_id=? AND path=?")
                        .bind(&file.path).bind(self.owner).bind(self.source).bind(path).execute(&mut *tx).await?;
                }
            }
        }
        for chunk in files.chunks(100) {
            let mut q = QueryBuilder::<Sqlite>::new(
                "INSERT INTO remote_objects(id,owner,source_id,path,size,version,seen) ",
            );
            q.push_values(chunk, |mut row, entry| {
                row.push_bind(Uuid::now_v7().to_string())
                    .push_bind(self.owner)
                    .push_bind(self.source)
                    .push_bind(&entry.path)
                    .push_bind(entry.size.and_then(|n| i64::try_from(n).ok()))
                    .push_bind(&entry.version)
                    .push_bind(generation);
            });
            // A newer upstream version leaves the reader's copy available until they choose Download again.
            q.push(
                " ON CONFLICT(source_id,path) DO UPDATE SET seen=excluded.seen,
                revision=revision+(version IS NOT excluded.version OR size IS NOT excluded.size),
                size=excluded.size,version=excluded.version",
            );
            q.build().execute(&mut *tx).await?;
        }
        sqlx::query("DELETE FROM remote_objects WHERE owner=? AND source_id=? AND seen<>?")
            .bind(self.owner)
            .bind(self.source)
            .bind(generation)
            .execute(tx)
            .await?;
        Ok(())
    }
}

#[derive(Serialize, FromRow)]
pub(super) struct Book {
    id: String,
    pub source_id: String,
    source_name: String,
    provider: String,
    pub path: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub reference: Option<String>,
    #[sqlx(default)]
    title: String,
    #[sqlx(default)]
    format: String,
    pub size: Option<i64>,
    pub doc_id: Option<String>,
    #[serde(skip)]
    pub revision: i64,
    #[serde(skip)]
    pub activation: i64,
}

const BOOKS: &str = "SELECT o.id,o.source_id,s.name AS source_name,s.provider,o.path,o.external_ref AS reference,o.size,d.id AS doc_id,o.revision,p.activation
    FROM remote_objects o JOIN remote_sources s ON s.id=o.source_id AND s.owner=o.owner
    JOIN remote_plugins p ON p.owner=s.owner AND p.provider=s.provider AND p.enabled=1
    LEFT JOIN documents d ON d.id=o.doc_id AND d.user_id=o.owner AND d.deleted_at IS NULL
    WHERE o.owner=?";

impl Book {
    fn with_filename(mut self) -> Self {
        let name = std::path::Path::new(&self.path);
        self.title = name
            .file_stem()
            .unwrap_or_default()
            .to_string_lossy()
            .into_owned();
        self.format = name
            .extension()
            .unwrap_or_default()
            .to_string_lossy()
            .to_ascii_lowercase();
        self
    }
}

pub(super) async fn books(store: &Store, owner: &str) -> Result<Vec<Book>, ApiError> {
    let rows: Vec<Book> = sqlx::query_as(&format!("{BOOKS} ORDER BY s.name,o.path"))
        .bind(owner)
        .fetch_all(store.pool())
        .await?;
    Ok(rows.into_iter().map(Book::with_filename).collect())
}

pub(super) async fn book(store: &Store, owner: &str, id: &str) -> Result<Book, ApiError> {
    let book: Book = sqlx::query_as(&format!("{BOOKS} AND o.id=?"))
        .bind(owner)
        .bind(id)
        .fetch_one(store.pool())
        .await?;
    Ok(book.with_filename())
}

#[derive(Serialize, FromRow)]
pub(super) struct DownloadRecord {
    id: String,
    title: String,
    path: String,
    source_name: String,
    doc_id: Option<String>,
    folder_name: Option<String>,
    downloaded_at: i64,
    redownload: bool,
}

pub(super) async fn history(store: &Store, owner: &str) -> Result<Vec<DownloadRecord>, ApiError> {
    Ok(sqlx::query_as("SELECT h.id,h.title,h.path,h.source_name,d.id AS doc_id,h.folder_name,h.downloaded_at,h.redownload
        FROM remote_downloads h LEFT JOIN documents d ON d.user_id=h.owner AND d.id=h.doc_id AND d.deleted_at IS NULL
        WHERE h.owner=? ORDER BY h.downloaded_at DESC,h.rowid DESC")
        .bind(owner).fetch_all(store.pool()).await?)
}
