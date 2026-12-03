//! Read-only cloud bookshelves. Only bundled Rust plugins can construct operators.
//! Every public HTTP bookshelf uses the same transport policy for listings and reads.
//!
//! To bundle another HTTP service, enable its OpenDAL Cargo feature and register
//! its typed configurator with `builtin::<C>` in `catalog.rs`. That registration
//! names the upstream scheme, label, file-download operation and permitted
//! required/optional fields. Add a credential factory if the default builder
//! reads machine identity. The adapter applies the selected root, handles
//! pagination, bounds traversal and streams reads for every registration.
//! For a custom storage implementation, implement [`RemoteData`] and call
//! [`register_provider`] from trusted host startup before serving requests.
//!
//! GitHub’s Contents API is capped. A scan that encounters a directory with
//! 1,000 entries fails as potentially incomplete. OneDrive scans ordinary files
//! and folders, skipping Graph packages and shared-item references.
mod catalog;
mod listing;
mod opds;
mod transport;
pub mod zlibrary;

use async_trait::async_trait;
use bytes::Bytes;
use futures_util::{Stream, StreamExt, TryStreamExt};
use opendal::{HttpTransporter, Metadata, OperationContext, Operator};
use rutis::{Ctx, Plugin, host::CtxHost};
use serde::Serialize;
use std::{
    collections::{BTreeMap, HashSet, VecDeque},
    pin::Pin,
    sync::{Arc, atomic::AtomicUsize},
    time::Duration,
};

pub use catalog::{Field, Provider, providers, register_provider};
use catalog::{REGISTRY, Registration};
pub use opds::publication_key as opds_publication_key;
pub use transport::{credentialed_destination, credentialed_http_client};

/// Persisted OpenDAL configuration. Values can contain owner credentials.
pub type Options = BTreeMap<String, String>;
/// A streaming read that can report a transport failure after its first chunk.
pub type ByteStream = Pin<Box<dyn Stream<Item = Result<Bytes, Error>> + Send>>;

/// User-facing errors deliberately omit upstream errors, request URLs and options.
#[derive(thiserror::Error, Debug, Clone, PartialEq, Eq)]
pub enum Error {
    #[error("remote provider is unavailable")]
    Unsupported,
    #[error("invalid remote provider settings")]
    Configuration,
    #[error("provide an S3 access key and secret or select anonymous access")]
    S3Credentials,
    #[error("remote endpoint is invalid or blocked by server policy")]
    Destination,
    #[error("remote request failed")]
    Transport,
    #[error("remote access was denied")]
    Denied,
    #[error("remote object was not found")]
    Missing,
    #[error("invalid remote book path")]
    Path,
    #[error("GitHub directory reached the 1,000-entry Contents API limit")]
    GithubDirectoryLimit,
    #[error("remote listing exceeded its size or time limit")]
    Limit,
    #[error("Z-Library sign-in failed. Check your details or import an existing session.")]
    ZLibraryLogin,
    #[error("Z-Library session expired. Reconnect the account in Settings.")]
    ZLibrarySession,
    #[error("Z-Library download quota is exhausted")]
    ZLibraryQuota,
    #[error("Z-Library rejected or rate-limited the request. Try again later.")]
    ZLibraryRateLimit,
    #[error("Z-Library mirror did not respond. Check the connection or choose another mirror.")]
    ZLibraryMirror,
    #[error("Z-Library proxy URL is invalid")]
    ZLibraryProxySettings,
    #[error("Z-Library request through the configured proxy failed")]
    ZLibraryProxy,
}

impl From<opendal::Error> for Error {
    fn from(value: opendal::Error) -> Self {
        if let Some(error) =
            std::error::Error::source(&value).and_then(|e| e.downcast_ref::<Self>())
        {
            return error.clone();
        }
        match value.kind() {
            opendal::ErrorKind::NotFound => Self::Missing,
            opendal::ErrorKind::PermissionDenied => Self::Denied,
            _ => Self::Transport,
        }
    }
}

/// Source identity within a shelf. Version is an opaque change detector.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct RemoteEntry {
    pub path: String,
    pub size: Option<u64>,
    pub version: Option<String>,
}

/// Read-only interface implemented by a cloud channel or storage adapter.
#[async_trait]
pub trait RemoteData: Send + Sync {
    /// Lists book metadata. A failed or incomplete scan returns an error.
    async fn scan(&self) -> Result<Vec<RemoteEntry>, Error>;
    /// Inspects the current size and revision of one book, when supported.
    async fn stat(&self, _path: &str) -> Result<RemoteEntry, Error> {
        Err(Error::Unsupported)
    }
    /// Opens a relative book path without buffering its full content.
    async fn read(&self, path: &str) -> Result<ByteStream, Error>;
}

/// Adapts a trusted, configured OpenDAL HTTP service to the bookshelf interface.
#[derive(Clone)]
pub struct OpenDalRemote {
    operator: Operator,
    prefix: String,
}

fn valid_relative(value: &str) -> bool {
    !value.is_empty()
        && value.len() <= 2048
        && value.trim() == value
        && !value.contains('\\')
        && !value.chars().any(char::is_control)
        && value
            .split('/')
            .all(|part| !matches!(part, "" | "." | ".."))
}

fn is_book(path: &str) -> bool {
    path.rsplit_once('.').is_some_and(|(_, ext)| {
        matches!(
            ext.to_ascii_lowercase().as_str(),
            "pdf"
                | "epub"
                | "fb2"
                | "zip"
                | "cbz"
                | "mobi"
                | "azw"
                | "azw3"
                | "prc"
                | "djv"
                | "djvu"
                | "txt"
                | "text"
                | "md"
                | "markdown"
                | "html"
                | "htm"
                | "xhtml"
                | "jpg"
                | "jpeg"
                | "png"
                | "gif"
                | "webp"
                | "bmp"
                | "tif"
                | "tiff"
        )
    })
}

const MAX_ENTRIES: usize = 10_000;

impl OpenDalRemote {
    /// Wrap an HTTP operator after its trusted plugin has configured credentials.
    /// The operator must implement both list and read using OpenDAL's HTTP transport.
    /// Supply an operator rooted at the service root. The adapter applies the
    /// selected folder to every request and returns paths relative to that folder.
    /// `download` is the upstream `ServiceOperation` that streams file bytes.
    pub fn new(
        operator: Operator,
        download: &'static str,
        root: &str,
        allow_private: bool,
    ) -> Result<Self, Error> {
        Self::with_credentials(operator, download, root, allow_private, true)
    }

    fn with_credentials(
        operator: Operator,
        download: &'static str,
        root: &str,
        allow_private: bool,
        authenticated: bool,
    ) -> Result<Self, Error> {
        let caps = operator.info().capability();
        if !caps.list || !caps.read {
            return Err(Error::Unsupported);
        }
        let folder = root.trim_matches('/');
        let prefix = if folder.is_empty() {
            String::new()
        } else {
            if !valid_relative(folder) {
                return Err(Error::Path);
            }
            format!("{folder}/")
        };
        let transport = HttpTransporter::new(transport::Transport::new(
            allow_private,
            authenticated,
            operator.info().scheme(),
            download,
        )?);
        let context = OperationContext::new().with_http_transport(transport);
        Ok(Self {
            operator: operator.with_context(context),
            prefix,
        })
    }

    fn book_path(&self, path: &str) -> Result<String, Error> {
        if !valid_relative(path) || !is_book(path) {
            return Err(Error::Path);
        }
        Ok(format!("{}{path}", self.prefix))
    }

    async fn list_books(&self) -> Result<Vec<RemoteEntry>, Error> {
        let raw_entries = Arc::new(AtomicUsize::new(0));
        const MAX_DEPTH: usize = 32;
        let mut queue = VecDeque::from([(self.prefix.clone(), 0)]);
        let mut directories = HashSet::new();
        let mut books = BTreeMap::new();
        let mut visited = 0;
        while let Some((dir, depth)) = queue.pop_front() {
            let mut entries = listing::lister(&self.operator, &dir, &raw_entries).await?;
            while let Some(entry) = entries.try_next().await? {
                visited += 1;
                if visited > MAX_ENTRIES {
                    return Err(Error::Limit);
                }
                let path = entry.path();
                let meta = entry.metadata();
                if meta.is_file() && !is_book(path) {
                    continue;
                }
                if path == "/" || path == dir {
                    continue;
                }
                let Some(child) = path.strip_prefix(&dir) else {
                    return Err(Error::Path);
                };
                let child = child.trim_end_matches('/');
                if !valid_relative(child) {
                    return Err(Error::Path);
                }
                let relative = path.strip_prefix(&self.prefix).ok_or(Error::Path)?;
                if !valid_relative(relative.trim_end_matches('/')) {
                    return Err(Error::Path);
                }
                if meta.is_dir() {
                    let directory = format!("{dir}{child}/");
                    if directories.insert(directory.clone()) {
                        let child_depth = depth + child.split('/').count();
                        if child_depth > MAX_DEPTH {
                            return Err(Error::Limit);
                        }
                        queue.push_back((directory, child_depth));
                    }
                } else if meta.is_file() {
                    books.insert(relative.to_owned(), book_metadata(relative, meta)?);
                }
            }
        }
        Ok(books.into_values().collect())
    }
}

fn book_metadata(path: &str, meta: &Metadata) -> Result<RemoteEntry, Error> {
    // ETags are returned by S3 list and stat. Version IDs may appear on stat only.
    let version = meta
        .etag()
        .or(meta.content_md5())
        .or(meta.version())
        .map(str::to_owned)
        .or_else(|| meta.last_modified().map(|t| t.to_string()));
    if version.as_ref().is_some_and(|v| v.len() > 1024) {
        return Err(Error::Limit);
    }
    Ok(RemoteEntry {
        path: path.into(),
        size: Some(meta.content_length()),
        version,
    })
}

#[async_trait]
impl RemoteData for OpenDalRemote {
    async fn scan(&self) -> Result<Vec<RemoteEntry>, Error> {
        tokio::time::timeout(Duration::from_secs(120), self.list_books())
            .await
            .map_err(|_| Error::Limit)?
    }

    async fn stat(&self, path: &str) -> Result<RemoteEntry, Error> {
        if !self.operator.info().capability().stat {
            return Err(Error::Unsupported);
        }
        let meta = self.operator.stat(&self.book_path(path)?).await?;
        if !meta.is_file() {
            return Err(Error::Path);
        }
        book_metadata(path, &meta)
    }

    async fn read(&self, path: &str) -> Result<ByteStream, Error> {
        let stream = self
            .operator
            .reader(&self.book_path(path)?)
            .await?
            .into_bytes_stream(..)
            .await?;
        Ok(Box::pin(
            stream.map(|item| item.map_err(|_| Error::Transport)),
        ))
    }
}

struct ShelfPlugin {
    registration: Arc<Registration>,
    options: Options,
    allow_private: bool,
}

impl Plugin for ShelfPlugin {
    type Deps = ();
    fn name(&self) -> &str {
        &self.registration.provider.id
    }
    async fn apply(&self, ctx: &Ctx, (): ()) -> rutis::Result {
        let service = (self.registration.create)(self.options.clone(), self.allow_private)?;
        ctx.provide_as::<dyn RemoteData>(service)?;
        Ok(())
    }
}

/// Activate a bundled provider in an isolated Rutis scope, validate its options
/// and create a read-only bookshelf. The caller controls per-owner enablement.
pub async fn open(
    scheme: &str,
    options: &Options,
    allow_private: bool,
) -> Result<Arc<dyn RemoteData>, Error> {
    let registration = REGISTRY
        .read()
        .expect("provider registry lock poisoned")
        .get(scheme)
        .cloned()
        .ok_or(Error::Unsupported)?;
    let fields = &registration.provider.fields;
    if options
        .keys()
        .any(|key| !fields.iter().any(|f| &f.key == key))
    {
        return Err(Error::Configuration);
    }
    let authenticated = fields
        .iter()
        .any(|f| f.secret && options.get(&f.key).is_some_and(|s| !s.is_empty()));
    let mut accepted = Options::new();
    for field in fields {
        let Some(value) = options.get(&field.key).filter(|s| !s.is_empty()) else {
            if field.required {
                return Err(Error::Configuration);
            }
            continue;
        };
        if value.len() > 16 * 1024 || value.chars().any(char::is_control) {
            return Err(Error::Configuration);
        }
        if field.kind == "boolean" && !matches!(value.as_str(), "true" | "false") {
            return Err(Error::Configuration);
        }
        if field.key == "endpoint" {
            transport::validate_endpoint(value, allow_private, authenticated)?;
        }
        accepted.insert(field.key.clone(), value.clone());
    }
    let ctx = Ctx::root().map_err(|_| Error::Unsupported)?;
    let plugin = ctx.plugin(ShelfPlugin {
        registration,
        options: accepted,
        allow_private,
    });
    let activated = (&plugin).await;
    let remote = ctx.get::<dyn RemoteData>();
    ctx.shutdown().await.map_err(|_| Error::Unsupported)?;
    activated.map_err(|e| match &*e {
        rutis::host::ErrorKind::PluginFailed(source) => source
            .downcast_ref::<Error>()
            .cloned()
            .unwrap_or(Error::Configuration),
        _ => Error::Unsupported,
    })?;
    // The operation owns the configured handle. Shutting down its provisioning
    // scope releases the plugin and the owner's original configuration.
    remote.ok_or(Error::Unsupported)
}

#[cfg(test)]
mod listing_tests;
