//! OPDS Atom and JSON navigation and direct acquisition over the shared bookshelf transport.
mod json;

use std::{
    collections::{BTreeMap, HashSet, VecDeque},
    time::Duration,
};

use async_trait::async_trait;
use base64::{Engine, engine::general_purpose::STANDARD};
use futures_util::stream;
use http::{Request, StatusCode, header};
use opendal::{
    Buffer, HttpBody, HttpTransport,
    raw::{Operation, ServiceOperation, oio::ReadStream},
};
use roxmltree::{Document, Node, ParsingOptions};
use url::Url;

use crate::{
    ByteStream, Error, Field, MAX_ENTRIES, Options, Provider, RemoteData, RemoteEntry, is_book,
    transport::{Transport, validate_url},
    valid_relative,
};

const ATOM: &str = "http://www.w3.org/2005/Atom";
const XML: &str = "http://www.w3.org/XML/1998/namespace";
const DOWNLOAD: &str = "OpdsAcquisition";
const MAX_PAGES: usize = 256;
const MAX_SCAN_BYTES: usize = 64 * 1024 * 1024;

pub(super) fn provider() -> Provider {
    let fields = [
        ("feed_url", "Catalog feed URL", "url", true),
        ("username", "Username", "text", false),
        ("password", "Password", "password", false),
    ]
    .into_iter()
    .map(|(key, label, kind, required)| Field {
        key: key.into(),
        label: label.into(),
        kind: kind.into(),
        required,
        secret: kind == "password",
    })
    .collect();
    Provider {
        id: "opds".into(),
        label: "OPDS".into(),
        fields,
    }
}

pub(super) struct Catalog {
    root: Url,
    authorization: Option<String>,
    transport: Transport,
}

struct Book {
    entry: RemoteEntry,
    acquisition: Url,
}

impl Catalog {
    pub(super) fn new(options: Options, private: bool) -> Result<Self, Error> {
        let root = Url::parse(options.get("feed_url").ok_or(Error::Configuration)?)
            .map_err(|_| Error::Destination)?;
        let authorization = match (options.get("username"), options.get("password")) {
            (Some(user), Some(password)) if !user.contains(':') => Some(format!(
                "Basic {}",
                STANDARD.encode(format!("{user}:{password}"))
            )),
            (None, None) => None,
            _ => return Err(Error::Configuration),
        };
        validate_url(&root, private, authorization.is_some())?;
        let transport = Transport::new(private, authorization.is_some(), "opds", DOWNLOAD)?;
        Ok(Self {
            root,
            authorization,
            transport,
        })
    }

    async fn get(&self, url: &Url, op: Operation) -> Result<(Url, HttpBody), Error> {
        let mut request = Request::get(url.as_str()).extension(op);
        if op == Operation::Read {
            request = request.extension(ServiceOperation(DOWNLOAD));
        } else {
            request = request.header(header::ACCEPT, "application/opds+json, application/atom+xml;q=0.9, application/json;q=0.8, */*;q=0.1");
        }
        if url.origin() == self.root.origin()
            && let Some(auth) = &self.authorization
        {
            request = request.header(header::AUTHORIZATION, auth);
        }
        let response = self
            .transport
            .fetch(request.body(Buffer::new()).map_err(|_| Error::Path)?)
            .await?;
        match response.status() {
            StatusCode::OK => (),
            StatusCode::NOT_FOUND => return Err(Error::Missing),
            StatusCode::UNAUTHORIZED | StatusCode::FORBIDDEN => return Err(Error::Denied),
            _ => return Err(Error::Transport),
        }
        let (parts, body) = response.into_parts();
        let actual_url = parts
            .extensions
            .get::<Url>()
            .ok_or(Error::Transport)?
            .clone();
        Ok((actual_url, body))
    }

    async fn crawl(&self, wanted: Option<&str>) -> Result<BTreeMap<String, Book>, Error> {
        let mut scan = Scan::default();
        scan.enqueue(self.root.clone())?;
        let mut total_bytes = 0;
        while let Some(url) = scan.pending.pop_front() {
            let (base, mut body) = self.get(&url, Operation::List).await?;
            let bytes = body.to_buffer().await?.to_bytes();
            total_bytes += bytes.len();
            if total_bytes > MAX_SCAN_BYTES {
                return Err(Error::Limit);
            }
            let text = std::str::from_utf8(&bytes)
                .map_err(|_| Error::Transport)?
                .trim_start_matches('\u{feff}')
                .trim_start();
            if text.starts_with('{') {
                json::parse(&mut scan, &base, text)?;
            } else {
                scan.atom(&base, text)?;
            }
            if wanted.is_some_and(|key| scan.books.contains_key(key)) {
                break;
            }
        }
        Ok(scan.books)
    }

    async fn list(&self, wanted: Option<&str>) -> Result<BTreeMap<String, Book>, Error> {
        tokio::time::timeout(Duration::from_secs(120), self.crawl(wanted))
            .await
            .map_err(|_| Error::Limit)?
    }
}

#[derive(Default)]
struct Scan {
    pending: VecDeque<Url>,
    seen: HashSet<Url>,
    books: BTreeMap<String, Book>,
    entries: usize,
}

impl Scan {
    fn enqueue(&mut self, url: Url) -> Result<(), Error> {
        if self.seen.insert(url.clone()) {
            if self.seen.len() > MAX_PAGES {
                return Err(Error::Limit);
            }
            self.pending.push_back(url);
        }
        Ok(())
    }

    fn count_entry(&mut self) -> Result<(), Error> {
        self.entries += 1;
        if self.entries > MAX_ENTRIES {
            return Err(Error::Limit);
        }
        Ok(())
    }

    fn add_book(&mut self, book: Book) -> Result<(), Error> {
        let key = publication_key(&book.entry.path).ok_or(Error::Path)?;
        self.books.entry(key).or_insert(book);
        if self.books.len() > MAX_ENTRIES {
            return Err(Error::Limit);
        }
        Ok(())
    }

    fn atom(&mut self, base: &Url, xml: &str) -> Result<(), Error> {
        let doc = Document::parse_with_options(
            xml,
            ParsingOptions {
                nodes_limit: 80_000,
                ..ParsingOptions::default()
            },
        )
        .map_err(|_| Error::Transport)?;
        let feed = doc.root_element();
        if !feed.has_tag_name((ATOM, "feed")) {
            return Err(Error::Transport);
        }
        for node in feed.children() {
            if node.has_tag_name((ATOM, "link")) {
                if node.attribute("rel") == Some("next") || navigation(node, false) {
                    self.enqueue(link_url(base, node)?)?;
                }
                continue;
            }
            if !node.has_tag_name((ATOM, "entry")) {
                continue;
            }
            self.count_entry()?;
            // Partial publication entries can link to a full Atom entry. Only navigation
            // entries use an unqualified alternate link to point at another feed.
            let has_acquisition = node.children().any(|link| {
                link.has_tag_name((ATOM, "link"))
                    && link
                        .attribute("rel")
                        .is_some_and(|rel| rel.starts_with("http://opds-spec.org/acquisition"))
            });
            for (index, link) in node
                .children()
                .filter(|n| n.has_tag_name((ATOM, "link")))
                .enumerate()
            {
                if index >= 64 {
                    return Err(Error::Limit);
                }
                let rel = link.attribute("rel").unwrap_or("alternate");
                if navigation(link, !has_acquisition) {
                    self.enqueue(link_url(base, link)?)?;
                    continue;
                }
                match rel {
                    "http://opds-spec.org/acquisition"
                    | "http://opds-spec.org/acquisition/open-access" => {
                        if link.children().any(|node| {
                            node.has_tag_name((
                                "http://opds-spec.org/2010/catalog",
                                "indirectAcquisition",
                            ))
                        }) {
                            continue;
                        }
                        let url = link_url(base, link)?;
                        let mime = link
                            .attribute("type")
                            .unwrap_or("")
                            .split(';')
                            .next()
                            .unwrap_or("")
                            .trim()
                            .to_ascii_lowercase();
                        if let Some(book) = acquisition(
                            atom_text(node, "id"),
                            atom_text(node, "title"),
                            atom_text(node, "updated"),
                            link.attribute("length").and_then(|s| s.parse().ok()),
                            url,
                            &mime,
                        )? {
                            self.add_book(book)?;
                        }
                    }
                    _ => (),
                }
            }
        }
        Ok(())
    }
}

fn navigation(node: Node<'_, '_>, allow_alternate: bool) -> bool {
    let rel = node.attribute("rel").unwrap_or("alternate");
    let explicit = matches!(
        rel,
        "subsection"
            | "http://opds-spec.org/subsection"
            | "http://opds-spec.org/crawlable"
            | "http://opds-spec.org/sort/new"
            | "http://opds-spec.org/sort/popular"
    );
    if !(explicit || allow_alternate && rel == "alternate") {
        return false;
    }
    let mut mime = node
        .attribute("type")
        .unwrap_or("")
        .split(';')
        .map(str::trim);
    match mime.next() {
        Some("") if explicit => true,
        Some(media) if media.eq_ignore_ascii_case("application/atom+xml") => !mime
            .filter_map(|param| param.split_once('='))
            .any(|(key, value)| {
                key.trim().eq_ignore_ascii_case("type")
                    && value.trim().trim_matches('"').eq_ignore_ascii_case("entry")
            }),
        _ => false,
    }
}

fn link_url(base: &Url, node: Node<'_, '_>) -> Result<Url, Error> {
    let mut url = base.clone();
    let bases: Vec<_> = node
        .ancestors()
        .filter_map(|n| n.attribute((XML, "base")))
        .collect();
    for part in bases.into_iter().rev() {
        if part.len() > 16 * 1024 {
            return Err(Error::Limit);
        }
        url = url.join(part).map_err(|_| Error::Destination)?;
    }
    let href = node.attribute("href").ok_or(Error::Destination)?;
    resolve_href(&url, href, base.scheme())
}

fn resolve_href(base: &Url, href: &str, source_scheme: &str) -> Result<Url, Error> {
    if href.len() > 16 * 1024 {
        return Err(Error::Limit);
    }
    let mut url = base.join(href).map_err(|_| Error::Destination)?;
    if href.is_empty()
        || !matches!(url.scheme(), "https" | "http")
        || (source_scheme == "https" && url.scheme() != "https")
        || !url.username().is_empty()
        || url.password().is_some()
    {
        return Err(Error::Destination);
    }
    url.set_fragment(None);
    Ok(url)
}

fn atom_text<'a>(node: Node<'a, '_>, tag: &str) -> Option<&'a str> {
    node.children()
        .find(|n| n.has_tag_name((ATOM, tag)))?
        .text()
        .map(str::trim)
        .filter(|s| !s.is_empty())
}

/// Returns the OPDS publication and representation identity independent of its display title.
pub fn publication_key(path: &str) -> Option<String> {
    let (digest, name) = path.split_once('/')?;
    if digest.len() != 64 || !digest.bytes().all(|c| c.is_ascii_hexdigit()) || name.contains('/') {
        return None;
    }
    let (_, extension) = name.rsplit_once('.')?;
    Some(format!("{digest}.{extension}"))
}

fn acquisition(
    id: Option<&str>,
    title: Option<&str>,
    version: Option<&str>,
    size: Option<u64>,
    url: Url,
    mime: &str,
) -> Result<Option<Book>, Error> {
    let extension = match mime {
        "application/epub+zip" => "epub",
        "application/pdf" => "pdf",
        "application/x-mobipocket-ebook" => "mobi",
        "application/x-fictionbook+xml" => "fb2",
        "application/vnd.comicbook+zip" | "application/x-cbz" => "cbz",
        "text/plain" => "txt",
        "text/markdown" => "md",
        "text/html" | "application/xhtml+xml" => "html",
        _ if is_book(url.path()) => url.path().rsplit_once('.').ok_or(Error::Path)?.1,
        _ => return Ok(None),
    };
    // Atom IDs survive expiring download URLs. Only a title and an opaque digest enter history.
    let id = id.unwrap_or(url.as_str());
    if id.len() > 16 * 1024 {
        return Err(Error::Limit);
    }
    let title: String = title
        .unwrap_or("Book")
        .chars()
        .map(|c| {
            if c.is_control() || matches!(c, '/' | '\\' | ':' | '*' | '?' | '"' | '<' | '>' | '|') {
                '_'
            } else {
                c
            }
        })
        .take(100)
        .collect();
    let title = title.trim_matches([' ', '.']);
    let title = if title.is_empty() { "Book" } else { title };
    let path = format!(
        "{}/{title}.{}",
        blake3::hash(id.as_bytes()).to_hex(),
        extension.to_ascii_lowercase()
    );
    if version.is_some_and(|s| s.len() > 1024) {
        return Err(Error::Limit);
    }
    Ok(Some(Book {
        entry: RemoteEntry {
            path,
            size,
            version: version.map(str::to_owned),
        },
        acquisition: url,
    }))
}

#[async_trait]
impl RemoteData for Catalog {
    async fn scan(&self) -> Result<Vec<RemoteEntry>, Error> {
        Ok(self
            .list(None)
            .await?
            .into_values()
            .map(|b| b.entry)
            .collect())
    }

    async fn read(&self, path: &str) -> Result<ByteStream, Error> {
        if !valid_relative(path) || !is_book(path) {
            return Err(Error::Path);
        }
        let key = publication_key(path).ok_or(Error::Path)?;
        let book = self
            .list(Some(&key))
            .await?
            .remove(&key)
            .ok_or(Error::Missing)?;
        let (_, body) = self.get(&book.acquisition, Operation::Read).await?;
        Ok(Box::pin(stream::try_unfold(body, |mut body| async move {
            let buffer = body.read().await.map_err(Error::from)?;
            Ok((!buffer.is_empty()).then(|| (buffer.to_bytes(), body)))
        })))
    }
}
