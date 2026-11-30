use axum::{
    Json,
    extract::{Path, State},
    http::StatusCode,
};
use sea_orm::{
    ColumnTrait, ConnectionTrait, EntityTrait, QueryFilter, QueryOrder, QuerySelect, Set,
    TransactionTrait, sea_query::OnConflict,
};
use serde::Deserialize;
use std::collections::BTreeSet;

use crate::{
    ApiError, Document, DocumentPatch, NewDocument, Result, Store, Tx, User, decode,
    entities::{annotations, documents, progress, search_entries, store_documents, users},
    folders, new_id, notes, now, reading,
    routes::{Body, Params},
    search,
    sync::{ChangeOp, Entity, Key, Stamp},
    valid_id,
};

const TRASH_LIFETIME: i64 = 30 * 86400;
pub(super) const MAX_SELECTION: usize = 256;

#[derive(Deserialize)]
pub(super) struct BookSelection {
    pub(super) doc_ids: Vec<String>,
}

pub(super) fn selection(ids: Vec<String>) -> Result<BTreeSet<String>> {
    if !(1..=MAX_SELECTION).contains(&ids.len()) {
        return Err(ApiError::bad("select 1 to 256 books"));
    }
    for id in &ids {
        valid_id(id)?;
    }
    Ok(ids.into_iter().collect())
}

pub(super) async fn selected_books(
    tx: &Tx,
    owner: &str,
    ids: &BTreeSet<String>,
) -> Result<Vec<store_documents::Model>> {
    let rows = shelf(owner)
        .filter(store_documents::Column::DeletedAt.is_null())
        .filter(store_documents::Column::Id.is_in(ids.iter().cloned()))
        .order_by_asc(store_documents::Column::Id)
        .all(tx)
        .await?;
    if rows.len() != ids.len() {
        return Err(ApiError::missing());
    }
    Ok(rows)
}

impl From<store_documents::Model> for Document {
    fn from(r: store_documents::Model) -> Self {
        Self {
            id: r.id,
            hash: r.hash,
            title: r.title,
            authors: r.authors,
            lang: r.lang,
            format: r.format,
            kind: r.kind,
            pages: r.pages,
            size: r.size,
            added_at: r.added_at,
            deleted_at: r.deleted_at,
            percent: r.percent,
            last_read_at: r.last_read_at,
            cover_url: r.cover_url,
            folder_id: r.folder_id,
        }
    }
}
pub(super) fn shelf(owner: &str) -> sea_orm::Select<store_documents::Entity> {
    store_documents::Entity::find().filter(store_documents::Column::UserId.eq(owner))
}
pub(super) async fn including_trash(
    db: &impl ConnectionTrait,
    owner: &str,
    id: &str,
) -> Result<Document> {
    shelf(owner)
        .filter(store_documents::Column::Id.eq(id))
        .one(db)
        .await?
        .map(Into::into)
        .ok_or_else(ApiError::missing)
}
pub(super) async fn owned(db: &impl ConnectionTrait, owner: &str, id: &str) -> Result<Document> {
    shelf(owner)
        .filter(store_documents::Column::Id.eq(id))
        .filter(store_documents::Column::DeletedAt.is_null())
        .one(db)
        .await?
        .map(Into::into)
        .ok_or_else(ApiError::missing)
}

async fn capacity(tx: &Tx, owner: &str, extra: i64) -> Result<()> {
    let quota = users::Entity::find_by_id(owner)
        .one(tx)
        .await?
        .ok_or_else(ApiError::missing)?
        .quota_bytes;
    let used = documents::Entity::find()
        .filter(documents::Column::UserId.eq(owner))
        .filter(documents::Column::DeletedAt.is_null())
        .select_only()
        .column_as(documents::Column::Size.sum(), "used")
        .into_tuple::<Option<i64>>()
        .one(tx)
        .await?
        .flatten()
        .unwrap_or(0);
    if extra > quota.saturating_sub(used) || used > quota {
        return Err(ApiError::new(
            StatusCode::PAYLOAD_TOO_LARGE,
            "quota_exceeded",
            "library storage quota exceeded",
        ));
    }
    Ok(())
}

impl Store {
    /// Look up a live document belonging to this owner.
    pub async fn document(&self, user_id: &str, doc_id: &str) -> Result<Document> {
        owned(self.db(), user_id, doc_id).await
    }

    /// Deduplicate by owner and content hash, charge quota and publish searchable contents atomically.
    pub async fn import(&self, user_id: &str, doc: NewDocument) -> Result<Document> {
        if doc.hash.len() != 64
            || !doc
                .hash
                .bytes()
                .all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
        {
            return Err(ApiError::bad("expected a lowercase BLAKE3 content hash"));
        }
        if !matches!(doc.kind.as_str(), "fixed" | "reflow")
            || doc.size < 0
            || doc.parts.len() as u64 > u64::from(doc.pages)
            || doc.title.trim().is_empty()
            || doc.format.trim().is_empty()
        {
            return Err(ApiError::bad("invalid document metadata or part count"));
        }
        let tx = self.write().await?;
        self.eligible_user(&tx, user_id).await?;
        let existing = shelf(user_id)
            .filter(store_documents::Column::Hash.eq(&doc.hash))
            .one(&tx)
            .await?;
        let id = if let Some(row) = existing {
            let previous: Document = row.into();
            if previous.deleted_at.is_none() {
                tx.commit().await?;
                return Ok(previous);
            }
            if previous
                .deleted_at
                .is_some_and(|t| t < now() - TRASH_LIFETIME)
            {
                clear_expired(&tx, user_id, &previous.id).await?;
                previous.id
            } else {
                let restored = apply(
                    &tx,
                    user_id,
                    &previous,
                    ChangeOp::Upsert,
                    DocumentPatch::default(),
                )
                .await?;
                record(&tx, user_id, &restored, ChangeOp::Upsert).await?;
                tx.commit().await?;
                return Ok(restored);
            }
        } else {
            new_id()
        };
        capacity(&tx, user_id, doc.size).await?;
        use documents::Column as C;
        documents::Entity::insert(documents::ActiveModel {
            id: Set(id.clone()),
            user_id: Set(user_id.into()),
            hash: Set(doc.hash),
            title: Set(doc.title),
            authors: Set(doc.authors),
            lang: Set(doc.lang),
            format: Set(doc.format.to_ascii_lowercase()),
            kind: Set(doc.kind),
            pages: Set(doc.pages),
            size: Set(doc.size),
            added_at: Set(now()),
            deleted_at: Set(None),
        })
        .on_conflict(
            OnConflict::columns([C::UserId, C::Hash])
                .update_columns([
                    C::Title,
                    C::Authors,
                    C::Lang,
                    C::Format,
                    C::Kind,
                    C::Pages,
                    C::Size,
                    C::AddedAt,
                    C::DeletedAt,
                ])
                .to_owned(),
        )
        .exec_without_returning(&tx)
        .await?;
        let added = owned(&tx, user_id, &id).await?;
        search::metadata(&tx, user_id, &added).await?;
        for (index, body) in doc.parts.into_iter().enumerate() {
            if !body.trim().is_empty() {
                search::part(&tx, user_id, &added, index as u32, &body).await?;
            }
        }
        record(&tx, user_id, &added, ChangeOp::Upsert).await?;
        tx.commit().await?;
        Ok(added)
    }

    /// Replace just the supplied OCR pages or sections, preserving all other index entries.
    pub async fn replace_parts(
        &self,
        user_id: &str,
        doc_id: &str,
        parts: &[(u32, String)],
    ) -> Result<()> {
        let tx = self.write().await?;
        let doc = owned(&tx, user_id, doc_id).await?;
        for (index, body) in parts {
            if *index >= doc.pages {
                return Err(ApiError::bad("part index outside document"));
            }
            search::part(&tx, user_id, &doc, *index, body).await?;
        }
        tx.commit().await?;
        Ok(())
    }
}

// Reimporting the same bytes after trash expiry starts a fresh shelf entry. Keep
// the immutable identity and reading history, and publish tombstones for old replicas.
async fn clear_expired(tx: &Tx, owner: &str, doc: &str) -> Result<()> {
    use crate::entities::collection_documents as memberships;
    folders::assign(tx, owner, &[doc], None).await?;
    memberships::Entity::delete_many()
        .filter(memberships::Column::UserId.eq(owner))
        .filter(memberships::Column::DocId.eq(doc))
        .exec(tx)
        .await?;
    let existing = annotations::Entity::find()
        .filter(annotations::Column::UserId.eq(owner))
        .filter(annotations::Column::DocId.eq(doc))
        .filter(annotations::Column::DeletedAt.is_null())
        .all(tx)
        .await?;
    for row in existing {
        let stamp = Stamp::next(tx, owner, "server").await?;
        notes::save(tx, owner, decode(&row.data)?, ChangeOp::Delete, &stamp).await?;
    }
    let positions = progress::Entity::find()
        .filter(progress::Column::UserId.eq(owner))
        .filter(progress::Column::DocId.eq(doc))
        .select_only()
        .column(progress::Column::DeviceId)
        .into_tuple::<String>()
        .all(tx)
        .await?;
    for device in positions {
        let stamp = Stamp::next(tx, owner, &device).await?;
        reading::delete_progress(tx, &Key::new(owner, doc, Entity::Progress, &device), &stamp)
            .await?;
    }
    search_entries::Entity::delete_many()
        .filter(search_entries::Column::UserId.eq(owner))
        .filter(search_entries::Column::DocId.eq(doc))
        .exec(tx)
        .await?;
    Ok(())
}

pub(super) async fn apply(
    tx: &Tx,
    owner: &str,
    doc: &Document,
    op: ChangeOp,
    patch: DocumentPatch,
) -> Result<Document> {
    let mut change: documents::ActiveModel = Default::default();
    match op {
        ChangeOp::Delete => {
            change.deleted_at = Set(Some(doc.deleted_at.unwrap_or_else(now)));
        }
        ChangeOp::Upsert => {
            if doc.deleted_at.is_some_and(|t| t < now() - TRASH_LIFETIME) {
                return Err(ApiError::missing());
            }
            if doc.deleted_at.is_some() {
                capacity(tx, owner, doc.size).await?;
            }
            if let Some(title) = patch.title {
                if title.trim().is_empty() {
                    return Err(ApiError::bad("title cannot be empty"));
                }
                change.title = Set(title);
            }
            if let Some(authors) = patch.authors {
                change.authors = Set(authors);
            }
            if let Some(folder) = patch.folder_id
                && folder != doc.folder_id
            {
                if let Some(target) = &folder {
                    folders::owned(tx, owner, target).await?;
                }
                folders::assign(tx, owner, &[&doc.id], folder.as_deref()).await?;
            }
            change.deleted_at = Set(None);
        }
    }
    documents::Entity::update_many()
        .set(change)
        .filter(documents::Column::UserId.eq(owner))
        .filter(documents::Column::Id.eq(&doc.id))
        .exec(tx)
        .await?;
    let updated = including_trash(tx, owner, &doc.id).await?;
    if op == ChangeOp::Upsert {
        search::metadata(tx, owner, &updated).await?;
    }
    Ok(updated)
}
pub(super) async fn record(tx: &Tx, owner: &str, doc: &Document, op: ChangeOp) -> Result<()> {
    let stamp = Stamp::next(tx, owner, "server").await?;
    Key::document(owner, &doc.id)
        .append(tx, op, &stamp, doc)
        .await?;
    Ok(())
}
#[derive(Deserialize)]
pub(super) struct ShelfFilter {
    folder_id: Option<String>,
}
pub(super) async fn list(
    user: User,
    State(store): State<Store>,
    Params(filter): Params<ShelfFilter>,
) -> Result<Json<Vec<Document>>> {
    let mut query = shelf(&user.id)
        .filter(store_documents::Column::DeletedAt.is_null())
        .order_by_desc(store_documents::Column::AddedAt)
        .order_by_desc(store_documents::Column::Id);
    let rows = match filter.folder_id.as_deref() {
        None => {
            query
                .into_partial_model::<Document>()
                .all(store.db())
                .await?
        }
        Some("") => {
            query
                .filter(store_documents::Column::FolderId.is_null())
                .into_partial_model::<Document>()
                .all(store.db())
                .await?
        }
        Some(id) => {
            let tx = store.db().begin().await?;
            folders::owned(&tx, &user.id, id).await?;
            query = query.filter(store_documents::Column::FolderId.eq(id));
            let rows = query.into_partial_model::<Document>().all(&tx).await?;
            tx.commit().await?;
            rows
        }
    };
    Ok(Json(rows))
}
pub(super) async fn trash(user: User, State(store): State<Store>) -> Result<Json<Vec<Document>>> {
    let rows = shelf(&user.id)
        .filter(store_documents::Column::DeletedAt.gte(now() - TRASH_LIFETIME))
        .order_by_desc(store_documents::Column::DeletedAt)
        .order_by_desc(store_documents::Column::Id)
        .all(store.db())
        .await?;
    Ok(Json(rows.into_iter().map(Into::into).collect()))
}
pub(super) async fn detail(
    user: User,
    State(store): State<Store>,
    Path(id): Path<String>,
) -> Result<Json<Document>> {
    Ok(Json(store.document(&user.id, &id).await?))
}
pub(super) async fn patch(
    user: User,
    State(store): State<Store>,
    Path(id): Path<String>,
    Body(input): Body<DocumentPatch>,
) -> Result<Json<Document>> {
    let tx = store.write().await?;
    let doc = owned(&tx, &user.id, &id).await?;
    let changed = apply(&tx, &user.id, &doc, ChangeOp::Upsert, input).await?;
    record(&tx, &user.id, &changed, ChangeOp::Upsert).await?;
    tx.commit().await?;
    Ok(Json(changed))
}
pub(super) async fn remove(
    user: User,
    State(store): State<Store>,
    Path(id): Path<String>,
) -> Result<StatusCode> {
    trash_books(&store, &user.id, BTreeSet::from([id])).await
}
pub(super) async fn remove_many(
    user: User,
    State(store): State<Store>,
    Body(input): Body<BookSelection>,
) -> Result<StatusCode> {
    trash_books(&store, &user.id, selection(input.doc_ids)?).await
}
async fn trash_books(store: &Store, owner: &str, ids: BTreeSet<String>) -> Result<StatusCode> {
    let tx = store.write().await?;
    for row in selected_books(&tx, owner, &ids).await? {
        let changed = apply(
            &tx,
            owner,
            &row.into(),
            ChangeOp::Delete,
            DocumentPatch::default(),
        )
        .await?;
        record(&tx, owner, &changed, ChangeOp::Delete).await?;
    }
    tx.commit().await?;
    Ok(StatusCode::NO_CONTENT)
}
pub(super) async fn restore(
    user: User,
    State(store): State<Store>,
    Path(id): Path<String>,
) -> Result<Json<Document>> {
    let tx = store.write().await?;
    let doc = including_trash(&tx, &user.id, &id).await?;
    if doc.deleted_at.is_none() {
        return Err(ApiError::missing());
    }
    let changed = apply(
        &tx,
        &user.id,
        &doc,
        ChangeOp::Upsert,
        DocumentPatch::default(),
    )
    .await?;
    record(&tx, &user.id, &changed, ChangeOp::Upsert).await?;
    tx.commit().await?;
    Ok(Json(changed))
}
