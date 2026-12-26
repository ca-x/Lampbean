//! HTTP validators are evaluated only after the handler has authorized the request.
use axum::{
    body::{Body, to_bytes},
    extract::{MatchedPath, Request},
    http::{HeaderMap, HeaderValue, Method, StatusCode, header},
    middleware::Next,
    response::{IntoResponse, Response},
};
use rd_store::ApiError;

#[derive(Clone, Copy, PartialEq, Eq)]
pub(crate) enum Coding {
    Brotli,
    Gzip,
    Identity,
}

impl Coding {
    pub(crate) fn name(self) -> &'static str {
        match self {
            Self::Brotli => "br",
            Self::Gzip => "gzip",
            Self::Identity => "identity",
        }
    }
}

fn quality(param: &str) -> Option<u16> {
    let (key, value) = param.trim().split_once('=')?;
    let (whole, fraction) = value.split_once('.').unwrap_or((value, ""));
    if !key.eq_ignore_ascii_case("q")
        || fraction.len() > 3
        || !fraction.bytes().all(|b| b.is_ascii_digit())
    {
        return None;
    }
    match whole {
        "1" if fraction.bytes().all(|b| b == b'0') => Some(1000),
        "0" => Some(
            fraction
                .bytes()
                .zip([100, 10, 1])
                .map(|(b, place)| u16::from(b - b'0') * place)
                .sum(),
        ),
        _ => None,
    }
}

/// Try available representations in client preference order, with br preferred on ties.
pub(crate) fn negotiate<T>(
    headers: &HeaderMap,
    mut get: impl FnMut(Coding) -> Option<T>,
) -> Option<(Coding, T)> {
    let mut br = None;
    let mut gzip = None;
    let mut identity = None;
    let mut wildcard = None;
    for field in headers.get_all(header::ACCEPT_ENCODING) {
        for item in field.to_str().unwrap_or("").split(',') {
            let (name, q) = item
                .trim()
                .split_once(';')
                .map_or((item.trim(), 1000), |(name, param)| {
                    (name.trim(), quality(param).unwrap_or(0))
                });
            let slot = if name.eq_ignore_ascii_case("br") {
                &mut br
            } else if name.eq_ignore_ascii_case("gzip") || name.eq_ignore_ascii_case("x-gzip") {
                &mut gzip
            } else if name.eq_ignore_ascii_case("identity") {
                &mut identity
            } else if name == "*" {
                &mut wildcard
            } else {
                continue;
            };
            *slot = Some(q);
        }
    }
    let mut choices = [
        (Coding::Brotli, br.or(wildcard).unwrap_or(0)),
        (Coding::Gzip, gzip.or(wildcard).unwrap_or(0)),
        (
            Coding::Identity,
            identity.unwrap_or(u16::from(wildcard != Some(0))),
        ),
    ];
    choices.sort_by_key(|&(_, q)| std::cmp::Reverse(q));
    choices
        .into_iter()
        .filter(|&(_, q)| q > 0)
        .find_map(|(coding, _)| get(coding).map(|v| (coding, v)))
}

pub(crate) fn not_acceptable() -> Response {
    (
        StatusCode::NOT_ACCEPTABLE,
        [
            (header::VARY, "Accept-Encoding"),
            (header::CACHE_CONTROL, "no-store"),
        ],
    )
        .into_response()
}

/// Our opaque tags contain no commas. Commas inside a client's quoted tags are data.
pub(crate) fn matches(headers: &HeaderMap, etag: &str) -> bool {
    let tag = etag.strip_prefix("W/").unwrap_or(etag).as_bytes();
    headers.get_all(header::IF_NONE_MATCH).iter().any(|field| {
        let field = field.as_bytes().trim_ascii();
        if field == b"*" {
            return true;
        }
        let mut quoted = false;
        field
            .split(|&b| {
                if b == b'"' {
                    quoted = !quoted;
                }
                b == b',' && !quoted
            })
            .any(|item| {
                let item = item.trim_ascii();
                item.strip_prefix(b"W/").unwrap_or(item) == tag
            })
    })
}

fn private(headers: &mut HeaderMap) {
    headers.insert(
        header::CACHE_CONTROL,
        HeaderValue::from_static("private, no-cache"),
    );
    for field in ["Cookie", "Authorization"] {
        let already_varies = headers
            .get_all(header::VARY)
            .iter()
            .filter_map(|v| v.to_str().ok())
            .flat_map(|v| v.split(','))
            .any(|v| v.trim().eq_ignore_ascii_case(field) || v.trim() == "*");
        if !already_varies {
            headers.append(header::VARY, HeaderValue::from_static(field));
        }
    }
}

pub(crate) fn validate(response: &mut Response, request: &HeaderMap, etag: &str) {
    response.headers_mut().insert(
        header::ETAG,
        etag.parse().expect("generated ASCII validator"),
    );
    if matches(request, etag) {
        *response.status_mut() = StatusCode::NOT_MODIFIED;
        *response.body_mut() = Body::empty();
        for h in [
            header::CONTENT_LENGTH,
            header::CONTENT_RANGE,
            header::CONTENT_ENCODING,
        ] {
            response.headers_mut().remove(h);
        }
    }
}

pub(crate) fn encoding(response: &mut Response, coding: Coding) {
    response
        .headers_mut()
        .append(header::VARY, HeaderValue::from_static("Accept-Encoding"));
    if coding != Coding::Identity {
        response.headers_mut().insert(
            header::CONTENT_ENCODING,
            HeaderValue::from_static(coding.name()),
        );
    }
}

pub(crate) async fn documents(req: Request, next: Next) -> Result<Response, ApiError> {
    if !matches!(req.method(), &Method::GET | &Method::HEAD) {
        return Ok(next.run(req).await);
    }
    let path = req
        .extensions()
        .get::<MatchedPath>()
        .map_or("", MatchedPath::as_str);
    let path = path.strip_prefix("/api/v1").unwrap_or(path);
    let buffered = match path {
        "/docs"
        | "/docs/{id}/toc"
        | "/docs/{id}/sections"
        | "/docs/{id}/sections/{index}"
        | "/docs/{id}/pages/{index}/text"
        | "/docs/{id}/pages/{index}/layout"
        | "/docs/{id}/cover" => true,
        "/docs/{id}/pages/{index}/img"
        | "/docs/{id}/file"
        | "/docs/{id}/resources/{*name}"
        | "/fonts/{id}/file" => false,
        _ => return Ok(next.run(req).await),
    };
    let request = req.headers().clone();
    let mut res = next.run(req).await;
    if !res.status().is_success() && res.status() != StatusCode::NOT_MODIFIED {
        res.headers_mut()
            .insert(header::CACHE_CONTROL, HeaderValue::from_static("no-store"));
        return Ok(res);
    }
    // Files carry their own validators and support ranges. Only the generated SVG
    // fallback for a cover should enter the buffer path.
    if !buffered || res.headers().contains_key(header::ETAG) {
        if negotiate(&request, |c| (c == Coding::Identity).then_some(())).is_none() {
            return Ok(not_acceptable());
        }
        private(res.headers_mut());
        encoding(&mut res, Coding::Identity);
        return Ok(res);
    }
    let (parts, body) = res.into_parts();
    // All selected handlers above materialize a single JSON, SVG or HTML buffer.
    let bytes = to_bytes(body, usize::MAX)
        .await
        .map_err(ApiError::internal)?;
    let Some((coding, ())) = negotiate(&request, |_| Some(())) else {
        return Ok(not_acceptable());
    };
    let etag = format!("W/\"{}-{}\"", blake3::hash(&bytes).to_hex(), coding.name());
    let mut res = Response::from_parts(parts, Body::empty());
    private(res.headers_mut());
    encoding(&mut res, coding);
    validate(&mut res, &request, &etag);
    if res.status() == StatusCode::OK {
        res.headers_mut().remove(header::CONTENT_LENGTH);
        let compress = match coding {
            Coding::Identity => {
                *res.body_mut() = Body::from(bytes);
                return Ok(res);
            }
            Coding::Gzip => crate::coding::gzip,
            Coding::Brotli => crate::coding::brotli,
        };
        let encoded = tokio::task::spawn_blocking(move || compress(&bytes))
            .await
            .map_err(ApiError::internal)?
            .map_err(ApiError::internal)?;
        *res.body_mut() = Body::from(encoded);
    }
    Ok(res)
}
