//! Z-Library's mobile catalog protocol. Account credentials stay on the configured HTTPS origin.

use crate::{ByteStream, Error, RemoteData, RemoteEntry, transport};
use async_trait::async_trait;
use futures_util::StreamExt;
use reqwest::{RequestBuilder, Response, StatusCode, header};
use serde::{Deserialize, Serialize, de::DeserializeOwned};
use serde_json::Value;
use std::{fmt, time::Duration};
use url::Url;

/// Default catalog origin used when connecting a new account.
pub const DEFAULT_MIRROR: &str = "https://zlib.bz";
const MIRRORS: &[&str] = &[
    "1lib.sk",
    "article.sk",
    "articles.sk",
    "z-lib.by",
    "z-lib.fm",
    "z-lib.gd",
    "z-lib.gl",
    "z-lib.sk",
    "z-library.ec",
    "z-library.im",
    "z-library.qa",
    "z-library.sk",
    "z-library.website",
    "zlib.bz",
];
const SEARCH_COUNT: &str = "20";
const MAX_PAGE: u32 = 1000;
const METADATA_TIMEOUT: Duration = Duration::from_secs(25);

/// A reusable account session returned by sign-in or imported by its owner.
#[derive(Clone, Serialize, Deserialize)]
pub struct Session {
    id: String,
    key: String,
}

impl fmt::Debug for Session {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("Session").finish_non_exhaustive()
    }
}

impl Session {
    /// Validates the two credentials before putting them in any request headers.
    pub fn new(id: &str, key: &str) -> Result<Self, Error> {
        let id = id.trim();
        let key = key.trim();
        if !is_user_id(id)
            || key.is_empty()
            || key.len() > 1024
            || !key.bytes().all(|byte| {
                byte.is_ascii_alphanumeric() || b"!#$%&'*+-./:<=>?@[]^_`{|}~".contains(&byte)
            })
        {
            return Err(Error::Configuration);
        }
        Ok(Self {
            id: id.to_owned(),
            key: key.to_owned(),
        })
    }

    fn attach(&self, request: RequestBuilder) -> Result<RequestBuilder, Error> {
        let cookie = format!("remix_userid={}; remix_userkey={}", self.id, self.key);
        let mut headers = header::HeaderMap::new();
        for (name, value) in [
            ("remix-userid", self.id.as_str()),
            ("remix-userkey", &self.key),
            ("cookie", &cookie),
        ] {
            let mut value =
                header::HeaderValue::from_str(value).map_err(|_| Error::ZLibrarySession)?;
            value.set_sensitive(true);
            headers.insert(name, value);
        }
        Ok(request.headers(headers))
    }
}

fn is_user_id(id: &str) -> bool {
    !id.is_empty() && id.len() <= 32 && id.bytes().all(|byte| byte.is_ascii_digit())
}

/// The catalog's stable edition reference, serialized as `id:hash` in search results.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Reference<'a> {
    id: &'a str,
    hash: &'a str,
}

impl<'a> Reference<'a> {
    /// Checks a reference before building an API path from it.
    pub fn parse(value: &'a str) -> Result<Self, Error> {
        let (id, hash) = value.split_once(':').ok_or(Error::Path)?;
        if !is_user_id(id)
            || hash.len() < 4
            || hash.len() > 64
            || !hash.bytes().all(|byte| byte.is_ascii_alphanumeric())
        {
            return Err(Error::Path);
        }
        Ok(Self { id, hash })
    }

    fn api_path(self) -> String {
        format!("/eapi/book/{}/{}", self.id, self.hash)
    }
}

/// File formats offered for import by this catalog.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Format {
    Epub,
    Pdf,
}

impl Format {
    fn extension(self) -> &'static str {
        match self {
            Self::Epub => "epub",
            Self::Pdf => "pdf",
        }
    }
}

/// Metadata needed to choose an edition and import it into a library.
#[derive(Clone, Debug, Serialize)]
pub struct Book {
    pub reference: String,
    pub title: String,
    pub author: String,
    pub language: String,
    pub year: Option<u64>,
    pub format: Format,
    pub size: Option<u64>,
}

impl Book {
    /// Uses a separate path component for the stable reference so editions with equal titles can coexist.
    pub fn remote_path(&self) -> String {
        let title: String = self
            .title
            .chars()
            .filter(|c| !c.is_control())
            .map(|c| if "\\/:*?\"<>|".contains(c) { '_' } else { c })
            .take(110)
            .collect();
        let title = title.trim_matches(|c: char| c.is_whitespace() || c == '.');
        let title = if title.is_empty() { "Book" } else { title };
        format!("{}/{title}.{}", self.reference, self.format.extension())
    }
}

/// Explicit user query and optional catalog filters.
#[derive(Debug, Deserialize)]
pub struct Search {
    pub query: String,
    #[serde(default = "first_page")]
    pub page: u32,
    pub language: Option<String>,
    pub format: Option<Format>,
}

fn first_page() -> u32 {
    1
}

/// One page of supported editions. Results contain neither credentials nor acquisition URLs.
#[derive(Debug, Serialize)]
pub struct SearchPage {
    pub books: Vec<Book>,
    pub page: u32,
    pub has_more: bool,
}

#[derive(Deserialize)]
struct Envelope<T> {
    success: u8,
    #[serde(default)]
    error: Option<String>,
    #[serde(flatten)]
    data: T,
}

#[derive(Deserialize)]
struct Account {
    user: Option<RawUser>,
}

#[derive(Deserialize)]
struct RawUser {
    #[serde(default)]
    id: Value,
    remix_userkey: Option<String>,
    remix_user_key: Option<String>,
}

#[derive(Deserialize)]
struct Details {
    book: Option<RawBook>,
}

#[derive(Deserialize)]
struct Results {
    books: Option<Vec<RawBook>>,
    pagination: Option<Pagination>,
}

#[derive(Deserialize)]
struct Pagination {
    total_pages: Option<u32>,
}

#[derive(Deserialize)]
struct RawBook {
    #[serde(default)]
    id: Value,
    hash: Option<String>,
    title: Option<String>,
    author: Option<String>,
    language: Option<String>,
    extension: Option<String>,
    #[serde(default)]
    year: Value,
    #[serde(default)]
    filesize: Value,
}

impl RawBook {
    fn book(self, expected: Option<Reference<'_>>) -> Option<Book> {
        let id = scalar(&self.id).or(expected.map(|r| r.id.to_owned()))?;
        let hash = self.hash.or(expected.map(|r| r.hash.to_owned()))?;
        let reference = format!("{id}:{hash}");
        let parsed = Reference::parse(&reference).ok()?;
        if expected.is_some_and(|expected| expected != parsed) {
            return None;
        }
        let format = match self.extension?.to_ascii_lowercase().as_str() {
            "epub" => Format::Epub,
            "pdf" => Format::Pdf,
            _ => return None,
        };
        let title = label(self.title, 240);
        let title = if title.is_empty() {
            "Book".to_owned()
        } else {
            title
        };
        Some(Book {
            reference,
            title,
            author: label(self.author, 240),
            language: label(self.language, 40),
            year: positive_number(&self.year),
            size: positive_number(&self.filesize),
            format,
        })
    }
}

fn scalar(value: &Value) -> Option<String> {
    match value {
        Value::String(text) if !text.is_empty() => Some(text.to_owned()),
        Value::Number(number) => Some(number.to_string()),
        _ => None,
    }
}

fn positive_number(value: &Value) -> Option<u64> {
    scalar(value)?.parse().ok().filter(|n| *n > 0)
}

fn label(value: Option<String>, limit: usize) -> String {
    value
        .unwrap_or_default()
        .trim()
        .chars()
        .filter(|c| !c.is_control())
        .take(limit)
        .collect()
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct FileReply {
    file: Option<FileLink>,
    download_link: Option<String>,
    url: Option<String>,
    link: Option<String>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct FileLink {
    download_link: Option<String>,
}

impl FileReply {
    fn link(self) -> Result<String, Error> {
        [
            self.file.and_then(|file| file.download_link),
            self.download_link,
            self.url,
            self.link,
        ]
        .into_iter()
        .flatten()
        .find(|url| !url.trim().is_empty())
        .ok_or(Error::Transport)
    }
}

/// Normalizes a mirror to an HTTPS origin with a public DNS hostname.
pub fn mirror_origin(value: &str) -> Result<Url, Error> {
    let input = value.trim();
    let (scheme, authority) = input.split_once("://").ok_or(Error::Destination)?;
    let raw_host = authority.strip_suffix('/').unwrap_or(authority);
    if input.len() > 1024
        || !scheme.eq_ignore_ascii_case("https")
        || raw_host.contains([':', '/', '@', '\\', '?', '#', '%'])
        || raw_host
            .chars()
            .any(|c| c.is_control() || c.is_whitespace())
    {
        return Err(Error::Destination);
    }
    let mut url = Url::parse(input).map_err(|_| Error::Destination)?;
    transport::validate_url(&url, false, true)?;
    let host = public_hostname(&url)?;
    if host.len() > 253
        || host.split('.').any(|label| {
            label.is_empty()
                || label.len() > 63
                || label.starts_with('-')
                || label.ends_with('-')
                || !label
                    .bytes()
                    .all(|b| b.is_ascii_alphanumeric() || b == b'-')
        })
    {
        return Err(Error::Destination);
    }
    if url.domain() != Some(host) {
        let host = host.to_owned();
        url.set_host(Some(&host)).map_err(|_| Error::Destination)?;
    }
    Ok(url)
}

/// Identifies built-in mirror domains and their subdomains on a validated origin.
pub fn is_builtin_mirror(origin: &Url) -> bool {
    origin.domain().is_some_and(|host| {
        MIRRORS.iter().any(|domain| {
            host == *domain
                || host
                    .strip_suffix(domain)
                    .is_some_and(|sub| sub.ends_with('.'))
        })
    })
}

fn public_hostname(url: &Url) -> Result<&str, Error> {
    let host = url.domain().ok_or(Error::Destination)?;
    let host = host.strip_suffix('.').unwrap_or(host);
    if !host.contains('.')
        || host.ends_with('.')
        || [".local", ".internal", ".home.arpa", ".localhost"]
            .iter()
            .any(|suffix| host.ends_with(suffix))
    {
        return Err(Error::Destination);
    }
    Ok(host)
}

fn download_target(base: &Url, raw: &str) -> Result<Url, Error> {
    if raw.len() > 8192 || raw.chars().any(char::is_control) {
        return Err(Error::Destination);
    }
    let url = base.join(raw).map_err(|_| Error::Destination)?;
    transport::validate_url(&url, false, false)?;
    if url.scheme() != "https" || url.port().is_some() {
        return Err(Error::Destination);
    }
    public_hostname(&url)?;
    Ok(url)
}

/// A single-origin connection with the same explicit route for API and file requests.
pub struct Client {
    origin: Url,
    http: reqwest::Client,
    proxied: bool,
    session: Option<Session>,
}

impl fmt::Debug for Client {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("Client")
            .field("origin", &self.origin)
            .field("proxied", &self.proxied)
            .finish_non_exhaustive()
    }
}

impl Client {
    /// Builds the transport for one account. A proxy is supplied only by trusted host configuration.
    pub fn new(origin: &str, proxy: Option<&str>, session: Option<Session>) -> Result<Self, Error> {
        let origin = mirror_origin(origin)?;
        let http = transport::zlibrary_builder(proxy)?
            .build()
            .map_err(|_| Error::Transport)?;
        Ok(Self {
            origin,
            http,
            proxied: proxy.is_some(),
            session,
        })
    }

    /// Authenticates without retaining the submitted password.
    pub async fn login(&self, email: &str, passphrase: &str) -> Result<Session, Error> {
        let email = email.trim();
        if email.is_empty() || email.len() > 320 || passphrase.is_empty() || passphrase.len() > 4096
        {
            return Err(Error::Configuration);
        }
        let auth: Account = self
            .execute(
                self.http
                    .post(self.url("/eapi/user/login")?)
                    .form(&[("email", email), ("password", passphrase)]),
                None,
            )
            .await?;
        let user = auth.user.ok_or(Error::ZLibraryLogin)?;
        let id = scalar(&user.id).ok_or(Error::ZLibraryLogin)?;
        let key = user
            .remix_userkey
            .filter(|key| !key.is_empty())
            .or(user.remix_user_key)
            .ok_or(Error::ZLibraryLogin)?;
        Session::new(&id, &key).map_err(|_| Error::ZLibraryLogin)
    }

    /// Verifies account access using the same connection that will serve later queries.
    pub async fn check(&self) -> Result<(), Error> {
        let session = self.session()?;
        let account: Account = self.get("/eapi/user/profile").await?;
        let user = account.user.ok_or(Error::ZLibrarySession)?;
        let id = scalar(&user.id).ok_or(Error::ZLibrarySession)?;
        if id != session.id {
            return Err(Error::ZLibrarySession);
        }
        Ok(())
    }

    /// Requests one catalog page with no local snapshot or automatic pagination.
    pub async fn search(&self, search: &Search) -> Result<SearchPage, Error> {
        let query = search.query.trim();
        if query.is_empty()
            || query.len() > 800
            || query.chars().any(char::is_control)
            || !(1..=MAX_PAGE).contains(&search.page)
        {
            return Err(Error::Configuration);
        }
        let page = search.page.to_string();
        let mut form = vec![("message", query), ("page", &page), ("limit", SEARCH_COUNT)];
        if let Some(language) = &search.language {
            if language.is_empty()
                || language.len() > 24
                || !language
                    .bytes()
                    .all(|b| b.is_ascii_lowercase() || b == b'-')
            {
                return Err(Error::Configuration);
            }
            form.push(("languages[]", language));
        }
        match search.format {
            Some(format) => form.push(("extensions[]", format.extension())),
            None => form.extend([("extensions[]", "epub"), ("extensions[]", "pdf")]),
        }
        let results: Results = self
            .execute(
                self.http.post(self.url("/eapi/book/search")?).form(&form),
                Some(self.session()?),
            )
            .await?;
        let mut seen = std::collections::HashSet::new();
        let books = results
            .books
            .unwrap_or_default()
            .into_iter()
            .filter_map(|item| item.book(None))
            .filter(|book| {
                search.format.is_none_or(|format| book.format == format)
                    && seen.insert(book.reference.clone())
            })
            .take(50)
            .collect();
        let total = results
            .pagination
            .and_then(|page| page.total_pages)
            .unwrap_or(search.page);
        Ok(SearchPage {
            books,
            page: search.page,
            has_more: search.page < total.min(MAX_PAGE),
        })
    }

    /// Retrieves authoritative metadata for a selected edition.
    pub async fn book(&self, reference: Reference<'_>) -> Result<Book, Error> {
        let details: Details = self.get(&reference.api_path()).await?;
        details
            .book
            .and_then(|value| value.book(Some(reference)))
            .ok_or(Error::Missing)
    }

    fn url(&self, path: &str) -> Result<Url, Error> {
        self.origin.join(path).map_err(|_| Error::Destination)
    }

    fn session(&self) -> Result<&Session, Error> {
        self.session.as_ref().ok_or(Error::ZLibrarySession)
    }

    fn network_error(&self, error: reqwest::Error) -> Error {
        if self.proxied && (error.is_connect() || error.is_timeout()) {
            Error::ZLibraryProxy
        } else {
            Error::ZLibraryMirror
        }
    }

    async fn get<T: DeserializeOwned>(&self, path: &str) -> Result<T, Error> {
        self.execute(self.http.get(self.url(path)?), Some(self.session()?))
            .await
    }

    async fn execute<T: DeserializeOwned>(
        &self,
        request: RequestBuilder,
        session: Option<&Session>,
    ) -> Result<T, Error> {
        let request = request
            .timeout(METADATA_TIMEOUT)
            .header(header::ACCEPT, "application/json")
            .header(header::USER_AGENT, "Lampbean")
            .header("source", "android");
        let request = match session {
            Some(session) => session.attach(request)?,
            None => request,
        };
        let mut response = request
            .send()
            .await
            .map_err(|error| self.network_error(error))?;
        let status = response.status();
        if status.is_redirection() || matches!(status.as_u16(), 513 | 517) {
            return Err(Error::ZLibraryMirror);
        }
        if response
            .content_length()
            .is_some_and(|n| n > transport::MAX_METADATA_BYTES)
        {
            return Err(Error::Limit);
        }
        let mut body = Vec::new();
        while let Some(chunk) = response
            .chunk()
            .await
            .map_err(|error| self.network_error(error))?
        {
            if (body.len() + chunk.len()) as u64 > transport::MAX_METADATA_BYTES {
                return Err(Error::Limit);
            }
            body.extend_from_slice(&chunk);
        }
        decode(status, &body, session.is_some())
    }

    async fn open_file(&self, url: Url) -> Result<Response, Error> {
        let same_origin = url.origin() == self.origin.origin();
        let request = self.http.get(url).header(header::USER_AGENT, "Lampbean");
        let request = if same_origin {
            self.session()?.attach(request)?
        } else {
            request
        };
        request
            .send()
            .await
            .map_err(|error| self.network_error(error))
    }
}

fn decode<T: DeserializeOwned>(
    status: StatusCode,
    body: &[u8],
    authenticated: bool,
) -> Result<T, Error> {
    let body = body.strip_prefix(b"\xef\xbb\xbf").unwrap_or(body);
    if let Ok(reply) = serde_json::from_slice::<Envelope<T>>(body) {
        if reply.success == 1 && status.is_success() {
            return Ok(reply.data);
        }
        let message = reply.error.unwrap_or_default().trim().to_ascii_lowercase();
        if message.contains("daily limit")
            || message.contains("download limit")
            || message.contains("download quota")
        {
            return Err(Error::ZLibraryQuota);
        }
        if authenticated
            && matches!(
                message.as_str(),
                "invalid credentials" | "please login" | "not authorized"
            )
        {
            return Err(Error::ZLibrarySession);
        }
        if status == StatusCode::TOO_MANY_REQUESTS || message.contains("rate limit") {
            return Err(Error::ZLibraryRateLimit);
        }
        if !authenticated && (status.is_client_error() || status.is_success()) {
            return Err(Error::ZLibraryLogin);
        }
        if status.is_success() || status.is_client_error() {
            return Err(Error::Denied);
        }
    }
    match status {
        StatusCode::UNAUTHORIZED if authenticated => Err(Error::ZLibrarySession),
        StatusCode::PROXY_AUTHENTICATION_REQUIRED => Err(Error::ZLibraryProxy),
        StatusCode::TOO_MANY_REQUESTS => Err(Error::ZLibraryRateLimit),
        StatusCode::NOT_FOUND => Err(Error::Missing),
        _ => Err(Error::ZLibraryMirror),
    }
}

#[async_trait]
impl RemoteData for Client {
    async fn scan(&self) -> Result<Vec<RemoteEntry>, Error> {
        Err(Error::Unsupported)
    }

    async fn read(&self, path: &str) -> Result<ByteStream, Error> {
        let (id, _) = path.split_once('/').ok_or(Error::Path)?;
        let reference = Reference::parse(id)?;
        let reply: FileReply = self.get(&format!("{}/file", reference.api_path())).await?;
        let mut url = download_target(&self.origin, &reply.link()?)?;
        for _ in 0..6 {
            let response = self.open_file(url.clone()).await?;
            let status = response.status();
            if status.is_redirection() {
                let location = response
                    .headers()
                    .get(header::LOCATION)
                    .and_then(|v| v.to_str().ok())
                    .ok_or(Error::Transport)?;
                url = download_target(&url, location)?;
                continue;
            }
            if status != StatusCode::OK {
                return Err(match status {
                    StatusCode::NOT_FOUND => Error::Missing,
                    StatusCode::PROXY_AUTHENTICATION_REQUIRED => Error::ZLibraryProxy,
                    StatusCode::TOO_MANY_REQUESTS => Error::ZLibraryRateLimit,
                    _ => Error::Denied,
                });
            }
            if response
                .headers()
                .get(header::CONTENT_TYPE)
                .and_then(|v| v.to_str().ok())
                .is_some_and(|mime| {
                    matches!(
                        mime.split(';').next().unwrap_or_default().trim(),
                        "text/html" | "application/xhtml+xml" | "application/json"
                    )
                })
            {
                return Err(Error::ZLibraryMirror);
            }
            return Ok(Box::pin(
                response
                    .bytes_stream()
                    .map(|chunk| chunk.map_err(|_| Error::Transport)),
            ));
        }
        Err(Error::Transport)
    }
}

#[cfg(test)]
mod tests;
