use axum::{
    Json,
    extract::{Path, State},
};
use chrono::{DateTime, NaiveDate};
use chrono_tz::Tz;
use sea_orm::{
    ColumnTrait, EntityTrait, JoinType, QueryFilter, QueryOrder, QuerySelect, RelationTrait, Set,
    TransactionTrait, sea_query::OnConflict,
};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::collections::BTreeMap;

use crate::{
    ApiError, BookStats, DailyStats, Document, Heartbeat, Progress, ProgressInput, Result, Store,
    Tx, User, decode, encode,
    entities::{documents, heartbeats, progress, reading_days, reading_sessions},
    library::owned,
    new_id, now,
    routes::{Body, Params},
    sync::{ChangeOp, Entity, Key, Stamp},
    valid_id,
};

pub(super) async fn save_progress(
    tx: &Tx,
    owner: &str,
    doc: &Document,
    input: ProgressInput,
    stamp: &Stamp,
) -> Result<(Progress, i64)> {
    valid_id(&input.device_id)?;
    if !(0.0..=100.0).contains(&input.percent) {
        return Err(ApiError::bad("percent must be between 0 and 100"));
    }
    input.locator.check(doc)?;
    let position = Progress {
        doc_id: doc.id.clone(),
        position: input,
        updated_at: stamp.hlc.millis / 1000,
    };
    use progress::Column as C;
    progress::Entity::insert(progress::ActiveModel {
        user_id: Set(owner.into()),
        doc_id: Set(doc.id.clone()),
        device_id: Set(position.position.device_id.clone()),
        millis: Set(stamp.hlc.millis),
        counter: Set(stamp.hlc.counter),
        data: Set(encode(&position)?),
    })
    .on_conflict(
        OnConflict::columns([C::UserId, C::DocId, C::DeviceId])
            .update_columns([C::Millis, C::Counter, C::Data])
            .to_owned(),
    )
    .exec_without_returning(tx)
    .await?;
    let seq = Key::new(
        owner,
        &doc.id,
        Entity::Progress,
        &position.position.device_id,
    )
    .append(tx, ChangeOp::Upsert, stamp, &position)
    .await?;
    Ok((position, seq))
}
pub(super) async fn delete_progress(tx: &Tx, key: &Key<'_>, stamp: &Stamp) -> Result<i64> {
    progress::Entity::delete_by_id((key.owner.into(), key.doc.into(), key.id.into()))
        .exec(tx)
        .await?;
    key.append(tx, ChangeOp::Delete, stamp, &Value::Null).await
}
#[derive(Deserialize)]
pub(super) struct Device {
    device_id: Option<String>,
}
pub(super) async fn get_progress(
    user: User,
    State(store): State<Store>,
    Path(doc): Path<String>,
    Params(q): Params<Device>,
) -> Result<Json<Option<Progress>>> {
    let tx = store.db().begin().await?;
    owned(&tx, &user.id, &doc).await?;
    let mut query = progress::Entity::find()
        .filter(progress::Column::UserId.eq(user.id))
        .filter(progress::Column::DocId.eq(doc));
    if let Some(device) = q.device_id {
        query = query.filter(progress::Column::DeviceId.eq(device));
    }
    let row = query
        .order_by_desc(progress::Column::Millis)
        .order_by_desc(progress::Column::Counter)
        .order_by_desc(progress::Column::DeviceId)
        .one(&tx)
        .await?;
    let result = row.map(|r| decode(&r.data)).transpose()?;
    tx.commit().await?;
    Ok(Json(result))
}
pub(super) async fn put_progress(
    user: User,
    State(store): State<Store>,
    Path(doc): Path<String>,
    Body(input): Body<ProgressInput>,
) -> Result<Json<Progress>> {
    let tx = store.write().await?;
    let book = owned(&tx, &user.id, &doc).await?;
    crate::devices::touch(
        &tx,
        &user.id,
        &input.device_id,
        crate::devices::Activity::Seen,
    )
    .await?;
    let stamp = Stamp::next(&tx, &user.id, &input.device_id).await?;
    let (progress, _) = save_progress(&tx, &user.id, &book, input, &stamp).await?;
    tx.commit().await?;
    store.notify(&user.id, "reading.progress", json!({"id":doc}));
    Ok(Json(progress))
}

#[derive(Clone, Debug, Deserialize, Serialize)]
pub(super) struct ReadingSession {
    pub id: String,
    pub doc_id: String,
    pub device_id: String,
    #[serde(alias = "start")]
    pub started_at: i64,
    #[serde(alias = "end")]
    pub last_at: i64,
    pub active_secs: i64,
    #[serde(default)]
    pub active: bool,
    pub page: Option<u32>,
    #[serde(default)]
    pub days: BTreeMap<String, i64>,
}
impl ReadingSession {
    pub(super) async fn from_row(tx: &Tx, row: reading_sessions::Model) -> Result<Self> {
        let days = reading_days::Entity::find()
            .filter(reading_days::Column::UserId.eq(&row.user_id))
            .filter(reading_days::Column::DocId.eq(&row.doc_id))
            .filter(reading_days::Column::SessionId.eq(&row.id))
            .all(tx)
            .await?
            .into_iter()
            .map(|r| (r.day, r.seconds))
            .collect();
        Ok(Self {
            id: row.id,
            doc_id: row.doc_id,
            device_id: row.device_id,
            started_at: row.started_at,
            last_at: row.last_at,
            active_secs: row.active_secs,
            active: row.active,
            page: row.page,
            days,
        })
    }
    pub fn validate(&mut self, doc: &Document, tz: Tz) -> Result<()> {
        if self.started_at < 0
            || self.last_at < self.started_at
            || self.last_at > now() + 300
            || self.active_secs < 0
            || self.active_secs > self.last_at - self.started_at
            || self.page.is_some_and(|n| n >= doc.pages)
        {
            return Err(ApiError::bad("invalid reading session interval or page"));
        }
        if self.days.is_empty()
            && self.active_secs > 0
            && day(self.started_at, tz)? == day(self.last_at, tz)?
        {
            self.days
                .insert(day(self.started_at, tz)?, self.active_secs);
        }
        let total = self.days.iter().try_fold(0_i64, |sum, (d, n)| {
            NaiveDate::parse_from_str(d, "%Y-%m-%d")
                .ok()
                .filter(|date| date.to_string() == *d && *n >= 0)?;
            sum.checked_add(*n)
        });
        if total != Some(self.active_secs) {
            return Err(ApiError::bad("daily seconds must sum to active_secs"));
        }
        Ok(())
    }
    fn advance(&mut self, at: i64, tz: Tz) -> Result<()> {
        // No activity evidence survives a session break. An individual silence inside a
        // session can contribute at most the 30-second foreground idle threshold.
        let elapsed = at.saturating_sub(self.last_at);
        if self.active && (1..=180).contains(&elapsed) {
            let seconds = elapsed.min(30);
            for t in self.last_at..self.last_at + seconds {
                *self.days.entry(day(t, tz)?).or_default() += 1;
            }
            self.active_secs += seconds;
        }
        self.last_at = self.last_at.max(at);
        Ok(())
    }
}
fn day(at: i64, tz: Tz) -> Result<String> {
    DateTime::from_timestamp(at, 0)
        .map(|value| value.with_timezone(&tz).date_naive().to_string())
        .ok_or_else(|| ApiError::bad("invalid timestamp"))
}
pub(super) async fn save_session(
    tx: &Tx,
    owner: &str,
    s: &ReadingSession,
    stamp: &Stamp,
) -> Result<i64> {
    use reading_sessions::Column as C;
    reading_sessions::Entity::insert(reading_sessions::ActiveModel {
        user_id: Set(owner.into()),
        doc_id: Set(s.doc_id.clone()),
        id: Set(s.id.clone()),
        device_id: Set(s.device_id.clone()),
        started_at: Set(s.started_at),
        last_at: Set(s.last_at),
        active: Set(s.active),
        page: Set(s.page),
        active_secs: Set(s.active_secs),
    })
    .on_conflict(
        OnConflict::columns([C::UserId, C::DocId, C::Id])
            .update_columns([C::LastAt, C::Active, C::Page, C::ActiveSecs])
            .to_owned(),
    )
    .exec_without_returning(tx)
    .await?;
    reading_days::Entity::delete_many()
        .filter(reading_days::Column::UserId.eq(owner))
        .filter(reading_days::Column::DocId.eq(&s.doc_id))
        .filter(reading_days::Column::SessionId.eq(&s.id))
        .exec(tx)
        .await?;
    for (day, seconds) in &s.days {
        reading_days::Entity::insert(reading_days::ActiveModel {
            user_id: Set(owner.into()),
            doc_id: Set(s.doc_id.clone()),
            session_id: Set(s.id.clone()),
            day: Set(day.clone()),
            seconds: Set(*seconds),
        })
        .exec_without_returning(tx)
        .await?;
    }
    Key::new(owner, &s.doc_id, Entity::Session, &s.id)
        .append(tx, ChangeOp::Upsert, stamp, s)
        .await
}
pub(super) async fn heartbeat(
    user: User,
    State(store): State<Store>,
    Body(input): Body<Heartbeat>,
) -> Result<Json<Value>> {
    // Sample the clock after acquiring the writer so concurrent requests cannot move it backwards.
    let tx = store.write().await?;
    let at = now();
    let s = heartbeat_at(&tx, &user, input, at).await?;
    tx.commit().await?;
    Ok(Json(match s {
        Some(s) => {
            json!({"recorded":true,"id":s.id,"active_secs":s.active_secs,"last_at":s.last_at})
        }
        None => json!({"recorded":false}),
    }))
}
async fn heartbeat_at(
    tx: &Tx,
    user: &User,
    input: Heartbeat,
    at: i64,
) -> Result<Option<ReadingSession>> {
    valid_id(&input.device_id)?;
    let doc = owned(tx, &user.id, &input.doc_id).await?;
    if input.page.is_some_and(|v| v >= doc.pages) {
        return Err(ApiError::bad("heartbeat page outside document"));
    }
    crate::devices::touch(
        tx,
        &user.id,
        &input.device_id,
        crate::devices::Activity::Seen,
    )
    .await?;
    let settings = crate::stats::settings(tx, &user.id).await?;
    if !settings.stats_enabled {
        return Ok(None);
    }
    let tz = settings.tz.parse::<Tz>().map_err(ApiError::internal)?;
    use heartbeats::Column as H;
    heartbeats::Entity::delete_many()
        .filter(H::UserId.eq(&user.id))
        .filter(H::At.lt(at - 90 * 86400))
        .exec(tx)
        .await?;
    heartbeats::Entity::insert(heartbeats::ActiveModel {
        user_id: Set(user.id.clone()),
        doc_id: Set(doc.id.clone()),
        device_id: Set(input.device_id.clone()),
        at: Set(at),
        active: Set(input.active),
        page: Set(input.page),
    })
    .on_conflict(
        OnConflict::columns([H::UserId, H::DeviceId, H::At])
            .update_columns([H::DocId, H::Active, H::Page])
            .to_owned(),
    )
    .exec_without_returning(tx)
    .await?;
    let last = reading_sessions::Entity::find()
        .filter(reading_sessions::Column::UserId.eq(&user.id))
        .filter(reading_sessions::Column::DeviceId.eq(&input.device_id))
        .filter(reading_sessions::Column::StartedAt.gte(settings.stats_since))
        .order_by_desc(reading_sessions::Column::LastAt)
        .order_by_desc(reading_sessions::Column::Id)
        .one(tx)
        .await?;
    let mut current = None;
    if let Some(row) = last {
        let mut prev = ReadingSession::from_row(tx, row).await?;
        if prev.doc_id == doc.id && at.saturating_sub(prev.last_at) <= 180 {
            if prev.last_at == at && prev.active == input.active && prev.page == input.page {
                return Ok(Some(prev));
            }
            prev.advance(at, tz)?;
            current = Some(prev);
        } else if prev.active {
            if at.saturating_sub(prev.last_at) <= 180 {
                prev.advance(at, tz)?;
            }
            prev.active = false;
            let stamp = Stamp::next(tx, &user.id, &input.device_id).await?;
            save_session(tx, &user.id, &prev, &stamp).await?;
        }
    }
    let mut session = current.unwrap_or_else(|| ReadingSession {
        id: new_id(),
        doc_id: doc.id,
        device_id: input.device_id.clone(),
        started_at: at,
        last_at: at,
        active_secs: 0,
        active: input.active,
        page: input.page,
        days: BTreeMap::new(),
    });
    session.active = input.active;
    session.page = input.page;
    let stamp = Stamp::next(tx, &user.id, &input.device_id).await?;
    save_session(tx, &user.id, &session, &stamp).await?;
    Ok(Some(session))
}

pub(super) async fn daily(user: User, State(store): State<Store>) -> Result<Json<Vec<DailyStats>>> {
    let rows = reading_days::Entity::find()
        .filter(reading_days::Column::UserId.eq(user.id))
        .select_only()
        .column(reading_days::Column::Day)
        .column_as(reading_days::Column::Seconds.sum(), "seconds")
        .group_by(reading_days::Column::Day)
        .order_by_asc(reading_days::Column::Day)
        .into_tuple::<(String, i64)>()
        .all(store.db())
        .await?;
    Ok(Json(
        rows.into_iter()
            .map(|(day, seconds)| DailyStats { day, seconds })
            .collect(),
    ))
}
pub(super) async fn books(user: User, State(store): State<Store>) -> Result<Json<Vec<BookStats>>> {
    let rows = reading_sessions::Entity::find()
        .join(
            JoinType::InnerJoin,
            reading_sessions::Relation::Document.def(),
        )
        .filter(reading_sessions::Column::UserId.eq(&user.id))
        .filter(documents::Column::UserId.eq(user.id))
        .select_only()
        .column(reading_sessions::Column::DocId)
        .column(documents::Column::Title)
        .column_as(reading_sessions::Column::ActiveSecs.sum(), "seconds")
        .group_by(reading_sessions::Column::DocId)
        .order_by_desc(reading_sessions::Column::ActiveSecs.sum())
        .order_by_asc(reading_sessions::Column::DocId)
        .into_tuple::<(String, String, i64)>()
        .all(store.db())
        .await?;
    Ok(Json(
        rows.into_iter()
            .map(|(doc_id, title, seconds)| BookStats {
                doc_id,
                title,
                seconds,
            })
            .collect(),
    ))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{Mode, NewDocument};
    use tempfile::TempDir;

    // Exercise the real normalization, session rows, log and day buckets with a
    // deterministic receive clock; no wall-clock sleeps around idle or midnight.
    #[tokio::test]
    async fn heartbeats_split_local_midnight_cap_idle_and_resume_after_background() {
        let root = TempDir::new().unwrap();
        let store = Store::open(root.path(), Mode::Local).await.unwrap();
        let (_, mut user) = store
            .exchange_local(store.local_token().unwrap())
            .await
            .unwrap();
        user.tz = "Asia/Shanghai".into();
        crate::entities::users::Entity::update_many()
            .set(crate::entities::users::ActiveModel {
                tz: Set(user.tz.clone()),
                ..Default::default()
            })
            .filter(crate::entities::users::Column::Id.eq(&user.id))
            .exec(store.db())
            .await
            .unwrap();
        let doc = store
            .import(
                &user.id,
                NewDocument {
                    hash: "a".repeat(64),
                    title: "Clock".into(),
                    authors: String::new(),
                    lang: "en".into(),
                    format: "pdf".into(),
                    kind: "fixed".into(),
                    pages: 2,
                    size: 2,
                    parts: vec![],
                },
            )
            .await
            .unwrap();
        let start = DateTime::parse_from_rfc3339("2024-01-01T23:59:50+08:00")
            .unwrap()
            .timestamp();
        let tx = store.write().await.unwrap();
        let pulse = |active| Heartbeat {
            doc_id: doc.id.clone(),
            device_id: "phone".into(),
            active,
            page: Some(1),
        };
        let first = heartbeat_at(&tx, &user, pulse(true), start)
            .await
            .unwrap()
            .expect("statistics enabled");
        for (offset, active, total) in [
            (20, true, 20),
            (20, true, 20),
            (60, false, 50),
            (90, false, 50),
            (100, true, 50),
            (120, true, 70),
        ] {
            let current = heartbeat_at(&tx, &user, pulse(active), start + offset)
                .await
                .unwrap()
                .expect("statistics enabled");
            assert_eq!(current.active_secs, total);
            assert_eq!(current.id, first.id);
        }
        let after = heartbeat_at(&tx, &user, pulse(true), start + 305)
            .await
            .unwrap()
            .expect("statistics enabled");
        assert_ne!(first.id, after.id);
        assert_eq!(after.active_secs, 0);
        heartbeat_at(&tx, &user, pulse(false), start + 325)
            .await
            .unwrap();
        tx.commit().await.unwrap();
        let Json(result) = daily(user.clone(), State(store.clone())).await.unwrap();
        assert_eq!(
            result,
            vec![
                DailyStats {
                    day: "2024-01-01".into(),
                    seconds: 10
                },
                DailyStats {
                    day: "2024-01-02".into(),
                    seconds: 80
                }
            ]
        );
        let tx = store.write().await.unwrap();
        heartbeat_at(&tx, &user, pulse(true), start + 91 * 86400)
            .await
            .unwrap();
        tx.commit().await.unwrap();
        assert_eq!(
            sqlx::query_scalar::<_, i64>("SELECT count(*) FROM heartbeats")
                .fetch_one(store.pool())
                .await
                .unwrap(),
            1
        );
        assert_eq!(books(user, State(store)).await.unwrap().0[0].seconds, 90);
    }
}
