use serde::{Deserialize, Deserializer, Serialize};
use sqlx::FromRow;

use crate::{ApiError, Result};

#[derive(Debug, Clone, PartialEq, Eq, FromRow, Serialize, Deserialize)]
pub struct User {
    pub id: String,
    pub name: String,
    #[serde(default)]
    pub nickname: String,
    #[serde(default)]
    pub avatar_url: Option<String>,
    pub role: String,
    pub quota_bytes: i64,
    pub tz: String,
    pub locale: String,
    pub disabled: bool,
}

#[derive(Debug, Clone)]
pub struct RemoteImport {
    pub request_id: String,
    pub folder_id: Option<String>,
    pub redownload: bool,
    pub object_id: String,
    pub revision: i64,
    pub activation: i64,
}

#[derive(Debug, Clone)]
pub struct NewDocument {
    pub hash: String,
    pub title: String,
    pub authors: String,
    pub lang: String,
    pub format: String,
    pub kind: String,
    pub pages: u32,
    pub size: i64,
    pub parts: Vec<String>,
}

#[derive(Debug, Clone, PartialEq, FromRow, Serialize, Deserialize, sea_orm::DerivePartialModel)]
#[sea_orm(entity = "crate::entities::store_documents::Entity", from_query_result)]
pub struct Document {
    pub id: String,
    pub hash: String,
    pub title: String,
    pub authors: String,
    pub lang: String,
    pub format: String,
    pub kind: String,
    pub pages: u32,
    pub size: i64,
    pub added_at: i64,
    pub deleted_at: Option<i64>,
    pub percent: f64,
    /// Most recent saved progress or reading session across this owner's devices, in Unix milliseconds.
    #[serde(default)]
    pub last_read_at: Option<i64>,
    pub cover_url: String,
    #[serde(default)]
    pub cloud_downloaded: bool,
    /// Explicit membership in the owner’s reading list, independent of progress.
    #[serde(default)]
    pub read_later: bool,
    /// Direct shelf folder, or the root for an unfiled book.
    #[serde(default)]
    pub folder_id: Option<String>,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub struct DocumentPatch {
    pub title: Option<String>,
    pub authors: Option<String>,
    #[serde(
        default,
        deserialize_with = "nullable",
        skip_serializing_if = "Option::is_none"
    )]
    pub folder_id: Option<Option<String>>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Locator {
    pub v: u8,
    #[serde(flatten)]
    pub position: Position,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub doc_hash: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub rect: Option<[f64; 4]>,
    /// Directed line endpoints, normalized before reader rotation.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub points: Option<[f64; 4]>,
    /// Individual selected text fragments on a fixed page, in display coordinates.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub rects: Vec<[f64; 4]>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub anchor: Option<Anchor>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub cfi: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "lowercase")]
pub enum Position {
    Fixed {
        page: u32,
    },
    Reflow {
        section: u32,
        #[serde(default)]
        para: u32,
        #[serde(default)]
        offset: u32,
    },
}

#[derive(Debug, Clone, PartialEq, Eq, Default, Serialize, Deserialize)]
pub struct Anchor {
    #[serde(default)]
    pub quote: String,
    #[serde(default)]
    pub prefix: String,
    #[serde(default)]
    pub suffix: String,
}

impl Locator {
    pub(crate) fn at(doc: &Document, index: u32) -> Self {
        let position = if doc.kind == "fixed" {
            Position::Fixed { page: index }
        } else {
            Position::Reflow {
                section: index,
                para: 0,
                offset: 0,
            }
        };
        Self {
            v: 1,
            position,
            doc_hash: None,
            rect: None,
            points: None,
            rects: Vec::new(),
            anchor: None,
            cfi: None,
        }
    }
    pub(crate) fn check(&self, doc: &Document) -> Result<()> {
        let index = match self.position {
            Position::Fixed { page } if doc.kind == "fixed" => page,
            Position::Reflow { section, .. } if doc.kind == "reflow" => section,
            _ => return Err(ApiError::bad("locator kind does not match document")),
        };
        if self.v != 1
            || index >= doc.pages
            || self
                .doc_hash
                .as_deref()
                .is_some_and(|h| h.strip_prefix("blake3:").unwrap_or(h) != doc.hash)
        {
            return Err(ApiError::bad(
                "invalid locator version, position or document hash",
            ));
        }
        if self.points.is_some_and(|p| {
            p.iter().any(|v| !(0.0..=1.0).contains(v)) || (p[0] == p[2] && p[1] == p[3])
        }) {
            return Err(ApiError::bad("invalid line endpoints"));
        }
        if self.rects.len() > 1024
            || (!self.rects.is_empty() && !matches!(self.position, Position::Fixed { .. }))
            || self
                .rect
                .iter()
                .chain(&self.rects)
                .any(|r| r.iter().any(|v| !(0.0..=1.0).contains(v)) || r[0] > r[2] || r[1] > r[3])
        {
            return Err(ApiError::bad("invalid normalized rectangle"));
        }
        Ok(())
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum AnnotationKind {
    Highlight,
    Note,
    Bookmark,
}

/// Appearance of a marked passage. Earlier libraries used a filled highlight.
#[derive(Debug, Default, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum AnnotationStyle {
    #[default]
    Highlight,
    Solid,
    Dashed,
    Wavy,
    Double,
    Strikeout,
    Rectangle,
    Arrow,
    Line,
    Sticky,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Annotation {
    pub id: String,
    /// Account that owns the annotation. Recovered from the row key for older libraries.
    #[serde(default)]
    pub author_id: String,
    /// Last committed change, suitable as base_seq for an offline edit.
    #[serde(default)]
    pub seq: i64,
    pub doc_id: String,
    #[serde(rename = "type")]
    pub kind: AnnotationKind,
    pub quote: String,
    pub note: String,
    pub color: String,
    #[serde(default)]
    pub style: AnnotationStyle,
    pub locator_start: Locator,
    pub locator_end: Option<Locator>,
    pub tags: Vec<String>,
    pub device_id: String,
    pub updated_at: i64,
    pub deleted_at: Option<i64>,
    pub conflict_of: Option<String>,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub struct AnnotationPatch {
    pub id: Option<String>,
    #[serde(alias = "seq")]
    pub base_seq: Option<i64>,
    #[serde(rename = "type")]
    pub kind: Option<AnnotationKind>,
    pub quote: Option<String>,
    pub note: Option<String>,
    pub color: Option<String>,
    pub style: Option<AnnotationStyle>,
    pub locator_start: Option<Locator>,
    #[serde(
        default,
        deserialize_with = "nullable",
        skip_serializing_if = "Option::is_none"
    )]
    pub locator_end: Option<Option<Locator>>,
    pub tags: Option<Vec<String>>,
    pub device_id: Option<String>,
}
pub(super) fn nullable<'de, D: Deserializer<'de>, T: Deserialize<'de>>(
    deserializer: D,
) -> std::result::Result<Option<Option<T>>, D::Error> {
    Option::<T>::deserialize(deserializer).map(Some)
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct ProgressInput {
    pub device_id: String,
    pub locator: Locator,
    pub percent: f64,
}
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Progress {
    pub doc_id: String,
    #[serde(flatten)]
    pub position: ProgressInput,
    pub updated_at: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Heartbeat {
    pub doc_id: String,
    pub device_id: String,
    pub active: bool,
    #[serde(default)]
    pub page: Option<u32>,
}

#[derive(Debug, Clone, PartialEq, Eq, FromRow, Serialize, Deserialize)]
pub struct DailyStats {
    pub day: String,
    pub seconds: i64,
}
#[derive(Debug, Clone, PartialEq, Eq, FromRow, Serialize, Deserialize)]
pub struct BookStats {
    pub doc_id: String,
    pub title: String,
    pub seconds: i64,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, FromRow)]
pub struct SearchHit {
    pub doc_id: String,
    pub title: String,
    pub quote: String,
    pub source: String,
    #[sqlx(json)]
    pub locator: Locator,
}
