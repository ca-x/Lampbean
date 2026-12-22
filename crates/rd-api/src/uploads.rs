//! Authenticated, sequential file uploads. SQLite records the durable prefix. A
//! repeated PUT compares immutable on-disk chunks before advancing that prefix.
use crate::{
    Services, documents, now,
    transfer::{self, CHUNK},
};
use axum::{
    Extension, Json, Router,
    body::Bytes,
    extract::{DefaultBodyLimit, Path, State},
    routing::{get, post, put},
};
use rd_store::{ApiError, Store, User};
use serde::Deserialize;
use serde_json::{Value, json};
use std::{fs::File, path::PathBuf, time::Duration};
use uuid::Uuid;

const LIFE: i64 = 86400;
#[derive(Deserialize)]
struct Begin {
    name: String,
    size: i64,
    sha256: String,
    owner: Option<String>,
}
#[derive(sqlx::FromRow)]
struct Upload {
    id: String,
    name: String,
    size: i64,
    received: i64,
    doc_id: Option<String>,
    sha256: String,
}
impl Upload {
    fn response(&self) -> Json<Value> {
        Json(
            json!({"id":self.id,"name":self.name,"size":self.size,"received":self.received,"doc_id":self.doc_id,"chunk_bytes":CHUNK}),
        )
    }
}

pub(super) fn router() -> Router<Store> {
    Router::new()
        .route("/uploads/limits", get(limits))
        .route("/uploads", post(begin).layer(DefaultBodyLimit::max(4096)))
        .route("/uploads/{id}", get(status).delete(cancel))
        .route(
            "/uploads/{id}/chunks/{n}",
            put(chunk).layer(DefaultBodyLimit::max(CHUNK)),
        )
        .route("/uploads/{id}/finish", post(finish))
}
async fn limits(_: User, Extension(svc): Extension<Services>) -> Json<Value> {
    Json(
        json!({"max_book_bytes":svc.max_book_bytes,"chunk_bytes":CHUNK,
            "extensions":rd_remote::BOOK_EXTENSIONS,
            "converters":{"djvu":installed("ddjvu"),"kindle":installed("ebook-convert")}
        }),
    )
}

// Report installed tools, not a guarantee that any particular input can be converted.
fn installed(name: &str) -> bool {
    if cfg!(any(target_os = "android", target_os = "ios")) {
        return false;
    }
    std::env::var_os("PATH").is_some_and(|paths| {
        std::env::split_paths(&paths).any(|dir| {
            let path = dir
                .join(name)
                .with_extension(std::env::consts::EXE_EXTENSION);
            #[cfg(unix)]
            {
                use std::os::unix::fs::PermissionsExt;
                path.metadata()
                    .is_ok_and(|m| m.is_file() && m.permissions().mode() & 0o111 != 0)
            }
            #[cfg(not(unix))]
            path.is_file()
        })
    })
}
async fn begin(
    user: User,
    State(store): State<Store>,
    Extension(svc): Extension<Services>,
    Json(q): Json<Begin>,
) -> Result<Json<Value>, ApiError> {
    if q.owner.as_deref().is_some_and(|id| id != user.id) {
        return Err(ApiError::forbidden());
    }
    if q.size <= 0
        || q.size > svc.max_book_bytes as i64
        || q.name.trim().is_empty()
        || q.name.len() > 512
        || q.name.contains(['/', '\\'])
        || q.name.chars().any(char::is_control)
        || q.sha256.len() != 64
        || !q
            .sha256
            .bytes()
            .all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
    {
        return Err(ApiError::bad("invalid file name, size or SHA-256"));
    }
    let mut tx = store.pool().begin_with("BEGIN IMMEDIATE").await?;
    let prior = sqlx::query_as::<_, Upload>(
        "SELECT * FROM reader_account_uploads WHERE owner=? AND name=? AND size=? AND sha256=?",
    )
    .bind(&user.id)
    .bind(&q.name)
    .bind(q.size)
    .bind(&q.sha256)
    .fetch_optional(&mut *tx)
    .await?;
    let mut retired = None;
    if let Some(u) = prior {
        // Reuse completed receipts only while the book still belongs on this shelf.
        let reusable: bool = sqlx::query_scalar("SELECT EXISTS(SELECT 1 FROM reader_account_uploads WHERE id=? AND expires>? AND (doc_id IS NULL OR EXISTS(SELECT 1 FROM documents WHERE id=doc_id AND user_id=owner AND deleted_at IS NULL)))")
            .bind(&u.id).bind(now()).fetch_one(&mut *tx).await?;
        if reusable {
            tx.commit().await?;
            return Ok(u.response());
        }
        sqlx::query("DELETE FROM reader_account_uploads WHERE id=?")
            .bind(&u.id)
            .execute(&mut *tx)
            .await?;
        // UUID directories are private to this upload and are never reused.
        retired = Some(u.id);
    }
    let (count,reserved): (i64,i64)=sqlx::query_as("SELECT count(*),coalesce(sum(size),0) FROM reader_account_uploads WHERE owner=? AND doc_id IS NULL AND expires>?")
        .bind(&user.id).bind(now()).fetch_one(&mut *tx).await?;
    if count >= 16 || q.size > user.quota_bytes.saturating_sub(reserved) {
        return Err(ApiError::bad("account upload capacity exceeded"));
    }
    let id = Uuid::new_v4().to_string();
    let u=sqlx::query_as::<_,Upload>("INSERT INTO reader_account_uploads(id,owner,name,size,sha256,expires) VALUES(?,?,?,?,?,?) RETURNING *")
        .bind(&id).bind(user.id).bind(q.name).bind(q.size).bind(q.sha256).bind(now()+LIFE).fetch_one(&mut *tx).await?;
    tx.commit().await?;
    if let Some(id) = retired {
        remove_chunks(&store, &id).await?;
    }
    Ok(u.response())
}
fn dir(store: &Store, id: &str) -> PathBuf {
    store.root().join("uploads").join(id)
}
async fn owned(store: &Store, owner: &str, id: &str) -> Result<Upload, ApiError> {
    sqlx::query_as("SELECT * FROM reader_account_uploads WHERE id=? AND owner=? AND expires>?")
        .bind(id)
        .bind(owner)
        .bind(now())
        .fetch_optional(store.pool())
        .await?
        .ok_or_else(ApiError::missing)
}
async fn status(
    user: User,
    State(store): State<Store>,
    Path(id): Path<String>,
) -> Result<Json<Value>, ApiError> {
    Ok(owned(&store, &user.id, &id).await?.response())
}
// Gate finish and cancellation across server processes; chunk publication itself
// uses no-clobber writes and a compare-and-set on the durable offset.
async fn lock(store: &Store, id: &str) -> Result<File, ApiError> {
    let shard = blake3::hash(id.as_bytes()).as_bytes()[0];
    let path = store
        .root()
        .join("locks")
        .join(format!("upload-{shard:02x}"));
    let file = tokio::task::spawn_blocking(move || {
        File::options()
            .read(true)
            .write(true)
            .create(true)
            .truncate(false)
            .open(path)
    })
    .await
    .map_err(ApiError::internal)?
    .map_err(ApiError::internal)?;
    loop {
        match fs2::FileExt::try_lock_exclusive(&file) {
            Ok(()) => return Ok(file),
            Err(e) if e.raw_os_error() == fs2::lock_contended_error().raw_os_error() => {
                tokio::time::sleep(Duration::from_millis(25)).await
            }
            Err(e) => return Err(ApiError::internal(e)),
        }
    }
}
async fn chunk(
    user: User,
    State(store): State<Store>,
    Path((id, n)): Path<(String, u32)>,
    body: Bytes,
) -> Result<Json<Value>, ApiError> {
    let _lock = lock(&store, &id).await?;
    let u = owned(&store, &user.id, &id).await?;
    if u.doc_id.is_some() {
        return Err(ApiError::bad("upload already finished"));
    }
    tokio::fs::create_dir_all(dir(&store, &id))
        .await
        .map_err(ApiError::internal)?;
    let next = transfer::store_chunk(dir(&store, &id), n, body, u.received, u.size).await?;
    let received:i64=sqlx::query_scalar("UPDATE reader_account_uploads SET received=max(received,?),expires=? WHERE id=? AND owner=? AND expires>? RETURNING received")
        .bind(next).bind(now()+LIFE).bind(id).bind(user.id).bind(now()).fetch_optional(store.pool()).await?.ok_or_else(ApiError::missing)?;
    Ok(Json(json!({"received":received})))
}
async fn remove_chunks(store: &Store, id: &str) -> Result<(), ApiError> {
    match tokio::fs::remove_dir_all(dir(store, id)).await {
        Err(e) if e.kind() != std::io::ErrorKind::NotFound => Err(ApiError::internal(e)),
        _ => Ok(()),
    }
}
async fn cancel(
    user: User,
    State(store): State<Store>,
    Path(id): Path<String>,
) -> Result<Json<Value>, ApiError> {
    owned(&store, &user.id, &id).await?;
    let _lock = lock(&store, &id).await?;
    let u = owned(&store, &user.id, &id).await?;
    if u.doc_id.is_some() {
        return Err(ApiError::bad("upload already finished"));
    }
    sqlx::query("DELETE FROM reader_account_uploads WHERE id=? AND owner=?")
        .bind(&id)
        .bind(user.id)
        .execute(store.pool())
        .await?;
    remove_chunks(&store, &id).await?;
    Ok(Json(json!({"cancelled":true})))
}
async fn finish(
    user: User,
    State(store): State<Store>,
    Extension(svc): Extension<Services>,
    Path(id): Path<String>,
) -> Result<Json<Value>, ApiError> {
    owned(&store, &user.id, &id).await?;
    // Complete and record the result even if the response connection disappears.
    tokio::spawn(async move {
        let _lock = lock(&store, &id).await?;
        let u = owned(&store, &user.id, &id).await?;
        if let Some(doc_id) = u.doc_id {
            return Ok(Json(json!({"doc_id":doc_id})));
        }
        if u.received != u.size {
            return Err(ApiError::bad("upload is incomplete"));
        }
        let permit = svc.batch_permit().await?;
        let input = transfer::assemble(
            permit,
            dir(&store, &id),
            store.root().join("staging"),
            u.name,
            u.size,
            Some(u.sha256),
        )
        .await?;
        let doc = documents::import(&store, &svc, &user.id, input).await?;
        sqlx::query("UPDATE reader_account_uploads SET doc_id=?,expires=? WHERE id=?")
            .bind(&doc.id)
            .bind(now() + LIFE)
            .bind(&id)
            .execute(store.pool())
            .await?;
        if let Err(error) = remove_chunks(&store, &id).await {
            tracing::warn!(%error,"deferred chunk cleanup");
        }
        Ok(Json(json!({"doc_id":doc.id})))
    })
    .await
    .map_err(ApiError::internal)?
}
pub(super) fn start_cleanup(store: Store) {
    tokio::spawn(async move {
        let mut timer = tokio::time::interval(Duration::from_secs(600));
        loop {
            timer.tick().await;
            transfer::cleanup(&store).await;
            // Recover orphaned staging directories after an account deletion or
            // a crash between committing a receipt and unlinking its chunks.
            if let Ok(mut dirs) = tokio::fs::read_dir(store.root().join("uploads")).await {
                while let Ok(Some(entry)) = dirs.next_entry().await {
                    let Ok(id) = entry.file_name().into_string() else {
                        continue;
                    };
                    if Uuid::parse_str(&id).is_err() {
                        continue;
                    }
                    let inactive = sqlx::query_scalar::<_, bool>(
                        "SELECT NOT EXISTS(SELECT 1 FROM reader_account_uploads WHERE id=? AND doc_id IS NULL)",
                    )
                    .bind(&id)
                    .fetch_one(store.pool())
                    .await
                    .inspect_err(rd_store::observe_sqlite_error);
                    if matches!(inactive, Ok(true)) {
                        let _ = remove_chunks(&store, &id).await;
                    }
                }
            }
            let Ok(ids) = sqlx::query_scalar::<_, String>(
                "SELECT id FROM reader_account_uploads WHERE expires<=? LIMIT 256",
            )
            .bind(now())
            .fetch_all(store.pool())
            .await
            .inspect_err(rd_store::observe_sqlite_error) else {
                continue;
            };
            for id in ids {
                let Ok(_lock) = lock(&store, &id).await else {
                    continue;
                };
                if sqlx::query("DELETE FROM reader_account_uploads WHERE id=? AND expires<=?")
                    .bind(&id)
                    .bind(now())
                    .execute(store.pool())
                    .await
                    .inspect_err(rd_store::observe_sqlite_error)
                    .is_ok_and(|r| r.rows_affected() == 1)
                {
                    let _ = remove_chunks(&store, &id).await;
                }
            }
        }
    });
}
