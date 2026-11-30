//! Stateless Streamable HTTP MCP for an individual reader's library.
use axum::{
    Extension, Json, Router,
    extract::{DefaultBodyLimit, State},
    http::{HeaderMap, StatusCode, header},
    response::{IntoResponse, Response},
    routing::post,
};
use rd_store::{ApiError, Store, User};
use serde_json::{Map, Value, json};

use crate::{Services, shelf_assets};

const VERSIONS: [&str; 3] = ["2025-11-25", "2025-06-18", "2025-03-26"];
const TOOLS: &[(&str, &str, &[&str], &[&str])] = &[
    (
        "list_books",
        "List books on your shelf, newest additions first.",
        &["offset", "limit"],
        &[],
    ),
    (
        "get_book",
        "Read one book's metadata and latest reading position.",
        &["book_id"],
        &["book_id"],
    ),
    (
        "get_contents",
        "Read one book's table of contents. Locations are zero-based.",
        &["book_id", "offset", "limit"],
        &["book_id"],
    ),
    (
        "search_library",
        "Search indexed book titles, text and personal notes.",
        &["query", "book_id", "offset"],
        &["query"],
    ),
    (
        "list_notes",
        "List your bookmarks, highlights and notes.",
        &["book_id", "offset", "limit"],
        &[],
    ),
    (
        "reading_stats",
        "Read your latest 31 recorded days of reading time in seconds.",
        &[],
        &[],
    ),
];

pub(super) fn router() -> Router<Store> {
    Router::new()
        .route("/mcp", post(endpoint))
        .layer(DefaultBodyLimit::max(32 * 1024))
}

fn schema(key: &str) -> Value {
    match key {
        "offset" => json!({"type":"integer","minimum":0,"maximum":1000000}),
        "limit" => json!({"type":"integer","minimum":1,"maximum":50,"default":20}),
        "query" => {
            json!({"type":"string","minLength":1,"maxLength":256,"description":"Up to 512 UTF-8 bytes."})
        }
        _ => json!({"type":"string","minLength":1,"maxLength":256}),
    }
}

fn catalog() -> Value {
    let tools = TOOLS.iter().map(|(name,description,fields,required)| {
        let properties:Map<_,_>=fields.iter().map(|&k|(k.to_owned(),schema(k))).collect();
        json!({"name":name,"description":description,"inputSchema":{"type":"object","properties":properties,"required":required,"additionalProperties":false},"annotations":{"readOnlyHint":true,"openWorldHint":false}})
    }).collect::<Vec<_>>();
    json!({"tools":tools})
}

fn valid_arguments(args: &Map<String, Value>, fields: &[&str], required: &[&str]) -> bool {
    required.iter().all(|k| args.contains_key(*k))
        && args.iter().all(|(k, v)| {
            fields.contains(&k.as_str())
                && match k.as_str() {
                    "offset" => v.as_u64().is_some_and(|n| n <= 1000000),
                    "limit" => v.as_u64().is_some_and(|n| (1..=50).contains(&n)),
                    _ => v.as_str().is_some_and(|s| {
                        !s.trim().is_empty()
                            && s.chars().count() <= 256
                            && (k != "query" || s.len() <= 512)
                    }),
                }
        })
}
fn paged(mut items: Vec<Value>, offset: usize, limit: usize) -> Value {
    let more = items.len() > limit;
    items.truncate(limit);
    json!({"items":items,"next_offset":more.then_some(offset+limit)})
}

async fn call(
    store: &Store,
    svc: &Services,
    user: &User,
    name: &str,
    args: &Map<String, Value>,
) -> Result<Value, ApiError> {
    let offset = args.get("offset").and_then(Value::as_u64).unwrap_or(0) as usize;
    let limit = args.get("limit").and_then(Value::as_u64).unwrap_or(20) as usize;
    let id = args.get("book_id").and_then(Value::as_str);
    let owner = &user.id;
    let book = if let Some(id) = id {
        Some(store.document(owner, id).await?)
    } else {
        None
    };
    match name {
        "list_books" => {
            let rows=sqlx::query_as::<_,(String,String,String,String,f64)>("SELECT id,title,authors,format,percent FROM store_documents WHERE user_id=? AND deleted_at IS NULL ORDER BY added_at DESC,id LIMIT ? OFFSET ?")
                .bind(owner).bind((limit+1) as i64).bind(offset as i64).fetch_all(store.pool()).await?;
            Ok(paged(rows.into_iter().map(|(id,title,authors,format,percent)|json!({ "id":id,"title":title,"authors":authors,"format":format,"percent":percent})).collect(),offset,limit))
        }
        "get_book" => {
            let progress=sqlx::query_scalar::<_,sqlx::types::Json<Value>>("SELECT json_remove(data,'$.device_id','$.doc_id') FROM progress WHERE user_id=? AND doc_id=? ORDER BY millis DESC,counter DESC,device_id DESC LIMIT 1")
                .bind(owner).bind(id).fetch_optional(store.pool()).await?;
            Ok(json!({"book":book,"progress":progress}))
        }
        "get_contents" => {
            let index =
                shelf_assets::open(store, svc, &book.ok_or_else(ApiError::missing)?).await?;
            let rows = shelf_assets::toc(&index).await?;
            Ok(paged(
                rows.iter()
                    .skip(offset)
                    .take(limit + 1)
                    .map(|e| json!(e))
                    .collect(),
                offset,
                limit,
            ))
        }
        "search_library" => {
            let query = args["query"]
                .as_str()
                .ok_or_else(|| ApiError::bad("query required"))?;
            let hits = store
                .search_library(owner, query, id, offset as u32)
                .await?;
            Ok(paged(
                hits.into_iter().map(|x| json!(x)).collect(),
                offset,
                20,
            ))
        }
        "list_notes" => {
            let rows=sqlx::query_scalar::<_,sqlx::types::Json<Value>>("SELECT json_object('id',a.id,'book_id',a.doc_id,'type',json_extract(a.data,'$.type'),'quote',json_extract(a.data,'$.quote'),'note',json_extract(a.data,'$.note'),'locator',json_extract(a.data,'$.locator_start')) FROM annotations a JOIN documents d ON d.user_id=a.user_id AND d.id=a.doc_id WHERE a.user_id=? AND a.deleted_at IS NULL AND d.deleted_at IS NULL AND (? IS NULL OR a.doc_id=?) ORDER BY a.doc_id,a.id LIMIT ? OFFSET ?")
                .bind(owner).bind(id).bind(id).bind((limit+1) as i64).bind(offset as i64).fetch_all(store.pool()).await?;
            Ok(paged(
                rows.into_iter().map(|x| x.0).collect(),
                offset,
                limit,
            ))
        }
        "reading_stats" => {
            let rows=sqlx::query_as::<_,(String,i64)>("SELECT day,sum(seconds) FROM reading_days WHERE user_id=? GROUP BY day ORDER BY day DESC LIMIT 31")
                .bind(owner).fetch_all(store.pool()).await?;
            Ok(
                json!({"items":rows.into_iter().map(|(day,seconds)|json!({ "day":day,"seconds":seconds })).collect::<Vec<_>>()}),
            )
        }
        _ => Err(ApiError::bad("unknown tool")),
    }
}

fn rpc_error(id: &Value, code: i32, message: &str) -> Response {
    Json(json!({"jsonrpc":"2.0","id":id,"error":{"code":code,"message":message}})).into_response()
}

async fn endpoint(
    State(store): State<Store>,
    Extension(svc): Extension<Services>,
    headers: HeaderMap,
    body: axum::body::Bytes,
) -> Response {
    // Browser clients send Origin. CLI clients generally omit it. Never trust a forwarded host.
    if headers.contains_key(header::ORIGIN) {
        let valid = headers
            .get(header::ORIGIN)
            .and_then(|v| v.to_str().ok())
            .and_then(|s| s.parse::<axum::http::Uri>().ok())
            .is_some_and(|u| {
                matches!(u.scheme_str(), Some("http" | "https"))
                    && u.authority().is_some_and(|a| {
                        Some(a.as_str()) == headers.get(header::HOST).and_then(|v| v.to_str().ok())
                    })
                    && u.path() == "/"
                    && u.query().is_none()
            });
        if !valid {
            return StatusCode::FORBIDDEN.into_response();
        }
    }
    let token = headers
        .get(header::AUTHORIZATION)
        .and_then(|v| v.to_str().ok())
        .and_then(|v| v.split_once(' '))
        .filter(|(scheme, _)| scheme.eq_ignore_ascii_case("Bearer"))
        .map(|(_, key)| key);
    let Some(token) = token.filter(|s| s.starts_with("lbm_")) else {
        return unauthorized();
    };
    let user = match store.mcp_user(token).await {
        Ok(u) => u,
        Err(e) if e.status == StatusCode::UNAUTHORIZED => return unauthorized(),
        Err(e) => return e.into_response(),
    };
    if headers
        .get("mcp-protocol-version")
        .is_some_and(|v| !VERSIONS.contains(&v.to_str().unwrap_or("")))
    {
        return StatusCode::BAD_REQUEST.into_response();
    }
    let accepts = |mime: &str| {
        headers
            .get_all(header::ACCEPT)
            .iter()
            .filter_map(|v| v.to_str().ok())
            .flat_map(|line| line.split(','))
            .any(|value| {
                let mut fields = value.split(';');
                fields
                    .next()
                    .is_some_and(|typ| typ.trim().eq_ignore_ascii_case(mime))
                    && fields
                        .filter_map(|p| p.trim().split_once('='))
                        .all(|(key, value)| {
                            !key.trim().eq_ignore_ascii_case("q")
                                || value
                                    .trim()
                                    .parse::<f32>()
                                    .is_ok_and(|q| q > 0.0 && q <= 1.0)
                        })
            })
    };
    if !accepts("application/json") || !accepts("text/event-stream") {
        return StatusCode::NOT_ACCEPTABLE.into_response();
    }
    if !headers
        .get(header::CONTENT_TYPE)
        .and_then(|h| h.to_str().ok())
        .is_some_and(|h| {
            h.split(';')
                .next()
                .unwrap_or("")
                .trim()
                .eq_ignore_ascii_case("application/json")
        })
    {
        return StatusCode::UNSUPPORTED_MEDIA_TYPE.into_response();
    }
    let Ok(body) = serde_json::from_slice::<Value>(&body) else {
        return rpc_error(&Value::Null, -32700, "Invalid JSON");
    };
    let id = &body["id"];
    let Some(method) = body["method"].as_str().filter(|_| body["jsonrpc"] == "2.0") else {
        return rpc_error(&Value::Null, -32600, "Invalid request");
    };
    if body.get("id").is_none() && method.starts_with("notifications/") {
        return StatusCode::ACCEPTED.into_response();
    }
    if !(id.is_i64() || id.is_u64() || id.is_string()) {
        return rpc_error(&Value::Null, -32600, "Invalid request id");
    }
    let params = &body["params"];
    let result = match method {
        "initialize" => {
            let Some(requested) = params["protocolVersion"].as_str() else {
                return rpc_error(id, -32602, "Expected protocolVersion");
            };
            let version = if VERSIONS.contains(&requested) {
                requested
            } else {
                VERSIONS[0]
            };
            json!({"protocolVersion":version,"capabilities":{"tools":{}},"serverInfo":{"name":"Lampbean","version":env!("CARGO_PKG_VERSION")}})
        }
        "ping" => json!({}),
        "tools/list" => catalog(),
        "tools/call" => {
            let Some((name, _, fields, required)) = TOOLS
                .iter()
                .find(|(n, ..)| params["name"].as_str() == Some(*n))
            else {
                return rpc_error(id, -32602, "Unknown tool");
            };
            let empty = Map::new();
            let args = match params.get("arguments") {
                None => &empty,
                Some(Value::Object(args)) => args,
                _ => return rpc_error(id, -32602, "Expected an arguments object"),
            };
            if !valid_arguments(args, fields, required) {
                return rpc_error(id, -32602, "Invalid tool arguments");
            }
            match call(&store, &svc, &user, name, args).await {
                Ok(data) => {
                    json!({"content":[{"type":"text","text":data.to_string()}],"structuredContent":data})
                }
                Err(e) => {
                    json!({"isError":true,"content":[{"type":"text","text": if e.status.is_server_error(){"Library request failed"}else{e.code}}]})
                }
            }
        }
        _ => return rpc_error(id, -32601, "Method not found"),
    };
    (
        [(header::CACHE_CONTROL, "no-store")],
        Json(json!({"jsonrpc":"2.0","id":id,"result":result})),
    )
        .into_response()
}
fn unauthorized() -> Response {
    (
        StatusCode::UNAUTHORIZED,
        [(header::WWW_AUTHENTICATE, "Bearer realm=\"Lampbean MCP\"")],
    )
        .into_response()
}
