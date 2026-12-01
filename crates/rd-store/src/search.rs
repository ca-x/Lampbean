use axum::{Json, extract::State};
use icu_segmenter::WordSegmenter;
use sea_orm::{ColumnTrait, EntityTrait, QueryFilter, Set, sea_query::OnConflict};
use serde::Deserialize;

use crate::{
    ApiError, Document, Locator, Result, SearchHit, Store, Tx, User, encode,
    entities::search_entries as entry, routes::Params,
};

fn words(input: &str) -> impl Iterator<Item = &str> {
    let mut start = 0;
    WordSegmenter::new_dictionary(Default::default())
        .segment_str(input)
        .filter_map(move |end| {
            let word = &input[start..end];
            start = end;
            word.chars().any(char::is_alphanumeric).then_some(word)
        })
}
fn needs_grams(c: char) -> bool {
    matches!(c as u32, 0x0e00..=0x0eff | 0x1000..=0x109f | 0x1100..=0x11ff | 0x1780..=0x17ff |
        0x3040..=0x30ff | 0x3100..=0x318f | 0x31f0..=0x31ff | 0x3400..=0x9fff | 0xac00..=0xd7af |
        0xf900..=0xfaff | 0xff66..=0xff9f | 0x20000..=0x323af)
}
fn grams(word: &str) -> Vec<String> {
    word.chars()
        .zip(word.chars().skip(1))
        .map(|(a, b)| format!("{a}{b}"))
        .collect()
}
fn index_terms(text: &str) -> String {
    let mut terms = String::with_capacity(text.len());
    for word in words(text) {
        if !terms.is_empty() {
            terms.push(' ');
        }
        terms.push_str(word);
    }
    for run in text.split(|c| !needs_grams(c)).filter(|s| !s.is_empty()) {
        for (a, b) in run.chars().zip(run.chars().skip(1)) {
            terms.push(' ');
            terms.push(a);
            terms.push(b);
        }
        for c in run.chars() {
            terms.push(' ');
            terms.push(c);
        }
    }
    terms
}

/// Finish the v4 data migration in the migration runner's transaction. Bound memory
/// to one pre-existing page even when upgrading a large searchable library.
pub(super) async fn migrate_terms(tx: &mut sqlx::Transaction<'_, sqlx::Sqlite>) -> Result<()> {
    let mut after = 0_i64;
    while let Some((id, text)) = sqlx::query_as::<_, (i64, String)>(
        "SELECT rowid,body FROM search_entries WHERE rowid>? ORDER BY rowid LIMIT 1",
    )
    .bind(after)
    .fetch_optional(&mut **tx)
    .await?
    {
        sqlx::query("UPDATE search_entries SET terms=? WHERE rowid=?")
            .bind(index_terms(&text))
            .bind(id)
            .execute(&mut **tx)
            .await?;
        after = id;
    }
    Ok(())
}
fn quoted(term: &str) -> String {
    format!("\"{}\"", term.replace('"', "\"\""))
}

pub(super) fn expression(q: &str) -> Result<Option<String>> {
    if q.len() > 512 {
        return Err(ApiError::bad("search text is too long"));
    }
    let mut pieces = Vec::new();
    for word in words(q) {
        let grams = if word.chars().all(needs_grams) {
            grams(word)
        } else {
            vec![]
        };
        let literal = quoted(word);
        pieces.push(if grams.is_empty() {
            literal
        } else {
            format!("({literal} OR terms:{})", quoted(&grams.join(" ")))
        });
    }
    Ok((!pieces.is_empty()).then(|| pieces.join(" AND ")))
}

pub(super) async fn index(
    tx: &Tx,
    owner: &str,
    doc: &str,
    source: &str,
    id: &str,
    locator: &Locator,
    body: &str,
) -> Result<()> {
    use entry::Column as C;
    if body.trim().is_empty() {
        return erase(tx, owner, doc, source, id).await;
    }
    let row = entry::ActiveModel {
        user_id: Set(owner.into()),
        doc_id: Set(doc.into()),
        source: Set(source.into()),
        entry_id: Set(id.into()),
        locator: Set(encode(locator)?),
        body: Set(body.into()),
        terms: Set(index_terms(body)),
        ..Default::default()
    };
    entry::Entity::insert(row)
        .on_conflict(
            OnConflict::columns([C::UserId, C::DocId, C::Source, C::EntryId])
                .update_columns([C::Body, C::Terms, C::Locator])
                .to_owned(),
        )
        .exec_without_returning(tx)
        .await?;
    Ok(())
}
pub(super) async fn erase(tx: &Tx, owner: &str, doc: &str, source: &str, id: &str) -> Result<()> {
    entry::Entity::delete_many()
        .filter(entry::Column::UserId.eq(owner))
        .filter(entry::Column::DocId.eq(doc))
        .filter(entry::Column::Source.eq(source))
        .filter(entry::Column::EntryId.eq(id))
        .exec(tx)
        .await?;
    Ok(())
}
pub(super) async fn metadata(tx: &Tx, owner: &str, doc: &Document) -> Result<()> {
    index(
        tx,
        owner,
        &doc.id,
        "metadata",
        "title",
        &Locator::at(doc, 0),
        &format!("{} {}", doc.title, doc.authors),
    )
    .await
}
pub(super) async fn part(tx: &Tx, owner: &str, doc: &Document, n: u32, body: &str) -> Result<()> {
    index(
        tx,
        owner,
        &doc.id,
        "part",
        &n.to_string(),
        &Locator::at(doc, n),
        body,
    )
    .await
}
#[derive(Deserialize)]
pub(super) struct SearchQuery {
    q: String,
    doc: Option<String>,
    #[serde(default)]
    offset: u32,
}

fn excerpt(body: &str, query: &str) -> String {
    let start = body
        .find(query.trim())
        .map_or(0, |byte| body[..byte].chars().count().saturating_sub(48));
    let mut chars = body.chars().skip(start);
    let mut snippet = String::new();
    if start > 0 {
        snippet.push('…');
    }
    snippet.extend(chars.by_ref().take(180));
    if chars.next().is_some() {
        snippet.push('…');
    }
    snippet
}
pub(super) async fn search(
    user: User,
    State(store): State<Store>,
    Params(q): Params<SearchQuery>,
) -> Result<Json<Vec<SearchHit>>> {
    Ok(Json(
        store
            .search_library(&user.id, &q.q, q.doc.as_deref(), q.offset)
            .await?,
    ))
}

impl Store {
    /// Search the live shelf using the same tokenization and excerpts as the reader.
    pub async fn search_library(
        &self,
        owner: &str,
        query: &str,
        doc: Option<&str>,
        offset: u32,
    ) -> Result<Vec<SearchHit>> {
        if let Some(id) = doc {
            self.document(owner, id).await?;
        }
        let Some(expression) = expression(query)? else {
            return Ok(vec![]);
        };
        let mut hits = sqlx::query_as::<_, SearchHit>(
        "SELECT d.id AS doc_id,d.title,snippet(store_fts,0,'','','…',24) AS quote,e.source,e.locator
         FROM store_fts JOIN search_entries e ON e.rowid=store_fts.rowid
         JOIN documents d ON d.id=e.doc_id AND d.user_id=e.user_id
         WHERE store_fts MATCH ? AND e.user_id=? AND d.deleted_at IS NULL AND (? IS NULL OR d.id=?)
         ORDER BY bm25(store_fts),d.id,e.rowid LIMIT 100 OFFSET ?",
    )
    .bind(expression)
    .bind(owner)
    .bind(doc)
    .bind(doc)
    .bind(offset)
    .fetch_all(self.pool())
    .await?;
        for hit in &mut hits {
            hit.quote = excerpt(&hit.quote, query);
        }
        Ok(hits)
    }
}

impl Store {
    /// Retrieve only the current owner's indexed book text for the opt-in reading assistant.
    pub async fn assistant_excerpts(
        &self,
        owner: &str,
        doc: &str,
        query: &str,
    ) -> Result<Vec<(u32, String)>> {
        let mut terms: Vec<_> = words(query)
            .filter(|word| word.len() <= 96)
            .take(24)
            .collect();
        terms.sort_unstable();
        terms.dedup();
        let rules = terms
            .into_iter()
            .map(expression)
            .collect::<Result<Vec<_>>>()?;
        let expression = rules.into_iter().flatten().collect::<Vec<_>>().join(" OR ");
        if expression.is_empty() {
            return Ok(vec![]);
        }
        Ok(sqlx::query_as(
            "SELECT CAST(e.entry_id AS INTEGER), snippet(store_fts,0,'','','…',85)
             FROM store_fts JOIN search_entries e ON e.rowid=store_fts.rowid
             JOIN documents d ON d.id=e.doc_id AND d.user_id=e.user_id
             WHERE store_fts MATCH ? AND e.user_id=? AND e.doc_id=? AND e.source='part' AND d.deleted_at IS NULL
             ORDER BY bm25(store_fts),e.rowid LIMIT 12")
            .bind(expression).bind(owner).bind(doc).fetch_all(self.pool()).await?)
    }
}
