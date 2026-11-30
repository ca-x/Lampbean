use std::{
    collections::{HashMap, HashSet},
    path::Path,
};

use roxmltree::Node;

use crate::{
    FormatError, MAX_ENTRY, MAX_MARKUP, MAX_PAGES, Publication, Result, Source, TocEntry,
    archive::{Archive, resolve},
    css,
    html::{self, Asset, Links, Section},
    invalid, pictures,
    reflow::decode,
    resource, xml,
};

struct Item<'a> {
    id: &'a str,
    path: String,
    media: &'a str,
    properties: &'a str,
    fallback: Option<&'a str>,
}

impl Item<'_> {
    fn property(&self, name: &str) -> bool {
        self.properties.split_ascii_whitespace().any(|p| p == name)
    }
    fn readable(&self) -> bool {
        matches!(self.media, "application/xhtml+xml" | "text/html")
            || self.media.starts_with("image/")
    }
}

pub(super) fn node_text(node: Node<'_, '_>) -> String {
    let s: String = node
        .descendants()
        .filter(Node::is_text)
        .filter_map(|n| n.text())
        .collect();
    html::compact(&s)
}

pub(super) fn child<'a, 'd>(node: Node<'a, 'd>, name: &str) -> Option<Node<'a, 'd>> {
    node.children().find(|n| n.has_tag_name(name))
}

fn markup(zip: &mut Archive, name: &str) -> Result<String> {
    Ok(decode(&zip.read(name, MAX_MARKUP)?)?.into_owned())
}

pub(super) fn inspect(zip: &mut Archive, output: &Path, book: &mut Publication) -> Result<Source> {
    let container = markup(zip, "META-INF/container.xml")?;
    let container = xml(&container)?;
    let root = container
        .descendants()
        .filter(|n| n.has_tag_name("rootfile"))
        .filter_map(|n| n.attribute("full-path").and_then(|p| resolve("", p)))
        .find(|p| zip.contains(p))
        .ok_or_else(|| invalid("EPUB has no package document"))?;
    let opf = markup(zip, &root)?;
    let package = xml(&opf)?;
    let package = package.root_element();
    let metadata = child(package, "metadata").ok_or_else(|| invalid("missing EPUB metadata"))?;
    if let Some(s) = child(metadata, "title")
        .map(node_text)
        .filter(|s| !s.is_empty())
    {
        book.title = s;
    }
    book.authors = metadata
        .children()
        .filter(|n| n.has_tag_name("creator"))
        .map(node_text)
        .collect::<Vec<_>>()
        .join(", ");
    book.lang = child(metadata, "language")
        .map(node_text)
        .unwrap_or_default();
    let items: Vec<_> = child(package, "manifest")
        .ok_or_else(|| invalid("missing EPUB manifest"))?
        .children()
        .filter(|n| n.has_tag_name("item"))
        .filter_map(|n| {
            Some(Item {
                id: n.attribute("id")?,
                path: resolve(&root, n.attribute("href")?)?,
                media: n.attribute("media-type")?,
                properties: n.attribute("properties").unwrap_or(""),
                fallback: n.attribute("fallback"),
            })
        })
        .collect();
    let by_id: HashMap<_, _> = items.iter().map(|i| (i.id, i)).collect();
    if items.len() != by_id.len() {
        return Err(invalid("duplicate EPUB manifest ID"));
    }
    let spine = child(package, "spine").ok_or_else(|| invalid("missing EPUB spine"))?;
    let mut links = Links::default();
    let mut order = Vec::new();
    for itemref in spine.children().filter(|n| n.has_tag_name("itemref")) {
        if order.len() >= MAX_PAGES {
            return Err(FormatError::Limit("EPUB spine length"));
        }
        let mut item = by_id.get(itemref.attribute("idref").unwrap_or("")).copied();
        let mut aliases = Vec::new();
        while let Some(i) = item {
            if aliases.contains(&i.path.as_str()) {
                return Err(invalid("cyclic EPUB fallback"));
            }
            aliases.push(i.path.as_str());
            if i.readable() && zip.contains(&i.path) {
                break;
            }
            item = i.fallback.and_then(|id| by_id.get(id).copied());
        }
        let Some(item) = item else {
            if itemref.attribute("linear") == Some("no") {
                continue;
            }
            return Err(invalid("missing or unsupported EPUB spine item"));
        };
        for path in aliases {
            links
                .sections
                .entry(path.into())
                .or_insert(order.len() as u32);
        }
        order.push(item);
    }
    if order.is_empty() {
        return Err(invalid("empty EPUB spine"));
    }
    let encrypted = encrypted_fonts(zip, &items)?;
    assets(zip, output, &items, &encrypted, &mut links)?;
    let old_cover = metadata
        .children()
        .find(|n| n.has_tag_name("meta") && n.attribute("name") == Some("cover"))
        .and_then(|n| n.attribute("content"));
    let cover_item = items
        .iter()
        .find(|i| i.property("cover-image"))
        .or_else(|| old_cover.and_then(|id| by_id.get(id).copied()));
    if let Some(Asset::Image(file, _)) = cover_item.and_then(|i| links.assets.get(&i.path)) {
        book.cover = Some(format!("resources/{file}"));
    }
    let fixed = metadata.children().any(|n| {
        n.has_tag_name("meta")
            && n.attribute("property") == Some("rendition:layout")
            && node_text(n) == "pre-paginated"
    });
    let mut headings = Vec::new();
    let mut page_images = Vec::new();
    let guide_cover = child(package, "guide")
        .and_then(|g| g.children().find(|n| n.attribute("type") == Some("cover")))
        .and_then(|n| resolve(&root, n.attribute("href")?));
    let mut index_bytes = 0;
    for item in order {
        let mut chapter = if item.media.starts_with("image/") {
            let Some(Asset::Image(file, _)) = links.assets.get(&item.path) else {
                return Err(invalid("missing spine image"));
            };
            Section {
                html: format!(
                    "<article class=\"rd-book\"><img src=\"../resources/{file}\"></article>"
                ),
                images: vec![file.clone()],
                ..Default::default()
            }
        } else {
            html::sanitize(&markup(zip, &item.path)?, &item.path, &links)?
        };
        index_bytes += chapter.text.len();
        if index_bytes > 64 * crate::MIB as usize {
            return Err(FormatError::Limit("EPUB search text"));
        }
        let index = book.push_section(output, &mut chapter)?;
        if let Some(title) = chapter.heading {
            headings.push(TocEntry {
                title,
                index,
                level: 1,
            });
        }
        if book.cover.is_none()
            && (index == 0 || guide_cover.as_ref() == Some(&item.path))
            && let Some(file) = chapter.images.first()
        {
            book.cover = Some(format!("resources/{file}"));
        }
        if fixed
            && book.parts[index as usize].is_empty()
            && let [file] = chapter.images.as_slice()
        {
            page_images.push(file.clone());
        }
    }
    if let Some(nav) = items
        .iter()
        .find(|i| i.property("nav") && zip.contains(&i.path))
    {
        book.toc = navigation(&markup(zip, &nav.path)?, &nav.path, &links, false);
    }
    if book.toc.is_empty()
        && let Some(ncx) = spine
            .attribute("toc")
            .and_then(|id| by_id.get(id).copied())
            .or_else(|| items.iter().find(|i| i.media == "application/x-dtbncx+xml"))
        && zip.contains(&ncx.path)
    {
        book.toc = navigation(&markup(zip, &ncx.path)?, &ncx.path, &links, true);
    }
    if book.toc.is_empty() {
        book.toc = headings;
    }
    if fixed && page_images.len() == book.parts.len() {
        let dimensions: HashMap<_, _> = links
            .assets
            .values()
            .filter_map(|a| match a {
                Asset::Image(file, meta) => Some((file, *meta)),
                _ => None,
            })
            .collect();
        book.page_meta = page_images
            .iter()
            .map(|f| {
                dimensions
                    .get(f)
                    .copied()
                    .ok_or_else(|| invalid("missing image dimensions"))
            })
            .collect::<Result<_>>()?;
        Ok(Source::Images(page_images))
    } else {
        Ok(Source::Sections)
    }
}

fn font_type(item: &Item<'_>) -> bool {
    item.media.starts_with("font/")
        || matches!(
            item.media,
            "application/vnd.ms-opentype"
                | "application/font-woff"
                | "application/font-sfnt"
                | "application/x-font-ttf"
                | "application/x-font-opentype"
        )
        || (item.media == "application/octet-stream"
            && matches!(
                crate::extension(&item.path).as_str(),
                "ttf" | "otf" | "woff" | "woff2" | "ttc" | "otc"
            ))
}

fn encrypted_fonts(zip: &mut Archive, items: &[Item<'_>]) -> Result<HashSet<String>> {
    let mut paths = HashSet::new();
    if !zip.contains("META-INF/encryption.xml") {
        return Ok(paths);
    }
    let enc = markup(zip, "META-INF/encryption.xml")?;
    for data in xml(&enc)?
        .descendants()
        .filter(|n| n.has_tag_name("EncryptedData"))
    {
        let method = data
            .descendants()
            .find(|n| n.has_tag_name("EncryptionMethod"))
            .and_then(|n| n.attribute("Algorithm"));
        let path = data
            .descendants()
            .find(|n| n.has_tag_name("CipherReference"))
            .and_then(|n| resolve("", n.attribute("URI")?));
        match path {
            Some(p)
                if matches!(
                    method,
                    Some("http://www.idpf.org/2008/embedding" | "http://ns.adobe.com/pdf/enc#RC")
                ) && items.iter().any(|i| i.path == p && font_type(i)) =>
            {
                paths.insert(p);
            }
            _ => return Err(FormatError::Unsupported("encrypted EPUB".into())),
        }
    }
    Ok(paths)
}

fn font_ext(bytes: &[u8]) -> Option<&'static str> {
    match bytes.get(..4)? {
        b"OTTO" | b"\0\x01\0\0" | b"true" => {
            ttf_parser::Face::parse(bytes, 0).ok()?;
            Some(if bytes.starts_with(b"OTTO") {
                "otf"
            } else {
                "ttf"
            })
        }
        magic @ (b"wOFF" | b"wOF2") => {
            let len = u32::from_be_bytes(bytes.get(8..12)?.try_into().ok()?) as usize;
            let header = if magic == b"wOFF" { 44 } else { 48 };
            (bytes.len() >= header && bytes.len() == len).then_some(if magic == b"wOFF" {
                "woff"
            } else {
                "woff2"
            })
        }
        _ => None,
    }
}

fn assets(
    zip: &mut Archive,
    output: &Path,
    items: &[Item<'_>],
    encrypted: &HashSet<String>,
    links: &mut Links,
) -> Result<()> {
    let mut collections = HashSet::new();
    let mut faces = HashMap::new();
    for item in items {
        if encrypted.contains(&item.path)
            || !zip.contains(&item.path)
            || links.assets.contains_key(&item.path)
        {
            continue;
        }
        let asset = if item.media.starts_with("image/") {
            let bytes = zip.read(&item.path, MAX_ENTRY)?;
            match pictures::store_image(output, &bytes, item.media == "image/svg+xml") {
                Ok((file, meta)) => Some(Asset::Image(file, meta)),
                Err(FormatError::Invalid(_) | FormatError::Unsupported(_)) => None,
                Err(e) => return Err(e),
            }
        } else if font_type(item) {
            let bytes = zip.read(&item.path, MAX_ENTRY)?;
            if ttf_parser::fonts_in_collection(&bytes).is_some_and(|n| n > 0 && n <= 1024) {
                collections.insert(item.path.clone());
                continue;
            }
            font_ext(&bytes)
                .map(|ext| resource(output, ext, &bytes).map(Asset::Font))
                .transpose()?
        } else {
            None
        };
        if let Some(asset) = asset {
            links.assets.insert(item.path.clone(), asset);
        }
    }
    for item in items
        .iter()
        .filter(|i| i.media == "text/css" && zip.contains(&i.path))
        .collect::<Vec<_>>()
    {
        let sheet = markup(zip, &item.path)?;
        let css = css::stylesheet(&sheet, |href| {
            let Some(path) = resolve(&item.path, href) else {
                return Ok(None);
            };
            if let Some(Asset::Font(file)) = links.assets.get(&path) {
                return Ok(Some(file.clone()));
            }
            if !collections.contains(&path) {
                return Ok(None);
            }
            let fragment = href.split_once('#').map_or("", |(_, f)| f);
            let Some(fragment) = percent_encoding::percent_decode_str(fragment)
                .decode_utf8()
                .ok()
            else {
                return Ok(None);
            };
            let key = (path.clone(), fragment.into_owned());
            if let Some(value) = faces.get(&key) {
                return Ok(Option::<String>::clone(value));
            }
            let data = zip.read(&path, MAX_ENTRY)?;
            let file = if let Some(i) = crate::fonts::selected_face(&data, &key.1) {
                let face = crate::ttc_face(&data, i)?;
                let ext = if face.starts_with(b"OTTO") {
                    "otf"
                } else {
                    "ttf"
                };
                Some(resource(output, ext, &face)?)
            } else {
                None
            };
            faces.insert(key, file.clone());
            Ok(file)
        })?;
        if !css.is_empty() {
            links.assets.insert(
                item.path.clone(),
                Asset::Style(resource(output, "css", css.as_bytes())?),
            );
        }
    }
    Ok(())
}

fn navigation(source: &str, base: &str, links: &Links, ncx: bool) -> Vec<TocEntry> {
    let Ok(doc) = xml(source) else {
        return Vec::new();
    };
    let mut entries = Vec::new();
    if ncx {
        for point in doc.descendants().filter(|n| n.has_tag_name("navPoint")) {
            if let Some((title, index)) = child(point, "navLabel").map(node_text).zip(
                child(point, "content")
                    .and_then(|n| resolve(base, n.attribute("src")?))
                    .and_then(|p| links.sections.get(&p)),
            ) {
                entries.push(TocEntry {
                    title,
                    index: *index,
                    level: point
                        .ancestors()
                        .filter(|n| n.has_tag_name("navPoint"))
                        .count() as u32,
                });
            }
        }
    } else {
        let navs = || doc.descendants().filter(|n| n.has_tag_name("nav"));
        let nav = navs()
            .find(|n| {
                n.attributes().any(|a| {
                    matches!(a.name(), "type" | "role")
                        && a.value()
                            .split_ascii_whitespace()
                            .any(|v| matches!(v, "toc" | "doc-toc"))
                })
            })
            .or_else(|| {
                navs().find(|n| !n.attributes().any(|a| matches!(a.name(), "type" | "role")))
            });
        if let Some(nav) = nav {
            for a in nav.descendants().filter(|n| n.has_tag_name("a")) {
                if let Some(index) = a
                    .attribute("href")
                    .and_then(|h| resolve(base, h))
                    .and_then(|p| links.sections.get(&p))
                {
                    entries.push(TocEntry {
                        title: node_text(a),
                        index: *index,
                        level: a
                            .ancestors()
                            .take_while(|n| *n != nav)
                            .filter(|n| n.has_tag_name("li"))
                            .count()
                            .max(1) as u32,
                    });
                }
            }
        }
    }
    entries.retain(|t| !t.title.is_empty());
    entries
}
