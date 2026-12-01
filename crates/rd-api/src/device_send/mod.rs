//! Owner-scoped delivery of a single owned book. Plugins receive an opened
//! library representation selected by the host, never a path from a request.
mod boox;
mod kindle;

use std::{
    path::{Path as FsPath, PathBuf},
    sync::Arc,
    time::Duration,
};

use async_trait::async_trait;
use axum::{
    Extension, Json, Router,
    extract::{DefaultBodyLimit, Path, State},
    http::{HeaderValue, StatusCode, header},
    routing::{get, post, put},
};
use rd_plugins::{Access, Activation, ActivationError, BuiltIn, Plugin};
use rd_store::{ApiError, Document, Mode, ScopedUser, Store, User};
use serde::{Deserialize, Serialize, de::DeserializeOwned};
use serde_json::{Value, json};
use sqlx::FromRow;
use tokio::sync::{OnceCell, OwnedSemaphorePermit, Semaphore};
use tower_http::set_header::SetResponseHeaderLayer;

use crate::{documents, files, remote::secrets::Key};

#[derive(Clone)]
struct Delivery {
    root: Arc<PathBuf>,
    key: Arc<OnceCell<Key>>,
    http: reqwest::Client,
    sends: Arc<Semaphore>,
    discovery: Arc<Semaphore>,
}

impl Delivery {
    async fn key(&self) -> Result<&Key, ApiError> {
        self.key
            .get_or_try_init(|| async {
                let root = self.root.clone();
                tokio::task::spawn_blocking(move || Key::load(&root))
                    .await
                    .map_err(ApiError::internal)?
                    .map_err(ApiError::internal)
            })
            .await
    }

    fn slot(limit: &Arc<Semaphore>) -> Result<OwnedSemaphorePermit, ApiError> {
        limit
            .clone()
            .try_acquire_owned()
            .map_err(|_| ApiError::conflict("Device delivery is busy. Try again shortly."))
    }
}

#[derive(Clone, Copy, Deserialize)]
#[serde(rename_all = "lowercase")]
enum Target {
    Kindle,
    Boox,
}

impl Target {
    fn plugin(self) -> BuiltIn {
        match self {
            Self::Kindle => BuiltIn::Kindle,
            Self::Boox => BuiltIn::Boox,
        }
    }
}

pub(crate) fn access(store: &Store, user: &User) -> Access {
    Access {
        local: store.mode() == Mode::Local,
        administrator: user.role == "admin",
    }
}

/// Configure and send a library attachment through one device delivery plugin.
/// The host owns authentication, account scope, destination access, and quotas.
#[async_trait]
trait DeviceSender: Send + Sync + 'static {
    const PLUGIN: BuiltIn;
    type Draft: DeserializeOwned + Send;
    type Config: DeserializeOwned + Serialize + Send + Sync;

    fn revision(draft: &Self::Draft) -> i64;
    fn public(config: &Self::Config) -> Value;
    async fn configure(
        draft: Self::Draft,
        previous: Option<Self::Config>,
        access: Access,
    ) -> Result<Self::Config, ApiError>;
    async fn deliver(
        config: &Self::Config,
        book: Attachment,
        access: Access,
        http: &reqwest::Client,
    ) -> Result<(), ApiError>;
}

struct Kindle;
struct Boox;

#[async_trait]
impl DeviceSender for Kindle {
    const PLUGIN: BuiltIn = BuiltIn::Kindle;
    type Draft = kindle::Draft;
    type Config = kindle::Config;

    fn revision(draft: &Self::Draft) -> i64 {
        draft.revision
    }
    fn public(config: &Self::Config) -> Value {
        json!(config.summary())
    }

    async fn configure(
        draft: Self::Draft,
        previous: Option<Self::Config>,
        access: Access,
    ) -> Result<Self::Config, ApiError> {
        let config = draft.validate(previous)?;
        config.test(access.local).await?;
        Ok(config)
    }

    async fn deliver(
        config: &Self::Config,
        book: Attachment,
        access: Access,
        _http: &reqwest::Client,
    ) -> Result<(), ApiError> {
        config
            .send(access.local, book.path, book.name, book.mime)
            .await
    }
}

#[async_trait]
impl DeviceSender for Boox {
    const PLUGIN: BuiltIn = BuiltIn::Boox;
    type Draft = boox::Draft;
    type Config = boox::Config;

    fn revision(draft: &Self::Draft) -> i64 {
        draft.revision
    }
    fn public(config: &Self::Config) -> Value {
        json!(config)
    }

    async fn configure(
        draft: Self::Draft,
        _previous: Option<Self::Config>,
        _access: Access,
    ) -> Result<Self::Config, ApiError> {
        draft.validate()
    }

    async fn deliver(
        config: &Self::Config,
        book: Attachment,
        _access: Access,
        http: &reqwest::Client,
    ) -> Result<(), ApiError> {
        config.send(http, book.path, book.name, book.mime).await
    }
}

pub(super) fn router(root: &FsPath) -> anyhow::Result<Router<Store>> {
    let delivery = Delivery {
        root: Arc::new(root.to_path_buf()),
        key: Arc::default(),
        http: reqwest::Client::builder()
            .no_proxy()
            .redirect(reqwest::redirect::Policy::none())
            .connect_timeout(Duration::from_secs(4))
            .timeout(Duration::from_secs(120))
            .build()?,
        sends: Arc::new(Semaphore::new(2)),
        discovery: Arc::new(Semaphore::new(1)),
    };
    Ok(Router::new()
        .route("/plugins/device-send", get(settings))
        .route("/plugins/device-send/{kind}/enabled", put(toggle))
        .route(
            "/plugins/device-send/kindle/settings",
            put(configure::<Kindle>),
        )
        .route("/plugins/device-send/boox/settings", put(configure::<Boox>))
        .route("/plugins/device-send/boox/discover", post(discover))
        .route("/docs/{id}/send/{kind}", post(send))
        .layer(DefaultBodyLimit::max(8 * 1024))
        .layer(SetResponseHeaderLayer::overriding(
            header::CACHE_CONTROL,
            HeaderValue::from_static("private, no-store"),
        ))
        .layer(Extension(delivery)))
}

#[derive(Default, FromRow)]
struct Row {
    enabled: bool,
    revision: i64,
    config: Option<Vec<u8>>,
}

impl Row {
    async fn load(store: &Store, owner: &str, kind: &str) -> Result<Self, ApiError> {
        Ok(sqlx::query_as(
            "SELECT enabled, revision, config FROM reader_device_send WHERE owner=? AND kind=?",
        )
        .bind(owner)
        .bind(kind)
        .fetch_optional(store.pool())
        .await?
        .unwrap_or_default())
    }

    fn check(&self, revision: i64) -> Result<(), ApiError> {
        Activation {
            enabled: self.enabled,
            revision: self.revision,
        }
        .require(revision)
        .map_err(|error| match error {
            ActivationError::Disabled => ApiError::forbidden(),
            ActivationError::Stale => changed(),
        })
    }

    async fn config<T: DeserializeOwned>(
        &self,
        delivery: &Delivery,
        scope: &[u8],
    ) -> Result<Option<T>, ApiError> {
        let Some(config) = &self.config else {
            return Ok(None);
        };
        delivery.key().await?.unseal(scope, config).map(Some)
    }
}

fn changed() -> ApiError {
    ApiError::conflict("Device send settings changed. Reload and try again.")
}

fn key_context(owner: &str, kind: &str) -> String {
    format!("device-send/{kind}/{owner}")
}

fn check_access(plugin: BuiltIn, access: Access) -> Result<(), ApiError> {
    plugin
        .available(access)
        .then_some(())
        .ok_or_else(ApiError::forbidden)
}

async fn status<P: DeviceSender>(
    store: &Store,
    delivery: &Delivery,
    user: &User,
) -> Result<Value, ApiError> {
    let available = P::PLUGIN.available(access(store, user));
    if !available {
        return Ok(json!({"available":false,"enabled":false,"revision":0,"config":null}));
    }
    let plugin = P::PLUGIN;
    let kind = plugin.descriptor().id;
    let row = Row::load(store, &user.id, kind).await?;
    let scope = key_context(&user.id, kind);
    let config = row.config::<P::Config>(delivery, scope.as_bytes()).await?;
    Ok(
        json!({"available":true, "enabled":row.enabled, "revision":row.revision, "config":config.as_ref().map(P::public)}),
    )
}

async fn settings(
    ScopedUser(user): ScopedUser,
    State(store): State<Store>,
    Extension(delivery): Extension<Delivery>,
) -> Result<Json<Value>, ApiError> {
    let (kindle, boox) = tokio::try_join!(
        status::<Kindle>(&store, &delivery, &user),
        status::<Boox>(&store, &delivery, &user),
    )?;
    Ok(Json(json!({"kindle":kindle,"boox":boox})))
}

#[derive(Deserialize)]
struct Toggle {
    enabled: bool,
    revision: i64,
}

async fn toggle(
    ScopedUser(user): ScopedUser,
    State(store): State<Store>,
    Extension(delivery): Extension<Delivery>,
    Path(target): Path<Target>,
    Json(request): Json<Toggle>,
) -> Result<Json<Value>, ApiError> {
    let plugin = target.plugin();
    check_access(plugin, access(&store, &user))?;
    let kind = plugin.descriptor().id;
    let mut tx = store.pool().begin().await?;
    sqlx::query("INSERT OR IGNORE INTO reader_device_send(owner,kind) VALUES(?,?)")
        .bind(&user.id)
        .bind(kind)
        .execute(&mut *tx)
        .await?;
    let changed_rows = sqlx::query("UPDATE reader_device_send SET enabled=?,revision=revision+1 WHERE owner=? AND kind=? AND revision=?")
        .bind(request.enabled).bind(&user.id).bind(kind).bind(request.revision).execute(&mut *tx).await?.rows_affected();
    if changed_rows != 1 {
        return Err(changed());
    }
    tx.commit().await?;
    settings(ScopedUser(user), State(store), Extension(delivery)).await
}

async fn configure<P: DeviceSender>(
    ScopedUser(user): ScopedUser,
    State(store): State<Store>,
    Extension(delivery): Extension<Delivery>,
    Json(draft): Json<P::Draft>,
) -> Result<Json<Value>, ApiError> {
    let context = access(&store, &user);
    check_access(P::PLUGIN, context)?;
    let plugin = P::PLUGIN;
    let kind = plugin.descriptor().id;
    let revision = P::revision(&draft);
    let row = Row::load(&store, &user.id, kind).await?;
    row.check(revision)?;
    let scope = key_context(&user.id, kind);
    let previous = row.config::<P::Config>(&delivery, scope.as_bytes()).await?;
    let _permit = Delivery::slot(&delivery.sends)?;
    let config = P::configure(draft, previous, context).await?;
    let sealed = delivery.key().await?.seal(scope.as_bytes(), &config)?;
    let updated = sqlx::query("UPDATE reader_device_send SET config=?,revision=revision+1 WHERE owner=? AND kind=? AND revision=? AND enabled")
        .bind(sealed).bind(&user.id).bind(kind).bind(revision).execute(store.pool()).await?.rows_affected();
    if updated != 1 {
        return Err(changed());
    }
    settings(ScopedUser(user), State(store), Extension(delivery)).await
}

#[derive(Deserialize)]
struct Revision {
    revision: i64,
}

async fn configured<P: DeviceSender>(
    store: &Store,
    delivery: &Delivery,
    user: &User,
    revision: i64,
) -> Result<P::Config, ApiError> {
    check_access(P::PLUGIN, access(store, user))?;
    let plugin = P::PLUGIN;
    let kind = plugin.descriptor().id;
    let row = Row::load(store, &user.id, kind).await?;
    row.check(revision)?;
    row.config(delivery, key_context(&user.id, kind).as_bytes())
        .await?
        .ok_or_else(|| ApiError::bad("Configure this device before sending to it."))
}

async fn discover(
    ScopedUser(user): ScopedUser,
    State(store): State<Store>,
    Extension(delivery): Extension<Delivery>,
    Json(request): Json<Revision>,
) -> Result<Json<Vec<boox::Device>>, ApiError> {
    let config = configured::<Boox>(&store, &delivery, &user, request.revision).await?;
    let _permit = Delivery::slot(&delivery.discovery)?;
    config.discover(&delivery.http).await.map(Json)
}

struct Attachment {
    path: PathBuf,
    name: String,
    mime: &'static str,
}

async fn attachment(
    store: &Store,
    book: &Document,
    target: Target,
) -> Result<Attachment, ApiError> {
    let (original, parsed) = documents::paths(store, book);
    let format = book.format.as_str();
    let (path, extension) = match (target, format) {
        (Target::Boox, _) => {
            let extension = boox::attachment_extension(&original, format).await?;
            (original, extension)
        }
        (
            Target::Kindle,
            "epub" | "pdf" | "txt" | "html" | "jpg" | "jpeg" | "png" | "gif" | "bmp",
        ) => (original, format),
        (Target::Kindle, "md" | "markdown") => (original, "txt"),
        (Target::Kindle, "mobi" | "azw" | "azw3" | "prc") => {
            (parsed.join("converted.epub"), "epub")
        }
        (Target::Kindle, "djvu") => (parsed.join("converted.pdf"), "pdf"),
        (Target::Kindle, _) => {
            return Err(ApiError::bad(
                "This format cannot be sent to Kindle. Use an EPUB, PDF or another supported document.",
            ));
        }
    };
    if tokio::fs::metadata(&path).await.is_err() {
        return Err(ApiError::bad(
            "A sendable copy of this book is not available.",
        ));
    }
    let title: String = book
        .title
        .chars()
        .take(56)
        .map(|ch| {
            if ch.is_control() || matches!(ch, '/' | '\\' | ':' | '*' | '?' | '"' | '<' | '>' | '|')
            {
                '_'
            } else {
                ch
            }
        })
        .collect();
    let title = title.trim_matches(|ch: char| ch.is_whitespace() || ch == '.');
    let name = format!(
        "{}.{}",
        if title.is_empty() { "Book" } else { title },
        extension
    );
    Ok(Attachment {
        path,
        name,
        mime: match extension {
            "fbz" => "application/zip",
            "html" => "text/html",
            "gif" => "image/gif",
            "bmp" => "image/bmp",
            _ => files::mime(extension),
        },
    })
}

async fn send(
    ScopedUser(user): ScopedUser,
    State(store): State<Store>,
    Extension(delivery): Extension<Delivery>,
    Path((id, target)): Path<(String, Target)>,
    Json(request): Json<Revision>,
) -> Result<StatusCode, ApiError> {
    check_access(target.plugin(), access(&store, &user))?;
    let book = store.document(&user.id, &id).await?;
    let _permit = Delivery::slot(&delivery.sends)?;
    let context = access(&store, &user);
    match target {
        Target::Kindle => {
            let config = configured::<Kindle>(&store, &delivery, &user, request.revision).await?;
            Kindle::deliver(
                &config,
                attachment(&store, &book, target).await?,
                context,
                &delivery.http,
            )
            .await?;
        }
        Target::Boox => {
            let config = configured::<Boox>(&store, &delivery, &user, request.revision).await?;
            Boox::deliver(
                &config,
                attachment(&store, &book, target).await?,
                context,
                &delivery.http,
            )
            .await?;
        }
    }
    Ok(StatusCode::NO_CONTENT)
}
