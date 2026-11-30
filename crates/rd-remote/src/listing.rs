//! Adapt bounded directory metadata pages that OpenDAL 0.59 cannot represent fully.
use std::sync::{
    Arc,
    atomic::{AtomicBool, AtomicUsize, Ordering},
};

use bytes::Buf;
use futures_util::stream;
use http::{Request, Response, StatusCode, header};
use opendal::{
    Buffer, HttpBody, HttpTransport, HttpTransporter, Lister, Operator,
    raw::{Operation, ServiceOperation},
};
use serde::{Deserialize, de::IgnoredAny};
use serde_json::Value;
use url::Url;

use crate::{Error, MAX_ENTRIES};

enum Directory {
    Github,
    OneDrive {
        parent: String,
        first_page: AtomicBool,
    },
}

struct ListTransport {
    inner: HttpTransporter,
    directory: Directory,
    raw_entries: Arc<AtomicUsize>,
}

pub(super) async fn lister(
    operator: &Operator,
    dir: &str,
    raw_entries: &Arc<AtomicUsize>,
) -> opendal::Result<Lister> {
    let path = if dir.is_empty() { "/" } else { dir };
    let directory = match operator.info().scheme() {
        "github" => Directory::Github,
        "onedrive" => Directory::OneDrive {
            parent: if dir.is_empty() {
                "/drive/root:".into()
            } else {
                format!("/drive/root:/{}", dir.trim_end_matches('/'))
            },
            first_page: AtomicBool::new(true),
        },
        _ => return operator.lister(path).await,
    };
    // Pagination URLs can be opaque. Carry the directory selected by this
    // lister across every page without extracting paths from continuation URLs.
    let base = operator.base_context();
    let transport = ListTransport {
        inner: base.http_transport().clone(),
        directory,
        raw_entries: Arc::clone(raw_entries),
    };
    let context = base.with_http_transport(HttpTransporter::new(transport));
    operator.clone().with_context(context).lister(path).await
}

fn listing_error(error: Error) -> opendal::Error {
    opendal::Error::new(
        opendal::ErrorKind::Unexpected,
        "remote directory metadata was incomplete",
    )
    .set_source(error)
}

impl HttpTransport for ListTransport {
    async fn fetch(&self, mut req: Request<Buffer>) -> opendal::Result<Response<HttpBody>> {
        let op = req.extensions().get::<ServiceOperation>().map(|s| s.0);
        let list = req.extensions().get::<Operation>() == Some(&Operation::List)
            && matches!(
                (&self.directory, op),
                (Directory::Github, Some("GetRepositoryContent"))
                    | (Directory::OneDrive { .. }, Some("ListChildren"))
            );
        if !list {
            return self.inner.fetch(req).await;
        }

        if let Directory::OneDrive { first_page, .. } = &self.directory
            && first_page.swap(false, Ordering::Relaxed)
        {
            // Request the discriminating facets on the initial query. The server
            // supplies the complete URL for every later page.
            let mut url =
                Url::parse(&req.uri().to_string()).map_err(|_| listing_error(Error::Transport))?;
            let pairs: Vec<_> = url.query_pairs().into_owned().collect();
            let mut query = url.query_pairs_mut();
            query.clear();
            for (key, value) in pairs {
                if key == "$select" {
                    query.append_pair(&key, &format!("{value},package,remoteItem"));
                } else {
                    query.append_pair(&key, &value);
                }
            }
            drop(query);
            *req.uri_mut() = url
                .as_str()
                .parse()
                .map_err(|_| listing_error(Error::Transport))?;
        }

        // The underlying transport bounds both declared and chunked metadata
        // bodies. Only successful directory pages are consumed by this wrapper.
        let response = self.inner.fetch(req).await?;
        if response.status() != StatusCode::OK {
            return Ok(response);
        }
        let (mut parts, mut body) = response.into_parts();
        let original = body.to_buffer().await?;
        let buffer = match &self.directory {
            Directory::Github => {
                #[derive(Deserialize)]
                struct Contents {
                    entries: Vec<IgnoredAny>,
                }
                let contents: Contents = serde_json::from_reader(original.clone().reader())
                    .map_err(|_| listing_error(Error::Transport))?;
                // GitHub's Contents API caps directory responses at exactly 1,000.
                // Count the raw array before OpenDAL drops entries such as .gitkeep.
                if contents.entries.len() >= 1000 {
                    return Err(listing_error(Error::GithubDirectoryLimit));
                }
                self.count(contents.entries.len())?;
                original
            }
            Directory::OneDrive { parent, .. } => {
                let mut page: Value = serde_json::from_reader(original.reader())
                    .map_err(|_| listing_error(Error::Transport))?;
                let items = page
                    .get_mut("value")
                    .and_then(Value::as_array_mut)
                    .ok_or_else(|| listing_error(Error::Transport))?;
                self.count(items.len())?;
                items.retain(|item| {
                    item["remoteItem"].is_null()
                        && item["package"].is_null()
                        && (item["folder"].is_object()
                            || item["file"].is_object()
                                && item["name"].as_str().is_none_or(crate::is_book))
                });
                for item in items {
                    // Graph children are direct descendants. The canonical path
                    // also handles /drives/{driveId}/root: parent references.
                    let name = item["name"]
                        .as_str()
                        .ok_or_else(|| listing_error(Error::Transport))?;
                    if name.contains('/') || name.is_empty() || matches!(name, "." | "..") {
                        return Err(listing_error(Error::Path));
                    }
                    let reference = item
                        .get_mut("parentReference")
                        .and_then(Value::as_object_mut)
                        .ok_or_else(|| listing_error(Error::Transport))?;
                    reference.insert("path".into(), Value::String(parent.clone()));
                }
                let bytes =
                    serde_json::to_vec(&page).map_err(|_| listing_error(Error::Transport))?;
                let length = bytes.len();
                if length as u64 > crate::transport::MAX_METADATA_BYTES {
                    return Err(listing_error(Error::Limit));
                }
                parts.headers.insert(header::CONTENT_LENGTH, length.into());
                Buffer::from(bytes)
            }
        };
        let length = buffer.len() as u64;
        Ok(Response::from_parts(
            parts,
            HttpBody::new(stream::iter([Ok(buffer)]), Some(length)),
        ))
    }
}

impl ListTransport {
    fn count(&self, size: usize) -> opendal::Result<()> {
        if self
            .raw_entries
            .fetch_add(size, Ordering::Relaxed)
            .saturating_add(size)
            > MAX_ENTRIES
        {
            return Err(listing_error(Error::Limit));
        }
        Ok(())
    }
}
