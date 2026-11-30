use std::{collections::HashMap, path::Path};

use base64::{Engine, engine::general_purpose::STANDARD};
use roxmltree::Node;

use crate::{
    FormatError, MAX_PAGES, Publication, Result, TocEntry,
    epub::{child, node_text},
    html::{self, Asset, Links},
    invalid, pictures,
    reflow::decode,
    xml,
};

struct Chapter<'a, 'd> {
    nodes: Vec<Node<'a, 'd>>,
    id: Option<&'a str>,
    level: u32,
}

fn chapters<'a, 'd>(
    node: Node<'a, 'd>,
    level: u32,
    result: &mut Vec<Chapter<'a, 'd>>,
) -> Result<()> {
    if level > 128 {
        return Err(FormatError::Limit("FB2 section nesting"));
    }
    let mut id = node.attribute("id");
    let mut nodes = Vec::new();
    for element in node.children().filter(Node::is_element) {
        if element.has_tag_name("section") {
            if !nodes.is_empty() {
                result.push(Chapter {
                    nodes: std::mem::take(&mut nodes),
                    id: id.take(),
                    level: level.max(1),
                });
            }
            chapters(element, level + 1, result)?;
        } else {
            nodes.push(element);
        }
    }
    if !nodes.is_empty() {
        result.push(Chapter {
            nodes,
            id,
            level: level.max(1),
        });
    }
    if result.len() > MAX_PAGES {
        return Err(FormatError::Limit("FB2 section count"));
    }
    Ok(())
}

fn href<'a>(node: Node<'a, '_>) -> Option<&'a str> {
    node.attributes()
        .find(|a| a.name() == "href")?
        .value()
        .strip_prefix('#')
}

pub(super) fn inspect(bytes: &[u8], output: &Path, book: &mut Publication) -> Result<()> {
    let source = decode(bytes)?;
    let doc = xml(&source)?;
    let root = doc.root_element();
    if !root.has_tag_name("FictionBook") {
        return Err(invalid("missing FictionBook root"));
    }
    let mut links = Links::default();
    let mut pictures = HashMap::new();
    for bin in root.children().filter(|n| n.has_tag_name("binary")) {
        let (Some(id), Some(mime)) = (bin.attribute("id"), bin.attribute("content-type")) else {
            continue;
        };
        if !mime.starts_with("image/") {
            continue;
        }
        let b64: Vec<_> = bin
            .children()
            .filter(Node::is_text)
            .filter_map(|n| n.text())
            .flat_map(str::bytes)
            .filter(|b| !b.is_ascii_whitespace())
            .collect();
        let bytes = STANDARD.decode(b64).map_err(invalid)?;
        let (file, meta) = pictures::store_image(output, &bytes, mime == "image/svg+xml")?;
        pictures.insert(id, file.clone());
        links.assets.insert(file.clone(), Asset::Image(file, meta));
    }
    if let Some(info) = child(root, "description").and_then(|d| child(d, "title-info")) {
        if let Some(s) = child(info, "book-title")
            .map(node_text)
            .filter(|s| !s.is_empty())
        {
            book.title = s;
        }
        book.lang = child(info, "lang").map(node_text).unwrap_or_default();
        book.authors = info
            .children()
            .filter(|n| n.has_tag_name("author"))
            .map(|n| {
                let names = ["first-name", "middle-name", "last-name"]
                    .into_iter()
                    .filter_map(|key| child(n, key))
                    .map(node_text)
                    .collect::<Vec<_>>()
                    .join(" ");
                if names.is_empty() {
                    child(n, "nickname").map(node_text).unwrap_or_default()
                } else {
                    names
                }
            })
            .filter(|s| !s.is_empty())
            .collect::<Vec<_>>()
            .join(", ");
        if let Some(file) = child(info, "coverpage")
            .and_then(|c| child(c, "image"))
            .and_then(href)
            .and_then(|id| pictures.get(id))
        {
            book.cover = Some(format!("resources/{file}"));
        }
    }
    let mut spine = Vec::new();
    for body in root.children().filter(|n| n.has_tag_name("body")) {
        chapters(body, 0, &mut spine)?;
    }
    let mut targets = HashMap::new();
    for (i, c) in spine.iter().enumerate() {
        links.sections.insert(format!("{i}.xhtml"), i as u32);
        for id in c.id.into_iter().chain(
            c.nodes
                .iter()
                .flat_map(|n| n.descendants().filter_map(|d| d.attribute("id"))),
        ) {
            targets.entry(id).or_insert(i);
        }
    }
    for (i, c) in spine.into_iter().enumerate() {
        let mut markup = String::from("<section");
        if let Some(id) = c.id {
            html::attr(&mut markup, "id", id);
        }
        markup.push('>');
        for n in c.nodes {
            element(n, &pictures, &targets, &mut markup, 0)?;
        }
        markup.push_str("</section>");
        let mut section = html::sanitize(&markup, &format!("{i}.xhtml"), &links)?;
        let index = book.push_section(output, &mut section)?;
        if let Some(title) = section.heading {
            book.toc.push(TocEntry {
                index,
                title,
                level: c.level,
            });
        }
    }
    Ok(())
}

fn element(
    node: Node<'_, '_>,
    pictures: &HashMap<&str, String>,
    targets: &HashMap<&str, usize>,
    out: &mut String,
    depth: usize,
) -> Result<()> {
    if depth > 128 {
        return Err(FormatError::Limit("FB2 nesting"));
    }
    if node.is_text() {
        html::escape_into(node.text().unwrap_or_default(), out);
        return Ok(());
    }
    let tag = match node.tag_name().name() {
        "title" => "h2",
        "subtitle" => "h3",
        "p" if node
            .parent_element()
            .is_some_and(|p| p.has_tag_name("title")) =>
        {
            "span"
        }
        "p" | "strong" | "sub" | "sup" | "code" | "a" | "table" | "tr" | "td" | "th" => {
            node.tag_name().name()
        }
        "emphasis" => "em",
        "strikethrough" => "s",
        "epigraph" | "cite" => "blockquote",
        "text-author" => "cite",
        "poem" | "stanza" | "v" => "div",
        "empty-line" => {
            out.push_str("<br>");
            return Ok(());
        }
        "image" => {
            if let Some(file) = href(node).and_then(|id| pictures.get(id)) {
                out.push_str("<img");
                html::attr(out, "src", file);
                if let Some(alt) = node.attribute("alt") {
                    html::attr(out, "alt", alt);
                }
                out.push('>');
            }
            return Ok(());
        }
        _ => "span",
    };
    out.push('<');
    out.push_str(tag);
    if let Some(id) = node.attribute("id") {
        html::attr(out, "id", id);
    }
    if tag == "a"
        && let Some(id) = href(node)
        && let Some(i) = targets.get(id)
    {
        html::attr(out, "href", &format!("{i}.xhtml#{id}"));
    }
    out.push('>');
    for child in node.children() {
        element(child, pictures, targets, out, depth + 1)?;
    }
    out.push_str("</");
    out.push_str(tag);
    out.push('>');
    if tag == "span" && node.has_tag_name("p") {
        out.push(' ');
    }
    Ok(())
}
