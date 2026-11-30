//! A client login owns its WebView sessions and unredeemed handoff tickets.
use axum::http::{HeaderMap, header};
use sea_orm::{ActiveModelTrait, ColumnTrait, ConnectionTrait, EntityTrait, QueryFilter, Set};

use crate::{
    ApiError, Result, Store,
    auth::{credential, digest, mint_session, secret},
    entities::{auth_sessions, client_handoffs},
    now,
};

pub(super) async fn current(
    db: &impl ConnectionTrait,
    headers: &HeaderMap,
    owner: &str,
) -> Result<auth_sessions::Model> {
    let (token, _) = credential(headers)?;
    auth_sessions::Entity::find_by_id(digest(token))
        .filter(auth_sessions::Column::UserId.eq(owner))
        .filter(auth_sessions::Column::ExpiresAt.gt(now()))
        .one(db)
        .await?
        .ok_or_else(ApiError::unauthorized)
}

pub(super) fn root_id(row: &auth_sessions::Model) -> Result<&str> {
    row.parent_id
        .as_deref()
        .or(row.session_id.as_deref())
        .ok_or_else(ApiError::unauthorized)
}

pub(super) fn label(provided: Option<&str>, headers: &HeaderMap) -> Result<String> {
    if let Some(name) = provided {
        let name = name.trim();
        if name.chars().any(char::is_control) || name.len() > 120 {
            return Err(ApiError::bad("invalid client name"));
        }
        if !name.is_empty() {
            return Ok(name.to_owned());
        }
    }
    let ua = headers
        .get(header::USER_AGENT)
        .and_then(|h| h.to_str().ok())
        .unwrap_or_default();
    let browser = [
        ("Edg/", "Edge"),
        ("Firefox/", "Firefox"),
        ("FxiOS/", "Firefox"),
        ("Chrome/", "Chrome"),
        ("CriOS/", "Chrome"),
        ("Safari/", "Safari"),
    ]
    .iter()
    .find_map(|(token, name)| ua.contains(token).then_some(*name));
    let platform = [
        ("iPad", "iPad"),
        ("iPhone", "iPhone"),
        ("Android", "Android"),
        ("Windows", "Windows"),
        ("Macintosh", "macOS"),
        ("Linux", "Linux"),
    ]
    .iter()
    .find_map(|(token, name)| ua.contains(token).then_some(*name));
    Ok([browser, platform]
        .into_iter()
        .flatten()
        .collect::<Vec<_>>()
        .join(" · "))
}

impl Store {
    /// Identify the exact window or login for a long-lived authenticated connection.
    pub async fn session_id(&self, owner: &str, headers: &HeaderMap) -> Result<String> {
        current(self.db(), headers, owner)
            .await?
            .session_id
            .ok_or_else(ApiError::unauthorized)
    }

    /// Revoking a client also deletes its child sessions, including open event streams.
    pub async fn session_active(&self, owner: &str, id: &str) -> Result<bool> {
        use sea_orm::PaginatorTrait;
        Ok(auth_sessions::Entity::find()
            .filter(auth_sessions::Column::UserId.eq(owner))
            .filter(auth_sessions::Column::SessionId.eq(id))
            .filter(auth_sessions::Column::ExpiresAt.gt(now()))
            .exists(self.db())
            .await?)
    }

    /// Issue a short-lived, single-use handoff for an authenticated client.
    pub async fn create_client_handoff(
        &self,
        owner: &str,
        headers: &HeaderMap,
        path: String,
    ) -> Result<String> {
        let tx = self.write().await?;
        let session = current(&tx, headers, owner).await?;
        client_handoffs::Entity::delete_many()
            .filter(client_handoffs::Column::ExpiresAt.lte(now()))
            .exec(&tx)
            .await?;
        let mut code = secret()?;
        code.truncate(32);
        client_handoffs::ActiveModel {
            hash: Set(digest(&code)),
            parent_id: Set(root_id(&session)?.to_owned()),
            path: Set(path),
            expires_at: Set(now() + 30),
        }
        .insert(&tx)
        .await?;
        tx.commit().await?;
        Ok(code)
    }

    /// Window credentials expire with the issuing login and are deleted on disconnect.
    pub async fn redeem_client_handoff(&self, code: &str) -> Result<(String, String)> {
        let tx = self.write().await?;
        let ticket = client_handoffs::Entity::find_by_id(digest(code))
            .filter(client_handoffs::Column::ExpiresAt.gt(now()))
            .one(&tx)
            .await?
            .ok_or_else(ApiError::unauthorized)?;
        let parent = auth_sessions::Entity::find()
            .filter(auth_sessions::Column::SessionId.eq(&ticket.parent_id))
            .filter(auth_sessions::Column::ExpiresAt.gt(now()))
            .one(&tx)
            .await?
            .ok_or_else(ApiError::unauthorized)?;
        self.eligible_user(&tx, &parent.user_id).await?;
        client_handoffs::Entity::delete_by_id(ticket.hash)
            .exec(&tx)
            .await?;
        let token = mint_session(
            &tx,
            &parent.user_id,
            parent.expires_at,
            Some(ticket.parent_id),
            String::new(),
        )
        .await?;
        tx.commit().await?;
        Ok((token, ticket.path))
    }
}
