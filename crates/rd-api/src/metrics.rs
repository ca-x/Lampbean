use crate::{Services, entity::job};
use axum::{Extension, extract::State, http::header, response::IntoResponse};
use rd_store::{ApiError, Store, User};
use sea_orm::{ColumnTrait, EntityTrait, PaginatorTrait, QueryFilter};
use std::sync::atomic::{AtomicU64, Ordering::Relaxed};

#[derive(Default)]
pub(crate) struct Counters {
    pub hits: AtomicU64,
    pub misses: AtomicU64,
    pub render_micros: AtomicU64,
    pub renders: AtomicU64,
}

pub(crate) async fn report(
    user: User,
    State(store): State<Store>,
    Extension(services): Extension<Services>,
) -> Result<impl IntoResponse, ApiError> {
    if user.role != "admin" {
        return Err(ApiError::forbidden());
    }
    let jobs = job::Entity::find()
        .filter(job::Column::State.is_in(["pending", "running"]))
        .count(store.db())
        .await
        .map_err(ApiError::internal)?;
    let c = &services.counters;
    let body = format!(
        "# TYPE lampbean_page_cache_hits_total counter\nlampbean_page_cache_hits_total {}\n\
         # TYPE lampbean_page_cache_misses_total counter\nlampbean_page_cache_misses_total {}\n\
         # TYPE lampbean_page_render_seconds summary\nlampbean_page_render_seconds_sum {:.6}\n\
         lampbean_page_render_seconds_count {}\n\
         # TYPE lampbean_ocr_jobs gauge\nlampbean_ocr_jobs {}\n",
        c.hits.load(Relaxed),
        c.misses.load(Relaxed),
        c.render_micros.load(Relaxed) as f64 / 1_000_000.0,
        c.renders.load(Relaxed),
        jobs,
    );
    Ok((
        [(
            header::CONTENT_TYPE,
            "text/plain; version=0.0.4; charset=utf-8",
        )],
        body,
    ))
}
