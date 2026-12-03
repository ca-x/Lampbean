mod catalog;
mod onedrive;
pub(crate) mod secrets;
mod zlibrary;

use crate::{Services, documents, files::Upload, now};
use axum::{
    Extension, Json, Router,
    body::Body,
    extract::{DefaultBodyLimit, Path, State},
    http::{HeaderValue, Request, StatusCode, header},
    routing::{delete, get, post, put},
};
use rd_remote::{Options, RemoteData};
use rd_store::{ApiError, Document, Mode, RemoteImport, ScopedUser as RemoteUser, Store, User};
use serde::{Deserialize, Deserializer, Serialize};
use serde_json::{Value, json};
use sqlx::SqliteConnection;
use std::{
    path::{Path as FsPath, PathBuf},
    sync::Arc,
    time::Duration,
};
use tokio::sync::{OnceCell, OwnedSemaphorePermit, Semaphore};
use tower_http::set_header::SetResponseHeaderLayer;
use uuid::Uuid;

#[derive(Clone)]
struct Cloud {
    root: Arc<PathBuf>,
    key: Arc<OnceCell<secrets::Key>>,
    microsoft: Arc<onedrive::Microsoft>,
    connections: Arc<Semaphore>,
    server_private: bool,
    zlibrary_proxy: Option<Arc<str>>,
    zlibrary_mirrors: Arc<[String]>,
}

impl Cloud {
    async fn key(&self) -> Result<&secrets::Key, ApiError> {
        self.key
            .get_or_try_init(|| async {
                let root = self.root.clone();
                tokio::task::spawn_blocking(move || secrets::Key::load(&root))
                    .await
                    .map_err(ApiError::internal)?
                    .map_err(ApiError::internal)
            })
            .await
    }

    fn slot(&self) -> Result<OwnedSemaphorePermit, ApiError> {
        self.connections
            .clone()
            .try_acquire_owned()
            .map_err(|_| ApiError::conflict("cloud connections are busy; try again"))
    }

    fn private(&self, store: &Store, user: &User) -> bool {
        store.mode() == Mode::Local || (self.server_private && user.role == "admin")
    }
}

pub(super) fn router(root: &FsPath) -> Router<Store> {
    let cloud = Cloud {
        root: Arc::new(root.to_path_buf()),
        key: Arc::default(),
        microsoft: Arc::new(onedrive::Microsoft::new()),
        connections: Arc::new(Semaphore::new(8)),
        server_private: std::env::var("LAMPBEAN_REMOTE_ALLOW_PRIVATE").as_deref() == Ok("1"),
        zlibrary_proxy: std::env::var("LAMPBEAN_ZLIBRARY_PROXY")
            .ok()
            .filter(|value| !value.trim().is_empty())
            .map(Arc::from),
        zlibrary_mirrors: zlibrary::configured_mirrors(
            &std::env::var("LAMPBEAN_ZLIBRARY_MIRRORS").unwrap_or_default(),
        )
        .into(),
    };
    Router::new()
        .route("/remote/plugins", get(plugins))
        .route("/remote/plugins/{id}", put(toggle))
        .route("/remote/sources", get(sources).post(create))
        .route("/remote/sources/{id}", delete(disconnect))
        .route("/remote/sources/{id}/sync", post(sync))
        .route("/remote/books", get(books))
        .route("/remote/books/{id}/download", post(download))
        .route("/remote/history", get(history).delete(clear_history))
        .route("/remote/onedrive/authorize", post(onedrive::start))
        .route("/remote/onedrive/authorize/{id}", post(onedrive::poll))
        .merge(zlibrary::router())
        .layer(Extension(cloud))
        .layer(DefaultBodyLimit::max(64 * 1024))
        .layer(SetResponseHeaderLayer::overriding(
            header::CACHE_CONTROL,
            HeaderValue::from_static("private, no-store"),
        ))
}

async fn activation(store: &Store, owner: &str, provider: &str) -> Result<i64, ApiError> {
    sqlx::query_scalar(
        "SELECT activation FROM remote_plugins WHERE owner=? AND provider=? AND enabled=1",
    )
    .bind(owner)
    .bind(provider)
    .fetch_optional(store.pool())
    .await?
    .ok_or_else(|| ApiError::bad("enable the storage plugin first"))
}

fn changed(store: &Store, owner: &str) {
    store.notify(owner, "remote.changed", Value::Null);
}

async fn plugins(
    RemoteUser(user): RemoteUser,
    State(store): State<Store>,
    Extension(cloud): Extension<Cloud>,
) -> Result<Json<Vec<Value>>, ApiError> {
    let enabled: Vec<String> =
        sqlx::query_scalar("SELECT provider FROM remote_plugins WHERE owner=? AND enabled=1")
            .bind(&user.id)
            .fetch_all(store.pool())
            .await?;
    let mut providers: Vec<_> = rd_remote::providers()
        .into_iter()
        .map(|p| {
            let is_enabled = enabled.contains(&p.id);
            let is_microsoft = p.id == "onedrive";
            let mut value = json!(p);
            value["enabled"] = json!(is_enabled);
            if is_microsoft {
                value["device_login_configured"] = json!(cloud.microsoft.configured());
            }
            value
        })
        .collect();
    providers.push(json!({
        "id": zlibrary::ID,
        "label": "Z-Library",
        "fields": [],
        "default_mirror": rd_remote::zlibrary::DEFAULT_MIRROR,
        "enabled": enabled.iter().any(|provider| provider == zlibrary::ID),
        "custom_mirror_editable": zlibrary::may_set_custom_mirror(&store, &user, &cloud),
        "server_mirrors": cloud.zlibrary_mirrors.as_ref(),
        "proxy_editable": zlibrary::may_set_proxy(&store, &user),
        "server_proxy": cloud.zlibrary_proxy.is_some(),
    }));
    Ok(Json(providers))
}

#[derive(Deserialize)]
struct Toggle {
    enabled: bool,
}

async fn toggle(
    RemoteUser(user): RemoteUser,
    State(store): State<Store>,
    Path(id): Path<String>,
    Json(req): Json<Toggle>,
) -> Result<StatusCode, ApiError> {
    if id != zlibrary::ID && !rd_remote::providers().iter().any(|p| p.id == id) {
        return Err(ApiError::missing());
    }
    sqlx::query("INSERT INTO remote_plugins(owner,provider,enabled) VALUES(?,?,?)
        ON CONFLICT(owner,provider) DO UPDATE SET enabled=excluded.enabled,activation=activation+1 WHERE enabled<>excluded.enabled")
        .bind(&user.id).bind(id).bind(req.enabled).execute(store.pool()).await?;
    changed(&store, &user.id);
    Ok(StatusCode::NO_CONTENT)
}
async fn sources(
    RemoteUser(user): RemoteUser,
    State(store): State<Store>,
) -> Result<Json<Vec<catalog::Source>>, ApiError> {
    Ok(Json(catalog::sources(&store, &user.id).await?))
}
async fn books(
    RemoteUser(user): RemoteUser,
    State(store): State<Store>,
) -> Result<Json<Vec<catalog::Book>>, ApiError> {
    Ok(Json(catalog::books(&store, &user.id).await?))
}
async fn history(
    RemoteUser(user): RemoteUser,
    State(store): State<Store>,
) -> Result<Json<Vec<catalog::DownloadRecord>>, ApiError> {
    Ok(Json(catalog::history(&store, &user.id).await?))
}
async fn clear_history(
    RemoteUser(user): RemoteUser,
    State(store): State<Store>,
) -> Result<StatusCode, ApiError> {
    sqlx::query("DELETE FROM remote_downloads WHERE owner=?")
        .bind(&user.id)
        .execute(store.pool())
        .await?;
    changed(&store, &user.id);
    Ok(StatusCode::NO_CONTENT)
}
async fn disconnect(
    RemoteUser(user): RemoteUser,
    State(store): State<Store>,
    Path(id): Path<String>,
) -> Result<StatusCode, ApiError> {
    let result = sqlx::query("DELETE FROM remote_sources WHERE owner=? AND id=?")
        .bind(&user.id)
        .bind(id)
        .execute(store.pool())
        .await?;
    if result.rows_affected() == 0 {
        return Err(ApiError::missing());
    }
    changed(&store, &user.id);
    Ok(StatusCode::NO_CONTENT)
}

#[derive(Deserialize, Serialize)]
struct Credentials {
    options: Options,
    microsoft: Option<onedrive::Grant>,
}

impl Credentials {
    fn options(&self) -> Options {
        let mut opts = self.options.clone();
        if let Some(grant) = &self.microsoft {
            opts.insert("access_token".to_owned(), grant.access_token.clone());
        }
        opts
    }
}

fn context(owner: &str, id: &str, provider: &str) -> Vec<u8> {
    format!("lampbean-remote-v1\0{owner}\0{id}\0{provider}").into_bytes()
}

async fn operator(
    store: &Store,
    user: &User,
    cloud: &Cloud,
    conn: &catalog::Connection,
) -> Result<Arc<dyn RemoteData>, ApiError> {
    if conn.provider == zlibrary::ID {
        return Ok(Arc::new(zlibrary::client(store, user, cloud, conn).await?));
    }
    let aad = context(&user.id, &conn.id, &conn.provider);
    let key = cloud.key().await?;
    let mut saved: Credentials = key.unseal(&aad, &conn.sealed)?;
    if let Some(grant) = &mut saved.microsoft
        && grant.expires_at <= now() + 90
    {
        cloud.microsoft.refresh(grant).await?;
        let sealed = key.seal(&aad, &saved)?;
        let result =
            sqlx::query("UPDATE remote_sources SET sealed=? WHERE owner=? AND id=? AND sealed=?")
                .bind(sealed)
                .bind(&user.id)
                .bind(&conn.id)
                .bind(&conn.sealed)
                .execute(store.pool())
                .await?;
        if result.rows_affected() == 0 {
            // A parallel refresh may already have saved a newer rotating refresh token.
            let current = catalog::connection(store, &user.id, &conn.id).await?;
            saved = key.unseal(&aad, &current.sealed)?;
        }
    }
    rd_remote::open(&conn.provider, &saved.options(), cloud.private(store, user))
        .await
        .map_err(|e| ApiError::bad(&e.to_string()))
}

async fn scan(op: &dyn RemoteData) -> Result<Vec<rd_remote::RemoteEntry>, ApiError> {
    tokio::time::timeout(Duration::from_secs(120), op.scan())
        .await
        .map_err(|_| ApiError::bad("cloud listing timed out"))?
        .map_err(|e| ApiError::bad(&e.to_string()))
}

#[derive(Deserialize)]
struct NewSource {
    name: String,
    provider: String,
    #[serde(default)]
    options: Options,
    authorization_id: Option<String>,
}

fn source_name(name: &str) -> Result<&str, ApiError> {
    let name = name.trim();
    if name.is_empty() || name.len() > 160 || name.chars().any(char::is_control) {
        return Err(ApiError::bad("invalid connection name"));
    }
    Ok(name)
}

async fn insert_source(
    tx: &mut SqliteConnection,
    owner: &str,
    id: &str,
    provider: &str,
    name: &str,
    sealed: &[u8],
) -> Result<(), ApiError> {
    let count: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM remote_sources WHERE owner=?")
        .bind(owner)
        .fetch_one(&mut *tx)
        .await?;
    if count >= 64 {
        return Err(ApiError::bad("up to 64 remote connections per library"));
    }
    sqlx::query("INSERT INTO remote_sources(id,owner,provider,name,sealed) VALUES(?,?,?,?,?)")
        .bind(id)
        .bind(owner)
        .bind(provider)
        .bind(name)
        .bind(sealed)
        .execute(tx)
        .await?;
    Ok(())
}

async fn create(
    RemoteUser(user): RemoteUser,
    State(store): State<Store>,
    Extension(cloud): Extension<Cloud>,
    Json(req): Json<NewSource>,
) -> Result<Json<catalog::Source>, ApiError> {
    if req.provider == zlibrary::ID {
        return Err(ApiError::bad("use the Z-Library connection endpoint"));
    }
    let name = source_name(&req.name)?;
    let epoch = activation(&store, &user.id, &req.provider).await?;
    let _slot = cloud.slot()?;
    let (id, grant) = match req.authorization_id {
        Some(id) if req.provider == "onedrive" => {
            let g = cloud.microsoft.grant(&user.id, &id, epoch).await?;
            (id, Some(g))
        }
        Some(_) => return Err(ApiError::bad("unexpected Microsoft authorization")),
        None => (Uuid::new_v4().to_string(), None),
    };
    let from_device = grant.is_some();
    let creds = Credentials {
        options: req.options,
        microsoft: grant,
    };
    let op = rd_remote::open(
        &req.provider,
        &creds.options(),
        cloud.private(&store, &user),
    )
    .await
    .map_err(|e| ApiError::bad(&e.to_string()))?;
    let entries = scan(op.as_ref()).await?;
    let sealed = cloud
        .key()
        .await?
        .seal(&context(&user.id, &id, &req.provider), &creds)?;
    let mut tx = store.pool().begin_with("BEGIN IMMEDIATE").await?;
    insert_source(&mut tx, &user.id, &id, &req.provider, name, &sealed).await?;
    catalog::Scan {
        owner: &user.id,
        source: &id,
        provider: &req.provider,
        generation: 0,
        activation: epoch,
    }
    .publish(&mut tx, &entries)
    .await?;
    tx.commit().await?;
    if from_device {
        cloud.microsoft.forget(&id).await;
    }
    changed(&store, &user.id);
    Ok(Json(catalog::source(&store, &user.id, &id).await?))
}

async fn sync(
    RemoteUser(user): RemoteUser,
    State(store): State<Store>,
    Extension(cloud): Extension<Cloud>,
    Path(id): Path<String>,
) -> Result<Json<catalog::Source>, ApiError> {
    let conn = catalog::connection(&store, &user.id, &id).await?;
    let _slot = cloud.slot()?;
    if conn.provider == zlibrary::ID {
        return zlibrary::check(&store, &user, &cloud, &conn)
            .await
            .map(Json);
    }
    let op = operator(&store, &user, &cloud, &conn).await?;
    let files = scan(op.as_ref()).await?;
    let mut tx = store.pool().begin_with("BEGIN IMMEDIATE").await?;
    catalog::Scan {
        owner: &user.id,
        source: &id,
        provider: &conn.provider,
        generation: conn.generation,
        activation: conn.activation,
    }
    .publish(&mut tx, &files)
    .await?;
    tx.commit().await?;
    changed(&store, &user.id);
    Ok(Json(catalog::source(&store, &user.id, &id).await?))
}

#[derive(Deserialize)]
struct Destination {
    #[serde(deserialize_with = "folder")]
    folder_id: Option<String>,
    #[serde(default)]
    redownload: bool,
    request_id: Option<Uuid>,
}
fn folder<'de, D: Deserializer<'de>>(d: D) -> Result<Option<String>, D::Error> {
    Option::deserialize(d)
}

async fn download(
    RemoteUser(user): RemoteUser,
    State(store): State<Store>,
    Extension(cloud): Extension<Cloud>,
    Extension(svc): Extension<Services>,
    Path(id): Path<String>,
    Json(req): Json<Destination>,
) -> Result<Json<Document>, ApiError> {
    let book = catalog::book(&store, &user.id, &id).await?;
    let origin = RemoteImport {
        object_id: id,
        revision: book.revision,
        activation: book.activation,
        folder_id: req.folder_id,
        request_id: req.request_id.unwrap_or_else(Uuid::new_v4).to_string(),
        redownload: req.redownload,
    };
    if req.request_id.is_some()
        && let Some(doc) = origin.receipt(store.db(), &user.id).await?
    {
        return Ok(Json(doc));
    }
    if let Some(folder) = &origin.folder_id {
        sqlx::query_scalar::<_, String>("SELECT id FROM folders WHERE user_id=? AND id=?")
            .bind(&user.id)
            .bind(folder)
            .fetch_one(store.pool())
            .await?;
    }
    if let Some(id) = book.doc_id
        && !req.redownload
    {
        let doc = store.document(&user.id, &id).await?;
        if doc.folder_id != origin.folder_id {
            return Err(ApiError::conflict(
                "book is already in another folder; choose Download again",
            ));
        }
        return Ok(Json(doc));
    }
    if book.size.is_some_and(|n| n > svc.max_book_bytes as i64) {
        return Err(ApiError::bad("cloud book exceeds the library size limit"));
    }
    let conn = catalog::connection(&store, &user.id, &book.source_id).await?;
    let input = {
        let _slot = cloud.slot()?;
        let op = operator(&store, &user, &cloud, &conn).await?;
        let receive = async {
            let stream = op
                .read(&book.path)
                .await
                .map_err(|e| ApiError::bad(&e.to_string()))?;
            Upload::receive(
                &store.root().join("staging"),
                Some(book.path.clone()),
                Request::new(Body::from_stream(stream)),
                svc.max_book_bytes,
            )
            .await
        };
        tokio::time::timeout(Duration::from_secs(1800), receive)
            .await
            .map_err(|_| ApiError::bad("cloud download timed out"))??
    };
    let doc = documents::import_with_origin(&store, &svc, &user.id, input, Some(&origin)).await?;
    changed(&store, &user.id);
    Ok(Json(doc))
}
