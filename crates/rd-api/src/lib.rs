//! Shared HTTP service for the standalone clients and multi-user server.
mod ai_provider;
mod assistant;
mod catalog;
mod coding;
mod device_send;
mod dictionary;
mod documents;
mod entity;
mod files;
mod fonts;
mod http_cache;
mod jobs;
mod lan;
mod mcp;
mod metrics;
mod neutts;
mod pages;
mod plugins;
mod remote;
mod render_cache;
mod shelf_assets;
mod transfer;
mod uploads;

pub mod cli;

use std::{
    net::{Ipv4Addr, SocketAddr},
    path::PathBuf,
    sync::Arc,
    time::Duration,
};

use anyhow::{Context, Result};
use axum::{
    Extension, Json, Router,
    extract::{DefaultBodyLimit, State, WebSocketUpgrade},
    http::{HeaderMap, HeaderValue, header},
    response::IntoResponse,
    routing::{get, post},
};
use rd_store::{Mode, Store, User};
use serde_json::json;
use tokio::{
    net::TcpListener,
    sync::{OwnedSemaphorePermit, Semaphore, broadcast},
};
use tower_http::{limit::RequestBodyLimitLayer, set_header::SetResponseHeaderLayer};

/// Maximum size of one uploaded book, including transfer imports.
pub const MAX_BOOK_BYTES: usize = 512 * 1024 * 1024;
const DEFAULT_CACHE_BYTES: u64 = 256 * 1024 * 1024;

#[derive(Clone)]
struct Services {
    max_book_bytes: usize,
    render_workers: Arc<Semaphore>,
    batch_workers: Arc<Semaphore>,
    cache: Arc<render_cache::RenderCache>,
    cache_bytes: u64,
    counters: Arc<metrics::Counters>,
}

impl Services {
    fn new(cache_dir: PathBuf, cache_bytes: u64) -> std::io::Result<Self> {
        let mib = std::env::var_os("LAMPBEAN_MAX_BOOK_MIB")
            .map_or(Some(MAX_BOOK_BYTES / (1024 * 1024)), |s| {
                s.to_str()?.parse::<usize>().ok()
            })
            .filter(|n| (1..=2048).contains(n))
            .ok_or_else(|| {
                std::io::Error::new(
                    std::io::ErrorKind::InvalidInput,
                    "LAMPBEAN_MAX_BOOK_MIB must be 1..2048",
                )
            })?;
        Ok(Self {
            max_book_bytes: mib * 1024 * 1024,
            // Preserve the three-worker CPU budget and reserve capacity for reading.
            render_workers: Arc::new(Semaphore::new(2)),
            batch_workers: Arc::new(Semaphore::new(1)),
            cache: render_cache::RenderCache::start(cache_dir, cache_bytes),
            cache_bytes,
            counters: Arc::default(),
        })
    }

    /// Starts with local publications and includes legacy files after the initial disk inventory.
    fn cached_bytes(&self) -> u64 {
        self.cache.bytes()
    }

    async fn render_permit(&self) -> Result<OwnedSemaphorePermit, rd_store::ApiError> {
        Self::permit(&self.render_workers, &self.counters.render_wait).await
    }

    async fn batch_permit(&self) -> Result<OwnedSemaphorePermit, rd_store::ApiError> {
        Self::permit(&self.batch_workers, &self.counters.batch_wait).await
    }

    async fn permit(
        workers: &Arc<Semaphore>,
        wait: &metrics::Histogram,
    ) -> Result<OwnedSemaphorePermit, rd_store::ApiError> {
        let start = std::time::Instant::now();
        let permit = workers
            .clone()
            .acquire_owned()
            .await
            .map_err(rd_store::ApiError::internal)?;
        wait.observe(start.elapsed());
        Ok(permit)
    }
}

/// Loopback connection details consumed by the native NSH host.
pub struct LocalServer {
    /// Random loopback port for this instance.
    pub address: SocketAddr,
    /// Single-use token exchanged at /api/v1/auth/local.
    pub token: String,
}

/// Starts an offline library on the caller's long-lived Tokio runtime.
///
/// # Errors
/// Returns an error if opening the data directory or binding the listener fails.
pub async fn start_local(root: PathBuf) -> Result<LocalServer> {
    let store = Store::open(&root, Mode::Local).await?;
    let token = store
        .local_token()
        .context("local bootstrap token unavailable")?
        .to_owned();
    let app = application(store, DEFAULT_CACHE_BYTES).await?;
    let listener = TcpListener::bind((Ipv4Addr::LOCALHOST, 0)).await?;
    let address = listener.local_addr()?;
    tokio::spawn(async move {
        if let Err(err) = axum::serve(
            listener,
            app.into_make_service_with_connect_info::<SocketAddr>(),
        )
        .await
        {
            tracing::error!(%err, "local reader stopped");
        }
    });
    Ok(LocalServer { address, token })
}

/// Builds a reader service against the given library and starts its persistent job worker.
///
/// # Errors
/// Returns an error when migrations or storage initialization fail.
pub async fn application(store: Store, cache_bytes: u64) -> Result<Router> {
    for dir in [
        "blobs",
        "parsed",
        "cache",
        "staging",
        "locks",
        "fonts",
        "transfers",
        "uploads",
    ] {
        tokio::fs::create_dir_all(store.root().join(dir)).await?;
    }
    sqlx::raw_sql(include_str!("schema.sql"))
        .execute(store.pool())
        .await
        .inspect_err(rd_store::observe_sqlite_error)?;
    let services = Services::new(store.root().join("cache"), cache_bytes)?;
    jobs::start(&store, &services).await?;
    uploads::start_cleanup(store.clone());
    let max_body = services.max_book_bytes + 128 * 1024;
    let api = rd_store::router()
        .merge(documents::router(max_body))
        .merge(fonts::router())
        .layer(axum::middleware::from_fn(http_cache::documents))
        .merge(transfer::router())
        .merge(dictionary::router())
        .merge(uploads::router())
        .merge(lan::router())
        .merge(remote::router(store.root()))
        .merge(assistant::router(store.root()))
        .merge(device_send::router(store.root())?)
        .merge(plugins::router())
        .merge(jobs::router())
        .route("/admin/metrics", get(metrics::admin))
        .route("/events", get(events))
        .route("/bridge", post(pages::new_bridge));
    Ok(Router::new()
        .nest("/api/v1", api)
        .merge(pages::router())
        .merge(catalog::router())
        .merge(mcp::router())
        .route("/metrics", get(metrics::report))
        .route("/health", get(|| async { Json(json!({"status":"ok"})) }))
        .layer(axum::middleware::from_fn_with_state(
            services.counters.clone(),
            metrics::time_request,
        ))
        .layer(Extension(services))
        .layer(RequestBodyLimitLayer::new(
            max_body.max(256 * 1024 * 1024 + 128 * 1024),
        ))
        .layer(DefaultBodyLimit::max(256 * 1024 * 1024 + 128 * 1024))
        .layer(SetResponseHeaderLayer::if_not_present(
            header::X_CONTENT_TYPE_OPTIONS,
            HeaderValue::from_static("nosniff"),
        ))
        .layer(SetResponseHeaderLayer::if_not_present(
            header::REFERRER_POLICY,
            HeaderValue::from_static("no-referrer"),
        ))
        .with_state(store))
}

async fn events(
    user: User,
    State(store): State<Store>,
    headers: HeaderMap,
    ws: WebSocketUpgrade,
) -> Result<impl IntoResponse, rd_store::ApiError> {
    use axum::extract::ws::Message;
    let mut updates = store.subscribe(&user.id);
    let id = store.session_id(&user.id, &headers).await?;
    Ok(ws.on_upgrade(move |mut socket| async move {
        let mut expiry = tokio::time::interval(Duration::from_secs(15));
        expiry.tick().await;
        loop {
            tokio::select! {
                message = socket.recv() => if !matches!(message,Some(Ok(Message::Ping(_) | Message::Pong(_) | Message::Text(_)))) { break },
                _ = expiry.tick() => {
                    if !store.session_active(&user.id, &id).await.unwrap_or(false) { break; }
                },
                change = updates.recv() => {
                    let data=match change {
                        Ok(value)=>value,
                        Err(broadcast::error::RecvError::Lagged(_))=>json!({"event":"refresh"}),
                        Err(broadcast::error::RecvError::Closed)=>break,
                    };
                    if !store.session_active(&user.id, &id).await.unwrap_or(false) { break; }
                    if socket.send(Message::Text(data.to_string().into())).await.is_err(){break}
                }
            }
        }
        let _ = socket.send(Message::Close(None)).await;
    }))
}

pub(crate) fn now() -> i64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap_or(Duration::ZERO)
        .as_secs() as i64
}
