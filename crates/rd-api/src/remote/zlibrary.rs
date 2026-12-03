use super::{Cloud, activation, catalog, changed, context, insert_source, source_name};
use axum::{
    Extension, Json, Router,
    extract::{Path, State},
    routing::{get, post},
};
use rd_remote::zlibrary::{
    Client, DEFAULT_MIRROR, Reference, Search, SearchPage, Session, mirror_origin,
};
use rd_store::{ApiError, Mode, ScopedUser, Store, User};
use serde::{Deserialize, Serialize};
use sqlx::SqliteConnection;
use uuid::Uuid;

pub(super) const ID: &str = "zlibrary";
const SOURCES: &str = "/remote/zlibrary/sources";
const SOURCE: &str = "/remote/zlibrary/sources/{id}";

pub(super) fn router() -> Router<Store> {
    Router::new()
        .route(SOURCES, post(create))
        .route(SOURCE, get(settings).put(update))
        .route("/remote/zlibrary/sources/{id}/search", post(search))
        .route("/remote/zlibrary/sources/{id}/books", post(remember_book))
}

#[derive(Default, Deserialize, Serialize)]
#[serde(rename_all = "snake_case", tag = "mode", deny_unknown_fields)]
enum Proxy {
    #[default]
    Default,
    Direct,
    Custom {
        url: String,
    },
}

impl Proxy {
    fn mode(&self) -> &'static str {
        match self {
            Self::Default => "default",
            Self::Direct => "direct",
            Self::Custom { .. } => "custom",
        }
    }

    fn route<'a>(
        &'a self,
        cloud: &'a Cloud,
        store: &Store,
        user: &User,
    ) -> Result<Option<&'a str>, ApiError> {
        match self {
            Self::Default => Ok(cloud.zlibrary_proxy.as_deref()),
            _ if !may_set_proxy(store, user) => Err(ApiError::forbidden()),
            Self::Direct => Ok(None),
            Self::Custom { url } => Ok(Some(url)),
        }
    }
}

#[derive(Deserialize, Serialize)]
struct ConnectionSettings {
    mirror: String,
    session: Session,
    proxy: Proxy,
}

#[derive(Deserialize)]
#[serde(rename_all = "snake_case", tag = "method", deny_unknown_fields)]
enum Auth {
    Login { email: String, passphrase: String },
    Session { user_id: String, user_key: String },
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct ConnectionInput {
    name: String,
    mirror: Option<String>,
    auth: Option<Auth>,
    proxy: Option<Proxy>,
}

#[derive(Serialize)]
struct Settings {
    mirror: String,
    proxy_mode: &'static str,
}

pub(super) fn may_set_proxy(store: &Store, user: &User) -> bool {
    store.mode() == Mode::Local || user.role == "admin"
}

fn remote_error(error: rd_remote::Error) -> ApiError {
    match error {
        rd_remote::Error::Missing => ApiError::missing(),
        error => ApiError::bad(&error.to_string()),
    }
}

async fn source_connection(
    store: &Store,
    user: &User,
    id: &str,
) -> Result<catalog::Connection, ApiError> {
    let conn = catalog::connection(store, &user.id, id).await?;
    if conn.provider != ID {
        return Err(ApiError::missing());
    }
    Ok(conn)
}

async fn stored(
    cloud: &Cloud,
    user: &User,
    conn: &catalog::Connection,
) -> Result<ConnectionSettings, ApiError> {
    cloud
        .key()
        .await?
        .unseal(&context(&user.id, &conn.id, ID), &conn.sealed)
}

pub(super) async fn client(
    store: &Store,
    user: &User,
    cloud: &Cloud,
    conn: &catalog::Connection,
) -> Result<Client, ApiError> {
    let config = stored(cloud, user, conn).await?;
    let route = config.proxy.route(cloud, store, user)?;
    Client::new(&config.mirror, route, Some(config.session)).map_err(remote_error)
}

async fn configure(
    store: &Store,
    user: &User,
    cloud: &Cloud,
    req: ConnectionInput,
    prior: Option<ConnectionSettings>,
) -> Result<(String, ConnectionSettings), ApiError> {
    let name = source_name(&req.name)?.to_owned();
    let prior_mirror = prior
        .as_ref()
        .map_or(DEFAULT_MIRROR, |settings| settings.mirror.as_str());
    let mirror = mirror_origin(req.mirror.as_deref().unwrap_or(prior_mirror))
        .map_err(|_| ApiError::bad("choose a supported Z-Library HTTPS mirror"))?
        .origin()
        .ascii_serialization();
    let (old_session, old_proxy) = match prior {
        Some(settings) => (
            (settings.mirror == mirror).then_some(settings.session),
            settings.proxy,
        ),
        None => (None, Proxy::Default),
    };
    let proxy = req.proxy.unwrap_or(old_proxy);
    let route = proxy.route(cloud, store, user)?;
    let session = match req.auth {
        Some(Auth::Login { email, passphrase }) => Client::new(&mirror, route, None)
            .map_err(remote_error)?
            .login(&email, &passphrase)
            .await
            .map_err(remote_error)?,
        Some(Auth::Session { user_id, user_key }) => Session::new(&user_id, &user_key)
            .map_err(|_| ApiError::bad("provide a valid Z-Library user ID and session key"))?,
        None => old_session.ok_or_else(|| {
            ApiError::bad("sign in or import an existing session for this mirror")
        })?,
    };
    Client::new(&mirror, route, Some(session.clone()))
        .map_err(remote_error)?
        .check()
        .await
        .map_err(remote_error)?;
    Ok((
        name,
        ConnectionSettings {
            mirror,
            session,
            proxy,
        },
    ))
}

async fn create(
    ScopedUser(user): ScopedUser,
    State(store): State<Store>,
    Extension(cloud): Extension<Cloud>,
    Json(req): Json<ConnectionInput>,
) -> Result<Json<catalog::Source>, ApiError> {
    let epoch = activation(&store, &user.id, ID).await?;
    let _slot = cloud.slot()?;
    let (name, config) = configure(&store, &user, &cloud, req, None).await?;
    let id = Uuid::new_v4().to_string();
    let sealed = cloud
        .key()
        .await?
        .seal(&context(&user.id, &id, ID), &config)?;
    let mut tx = store.pool().begin_with("BEGIN IMMEDIATE").await?;
    let current = sqlx::query_scalar::<_, i64>(
        "SELECT activation FROM remote_plugins WHERE owner=? AND provider=? AND enabled=1",
    )
    .bind(&user.id)
    .bind(ID)
    .fetch_optional(&mut *tx)
    .await?;
    if current != Some(epoch) {
        return Err(ApiError::conflict("connection changed; refresh the shelf"));
    }
    insert_source(&mut tx, &user.id, &id, ID, &name, &sealed).await?;
    sqlx::query("UPDATE remote_sources SET last_synced_at=unixepoch() WHERE owner=? AND id=?")
        .bind(&user.id)
        .bind(&id)
        .execute(&mut *tx)
        .await?;
    tx.commit().await?;
    changed(&store, &user.id);
    Ok(Json(catalog::source(&store, &user.id, &id).await?))
}

async fn settings(
    ScopedUser(user): ScopedUser,
    State(store): State<Store>,
    Extension(cloud): Extension<Cloud>,
    Path(id): Path<String>,
) -> Result<Json<Settings>, ApiError> {
    let conn = source_connection(&store, &user, &id).await?;
    let config = stored(&cloud, &user, &conn).await?;
    Ok(Json(Settings {
        mirror: config.mirror,
        proxy_mode: config.proxy.mode(),
    }))
}

async fn update(
    ScopedUser(user): ScopedUser,
    State(store): State<Store>,
    Extension(cloud): Extension<Cloud>,
    Path(id): Path<String>,
    Json(req): Json<ConnectionInput>,
) -> Result<Json<catalog::Source>, ApiError> {
    let conn = source_connection(&store, &user, &id).await?;
    let _slot = cloud.slot()?;
    let prior = stored(&cloud, &user, &conn).await?;
    let (name, config) = configure(&store, &user, &cloud, req, Some(prior)).await?;
    let sealed = cloud
        .key()
        .await?
        .seal(&context(&user.id, &id, ID), &config)?;
    let mut tx = store.pool().begin_with("BEGIN IMMEDIATE").await?;
    still_current(&mut tx, &user, &conn).await?;
    sqlx::query("UPDATE remote_sources SET name=?,sealed=?,generation=generation+1,last_synced_at=unixepoch() WHERE owner=? AND id=?")
        .bind(name).bind(sealed).bind(&user.id).bind(&id).execute(&mut *tx).await?;
    // Reject downloads that started with the previous account or route.
    sqlx::query("UPDATE remote_objects SET revision=revision+1 WHERE owner=? AND source_id=?")
        .bind(&user.id)
        .bind(&id)
        .execute(&mut *tx)
        .await?;
    tx.commit().await?;
    changed(&store, &user.id);
    Ok(Json(catalog::source(&store, &user.id, &id).await?))
}

pub(super) async fn check(
    store: &Store,
    user: &User,
    cloud: &Cloud,
    conn: &catalog::Connection,
) -> Result<catalog::Source, ApiError> {
    client(store, user, cloud, conn)
        .await?
        .check()
        .await
        .map_err(remote_error)?;
    let mut tx = store.pool().begin_with("BEGIN IMMEDIATE").await?;
    still_current(&mut tx, user, conn).await?;
    sqlx::query("UPDATE remote_sources SET last_synced_at=unixepoch() WHERE owner=? AND id=?")
        .bind(&user.id)
        .bind(&conn.id)
        .execute(&mut *tx)
        .await?;
    tx.commit().await?;
    changed(store, &user.id);
    catalog::source(store, &user.id, &conn.id).await
}

async fn still_current(
    tx: &mut SqliteConnection,
    user: &User,
    conn: &catalog::Connection,
) -> Result<(), ApiError> {
    let current = sqlx::query_scalar::<_, i64>(
        "SELECT 1 FROM remote_sources s
        JOIN remote_plugins p ON p.owner=s.owner AND p.provider=s.provider
        WHERE s.owner=? AND s.id=? AND s.generation=? AND p.enabled=1 AND p.activation=?",
    )
    .bind(&user.id)
    .bind(&conn.id)
    .bind(conn.generation)
    .bind(conn.activation)
    .fetch_optional(tx)
    .await?;
    if current.is_none() {
        return Err(ApiError::conflict("connection changed; refresh the shelf"));
    }
    Ok(())
}

async fn search(
    ScopedUser(user): ScopedUser,
    State(store): State<Store>,
    Extension(cloud): Extension<Cloud>,
    Path(id): Path<String>,
    Json(query): Json<Search>,
) -> Result<Json<SearchPage>, ApiError> {
    let conn = source_connection(&store, &user, &id).await?;
    let _slot = cloud.slot()?;
    let result = client(&store, &user, &cloud, &conn)
        .await?
        .search(&query)
        .await
        .map_err(remote_error)?;
    let current = source_connection(&store, &user, &id).await?;
    if current.generation != conn.generation || current.activation != conn.activation {
        return Err(ApiError::conflict("connection changed; search again"));
    }
    Ok(Json(result))
}

#[derive(Deserialize)]
struct Selection {
    reference: String,
}

async fn remember_book(
    ScopedUser(user): ScopedUser,
    State(store): State<Store>,
    Extension(cloud): Extension<Cloud>,
    Path(id): Path<String>,
    Json(selection): Json<Selection>,
) -> Result<Json<catalog::Book>, ApiError> {
    let conn = source_connection(&store, &user, &id).await?;
    let reference = Reference::parse(&selection.reference).map_err(remote_error)?;
    let object_id = sqlx::query_scalar::<_, String>(
        "SELECT id FROM remote_objects WHERE owner=? AND source_id=? AND external_ref=?",
    )
    .bind(&user.id)
    .bind(&id)
    .bind(&selection.reference)
    .fetch_optional(store.pool())
    .await?;
    if let Some(object_id) = object_id {
        return Ok(Json(catalog::book(&store, &user.id, &object_id).await?));
    }
    let _slot = cloud.slot()?;
    let book = client(&store, &user, &cloud, &conn)
        .await?
        .book(reference)
        .await
        .map_err(remote_error)?;
    let mut tx = store.pool().begin_with("BEGIN IMMEDIATE").await?;
    still_current(&mut tx, &user, &conn).await?;
    sqlx::query("INSERT INTO remote_objects(id,owner,source_id,path,external_ref,size,seen)
        VALUES(?,?,?,?,?,?,?) ON CONFLICT(source_id,external_ref) WHERE external_ref IS NOT NULL DO NOTHING")
        .bind(Uuid::now_v7().to_string()).bind(&user.id).bind(&id).bind(book.remote_path())
        .bind(&selection.reference).bind(book.size.and_then(|n| i64::try_from(n).ok())).bind(conn.generation)
        .execute(&mut *tx).await?;
    let object_id: String = sqlx::query_scalar(
        "SELECT id FROM remote_objects WHERE owner=? AND source_id=? AND external_ref=?",
    )
    .bind(&user.id)
    .bind(&id)
    .bind(&selection.reference)
    .fetch_one(&mut *tx)
    .await?;
    tx.commit().await?;
    Ok(Json(catalog::book(&store, &user.id, &object_id).await?))
}
