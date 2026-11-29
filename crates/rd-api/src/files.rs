use axum::{
    body::Body,
    extract::{FromRequest, Multipart, Request},
    http::{HeaderMap, HeaderValue, header},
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
    headers: HeaderMap,
) -> Result<Response, ApiError> {
    let mut request = Request::new(Body::empty());
    *request.headers_mut() = headers;
    let mut response = ServeFile::new(path)
        .oneshot(request)
        .await
        .map_err(ApiError::internal)?
        .into_response();
    response.headers_mut().insert(
        header::CONTENT_TYPE,
        HeaderValue::from_str(mime).map_err(ApiError::internal)?,
    );
    response.headers_mut().insert(
        header::CACHE_CONTROL,
        HeaderValue::from_static("private, no-cache"),
    );
    response.headers_mut().insert(
        header::CONTENT_SECURITY_POLICY,
        HeaderValue::from_static("sandbox; default-src 'none'"),
    );
    Ok(response)
}
pub(crate) fn mime(format: &str) -> &'static str {
    match format {
        "pdf" => "application/pdf",
        "epub" => "application/epub+zip",
        "txt" => "text/plain; charset=utf-8",
        "md" | "markdown" => "text/markdown; charset=utf-8",
        "png" => "image/png",
        "jpg" | "jpeg" => "image/jpeg",
        "webp" => "image/webp",
        "cbz" => "application/vnd.comicbook+zip",
        "fb2" => "application/xml",
        _ => "application/octet-stream",
    }
}
