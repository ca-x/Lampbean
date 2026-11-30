use axum::{
    Json,
    extract::{Path, State},
    http::{StatusCode, header},
    response::{IntoResponse, Response},
};
use sea_orm::{
    ActiveModelTrait, ColumnTrait, ConnectionTrait, EntityTrait, IntoActiveModel, PaginatorTrait,
    QueryFilter, QueryOrder, Set,
};
use serde::Deserialize;
use serde_json::{Value, json};

use crate::{
    ApiError, Mode, Result, Store, StoreStatus, Tx, User,
    auth::{self, Credentials},
    entities::{api_keys, invites, registration_settings, users},
    new_id, now,
    routes::Body,
};

fn role(value: &str) -> Result<&str> {
    if matches!(value, "admin" | "member") {
        Ok(value)
    } else {
        Err(ApiError::bad("unknown role"))
    }
}
fn name(value: &str) -> Result<&str> {
    let value = value.trim();
    if value.is_empty() || value.len() > 128 || value.chars().any(char::is_control) {
        return Err(ApiError::bad("invalid name"));
    }
    Ok(value)
}
impl Store {
    async fn admin(&self, tx: &Tx, id: &str) -> Result<()> {
        if self.mode() != Mode::Server || self.eligible_user(tx, id).await?.role != "admin" {
            return Err(ApiError::forbidden());
        }
        Ok(())
    }

    /// Reads the instance's setup state from SQLite. Local mode is ready on open.
    pub async fn status(&self) -> Result<StoreStatus> {
        Ok(StoreStatus {
            mode: self.mode(),
            registered: self.mode() == Mode::Local || registered(self.db()).await?,
        })
    }

    /// Provisions a first server administrator without issuing a session.
    /// Returns false when this or another process has already initialized the library.
    pub async fn bootstrap_admin(&self, username: &str, password: String) -> Result<bool> {
        if self.mode() != Mode::Server {
            return Err(ApiError::forbidden());
        }
        if registered(self.db()).await? {
            return Ok(false);
        }
        let username = name(username)?.to_owned();
        let hash = auth::hash_password(password).await?;
        let tx = self.write().await?;
        let first = !registered(&tx).await?;
        if first {
            create_first_admin(&tx, username, hash).await?;
        }
        tx.commit().await?;
        Ok(first)
    }
}

async fn registered(db: &impl ConnectionTrait) -> Result<bool> {
    Ok(users::Entity::find()
        .filter(users::Column::PasswordHash.is_not_null())
        .exists(db)
        .await?)
}

pub(super) async fn status(State(store): State<Store>) -> Result<impl IntoResponse> {
    Ok((
        [(header::CACHE_CONTROL, "no-store")],
        Json(store.status().await?),
    ))
}

fn password_account(username: String, hash: String, role: String) -> users::ActiveModel {
    users::ActiveModel {
        id: Set(new_id()),
        name: Set(username),
        password_hash: Set(Some(hash)),
        role: Set(role),
        ..Default::default()
    }
}

async fn create_first_admin(tx: &Tx, username: String, hash: String) -> Result<users::Model> {
    let implicit = users::Entity::find()
        .filter(users::Column::PasswordHash.is_null())
        .one(tx)
        .await?;
    if let Some(row) = implicit {
        auth::revoke_credentials(tx, &row.id).await?;
        let mut row = row.into_active_model();
        row.name = Set(username);
        row.password_hash = Set(Some(hash));
        row.role = Set("admin".to_owned());
        Ok(row.update(tx).await?)
    } else {
        Ok(password_account(username, hash, "admin".to_owned())
            .insert(tx)
            .await?)
    }
}

pub(super) async fn register(
    State(store): State<Store>,
    headers: axum::http::HeaderMap,
    Body(input): Body<Credentials>,
) -> Result<Response> {
    if store.mode() != Mode::Server {
        return Err(ApiError::forbidden());
    }
    let username = name(&input.name)?.to_owned();
    if input.invite.is_none()
        && registered(store.db()).await?
        && !registration_open(store.db()).await?
    {
        return Err(ApiError::forbidden());
    }
    let hash = auth::hash_password(input.password).await?;
    let tx = store.write().await?;
    let account = if !registered(&tx).await? {
        create_first_admin(&tx, username, hash).await?
    } else {
        let role = if let Some(invite) = input.invite {
            let row = invites::Entity::find()
                .filter(invites::Column::SecretHash.eq(auth::digest(&invite)))
                .filter(invites::Column::ExpiresAt.gt(now()))
                .one(&tx)
                .await?
                .ok_or_else(ApiError::forbidden)?;
            store.admin(&tx, &row.user_id).await?;
            invites::Entity::delete_by_id(row.id).exec(&tx).await?;
            row.role
        } else if registration_open(&tx).await? {
            "member".into()
        } else {
            return Err(ApiError::forbidden());
        };
        password_account(username, hash, role).insert(&tx).await?
    };
    let label = crate::client_sessions::label(input.client_name.as_deref(), &headers)?;
    let token = auth::mint(&tx, &account.id, label).await?;
    tx.commit().await?;
    Ok(auth::signed_in(token, account.into()))
}

pub(super) async fn me(user: User) -> Json<User> {
    Json(user)
}

#[derive(serde::Serialize, Deserialize)]
pub(super) struct Registration {
    open: bool,
}
async fn registration_open(db: &impl sea_orm::ConnectionTrait) -> Result<bool> {
    Ok(registration_settings::Entity::find_by_id(1)
        .one(db)
        .await?
        .ok_or_else(|| ApiError::internal("missing registration settings"))?
        .open)
}
pub(super) async fn registration(
    user: User,
    State(store): State<Store>,
) -> Result<Json<Registration>> {
    if user.role != "admin" || store.mode() != Mode::Server {
        return Err(ApiError::forbidden());
    }
    Ok(Json(Registration {
        open: registration_open(store.db()).await?,
    }))
}
pub(super) async fn set_registration(
    user: User,
    State(store): State<Store>,
    Body(input): Body<Registration>,
) -> Result<Json<Registration>> {
    let tx = store.write().await?;
    store.admin(&tx, &user.id).await?;
    registration_settings::Entity::update_many()
        .col_expr(
            registration_settings::Column::Open,
            sea_orm::sea_query::Expr::value(input.open),
        )
        .filter(registration_settings::Column::Id.eq(1))
        .exec(&tx)
        .await?;
    tx.commit().await?;
    Ok(Json(input))
}

#[derive(Deserialize, Default)]
#[serde(deny_unknown_fields)]
pub(super) struct AccountInput {
    name: Option<String>,
    nickname: Option<String>,
    password: Option<String>,
    role: Option<String>,
    quota_bytes: Option<i64>,
    tz: Option<String>,
    locale: Option<String>,
    disabled: Option<bool>,
}

impl AccountInput {
    fn apply(self, row: &mut users::ActiveModel) -> Result<()> {
        if let Some(value) = self.nickname {
            row.nickname = Set(Some(name(&value)?.to_owned()));
        }
        if let Some(value) = self.name {
            row.name = Set(name(&value)?.to_owned());
        }
        if let Some(value) = self.role {
            row.role = Set(role(&value)?.to_owned());
        }
        if let Some(value) = self.quota_bytes {
            if value < 0 {
                return Err(ApiError::bad("quota_bytes must be nonnegative"));
            }
            row.quota_bytes = Set(value);
        }
        if let Some(value) = self.tz {
            value
                .parse::<chrono_tz::Tz>()
                .map_err(|_| ApiError::bad("unknown IANA time zone"))?;
            row.tz = Set(value);
        }
        if let Some(value) = self.locale {
            if value.is_empty()
                || value.len() > 64
                || !value
                    .bytes()
                    .all(|c| c.is_ascii_alphanumeric() || c == b'-')
            {
                return Err(ApiError::bad("invalid locale"));
            }
            row.locale = Set(value);
        }
        if let Some(value) = self.disabled {
            row.disabled = Set(value);
        }
        Ok(())
    }
}

pub(super) async fn profile(
    user: User,
    State(store): State<Store>,
    Body(input): Body<AccountInput>,
) -> Result<Json<User>> {
    if input.name.is_some()
        || input.password.is_some()
        || input.role.is_some()
        || input.disabled.is_some()
        || input.quota_bytes.is_some()
    {
        return Err(ApiError::forbidden());
    }
    let tx = store.write().await?;
    let mut account = store
        .eligible_user(&tx, &user.id)
        .await?
        .into_active_model();
    input.apply(&mut account)?;
    let result = account.update(&tx).await?;
    tx.commit().await?;
    Ok(Json(result.into()))
}

pub(super) async fn users_list(user: User, State(store): State<Store>) -> Result<Json<Vec<User>>> {
    if user.role != "admin" || store.mode() != Mode::Server {
        return Err(ApiError::forbidden());
    }
    let rows = users::Entity::find()
        .order_by_asc(users::Column::Name)
        .all(store.db())
        .await?;
    Ok(Json(rows.into_iter().map(Into::into).collect()))
}

pub(super) async fn user_detail(
    user: User,
    State(store): State<Store>,
    Path(id): Path<String>,
) -> Result<Json<User>> {
    if user.role != "admin" || store.mode() != Mode::Server {
        return Err(ApiError::forbidden());
    }
    let account = users::Entity::find_by_id(id)
        .one(store.db())
        .await?
        .ok_or_else(ApiError::missing)?;
    Ok(Json(account.into()))
}

pub(super) async fn add_user(
    user: User,
    State(store): State<Store>,
    Body(mut input): Body<AccountInput>,
) -> Result<Json<User>> {
    if user.role != "admin" || store.mode() != Mode::Server {
        return Err(ApiError::forbidden());
    }
    name(input.name.as_deref().unwrap_or_default())?;
    let hash = auth::hash_password(input.password.take().unwrap_or_default()).await?;
    let tx = store.write().await?;
    store.admin(&tx, &user.id).await?;
    let mut account = users::ActiveModel {
        id: Set(new_id()),
        role: Set("member".into()),
        password_hash: Set(Some(hash)),
        ..Default::default()
    };
    input.apply(&mut account)?;
    let row = account.insert(&tx).await?;
    tx.commit().await?;
    Ok(Json(row.into()))
}

async fn update_account(
    store: &Store,
    user: User,
    id: String,
    mut input: AccountInput,
) -> Result<User> {
    if user.role != "admin" || store.mode() != Mode::Server {
        return Err(ApiError::forbidden());
    }
    let hash = match input.password.take() {
        Some(p) => Some(auth::hash_password(p).await?),
        None => None,
    };
    let tx = store.write().await?;
    store.admin(&tx, &user.id).await?;
    let current = users::Entity::find_by_id(&id)
        .one(&tx)
        .await?
        .ok_or_else(ApiError::missing)?;
    if !current.disabled
        && current.role == "admin"
        && (input.disabled == Some(true) || input.role.as_deref() == Some("member"))
        && users::Entity::find()
            .filter(users::Column::Role.eq("admin"))
            .filter(users::Column::Disabled.eq(false))
            .count(&tx)
            .await?
            <= 1
    {
        return Err(ApiError::conflict(
            "the last active administrator must be retained",
        ));
    }
    if input.disabled == Some(true) || hash.is_some() {
        auth::revoke_credentials(&tx, &id).await?;
    }
    let mut record = current.into_active_model();
    if let Some(hash) = hash {
        record.password_hash = Set(Some(hash));
    }
    input.apply(&mut record)?;
    let row = record.update(&tx).await?;
    tx.commit().await?;
    Ok(row.into())
}
pub(super) async fn edit_user(
    user: User,
    State(store): State<Store>,
    Path(id): Path<String>,
    Body(input): Body<AccountInput>,
) -> Result<Json<User>> {
    Ok(Json(update_account(&store, user, id, input).await?))
}
pub(super) async fn disable_user(
    user: User,
    State(store): State<Store>,
    Path(id): Path<String>,
) -> Result<StatusCode> {
    update_account(
        &store,
        user,
        id,
        AccountInput {
            disabled: Some(true),
            ..Default::default()
        },
    )
    .await?;
    Ok(StatusCode::NO_CONTENT)
}

#[derive(Deserialize)]
pub(super) struct KeyInput {
    name: String,
    scope: String,
}
pub(super) async fn add_key(
    user: User,
    State(store): State<Store>,
    Body(input): Body<KeyInput>,
) -> Result<Response> {
    let label = name(&input.name)?;
    if !matches!(input.scope.as_str(), "read" | "opds" | "mcp") {
        return Err(ApiError::bad("scope must be read, opds or mcp"));
    }
    let tx = store.write().await?;
    store.eligible_user(&tx, &user.id).await?;
    let token = auth::secret()?;
    let token = if input.scope == "mcp" {
        format!("lbm_{token}")
    } else {
        token
    };
    let row = api_keys::ActiveModel {
        id: Set(new_id()),
        user_id: Set(user.id),
        name: Set(label.into()),
        scope: Set(input.scope),
        secret_hash: Set(auth::digest(&token)),
        ..Default::default()
    }
    .insert(&tx)
    .await?;
    tx.commit().await?;
    Ok(([(header::CACHE_CONTROL,"no-store")],Json(
        json!({"id":row.id,"name":row.name,"scope":row.scope,"created_at":row.created_at,"token":token}),
    )).into_response())
}
pub(super) async fn keys(user: User, State(store): State<Store>) -> Result<Json<Value>> {
    let rows = api_keys::Entity::find()
        .filter(api_keys::Column::UserId.eq(user.id))
        .order_by_asc(api_keys::Column::Id)
        .all(store.db())
        .await?;
    Ok(Json(Value::Array(
        rows.into_iter()
            .map(|r| json!({"id":r.id,"name":r.name,"scope":r.scope,"created_at":r.created_at}))
            .collect(),
    )))
}
pub(super) async fn delete_key(
    user: User,
    State(store): State<Store>,
    Path(id): Path<String>,
) -> Result<StatusCode> {
    let deleted = api_keys::Entity::delete_by_id(id)
        .filter(api_keys::Column::UserId.eq(user.id))
        .exec(store.db())
        .await?;
    if deleted.rows_affected == 0 {
        return Err(ApiError::missing());
    }
    Ok(StatusCode::NO_CONTENT)
}

#[derive(Deserialize)]
pub(super) struct InviteInput {
    role: Option<String>,
}
pub(super) async fn add_invite(
    user: User,
    State(store): State<Store>,
    Body(input): Body<InviteInput>,
) -> Result<Json<Value>> {
    let tx = store.write().await?;
    store.admin(&tx, &user.id).await?;
    let token = auth::secret()?;
    let row = invites::ActiveModel {
        id: Set(new_id()),
        user_id: Set(user.id),
        role: Set(role(input.role.as_deref().unwrap_or("member"))?.into()),
        secret_hash: Set(auth::digest(&token)),
        expires_at: Set(now() + 86400),
    }
    .insert(&tx)
    .await?;
    tx.commit().await?;
    Ok(Json(
        json!({"id":row.id,"role":row.role,"expires_at":row.expires_at,"token":token}),
    ))
}
pub(super) async fn list_invites(user: User, State(store): State<Store>) -> Result<Json<Value>> {
    if user.role != "admin" || store.mode() != Mode::Server {
        return Err(ApiError::forbidden());
    }
    let rows = invites::Entity::find()
        .filter(invites::Column::UserId.eq(user.id))
        .filter(invites::Column::ExpiresAt.gt(now()))
        .order_by_asc(invites::Column::Id)
        .all(store.db())
        .await?;
    Ok(Json(Value::Array(
        rows.into_iter()
            .map(|r| json!({"id":r.id,"role":r.role,"expires_at":r.expires_at}))
            .collect(),
    )))
}
pub(super) async fn delete_invite(
    user: User,
    State(store): State<Store>,
    Path(id): Path<String>,
) -> Result<StatusCode> {
    let tx = store.write().await?;
    store.admin(&tx, &user.id).await?;
    let deleted = invites::Entity::delete_by_id(id)
        .filter(invites::Column::UserId.eq(user.id))
        .exec(&tx)
        .await?;
    if deleted.rows_affected == 0 {
        return Err(ApiError::missing());
    }
    tx.commit().await?;
    Ok(StatusCode::NO_CONTENT)
}
