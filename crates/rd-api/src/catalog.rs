use axum::{
    Json, Router,
    extract::{Path, State},
    http::{HeaderMap, header},
    response::IntoResponse,
    routing::{get, post, put},
};
use md5::{Digest, Md5};
use rd_store::{ApiError, Store, User};
use serde::Deserialize;
use serde_json::{Value, json};
use std::fmt::Write;
pub fn router() -> Router<Store> {
    Router::new()
        .route("/opds", get(opds))
        .route("/opds/", get(opds))
        .route("/api/v1/kosync/link", post(link))
        .route("/kosync/users/auth", get(auth))
        .route("/kosync/syncs/progress", put(push))
        .route("/kosync/syncs/progress/{id}", get(pull))
}
fn escape(s: &str) -> String {
    s.replace('&', "&amp;")
        .replace('<', "&lt;")
        .replace('>', "&gt;")
        .replace('"', "&quot;")
}
async fn opds(user: User, State(store): State<Store>) -> Result<impl IntoResponse, ApiError> {
    let rows=sqlx::query_as::<_,(String,String,String,String,String)>("SELECT id,title,authors,format,strftime('%Y-%m-%dT%H:%M:%SZ',added_at,'unixepoch') FROM documents WHERE user_id=? AND deleted_at IS NULL ORDER BY added_at DESC,id").bind(user.id).fetch_all(store.pool()).await?;
    let updated = rows
        .first()
        .map(|row| row.4.as_str())
        .unwrap_or("1970-01-01T00:00:00Z");
    let brand = if user.locale.starts_with("zh") {
        "灯豆阅读"
    } else {
        "Lampbean"
    };
    let mut out = format!(
        r#"<?xml version="1.0" encoding="utf-8"?><feed xmlns="http://www.w3.org/2005/Atom"><id>urn:lampbean:library</id><title>{brand}</title><updated>{updated}</updated><author><name>{brand}</name></author><link rel="self" href="/opds" type="application/atom+xml;profile=opds-catalog;kind=acquisition"/>"#
    );
    for (id, title, authors, format, updated) in rows {
        let title = escape(&title);
        let authors = escape(&authors);
        let mime = crate::files::mime(&format);
        let _ = write!(
            out,
            r#"<entry><id>urn:lampbean:{id}</id><title>{title}</title><author><name>{authors}</name></author><updated>{updated}</updated><link rel="http://opds-spec.org/acquisition" type="{mime}" href="/api/v1/docs/{id}/file"/><link rel="http://opds-spec.org/image" href="/api/v1/docs/{id}/cover"/></entry>"#
        );
    }
    out.push_str("</feed>");
    Ok((
        [(
            header::CONTENT_TYPE,
            "application/atom+xml;profile=opds-catalog;kind=acquisition; charset=utf-8",
        )],
        out,
    ))
}
async fn link(user: User, State(store): State<Store>) -> Result<Json<Value>, ApiError> {
    let name = user.id;
    let password = uuid::Uuid::new_v4().simple().to_string();
    let key = format!("{:x}", Md5::digest(password.as_bytes()));
    sqlx::query("INSERT INTO reader_kosync_accounts(user_id,name,key_hash) VALUES(?,?,?) ON CONFLICT(user_id) DO UPDATE SET key_hash=excluded.key_hash").bind(&name).bind(&name).bind(blake3::hash(key.as_bytes()).to_hex().as_str()).execute(store.pool()).await?;
    Ok(Json(
        json!({"username":name,"password":password,"path":"/kosync"}),
    ))
}
async fn owner(store: &Store, h: &HeaderMap) -> Result<String, ApiError> {
    let field = |key: &str| {
        h.get(key)
            .and_then(|v| v.to_str().ok())
            .ok_or_else(ApiError::unauthorized)
    };
    let hash = blake3::hash(field("x-auth-key")?.as_bytes()).to_hex();
    sqlx::query_scalar("SELECT user_id FROM reader_kosync_accounts WHERE name=? AND key_hash=?")
        .bind(field("x-auth-user")?)
        .bind(hash.as_str())
        .fetch_optional(store.pool())
        .await?
        .ok_or_else(ApiError::unauthorized)
}
async fn auth(State(store): State<Store>, h: HeaderMap) -> Result<Json<Value>, ApiError> {
    owner(&store, &h).await?;
    Ok(Json(json!({"authorized":"OK"})))
}
#[derive(Deserialize)]
struct KoPosition {
    document: String,
    progress: String,
    percentage: f64,
    device: String,
    device_id: String,
}
async fn push(
    State(store): State<Store>,
    h: HeaderMap,
    Json(q): Json<KoPosition>,
) -> Result<Json<Value>, ApiError> {
    let user = owner(&store, &h).await?;
    if q.document.is_empty()
        || q.document.len() > 256
        || !(0.0..=1.).contains(&q.percentage)
        || q.progress.len() > 8192
        || q.device.len() > 256
        || q.device_id.len() > 256
    {
        return Err(ApiError::bad("invalid KOReader position"));
    }
    let data = json!({"document":q.document,"progress":q.progress,"percentage":q.percentage,"device":q.device,"device_id":q.device_id,"timestamp":crate::now()});
    sqlx::query("INSERT INTO reader_kosync_progress(user_id,document,data) VALUES(?,?,?) ON CONFLICT(user_id,document) DO UPDATE SET data=excluded.data").bind(&user).bind(q.document).bind(data.to_string()).execute(store.pool()).await?;
    Ok(Json(data))
}
async fn pull(
    State(store): State<Store>,
    Path(id): Path<String>,
    h: HeaderMap,
) -> Result<Json<Value>, ApiError> {
    let user = owner(&store, &h).await?;
    let data: Option<String> = sqlx::query_scalar(
        "SELECT data FROM reader_kosync_progress WHERE user_id=? AND document=?",
    )
    .bind(user)
    .bind(id)
    .fetch_optional(store.pool())
    .await?;
    Ok(Json(match data {
        Some(s) => serde_json::from_str(&s).map_err(ApiError::internal)?,
        None => json!({}),
    }))
}
