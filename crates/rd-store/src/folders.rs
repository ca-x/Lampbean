use axum::{
    Json,
    extract::{Path, State},
    http::StatusCode,
    response::{IntoResponse, Response},
};
use sea_orm::{
    ActiveModelTrait, ColumnTrait, ConnectionTrait, DbBackend, EntityTrait, QueryFilter,
    QueryOrder, QuerySelect, QueryTrait, Set, Statement,
    sea_query::{Expr, OnConflict},
};
use serde::{Deserialize, Deserializer, Serialize};
use std::collections::BTreeSet;

use crate::{
    ApiError, Document, Result, Store, Tx, User,
    entities::{document_folders as placements, folders, store_documents},
    library::{self, MAX_SELECTION},
    models, new_id,
    routes::{Body, Params},
    sync::ChangeOp,
    valid_id,
};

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

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub(super) struct GroupBooks {
    name: String,
    #[serde(deserialize_with = "Option::deserialize")]
    parent_id: Option<String>,
    anchor_id: String,
    doc_ids: Vec<String>,
}
#[derive(Serialize)]
pub(super) struct GroupedBooks {
    folder: Folder,
    empty_folders: Vec<Folder>,
}
#[derive(Serialize)]
struct MovedBooks {
    empty_folders: Vec<Folder>,
}
#[derive(Deserialize)]
pub(super) struct MoveOptions {
    #[serde(default)]
    report_empty: bool,
}
#[derive(Deserialize)]
pub(super) struct RemoveOptions {
    #[serde(default)]
    if_empty: bool,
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
    let folder = insert_folder(&tx, user.id, name, input.parent_id).await?;
    tx.commit().await?;
    Ok(Json(folder))
}

async fn insert_folder(
    tx: &Tx,
    owner: String,
    name: String,
    parent: Option<String>,
) -> Result<Folder> {
    let row = folders::ActiveModel {
        id: Set(new_id()),
        user_id: Set(owner),
        name: Set(name),
        parent_id: Set(parent),
    }
    .insert(tx)
    .await?;
    Ok(row.into())
}

pub(super) async fn group_books(
    user: User,
    State(store): State<Store>,
    Body(input): Body<GroupBooks>,
) -> Result<Json<GroupedBooks>> {
    let name = checked_name(&input.name)?;
    let mut selection = input.doc_ids;
    if selection.is_empty() || selection.contains(&input.anchor_id) {
        return Err(ApiError::bad("choose another book as the folder target"));
    }
    selection.push(input.anchor_id.clone());
    let ids = library::selection(selection)?;
    let tx = store.write().await?;
    let books = library::selected_books(&tx, &user.id, &ids).await?;
    if !books
        .iter()
        .any(|b| b.id == input.anchor_id && b.folder_id == input.parent_id)
    {
        return Err(ApiError::conflict("the target book has moved"));
    }
    let sources = sources_of(&books, None);
    let folder = insert_folder(&tx, user.id.clone(), name, input.parent_id).await?;
    relocate(&tx, &user.id, books, Some(&folder.id)).await?;
    let empty_folders = empty_folders(&tx, &user.id, &sources).await?;
    tx.commit().await?;
    Ok(Json(GroupedBooks {
        folder,
        empty_folders,
    }))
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
fn sources_of(books: &[store_documents::Model], destination: Option<&str>) -> BTreeSet<String> {
    books
        .iter()
        .filter_map(|book| book.folder_id.as_ref())
        .filter(|id| Some(id.as_str()) != destination)
        .cloned()
        .collect()
}

// A folder containing only trash appears empty in the bookshelf. Explicit deletion promotes
// those placements to its parent so restored books still have a valid location.
async fn empty_folders(tx: &Tx, owner: &str, ids: &BTreeSet<String>) -> Result<Vec<Folder>> {
    if ids.is_empty() {
        return Ok(Vec::new());
    }
    let books = library::shelf(owner)
        .select_only()
        .column(store_documents::Column::FolderId)
        .filter(store_documents::Column::FolderId.is_in(ids.iter().cloned()))
        .filter(store_documents::Column::DeletedAt.is_null())
        .into_query();
    let parents = folders::Entity::find()
        .select_only()
        .column(folders::Column::ParentId)
        .filter(folders::Column::UserId.eq(owner))
        .filter(folders::Column::ParentId.is_in(ids.iter().cloned()))
        .into_query();
    let rows = folders::Entity::find()
        .filter(folders::Column::UserId.eq(owner))
        .filter(folders::Column::Id.is_in(ids.iter().cloned()))
        .filter(folders::Column::Id.not_in_subquery(books))
        .filter(folders::Column::Id.not_in_subquery(parents))
        .order_by_asc(folders::Column::Name)
        .order_by_asc(folders::Column::Id)
        .all(tx)
        .await?;
    Ok(rows.into_iter().map(Into::into).collect())
}

pub(super) async fn move_books(
    user: User,
    State(store): State<Store>,
    Params(options): Params<MoveOptions>,
    Body(input): Body<MoveBooks>,
) -> Result<Response> {
    let ids = library::selection(input.doc_ids)?;
    let tx = store.write().await?;
    if let Some(folder) = &input.folder_id {
        owned(&tx, &user.id, folder).await?;
    }
    let rows = library::selected_books(&tx, &user.id, &ids).await?;
    let sources = options
        .report_empty
        .then(|| sources_of(&rows, input.folder_id.as_deref()));
    relocate(&tx, &user.id, rows, input.folder_id.as_deref()).await?;
    let response = match sources {
        Some(ids) => Json(MovedBooks {
            empty_folders: empty_folders(&tx, &user.id, &ids).await?,
        })
        .into_response(),
        None => StatusCode::NO_CONTENT.into_response(),
    };
    tx.commit().await?;
    Ok(response)
}
pub(super) async fn remove(
    user: User,
    State(store): State<Store>,
    Path(id): Path<String>,
    Params(options): Params<RemoveOptions>,
) -> Result<StatusCode> {
    let tx = store.write().await?;
    let folder = owned(&tx, &user.id, &id).await?;
    if options.if_empty
        && empty_folders(&tx, &user.id, &BTreeSet::from([id.clone()]))
            .await?
            .is_empty()
    {
        return Err(ApiError::conflict("this folder is no longer empty"));
    }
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
