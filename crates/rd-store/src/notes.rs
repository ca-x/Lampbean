use axum::{
    Json,
    extract::{Path, State},
    http::{StatusCode, header},
    response::{IntoResponse, Response},
};
use sea_orm::{
    ColumnTrait, ConnectionTrait, EntityTrait, JoinType, QueryFilter, QuerySelect, RelationTrait,
    Set, sea_query::OnConflict,
};
use serde::Deserialize;
use std::fmt::Write;

use crate::{
    Annotation, AnnotationKind, AnnotationPatch, ApiError, Document, Position, Result, Store, Tx,
    User, decode, encode,
    entities::{annotations, documents},
    library::owned,
    new_id,
    routes::{Body, Params},
    search,
    sync::{ChangeOp, Entity, Key, Stamp},
    valid_id,
};

pub(super) async fn find(
    db: &impl ConnectionTrait,
    owner: &str,
    doc: &str,
    id: &str,
) -> Result<Option<Annotation>> {
    let row = annotations::Entity::find_by_id((owner.to_owned(), doc.to_owned(), id.to_owned()))
        .one(db)
        .await?;
    row.map(|r| decode_note(&r.data, &r.user_id)).transpose()
}

fn decode_note(data: &str, owner: &str) -> Result<Annotation> {
    let mut note: Annotation = decode(data)?;
    note.author_id = owner.to_owned();
    Ok(note)
}

pub(super) fn edited(
    doc: &Document,
    id: &str,
    device: &str,
    base: Option<Annotation>,
    patch: AnnotationPatch,
) -> Result<Annotation> {
    valid_id(id)?;
    valid_id(device)?;
    if patch.id.as_deref().is_some_and(|v| v != id) {
        return Err(ApiError::bad("annotation id does not match target"));
    }
    let mut note = match base {
        Some(note) => note,
        None => Annotation {
            id: id.into(),
            author_id: String::new(),
            seq: 0,
            doc_id: doc.id.clone(),
            kind: patch
                .kind
                .ok_or_else(|| ApiError::bad("annotation type required"))?,
            locator_start: patch
                .locator_start
                .clone()
                .ok_or_else(|| ApiError::bad("locator_start required"))?,
            locator_end: None,
            quote: String::new(),
            note: String::new(),
            color: "yellow".into(),
            style: Default::default(),
            tags: vec![],
            device_id: device.into(),
            updated_at: 0,
            deleted_at: None,
            conflict_of: None,
        },
    };
    if let Some(v) = patch.kind {
        note.kind = v;
    }
    if let Some(v) = patch.locator_start {
        note.locator_start = v;
    }
    if let Some(v) = patch.locator_end {
        note.locator_end = v;
    }
    if let Some(v) = patch.color {
        note.color = v;
    }
    if let Some(v) = patch.style {
        note.style = v;
    }
    if let Some(v) = patch.quote {
        note.quote = v;
    }
    if let Some(v) = patch.note {
        note.note = v;
    }
    if let Some(v) = patch.tags {
        note.tags = v;
    }
    note.device_id = device.to_owned();
    note.deleted_at = None;
    use crate::AnnotationStyle::{Arrow, Line, Rectangle, Sticky};
    if matches!(note.style, Arrow | Line | Rectangle | Sticky)
        && (note
            .locator_start
            .rect
            .is_none_or(|[l, t, r, b]| l >= r || t >= b))
    {
        return Err(ApiError::bad("drawing requires a rectangle"));
    }
    if matches!(note.style, Arrow | Line)
        && !note.locator_start.points.is_some_and(|[x, y, xx, yy]| {
            note.locator_start.rect.is_some_and(|[l, t, r, b]| {
                x.min(xx) >= l && x.max(xx) <= r && y.min(yy) >= t && y.max(yy) <= b
            })
        })
    {
        return Err(ApiError::bad("line requires endpoints inside its bounds"));
    }
    note.locator_start.check(doc)?;
    if let Some(end) = &note.locator_end {
        end.check(doc)?;
    }
    Ok(note)
}

pub(super) async fn save(
    tx: &Tx,
    owner: &str,
    mut note: Annotation,
    op: ChangeOp,
    stamp: &Stamp,
) -> Result<(Annotation, i64)> {
    note.author_id = owner.to_owned();
    note.device_id = stamp.device.clone();
    note.updated_at = stamp.hlc.millis / 1000;
    note.deleted_at = (op == ChangeOp::Delete).then_some(note.updated_at);
    let seq = Key::new(owner, &note.doc_id, Entity::Annotation, &note.id)
        .append(tx, op, stamp, &note)
        .await?;
    note.seq = seq;
    use annotations::Column as C;
    annotations::Entity::insert(annotations::ActiveModel {
        user_id: Set(owner.into()),
        doc_id: Set(note.doc_id.clone()),
        id: Set(note.id.clone()),
        data: Set(encode(&note)?),
        deleted_at: Set(note.deleted_at),
    })
    .on_conflict(
        OnConflict::columns([C::UserId, C::DocId, C::Id])
            .update_columns([C::Data, C::DeletedAt])
            .to_owned(),
    )
    .exec_without_returning(tx)
    .await?;
    if op == ChangeOp::Delete {
        search::erase(tx, owner, &note.doc_id, "annotation", &note.id).await?;
    } else {
        let body = format!("{}\n{}\n{}", note.quote, note.note, note.tags.join(" "));
        search::index(
            tx,
            owner,
            &note.doc_id,
            "annotation",
            &note.id,
            &note.locator_start,
            &body,
        )
        .await?;
    }
    Ok((note, seq))
}

pub(super) async fn create(
    user: User,
    State(store): State<Store>,
    Path(doc_id): Path<String>,
    Body(patch): Body<AnnotationPatch>,
) -> Result<Json<Annotation>> {
    let tx = store.write().await?;
    let doc = owned(&tx, &user.id, &doc_id).await?;
    let id = patch.id.clone().unwrap_or_else(new_id);
    let device = patch.device_id.clone().unwrap_or_else(|| "web".into());
    crate::devices::touch(&tx, &user.id, &device, crate::devices::Activity::Seen).await?;
    let prior = find(&tx, &user.id, &doc_id, &id).await?;
    if prior.as_ref().is_some_and(|n| n.deleted_at.is_none()) {
        return Err(ApiError::conflict("annotation already exists"));
    }
    let note = edited(&doc, &id, &device, prior, patch)?;
    let stamp = Stamp::next(&tx, &user.id, &device).await?;
    let (result, _) = save(&tx, &user.id, note, ChangeOp::Upsert, &stamp).await?;
    tx.commit().await?;
    Ok(Json(result))
}
async fn live(db: &impl ConnectionTrait, owner: &str, doc: &str, id: &str) -> Result<Annotation> {
    find(db, owner, doc, id)
        .await?
        .filter(|n| n.deleted_at.is_none())
        .ok_or_else(ApiError::missing)
}
pub(super) async fn detail(
    user: User,
    State(store): State<Store>,
    Path((doc, id)): Path<(String, String)>,
) -> Result<Json<Annotation>> {
    let tx = sea_orm::TransactionTrait::begin(store.db()).await?;
    owned(&tx, &user.id, &doc).await?;
    let result = live(&tx, &user.id, &doc, &id).await?;
    tx.commit().await?;
    Ok(Json(result))
}
pub(super) async fn patch(
    user: User,
    State(store): State<Store>,
    Path((doc_id, id)): Path<(String, String)>,
    Body(patch): Body<AnnotationPatch>,
) -> Result<Json<Annotation>> {
    let tx = store.write().await?;
    let doc = owned(&tx, &user.id, &doc_id).await?;
    let prior = live(&tx, &user.id, &doc_id, &id).await?;
    let device = patch.device_id.clone().unwrap_or_else(|| "web".into());
    crate::devices::touch(&tx, &user.id, &device, crate::devices::Activity::Seen).await?;
    if let Some(base_seq) = patch.base_seq
        && prior.seq != base_seq
    {
        let mutation = crate::Mutation {
            op_id: new_id(),
            entity: Entity::Annotation,
            id,
            doc_id: doc_id.clone(),
            op: ChangeOp::Upsert,
            base_seq,
            hlc: None,
            data: serde_json::to_value(patch).map_err(ApiError::internal)?,
        };
        let receipt = crate::sync::apply(
            &tx,
            &user.id,
            &device,
            &mutation,
            user.tz.parse().map_err(ApiError::internal)?,
        )
        .await?;
        let result = live(&tx, &user.id, &doc_id, &receipt.id).await?;
        tx.commit().await?;
        return Ok(Json(result));
    }
    let note = edited(&doc, &id, &device, Some(prior), patch)?;
    let stamp = Stamp::next(&tx, &user.id, &device).await?;
    let (result, _) = save(&tx, &user.id, note, ChangeOp::Upsert, &stamp).await?;
    tx.commit().await?;
    Ok(Json(result))
}
pub(super) async fn remove(
    user: User,
    State(store): State<Store>,
    Path((doc, id)): Path<(String, String)>,
) -> Result<StatusCode> {
    let tx = store.write().await?;
    owned(&tx, &user.id, &doc).await?;
    let prior = live(&tx, &user.id, &doc, &id).await?;
    let stamp = Stamp::next(&tx, &user.id, "web").await?;
    save(&tx, &user.id, prior, ChangeOp::Delete, &stamp).await?;
    tx.commit().await?;
    Ok(StatusCode::NO_CONTENT)
}

#[derive(Default, Deserialize)]
pub(super) struct Filter {
    q: Option<String>,
    doc: Option<String>,
    tag: Option<String>,
    color: Option<String>,
    #[serde(rename = "type")]
    kind: Option<AnnotationKind>,
}

async fn collect(
    store: &Store,
    owner: &str,
    doc: Option<&str>,
    filter: &Filter,
) -> Result<Vec<(String, Annotation)>> {
    if let Some(id) = doc {
        store.document(owner, id).await?;
    }
    let rows: Vec<(String, String)> = if let Some(q) =
        filter.q.as_deref().filter(|q| !q.trim().is_empty())
    {
        let Some(term) = search::expression(q)? else {
            return Ok(vec![]);
        };
        sqlx::query_as("SELECT d.title,a.data FROM store_fts
            JOIN search_entries e ON e.rowid=store_fts.rowid
            JOIN documents d ON d.user_id=e.user_id AND d.id=e.doc_id
            JOIN annotations a ON a.user_id=e.user_id AND a.doc_id=e.doc_id AND a.id=e.entry_id
            WHERE store_fts MATCH ? AND e.user_id=? AND e.source='annotation' AND d.deleted_at IS NULL AND a.deleted_at IS NULL AND (? IS NULL OR d.id=?)")
            .bind(term).bind(owner).bind(doc).bind(doc).fetch_all(store.pool()).await?
    } else {
        let mut query = annotations::Entity::find()
            .join(JoinType::InnerJoin, annotations::Relation::Document.def())
            .filter(annotations::Column::UserId.eq(owner))
            .filter(documents::Column::UserId.eq(owner))
            .filter(annotations::Column::DeletedAt.is_null())
            .filter(documents::Column::DeletedAt.is_null());
        if let Some(id) = doc {
            query = query.filter(annotations::Column::DocId.eq(id));
        }
        query
            .select_only()
            .column(documents::Column::Title)
            .column(annotations::Column::Data)
            .into_tuple()
            .all(store.db())
            .await?
    };
    let mut result = Vec::with_capacity(rows.len());
    for (title, data) in rows {
        let note = decode_note(&data, owner)?;
        if filter.tag.as_ref().is_none_or(|t| note.tags.contains(t))
            && filter.color.as_ref().is_none_or(|v| v == &note.color)
            && filter.kind.is_none_or(|k| k == note.kind)
        {
            result.push((title, note));
        }
    }
    fn index(n: &Annotation) -> (u32, u32, u32) {
        match n.locator_start.position {
            Position::Fixed { page } => (page, 0, 0),
            Position::Reflow {
                section,
                para,
                offset,
            } => (section, para, offset),
        }
    }
    result.sort_by(|(at, a), (bt, b)| {
        (at, &a.doc_id, index(a), &a.id).cmp(&(bt, &b.doc_id, index(b), &b.id))
    });
    Ok(result)
}

fn without_titles(rows: Vec<(String, Annotation)>) -> Vec<Annotation> {
    rows.into_iter().map(|(_, annotation)| annotation).collect()
}

impl Store {
    /// List the owner's live annotations for one book, in reading order.
    ///
    /// # Errors
    /// Returns a not-found error for a missing, trashed or differently owned book.
    pub async fn book_annotations(&self, owner: &str, id: &str) -> Result<Vec<Annotation>> {
        let rows = collect(self, owner, Some(id), &Filter::default()).await?;
        Ok(without_titles(rows))
    }
}

pub(super) async fn for_doc(
    user: User,
    State(store): State<Store>,
    Path(id): Path<String>,
    Params(filter): Params<Filter>,
) -> Result<Json<Vec<Annotation>>> {
    let rows = collect(&store, &user.id, Some(&id), &filter).await?;
    Ok(Json(without_titles(rows)))
}
pub(super) async fn all(
    user: User,
    State(store): State<Store>,
    Params(filter): Params<Filter>,
) -> Result<Json<Vec<Annotation>>> {
    let rows = collect(&store, &user.id, filter.doc.as_deref(), &filter).await?;
    Ok(Json(without_titles(rows)))
}
#[derive(Deserialize)]
pub(super) struct ExportQuery {
    format: Option<String>,
    doc: Option<String>,
}

fn markdown(rows: Vec<(String, Annotation)>) -> Response {
    let mut out = String::from("# Reading notes\n");
    let mut book = String::new();
    for (title, note) in rows {
        if book != note.doc_id {
            book = note.doc_id;
            let _ = writeln!(out, "\n## {}\n", title.replace(['\n', '\r'], " "));
        }
        let location = match note.locator_start.position {
            Position::Fixed { page } => format!("Page {}", u64::from(page) + 1),
            Position::Reflow { section, para, .. } => format!(
                "Section {}, paragraph {}",
                u64::from(section) + 1,
                u64::from(para) + 1
            ),
        };
        let _ = writeln!(out, "### {location}\n");
        for line in note.quote.lines() {
            let _ = writeln!(out, "> {line}");
        }
        if !note.note.is_empty() {
            let _ = writeln!(out, "\n{}", note.note);
        }
        if !note.tags.is_empty() {
            let _ = writeln!(out, "\nTags: {}", note.tags.join(", "));
        }
        out.push('\n');
    }
    (
        [
            (header::CONTENT_TYPE, "text/markdown; charset=utf-8"),
            (
                header::CONTENT_DISPOSITION,
                "attachment; filename=\"notes.md\"",
            ),
        ],
        out,
    )
        .into_response()
}
pub(super) async fn export(
    user: User,
    State(store): State<Store>,
    Params(q): Params<ExportQuery>,
) -> Result<Response> {
    let rows = collect(&store, &user.id, q.doc.as_deref(), &Filter::default()).await?;
    match q.format.as_deref().unwrap_or("md") {
        "md" => Ok(markdown(rows)),
        "json" => Ok(Json(without_titles(rows)).into_response()),
        _ => Err(ApiError::bad("format must be md or json")),
    }
}
pub(super) async fn book_export(
    user: User,
    State(store): State<Store>,
    Path(id): Path<String>,
) -> Result<Response> {
    Ok(markdown(
        collect(&store, &user.id, Some(&id), &Filter::default()).await?,
    ))
}
