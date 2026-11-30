use crate::Services;
use axum::{
    body::{Body, Bytes},
    http::{HeaderMap, StatusCode, header},
    response::Response,
};
use rd_store::ApiError;
use std::{
    collections::HashMap,
    fs::{self, File},
    io::{self, Write},
    path::{Path, PathBuf},
    sync::{
        Arc, Mutex, Weak,
        atomic::{AtomicU64, Ordering::Relaxed},
    },
    time::{Duration, Instant, SystemTime},
};
use tempfile::NamedTempFile;
use tokio::{
    io::{AsyncReadExt, AsyncSeekExt},
    sync::{Mutex as AsyncMutex, Notify},
    task,
};
use tokio_util::io::ReaderStream;

const TOUCH_INTERVAL: Duration = Duration::from_secs(60);
// Reconcile changes from other processes sharing this library, even without traffic.
const RECONCILE_INTERVAL: Duration = Duration::from_secs(300);

pub(super) struct RenderCache {
    dir: PathBuf,
    bytes: AtomicU64,
    // Only publication and maintenance share this lock. Hits serve an open file descriptor.
    mutations: Mutex<()>,
    touches: Mutex<()>,
    pressure: Arc<Notify>,
    flights: Mutex<HashMap<String, Weak<Flight>>>,
}

type RenderResult = Result<Bytes, ApiError>;

struct Flight {
    key: String,
    cache: Arc<RenderCache>,
    result: Arc<AsyncMutex<Option<RenderResult>>>,
}

impl Drop for Flight {
    fn drop(&mut self) {
        let mut flights = self.cache.flights.lock().unwrap();
        if flights
            .get(&self.key)
            .is_some_and(|entry| std::ptr::eq(entry.as_ptr(), self))
        {
            flights.remove(&self.key);
        }
    }
}

impl RenderCache {
    pub(super) fn start(dir: PathBuf, limit: u64) -> Arc<Self> {
        let cache = Arc::new(Self {
            dir,
            bytes: AtomicU64::new(0),
            mutations: Mutex::new(()),
            touches: Mutex::new(()),
            pressure: Arc::default(),
            flights: Mutex::default(),
        });
        let weak = Arc::downgrade(&cache);
        let pressure = cache.pressure.clone();
        // A large legacy cache can take longer to enumerate than booting the server.
        // Snapshot and publication share the mutation lock, including on this first pass.
        pressure.notify_one();
        tokio::spawn(async move {
            loop {
                tokio::select! {
                    _ = tokio::time::sleep(RECONCILE_INTERVAL) => {},
                    _ = pressure.notified() => {},
                }
                let Some(cache) = weak.upgrade() else { break };
                match task::spawn_blocking(move || cache.reconcile(limit)).await {
                    Ok(Ok(())) => {}
                    Ok(Err(error)) => tracing::warn!(%error, "reading page cache"),
                    Err(error) => tracing::warn!(%error, "page cache cleanup stopped"),
                }
            }
        });
        cache
    }

    pub(super) fn bytes(&self) -> u64 {
        self.bytes.load(Relaxed)
    }

    fn reconcile(&self, limit: u64) -> io::Result<()> {
        let _guard = self.mutations.lock().unwrap();
        let mut entries = inventory(&self.dir)?;
        let mut bytes = entries.iter().map(|entry| entry.1).sum::<u64>();
        if bytes > limit {
            entries.sort_unstable_by_key(|entry| entry.0);
            // Leave headroom for small pages, but keep the newest page if it fits.
            let target = (limit - limit / 8).max(entries.last().map_or(0, |e| e.1.min(limit)));
            for (_, size, path) in entries {
                match fs::remove_file(path) {
                    Ok(()) => bytes -= size,
                    Err(e) if e.kind() == io::ErrorKind::NotFound => bytes -= size,
                    Err(e) => tracing::warn!(error=%e, "evicting cached page"),
                }
                if bytes <= target {
                    break;
                }
            }
        }
        self.bytes.store(bytes, Relaxed);
        Ok(())
    }

    fn publish(&self, key: &str, bytes: &[u8], limit: u64) -> io::Result<()> {
        let size = bytes.len() as u64;
        if size > limit || limit == 0 {
            return Ok(());
        }
        let mut temp = NamedTempFile::new_in(&self.dir)?;
        temp.write_all(bytes)?;
        let _guard = self.mutations.lock().unwrap();
        match temp.persist_noclobber(self.dir.join(key)) {
            Ok(_) => {
                let prior = self.bytes.fetch_add(size, Relaxed);
                if prior <= limit && prior + size > limit {
                    self.pressure.notify_one();
                }
                Ok(())
            }
            Err(e) if e.error.kind() == io::ErrorKind::AlreadyExists => Ok(()),
            Err(e) => Err(e.error),
        }
    }

    async fn lookup(self: &Arc<Self>, key: &str) -> Result<Option<Page>, ApiError> {
        let cache = self.clone();
        let path = self.dir.join(key);
        task::spawn_blocking(move || {
            let file = File::open(&path)?;
            let meta = file.metadata()?;
            if !meta.is_file() {
                return Ok(None);
            }
            if meta.modified().is_ok_and(stale) {
                let _touch = cache.touches.lock().unwrap();
                if file.metadata()?.modified().is_ok_and(stale) {
                    // Windows requires a writable handle to update the last-write time.
                    if let Ok(writable) = File::options().write(true).open(&path) {
                        let _ = writable.set_modified(SystemTime::now());
                    }
                }
            }
            Ok(Some(Page::File(file, meta.len())))
        })
        .await
        .map_err(ApiError::internal)?
        .or_else(|e: io::Error| {
            if e.kind() != io::ErrorKind::NotFound {
                tracing::warn!(error=%e, "opening cached page");
            }
            Ok(None)
        })
    }

    fn flight(self: &Arc<Self>, key: &str) -> Arc<Flight> {
        let mut flights = self.flights.lock().unwrap();
        if let Some(flight) = flights.get(key).and_then(Weak::upgrade) {
            return flight;
        }
        let flight = Arc::new(Flight {
            key: key.to_owned(),
            cache: self.clone(),
            result: Arc::default(),
        });
        flights.insert(key.to_owned(), Arc::downgrade(&flight));
        flight
    }

    pub(super) async fn page(
        self: &Arc<Self>,
        svc: &Services,
        key: &str,
        render: impl FnOnce() -> Result<Vec<u8>, ApiError> + Send + 'static,
    ) -> Result<Page, ApiError> {
        if let Some(page) = self.lookup(key).await? {
            svc.counters.hits.fetch_add(1, Relaxed);
            return Ok(page);
        }
        svc.counters.misses.fetch_add(1, Relaxed);
        let flight = self.flight(key);
        let mut result = flight.result.clone().lock_owned().await;
        if let Some(shared) = result.as_ref() {
            return shared.clone().map(Page::Memory);
        }
        // A previous flight may have published and retired since our first lookup.
        if let Some(page) = self.lookup(key).await? {
            return Ok(page);
        }
        let slot = svc.render_permit().await?;
        let limit = svc.cache_bytes;
        let counters = svc.counters.clone();
        task::spawn_blocking(move || {
            // Once started, the blocking renderer outlives the HTTP future. Keep the
            // flight and permit until publication so a disconnect cannot start a duplicate.
            let _slot = slot;
            let start = Instant::now();
            let output = render().map(|bytes| {
                counters
                    .render_micros
                    .fetch_add(start.elapsed().as_micros() as u64, Relaxed);
                counters.renders.fetch_add(1, Relaxed);
                if let Err(error) = flight.cache.publish(&flight.key, &bytes, limit) {
                    tracing::warn!(%error, "publishing cached page");
                }
                Bytes::from(bytes)
            });
            *result = Some(output.clone());
            output
        })
        .await
        .map_err(ApiError::internal)?
        .map(Page::Memory)
    }
}

fn stale(modified: SystemTime) -> bool {
    modified.elapsed().map_or(true, |age| age >= TOUCH_INTERVAL)
}

fn inventory(dir: &Path) -> io::Result<Vec<(SystemTime, u64, PathBuf)>> {
    let mut entries = Vec::new();
    for entry in fs::read_dir(dir)? {
        let entry = entry?;
        let name = entry.file_name();
        if !name
            .to_str()
            .is_some_and(|s| s.len() == 64 && s.bytes().all(|b| b.is_ascii_hexdigit()))
        {
            continue;
        }
        let meta = match fs::symlink_metadata(entry.path()) {
            Ok(meta) if meta.is_file() => meta,
            Ok(_) => continue,
            Err(e) if e.kind() == io::ErrorKind::NotFound => continue,
            Err(e) => return Err(e),
        };
        entries.push((meta.modified()?, meta.len(), entry.path()));
    }
    Ok(entries)
}

pub(super) enum Page {
    File(File, u64),
    Memory(Bytes),
}

impl Page {
    pub(super) async fn response(
        self,
        mime: &str,
        etag: &str,
        headers: &HeaderMap,
    ) -> Result<Response, ApiError> {
        let size = match &self {
            Self::File(_, size) => *size,
            Self::Memory(bytes) => bytes.len() as u64,
        };
        let mut response = Response::builder()
            .header(header::ETAG, etag)
            .header(header::CONTENT_TYPE, mime)
            .header(header::CACHE_CONTROL, "private, no-cache")
            .header(header::VARY, "Cookie, Authorization")
            .header(header::ACCEPT_RANGES, "bytes");
        let mut start = 0;
        let mut len = size;
        // A client asking for multipart ranges can consume the full representation.
        if let Some(range) = headers.get(header::RANGE)
            && !range.as_bytes().contains(&b',')
            && headers
                .get(header::IF_RANGE)
                .is_none_or(|validator| validator.as_bytes() == etag.as_bytes())
        {
            let requested = range
                .to_str()
                .ok()
                .and_then(|s| http_range_header::parse_range_header(s).ok())
                .and_then(|parsed| match parsed.validate(size) {
                    Ok(ranges) => ranges.into_iter().next(),
                    Err(http_range_header::RangeUnsatisfiableError::FileSuffixOutOfBounds)
                        if size > 0 =>
                    {
                        Some(0..=size - 1)
                    }
                    Err(_) => None,
                });
            let Some(range) = requested.filter(|_| size > 0) else {
                return response
                    .status(StatusCode::RANGE_NOT_SATISFIABLE)
                    .header(header::CONTENT_RANGE, format!("bytes */{size}"))
                    .body(Body::empty())
                    .map_err(ApiError::internal);
            };
            start = *range.start();
            len = range.end() - start + 1;
            response = response.status(StatusCode::PARTIAL_CONTENT).header(
                header::CONTENT_RANGE,
                format!("bytes {start}-{}/{size}", range.end()),
            );
        }
        let body = match self {
            Self::File(file, _) => {
                let mut file = tokio::fs::File::from_std(file);
                if start > 0 {
                    file.seek(io::SeekFrom::Start(start))
                        .await
                        .map_err(ApiError::internal)?;
                }
                Body::from_stream(ReaderStream::with_capacity(file.take(len), 64 * 1024))
            }
            Self::Memory(bytes) => Body::from(bytes.slice(start as usize..(start + len) as usize)),
        };
        response
            .header(header::CONTENT_LENGTH, len)
            .body(body)
            .map_err(ApiError::internal)
    }
}

#[cfg(test)]
mod tests;
