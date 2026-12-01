use argon2::{Argon2, PasswordHash, PasswordHasher, PasswordVerifier, password_hash::SaltString};
use axum::{
    Json,
    extract::{FromRequestParts, OriginalUri, State},
    http::{HeaderMap, Method, StatusCode, header, request::Parts},
    response::{IntoResponse, Response},
};
use sea_orm::{
    ActiveModelTrait, ColumnTrait, ConnectionTrait, EntityTrait, PaginatorTrait, QueryFilter,
    QueryOrder, Set,
};
use serde::Deserialize;
use serde_json::json;
use tokio::sync::Semaphore;

use crate::{
    ApiError, Mode, Result, Store, Tx, User, client_sessions,
    entities::{api_keys, auth_sessions, invites, local_bootstraps, store_live_credentials, users},
    new_id, now,
    routes::Body,
};

pub const SESSION_COOKIE: &str = "lampbean_session";
const SESSION_SECONDS: i64 = 30 * 24 * 60 * 60;
static PASSWORD_WORKERS: Semaphore = Semaphore::const_new(4);

pub fn session_cookie(token: &str) -> String {
    format!(
        "{SESSION_COOKIE}={token}; Path=/; HttpOnly; SameSite=Strict; Max-Age={SESSION_SECONDS}"
    )
}

pub(super) fn secret() -> Result<String> {
    let mut bytes = [0; 32];
    getrandom::fill(&mut bytes).map_err(ApiError::internal)?;
    Ok(hex::encode(bytes))
}

pub(super) fn digest(token: &str) -> Vec<u8> {
    blake3::hash(token.as_bytes()).as_bytes().to_vec()
}

pub(super) async fn hash_password(password: String) -> Result<String> {
    if !(8..=1024).contains(&password.len()) {
        return Err(ApiError::bad("password must contain 8 to 1024 bytes"));
    }
    let permit = PASSWORD_WORKERS
        .acquire()
        .await
        .map_err(ApiError::internal)?;
    tokio::task::spawn_blocking(move || {
        let _permit = permit;
        let mut salt = [0u8; 16];
        getrandom::fill(&mut salt).map_err(ApiError::internal)?;
        let salt = SaltString::encode_b64(&salt).map_err(ApiError::internal)?;
        Ok(Argon2::default()
            .hash_password(password.as_bytes(), &salt)
            .map_err(ApiError::internal)?
            .to_string())
    })
    .await
    .map_err(ApiError::internal)?
}

fn bearer(headers: &HeaderMap) -> Option<&str> {
    let (scheme, token) = headers
        .get(header::AUTHORIZATION)?
        .to_str()
        .ok()?
        .split_once(' ')?;
    (scheme.eq_ignore_ascii_case("bearer") && !token.is_empty()).then_some(token)
}

pub(super) fn credential(headers: &HeaderMap) -> Result<(&str, bool)> {
    if headers.contains_key(header::AUTHORIZATION) {
        return bearer(headers)
            .map(|t| (t, true))
            .ok_or_else(ApiError::unauthorized);
    }
    headers
        .get_all(header::COOKIE)
        .iter()
        .filter_map(|h| h.to_str().ok())
        .flat_map(|s| s.split(';'))
        .filter_map(|s| s.trim().split_once('='))
        .find(|(key, _)| *key == SESSION_COOKIE)
        .map(|(_, t)| (t, false))
        .ok_or_else(ApiError::unauthorized)
}

// Deny new routes until their use with a constrained credential is explicitly defined.
// In particular a read key must never mint an unrestricted browser session.
fn permits(scope: &str, method: &Method, path: &str) -> bool {
    if !matches!(*method, Method::GET | Method::HEAD) {
        return false;
    }
    let path = path
        .strip_prefix("/api/v1/")
        .unwrap_or_else(|| path.trim_start_matches('/'));
    let segments: Vec<_> = path.trim_end_matches('/').split('/').collect();
    match segments.as_slice() {
        ["opds"] | ["docs", _, "file" | "cover"] => matches!(scope, "read" | "opds"),
        [
            "me" | "docs" | "annotations" | "search" | "fonts" | "trash" | "collections"
            | "folders" | "jobs",
        ]
        | ["collections", _]
        | ["folders", _]
        | ["collections", _, "docs"]
        | ["ocr", "languages"]
        | ["docs", _]
        | [
            "docs",
            _,
            "toc" | "annotations" | "progress" | "notes.md" | "searchable.pdf" | "annotated.pdf",
        ]
        | ["docs", _, "annotations", _]
        | ["docs", _, "sections", _]
        | ["docs", _, "pages", _, "img" | "text" | "layout"]
        | ["docs", _, "resources", _, ..]
        | ["fonts", _, "file"]
        | ["export", "notes"]
        | ["stats", "books" | "daily" | "goal"] => scope == "read",
        _ => false,
    }
}

/// A long-lived browser form may outlive its account cookie in another tab.
pub struct ScopedUser(pub User);
impl FromRequestParts<Store> for ScopedUser {
    type Rejection = ApiError;

    async fn from_request_parts(parts: &mut Parts, store: &Store) -> Result<Self> {
        let user = User::from_request_parts(parts, store).await?;
        if let Some(expected) = parts.headers.get("x-lampbean-owner")
            && expected.as_bytes() != user.id.as_bytes()
        {
            return Err(ApiError::forbidden());
        }
        Ok(Self(user))
    }
}

impl FromRequestParts<Store> for User {
    type Rejection = ApiError;
    async fn from_request_parts(parts: &mut Parts, store: &Store) -> Result<Self> {
        let (token, is_bearer) = credential(&parts.headers)?;
        let path = parts
            .extensions
            .get::<OriginalUri>()
            .map_or(parts.uri.path(), |u| u.path());
        store
            .authenticated_user(token, is_bearer.then_some((&parts.method, path)))
            .await
    }
}

impl Store {
    /// Resolve a personal MCP key against its current owner on every request.
    pub async fn mcp_user(&self, token: &str) -> Result<User> {
        let key = store_live_credentials::Entity::find_by_id(digest(token))
            .filter(store_live_credentials::Column::Scope.eq("mcp"))
            .find_also_related(users::Entity)
            .one(self.db())
            .await?
            .and_then(|(_, owner)| owner)
            .ok_or_else(ApiError::unauthorized)?;
        self.check_user(key).map(Into::into)
    }

    /// Authenticates a browser session, including its expiry, owner and mode.
    /// Returns 401 for API keys, revoked sessions and disabled users.
    pub async fn session_user(&self, token: &str) -> Result<User> {
        self.authenticated_user(token, None).await
    }

    async fn authenticated_user(
        &self,
        token: &str,
        key_request: Option<(&Method, &str)>,
    ) -> Result<User> {
        let (credential, owner) = store_live_credentials::Entity::find_by_id(digest(token))
            // NULL sorts first, preserving precedence for a full session.
            .order_by_asc(store_live_credentials::Column::Scope)
            .find_also_related(users::Entity)
            .one(self.db())
            .await?
            .ok_or_else(ApiError::unauthorized)?;
        if let Some(scope) = credential.scope {
            let (method, path) = key_request.ok_or_else(ApiError::unauthorized)?;
            if !permits(&scope, method, path) {
                return Err(ApiError::forbidden());
            }
        }
        self.check_user(owner.ok_or_else(ApiError::unauthorized)?)
            .map(Into::into)
    }
}

impl From<users::Model> for User {
    fn from(row: users::Model) -> Self {
        Self {
            id: row.id,
            nickname: row.nickname.unwrap_or_else(|| row.name.clone()),
            avatar_url: row
                .avatar_hash
                .map(|hash| format!("/api/v1/me/avatar?v={hash}")),
            name: row.name,
            role: row.role,
            quota_bytes: row.quota_bytes,
            tz: row.tz,
            locale: row.locale,
            disabled: row.disabled,
        }
    }
}

impl Store {
    pub(super) async fn eligible_user(
        &self,
        db: &impl ConnectionTrait,
        id: &str,
    ) -> Result<users::Model> {
        let row = users::Entity::find_by_id(id)
            .one(db)
            .await?
            .ok_or_else(ApiError::unauthorized)?;
        self.check_user(row)
    }

    fn check_user(&self, row: users::Model) -> Result<users::Model> {
        if row.disabled || (self.mode() == Mode::Local) != row.password_hash.is_none() {
            return Err(ApiError::unauthorized());
        }
        Ok(row)
    }

    pub(super) async fn prepare_local(&self) -> Result<String> {
        let tx = self.write().await?;
        if users::Entity::find()
            .filter(users::Column::PasswordHash.is_not_null())
            .count(&tx)
            .await?
            > 0
        {
            return Err(ApiError::conflict("this library has server accounts"));
        }
        let row = match users::Entity::find()
            .filter(users::Column::PasswordHash.is_null())
            .one(&tx)
            .await?
        {
            Some(row) => row,
            None => {
                users::ActiveModel {
                    id: Set(new_id()),
                    name: Set("local".into()),
                    role: Set("admin".into()),
                    ..Default::default()
                }
                .insert(&tx)
                .await?
            }
        };
        let token = secret()?;
        local_bootstraps::Entity::delete_many()
            .filter(local_bootstraps::Column::ExpiresAt.lte(now()))
            .exec(&tx)
            .await?;
        local_bootstraps::ActiveModel {
            secret_hash: Set(digest(&token)),
            user_id: Set(row.id),
            expires_at: Set(now() + 600),
        }
        .insert(&tx)
        .await?;
        tx.commit().await?;
        Ok(token)
    }

    /// Issue a full session for an owner authenticated by a trusted caller.
    pub async fn issue_session(&self, user_id: &str) -> Result<String> {
        let tx = self.write().await?;
        self.eligible_user(&tx, user_id).await?;
        let token = mint(&tx, user_id, String::new()).await?;
        tx.commit().await?;
        Ok(token)
    }

    /// Redeem one launcher token. Consumption and session issuance commit together.
    pub async fn exchange_local(&self, token: &str) -> Result<(String, User)> {
        if self.mode() != Mode::Local {
            return Err(ApiError::unauthorized());
        }
        let tx = self.write().await?;
        let row = local_bootstraps::Entity::find_by_id(digest(token))
            .filter(local_bootstraps::Column::ExpiresAt.gt(now()))
            .one(&tx)
            .await?
            .ok_or_else(ApiError::unauthorized)?;
        let user = self.eligible_user(&tx, &row.user_id).await?;
        local_bootstraps::Entity::delete_by_id(row.secret_hash)
            .exec(&tx)
            .await?;
        let token = mint(&tx, &user.id, String::new()).await?;
        tx.commit().await?;
        Ok((token, user.into()))
    }
}

pub(super) async fn mint(tx: &Tx, user_id: &str, name: String) -> Result<String> {
    mint_session(tx, user_id, now() + SESSION_SECONDS, None, name).await
}

pub(super) async fn mint_session(
    tx: &Tx,
    user_id: &str,
    expires_at: i64,
    parent_id: Option<String>,
    client_name: String,
) -> Result<String> {
    let token = secret()?;
    auth_sessions::Entity::delete_many()
        .filter(auth_sessions::Column::ExpiresAt.lte(now()))
        .exec(tx)
        .await?;
    auth_sessions::ActiveModel {
        secret_hash: Set(digest(&token)),
        user_id: Set(user_id.into()),
        expires_at: Set(expires_at),
        parent_id: Set(parent_id),
        client_name: Set(client_name),
        session_id: Set(Some(new_id())),
    }
    .insert(tx)
    .await?;
    Ok(token)
}

pub(super) async fn revoke_credentials(tx: &Tx, id: &str) -> Result<()> {
    auth_sessions::Entity::delete_many()
        .filter(auth_sessions::Column::UserId.eq(id))
        .exec(tx)
        .await?;
    api_keys::Entity::delete_many()
        .filter(api_keys::Column::UserId.eq(id))
        .exec(tx)
        .await?;
    local_bootstraps::Entity::delete_many()
        .filter(local_bootstraps::Column::UserId.eq(id))
        .exec(tx)
        .await?;
    invites::Entity::delete_many()
        .filter(invites::Column::UserId.eq(id))
        .exec(tx)
        .await?;
    Ok(())
}

pub(super) fn signed_in(token: String, user: User) -> Response {
    (
        [
            (header::SET_COOKIE, session_cookie(&token)),
            (header::CACHE_CONTROL, "no-store".into()),
        ],
        Json(json!({"token":token,"user":user})),
    )
        .into_response()
}

#[derive(Deserialize)]
pub(super) struct Credentials {
    pub name: String,
    pub password: String,
    #[serde(default)]
    pub invite: Option<String>,
    pub client_name: Option<String>,
}

pub(super) async fn login(
    State(store): State<Store>,
    headers: HeaderMap,
    Body(credentials): Body<Credentials>,
) -> Result<Response> {
    if store.mode() != Mode::Server || credentials.password.len() > 1024 {
        return Err(ApiError::unauthorized());
    }
    let row = users::Entity::find()
        .filter(users::Column::Name.eq(credentials.name.trim()))
        .filter(users::Column::Disabled.eq(false))
        .one(store.db())
        .await?
        .ok_or_else(ApiError::unauthorized)?;
    let hash = row
        .password_hash
        .clone()
        .ok_or_else(ApiError::unauthorized)?;
    if !verify_password(hash, credentials.password).await? {
        return Err(ApiError::unauthorized());
    }
    let name = client_sessions::label(credentials.client_name.as_deref(), &headers)?;
    let tx = store.write().await?;
    let current = store.eligible_user(&tx, &row.id).await?;
    if current.password_hash != row.password_hash {
        return Err(ApiError::unauthorized());
    }
    let token = mint(&tx, &row.id, name).await?;
    tx.commit().await?;
    Ok(signed_in(token, current.into()))
}

async fn verify_password(hash: String, password: String) -> Result<bool> {
    let permit = PASSWORD_WORKERS
        .acquire()
        .await
        .map_err(ApiError::internal)?;
    tokio::task::spawn_blocking(move || {
        let _permit = permit;
        let parsed = PasswordHash::new(&hash).map_err(ApiError::internal)?;
        Ok(Argon2::default()
            .verify_password(password.as_bytes(), &parsed)
            .is_ok())
    })
    .await
    .map_err(ApiError::internal)?
}

#[derive(Deserialize)]
pub(super) struct Bootstrap {
    token: String,
}

pub(super) async fn local(
    State(store): State<Store>,
    headers: HeaderMap,
    body: axum::body::Bytes,
) -> Result<Response> {
    let input: Bootstrap;
    let secret = if body.is_empty() {
        bearer(&headers).ok_or_else(ApiError::unauthorized)?
    } else {
        input = serde_json::from_slice(&body)
            .map_err(|_| ApiError::bad("expected a bootstrap token"))?;
        &input.token
    };
    let (token, user) = store.exchange_local(secret).await?;
    Ok(signed_in(token, user))
}

pub(super) async fn logout(
    user: User,
    State(store): State<Store>,
    headers: HeaderMap,
) -> Result<Response> {
    let tx = store.write().await?;
    let session = client_sessions::current(&tx, &headers, &user.id).await?;
    auth_sessions::Entity::delete_many()
        .filter(auth_sessions::Column::SessionId.eq(client_sessions::root_id(&session)?))
        .filter(auth_sessions::Column::UserId.eq(user.id))
        .exec(&tx)
        .await?;
    tx.commit().await?;
    Ok((
        StatusCode::NO_CONTENT,
        [(
            header::SET_COOKIE,
            format!("{SESSION_COOKIE}=; Path=/; HttpOnly; SameSite=Strict; Max-Age=0"),
        )],
    )
        .into_response())
}

pub(super) async fn sessions(
    user: User,
    State(store): State<Store>,
    headers: HeaderMap,
) -> Result<Json<serde_json::Value>> {
    let current = client_sessions::current(store.db(), &headers, &user.id).await?;
    let current_id = client_sessions::root_id(&current)?;
    let rows = auth_sessions::Entity::find()
        .filter(auth_sessions::Column::UserId.eq(user.id))
        .filter(auth_sessions::Column::ParentId.is_null())
        .filter(auth_sessions::Column::ExpiresAt.gt(now()))
        .order_by_desc(auth_sessions::Column::ExpiresAt)
        .all(store.db())
        .await?;
    Ok(Json(serde_json::Value::Array(
        rows.into_iter()
            .map(|r| json!({"id":r.session_id,"expires_at":r.expires_at,"name":r.client_name,"current":r.session_id.as_deref()==Some(current_id)}))
            .collect(),
    )))
}

pub(super) async fn revoke_session(
    user: User,
    State(store): State<Store>,
    axum::extract::Path(id): axum::extract::Path<String>,
) -> Result<StatusCode> {
    let deleted = auth_sessions::Entity::delete_many()
        .filter(auth_sessions::Column::UserId.eq(user.id))
        .filter(auth_sessions::Column::SessionId.eq(id))
        .exec(store.db())
        .await?;
    if deleted.rows_affected == 0 {
        return Err(ApiError::missing());
    }
    Ok(StatusCode::NO_CONTENT)
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub(super) struct PasswordChange {
    current_password: String,
    new_password: String,
}

pub(super) async fn change_password(
    user: User,
    State(store): State<Store>,
    headers: HeaderMap,
    Body(input): Body<PasswordChange>,
) -> Result<StatusCode> {
    if store.mode() != Mode::Server {
        return Err(ApiError::forbidden());
    }
    let wrong = || ApiError::bad("current password is incorrect");
    let row = store.eligible_user(store.db(), &user.id).await?;
    let old = row.password_hash.ok_or_else(ApiError::forbidden)?;
    if input.current_password.len() > 1024
        || !verify_password(old.clone(), input.current_password).await?
    {
        return Err(wrong());
    }
    let new = hash_password(input.new_password).await?;
    let tx = store.write().await?;
    let current = client_sessions::current(&tx, &headers, &user.id).await?;
    let keep = client_sessions::root_id(&current)?;
    let row = store.eligible_user(&tx, &user.id).await?;
    if row.password_hash.as_deref() != Some(&old) {
        return Err(wrong());
    }
    let mut account: users::ActiveModel = row.into();
    account.password_hash = Set(Some(new));
    account.update(&tx).await?;
    // Removing each other login cascades to every child window and outstanding ticket.
    auth_sessions::Entity::delete_many()
        .filter(auth_sessions::Column::UserId.eq(user.id))
        .filter(auth_sessions::Column::ParentId.is_null())
        .filter(auth_sessions::Column::SessionId.ne(keep))
        .exec(&tx)
        .await?;
    tx.commit().await?;
    Ok(StatusCode::NO_CONTENT)
}
