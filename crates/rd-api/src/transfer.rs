use crate::{
    Services, documents,
    entity::{transfer as session, upload},
    files::Upload,
    now,
};
use axum::{
    Extension, Json, Router,
    body::Bytes,
    extract::{ConnectInfo, Path, State},
    http::{HeaderMap, header},
    response::IntoResponse,
    routing::{get, post, put},
};
use qrcode::{QrCode, render::svg};
use rd_store::{ApiError, Store, User};
use sea_orm::{ColumnTrait, EntityTrait, QueryFilter};
use serde::Deserialize;
use serde_json::{Value, json};
use std::{
    io::{Read, Write},
    net::SocketAddr,
};
use tempfile::NamedTempFile;
use uuid::Uuid;

const LIFE: i64 = 600;
pub(super) const CHUNK: usize = 2 * 1024 * 1024;
pub fn router() -> Router<Store> {
    Router::new()
        .route("/transfer/sessions", post(create))
        .route("/transfer/code", post(lookup))
        .route("/transfer/sessions/{id}", get(status).delete(close))
        .route("/transfer/sessions/{id}/approve", post(approve))
        .route("/transfer/sessions/{id}/uploads", post(begin))
        .route("/transfer/uploads/{id}", get(offset))
        .route(
            "/transfer/uploads/{id}/chunks/{n}",
            put(chunk).layer(axum::extract::DefaultBodyLimit::max(CHUNK)),
        )
        .route("/transfer/uploads/{id}/finish", post(finish))
        .route("/transfer/qr", post(qr))
}
fn secret() -> String {
    format!("{}{}", Uuid::new_v4().simple(), Uuid::new_v4().simple())
}
fn digest(key: &str) -> String {
    blake3::hash(key.as_bytes()).to_hex().to_string()
}
#[derive(Deserialize)]
struct Create {
    device: String,
}
async fn create(
    State(store): State<Store>,
    peer: Option<Extension<ConnectInfo<SocketAddr>>>,
    Json(q): Json<Create>,
) -> Result<Json<Value>, ApiError> {
    let ip = peer
        .map(|p| p.0.0.ip().to_string())
        .unwrap_or_else(|| "localhost".into());
    let device = q.device.trim();
    if device.is_empty() || device.chars().count() > 100 {
        return Err(ApiError::bad("invalid device name"));
    }
    let id = Uuid::new_v4().to_string();
    let sender = secret();
    let code = format!("{:08}", (Uuid::new_v4().as_u128() >> 80) % 100_000_000);
    let ts = now();
    let expires = ts + LIFE;
    let result=sqlx::query("INSERT INTO reader_transfers (id,device,peer,code_hash,sender_hash,state,expires,created) SELECT ?,?,?,?,?, 'pending',?,? WHERE (SELECT COUNT(*) FROM reader_transfers WHERE peer=? AND created>?)<20")
        .bind(&id).bind(device).bind(&ip).bind(digest(&code)).bind(digest(&sender)).bind(expires).bind(ts).bind(&ip).bind(ts-60).execute(store.pool()).await?;
    if result.rows_affected() != 1 {
        return Err(ApiError::bad("too many transfer sessions; try again later"));
    }
    Ok(Json(
        json!({"id":id,"code":code,"sender_key":sender,"expires":expires,"chunk_bytes":CHUNK}),
    ))
}
fn header_key<'a>(h: &'a HeaderMap, key: &str) -> Result<&'a str, ApiError> {
    h.get(key)
        .and_then(|s| s.to_str().ok())
        .filter(|s| !s.is_empty() && s.len() <= 128)
        .ok_or_else(ApiError::unauthorized)
}
async fn active(store: &Store, id: &str) -> Result<session::Model, ApiError> {
    session::Entity::find_by_id(id)
        .filter(session::Column::Expires.gt(now()))
        .filter(session::Column::State.ne("closed"))
        .one(store.db())
        .await?
        .ok_or_else(ApiError::missing)
}
async fn sender(store: &Store, id: &str, h: &HeaderMap) -> Result<session::Model, ApiError> {
    let s = active(store, id).await?;
    if digest(header_key(h, "x-transfer-key")?) != s.sender_hash {
        return Err(ApiError::forbidden());
    }
    Ok(s)
}
async fn status(
    State(store): State<Store>,
    Path(id): Path<String>,
    h: HeaderMap,
) -> Result<Json<Value>, ApiError> {
    let s = active(&store, &id).await?;
    let valid = header_key(&h, "x-transfer-key").is_ok_and(|k| digest(k) == s.sender_hash)
        || header_key(&h, "x-transfer-code").is_ok_and(|c| digest(c) == s.code_hash);
    if !valid {
        return Err(ApiError::forbidden());
    }
    Ok(Json(
        json!({"id":s.id,"state":s.state,"device":s.device,"peer":s.peer,"expires":s.expires,"files":s.files}),
    ))
}
#[derive(Deserialize)]
struct Approval {
    code: String,
}
async fn lookup(
    user: User,
    State(store): State<Store>,
    Json(q): Json<Approval>,
) -> Result<Json<Value>, ApiError> {
    if q.code.len() != 8 || !q.code.bytes().all(|c| c.is_ascii_digit()) {
        return Err(ApiError::bad("enter the eight-digit transfer code"));
    }
    let window = now() / 60;
    let attempts:i64=sqlx::query_scalar("INSERT INTO reader_code_attempts(user_id,window,n) VALUES(?,?,1) ON CONFLICT(user_id) DO UPDATE SET window=excluded.window,n=CASE WHEN window=excluded.window THEN n+1 ELSE 1 END RETURNING n")
        .bind(&user.id).bind(window).fetch_one(store.pool()).await?;
    if attempts > 8 {
        return Err(ApiError::bad("too many attempts; try again in one minute"));
    }
    let sessions = session::Entity::find()
        .filter(session::Column::CodeHash.eq(digest(&q.code)))
        .filter(session::Column::State.eq("pending"))
        .filter(session::Column::Expires.gt(now()))
        .all(store.db())
        .await?;
    let [s] = sessions.as_slice() else {
        return Err(ApiError::missing());
    };
    Ok(Json(
        json!({"id":s.id,"device":s.device,"peer":s.peer,"expires":s.expires}),
    ))
}
async fn approve(
    user: User,
    State(store): State<Store>,
    Path(id): Path<String>,
    Json(q): Json<Approval>,
) -> Result<Json<Value>, ApiError> {
    let updated=sqlx::query("UPDATE reader_transfers SET owner=?,state='approved' WHERE id=? AND state='pending' AND code_hash=? AND expires>?")
        .bind(user.id).bind(id).bind(digest(&q.code)).bind(now()).execute(store.pool()).await?;
    if updated.rows_affected() == 0 {
        return Err(ApiError::bad("invalid or expired transfer"));
    }
    Ok(Json(json!({"state":"approved"})))
}
async fn close(
    State(store): State<Store>,
    Path(id): Path<String>,
    h: HeaderMap,
) -> Result<Json<Value>, ApiError> {
    sender(&store, &id, &h).await?;
    sqlx::query("UPDATE reader_transfers SET state='closed' WHERE id=?")
        .bind(&id)
        .execute(store.pool())
        .await?;
    cleanup(&store).await;
    Ok(Json(json!({"state":"closed"})))
}
pub(crate) async fn cleanup(store: &Store) {
    let expired = sqlx::query_scalar::<_, String>(
        "DELETE FROM reader_transfers WHERE expires<=? OR state='closed' RETURNING id",
    )
    .bind(now())
    .fetch_all(store.pool())
    .await
    .inspect_err(rd_store::observe_sqlite_error);
    if let Ok(ids) = expired {
        for id in ids {
            let _ = tokio::fs::remove_dir_all(store.root().join("transfers").join(id)).await;
        }
    }
}
#[derive(Deserialize)]
struct FileInfo {
    name: String,
    size: i64,
}
async fn begin(
    Extension(svc): Extension<Services>,
    State(store): State<Store>,
    Path(id): Path<String>,
    h: HeaderMap,
    Json(q): Json<FileInfo>,
) -> Result<Json<Value>, ApiError> {
    let s = sender(&store, &id, &h).await?;
    if s.state != "approved" {
        return Err(ApiError::forbidden());
    }
    if q.size <= 0
        || q.size > svc.max_book_bytes as i64
        || q.name.trim().is_empty()
        || q.name.len() > 512
        || q.name.contains(['/', '\\'])
    {
        return Err(ApiError::bad("invalid file name or size"));
    }
    let upload = Uuid::new_v4().to_string();
    let mut tx = store.pool().begin().await?;
    let recorded=sqlx::query("UPDATE reader_transfers SET files=files+1 WHERE id=? AND state='approved' AND expires>? AND files<16").bind(&id).bind(now()).execute(&mut *tx).await?;
    if recorded.rows_affected() == 0 {
        return Err(ApiError::bad("transfer is closed or full"));
    }
    sqlx::query("INSERT INTO reader_uploads(id,transfer_id,name,size) VALUES (?,?,?,?)")
        .bind(&upload)
        .bind(&id)
        .bind(q.name)
        .bind(q.size)
        .execute(&mut *tx)
        .await?;
    tokio::fs::create_dir_all(store.root().join("transfers").join(&id).join(&upload))
        .await
        .map_err(ApiError::internal)?;
    tx.commit().await?;
    Ok(Json(json!({"id":upload,"received":0,"chunk_bytes":CHUNK})))
}
async fn authorized_upload(
    store: &Store,
    id: &str,
    h: &HeaderMap,
) -> Result<(upload::Model, session::Model), ApiError> {
    let u = upload::Entity::find_by_id(id)
        .one(store.db())
        .await?
        .ok_or_else(ApiError::missing)?;
    let s = sender(store, &u.transfer_id, h).await?;
    if s.state != "approved" {
        return Err(ApiError::forbidden());
    }
    Ok((u, s))
}
async fn offset(
    State(store): State<Store>,
    Path(id): Path<String>,
    h: HeaderMap,
) -> Result<Json<Value>, ApiError> {
    let (u, _) = authorized_upload(&store, &id, &h).await?;
    Ok(Json(
        json!({"received":u.received,"size":u.size,"doc_id":u.doc_id}),
    ))
}
async fn chunk(
    State(store): State<Store>,
    Path((id, n)): Path<(String, u32)>,
    h: HeaderMap,
    body: Bytes,
) -> Result<Json<Value>, ApiError> {
    let (u, _) = authorized_upload(&store, &id, &h).await?;
    let path = store
        .root()
        .join("transfers")
        .join(&u.transfer_id)
        .join(&id);
    let next = store_chunk(path, n, body, u.received, u.size).await?;
    let from = i64::from(n) * CHUNK as i64;
    sqlx::query("UPDATE reader_uploads SET received=? WHERE id=? AND received=?")
        .bind(next)
        .bind(id)
        .bind(from)
        .execute(store.pool())
        .await?;
    Ok(Json(json!({"received":u.received.max(next)})))
}
pub(super) async fn store_chunk(
    path: std::path::PathBuf,
    n: u32,
    body: Bytes,
    received: i64,
    size: i64,
) -> Result<i64, ApiError> {
    let from = i64::from(n) * CHUNK as i64;
    let len = body.len() as i64;
    if from > received || from >= size || len != (size - from).min(CHUNK as i64) {
        return Err(ApiError::bad("chunk offset or size mismatch"));
    }
    tokio::task::spawn_blocking(move || -> Result<(), ApiError> {
        let mut tmp = NamedTempFile::new_in(&path).map_err(ApiError::internal)?;
        tmp.write_all(&body).map_err(ApiError::internal)?;
        tmp.as_file().sync_data().map_err(ApiError::internal)?;
        let dst = path.join(n.to_string());
        match tmp.persist_noclobber(&dst) {
            Ok(_) => {
                #[cfg(unix)]
                std::fs::File::open(&path)
                    .and_then(|dir| dir.sync_all())
                    .map_err(ApiError::internal)?;
                Ok(())
            }
            Err(e)
                if e.error.kind() == std::io::ErrorKind::AlreadyExists
                    && std::fs::read(&dst).map_err(ApiError::internal)?.as_slice()
                        == body.as_ref() =>
            {
                Ok(())
            }
            Err(e) if e.error.kind() == std::io::ErrorKind::AlreadyExists => {
                Err(ApiError::bad("chunk differs from previous upload"))
            }
            Err(e) => Err(ApiError::internal(e.error)),
        }
    })
    .await
    .map_err(ApiError::internal)??;
    Ok(from + len)
}
async fn finish(
    State(store): State<Store>,
    Extension(svc): Extension<Services>,
    Path(id): Path<String>,
    h: HeaderMap,
) -> Result<Json<Value>, ApiError> {
    let (u, s) = authorized_upload(&store, &id, &h).await?;
    let owner = s.owner.ok_or_else(ApiError::forbidden)?;
    if let Some(doc_id) = u.doc_id {
        return Ok(Json(json!({"doc_id":doc_id})));
    }
    if u.received != u.size {
        return Err(ApiError::bad("upload is incomplete"));
    }
    let path = store.root().join("transfers").join(s.id).join(&id);
    let staging = store.root().join("staging");
    let slot = svc.batch_permit().await?;
    let input = assemble(slot, path, staging, u.name, u.size, None).await?;
    let doc = documents::import(&store, &svc, &owner, input).await?;
    sqlx::query("UPDATE reader_uploads SET doc_id=? WHERE id=?")
        .bind(&doc.id)
        .bind(id)
        .execute(store.pool())
        .await?;
    Ok(Json(json!({"doc_id":doc.id})))
}
pub(super) async fn assemble(
    slot: tokio::sync::OwnedSemaphorePermit,
    path: std::path::PathBuf,
    staging: std::path::PathBuf,
    name: String,
    expected_size: i64,
    expected_sha: Option<String>,
) -> Result<Upload, ApiError> {
    tokio::task::spawn_blocking(move || -> Result<Upload, ApiError> {
        let _slot = slot;
        let mut file = NamedTempFile::new_in(staging).map_err(ApiError::internal)?;
        let mut hash = blake3::Hasher::new();
        let mut sha = expected_sha
            .as_ref()
            .map(|_| ring::digest::Context::new(&ring::digest::SHA256));
        let mut size = 0;
        for n in 0..(expected_size as usize).div_ceil(CHUNK) {
            let mut src =
                std::fs::File::open(path.join(n.to_string())).map_err(ApiError::internal)?;
            let mut buf = [0; 65536];
            loop {
                let got = src.read(&mut buf).map_err(ApiError::internal)?;
                if got == 0 {
                    break;
                }
                file.write_all(&buf[..got]).map_err(ApiError::internal)?;
                hash.update(&buf[..got]);
                if let Some(sha) = &mut sha {
                    sha.update(&buf[..got]);
                }
                size += got as i64;
            }
        }
        if size != expected_size {
            return Err(ApiError::bad("upload has the wrong size"));
        }
        if let (Some(sha), Some(expected)) = (sha, expected_sha) {
            let actual = sha
                .finish()
                .as_ref()
                .iter()
                .map(|b| format!("{b:02x}"))
                .collect::<String>();
            if actual != expected {
                return Err(ApiError::bad("file digest mismatch"));
            }
        }
        Ok(Upload {
            name,
            file,
            hash: hash.finalize().to_hex().to_string(),
            size,
        })
    })
    .await
    .map_err(ApiError::internal)?
}
#[derive(Deserialize)]
struct Qr {
    url: String,
}
async fn qr(Json(q): Json<Qr>) -> Result<impl IntoResponse, ApiError> {
    if q.url.len() > 2400 {
        return Err(ApiError::bad("QR content too long"));
    }
    let code = QrCode::new(q.url.as_bytes()).map_err(ApiError::internal)?;
    Ok((
        [
            (header::CONTENT_TYPE, "image/svg+xml"),
            (header::CACHE_CONTROL, "no-store"),
        ],
        code.render::<svg::Color>().min_dimensions(200, 200).build(),
    ))
}
