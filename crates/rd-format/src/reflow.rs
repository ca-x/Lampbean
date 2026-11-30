use std::{borrow::Cow, path::Path};

use chardetng::EncodingDetector;
use encoding_rs::Encoding;
use pulldown_cmark::{Event, HeadingLevel, Options, Parser, Tag, html::push_html};

use crate::{
    Publication, Result, TocEntry,
    html::{self, Links},
    invalid,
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
    let text = decode(bytes)?;
    let text = text.replace("\r\n", "\n").replace('\r', "\n");
    if text.chars().any(|c| c.is_control() && !c.is_whitespace()) {
        return Err(invalid("binary data in text document"));
    }
    if markdown {
        return markdown_sections(&text, output, book);
    }
    let mut markup = String::new();
    for page in text.split('\x0c') {
        for para in page.split("\n\n").filter(|s| !s.trim().is_empty()) {
            if markup.len() >= 64 * 1024 {
                save(&markup, None, output, book)?;
                markup.clear();
            }
            markup.push_str("<p>");
            for (i, line) in para.trim_end().lines().enumerate() {
                if i > 0 {
                    markup.push_str("<br>");
                }
                html::escape_into(line, &mut markup);
            }
            markup.push_str("</p>");
        }
        if !markup.is_empty() {
            save(&markup, None, output, book)?;
            markup.clear();
        }
    }
    if book.parts.is_empty() {
        save("<p></p>", None, output, book)?;
    }
    Ok(())
}

pub(super) fn standalone_html(bytes: &[u8], output: &Path, book: &mut Publication) -> Result<()> {
    // A standalone import has no packaged asset manifest. The shared HTML sanitizer
    // keeps document fragments while excluding scripts, stylesheet and image URLs.
    save(&decode(bytes)?, Some(1), output, book)
}

fn markdown_sections(text: &str, output: &Path, book: &mut Publication) -> Result<()> {
    let parser = Parser::new_ext(
        text,
        Options::ENABLE_TABLES | Options::ENABLE_STRIKETHROUGH | Options::ENABLE_FOOTNOTES,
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
        events.push(evt);
    }
    let mut markup = String::new();
    push_html(&mut markup, events.into_iter());
    save(&markup, level, output, book)
}

fn save(markup: &str, level: Option<u32>, output: &Path, book: &mut Publication) -> Result<()> {
    let mut chapter = html::sanitize(markup, "document", &Links::default())?;
    let index = book.push_section(output, &mut chapter)?;
    if let (Some(level), Some(title)) = (level, chapter.heading) {
        if index == 0 && level == 1 {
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
