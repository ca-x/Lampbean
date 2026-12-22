use crate::http_cache;
use axum::{
    body::Body,
    extract::{FromRequest, Multipart, Request},
    http::{HeaderMap, HeaderValue, StatusCode, header},
    response::{IntoResponse, Response},
};
use rd_store::ApiError;
use std::{
    io,
    path::{Path, PathBuf},
};
use tempfile::NamedTempFile;
use tokio::{fs, io::AsyncWriteExt};
use tower::ServiceExt;
use tower_http::services::ServeFile;

pub(crate) struct Upload {
    pub name: String,
    pub file: NamedTempFile,
    pub hash: String,
    pub size: i64,
}
impl Upload {
    pub async fn receive(
        dir: &Path,
        name: Option<String>,
        req: Request,
        limit: usize,
    ) -> Result<Self, ApiError> {
        let file = NamedTempFile::new_in(dir).map_err(ApiError::internal)?;
        let mut sink = fs::File::from_std(file.reopen().map_err(ApiError::internal)?);
        let mut digest = blake3::Hasher::new();
        let mut size: usize = 0;
        let mut append = |chunk: &[u8]| -> Result<(), ApiError> {
            size = size
                .checked_add(chunk.len())
                .filter(|n| *n <= limit)
                .ok_or_else(|| ApiError::bad("upload exceeds the size limit"))?;
            digest.update(chunk);
            Ok(())
        };
        let name = if req
            .headers()
            .get(header::CONTENT_TYPE)
            .and_then(|v| v.to_str().ok())
            .is_some_and(|v| v.starts_with("multipart/form-data"))
        {
            let mut form = Multipart::from_request(req, &())
                .await
                .map_err(|_| ApiError::bad("invalid multipart upload"))?;
            let mut found = None;
            while let Some(mut field) = form
                .next_field()
                .await
                .map_err(|_| ApiError::bad("incomplete upload"))?
            {
                if field.name() != Some("file") {
                    continue;
                }
                if found.is_some() {
                    return Err(ApiError::bad("upload one file per request"));
                }
                found = Some(field.file_name().unwrap_or("document").to_owned());
                while let Some(chunk) = field
                    .chunk()
                    .await
                    .map_err(|_| ApiError::bad("incomplete file"))?
                {
                    append(&chunk)?;
                    sink.write_all(&chunk).await.map_err(ApiError::internal)?;
                }
            }
            found.ok_or_else(|| ApiError::bad("file field is required"))?
        } else {
            let name = name.ok_or_else(|| ApiError::bad("a filename is required"))?;
            use tokio_stream::StreamExt;
            let mut stream = req.into_body().into_data_stream();
            while let Some(chunk) = stream.next().await {
                let chunk = chunk.map_err(|_| ApiError::bad("incomplete file"))?;
                append(&chunk)?;
                sink.write_all(&chunk).await.map_err(ApiError::internal)?;
            }
            name
        };
        if size == 0 {
            return Err(ApiError::bad("file is empty"));
        }
        sink.sync_all().await.map_err(ApiError::internal)?;
        let name = name
            .rsplit(['/', '\\'])
            .next()
            .unwrap_or("")
            .trim()
            .to_owned();
        if name.is_empty() || name.len() > 512 {
            return Err(ApiError::bad("invalid filename"));
        }
        Ok(Self {
            name,
            file,
            hash: digest.finalize().to_hex().to_string(),
            size: size as i64,
        })
    }
}
pub(crate) fn persist(file: NamedTempFile, path: &Path) -> io::Result<()> {
    match file.persist_noclobber(path) {
        Ok(_) => Ok(()),
        Err(e) if e.error.kind() == io::ErrorKind::AlreadyExists => Ok(()),
        Err(e) => Err(e.error),
    }
}
pub(crate) async fn serve(
    path: PathBuf,
    mime: &str,
    mut headers: HeaderMap,
) -> Result<Response, ApiError> {
    // Originals, extracted resources and single-face fonts are named by the hash
    // of their bytes. Generated thumbnails and font faces have versioned paths.
    let digest = path
        .file_stem()
        .and_then(|s| s.to_str())
        .filter(|s| s.len() == 64 && s.bytes().all(|b| b.is_ascii_hexdigit()));
    let if_range = headers.get(header::IF_RANGE);
    let need_date = if_range
        .is_some_and(|v| !v.as_bytes().starts_with(b"\"") && !v.as_bytes().starts_with(b"W/"));
    let meta = if digest.is_none() || need_date {
        match fs::metadata(&path).await {
            Ok(meta) => Some(meta),
            Err(e) if e.kind() == io::ErrorKind::NotFound => return Err(ApiError::missing()),
            Err(e) => return Err(ApiError::internal(e)),
        }
    } else {
        None
    };
    let etag = match digest {
        Some(hash) => format!("\"{hash}\""),
        None => {
            let meta = meta.as_ref().expect("metadata for derived file");
            let mut hash = blake3::Hasher::new();
            hash.update(path.as_os_str().as_encoded_bytes());
            hash.update(&meta.len().to_le_bytes());
            let modified = meta
                .modified()
                .map_err(ApiError::internal)?
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap_or_default();
            hash.update(&modified.as_nanos().to_le_bytes());
            format!("W/\"{}\"", hash.finalize().to_hex())
        }
    };
    let matched = http_cache::matches(&headers, &etag);
    if headers.contains_key(header::IF_NONE_MATCH) {
        headers.remove(header::IF_MODIFIED_SINCE);
    }
    if matched || if_range_mismatch(&headers, &etag, meta.as_ref()) {
        headers.remove(header::RANGE);
    }

    let mut request = Request::new(Body::empty());
    *request.headers_mut() = headers;
    let mut response = ServeFile::new(path)
        .oneshot(request)
        .await
        .map_err(ApiError::internal)?
        .into_response();
    if response.status().is_success() || response.status() == StatusCode::NOT_MODIFIED {
        response.headers_mut().insert(
            header::ETAG,
            HeaderValue::from_str(&etag).map_err(ApiError::internal)?,
        );
        if matched {
            *response.status_mut() = StatusCode::NOT_MODIFIED;
            *response.body_mut() = Body::empty();
            response.headers_mut().remove(header::CONTENT_LENGTH);
        }
    } else {
        response
            .headers_mut()
            .insert(header::CACHE_CONTROL, HeaderValue::from_static("no-store"));
    }
    response.headers_mut().insert(
        header::CONTENT_TYPE,
        HeaderValue::from_str(mime).map_err(ApiError::internal)?,
    );
    response.headers_mut().insert(
        header::CONTENT_SECURITY_POLICY,
        HeaderValue::from_static("sandbox; default-src 'none'"),
    );
    Ok(response)
}

fn if_range_mismatch(headers: &HeaderMap, etag: &str, meta: Option<&std::fs::Metadata>) -> bool {
    let Some(value) = headers.get(header::IF_RANGE) else {
        return false;
    };
    if value.as_bytes().starts_with(b"\"") {
        return value.as_bytes() != etag.as_bytes();
    }
    let date = value
        .to_str()
        .ok()
        .and_then(|s| httpdate::parse_http_date(s).ok());
    let modified = meta
        .and_then(|m| m.modified().ok())
        .map(httpdate::HttpDate::from);
    date.is_none() || date.map(httpdate::HttpDate::from) != modified
}
pub(crate) fn mime(format: &str) -> &'static str {
    match format {
        "pdf" => "application/pdf",
        "epub" => "application/epub+zip",
        "txt" => "text/plain; charset=utf-8",
        "md.zip" => "application/zip",
        "md" | "markdown" => "text/markdown; charset=utf-8",
        "png" => "image/png",
        "jpg" | "jpeg" => "image/jpeg",
        "webp" => "image/webp",
        "cbz" => "application/vnd.comicbook+zip",
        "fb2" => "application/xml",
        _ => "application/octet-stream",
    }
}
