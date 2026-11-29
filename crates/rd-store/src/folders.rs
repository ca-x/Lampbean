use axum::{
    Json,
    extract::{Path, State},
    http::StatusCode,
};
use sea_orm::{
    ActiveModelTrait, ColumnTrait, ConnectionTrait, DbBackend, EntityTrait, QueryFilter,
    QueryOrder, Set, Statement,
    sea_query::{Expr, OnConflict},
};
use serde::{Deserialize, Deserializer, Serialize};
use std::collections::BTreeSet;

use crate::{
    ApiError, Document, Result, Store, Tx, User,
    entities::{document_folders as placements, folders, store_documents},
    library, models, new_id,
    routes::Body,
    sync::ChangeOp,
    valid_id,
};

const MAX_SELECTION: usize = 256;

#[derive(Serialize)]
pub(super) struct Folder {
    id: String,
    name: String,
    parent_id: Option<String>,
}
impl From<folders::Model> for Folder {
    fn from(row: folders::Model) -> Self {
        Self {
            id: row.id,
            name: row.name,
            parent_id: row.parent_id,
        }
    }
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub(super) struct NewFolder {
    name: String,
    parent_id: Option<String>,
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub(super) struct FolderUpdate {
    // Omission preserves the name; explicit null is not a name.
    #[serde(default, deserialize_with = "provided_name")]
    name: Option<String>,
    #[serde(default, deserialize_with = "models::nullable")]
    parent_id: Option<Option<String>>,
}
fn provided_name<'de, D: Deserializer<'de>>(d: D) -> std::result::Result<Option<String>, D::Error> {
    String::deserialize(d).map(Some)
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub(super) struct MoveBooks {
    // The client must explicitly select the root before we clear any placements.
    #[serde(deserialize_with = "Option::deserialize")]
    folder_id: Option<String>,
    doc_ids: Vec<String>,
}
fn checked_name(name: &str) -> Result<String> {
    let trimmed = name.trim();
    if trimmed.is_empty() || trimmed.len() > 200 || name.chars().any(char::is_control) {
        return Err(ApiError::bad("invalid folder name"));
    }
    Ok(trimmed.to_owned())
}
pub(super) async fn owned(db: &impl ConnectionTrait, owner: &str, id: &str) -> Result<Folder> {
    valid_id(id)?;
    folders::Entity::find_by_id(id)
        .filter(folders::Column::UserId.eq(owner))
        .one(db)
        .await?
        .map(Into::into)
        .ok_or_else(ApiError::missing)
}
pub(super) async fn list(user: User, State(store): State<Store>) -> Result<Json<Vec<Folder>>> {
    let rows = folders::Entity::find()
        .filter(folders::Column::UserId.eq(user.id))
        .order_by_asc(folders::Column::Name)
        .order_by_asc(folders::Column::Id)
        .all(store.db())
        .await?;
    Ok(Json(rows.into_iter().map(Into::into).collect()))
}
pub(super) async fn detail(
    user: User,
    State(store): State<Store>,
    Path(id): Path<String>,
) -> Result<Json<Folder>> {
    Ok(Json(owned(store.db(), &user.id, &id).await?))
}
pub(super) async fn create(
    user: User,
    State(store): State<Store>,
    Body(input): Body<NewFolder>,
) -> Result<Json<Folder>> {
    let name = checked_name(&input.name)?;
    let tx = store.write().await?;
    if let Some(parent) = &input.parent_id {
        owned(&tx, &user.id, parent).await?;
    }
    let row = folders::ActiveModel {
        id: Set(new_id()),
        user_id: Set(user.id),
        name: Set(name),
        parent_id: Set(input.parent_id),
    }
    .insert(&tx)
    .await?;
    tx.commit().await?;
    Ok(Json(row.into()))
}
pub(super) async fn update(
    user: User,
    State(store): State<Store>,
    Path(id): Path<String>,
    Body(input): Body<FolderUpdate>,
) -> Result<Json<Folder>> {
    if input.name.is_none() && input.parent_id.is_none() {
        return Err(ApiError::bad("provide a name or parent_id"));
    }
    let tx = store.write().await?;
    let current = owned(&tx, &user.id, &id).await?;
    let mut changes: folders::ActiveModel = Default::default();
    if let Some(name) = &input.name {
        changes.name = Set(checked_name(name)?);
    }
    if let Some(parent) = input.parent_id {
        if let Some(target) = &parent
            && parent != current.parent_id
        {
            owned(&tx, &user.id, target).await?;
            // The write lock covers both the ancestor walk and the subsequent move,
            // including moves made concurrently from another process.
            let cycle = tx
                .query_one(Statement::from_sql_and_values(
                    DbBackend::Sqlite,
                    "WITH RECURSIVE ancestors(id) AS (
                     SELECT ?1 UNION SELECT f.parent_id FROM folders f JOIN ancestors a ON f.id=a.id
                     WHERE f.user_id=?2 AND f.parent_id IS NOT NULL
                 ) SELECT 1 FROM ancestors WHERE id=?3 LIMIT 1",
                    [
                        target.as_str().into(),
                        user.id.as_str().into(),
                        id.as_str().into(),
                    ],
                ))
                .await?;
            if cycle.is_some() {
                return Err(ApiError::conflict(
                    "folder cannot be moved into its subtree",
                ));
            }
        }
        changes.parent_id = Set(parent);
    }
    folders::Entity::update_many()
        .set(changes)
        .filter(folders::Column::UserId.eq(&user.id))
        .filter(folders::Column::Id.eq(&id))
        .exec(&tx)
        .await?;
    let folder = owned(&tx, &user.id, &id).await?;
    tx.commit().await?;
    Ok(Json(folder))
}

// The caller has validated the owner, book IDs and destination in this write transaction.
pub(super) async fn assign(
    tx: &Tx,
    owner: &str,
    ids: &[&str],
    destination: Option<&str>,
) -> Result<()> {
    use placements::Column as C;
    if let Some(folder) = destination {
        let rows = ids.iter().map(|&id| placements::ActiveModel {
            user_id: Set(owner.into()),
            doc_id: Set(id.into()),
            folder_id: Set(folder.into()),
        });
        placements::Entity::insert_many(rows)
            .on_conflict(
                OnConflict::columns([C::UserId, C::DocId])
                    .update_column(C::FolderId)
                    .to_owned(),
            )
            .exec_without_returning(tx)
            .await?;
    } else {
        placements::Entity::delete_many()
            .filter(C::UserId.eq(owner))
            .filter(C::DocId.is_in(ids.iter().copied()))
            .exec(tx)
            .await?;
    }
    Ok(())
}

async fn relocate(
    tx: &Tx,
    owner: &str,
    rows: Vec<store_documents::Model>,
    destination: Option<&str>,
) -> Result<()> {
    let mut changed: Vec<Document> = rows
        .into_iter()
        .filter(|book| book.folder_id.as_deref() != destination)
        .map(Into::into)
        .collect();
    for chunk in changed.chunks_mut(MAX_SELECTION) {
        let ids: Vec<_> = chunk.iter().map(|book| book.id.as_str()).collect();
        assign(tx, owner, &ids, destination).await?;
        for book in chunk {
            book.folder_id = destination.map(str::to_owned);
            let op = if book.deleted_at.is_some() {
                ChangeOp::Delete
            } else {
                ChangeOp::Upsert
            };
            library::record(tx, owner, book, op).await?;
        }
    }
    Ok(())
}
pub(super) async fn move_books(
    user: User,
    State(store): State<Store>,
    Body(input): Body<MoveBooks>,
) -> Result<StatusCode> {
    if !(1..=MAX_SELECTION).contains(&input.doc_ids.len()) {
        return Err(ApiError::bad("select 1 to 256 books"));
    }
    let ids: BTreeSet<_> = input.doc_ids.into_iter().collect();
    for id in &ids {
        valid_id(id)?;
    }
    let tx = store.write().await?;
    if let Some(folder) = &input.folder_id {
        owned(&tx, &user.id, folder).await?;
    }
    let rows = library::shelf(&user.id)
        .filter(store_documents::Column::DeletedAt.is_null())
        .filter(store_documents::Column::Id.is_in(ids.iter().cloned()))
        .order_by_asc(store_documents::Column::Id)
        .all(&tx)
        .await?;
    if rows.len() != ids.len() {
        return Err(ApiError::missing());
    }
    relocate(&tx, &user.id, rows, input.folder_id.as_deref()).await?;
    tx.commit().await?;
    Ok(StatusCode::NO_CONTENT)
}
pub(super) async fn remove(
    user: User,
    State(store): State<Store>,
    Path(id): Path<String>,
) -> Result<StatusCode> {
    let tx = store.write().await?;
    let folder = owned(&tx, &user.id, &id).await?;
    let books = library::shelf(&user.id)
        .filter(store_documents::Column::FolderId.eq(&id))
        .order_by_asc(store_documents::Column::Id)
        .all(&tx)
        .await?;
    // Release the deleted name first so a child with the same name can take its place.
    // The composite foreign keys are deferred until all immediate contents are promoted.
    folders::Entity::delete_by_id(&id)
        .filter(folders::Column::UserId.eq(&user.id))
        .exec(&tx)
        .await?;
    folders::Entity::update_many()
        .col_expr(
            folders::Column::ParentId,
            Expr::value(folder.parent_id.clone()),
        )
        .filter(folders::Column::UserId.eq(&user.id))
        .filter(folders::Column::ParentId.eq(&id))
        .exec(&tx)
        .await?;
    relocate(&tx, &user.id, books, folder.parent_id.as_deref()).await?;
    tx.commit().await?;
    Ok(StatusCode::NO_CONTENT)
}
