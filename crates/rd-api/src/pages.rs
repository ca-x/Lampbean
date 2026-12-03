use crate::http_cache::{self, Coding};
use axum::{
    Json, Router,
    body::Body,
    extract::{Path, Query, State},
    http::{HeaderMap, HeaderValue, Request, StatusCode, header},
    response::{IntoResponse, Redirect, Response},
    routing::get,
};
use base64::{Engine, engine::general_purpose::URL_SAFE_NO_PAD};
use rd_store::{ApiError, Store, User};
use rust_embed::RustEmbed;
use serde::Deserialize;
use serde_json::{Value, json};
use tower::ServiceExt;

#[derive(RustEmbed)]
#[folder = "$OUT_DIR/public/"]
struct Public;
#[cfg(feature = "web-shell")]
#[derive(RustEmbed)]
#[folder = "$OUT_DIR/shell/"]
struct Shell;

mod routes;
use routes::LIBRARY_PATHS;

pub fn router() -> Router<Store> {
    let mut app = Router::new();
    for path in LIBRARY_PATHS {
        app = app.route(path, get(library));
    }
    app.route("/", get(index))
        .route(
            "/reader",
            get(|h: HeaderMap| async move { asset("assets/reader.html", &h) }),
        )
        .route(
            "/import",
            get(|h: HeaderMap| async move { asset("assets/import.html", &h) }),
        )
        .route(
            "/transfer",
            get(|h: HeaderMap| async move { asset("assets/transfer.html", &h) }),
        )
        .route("/openapi.json", get(public_asset))
        .route("/assets/{*path}", get(static_asset))
        .route("/logo.png", get(public_asset))
        .route(
            "/sw.js",
            get(|h: HeaderMap| async move { asset("assets/sw.js", &h) }),
        )
        .route("/offline-shell.json", get(public_asset))
        .route("/bridge/{code}", get(bridge))
        .fallback(get(shell_asset))
}

async fn library(headers: HeaderMap) -> Response {
    if Public::get("assets/app/library.js").is_some() {
        asset("assets/library.html", &headers)
    } else {
        unavailable()
    }
}

fn unavailable() -> Response {
    let mut res = asset("assets/unavailable.html", &HeaderMap::new());
    *res.status_mut() = StatusCode::SERVICE_UNAVAILABLE;
    res.headers_mut().remove(header::ETAG);
    res.headers_mut()
        .insert(header::CACHE_CONTROL, HeaderValue::from_static("no-store"));
    res
}

fn embedded<E: RustEmbed>(name: &str, headers: &HeaderMap) -> Option<Response> {
    let mut identity = Some(E::get(name)?);
    let Some((coding, file)) = http_cache::negotiate(headers, |coding| match coding {
        Coding::Identity => identity.take(),
        Coding::Brotli => E::get(&format!("{name}.br")),
        Coding::Gzip => E::get(&format!("{name}.gz")),
    }) else {
        return Some(http_cache::not_acceptable());
    };
    let mime = match name.rsplit('.').next() {
        Some("js" | "mjs") => "text/javascript; charset=utf-8",
        Some("wasm") => "application/wasm",
        _ => mime_guess::from_path(name)
            .first_raw()
            .unwrap_or("application/octet-stream"),
    };
    // Both NSH module directories and Vite chunk names carry content hashes.
    let immutable = name.split(['/', '.']).any(|part| {
        (8..=64).contains(&part.len()) && part.bytes().all(|byte| byte.is_ascii_hexdigit())
    });
    let policy = if immutable {
        "public, max-age=31536000, immutable"
    } else {
        "no-cache"
    };
    let etag = format!(
        "\"{}\"",
        URL_SAFE_NO_PAD.encode(file.metadata.sha256_hash())
    );
    let mut res = (
        [
            (header::CONTENT_TYPE, mime),
            (header::CACHE_CONTROL, policy),
        ],
        Body::from(file.data),
    )
        .into_response();
    http_cache::encoding(&mut res, coding);
    http_cache::validate(&mut res, headers, &etag);
    Some(res)
}

fn asset(name: &str, headers: &HeaderMap) -> Response {
    embedded::<Public>(name, headers).unwrap_or_else(|| StatusCode::NOT_FOUND.into_response())
}

async fn public_asset(uri: axum::http::Uri, headers: HeaderMap) -> Response {
    asset(uri.path().trim_start_matches('/'), &headers)
}

async fn static_asset(Path(path): Path<String>, headers: HeaderMap) -> Response {
    let name = format!("assets/{path}");
    embedded::<Public>(&name, &headers).unwrap_or_else(|| shell(&name, &headers))
}

fn shell(name: &str, _headers: &HeaderMap) -> Response {
    #[cfg(feature = "web-shell")]
    if let Some(res) = embedded::<Shell>(name, _headers) {
        return res;
    }
    if name == "index.html" {
        unavailable()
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
    headers: HeaderMap,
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
        Ok(library(headers).await)
    }
}
#[derive(Deserialize)]
pub(crate) struct BridgeRequest {
    path: String,
}

fn valid_bridge_path(path: &str) -> bool {
    if path.len() > 3000
        || !path.is_ascii()
        || path.contains('\\')
        || path.chars().any(char::is_control)
    {
        return false;
    }
    match path.split(['?', '#']).next() {
        Some("/reader" | "/import" | "/transfer") => true,
        Some("/") => matches!(
            path,
            "/?shelf=remote&online=zlibrary&lang=en" | "/?shelf=remote&online=zlibrary&lang=zh-CN"
        ),
        Some("/settings") => {
            matches!(
                path,
                "/settings#account"
                    | "/settings#mcp"
                    | "/settings#note-cards"
                    | "/settings#plugins"
                    | "/settings#reading-plan"
                    | "/settings#download-history"
                    | "/settings#send-to-kindle"
                    | "/settings#send-to-boox"
            ) || valid_device_send_path(path)
        }
        Some("/notes") => valid_note_card_path(path),
        _ => false,
    }
}

fn valid_device_send_path(path: &str) -> bool {
    let Some(book) = path.strip_prefix("/settings?book=") else {
        return false;
    };
    let Some((id, options)) = book.split_once("&lang=") else {
        return false;
    };
    matches!(
        options,
        "en#send-to-kindle" | "zh-CN#send-to-kindle" | "en#send-to-boox" | "zh-CN#send-to-boox"
    ) && uuid::Uuid::parse_str(id).is_ok()
}

fn valid_note_card_path(path: &str) -> bool {
    let Some(query) = path.strip_prefix("/notes?card=") else {
        return false;
    };
    let Some((encoded_id, "en" | "zh-CN")) = query.split_once("&lang=") else {
        return false;
    };
    // Match encodeURIComponent(id). Reserved characters are data only when escaped.
    let mut bytes = encoded_id.bytes();
    while let Some(byte) = bytes.next() {
        if byte == b'%' {
            if !(0..2).all(|_| bytes.next().is_some_and(|digit| digit.is_ascii_hexdigit())) {
                return false;
            }
        } else if !byte.is_ascii_alphanumeric() && !b"-_.!~*'()".contains(&byte) {
            return false;
        }
    }
    percent_encoding::percent_decode_str(encoded_id)
        .decode_utf8()
        .is_ok_and(|id| rd_store::valid_id(&id).is_ok())
}

pub(crate) async fn new_bridge(
    user: User,
    State(store): State<Store>,
    headers: HeaderMap,
    Json(q): Json<BridgeRequest>,
) -> Result<Json<Value>, ApiError> {
    if !valid_bridge_path(&q.path) {
        return Err(ApiError::bad("invalid reader destination"));
    }
    let key = store
        .create_client_handoff(&user.id, &headers, q.path)
        .await?;
    Ok(Json(json!({"url":format!("/bridge/{key}")})))
}
async fn bridge(
    State(store): State<Store>,
    Path(code): Path<String>,
) -> Result<Response, ApiError> {
    let (token, path) = store.redeem_client_handoff(&code).await?;
    let mut res = Redirect::to(&path).into_response();
    res.headers_mut().insert(
        header::SET_COOKIE,
        HeaderValue::from_str(&rd_store::session_cookie(&token)).map_err(ApiError::internal)?,
    );
    res.headers_mut()
        .insert(header::CACHE_CONTROL, HeaderValue::from_static("no-store"));
    Ok(res)
}

#[cfg(test)]
mod tests {
    use super::valid_bridge_path;

    #[test]
    fn bridge_accepts_only_supported_deep_links() {
        for path in [
            "/notes?card=first-entry&lang=en",
            "/notes?card=%E6%B5%B7%26%E5%B1%B1&lang=zh-CN",
            "/settings#note-cards",
            "/settings#account",
            "/settings#mcp",
            "/settings#plugins",
            "/settings#reading-plan",
            "/settings#download-history",
            "/?shelf=remote&online=zlibrary&lang=en",
            "/?shelf=remote&online=zlibrary&lang=zh-CN",
            "/reader?id=book&lang=en",
        ] {
            assert!(valid_bridge_path(path), "{path}");
        }
        for path in [
            "/notes",
            "/notes?card=&lang=en",
            "/notes?card=x&lang=ja",
            "/notes?card=x&card=y&lang=en",
            "/notes?card=x&lang=en&other=1",
            "/notes?card=x&lang=en#extra",
            "/notes?card=x%0A&lang=en",
            "/notes?card=x%2Fy&lang=en",
            "/notes?card=%zz&lang=en",
            "/notes?card=%FF&lang=en",
            "/settings",
            "/settings?next=x#note-cards",
            "/settings#note-cards-extra",
            "/settings#plugins?next=x",
            "/settings#mcp?next=x",
            "/?shelf=remote&online=zlibrary&lang=en&other=1",
            "/?shelf=remote",
            "//example.org/settings#note-cards",
        ] {
            assert!(!valid_bridge_path(path), "{path}");
        }
    }
}

#[cfg(test)]
mod asset_tests {
    use super::*;

    #[tokio::test]
    async fn identity_and_compressed_responses_borrow_the_embedded_bytes() {
        let name = "assets/reader.js";
        for (encoding, suffix) in [("identity", ""), ("gzip", ".gz"), ("br", ".br")] {
            let file = Public::get(&format!("{name}{suffix}")).unwrap();
            let std::borrow::Cow::Borrowed(expected) = file.data else {
                panic!("reader assets must be embedded");
            };
            let mut headers = HeaderMap::new();
            headers.insert(header::ACCEPT_ENCODING, HeaderValue::from_static(encoding));
            let response = asset(name, &headers);
            let body = axum::body::to_bytes(response.into_body(), expected.len())
                .await
                .unwrap();
            assert_eq!(body.len(), expected.len());
            assert_eq!(body.as_ptr(), expected.as_ptr());
        }
    }
}
