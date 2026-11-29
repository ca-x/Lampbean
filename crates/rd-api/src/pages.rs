use axum::{
    Json, Router,
    body::Body,
    extract::{Path, Query, State},
    http::{HeaderMap, HeaderValue, Request, StatusCode, header},
    response::{IntoResponse, Redirect, Response},
    routing::get,
};
use rd_store::{ApiError, Store, User};
use rust_embed::RustEmbed;
use serde::Deserialize;
use serde_json::{Value, json};
use tower::ServiceExt;

#[derive(RustEmbed)]
#[folder = "../../web/assets/"]
struct Reader;
#[cfg(feature = "web-shell")]
#[derive(RustEmbed)]
#[folder = "$OUT_DIR/shell/"]
struct Shell;

const LIBRARY_PATHS: &[&str] = &[
    "/login",
    "/setup",
    "/join",
    "/notes",
    "/stats",
    "/settings",
    "/admin",
    "/index.html",
];

pub fn router() -> Router<Store> {
    let mut app = Router::new();
    for path in LIBRARY_PATHS {
        app = app.route(path, get(library));
    }
    app.route("/", get(index))
        .route("/reader", get(|| async { asset("reader.html") }))
        .route("/import", get(|| async { asset("import.html") }))
        .route("/transfer", get(|| async { asset("transfer.html") }))
        .route(
            "/openapi.json",
            get(|| async {
                (
                    [(header::CONTENT_TYPE, "application/json")],
                    include_str!("../../../web/openapi.json"),
                )
            }),
        )
        .route("/assets/{*path}", get(static_asset))
        .route(
            "/logo.png",
            get(|| async {
                (
                    [(header::CONTENT_TYPE, "image/png")],
                    include_bytes!("../../../logo.png").as_slice(),
                )
            }),
        )
        .route("/sw.js", get(|| async { asset("sw.js") }))
        .route("/offline-shell.json", get(offline_shell))
        .route("/bridge/{code}", get(bridge))
        .fallback(get(shell_asset))
}
async fn offline_shell() -> Json<Vec<String>> {
    let paths = Reader::iter()
        .filter(|name| name.starts_with("app/") && !name.contains("/licenses/"))
        .map(|name| format!("/assets/{name}"))
        .chain(LIBRARY_PATHS.iter().map(|path| (*path).to_owned()))
        .chain(std::iter::once("/".to_owned()))
        .collect();
    Json(paths)
}

async fn library() -> Response {
    if Reader::get("app/library.js").is_some() {
        asset("library.html")
    } else {
        (StatusCode::SERVICE_UNAVAILABLE, asset("unavailable.html")).into_response()
    }
}

fn content(name: &str, data: rust_embed::EmbeddedFile) -> Response {
    let mime = match name.rsplit('.').next() {
        Some("js" | "mjs") => "text/javascript; charset=utf-8".to_owned(),
        Some("wasm") => "application/wasm".to_owned(),
        _ => mime_guess::from_path(name)
            .first_or_octet_stream()
            .to_string(),
    };
    // NSH includes content hashes in its runtime filenames and module directories.
    // A new about:blank app realm can reuse these files from the browser's HTTP
    // cache even before the service worker controls resources in the new frame.
    let immutable = name.split(['/', '.']).any(|part| {
        part.len() >= 8 && part.len() <= 64 && part.bytes().all(|byte| byte.is_ascii_hexdigit())
    });
    let policy = if immutable {
        "public, max-age=31536000, immutable"
    } else {
        "no-cache"
    };
    (
        [
            (header::CONTENT_TYPE, mime),
            (header::CACHE_CONTROL, policy.into()),
        ],
        Body::from(data.data.into_owned()),
    )
        .into_response()
}
fn asset(path: &str) -> Response {
    Reader::get(path)
        .map(|d| content(path, d))
        .unwrap_or_else(|| StatusCode::NOT_FOUND.into_response())
}
async fn static_asset(Path(path): Path<String>, headers: HeaderMap) -> Response {
    if let Some(d) = Reader::get(&path) {
        return content(&path, d);
    }
    shell(&format!("assets/{path}"), &headers)
}
fn shell(name: &str, _headers: &HeaderMap) -> Response {
    #[cfg(feature = "web-shell")]
    if let Some(accepted) = _headers
        .get(header::ACCEPT_ENCODING)
        .and_then(|v| v.to_str().ok())
    {
        for (encoding, suffix) in [("br", "br"), ("gzip", "gz")] {
            let allowed = accepted.split(',').any(|value| {
                let mut fields = value.trim().split(';');
                fields.next() == Some(encoding)
                    && fields.all(|field| {
                        field
                            .trim()
                            .strip_prefix("q=")
                            .is_none_or(|q| q.parse::<f32>().is_ok_and(|v| v > 0.0))
                    })
            });
            if allowed && let Some(data) = Shell::get(&format!("{name}.{suffix}")) {
                let mut response = content(name, data);
                response
                    .headers_mut()
                    .insert(header::CONTENT_ENCODING, HeaderValue::from_static(encoding));
                response
                    .headers_mut()
                    .insert(header::VARY, HeaderValue::from_static("Accept-Encoding"));
                return response;
            }
        }
    }
    #[cfg(feature = "web-shell")]
    if let Some(d) = Shell::get(name) {
        let mut response = content(name, d);
        response
            .headers_mut()
            .insert(header::VARY, HeaderValue::from_static("Accept-Encoding"));
        return response;
    }
    if name == "index.html" {
        (StatusCode::SERVICE_UNAVAILABLE, asset("unavailable.html")).into_response()
    } else {
        StatusCode::NOT_FOUND.into_response()
    }
}
async fn shell_asset(uri: axum::http::Uri, headers: HeaderMap) -> Response {
    shell(uri.path().trim_start_matches('/'), &headers)
}
#[derive(Deserialize)]
struct Bootstrap {
    token: Option<String>,
}
async fn index(
    State(store): State<Store>,
    Query(q): Query<Bootstrap>,
) -> Result<Response, ApiError> {
    if let Some(token) = q.token {
        let req = Request::post("/auth/local")
            .header(header::CONTENT_TYPE, "application/json")
            .body(Body::from(json!({"token":token}).to_string()))
            .map_err(ApiError::internal)?;
        let res = rd_store::router()
            .with_state(store)
            .oneshot(req)
            .await
            .map_err(ApiError::internal)?;
        let cookie = res
            .headers()
            .get(header::SET_COOKIE)
            .ok_or_else(ApiError::unauthorized)?;
        let mut response = Redirect::to("/").into_response();
        response
            .headers_mut()
            .insert(header::SET_COOKIE, cookie.clone());
        response
            .headers_mut()
            .insert(header::CACHE_CONTROL, HeaderValue::from_static("no-store"));
        Ok(response)
    } else {
        Ok(library().await)
    }
}
#[derive(Deserialize)]
pub(crate) struct BridgeRequest {
    path: String,
}
pub(crate) async fn new_bridge(
    user: User,
    State(store): State<Store>,
    Json(q): Json<BridgeRequest>,
) -> Result<Json<Value>, ApiError> {
    let base = q.path.split(['?', '#']).next().unwrap_or("");
    if !["/reader", "/import", "/transfer"].contains(&base)
        || q.path.chars().any(char::is_control)
        || !q.path.is_ascii()
        || q.path.len() > 3000
        || q.path.contains('\\')
    {
        return Err(ApiError::bad("invalid reader destination"));
    }
    let key = uuid::Uuid::new_v4().simple().to_string();
    let mut tx = store.pool().begin().await?;
    sqlx::query("DELETE FROM reader_bridges WHERE expires<=?")
        .bind(crate::now())
        .execute(&mut *tx)
        .await?;
    sqlx::query("INSERT INTO reader_bridges(hash,user_id,path,expires) VALUES(?,?,?,?)")
        .bind(blake3::hash(key.as_bytes()).to_hex().as_str())
        .bind(user.id)
        .bind(q.path)
        .bind(crate::now() + 30)
        .execute(&mut *tx)
        .await?;
    tx.commit().await?;
    Ok(Json(json!({"url":format!("/bridge/{key}")})))
}
async fn bridge(
    State(store): State<Store>,
    Path(code): Path<String>,
) -> Result<Response, ApiError> {
    let (owner, path) = sqlx::query_as::<_, (String, String)>(
        "DELETE FROM reader_bridges WHERE hash=? AND expires>? RETURNING user_id,path",
    )
    .bind(blake3::hash(code.as_bytes()).to_hex().as_str())
    .bind(crate::now())
    .fetch_optional(store.pool())
    .await?
    .ok_or_else(ApiError::unauthorized)?;
    let token = store.issue_session(&owner).await?;
    let mut res = Redirect::to(&path).into_response();
    res.headers_mut().insert(
        header::SET_COOKIE,
        HeaderValue::from_str(&rd_store::session_cookie(&token)).map_err(ApiError::internal)?,
    );
    res.headers_mut()
        .insert(header::CACHE_CONTROL, HeaderValue::from_static("no-store"));
    Ok(res)
}
