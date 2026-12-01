use axum::{Json, extract::State, http::StatusCode};
use rd_plugins::{Activation, ActivationError};
use serde::{Deserialize, Serialize};
use sqlx::SqliteConnection;

use crate::{ApiError, Result, ScopedUser, Store, routes::Body, stats::today_in};

#[derive(Serialize)]
pub(super) struct Plugin {
    enabled: bool,
    revision: i64,
    plan: Option<Plan>,
}

#[derive(Serialize)]
struct Plan {
    name: String,
    minutes: u32,
    day: String,
    today_seconds: i64,
    tracking_enabled: bool,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub(super) struct Toggle {
    enabled: bool,
    revision: i64,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub(super) struct Draft {
    name: String,
    minutes: u32,
    revision: i64,
}

#[derive(sqlx::FromRow)]
struct Settings {
    enabled: bool,
    revision: i64,
    name: Option<String>,
    minutes: Option<u32>,
    tz: String,
    stats_enabled: bool,
}

async fn snapshot(db: &mut SqliteConnection, owner: &str) -> Result<Plugin> {
    let row = sqlx::query_as::<_, Settings>(
        "SELECT coalesce(p.enabled,0) AS enabled, coalesce(p.revision,0) AS revision,
                p.name, p.minutes, u.tz, u.stats_enabled
         FROM users u LEFT JOIN reading_plan p ON p.user_id=u.id WHERE u.id=?",
    )
    .bind(owner)
    .fetch_one(&mut *db)
    .await?;
    let plan = if let (true, Some(name), Some(minutes)) = (row.enabled, row.name, row.minutes) {
        let day = today_in(&row.tz)?.to_string();
        let today_seconds = sqlx::query_scalar(
            "SELECT coalesce(sum(seconds),0) FROM reading_days WHERE user_id=? AND day=?",
        )
        .bind(owner)
        .bind(&day)
        .fetch_one(db)
        .await?;
        Some(Plan {
            name,
            minutes,
            today_seconds,
            day,
            tracking_enabled: row.stats_enabled,
        })
    } else {
        None
    };
    Ok(Plugin {
        enabled: row.enabled,
        revision: row.revision,
        plan,
    })
}

pub(super) async fn get(
    ScopedUser(user): ScopedUser,
    State(store): State<Store>,
) -> Result<Json<Plugin>> {
    let mut tx = store.pool().begin().await?;
    let plugin = snapshot(&mut tx, &user.id).await?;
    tx.commit().await?;
    Ok(Json(plugin))
}

fn stale() -> ApiError {
    ApiError::conflict("reading plan changed on another device")
}

pub(super) async fn toggle(
    ScopedUser(user): ScopedUser,
    State(store): State<Store>,
    Body(input): Body<Toggle>,
) -> Result<StatusCode> {
    let mut tx = store.pool().begin_with("BEGIN IMMEDIATE").await?;
    sqlx::query("INSERT OR IGNORE INTO reading_plan(user_id) VALUES(?)")
        .bind(&user.id)
        .execute(&mut *tx)
        .await?;
    let result = sqlx::query(
        "UPDATE reading_plan SET enabled=?,revision=revision+1 WHERE user_id=? AND revision=?",
    )
    .bind(input.enabled)
    .bind(&user.id)
    .bind(input.revision)
    .execute(&mut *tx)
    .await?;
    if result.rows_affected() == 0 {
        return Err(stale());
    }
    tx.commit().await?;
    Ok(StatusCode::NO_CONTENT)
}

pub(super) async fn save(
    ScopedUser(user): ScopedUser,
    State(store): State<Store>,
    Body(input): Body<Draft>,
) -> Result<StatusCode> {
    let name = input.name.trim();
    if input.name.chars().any(char::is_control)
        || !(1..=100).contains(&name.chars().count())
        || !(1..=1440).contains(&input.minutes)
    {
        return Err(ApiError::bad(
            "supply a plan name (1–100 printable characters) and minutes (1–1440)",
        ));
    }
    let mut tx = store.pool().begin_with("BEGIN IMMEDIATE").await?;
    let (enabled, revision) = sqlx::query_as::<_, (bool, i64)>(
        "SELECT enabled,revision FROM reading_plan WHERE user_id=?",
    )
    .bind(&user.id)
    .fetch_optional(&mut *tx)
    .await?
    .unwrap_or_default();
    if input.revision != revision {
        return Err(stale());
    }
    Activation { enabled, revision }
        .require(input.revision)
        .map_err(|error| match error {
            ActivationError::Disabled => ApiError::forbidden(),
            ActivationError::Stale => stale(),
        })?;
    sqlx::query("UPDATE reading_plan SET name=?,minutes=?,revision=revision+1 WHERE user_id=?")
        .bind(name)
        .bind(input.minutes)
        .bind(&user.id)
        .execute(&mut *tx)
        .await?;
    tx.commit().await?;
    Ok(StatusCode::NO_CONTENT)
}
