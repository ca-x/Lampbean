use std::{borrow::Cow, path::Path};

use chardetng::EncodingDetector;
use encoding_rs::Encoding;
use pulldown_cmark::{Event, HeadingLevel, Options, Parser, Tag, html::push_html};

use crate::{
    MAX_ENTRY, MAX_MARKUP, Publication, Result, TocEntry,
    archive::Archive,
    extension,
    html::{self, Asset, Links},
    invalid, pictures,
};

pub(super) fn decode(bytes: &[u8]) -> Result<Cow<'_, str>> {
    let (encoding, skip) = if let Some((encoding, skip)) = Encoding::for_bom(bytes) {
        (Some(encoding), skip)
    } else if bytes.starts_with(b"<\0?\0") {
        (Some(encoding_rs::UTF_16LE), 0)
    } else if bytes.starts_with(b"\0<\0?") {
        (Some(encoding_rs::UTF_16BE), 0)
    } else if let Ok(s) = std::str::from_utf8(bytes) {
        if s.contains('\0') {
            return Err(invalid("binary data in text document"));
        }
        return Ok(Cow::Borrowed(s));
    } else {
        let prefix = String::from_utf8_lossy(&bytes[..bytes.len().min(256)]);
        let declared = prefix
            .trim_start()
            .strip_prefix("<?xml")
            .and_then(|s| s.split_once("?>"))
            .and_then(|(s, _)| s.split_once("encoding"))
            .and_then(|(_, v)| v.trim_start().strip_prefix('='))
            .and_then(|v| {
                let v = v.trim_start();
                let quote = v.chars().next()?;
                if !matches!(quote, '\'' | '"') {
                    return None;
                }
                Encoding::for_label(v[1..].split(quote).next()?.as_bytes())
            });
        (declared, 0)
    };
    let encoding = encoding.unwrap_or_else(|| {
        let mut detector = EncodingDetector::new();
        detector.feed(bytes, true);
        detector.guess(None, true)
    });
    let (text, errors) = encoding.decode_without_bom_handling(&bytes[skip..]);
    if errors || text.contains('\0') {
        return Err(invalid("invalid text encoding"));
    }
    Ok(text)
}

pub(super) fn inspect(
    bytes: &[u8],
    markdown: bool,
    output: &Path,
    book: &mut Publication,
) -> Result<()> {
    let text = normalized(bytes)?;
    if markdown {
        return markdown_sections(&text, output, book, save);
    }
    let mut markup = String::new();
    let mut level = None;
    for page in text.split('\x0c') {
        let mut paragraph = false;
        for line in page.lines() {
            let heading = chapter_title(line.trim());
            if paragraph && (heading || line.trim().is_empty() || markup.len() >= 64 * 1024) {
                markup.push_str("</p>");
                paragraph = false;
            }
            if (heading || markup.len() >= 64 * 1024) && !markup.is_empty() {
                save(&markup, level.take(), output, book)?;
                markup.clear();
            }
            if heading {
                level = Some(1);
                markup.push_str("<h2>");
                html::escape_into(line.trim(), &mut markup);
                markup.push_str("</h2>");
            } else if !line.trim().is_empty() {
                markup.push_str(if paragraph { "<br>" } else { "<p>" });
                paragraph = true;
                html::escape_into(line, &mut markup);
            }
        }
        if paragraph {
            markup.push_str("</p>");
        }
        if !markup.is_empty() {
            save(&markup, level.take(), output, book)?;
            markup.clear();
        }
    }
    if book.parts.is_empty() {
        save("<p></p>", None, output, book)?;
    }
    Ok(())
}

fn normalized(bytes: &[u8]) -> Result<String> {
    let text = decode(bytes)?.replace("\r\n", "\n").replace('\r', "\n");
    if text.chars().any(|c| c.is_control() && !c.is_whitespace()) {
        return Err(invalid("binary data in text document"));
    }
    Ok(text)
}

fn chapter_title(line: &str) -> bool {
    if line.len() > 192 {
        return false;
    }
    let Some(rest) = line.strip_prefix('第') else {
        return false;
    };
    let suffix = rest.trim_start_matches(|c: char| {
        c.is_ascii_digit() || "０１２３４５６７８９〇零一二三四五六七八九十百千万两".contains(c)
    });
    let mut tail = suffix.chars();
    suffix.len() < rest.len()
        && matches!(tail.next(), Some('章' | '卷' | '回' | '节' | '部'))
        && tail
            .next()
            .is_none_or(|c| c.is_whitespace() || "：:、·—".contains(c))
}

// A ZIP is an explicit resource boundary. Never resolve a URL on the host filesystem.
pub(super) fn markdown_entry(zip: &Archive) -> Option<String> {
    let mut docs = zip
        .names()
        .filter(|name| matches!(extension(name).as_str(), "md" | "markdown"));
    let first = docs.next()?;
    if docs.next().is_none() {
        return Some(first.to_owned());
    }
    zip.names()
        .find(|name| {
            name.eq_ignore_ascii_case("index.md") || name.eq_ignore_ascii_case("readme.md")
        })
        .map(str::to_owned)
}

pub(super) fn markdown_bundle(
    zip: &mut Archive,
    entry: &str,
    output: &Path,
    book: &mut Publication,
) -> Result<()> {
    let text = normalized(&zip.read(entry, MAX_MARKUP)?)?;
    let mut links = Links::default();
    markdown_sections(&text, output, book, |markup, level, output, book| {
        let chapter = html::sanitize_bundle(markup, entry, &mut links, |path| {
            if !zip.contains(path)
                || !matches!(
                    extension(path).as_str(),
                    "png" | "jpg" | "jpeg" | "webp" | "gif" | "svg" | "bmp" | "tif" | "tiff"
                )
            {
                return Ok(None);
            }
            let bytes = zip.read(path, MAX_ENTRY)?;
            let (file, meta) = pictures::store_image(output, &bytes, extension(path) == "svg")?;
            Ok(Some(Asset::Image(file, meta)))
        })?;
        store(chapter, level, output, book)
    })
}

pub(super) fn standalone_html(bytes: &[u8], output: &Path, book: &mut Publication) -> Result<()> {
    // A standalone import has no packaged asset manifest. The shared HTML sanitizer
    // keeps document fragments while excluding scripts, stylesheet and image URLs.
    save(&decode(bytes)?, Some(1), output, book)
}

fn markdown_sections(
    text: &str,
    output: &Path,
    book: &mut Publication,
    mut save: impl FnMut(&str, Option<u32>, &Path, &mut Publication) -> Result<()>,
) -> Result<()> {
    let parser = Parser::new_ext(
        text,
        Options::ENABLE_TASKLISTS
            | Options::ENABLE_TABLES
            | Options::ENABLE_STRIKETHROUGH
            | Options::ENABLE_FOOTNOTES,
    );
    let mut events = Vec::new();
    let mut level = None;
    let mut depth = 0usize;
    let mut start = 0;
    for (evt, span) in parser.into_offset_iter() {
        // Unheaded manuals can be megabytes long. End at a full block so links,
        // tables and nested lists remain intact within each reading section.
        if depth == 0 && span.start.saturating_sub(start) >= 64 * 1024 && !events.is_empty() {
            let mut markup = String::new();
            push_html(&mut markup, events.drain(..));
            save(&markup, level.take(), output, book)?;
            start = span.start;
        }
        if depth == 0
            && let Event::Start(Tag::Heading { level: heading, .. }) = &evt
            && matches!(heading, HeadingLevel::H1 | HeadingLevel::H2)
        {
            if !events.is_empty() {
                let mut markup = String::new();
                push_html(&mut markup, events.drain(..));
                save(&markup, level, output, book)?;
            }
            start = span.start;
            level = Some(if *heading == HeadingLevel::H1 { 1 } else { 2 });
        }
        match evt {
            Event::Start(_) => depth += 1,
            Event::End(_) => depth = depth.saturating_sub(1),
            _ => {}
        }
        events.push(match evt {
            Event::TaskListMarker(done) => Event::Text(if done { "☑ " } else { "☐ " }.into()),
            other => other,
        });
    }
    let mut markup = String::new();
    push_html(&mut markup, events.into_iter());
    save(&markup, level, output, book)
}

fn save(markup: &str, level: Option<u32>, output: &Path, book: &mut Publication) -> Result<()> {
    store(
        html::sanitize(markup, "document", &Links::default())?,
        level,
        output,
        book,
    )
}

fn store(
    mut chapter: html::Section,
    level: Option<u32>,
    output: &Path,
    book: &mut Publication,
) -> Result<()> {
    let index = book.push_section(output, &mut chapter)?;
    if let (Some(level), Some(title)) = (level, chapter.heading) {
        if index == 0 && level == 1 && book.format != "txt" {
            book.title = title.clone();
        }
        book.toc.push(TocEntry {
            index,
            level,
            title,
        });
    }
    Ok(())
}
