use crate::{
    Services,
    files::{self, Upload},
    shelf_assets,
};
use axum::{
    Extension, Json, Router,
    extract::{Path as Route, Query, Request, State, rejection::JsonRejection},
    http::{HeaderMap, StatusCode, header},
    response::{IntoResponse, Response},
    routing::{delete, get, post},
};
use rd_store::{ApiError, Document, NewDocument, Store, User};
use serde::Deserialize;
use serde_json::{Value, json};
use std::path::{Component, Path, PathBuf};

pub fn router(max_body: usize) -> Router<Store> {
    Router::new()
        .route(
            "/docs",
            post(upload).layer(axum::extract::DefaultBodyLimit::max(max_body)),
        )
        .route(
            "/trash",
            delete(purge).layer(axum::extract::DefaultBodyLimit::max(2 * 1024 * 1024)),
        )
        .route("/docs/{id}/file", get(original))
        .route("/docs/{id}/annotated.pdf", get(annotated_pdf))
        .route("/docs/{id}/cover", get(cover))
        .route("/docs/{id}/toc", get(toc))
        .route("/docs/{id}/sections", get(section_batch))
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
    let input = Upload::receive(
        &store.root().join("staging"),
        q.name,
        req,
        svc.max_book_bytes,
    )
    .await?;
    Ok(Json(import(&store, &svc, &user.id, input).await?))
}
pub(crate) async fn import(
    store: &Store,
    svc: &Services,
    owner: &str,
    input: Upload,
) -> Result<Document, ApiError> {
    import_with_origin(store, svc, owner, input, None).await
}

pub(crate) async fn import_with_origin(
    store: &Store,
    svc: &Services,
    owner: &str,
    input: Upload,
    origin: Option<&rd_store::RemoteImport>,
) -> Result<Document, ApiError> {
    let slot = svc.batch_permit().await?;
    let root = store.root().to_path_buf();
    let size = input.size;
    let max_size = svc.max_book_bytes as u64;
    let hash = input.hash.clone();
    // Serialize writers of the same content across processes. A fixed set of shard locks
    // also lets a rejected import remove its unreferenced files without racing a new owner.
    let fallback = Path::new(&input.name)
        .file_stem()
        .unwrap_or_default()
        .to_string_lossy()
        .into_owned();
    let (p, needs_ocr, lock, _slot) =
        tokio::task::spawn_blocking(move || -> Result<_, ApiError> {
            let lock =
                shelf_assets::content_lock(&root, &input.hash).map_err(ApiError::internal)?;
            let blob = root.join("blobs").join(&input.hash);
            let dir = root.join("parsed").join(&input.hash);
            let book = if dir.is_dir() {
                shelf_assets::read_publication(&dir)?
            } else {
                let stage =
                    tempfile::tempdir_in(root.join("staging")).map_err(ApiError::internal)?;
                // Shared metadata may derive from the bytes, never from a previous owner's filename.
                let neutral = format!(
                    "{}.{}",
                    input.hash,
                    Path::new(&input.name)
                        .extension()
                        .and_then(|s| s.to_str())
                        .unwrap_or("")
                );
                let mut p = rd_format::inspect_with_limit(
                    &neutral,
                    input.file.path(),
                    stage.path(),
                    max_size,
                )
                .map_err(|e| ApiError::bad(&e.to_string()))?;
                if p.title == input.hash {
                    p.title.clear();
                }
                shelf_assets::write_publication(stage.path(), &mut p)?;
                std::fs::rename(stage.path(), &dir).map_err(ApiError::internal)?;
                p
            };
            files::persist(input.file, &blob).map_err(ApiError::internal)?;
            let needs_ocr = book.kind == "fixed" && book.parts.iter().all(|s| s.trim().is_empty());
            Ok((book, needs_ocr, lock, slot))
        })
        .await
        .map_err(ApiError::internal)??;
    let title = if p.title.is_empty() {
        fallback
    } else {
        p.title
    };
    let saved = store
        .import_with_origin(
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
            origin,
        )
        .await;
    drop(lock);
    let doc = match saved {
        Ok(doc) => doc,
        Err(error) => {
            reclaim(store, hash).await;
            return Err(error);
        }
    };
    if doc.hash != hash {
        // A concurrent retry already committed this request ID against a different upstream revision.
        reclaim(store, hash).await;
        return Ok(doc);
    }
    if needs_ocr && crate::jobs::has_ocr() {
        crate::jobs::enqueue(store, owner, &doc.id, None, "eng").await?;
    }
    store.notify(owner, "doc.ready", json!({"id":doc.id}));
    Ok(doc)
}
#[derive(Deserialize)]
struct TrashSelection {
    doc_ids: Vec<String>,
}

async fn purge(
    user: User,
    State(store): State<Store>,
    selection: Result<Json<TrashSelection>, JsonRejection>,
) -> Result<StatusCode, ApiError> {
    let Json(selection) = selection?;
    let hashes = store.purge_trash(&user.id, selection.doc_ids).await?;
    for hash in hashes {
        reclaim(&store, hash).await;
    }
    Ok(StatusCode::NO_CONTENT)
}

// Keep the shard locked from the reference check through both filesystem operations.
// A concurrent import of the same content takes this lock before publishing its files.
async fn reclaim(store: &Store, hash: String) {
    let store = store.clone();
    let result = tokio::task::spawn_blocking(move || -> Result<(), ApiError> {
        // Old databases can predate the hash validation in Store::import.
        if hash.len() != 64 || !hash.bytes().all(|b| b.is_ascii_hexdigit()) {
            return Ok(());
        }
        let _lock = shelf_assets::content_lock(store.root(), &hash).map_err(ApiError::internal)?;
        let referenced = tokio::runtime::Handle::current().block_on(
            sqlx::query_scalar::<_, bool>("SELECT EXISTS(SELECT 1 FROM documents WHERE hash=?)")
                .bind(&hash)
                .fetch_one(store.pool()),
        )?;
        if !referenced {
            for result in [
                std::fs::remove_file(store.root().join("blobs").join(&hash)),
                std::fs::remove_dir_all(store.root().join("parsed").join(&hash)),
            ] {
                if let Err(error) = result
                    && error.kind() != std::io::ErrorKind::NotFound
                {
                    return Err(ApiError::internal(error));
                }
            }
        }
        Ok(())
    })
    .await
    .map_err(ApiError::internal)
    .and_then(|result| result);
    if let Err(error) = result {
        // The library transaction already finished. Keep its original outcome.
        tracing::warn!(%error, "reclaiming unreferenced publication");
    }
}

pub(crate) fn paths(store: &Store, doc: &Document) -> (PathBuf, PathBuf) {
    (
        store.root().join("blobs").join(&doc.hash),
        store.root().join("parsed").join(&doc.hash),
    )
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
            let (fill, ink) = match annotation.color.as_str() {
                "green" => ([0.55, 0.81, 0.57], [0.19, 0.45, 0.30]),
                "blue" => ([0.54, 0.76, 0.91], [0.18, 0.41, 0.60]),
                "rose" => ([0.91, 0.57, 0.64], [0.65, 0.30, 0.40]),
                _ => ([0.98, 0.83, 0.40], [0.55, 0.38, 0.08]),
            };
            use rd_format::PdfMarkStyle;
            use rd_store::AnnotationStyle;
            let style = match annotation.style {
                AnnotationStyle::Highlight => PdfMarkStyle::Highlight,
                AnnotationStyle::Solid => PdfMarkStyle::Underline,
                AnnotationStyle::Dashed => PdfMarkStyle::Dashed,
                AnnotationStyle::Double => PdfMarkStyle::Double,
                AnnotationStyle::Wavy => PdfMarkStyle::Squiggly,
                AnnotationStyle::Strikeout => PdfMarkStyle::Strikeout,
                AnnotationStyle::Rectangle => PdfMarkStyle::Rectangle,
                AnnotationStyle::Line => PdfMarkStyle::Line,
                AnnotationStyle::Arrow => PdfMarkStyle::Arrow,
                AnnotationStyle::Sticky => PdfMarkStyle::Sticky,
            };
            Some(rd_format::PdfMark {
                page,
                points: annotation.locator_start.points.map(|p| p.map(|v| v as f32)),
                rect: rect.map(|n| n as f32),
                lines: annotation
                    .locator_start
                    .rects
                    .into_iter()
                    .filter(|r| r[0] < r[2] && r[1] < r[3])
                    .map(|r| r.map(|n| n as f32))
                    .collect(),
                style,
                color: if style == PdfMarkStyle::Highlight {
                    fill
                } else {
                    ink
                },
                quote: annotation.quote,
                note: annotation.note,
            })
        })
        .collect::<Vec<_>>();
    let original = paths(&store, &doc).0;
    let slot = svc.batch_permit().await?;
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
    Extension(svc): Extension<Services>,
    Route(id): Route<String>,
) -> Result<Json<Vec<rd_format::TocEntry>>, ApiError> {
    let doc = store.document(&user.id, &id).await?;
    let index = shelf_assets::open(&store, &svc, &doc).await?;
    Ok(Json(shelf_assets::toc(&index).await?))
}
async fn cover(
    user: User,
    State(store): State<Store>,
    Extension(svc): Extension<Services>,
    Route(id): Route<String>,
    headers: HeaderMap,
) -> Result<Response, ApiError> {
    let doc = store.document(&user.id, &id).await?;
    let index = shelf_assets::open(&store, &svc, &doc).await?;
    if let Some(path) = shelf_assets::cover(&index).await? {
        return files::serve(path, "image/webp", headers).await;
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
#[derive(Deserialize)]
struct SectionStart {
    start: u32,
}

#[derive(serde::Serialize)]
struct SectionBatch {
    hash: String,
    sections: Vec<String>,
}

async fn section_batch(
    user: User,
    State(store): State<Store>,
    Route(id): Route<String>,
    Query(SectionStart { start }): Query<SectionStart>,
) -> Result<Json<SectionBatch>, ApiError> {
    let doc = store.document(&user.id, &id).await?;
    check_page(&doc, start)?;
    let (_, dir) = paths(&store, &doc);
    let sections = tokio::task::spawn_blocking(move || rd_format::section_batch(&dir, start))
        .await
        .map_err(ApiError::internal)?
        .map_err(|_| ApiError::missing())?;
    Ok(Json(SectionBatch {
        hash: doc.hash,
        sections,
    }))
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
    let slot = svc.render_permit().await?;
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
    let slot = svc.render_permit().await?;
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
    if doc.kind == "fixed" && crate::http_cache::matches(&headers, &etag) {
        return Ok((axum::http::StatusCode::NOT_MODIFIED, [(header::ETAG, etag)]).into_response());
    }
    let (original, dir) = paths(&store, &doc);
    let night = theme == "night";
    let paper = theme == "paper";
    let page = svc
        .cache
        .page(&svc, &key, move || {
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
            Ok(bytes)
        })
        .await?;
    page.response(fmt.to_mime_type(), &etag, &headers).await
}
