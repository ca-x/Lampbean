use axum::{Json, extract::State};
use sea_orm::{
    ActiveModelTrait, ColumnTrait, EntityTrait, QueryFilter, QueryOrder, QuerySelect, Set,
};
use serde::{Deserialize, Serialize, de::DeserializeOwned};
use serde_json::Value;

use crate::{
    Annotation, ApiError, Document, DocumentPatch, ProgressInput, Result, Store, Tx, User, decode,
    encode,
    entities::{reading_sessions, sync_log, sync_receipts},
    library, new_id, notes, now_millis, reading,
    routes::Body,
    valid_id,
};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Entity {
    Document,
    Annotation,
    Progress,
    Session,
}
impl Entity {
    fn name(self) -> &'static str {
        match self {
            Self::Document => "document",
            Self::Annotation => "annotation",
            Self::Progress => "progress",
            Self::Session => "session",
        }
    }
}
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum ChangeOp {
    Upsert,
    Delete,
}
impl ChangeOp {
    fn name(self) -> &'static str {
        match self {
            Self::Upsert => "upsert",
            Self::Delete => "delete",
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Serialize, Deserialize)]
pub struct Hlc {
    pub millis: i64,
    #[serde(default)]
    pub counter: u32,
}
impl Hlc {
    fn tick(self) -> Self {
        match self.counter.checked_add(1) {
            Some(counter) => Self { counter, ..self },
            None => Self {
                millis: self.millis + 1,
                counter: 0,
            },
        }
    }
}
pub(super) struct Stamp {
    pub hlc: Hlc,
    pub device: String,
}
impl Stamp {
    pub async fn next(tx: &Tx, owner: &str, device: &str) -> Result<Self> {
        let wall = Hlc {
            millis: now_millis(),
            counter: 0,
        };
        let latest = sync_log::Entity::find()
            .filter(sync_log::Column::UserId.eq(owner))
            .order_by_desc(sync_log::Column::Millis)
            .order_by_desc(sync_log::Column::Counter)
            .select_only()
            .column(sync_log::Column::Millis)
            .column(sync_log::Column::Counter)
            .into_tuple::<(i64, u32)>()
            .one(tx)
            .await?;
        let hlc = latest.map_or(wall, |(millis, counter)| {
            wall.max(Hlc { millis, counter }.tick())
        });
        Ok(Self {
            hlc,
            device: device.into(),
        })
    }
    fn after(&mut self, head: Option<&Change>) {
        if let Some(head) = head {
            self.hlc = self.hlc.max(head.hlc.tick());
        }
    }
}
pub type MutationData = Value;
#[derive(Clone, Debug, Deserialize, Serialize)]
pub struct Mutation {
    pub op_id: String,
    pub entity: Entity,
    pub id: String,
    pub doc_id: String,
    pub op: ChangeOp,
    #[serde(default)]
    pub base_seq: i64,
    #[serde(default)]
    pub hlc: Option<Hlc>,
    #[serde(default)]
    pub data: MutationData,
}
#[derive(Clone, Debug, Deserialize, Serialize)]
pub struct PushRequest {
    pub device_id: String,
    pub changes: Vec<Mutation>,
}
#[derive(Clone, Debug, PartialEq, Eq, Deserialize, Serialize)]
pub struct Receipt {
    pub op_id: String,
    pub id: String,
    pub seq: i64,
    #[serde(skip_serializing_if = "Option::is_none", default)]
    pub conflict_of: Option<String>,
}
#[derive(Clone, Debug, Deserialize, Serialize)]
pub struct PushResult {
    pub results: Vec<Receipt>,
}
#[derive(Clone, Debug, Deserialize, Serialize)]
pub struct Change {
    pub seq: i64,
    pub entity: Entity,
    pub id: String,
    pub doc_id: String,
    pub op: ChangeOp,
    pub hlc: Hlc,
    pub device_id: String,
    pub data: MutationData,
}
#[derive(Clone, Debug, Deserialize, Serialize)]
pub struct PullPage {
    pub changes: Vec<Change>,
    pub cursor: i64,
    pub has_more: bool,
}

impl TryFrom<sync_log::Model> for Change {
    type Error = ApiError;
    fn try_from(row: sync_log::Model) -> Result<Self> {
        fn tag<T: DeserializeOwned>(v: String) -> Result<T> {
            serde_json::from_value(Value::String(v)).map_err(ApiError::internal)
        }
        let entity: Entity = tag(row.entity)?;
        let mut data: Value = decode(&row.data)?;
        if entity == Entity::Annotation
            && let Some(object) = data.as_object_mut()
        {
            object.insert("seq".into(), Value::from(row.seq));
            object.insert("author_id".into(), Value::from(row.user_id));
            object
                .entry("style")
                .or_insert_with(|| serde_json::json!(crate::AnnotationStyle::default()));
        }
        if entity == Entity::Document
            && let Some(object) = data.as_object_mut()
        {
            // Preserve historical snapshots and cursors across projection upgrades.
            object.entry("folder_id").or_insert(Value::Null);
            object.entry("last_read_at").or_insert(Value::Null);
        }
        Ok(Self {
            seq: row.seq,
            entity,
            id: row.id,
            doc_id: row.doc_id,
            op: tag(row.op)?,
            hlc: Hlc {
                millis: row.millis,
                counter: row.counter,
            },
            device_id: row.device_id,
            data,
        })
    }
}

pub(super) struct Key<'a> {
    pub owner: &'a str,
    pub doc: &'a str,
    pub id: &'a str,
    pub entity: Entity,
}
impl<'a> Key<'a> {
    pub fn new(owner: &'a str, doc: &'a str, entity: Entity, id: &'a str) -> Self {
        Self {
            owner,
            doc,
            entity,
            id,
        }
    }
    pub fn document(owner: &'a str, doc: &'a str) -> Self {
        Self::new(owner, doc, Entity::Document, doc)
    }
    fn history(&self) -> sea_orm::Select<sync_log::Entity> {
        use sync_log::Column as C;
        sync_log::Entity::find()
            .filter(C::UserId.eq(self.owner))
            .filter(C::DocId.eq(self.doc))
            .filter(C::Entity.eq(self.entity.name()))
            .filter(C::Id.eq(self.id))
    }
    pub async fn append<T: Serialize>(
        &self,
        tx: &Tx,
        op: ChangeOp,
        stamp: &Stamp,
        data: &T,
    ) -> Result<i64> {
        Ok(sync_log::Entity::insert(sync_log::ActiveModel {
            user_id: Set(self.owner.into()),
            entity: Set(self.entity.name().into()),
            doc_id: Set(self.doc.into()),
            id: Set(self.id.into()),
            op: Set(op.name().into()),
            millis: Set(stamp.hlc.millis),
            counter: Set(stamp.hlc.counter),
            device_id: Set(stamp.device.clone()),
            data: Set(encode(data)?),
            ..Default::default()
        })
        .exec(tx)
        .await?
        .last_insert_id)
    }
}
fn input<T: DeserializeOwned>(data: Value) -> Result<T> {
    serde_json::from_value(data).map_err(|err| ApiError::bad(&err.to_string()))
}
fn snapshot<T: DeserializeOwned>(data: &Value) -> Result<T> {
    serde_json::from_value(data.clone()).map_err(ApiError::internal)
}
fn with_identity(data: &Value, ids: &[(&str, &str)]) -> Result<Value> {
    let mut object = data
        .as_object()
        .cloned()
        .ok_or_else(|| ApiError::bad("expected an object for change data"))?;
    for &(key, id) in ids {
        if let Some(old) = object.insert(key.into(), Value::String(id.into()))
            && old.as_str() != Some(id)
        {
            return Err(ApiError::bad(
                "change data identity does not match its envelope",
            ));
        }
    }
    Ok(Value::Object(object))
}

impl Store {
    /// Replay an owner-scoped batch atomically, returning the original receipt on retry.
    pub async fn push(&self, owner: &str, request: PushRequest) -> Result<PushResult> {
        valid_id(&request.device_id)?;
        if request.changes.len() > 256 {
            return Err(ApiError::bad("at most 256 changes per batch"));
        }
        let tx = self.write().await?;
        let user = self.eligible_user(&tx, owner).await?;
        let tz = user.tz.parse().map_err(ApiError::internal)?;
        let mut results = Vec::with_capacity(request.changes.len());
        let mut changed = false;
        for change in request.changes {
            valid_id(&change.op_id)?;
            let mut canonical =
                serde_json::to_value((&request.device_id, &change)).map_err(ApiError::internal)?;
            canonical.sort_all_objects();
            let digest = blake3::hash(&serde_json::to_vec(&canonical).map_err(ApiError::internal)?);
            let prior = sync_receipts::Entity::find_by_id((owner.to_owned(), change.op_id.clone()))
                .one(&tx)
                .await?;
            if let Some(prior) = prior {
                if prior.digest != digest.as_bytes() {
                    return Err(ApiError::conflict(
                        "op_id already used for a different change",
                    ));
                }
                results.push(decode(&prior.response)?);
                continue;
            }
            changed = true;
            let result = apply(&tx, owner, &request.device_id, &change, tz).await?;
            sync_receipts::ActiveModel {
                user_id: Set(owner.into()),
                op_id: Set(change.op_id),
                digest: Set(digest.as_bytes().to_vec()),
                response: Set(encode(&result)?),
            }
            .insert(&tx)
            .await?;
            results.push(result);
        }
        crate::devices::touch(
            &tx,
            owner,
            &request.device_id,
            crate::devices::Activity::Sync,
        )
        .await?;
        tx.commit().await?;
        if changed {
            self.notify(owner, "sync.changed", serde_json::Value::Null);
        }
        Ok(PushResult { results })
    }

    /// Fetch changes strictly after the cursor. Each page is a single SQLite snapshot.
    pub async fn pull(&self, owner: &str, since: i64, limit: u64) -> Result<PullPage> {
        page(self.db(), owner, since, limit).await
    }
}
async fn page(
    db: &impl sea_orm::ConnectionTrait,
    owner: &str,
    since: i64,
    limit: u64,
) -> Result<PullPage> {
    if since < 0 || !(1..=500).contains(&limit) {
        return Err(ApiError::bad("invalid cursor or limit (1 to 500)"));
    }
    let rows = sync_log::Entity::find()
        .filter(sync_log::Column::UserId.eq(owner))
        .filter(sync_log::Column::Seq.gt(since))
        .order_by_asc(sync_log::Column::Seq)
        .limit(limit + 1)
        .all(db)
        .await?;
    let has_more = rows.len() as u64 > limit;
    let changes = rows
        .into_iter()
        .take(limit as usize)
        .map(Change::try_from)
        .collect::<Result<Vec<_>>>()?;
    let cursor = changes.last().map_or(since, |c| c.seq);
    Ok(PullPage {
        changes,
        cursor,
        has_more,
    })
}

pub(super) async fn apply(
    tx: &Tx,
    owner: &str,
    device: &str,
    m: &Mutation,
    tz: chrono_tz::Tz,
) -> Result<Receipt> {
    valid_id(&m.id)?;
    valid_id(&m.doc_id)?;
    if m.base_seq < 0 {
        return Err(ApiError::bad("negative base_seq"));
    }
    let key = Key::new(owner, &m.doc_id, m.entity, &m.id);
    if m.entity == Entity::Document && m.id != m.doc_id {
        return Err(ApiError::bad("document id mismatch"));
    }
    let doc = library::including_trash(tx, owner, &m.doc_id).await?;
    let forget_session = m.entity == Entity::Session && m.op == ChangeOp::Delete;
    let purged = doc.hash.starts_with(library::PURGED_PREFIX);
    if doc.deleted_at.is_some() && !purged && m.entity != Entity::Document && !forget_session {
        return Err(ApiError::missing());
    }
    if m.entity == Entity::Progress && m.id != device {
        return Err(ApiError::bad("progress belongs to the writing device"));
    }
    let head = key
        .history()
        .order_by_desc(sync_log::Column::Seq)
        .one(tx)
        .await?
        .map(Change::try_from)
        .transpose()?;
    let seq = head.as_ref().map_or(0, |h| h.seq);
    let mut receipt = Receipt {
        op_id: m.op_id.clone(),
        id: m.id.clone(),
        seq,
        conflict_of: None,
    };
    // A retired book acknowledges queued edits so unrelated offline work can
    // still sync. A user may independently erase its recorded reading sessions.
    if purged && !forget_session {
        return Ok(receipt);
    }
    // A cleared session is retired. Old cursors and fresh retry ids must not be
    // able to reconstruct its erased data, even after the historical log is gone.
    if m.entity == Entity::Session && head.as_ref().is_some_and(|h| h.op == ChangeOp::Delete) {
        return Ok(receipt);
    }
    let stale = m.base_seq != seq;
    let base = if stale && m.base_seq > 0 {
        let row = key
            .history()
            .filter(sync_log::Column::Seq.eq(m.base_seq))
            .one(tx)
            .await?
            .ok_or_else(|| ApiError::conflict("base_seq is not a version of this record"))?;
        Some(Change::try_from(row)?)
    } else {
        None
    };
    let mut stamp = match m.hlc {
        Some(hlc) if (0..=now_millis() + 300_000).contains(&hlc.millis) => Stamp {
            hlc,
            device: device.into(),
        },
        Some(_) => {
            return Err(ApiError::bad(
                "invalid HLC or clock more than five minutes ahead",
            ));
        }
        None => Stamp::next(tx, owner, device).await?,
    };
    let loses = stale
        && head
            .as_ref()
            .is_some_and(|h| (stamp.hlc, device) <= (h.hlc, h.device_id.as_str()));
    if !stale {
        stamp.after(head.as_ref());
    }
    if m.entity == Entity::Annotation {
        let versions = Versions {
            head: head.as_ref(),
            base: if stale { base.as_ref() } else { head.as_ref() },
            stale,
            loses,
        };
        sync_annotation(tx, &key, &doc, m, versions, &mut stamp, &mut receipt).await?;
        return Ok(receipt);
    }
    if m.entity == Entity::Session && m.op == ChangeOp::Delete {
        stamp.after(head.as_ref());
        receipt.seq = crate::stats::forget_session(tx, &key, &stamp).await?;
        return Ok(receipt);
    }
    if loses {
        return Ok(receipt);
    }
    receipt.seq = match m.entity {
        Entity::Document => {
            let mut patch: DocumentPatch = if m.data.is_null() {
                Default::default()
            } else {
                input(m.data.clone())?
            };
            if let Some(base) = base.as_ref()
                && m.data.get("id").is_some()
                && let Some(proposed) = &patch.folder_id
                && proposed.as_deref() == base.data["folder_id"].as_str()
            {
                // A full offline snapshot can repeat an unchanged folder while
                // editing the title. Keep the placement from the intervening move.
                patch.folder_id = None;
            }
            let updated = library::apply(tx, owner, &doc, m.op, patch).await?;
            key.append(tx, m.op, &stamp, &updated).await?
        }
        Entity::Progress if m.op == ChangeOp::Delete => {
            reading::delete_progress(tx, &key, &stamp).await?
        }
        Entity::Progress => {
            let position: ProgressInput = input(with_identity(
                &m.data,
                &[("device_id", device), ("doc_id", key.doc)],
            )?)?;
            reading::save_progress(tx, owner, &doc, position, &stamp)
                .await?
                .1
        }
        Entity::Session => {
            let settings = crate::stats::settings(tx, owner).await?;
            if !settings.stats_enabled {
                return Ok(receipt);
            }
            let mut session: reading::ReadingSession = input(with_identity(
                &m.data,
                &[("id", key.id), ("doc_id", key.doc), ("device_id", device)],
            )?)?;
            session.validate(&doc, tz)?;
            let prior = reading_sessions::Entity::find()
                .filter(reading_sessions::Column::UserId.eq(owner))
                .filter(reading_sessions::Column::Id.eq(key.id))
                .one(tx)
                .await?;
            if let Some(row) = &prior
                && (row.doc_id != key.doc
                    || row.started_at != session.started_at
                    || row.device_id != device)
            {
                return Err(ApiError::conflict("reading session identity changed"));
            }
            if settings.stats_since > 0
                && session.started_at <= settings.stats_since
                && prior.is_none()
            {
                receipt.seq = key
                    .append(tx, ChangeOp::Delete, &stamp, &Value::Null)
                    .await?;
                return Ok(receipt);
            }
            if let Some(row) = prior {
                if row.started_at < settings.stats_since {
                    return Ok(receipt);
                }
                if row.last_at > session.last_at
                    || row.active_secs > session.active_secs
                    || head
                        .as_ref()
                        .is_some_and(|h| h.data == serde_json::json!(session))
                {
                    return Ok(receipt);
                }
            }
            reading::save_session(tx, owner, &session, &stamp).await?
        }
        Entity::Annotation => unreachable!("annotations use optimistic merging"),
    };
    Ok(receipt)
}
struct Versions<'a> {
    head: Option<&'a Change>,
    base: Option<&'a Change>,
    stale: bool,
    loses: bool,
}

// Compare just the user-editable fields. A full offline snapshot may contain an old
// value for an untouched field. Applying the entire snapshot would lose the other edit.
fn merge(
    base: Option<&Change>,
    current: &Annotation,
    incoming: &Annotation,
) -> Result<Option<Annotation>> {
    let mut merged = serde_json::to_value(current).map_err(ApiError::internal)?;
    let proposed = serde_json::to_value(incoming).map_err(ApiError::internal)?;
    for field in [
        "type",
        "quote",
        "note",
        "color",
        "style",
        "locator_start",
        "locator_end",
        "tags",
    ] {
        if merged[field] == proposed[field] {
            continue;
        }
        let Some(base) = base else {
            return Ok(None);
        };
        if base.data[field] == proposed[field] {
            continue;
        }
        if base.data[field] != merged[field] {
            return Ok(None);
        }
        merged[field] = proposed[field].clone();
    }
    Ok(Some(snapshot(&merged)?))
}
async fn sync_annotation(
    tx: &Tx,
    key: &Key<'_>,
    doc: &Document,
    m: &Mutation,
    versions: Versions<'_>,
    stamp: &mut Stamp,
    receipt: &mut Receipt,
) -> Result<()> {
    let current = notes::find(tx, key.owner, key.doc, key.id).await?;
    if m.op == ChangeOp::Delete {
        let current = current.ok_or_else(ApiError::missing)?;
        if current.deleted_at.is_some() || versions.loses {
            return Ok(());
        }
        if versions.stale {
            // A later deletion wins the original id, but its unseen edit remains readable.
            let mut copy = current.clone();
            copy.id = new_id();
            copy.conflict_of = Some(key.id.into());
            notes::save(tx, key.owner, copy, ChangeOp::Upsert, stamp).await?;
        }
        receipt.seq = notes::save(tx, key.owner, current, ChangeOp::Delete, stamp)
            .await?
            .1;
        return Ok(());
    }
    let before = if versions.stale {
        versions.base.map(|s| snapshot(&s.data)).transpose()?
    } else {
        current.clone()
    };
    let mut note = notes::edited(doc, key.id, &stamp.device, before, input(m.data.clone())?)?;
    if versions.stale
        && let Some(prior) = current
    {
        let merged = if prior.deleted_at.is_none() {
            merge(versions.base, &prior, &note)?
        } else {
            None
        };
        match merged {
            Some(value) if value == prior => return Ok(()),
            Some(value) => {
                note = value;
                stamp.after(versions.head);
            }
            None => {
                note.id = new_id();
                note.conflict_of = Some(key.id.into());
                receipt.id = note.id.clone();
                receipt.conflict_of = note.conflict_of.clone();
            }
        }
    }
    receipt.seq = notes::save(tx, key.owner, note, ChangeOp::Upsert, stamp)
        .await?
        .1;
    Ok(())
}

#[derive(Deserialize)]
pub(super) struct PullRequest {
    #[serde(default)]
    since: i64,
    limit: Option<u64>,
    device_id: Option<String>,
}
pub(super) async fn pull(
    user: User,
    State(store): State<Store>,
    Body(input): Body<PullRequest>,
) -> Result<Json<PullPage>> {
    let limit = input.limit.unwrap_or(100);
    if let Some(device) = input.device_id {
        let tx = store.write().await?;
        let result = page(&tx, &user.id, input.since, limit).await?;
        crate::devices::touch(&tx, &user.id, &device, crate::devices::Activity::Sync).await?;
        tx.commit().await?;
        Ok(Json(result))
    } else {
        Ok(Json(store.pull(&user.id, input.since, limit).await?))
    }
}
pub(super) async fn push(
    user: User,
    State(store): State<Store>,
    Body(input): Body<PushRequest>,
) -> Result<Json<PushResult>> {
    Ok(Json(store.push(&user.id, input).await?))
}
