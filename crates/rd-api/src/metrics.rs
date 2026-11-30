use crate::{Services, entity::job};
use axum::{
    Extension, Json,
    extract::{Request, State},
    http::header,
    middleware::Next,
    response::{IntoResponse, Response},
};
use rd_store::{ApiError, Store, User};
use sea_orm::{ColumnTrait, EntityTrait, PaginatorTrait, QueryFilter};
use serde::Serialize;
use std::{
    fmt::Write,
    path::Path,
    sync::{
        Arc,
        atomic::{AtomicU64, Ordering::Relaxed},
    },
    time::{Duration, Instant},
};
use tokio::sync::Mutex;

const BOUNDS_MS: [u64; 10] = [1, 5, 10, 25, 50, 100, 250, 500, 1000, 5000];

#[derive(Default)]
pub(crate) struct Histogram {
    buckets: [AtomicU64; BOUNDS_MS.len() + 1],
    micros: AtomicU64,
}

impl Histogram {
    pub(crate) fn observe(&self, elapsed: Duration) {
        let us = elapsed.as_micros().min(u128::from(u64::MAX)) as u64;
        let bucket = BOUNDS_MS.partition_point(|ms| ms * 1000 < us);
        self.buckets[bucket].fetch_add(1, Relaxed);
        self.micros.fetch_add(us, Relaxed);
    }

    fn write(&self, output: &mut String, name: &str) {
        writeln!(output, "# TYPE {name} histogram").unwrap();
        let mut count = 0;
        for (bound, bucket) in BOUNDS_MS.iter().zip(&self.buckets) {
            count += bucket.load(Relaxed);
            writeln!(
                output,
                "{name}_bucket{{le=\"{}\"}} {count}",
                *bound as f64 / 1000.
            )
            .unwrap();
        }
        count += self.buckets[BOUNDS_MS.len()].load(Relaxed);
        writeln!(
            output,
            "{name}_bucket{{le=\"+Inf\"}} {count}\n{name}_count {count}\n{name}_sum {:.6}",
            self.micros.load(Relaxed) as f64 / 1_000_000.
        )
        .unwrap();
    }
}

#[derive(Default)]
pub(crate) struct Counters {
    pub hits: AtomicU64,
    pub misses: AtomicU64,
    pub render_micros: AtomicU64,
    pub renders: AtomicU64,
    pub render_wait: Histogram,
    pub batch_wait: Histogram,
    requests: Histogram,
    disk: Mutex<Option<(Instant, Option<u64>)>>,
}

pub(crate) async fn time_request(
    State(counters): State<Arc<Counters>>,
    req: Request,
    next: Next,
) -> Response {
    let start = Instant::now();
    let response = next.run(req).await;
    counters.requests.observe(start.elapsed());
    response
}

fn library_size(root: &Path) -> std::io::Result<u64> {
    let mut dirs = vec![root.to_owned()];
    let mut bytes = 0;
    while let Some(dir) = dirs.pop() {
        for entry in std::fs::read_dir(dir)? {
            let entry = entry?;
            let kind = entry.file_type()?;
            if kind.is_dir() {
                dirs.push(entry.path());
            } else if kind.is_file() {
                match entry.metadata() {
                    Ok(meta) => bytes += meta.len(),
                    Err(e) if e.kind() == std::io::ErrorKind::NotFound => continue,
                    Err(e) => return Err(e),
                }
            }
        }
    }
    Ok(bytes)
}

#[derive(Serialize)]
pub(crate) struct Overview {
    cache_hits: u64,
    cache_misses: u64,
    cache_bytes: u64,
    cache_limit_bytes: u64,
    ocr_jobs: u64,
    library_bytes: Option<u64>,
    sqlite_busy_total: u64,
}

async fn overview(user: &User, store: &Store, svc: &Services) -> Result<Overview, ApiError> {
    if user.role != "admin" {
        return Err(ApiError::forbidden());
    }
    let ocr_jobs = job::Entity::find()
        .filter(job::Column::State.is_in(["pending", "running"]))
        .count(store.db())
        .await
        .map_err(ApiError::internal)?;
    let c = &svc.counters;
    let mut disk = c.disk.lock().await;
    let library_bytes = match *disk {
        Some((at, bytes)) if at.elapsed() < Duration::from_secs(300) => bytes,
        _ => {
            let root = store.root().to_owned();
            let result = tokio::task::spawn_blocking(move || library_size(&root))
                .await
                .map_err(ApiError::internal)?;
            let size = result.ok();
            *disk = Some((Instant::now(), size));
            size
        }
    };
    Ok(Overview {
        cache_hits: c.hits.load(Relaxed),
        cache_misses: c.misses.load(Relaxed),
        cache_bytes: svc.cached_bytes(),
        cache_limit_bytes: svc.cache_bytes,
        ocr_jobs,
        library_bytes,
        sqlite_busy_total: rd_store::sqlite_busy_total(),
    })
}

pub(crate) async fn admin(
    user: User,
    State(store): State<Store>,
    Extension(svc): Extension<Services>,
) -> Result<impl IntoResponse, ApiError> {
    Ok((
        [(header::CACHE_CONTROL, "private, no-store")],
        Json(overview(&user, &store, &svc).await?),
    ))
}

pub(crate) async fn report(
    user: User,
    State(store): State<Store>,
    Extension(svc): Extension<Services>,
) -> Result<impl IntoResponse, ApiError> {
    let v = overview(&user, &store, &svc).await?;
    let c = &svc.counters;
    let mut body = format!(
        "# TYPE lampbean_page_cache_hits_total counter\nlampbean_page_cache_hits_total {}\n\
         # TYPE lampbean_page_cache_misses_total counter\nlampbean_page_cache_misses_total {}\n\
         # TYPE lampbean_page_render_seconds summary\nlampbean_page_render_seconds_sum {:.6}\n\
         lampbean_page_render_seconds_count {}\n\
         # TYPE lampbean_ocr_jobs gauge\nlampbean_ocr_jobs {}\n\
         # TYPE lampbean_page_cache_bytes gauge\nlampbean_page_cache_bytes {}\n\
         # TYPE lampbean_sqlite_busy_total counter\nlampbean_sqlite_busy_total {}\n",
        v.cache_hits,
        v.cache_misses,
        c.render_micros.load(Relaxed) as f64 / 1_000_000.,
        c.renders.load(Relaxed),
        v.ocr_jobs,
        v.cache_bytes,
        v.sqlite_busy_total,
    );
    if let Some(bytes) = v.library_bytes {
        writeln!(
            body,
            "# TYPE lampbean_library_bytes gauge\nlampbean_library_bytes {bytes}"
        )
        .unwrap();
    }
    c.requests
        .write(&mut body, "lampbean_http_response_header_seconds");
    c.render_wait
        .write(&mut body, "lampbean_render_permit_wait_seconds");
    c.batch_wait
        .write(&mut body, "lampbean_batch_permit_wait_seconds");
    Ok((
        [
            (
                header::CONTENT_TYPE,
                "text/plain; version=0.0.4; charset=utf-8",
            ),
            (header::CACHE_CONTROL, "private, no-store"),
        ],
        body,
    ))
}
