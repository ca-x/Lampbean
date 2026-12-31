//! Blocking document import and reading operations for Lampbean. All page and section indices are zero-based.

mod annotations;
mod archive;
mod code;
pub use annotations::{PdfMark, PdfMarkStyle, annotated_pdf};
mod css;
mod epub;
mod fb2;
mod fonts;
pub use fonts::ttc_face;
mod html;
mod layout;
pub use layout::{PageLayout, page_layout};
mod pdf;
mod pictures;
pub use pictures::shelf_thumbnail;
mod reflow;

#[cfg(all(
    feature = "local-tools",
    not(any(target_os = "android", target_os = "ios"))
))]
mod desktop;
#[cfg(not(all(
    feature = "local-tools",
    not(any(target_os = "android", target_os = "ios"))
)))]
#[path = "portable.rs"]
mod desktop;

use std::{
    fs::{self, File},
    io::{self, BufReader, Read, Write},
    path::Path,
};

use serde::{Deserialize, Serialize};
use thiserror::Error;

const MIB: u64 = 1024 * 1024;
const MAX_BOOK: u64 = 256 * MIB;
const MAX_ENTRY: u64 = 64 * MIB;
const MAX_MARKUP: u64 = 12 * MIB;
const MAX_PAGES: usize = 12_000;
const INDEX_FILE: &str = "format-index.json";

/// Publication metadata and search text for each page or section in reading order.
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
pub struct Publication {
    /// Book title, with the display filename as fallback.
    pub title: String,
    /// Authors in publication order.
    pub authors: String,
    /// Language tag supplied by the book, or an empty string when unknown.
    pub lang: String,
    /// Lowercase format of the original file.
    pub format: String,
    /// Either "fixed" or "reflow".
    pub kind: String,
    /// Page count for fixed layouts, section count for reflowable documents.
    pub pages: u32,
    /// Plain text for each page or section, including empty entries for scans.
    pub parts: Vec<String>,
    /// Navigation entries in reading order.
    pub toc: Vec<TocEntry>,
    /// Output-relative path to the cover, when available.
    pub cover: Option<String>,
    /// Display dimensions for fixed pages, after rotation.
    #[serde(default)]
    pub page_meta: Vec<PageMeta>,
}

/// A navigation destination. The first outline level is one.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct TocEntry {
    /// Display label.
    pub title: String,
    /// Zero-based page or section.
    pub index: u32,
    /// Nesting depth, starting at one.
    pub level: u32,
}

/// Dimensions in PDF points or source image pixels, in display orientation.
#[derive(Clone, Copy, Debug, PartialEq, Serialize, Deserialize)]
pub struct PageMeta {
    /// Display width.
    pub width: f32,
    /// Display height.
    pub height: f32,
    /// Clockwise rotation applied to the original PDF page, in degrees.
    pub rotation: u16,
}

/// A selectable word with coordinates relative to the top-left of the displayed page.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct TextBlock {
    /// Recognized or native text.
    pub text: String,
    /// Normalized left, top, right and bottom edges.
    pub rect: [f32; 4],
    /// OCR confidence from zero to one. Native text has no confidence score.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub confidence: Option<f32>,
}

/// Import, rendering and optional tool failures.
#[derive(Debug, Error)]
#[non_exhaustive]
pub enum FormatError {
    /// The file is malformed or the requested operation does not apply to it.
    #[error("invalid document or request: {0}")]
    Invalid(String),
    /// The original format or encryption is unsupported.
    #[error("unsupported document: {0}")]
    Unsupported(String),
    /// An input or derived asset exceeded a processing limit.
    #[error("document exceeds the {0} limit")]
    Limit(&'static str),
    /// An optional runtime tool is missing or disabled for this platform.
    #[error("{0} is unavailable on this installation")]
    Unavailable(&'static str),
    /// An optional executable reported a failure or timed out.
    #[error("{0}")]
    Tool(String),
    /// Input or output could not be accessed.
    #[error(transparent)]
    Io(#[from] io::Error),
    /// Generated index data could not be read or written.
    #[error(transparent)]
    Json(#[from] serde_json::Error),
}
type Result<T> = std::result::Result<T, FormatError>;

fn invalid(message: impl std::fmt::Display) -> FormatError {
    FormatError::Invalid(message.to_string())
}

#[derive(Debug, Serialize, Deserialize)]
enum Source {
    Sections,
    OriginalPdf,
    ConvertedPdf,
    OriginalImage,
    Images(Vec<String>),
}

#[derive(Debug, Serialize, Deserialize)]
struct Layout {
    source: Source,
    pages: u32,
    page_meta: Vec<PageMeta>,
}

impl Layout {
    fn open(output: &Path) -> Result<Self> {
        Ok(serde_json::from_reader(BufReader::new(File::open(
            output.join(INDEX_FILE),
        )?))?)
    }

    fn fixed(&self, n: u32) -> Result<&PageMeta> {
        self.page_meta
            .get(n as usize)
            .ok_or_else(|| invalid("fixed page out of range"))
    }
}

fn read_limited(path: &Path, limit: u64) -> Result<Vec<u8>> {
    let file = File::open(path)?;
    if file.metadata()?.len() > limit {
        return Err(FormatError::Limit("file size"));
    }
    let mut bytes = Vec::new();
    file.take(limit + 1).read_to_end(&mut bytes)?;
    if bytes.len() as u64 > limit {
        return Err(FormatError::Limit("file size"));
    }
    Ok(bytes)
}

fn write_asset(path: &Path, data: &[u8]) -> Result<()> {
    let parent = path
        .parent()
        .ok_or_else(|| invalid("invalid output path"))?;
    fs::create_dir_all(parent)?;
    let mut file = tempfile::NamedTempFile::new_in(parent)?;
    file.write_all(data)?;
    file.persist(path).map_err(|err| err.error)?;
    Ok(())
}

fn resource(output: &Path, ext: &str, bytes: &[u8]) -> Result<String> {
    let name = format!("{}.{ext}", blake3::hash(bytes).to_hex());
    write_asset(&output.join("resources").join(&name), bytes)?;
    Ok(name)
}

fn xml(s: &str) -> Result<roxmltree::Document<'_>> {
    let options = roxmltree::ParsingOptions {
        nodes_limit: 500_000,
        // EPUB 2 NCX and Poppler XHTML often declare an external public DTD. No
        // entity resolver is installed, and book-supplied declarations are rejected.
        allow_dtd: !s.contains("<!ENTITY"),
        ..Default::default()
    };
    roxmltree::Document::parse_with_options(s, options).map_err(invalid)
}

fn extension(name: &str) -> String {
    name.rsplit_once('.')
        .map_or("", |(_, ext)| ext)
        .to_ascii_lowercase()
}

impl Publication {
    fn push_section(&mut self, output: &Path, section: &mut html::Section) -> Result<u32> {
        if self.parts.len() >= MAX_PAGES {
            return Err(FormatError::Limit("section count"));
        }
        let n = self.parts.len() as u32;
        write_asset(
            &output.join(format!("sections/{n}.html")),
            section.html.as_bytes(),
        )?;
        self.parts.push(std::mem::take(&mut section.text));
        Ok(n)
    }
}

/// Inspects a hash-named blob and writes relocatable derived assets in a book-specific directory.
///
/// Pass the original display filename for format hints and the title fallback. The caller can
/// publish the entire directory atomically after this returns. The input file is opened read-only.
///
/// # Errors
/// Returns an error for unreadable, invalid, oversized or unsupported books.
pub fn inspect(name: &str, original: &Path, output: &Path) -> Result<Publication> {
    inspect_with_limit(name, original, output, MAX_BOOK)
}

/// Inspect an upload with the service's original-file limit. Parser and expanded-content
/// budgets apply independently.
///
/// # Errors
/// Returns the same parsing and I/O errors as [`inspect`].
pub fn inspect_with_limit(
    name: &str,
    original: &Path,
    output: &Path,
    max_bytes: u64,
) -> Result<Publication> {
    let file = File::open(original)?;
    let original_size = file.metadata()?.len();
    if original_size > max_bytes {
        return Err(FormatError::Limit("original size"));
    }
    let mut head = Vec::new();
    file.take(2048).read_to_end(&mut head)?;
    let display = name.rsplit(['/', '\\']).next().unwrap_or(name);
    let ext = extension(display);
    let mut book = Publication {
        title: Path::new(display)
            .file_stem()
            .and_then(|s| s.to_str())
            .unwrap_or(display)
            .to_owned(),
        format: ext.clone(),
        ..Publication::default()
    };
    fs::create_dir_all(output)?;
    let source = if head.starts_with(b"%PDF-")
        || (ext == "pdf" && head.windows(5).take(1024).any(|s| s == b"%PDF-"))
    {
        book.format = "pdf".into();
        pdf::inspect(original, output, &mut book)?;
        Source::OriginalPdf
    } else if head.starts_with(b"PK\x03\x04") || head.starts_with(b"PK\x05\x06") {
        let mut zip = archive::Archive::open(original)?;
        if zip.contains("META-INF/container.xml") || ext == "epub" {
            book.format = "epub".into();
            epub::inspect(&mut zip, output, &mut book)?
        } else if ext != "mdz"
            && let Some(entry) = zip.single_fb2()
        {
            book.format = "fb2".into();
            fb2::inspect(&zip.read(&entry, MAX_ENTRY)?, output, &mut book)?;
            Source::Sections
        } else if matches!(ext.as_str(), "zip" | "mdz")
            && let Some(entry) = reflow::markdown_entry(&zip)
        {
            book.format = "md.zip".into();
            reflow::markdown_bundle(&mut zip, &entry, output, &mut book)?;
            Source::Sections
        } else if ext == "mdz" {
            return Err(invalid(
                "MDZ needs a single Markdown file or a root index.md or README.md",
            ));
        } else if ext == "fbz" {
            return Err(invalid("FBZ needs a single FictionBook file"));
        } else {
            book.format = "cbz".into();
            pictures::comic(&mut zip, output, &mut book)?
        }
    } else if original_size > MAX_BOOK {
        return Err(FormatError::Limit("original size for this format"));
    } else if let Ok(format) = image::guess_format(&head) {
        book.format = pictures::extension(format)?.into();
        pictures::single(original, output, &mut book)?;
        Source::OriginalImage
    } else if head.starts_with(b"AT&TFORM") || matches!(ext.as_str(), "djvu" | "djv") {
        book.format = "djvu".into();
        desktop::convert_pdf(original, output)?;
        pdf::inspect(&output.join("converted.pdf"), output, &mut book)?;
        Source::ConvertedPdf
    } else if matches!(ext.as_str(), "mobi" | "azw" | "azw3" | "prc")
        || head.get(60..68) == Some(b"BOOKMOBI")
    {
        if !matches!(ext.as_str(), "mobi" | "azw" | "azw3" | "prc") {
            book.format = "mobi".into();
        }
        desktop::convert_epub(original, output, &book.format)?;
        epub::inspect(
            &mut archive::Archive::open(&output.join("converted.epub"))?,
            output,
            &mut book,
        )?
    } else if ext == "fb2" || head.windows(12).any(|w| w == b"<FictionBook") {
        book.format = "fb2".into();
        fb2::inspect(&read_limited(original, MAX_ENTRY)?, output, &mut book)?;
        Source::Sections
    } else if matches!(ext.as_str(), "html" | "htm" | "xhtml") {
        book.format = "html".into();
        reflow::standalone_html(&read_limited(original, MAX_MARKUP)?, output, &mut book)?;
        Source::Sections
    } else if matches!(ext.as_str(), "txt" | "text" | "md" | "markdown") {
        let markdown = matches!(ext.as_str(), "md" | "markdown");
        book.format = if markdown { "md" } else { "txt" }.into();
        reflow::inspect(
            &read_limited(original, MAX_MARKUP)?,
            markdown,
            output,
            &mut book,
        )?;
        Source::Sections
    } else {
        return Err(FormatError::Unsupported(ext));
    };
    if book.parts.is_empty() {
        return Err(invalid("book contains no readable pages or sections"));
    }
    book.pages = book.parts.len() as u32;
    book.kind = if matches!(source, Source::Sections) {
        "reflow"
    } else {
        "fixed"
    }
    .into();
    let layout = Layout {
        source,
        pages: book.pages,
        page_meta: book.page_meta.clone(),
    };
    write_asset(&output.join(INDEX_FILE), &serde_json::to_vec(&layout)?)?;
    Ok(book)
}

/// Returns sanitized HTML for one reflowable section.
///
/// # Errors
/// Returns an error for fixed layouts, out-of-range indices or missing assets.
pub fn section(output: &Path, n: u32) -> Result<String> {
    let layout = Layout::open(output)?;
    if n >= layout.pages || !matches!(layout.source, Source::Sections) {
        return Err(invalid("section out of range"));
    }
    Ok(fs::read_to_string(
        output.join(format!("sections/{n}.html")),
    )?)
}

/// Reads a contiguous offline batch, opening the layout once. Large individual
/// chapters stay on the single-section path instead of growing the JSON buffer.
///
/// # Errors
/// Returns an error for fixed layouts, out-of-range starts or missing assets.
pub fn section_batch(output: &Path, start: u32) -> Result<Vec<String>> {
    let layout = Layout::open(output)?;
    if start >= layout.pages || !matches!(layout.source, Source::Sections) {
        return Err(invalid("section out of range"));
    }
    let mut remaining = MIB;
    let mut sections = Vec::new();
    for n in (start..layout.pages).take(256) {
        let path = output.join(format!("sections/{n}.html"));
        let html = match read_limited(&path, remaining) {
            Ok(bytes) => String::from_utf8(bytes).map_err(invalid)?,
            Err(FormatError::Limit(_)) => break,
            Err(error) => return Err(error),
        };
        remaining -= html.len() as u64;
        sections.push(html);
    }
    Ok(sections)
}

/// Renders a fixed page in display orientation as PNG. A scale of one uses points or source pixels.
///
/// # Errors
/// Returns an error for an invalid scale, missing page or unavailable PDF rasterizer.
pub fn render(original: &Path, output: &Path, n: u32, scale: f32) -> Result<Vec<u8>> {
    let layout = Layout::open(output)?;
    render_page(original, output, &layout, n, scale)
}

fn render_page(
    original: &Path,
    output: &Path,
    layout: &Layout,
    n: u32,
    scale: f32,
) -> Result<Vec<u8>> {
    let meta = layout.fixed(n)?;
    let (w, h) = pictures::render_size(meta, scale)?;
    match &layout.source {
        Source::OriginalPdf => desktop::render_pdf(original, output, n, w.max(h)),
        Source::ConvertedPdf => {
            desktop::render_pdf(&output.join("converted.pdf"), output, n, w.max(h))
        }
        Source::OriginalImage => pictures::render(original, w, h),
        Source::Images(names) => {
            let name = names
                .get(n as usize)
                .ok_or_else(|| invalid("missing page image"))?;
            pictures::render(&output.join("resources").join(name), w, h)
        }
        Source::Sections => Err(invalid("reflowable document has no fixed page")),
    }
}

/// Returns OCR words when available, otherwise native PDF words or an empty list.
///
/// # Errors
/// Returns an error for an invalid fixed page or unreadable saved text.
pub fn page_text(output: &Path, n: u32) -> Result<Vec<TextBlock>> {
    Layout::open(output)?.fixed(n)?;
    for dir in ["ocr", "native"] {
        match File::open(output.join(format!("{dir}/{n}.json"))) {
            Ok(file) => return Ok(serde_json::from_reader(BufReader::new(file))?),
            Err(e) if e.kind() == io::ErrorKind::NotFound => {}
            Err(e) => return Err(e.into()),
        }
    }
    Ok(Vec::new())
}

/// Recognizes words on one fixed page and atomically persists its normalized text layer.
///
/// # Errors
/// Returns an error for invalid pages, missing language data or unavailable OCR tools.
pub fn ocr(original: &Path, output: &Path, n: u32, lang: &str) -> Result<Vec<TextBlock>> {
    desktop::ocr(original, output, n, lang)
}

/// Builds a searchable PDF copy from all fixed pages in their original order.
///
/// # Errors
/// Returns an error for reflowable books, unavailable rendering/OCR tools or oversized exports.
pub fn searchable_pdf(original: &Path, output: &Path, lang: &str) -> Result<Vec<u8>> {
    desktop::searchable_pdf(original, output, lang)
}
