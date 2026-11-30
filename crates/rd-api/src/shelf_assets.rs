//! Small reading-order metadata and display-size covers derived from immutable publications.
use std::{
    fs::{self, File, OpenOptions},
    io::{BufReader, BufWriter, ErrorKind, Read, Write},
    path::{Component, Path, PathBuf},
};

use rd_format::{Publication, TocEntry};
use rd_store::{ApiError, Document, Store};
use serde::{Deserialize, Serialize};

use crate::Services;

const INDEX_DIR: &str = "shelf-v1";
const MANIFEST: &str = "publication.json";
const SEARCH_TEXT: &str = "search-text.json";
const TOC: &str = "toc.json";
const THUMBNAIL: &str = "cover.webp";

pub(crate) fn content_lock(root: &Path, hash: &str) -> std::io::Result<File> {
    let shard = hash
        .get(..2)
        .filter(|s| s.bytes().all(|c| c.is_ascii_hexdigit()))
        .ok_or_else(|| std::io::Error::new(ErrorKind::InvalidData, "invalid content hash"))?;
    let file = OpenOptions::new()
        .create(true)
        .truncate(false)
        .read(true)
        .write(true)
        .open(root.join("locks").join(shard))?;
    fs2::FileExt::lock_exclusive(&file)?;
    Ok(file)
}

fn write_json(path: &Path, value: &impl Serialize) -> Result<(), ApiError> {
    let mut out = BufWriter::new(File::create(path).map_err(ApiError::internal)?);
    serde_json::to_writer(&mut out, value).map_err(ApiError::internal)?;
    out.flush().map_err(ApiError::internal)?;
    out.get_ref().sync_all().map_err(ApiError::internal)
}

pub(crate) fn write_publication(parsed: &Path, book: &mut Publication) -> Result<(), ApiError> {
    // The caller publishes this private staging directory after every writer has closed.
    // A valid imported book always has at least one text entry, including scanned pages.
    let parts = std::mem::take(&mut book.parts);
    write_json(&parsed.join(SEARCH_TEXT), &parts)?;
    write_json(&parsed.join(MANIFEST), book)?;
    book.parts = parts;
    build(parsed, &book.toc, book.cover.as_deref())
}

pub(crate) fn read_publication(parsed: &Path) -> Result<Publication, ApiError> {
    let manifest = File::open(parsed.join(MANIFEST)).map_err(ApiError::internal)?;
    let mut book: Publication =
        serde_json::from_reader(BufReader::new(manifest)).map_err(ApiError::internal)?;
    // Pre-upgrade manifests have the complete text inline.
    if book.parts.is_empty() {
        let text = File::open(parsed.join(SEARCH_TEXT)).map_err(ApiError::internal)?;
        book.parts = serde_json::from_reader(BufReader::new(text)).map_err(ApiError::internal)?;
    }
    Ok(book)
}

fn build(parsed: &Path, toc: &[TocEntry], cover: Option<&str>) -> Result<(), ApiError> {
    let stage = tempfile::tempdir_in(parsed).map_err(ApiError::internal)?;
    fs::write(
        stage.path().join(TOC),
        serde_json::to_vec(toc).map_err(ApiError::internal)?,
    )
    .map_err(ApiError::internal)?;
    if let Some(name) = cover {
        let path = Path::new(name);
        if name.contains('\\') || !path.components().all(|c| matches!(c, Component::Normal(_))) {
            return Err(ApiError::internal("invalid publication cover path"));
        }
        match rd_format::shelf_thumbnail(&parsed.join(path)) {
            Ok(thumbnail) => {
                fs::write(stage.path().join(THUMBNAIL), thumbnail).map_err(ApiError::internal)?
            }
            // A damaged embedded image can still belong to a readable book with a valid TOC.
            Err(rd_format::FormatError::Invalid(_) | rd_format::FormatError::Limit(_)) => {}
            Err(rd_format::FormatError::Io(e)) if e.kind() == ErrorKind::NotFound => {}
            Err(error) => return Err(ApiError::internal(error)),
        }
    }
    // Readers can see either the complete index and thumbnail or no index at all.
    fs::rename(stage.path(), parsed.join(INDEX_DIR)).map_err(ApiError::internal)
}

#[derive(Deserialize)]
struct LegacyIndex {
    toc: Vec<TocEntry>,
    cover: Option<String>,
}

fn upgrade(parsed: &Path) -> Result<(), ApiError> {
    // Skip the potentially book-length search text. Use serde's slice scanner for
    // usual manifests and a bounded reader for large ones.
    const BUFFER_LIMIT: u64 = 4 * 1024 * 1024;
    let mut file = File::open(parsed.join(MANIFEST)).map_err(ApiError::internal)?;
    let size = file.metadata().map_err(ApiError::internal)?.len();
    let index: LegacyIndex = if size <= BUFFER_LIMIT {
        let mut bytes = Vec::with_capacity(size as usize);
        file.read_to_end(&mut bytes).map_err(ApiError::internal)?;
        serde_json::from_slice(&bytes)
    } else {
        serde_json::from_reader(BufReader::new(file))
    }
    .map_err(ApiError::internal)?;
    build(parsed, &index.toc, index.cover.as_deref())
}

pub(crate) async fn open(
    store: &Store,
    svc: &Services,
    doc: &Document,
) -> Result<PathBuf, ApiError> {
    let root = store.root().to_owned();
    let hash = doc.hash.clone();
    let parsed = root.join("parsed").join(&hash);
    let index = parsed.join(INDEX_DIR);
    if tokio::fs::try_exists(&index)
        .await
        .map_err(ApiError::internal)?
    {
        return Ok(index);
    }
    let permit = svc.render_permit().await?;
    tokio::task::spawn_blocking(move || {
        let _permit = permit;
        let _lock = content_lock(&root, &hash).map_err(ApiError::internal)?;
        if !index.try_exists().map_err(ApiError::internal)? {
            upgrade(&parsed)?;
        }
        Ok(index)
    })
    .await
    .map_err(ApiError::internal)?
}

pub(crate) async fn toc(index: &Path) -> Result<Vec<TocEntry>, ApiError> {
    let bytes = tokio::fs::read(index.join(TOC))
        .await
        .map_err(ApiError::internal)?;
    serde_json::from_slice(&bytes).map_err(ApiError::internal)
}

pub(crate) async fn cover(index: &Path) -> Result<Option<PathBuf>, ApiError> {
    let file = index.join(THUMBNAIL);
    Ok(tokio::fs::try_exists(&file)
        .await
        .map_err(ApiError::internal)?
        .then_some(file))
}
