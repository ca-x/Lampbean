//! Shared HTTP service for the standalone clients and multi-user server.
mod catalog;
mod documents;
mod entity;
mod files;
mod fonts;
mod jobs;
mod lan;
mod metrics;
mod pages;
mod transfer;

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
use serde_json::{Value, json};
use tokio::{
    net::TcpListener,
    sync::{Semaphore, broadcast},
};
use tower_http::{limit::RequestBodyLimitLayer, set_header::SetResponseHeaderLayer};

/// Maximum size of one uploaded book, including transfer imports.
pub const MAX_BOOK_BYTES: usize = 256 * 1024 * 1024;
const DEFAULT_CACHE_BYTES: u64 = 256 * 1024 * 1024;

#[derive(Clone)]
struct Services {
    workers: Arc<Semaphore>,
    events: broadcast::Sender<(String, Value)>,
    cache_bytes: u64,
    counters: Arc<metrics::Counters>,
}

impl Services {
    fn notify(&self, user: &str, kind: &str, data: Value) {
        let _ = self
            .events
            .send((user.to_owned(), json!({"event":kind,"data":data})));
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
    ] {
        tokio::fs::create_dir_all(store.root().join(dir)).await?;
    }
    sqlx::raw_sql(include_str!("schema.sql"))
        .execute(store.pool())
        .await?;
    let services = Services {
        workers: Arc::new(Semaphore::new(3)),
        events: broadcast::channel(128).0,
        cache_bytes,
        counters: Arc::default(),
    };
    jobs::start(&store, &services).await?;
    let api = rd_store::router()
        .merge(documents::router())
        .merge(fonts::router())
        .merge(transfer::router())
        .merge(lan::router())
        .merge(jobs::router())
        .route("/events", get(events))
        .route("/bridge", post(pages::new_bridge));
    Ok(Router::new()
        .nest("/api/v1", api)
        .merge(pages::router())
        .merge(catalog::router())
        .route("/metrics", get(metrics::report))
        .route("/health", get(|| async { Json(json!({"status":"ok"})) }))
        .layer(Extension(services))
        .layer(RequestBodyLimitLayer::new(MAX_BOOK_BYTES + 128 * 1024))
        .layer(DefaultBodyLimit::max(MAX_BOOK_BYTES + 128 * 1024))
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
    Extension(svc): Extension<Services>,
    State(store): State<Store>,
    headers: HeaderMap,
    ws: WebSocketUpgrade,
) -> Result<impl IntoResponse, rd_store::ApiError> {
    use axum::extract::ws::Message;
    let mut updates = svc.events.subscribe();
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
                        Ok((owner, value)) if owner==user.id=>value,
                        Ok(_)=>continue,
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
