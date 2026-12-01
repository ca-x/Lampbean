use axum::{Json, extract::State, http::StatusCode};
use chrono::{DateTime, NaiveDate};
use chrono_tz::Tz;
use sea_orm::{
    ColumnTrait, ConnectionTrait, EntityTrait, QueryFilter, QueryOrder, QuerySelect, Set,
    TransactionTrait,
};
use serde::{Deserialize, Serialize};
use serde_json::Value;

use crate::{
    ApiError, Result, ScopedUser, Store, Tx, User,
    entities::{heartbeats, reading_days, reading_sessions, sync_log, users},
    now,
    reading::{ReadingSession, save_session},
    routes::Body,
    sync::{ChangeOp, Entity, Key, Stamp},
};

#[derive(Serialize)]
pub(super) struct Goal {
    minutes: u32,
    enabled: bool,
    day: String,
    today_seconds: i64,
    achieved: bool,
    streak_days: usize,
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub(super) struct GoalInput {
    minutes: Option<u32>,
    enabled: Option<bool>,
}

pub(super) async fn settings(db: &impl ConnectionTrait, owner: &str) -> Result<users::Model> {
    users::Entity::find_by_id(owner)
        .one(db)
        .await?
        .ok_or_else(ApiError::missing)
}
pub(super) fn today_in(timezone: &str) -> Result<NaiveDate> {
    let tz: Tz = timezone.parse().map_err(ApiError::internal)?;
    Ok(DateTime::from_timestamp(now(), 0)
        .ok_or_else(|| ApiError::internal("invalid system clock"))?
        .with_timezone(&tz)
        .date_naive())
}
async fn summary(tx: &Tx, user: &users::Model) -> Result<Goal> {
    let today = today_in(&user.tz)?;
    use reading_days::Column as C;
    let days = reading_days::Entity::find()
        .filter(C::UserId.eq(&user.id))
        .filter(C::Seconds.gt(0))
        .filter(C::Day.lte(today.to_string()))
        .select_only()
        .column(C::Day)
        .column_as(C::Seconds.sum(), "seconds")
        .group_by(C::Day)
        .order_by_desc(C::Day)
        .into_tuple::<(String, i64)>()
        .all(tx)
        .await?;
    let day = today.to_string();
    let seconds = days
        .first()
        .filter(|(d, _)| d == &day)
        .map_or(0, |(_, secs)| *secs);
    let mut expected = if seconds > 0 {
        Some(today)
    } else {
        today.pred_opt()
    };
    let mut streak = 0;
    for (date, _) in days {
        let date = NaiveDate::parse_from_str(&date, "%Y-%m-%d").map_err(ApiError::internal)?;
        if Some(date) != expected {
            break;
        }
        streak += 1;
        expected = date.pred_opt();
    }
    Ok(Goal {
        minutes: user.goal_minutes,
        enabled: user.stats_enabled,
        day,
        today_seconds: seconds,
        achieved: user.stats_enabled && seconds >= i64::from(user.goal_minutes) * 60,
        streak_days: streak,
    })
}
pub(super) async fn get(user: User, State(store): State<Store>) -> Result<Json<Goal>> {
    let tx = store.db().begin().await?;
    let settings = settings(&tx, &user.id).await?;
    let goal = summary(&tx, &settings).await?;
    tx.commit().await?;
    Ok(Json(goal))
}
pub(super) async fn set(
    ScopedUser(user): ScopedUser,
    State(store): State<Store>,
    Body(input): Body<GoalInput>,
) -> Result<Json<Goal>> {
    if input.minutes.is_none() && input.enabled.is_none()
        || input.minutes.is_some_and(|m| !(1..=1440).contains(&m))
    {
        return Err(ApiError::bad("supply minutes (1 to 1440) or enabled"));
    }
    let tx = store.write().await?;
    let current = settings(&tx, &user.id).await?;
    let mut patch: users::ActiveModel = Default::default();
    if let Some(minutes) = input.minutes {
        patch.goal_minutes = Set(minutes);
    }
    if let Some(enabled) = input.enabled {
        patch.stats_enabled = Set(enabled);
        if enabled && !current.stats_enabled {
            patch.stats_since = Set(now());
        }
        if !enabled && current.stats_enabled {
            let active = reading_sessions::Entity::find()
                .filter(reading_sessions::Column::UserId.eq(&user.id))
                .filter(reading_sessions::Column::Active.eq(true))
                .all(&tx)
                .await?;
            for row in active {
                let mut session = ReadingSession::from_row(&tx, row).await?;
                session.active = false;
                let stamp = Stamp::next(&tx, &user.id, "server").await?;
                save_session(&tx, &user.id, &session, &stamp).await?;
            }
        }
    }
    users::Entity::update_many()
        .set(patch)
        .filter(users::Column::Id.eq(&user.id))
        .exec(&tx)
        .await?;
    let goal = summary(&tx, &settings(&tx, &user.id).await?).await?;
    tx.commit().await?;
    Ok(Json(goal))
}

pub(super) async fn clear(user: User, State(store): State<Store>) -> Result<StatusCode> {
    let tx = store.write().await?;
    let owner = user.id;
    let ids = reading_sessions::Entity::find()
        .filter(reading_sessions::Column::UserId.eq(&owner))
        .select_only()
        .column(reading_sessions::Column::DocId)
        .column(reading_sessions::Column::Id)
        .into_tuple::<(String, String)>()
        .all(&tx)
        .await?;
    let stamp = Stamp::next(&tx, &owner, "server").await?;
    users::Entity::update_many()
        .set(users::ActiveModel {
            stats_since: Set(now()),
            ..Default::default()
        })
        .filter(users::Column::Id.eq(&owner))
        .exec(&tx)
        .await?;
    heartbeats::Entity::delete_many()
        .filter(heartbeats::Column::UserId.eq(&owner))
        .exec(&tx)
        .await?;
    reading_days::Entity::delete_many()
        .filter(reading_days::Column::UserId.eq(&owner))
        .exec(&tx)
        .await?;
    reading_sessions::Entity::delete_many()
        .filter(reading_sessions::Column::UserId.eq(&owner))
        .exec(&tx)
        .await?;
    history(&owner).exec(&tx).await?;
    for (doc, id) in ids {
        Key::new(&owner, &doc, Entity::Session, &id)
            .append(&tx, ChangeOp::Delete, &stamp, &Value::Null)
            .await?;
    }
    tx.commit().await?;
    Ok(StatusCode::NO_CONTENT)
}

fn history(owner: &str) -> sea_orm::DeleteMany<sync_log::Entity> {
    sync_log::Entity::delete_many()
        .filter(sync_log::Column::UserId.eq(owner))
        .filter(sync_log::Column::Entity.eq("session"))
        .filter(sync_log::Column::Op.eq("upsert"))
}

// Apply the same privacy deletion when an offline replica pushes a session tombstone.
pub(super) async fn forget_session(tx: &Tx, key: &Key<'_>, stamp: &Stamp) -> Result<i64> {
    let id = (key.owner.to_owned(), key.doc.to_owned(), key.id.to_owned());
    if let Some(row) = reading_sessions::Entity::find_by_id(id.clone())
        .one(tx)
        .await?
    {
        heartbeats::Entity::delete_many()
            .filter(heartbeats::Column::UserId.eq(key.owner))
            .filter(heartbeats::Column::DocId.eq(key.doc))
            .filter(heartbeats::Column::DeviceId.eq(row.device_id))
            .filter(heartbeats::Column::At.between(row.started_at, row.last_at))
            .exec(tx)
            .await?;
        reading_days::Entity::delete_many()
            .filter(reading_days::Column::UserId.eq(key.owner))
            .filter(reading_days::Column::DocId.eq(key.doc))
            .filter(reading_days::Column::SessionId.eq(key.id))
            .exec(tx)
            .await?;
        reading_sessions::Entity::delete_by_id(id).exec(tx).await?;
    }
    history(key.owner)
        .filter(sync_log::Column::DocId.eq(key.doc))
        .filter(sync_log::Column::Id.eq(key.id))
        .exec(tx)
        .await?;
    key.append(tx, ChangeOp::Delete, stamp, &Value::Null).await
}
