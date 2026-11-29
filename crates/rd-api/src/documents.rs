use crate::{
    MAX_BOOK_BYTES, Services,
    files::{self, Upload},
};
use axum::{
    Extension, Json, Router,
    extract::{Path as Route, Query, Request, State},
    http::{HeaderMap, HeaderValue, header},
    response::{IntoResponse, Response},
    routing::{get, post},
};
use rd_format::Publication;
use rd_store::{ApiError, Document, NewDocument, Store, User};
use serde::Deserialize;
use serde_json::{Value, json};
use std::{
    io::Write,
    path::{Component, Path, PathBuf},
};
use tempfile::NamedTempFile;

pub fn router() -> Router<Store> {
    Router::new()
        .route("/docs", post(upload))
        .route("/samples", post(samples))
        .route("/docs/{id}/file", get(original))
        .route("/docs/{id}/annotated.pdf", get(annotated_pdf))
        .route("/docs/{id}/cover", get(cover))
        .route("/docs/{id}/toc", get(toc))
        .route("/docs/{id}/sections/{index}", get(section))
        .route("/docs/{id}/resources/{*name}", get(resource))
        .route("/docs/{id}/pages/{index}/text", get(text))
        .route(
            "/docs/{id}/pages/{index}/layout",
            get(page_layout)
                .post(preview_layout)
                .layer(axum::extract::DefaultBodyLimit::max(1024 * 1024)),
        )
        .route("/docs/{id}/pages/{index}/img", get(page))
}
#[derive(Deserialize)]
pub(crate) struct Filename {
    pub name: Option<String>,
}

async fn upload(
    user: User,
    State(store): State<Store>,
    Extension(svc): Extension<Services>,
    Query(q): Query<Filename>,
    req: Request,
) -> Result<Json<Document>, ApiError> {
    let input = Upload::receive(&store.root().join("staging"), q.name, req, MAX_BOOK_BYTES).await?;
    Ok(Json(import(&store, &svc, &user.id, input).await?))
}
pub(crate) async fn import(
    store: &Store,
    svc: &Services,
    owner: &str,
    input: Upload,
) -> Result<Document, ApiError> {
    let _slot = svc.workers.acquire().await.map_err(ApiError::internal)?;
    let root = store.root().to_path_buf();
    let size = input.size;
    let hash = input.hash.clone();
    // Serialize writers of the same content across processes. A fixed set of shard locks
    // also lets a rejected import remove its unreferenced files without racing a new owner.
    let fallback = Path::new(&input.name)
        .file_stem()
        .unwrap_or_default()
        .to_string_lossy()
        .into_owned();
    let (p, needs_ocr, lock) = tokio::task::spawn_blocking(move || -> Result<_, ApiError> {
        let lock = std::fs::OpenOptions::new()
            .create(true)
            .truncate(false)
            .read(true)
            .write(true)
            .open(root.join("locks").join(&input.hash[..2]))
            .map_err(ApiError::internal)?;
        fs2::FileExt::lock_exclusive(&lock).map_err(ApiError::internal)?;
        let blob = root.join("blobs").join(&input.hash);
        let dir = root.join("parsed").join(&input.hash);
        let book = if dir.is_dir() {
            read_index(&dir)?
        } else {
            let stage = tempfile::tempdir_in(root.join("staging")).map_err(ApiError::internal)?;
            // Shared metadata may derive from the bytes, never from a previous owner's filename.
            let neutral = format!(
                "{}.{}",
                input.hash,
                Path::new(&input.name)
                    .extension()
                    .and_then(|s| s.to_str())
                    .unwrap_or("")
            );
            let mut p = rd_format::inspect(&neutral, input.file.path(), stage.path())
                .map_err(|e| ApiError::bad(&e.to_string()))?;
            if p.title == input.hash {
                p.title.clear();
            }
            let manifest = std::fs::File::create(stage.path().join("publication.json"))
                .map_err(ApiError::internal)?;
            serde_json::to_writer(&manifest, &p).map_err(ApiError::internal)?;
            manifest.sync_all().map_err(ApiError::internal)?;
            // Windows requires all children of a directory to be closed before renaming it.
            drop(manifest);
            std::fs::rename(stage.path(), &dir).map_err(ApiError::internal)?;
            p
        };
        files::persist(input.file, &blob).map_err(ApiError::internal)?;
        let needs_ocr = book.kind == "fixed" && book.parts.iter().all(|s| s.trim().is_empty());
        Ok((book, needs_ocr, lock))
    })
    .await
    .map_err(ApiError::internal)??;
    let title = if p.title.is_empty() {
        fallback
    } else {
        p.title
    };
    let saved = store
        .import(
            owner,
            NewDocument {
                hash: hash.clone(),
                title,
                authors: p.authors,
                lang: p.lang,
                format: p.format,
                kind: p.kind,
                pages: p.pages,
                size,
                parts: p.parts,
            },
        )
        .await;
    if saved.is_err() {
        let referenced: Option<i32> =
            sqlx::query_scalar("SELECT 1 FROM documents WHERE hash=? LIMIT 1")
                .bind(&hash)
                .fetch_optional(store.pool())
                .await?;
        if referenced.is_none() {
            let _ = tokio::fs::remove_file(store.root().join("blobs").join(&hash)).await;
            let _ = tokio::fs::remove_dir_all(store.root().join("parsed").join(&hash)).await;
        }
    }
    drop(lock);
    let doc = saved?;
    if needs_ocr && crate::jobs::has_ocr() {
        crate::jobs::enqueue(store, owner, &doc.id, None, "eng").await?;
    }
    svc.notify(owner, "doc.ready", json!({"id":doc.id}));
    Ok(doc)
}
fn read_index(dir: &Path) -> Result<Publication, ApiError> {
    serde_json::from_reader(std::io::BufReader::new(
        std::fs::File::open(dir.join("publication.json")).map_err(ApiError::internal)?,
    ))
    .map_err(ApiError::internal)
}
pub(crate) fn paths(store: &Store, doc: &Document) -> (PathBuf, PathBuf) {
    (
        store.root().join("blobs").join(&doc.hash),
        store.root().join("parsed").join(&doc.hash),
    )
}
async fn samples(
    user: User,
    State(store): State<Store>,
    Extension(svc): Extension<Services>,
) -> Result<Json<Vec<Document>>, ApiError> {
    let examples: &[(&str, &[u8])] = &[
        (
            "On Keeping Field Notes.epub",
            include_bytes!("../../../web/samples/field-notes.epub"),
        ),
        (
            "潮间带手记.epub",
            include_bytes!("../../../web/samples/tides.epub"),
        ),
        (
            "A Lunar Almanac.epub",
            include_bytes!("../../../web/samples/moon.epub"),
        ),
    ];
    let mut docs = Vec::new();
    for (name, bytes) in examples {
        let mut file =
            NamedTempFile::new_in(store.root().join("staging")).map_err(ApiError::internal)?;
        file.write_all(bytes).map_err(ApiError::internal)?;
        let hash = blake3::hash(bytes).to_hex().to_string();
        let input = Upload {
            name: name.to_string(),
            file,
            hash,
            size: bytes.len() as i64,
        };
        docs.push(import(&store, &svc, &user.id, input).await?);
    }
    Ok(Json(docs))
}
async fn original(
    user: User,
    State(store): State<Store>,
    Route(id): Route<String>,
    headers: HeaderMap,
) -> Result<Response, ApiError> {
    let doc = store.document(&user.id, &id).await?;
    files::serve(paths(&store, &doc).0, files::mime(&doc.format), headers).await
}

async fn annotated_pdf(
    user: User,
    State(store): State<Store>,
    Extension(svc): Extension<Services>,
    Route(id): Route<String>,
) -> Result<Response, ApiError> {
    let doc = store.document(&user.id, &id).await?;
    if doc.format != "pdf" {
        return Err(ApiError::bad("an original PDF is required"));
    }
    let marks = store
        .book_annotations(&user.id, &id)
        .await?
        .into_iter()
        .filter_map(|annotation| {
            let rd_store::Position::Fixed { page } = annotation.locator_start.position else {
                return None;
            };
            let rect = annotation.locator_start.rect?;
            if matches!(annotation.kind, rd_store::AnnotationKind::Bookmark)
                || rect[2] <= rect[0]
                || rect[3] <= rect[1]
            {
                return None;
            }
            let color = match annotation.color.as_str() {
                "green" => [0.55, 0.81, 0.57],
                "blue" => [0.54, 0.76, 0.91],
                "rose" => [0.91, 0.57, 0.64],
                _ => [0.98, 0.83, 0.40],
            };
            Some(rd_format::PdfMark {
                page,
                rect: rect.map(|n| n as f32),
                color,
                quote: annotation.quote,
                note: annotation.note,
            })
        })
        .collect::<Vec<_>>();
    let original = paths(&store, &doc).0;
    let slot = svc
        .workers
        .acquire_owned()
        .await
        .map_err(ApiError::internal)?;
    let pdf = tokio::task::spawn_blocking(move || {
        let _slot = slot;
        rd_format::annotated_pdf(&original, &marks)
    })
    .await
    .map_err(ApiError::internal)?
    .map_err(|e| ApiError::bad(&e.to_string()))?;
    Ok((
        [
            (header::CONTENT_TYPE, "application/pdf"),
            (header::CACHE_CONTROL, "private, no-store"),
        ],
        pdf,
    )
        .into_response())
}
async fn toc(
    user: User,
    State(store): State<Store>,
    Route(id): Route<String>,
) -> Result<Json<Value>, ApiError> {
    let doc = store.document(&user.id, &id).await?;
    let (_, dir) = paths(&store, &doc);
    let items = tokio::task::spawn_blocking(move || read_index(&dir).map(|p| p.toc))
        .await
        .map_err(ApiError::internal)??;
    Ok(Json(json!(items)))
}
async fn cover(
    user: User,
    State(store): State<Store>,
    Route(id): Route<String>,
    headers: HeaderMap,
) -> Result<Response, ApiError> {
    let doc = store.document(&user.id, &id).await?;
    let (_, dir) = paths(&store, &doc);
    let cover = tokio::task::spawn_blocking(move || {
        read_index(&dir).map(|p| p.cover.map(|name| dir.join(name)))
    })
    .await
    .map_err(ApiError::internal)??;
    if let Some(path) = cover {
        let mime = mime_guess::from_path(&path).first_or_octet_stream();
        return files::serve(path, mime.essence_str(), headers).await;
    }
    let initials = doc
        .title
        .chars()
        .find(|ch| ch.is_alphanumeric())
        .unwrap_or('L');
    let colors = ["#214944", "#334469", "#623e4b", "#584933"];
    let shade = colors[doc.hash.as_bytes().first().copied().unwrap_or(0) as usize % colors.len()];
    let svg = format!(
        r#"<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 240 340"><rect width="240" height="340" fill="{shade}"/><rect x="12" width="2" height="340" fill="white" opacity=".18"/><text x="126" y="202" text-anchor="middle" fill="white" font-family="serif" font-size="104">{initials}</text></svg>"#
    );
    Ok(([(header::CONTENT_TYPE, "image/svg+xml")], svg).into_response())
}
async fn section(
    user: User,
    State(store): State<Store>,
    Route((id, n)): Route<(String, u32)>,
) -> Result<Response, ApiError> {
    let doc = store.document(&user.id, &id).await?;
    check_page(&doc, n)?;
    let (_, dir) = paths(&store, &doc);
    let html = tokio::task::spawn_blocking(move || rd_format::section(&dir, n))
        .await
        .map_err(ApiError::internal)?
        .map_err(|_| ApiError::missing())?;
    Ok(([(header::CONTENT_TYPE,"text/html; charset=utf-8"),(header::CONTENT_SECURITY_POLICY,"sandbox; default-src 'none'; img-src 'self' data:; font-src 'self'; style-src 'self' 'unsafe-inline'")],html).into_response())
}
async fn resource(
    user: User,
    State(store): State<Store>,
    Route((id, name)): Route<(String, String)>,
    headers: HeaderMap,
) -> Result<Response, ApiError> {
    let doc = store.document(&user.id, &id).await?;
    if name.contains('\\')
        || Path::new(&name)
            .components()
            .any(|c| !matches!(c, Component::Normal(_)))
    {
        return Err(ApiError::missing());
    }
    let mime = mime_guess::from_path(&name).first_or_octet_stream();
    files::serve(
        paths(&store, &doc).1.join("resources").join(name),
        mime.essence_str(),
        headers,
    )
    .await
}
pub(crate) fn check_page(doc: &Document, n: u32) -> Result<(), ApiError> {
    if n >= doc.pages {
        return Err(ApiError::missing());
    }
    Ok(())
}
async fn text(
    user: User,
    State(store): State<Store>,
    Route((id, n)): Route<(String, u32)>,
) -> Result<Json<Value>, ApiError> {
    let doc = store.document(&user.id, &id).await?;
    check_page(&doc, n)?;
    let (_, dir) = paths(&store, &doc);
    let items = tokio::task::spawn_blocking(move || rd_format::page_text(&dir, n))
        .await
        .map_err(ApiError::internal)?
        .map_err(|e| ApiError::bad(&e.to_string()))?;
    Ok(Json(json!(items)))
}
async fn page_layout(
    user: User,
    State(store): State<Store>,
    Extension(svc): Extension<Services>,
    Route((id, n)): Route<(String, u32)>,
) -> Result<Json<rd_format::PageLayout>, ApiError> {
    let doc = store.document(&user.id, &id).await?;
    check_page(&doc, n)?;
    let (original, dir) = paths(&store, &doc);
    let slot = svc
        .workers
        .acquire_owned()
        .await
        .map_err(ApiError::internal)?;
    tokio::task::spawn_blocking(move || {
        let _slot = slot;
        rd_format::page_layout(&original, &dir, n)
            .map(Json)
            .map_err(|e| ApiError::bad(&e.to_string()))
    })
    .await
    .map_err(ApiError::internal)?
}

async fn preview_layout(
    user: User,
    State(store): State<Store>,
    Extension(svc): Extension<Services>,
    Route((id, n)): Route<(String, u32)>,
    preview: axum::body::Bytes,
) -> Result<Json<rd_format::PageLayout>, ApiError> {
    let doc = store.document(&user.id, &id).await?;
    check_page(&doc, n)?;
    let slot = svc
        .workers
        .acquire_owned()
        .await
        .map_err(ApiError::internal)?;
    tokio::task::spawn_blocking(move || {
        let _slot = slot;
        rd_format::PageLayout::from_png(&preview)
            .map(Json)
            .map_err(|e| ApiError::bad(&e.to_string()))
    })
    .await
    .map_err(ApiError::internal)?
}

#[derive(Deserialize, Default)]
struct RenderOptions {
    scale: Option<f32>,
    fmt: Option<String>,
    theme: Option<String>,
    crop: Option<String>,
}
async fn page(
    user: User,
    State(store): State<Store>,
    Extension(svc): Extension<Services>,
    Route((id, n)): Route<(String, u32)>,
    Query(q): Query<RenderOptions>,
    headers: HeaderMap,
) -> Result<Response, ApiError> {
    let doc = store.document(&user.id, &id).await?;
    check_page(&doc, n)?;
    let scale = q.scale.unwrap_or(1.0);
    if !scale.is_finite() || !(0.25..=3.0).contains(&scale) {
        return Err(ApiError::bad("scale must be between 0.25 and 3"));
    }
    let scale = (scale * 4.0).round() / 4.0;
    let fmt = match q.fmt.as_deref().unwrap_or("png") {
        "png" => image::ImageFormat::Png,
        "jpg" | "jpeg" => image::ImageFormat::Jpeg,
        "webp" => image::ImageFormat::WebP,
        _ => return Err(ApiError::bad("unknown image format")),
    };
    let theme = q.theme.as_deref().unwrap_or("day");
    if !["day", "night", "paper"].contains(&theme) {
        return Err(ApiError::bad("unknown theme"));
    }
    let crop = q.crop.as_deref().unwrap_or("none");
    let rect = if crop == "none" {
        None
    } else {
        let v = crop
            .split(',')
            .map(str::parse::<f32>)
            .collect::<Result<Vec<_>, _>>()
            .map_err(|_| ApiError::bad("invalid crop rectangle"))?;
        if v.len() != 4
            || v.iter().any(|n| !(0.0..=1.0).contains(n))
            || v[2] <= v[0]
            || v[3] <= v[1]
        {
            return Err(ApiError::bad("invalid crop rectangle"));
        }
        Some(v)
    };
    let key =
        blake3::hash(format!("v1:{}:{n}:{scale}:{fmt:?}:{theme}:{crop}", doc.hash).as_bytes())
            .to_hex()
            .to_string();
    let etag = format!("\"{key}\"");
    if headers
        .get(header::IF_NONE_MATCH)
        .and_then(|h| h.to_str().ok())
        == Some(&etag)
    {
        return Ok((axum::http::StatusCode::NOT_MODIFIED, [(header::ETAG, etag)]).into_response());
    }
    let (original, dir) = paths(&store, &doc);
    let cache = store.root().join("cache");
    let counters = svc.counters.clone();
    let night = theme == "night";
    let paper = theme == "paper";
    let slot = svc
        .workers
        .clone()
        .acquire_owned()
        .await
        .map_err(ApiError::internal)?;
    let bytes = tokio::task::spawn_blocking(move || -> Result<Vec<u8>, ApiError> {
        let _slot = slot;
        let file = cache.join(key);
        if let Ok(bytes) = std::fs::read(&file) {
            counters
                .hits
                .fetch_add(1, std::sync::atomic::Ordering::Relaxed);
            if let Ok(f) = std::fs::File::open(&file) {
                let _ = f.set_modified(std::time::SystemTime::now());
            }
            return Ok(bytes);
        }
        counters
            .misses
            .fetch_add(1, std::sync::atomic::Ordering::Relaxed);
        let start = std::time::Instant::now();
        let mut bytes = rd_format::render(&original, &dir, n, scale)
            .map_err(|e| ApiError::bad(&e.to_string()))?;
        if night || paper || rect.is_some() || fmt != image::ImageFormat::Png {
            let mut img = image::load_from_memory(&bytes).map_err(ApiError::internal)?;
            if let Some(r) = rect {
                let w = img.width() as f32;
                let h = img.height() as f32;
                img = img.crop_imm(
                    (r[0] * w) as u32,
                    (r[1] * h) as u32,
                    ((r[2] - r[0]) * w).max(1.) as u32,
                    ((r[3] - r[1]) * h).max(1.) as u32,
                );
            }
            if night {
                img.invert()
            }
            if paper {
                let mut rgb = img.into_rgb8();
                for p in rgb.pixels_mut() {
                    p[1] = (u16::from(p[1]) * 247 / 255) as u8;
                    p[2] = (u16::from(p[2]) * 222 / 255) as u8;
                }
                img = rgb.into();
            }
            let mut out = std::io::Cursor::new(Vec::new());
            img.write_to(&mut out, fmt).map_err(ApiError::internal)?;
            bytes = out.into_inner();
        }
        counters.render_micros.fetch_add(
            start.elapsed().as_micros() as u64,
            std::sync::atomic::Ordering::Relaxed,
        );
        counters
            .renders
            .fetch_add(1, std::sync::atomic::Ordering::Relaxed);
        if svc.cache_bytes >= bytes.len() as u64 {
            let mut temp = NamedTempFile::new_in(&cache).map_err(ApiError::internal)?;
            temp.write_all(&bytes).map_err(ApiError::internal)?;
            files::persist(temp, &file).map_err(ApiError::internal)?;
            trim_cache(&cache, svc.cache_bytes);
        }
        Ok(bytes)
    })
    .await
    .map_err(ApiError::internal)??;
    let mut response = (
        [
            (header::CONTENT_TYPE, fmt.to_mime_type()),
            (header::CACHE_CONTROL, "private, no-cache"),
        ],
        bytes,
    )
        .into_response();
    response.headers_mut().insert(
        header::ETAG,
        HeaderValue::from_str(&etag).map_err(ApiError::internal)?,
    );
    Ok(response)
}
fn trim_cache(cache: &Path, limit: u64) {
    let Ok(files) = std::fs::read_dir(cache) else {
        return;
    };
    let mut files = files
        .flatten()
        .filter(|f| f.file_name().len() == 64)
        .filter_map(|f| {
            let m = f.metadata().ok()?;
            Some((m.modified().ok()?, m.len(), f.path()))
        })
        .collect::<Vec<_>>();
    let mut total = files.iter().map(|f| f.1).sum::<u64>();
    if total <= limit {
        return;
    }
    files.sort_unstable_by_key(|f| f.0);
    for (_, size, path) in files {
        if std::fs::remove_file(path).is_ok() {
            total = total.saturating_sub(size)
        }
        if total <= limit {
            break;
        }
    }
}
