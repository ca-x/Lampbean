use crate::{Services, documents, entity::job};
use axum::{
    Extension, Json, Router,
    extract::{Path, Query, State},
    http::header,
    response::IntoResponse,
    routing::{get, post},
};
use rd_store::{ApiError, Store, User};
use sea_orm::{ColumnTrait, EntityTrait, QueryFilter, QueryOrder, Set};
use serde::Deserialize;
use serde_json::{Value, json};
use std::{fs::OpenOptions, sync::OnceLock, time::Duration};
use uuid::Uuid;

pub fn router() -> Router<Store> {
    Router::new()
        .route("/jobs", get(list))
        .route("/jobs/{id}/{action}", post(action))
        .route("/docs/{id}/ocr", post(request))
        .route("/docs/{id}/searchable.pdf", get(searchable))
        .route("/ocr/languages", get(languages))
}
pub(crate) fn has_ocr() -> bool {
    static AVAILABLE: OnceLock<bool> = OnceLock::new();
    *AVAILABLE.get_or_init(|| {
        !cfg!(any(target_os = "android", target_os = "ios"))
            && std::process::Command::new("tesseract")
                .arg("--version")
                .output()
                .is_ok_and(|o| o.status.success())
    })
}
async fn languages(_user: User) -> Json<Value> {
    let langs = if has_ocr() {
        tokio::process::Command::new("tesseract")
            .arg("--list-langs")
            .output()
            .await
            .ok()
            .filter(|o| o.status.success())
            .map(|o| {
                String::from_utf8_lossy(&o.stdout)
                    .lines()
                    .skip(1)
                    .map(str::to_owned)
                    .collect::<Vec<_>>()
            })
            .unwrap_or_default()
    } else {
        vec![]
    };
    Json(json!(langs))
}
#[derive(Deserialize)]
struct OcrOptions {
    page: Option<u32>,
    lang: Option<String>,
}
fn language(input: Option<&str>) -> Result<&str, ApiError> {
    let lang = input.unwrap_or("eng");
    if lang.is_empty()
        || lang.len() > 50
        || !lang
            .split('+')
            .all(|s| !s.is_empty() && s.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'_'))
    {
        return Err(ApiError::bad("invalid OCR language"));
    }
    Ok(lang)
}
async fn request(
    user: User,
    State(store): State<Store>,
    Path(id): Path<String>,
    Query(q): Query<OcrOptions>,
) -> Result<Json<Value>, ApiError> {
    let doc = store.document(&user.id, &id).await?;
    if doc.kind != "fixed" {
        return Err(ApiError::bad("OCR requires a fixed-layout document"));
    }
    if !has_ocr() {
        return Err(ApiError::bad("Tesseract is unavailable on this host"));
    }
    if let Some(n) = q.page {
        documents::check_page(&doc, n)?
    }
    enqueue(&store, &user.id, &id, q.page, language(q.lang.as_deref())?).await?;
    store.notify(&user.id, "doc.progress", json!({"id":id,"state":"pending"}));
    Ok(Json(json!({"state":"pending"})))
}
pub(crate) async fn enqueue(
    store: &Store,
    owner: &str,
    id: &str,
    page: Option<u32>,
    lang: &str,
) -> Result<(), ApiError> {
    let model = job::ActiveModel {
        id: Set(Uuid::now_v7().to_string()),
        user_id: Set(owner.into()),
        doc_id: Set(id.into()),
        kind: Set("ocr".into()),
        state: Set("pending".into()),
        lang: Set(lang.into()),
        page: Set(page.map(|p| p as i32)),
        progress: Set(0),
        error: Set(None),
        created: Set(crate::now()),
    };
    use sea_orm::sea_query::OnConflict;
    job::Entity::insert(model)
        .on_conflict(OnConflict::new().do_nothing().to_owned())
        .exec_without_returning(store.db())
        .await?;
    Ok(())
}
async fn list(user: User, State(store): State<Store>) -> Result<Json<Vec<job::Model>>, ApiError> {
    Ok(Json(
        job::Entity::find()
            .filter(job::Column::UserId.eq(user.id))
            .order_by_desc(job::Column::Created)
            .all(store.db())
            .await?,
    ))
}
async fn action(
    user: User,
    State(store): State<Store>,
    Path((id, action)): Path<(String, String)>,
) -> Result<Json<Value>, ApiError> {
    let (from, to) = match action.as_str() {
        "pause" => (vec!["running", "pending"], "paused"),
        "resume" | "retry" => (vec!["paused", "failed"], "pending"),
        "cancel" => (vec!["pending", "running", "paused"], "cancelled"),
        _ => return Err(ApiError::missing()),
    };
    let rows = job::Entity::update_many()
        .col_expr(job::Column::State, sea_orm::sea_query::Expr::value(to))
        .filter(job::Column::Id.eq(id))
        .filter(job::Column::UserId.eq(&user.id))
        .filter(job::Column::State.is_in(from))
        .exec(store.db())
        .await?;
    if rows.rows_affected == 0 {
        return Err(ApiError::missing());
    }
    store.notify(&user.id, "doc.progress", json!({"state":to}));
    Ok(Json(json!({"state":to})))
}
pub async fn start(store: &Store, svc: &Services) -> anyhow::Result<()> {
    let lock = OpenOptions::new()
        .create(true)
        .read(true)
        .write(true)
        .truncate(false)
        .open(store.root().join("worker.lock"))?;
    if let Err(e) = fs2::FileExt::try_lock_exclusive(&lock) {
        // Another server can serve requests while the lock holder runs OCR.
        if e.raw_os_error() == fs2::lock_contended_error().raw_os_error() {
            return Ok(());
        }
        return Err(e.into());
    }
    sqlx::query("UPDATE reader_jobs SET state='pending' WHERE state='running'")
        .execute(store.pool())
        .await
        .inspect_err(rd_store::observe_sqlite_error)?;
    let store = store.clone();
    let svc = svc.clone();
    tokio::spawn(async move {
        let _lock = lock;
        let mut last_owner = String::new();
        loop {
            let claim=sqlx::query_scalar::<_,String>("UPDATE reader_jobs SET state='running',error=NULL WHERE id=(SELECT id FROM reader_jobs WHERE state='pending' ORDER BY (user_id<=?),user_id,(page IS NULL),created,id LIMIT 1) RETURNING id").bind(&last_owner).fetch_optional(store.pool()).await;
            match claim {
                Ok(Some(id)) => {
                    if let Ok(Some(j)) = job::Entity::find_by_id(&id)
                        .one(store.db())
                        .await
                        .map_err(ApiError::from)
                    {
                        last_owner.clone_from(&j.user_id);
                        if let Err(e) = run_job(&store, &svc, &j).await {
                            let _=sqlx::query("UPDATE reader_jobs SET state='failed',error=? WHERE id=? AND state='running'").bind(e.to_string()).bind(&id).execute(store.pool()).await.inspect_err(rd_store::observe_sqlite_error);
                            store.notify(
                                &j.user_id,
                                "doc.progress",
                                json!({"id":j.doc_id,"job":id,"state":"failed"}),
                            );
                        }
                    }
                }
                Ok(None) => tokio::time::sleep(Duration::from_secs(1)).await,
                Err(e) => {
                    rd_store::observe_sqlite_error(&e);
                    tracing::error!(%e,"reading OCR queue");
                    tokio::time::sleep(Duration::from_secs(3)).await
                }
            }
        }
    });
    Ok(())
}
async fn run_job(store: &Store, svc: &Services, j: &job::Model) -> Result<(), ApiError> {
    let doc = store.document(&j.user_id, &j.doc_id).await?;
    let (begin, end) = j
        .page
        .map(|p| (p as u32, p as u32 + 1))
        .unwrap_or((0, doc.pages));
    let next: Option<u32> =
        sqlx::query_scalar("SELECT next_page FROM reader_job_checkpoints WHERE job_id=?")
            .bind(&j.id)
            .fetch_optional(store.pool())
            .await?;
    let n = next.unwrap_or(begin);
    let (file, dir) = documents::paths(store, &doc);
    let lang = j.lang.clone();
    let slot = svc.batch_permit().await?;
    // The job may have been paused or cancelled while another batch held the permit.
    if job::Entity::find_by_id(&j.id)
        .filter(job::Column::State.eq("running"))
        .one(store.db())
        .await?
        .is_none()
    {
        return Ok(());
    }
    let blocks = tokio::task::spawn_blocking(move || {
        let _slot = slot;
        rd_format::ocr(&file, &dir, n, &lang)
    })
    .await
    .map_err(ApiError::internal)?
    .map_err(ApiError::internal)?;
    let words = blocks
        .into_iter()
        .map(|b| b.text)
        .collect::<Vec<_>>()
        .join(" ");
    store
        .replace_parts(&j.user_id, &j.doc_id, &[(n, words)])
        .await?;
    let progress = (n + 1 - begin) * 100 / (end - begin);
    let state = if n + 1 == end { "done" } else { "pending" };
    // Yield after each page so a new foreground page or a different owner's job can run.
    // Reindexing the same page after interruption is idempotent.
    let mut tx = store.pool().begin().await?;
    let changed =
        sqlx::query("UPDATE reader_jobs SET state=?, progress=? WHERE id=? AND state='running'")
            .bind(state)
            .bind(progress)
            .bind(&j.id)
            .execute(&mut *tx)
            .await?;
    if changed.rows_affected() > 0 {
        if n + 1 == end {
            sqlx::query("DELETE FROM reader_job_checkpoints WHERE job_id=?")
                .bind(&j.id)
                .execute(&mut *tx)
                .await?;
        } else {
            sqlx::query("INSERT INTO reader_job_checkpoints(job_id,next_page) VALUES(?,?) ON CONFLICT(job_id) DO UPDATE SET next_page=excluded.next_page")
                .bind(&j.id).bind(n+1).execute(&mut *tx).await?;
        }
    }
    tx.commit().await?;
    store.notify(
        &j.user_id,
        "doc.progress",
        json!({"id":j.doc_id,"job":j.id,"progress":progress}),
    );
    Ok(())
}
async fn searchable(
    user: User,
    State(store): State<Store>,
    Extension(svc): Extension<Services>,
    Path(id): Path<String>,
    Query(q): Query<OcrOptions>,
) -> Result<impl IntoResponse, ApiError> {
    let doc = store.document(&user.id, &id).await?;
    let (file, dir) = documents::paths(&store, &doc);
    let lang = language(q.lang.as_deref())?.to_owned();
    if doc.kind != "fixed" || !has_ocr() {
        return Err(ApiError::bad(
            "searchable PDF requires a fixed-layout document and Tesseract",
        ));
    }
    let slot = svc.batch_permit().await?;
    let bytes = tokio::task::spawn_blocking(move || {
        let _slot = slot;
        rd_format::searchable_pdf(&file, &dir, &lang)
    })
    .await
    .map_err(ApiError::internal)?
    .map_err(ApiError::internal)?;
    Ok((
        [
            (header::CONTENT_TYPE, "application/pdf"),
            (
                header::CONTENT_DISPOSITION,
                "attachment; filename=\"searchable.pdf\"",
            ),
        ],
        bytes,
    ))
}
