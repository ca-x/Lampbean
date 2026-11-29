use axum::{
    Json,
    extract::{Path, State},
    http::StatusCode,
};
use sea_orm::{
    ActiveModelTrait, ColumnTrait, ConnectionTrait, EntityTrait, PaginatorTrait, QueryFilter,
    QueryOrder, QuerySelect, QueryTrait, Set, TransactionTrait,
    sea_query::{Expr, OnConflict},
};
use serde::{Deserialize, Serialize};
use std::collections::BTreeSet;

use crate::{
    ApiError, Document, Result, Store, User,
    entities::{
        collection_documents as members, collections, documents, store_collections as visible,
        store_documents,
    },
    new_id,
    routes::Body,
};

#[derive(Serialize)]
pub(super) struct Collection {
    id: String,
    name: String,
    doc_count: i64,
}
impl From<visible::Model> for Collection {
    fn from(row: visible::Model) -> Self {
        Self {
            id: row.id,
            name: row.name,
            doc_count: row.doc_count,
        }
    }
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub(super) struct Name {
    name: String,
}
impl Name {
    fn checked(&self) -> Result<&str> {
        let value = self.name.trim();
        if value.is_empty() || value.len() > 200 || value.chars().any(char::is_control) {
            return Err(ApiError::bad("invalid collection name"));
        }
        Ok(value)
    }
}
async fn owned(db: &impl ConnectionTrait, owner: &str, id: &str) -> Result<Collection> {
    visible::Entity::find_by_id(id)
        .filter(visible::Column::UserId.eq(owner))
        .one(db)
        .await?
        .map(Into::into)
        .ok_or_else(ApiError::missing)
}
pub(super) async fn list(user: User, State(store): State<Store>) -> Result<Json<Vec<Collection>>> {
    let rows = visible::Entity::find()
        .filter(visible::Column::UserId.eq(user.id))
        .order_by_asc(visible::Column::Name)
        .order_by_asc(visible::Column::Id)
        .all(store.db())
        .await?;
    Ok(Json(rows.into_iter().map(Into::into).collect()))
}
pub(super) async fn create(
    user: User,
    State(store): State<Store>,
    Body(input): Body<Name>,
) -> Result<Json<Collection>> {
    let name = input.checked()?.to_owned();
    let row = collections::ActiveModel {
        id: Set(new_id()),
        user_id: Set(user.id),
        name: Set(name),
    }
    .insert(store.db())
    .await?;
    Ok(Json(Collection {
        id: row.id,
        name: row.name,
        doc_count: 0,
    }))
}
pub(super) async fn detail(
    user: User,
    State(store): State<Store>,
    Path(id): Path<String>,
) -> Result<Json<Collection>> {
    Ok(Json(owned(store.db(), &user.id, &id).await?))
}
pub(super) async fn rename(
    user: User,
    State(store): State<Store>,
    Path(id): Path<String>,
    Body(input): Body<Name>,
) -> Result<Json<Collection>> {
    let tx = store.write().await?;
    let result = collections::Entity::update_many()
        .col_expr(collections::Column::Name, Expr::value(input.checked()?))
        .filter(collections::Column::UserId.eq(&user.id))
        .filter(collections::Column::Id.eq(&id))
        .exec(&tx)
        .await?;
    if result.rows_affected == 0 {
        return Err(ApiError::missing());
    }
    let group = owned(&tx, &user.id, &id).await?;
    tx.commit().await?;
    Ok(Json(group))
}
pub(super) async fn remove(
    user: User,
    State(store): State<Store>,
    Path(id): Path<String>,
) -> Result<StatusCode> {
    let result = collections::Entity::delete_by_id(id)
        .filter(collections::Column::UserId.eq(user.id))
        .exec(store.db())
        .await?;
    if result.rows_affected == 0 {
        return Err(ApiError::missing());
    }
    Ok(StatusCode::NO_CONTENT)
}
pub(super) async fn books(
    user: User,
    State(store): State<Store>,
    Path(id): Path<String>,
) -> Result<Json<Vec<Document>>> {
    let tx = store.db().begin().await?;
    owned(&tx, &user.id, &id).await?;
    let selected = members::Entity::find()
        .select_only()
        .column(members::Column::DocId)
        .filter(members::Column::UserId.eq(&user.id))
        .filter(members::Column::CollectionId.eq(id))
        .into_query();
    let rows = store_documents::Entity::find()
        .filter(store_documents::Column::UserId.eq(user.id))
        .filter(store_documents::Column::DeletedAt.is_null())
        .filter(store_documents::Column::Id.in_subquery(selected))
        .order_by_desc(store_documents::Column::AddedAt)
        .order_by_desc(store_documents::Column::Id)
        .all(&tx)
        .await?;
    tx.commit().await?;
    Ok(Json(rows.into_iter().map(Into::into).collect()))
}
#[derive(Deserialize)]
pub(super) struct Selection {
    doc_ids: Vec<String>,
}
#[derive(PartialEq)]
enum Membership {
    Add,
    Remove,
}
async fn change(
    store: &Store,
    owner: &str,
    group: &str,
    selection: Vec<String>,
    op: Membership,
) -> Result<StatusCode> {
    if selection.len() > 256 {
        return Err(ApiError::bad("at most 256 books per selection"));
    }
    let tx = store.write().await?;
    owned(&tx, owner, group).await?;
    let ids: BTreeSet<_> = selection.into_iter().collect();
    if !ids.is_empty() {
        let mut books = documents::Entity::find()
            .filter(documents::Column::UserId.eq(owner))
            .filter(documents::Column::Id.is_in(ids.iter().cloned()));
        if op == Membership::Add {
            books = books.filter(documents::Column::DeletedAt.is_null());
        }
        if books.count(&tx).await? != ids.len() as u64 {
            return Err(ApiError::missing());
        }
        use members::Column as C;
        match op {
            Membership::Add => {
                let rows = ids.into_iter().map(|doc| members::ActiveModel {
                    user_id: Set(owner.into()),
                    collection_id: Set(group.into()),
                    doc_id: Set(doc),
                });
                members::Entity::insert_many(rows)
                    .on_conflict(
                        OnConflict::columns([C::UserId, C::CollectionId, C::DocId])
                            .do_nothing()
                            .to_owned(),
                    )
                    .exec_without_returning(&tx)
                    .await?;
            }
            Membership::Remove => {
                members::Entity::delete_many()
                    .filter(C::UserId.eq(owner))
                    .filter(C::CollectionId.eq(group))
                    .filter(C::DocId.is_in(ids))
                    .exec(&tx)
                    .await?;
            }
        }
    }
    tx.commit().await?;
    Ok(StatusCode::NO_CONTENT)
}
pub(super) async fn add_one(
    user: User,
    State(store): State<Store>,
    Path((id, doc)): Path<(String, String)>,
) -> Result<StatusCode> {
    change(&store, &user.id, &id, vec![doc], Membership::Add).await
}
pub(super) async fn remove_one(
    user: User,
    State(store): State<Store>,
    Path((id, doc)): Path<(String, String)>,
) -> Result<StatusCode> {
    change(&store, &user.id, &id, vec![doc], Membership::Remove).await
}
pub(super) async fn add_books(
    user: User,
    State(store): State<Store>,
    Path(id): Path<String>,
    Body(input): Body<Selection>,
) -> Result<StatusCode> {
    change(&store, &user.id, &id, input.doc_ids, Membership::Add).await
}
pub(super) async fn remove_books(
    user: User,
    State(store): State<Store>,
    Path(id): Path<String>,
    Body(input): Body<Selection>,
) -> Result<StatusCode> {
    change(&store, &user.id, &id, input.doc_ids, Membership::Remove).await
}
