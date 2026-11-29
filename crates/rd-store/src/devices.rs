use crate::{ApiError, Result, Store, Tx, User, entities::devices, now, routes::Body, valid_id};
use axum::{
    Json,
    extract::{Path, State},
};
use sea_orm::{ColumnTrait, EntityTrait, QueryFilter, QueryOrder, Set, sea_query::OnConflict};
use serde::{Deserialize, Serialize};

#[derive(Serialize)]
pub(super) struct Device {
    id: String,
    name: String,
    last_seen: i64,
    last_sync_at: Option<i64>,
}
impl From<devices::Model> for Device {
    fn from(row: devices::Model) -> Self {
        Self {
            id: row.id,
            name: row.name,
            last_seen: row.last_seen,
            last_sync_at: row.last_sync_at,
        }
    }
}

pub(super) enum Activity<'a> {
    Seen,
    Sync,
    Named(&'a str),
}
pub(super) async fn touch(tx: &Tx, owner: &str, device: &str, event: Activity<'_>) -> Result<()> {
    valid_id(device)?;
    use devices::Column as C;
    let at = now();
    let mut updates = OnConflict::columns([C::UserId, C::Id]);
    updates.update_column(C::LastSeen);
    let mut record = devices::ActiveModel {
        user_id: Set(owner.into()),
        id: Set(device.into()),
        name: Set(device.into()),
        last_seen: Set(at),
        last_sync_at: Set(None),
    };
    match event {
        Activity::Seen => {}
        Activity::Sync => {
            record.last_sync_at = Set(Some(at));
            updates.update_column(C::LastSyncAt);
        }
        Activity::Named(label) => {
            let label = label.trim();
            if label.is_empty() || label.len() > 160 || label.chars().any(char::is_control) {
                return Err(ApiError::bad("invalid device name"));
            }
            record.name = Set(label.into());
            updates.update_column(C::Name);
        }
    }
    devices::Entity::insert(record)
        .on_conflict(updates)
        .exec_without_returning(tx)
        .await?;
    Ok(())
}
pub(super) async fn list(user: User, State(store): State<Store>) -> Result<Json<Vec<Device>>> {
    let rows = devices::Entity::find()
        .filter(devices::Column::UserId.eq(user.id))
        .order_by_desc(devices::Column::LastSeen)
        .order_by_asc(devices::Column::Id)
        .all(store.db())
        .await?;
    Ok(Json(rows.into_iter().map(Into::into).collect()))
}
#[derive(Deserialize)]
pub(super) struct Name {
    name: String,
}
pub(super) async fn register(
    user: User,
    State(store): State<Store>,
    Path(id): Path<String>,
    Body(input): Body<Name>,
) -> Result<Json<Device>> {
    let tx = store.write().await?;
    touch(&tx, &user.id, &id, Activity::Named(&input.name)).await?;
    let row = devices::Entity::find_by_id((user.id, id))
        .one(&tx)
        .await?
        .ok_or_else(ApiError::missing)?;
    tx.commit().await?;
    Ok(Json(row.into()))
}
