use std::{
    collections::{HashMap, HashSet},
    fs::File,
    io::{self, Read},
    path::Path,
};

use lopdf::{
    Dictionary, Document, Encoding, LoadOptions, Object, ObjectId, content::Content,
    decode_text_string,
};

use crate::{
    FormatError, MAX_MARKUP, MAX_PAGES, MIB, PageMeta, Publication, Result, TocEntry, desktop,
    epub::node_text, invalid, xml,
};

pub(super) const STREAM_LIMIT: usize = 16 * MIB as usize;

pub(super) fn inspect(original: &Path, output: &Path, book: &mut Publication) -> Result<()> {
    let options = LoadOptions {
        // The import index uses page geometry, outlines, fonts and text. Raster
        // payloads remain in the original for PDF.js and Poppler.
        filter: Some(|id, object| {
            if object.as_stream().is_ok_and(|s| {
                s.dict.get(b"Subtype").and_then(Object::as_name).ok() == Some(b"Image")
            }) {
                None
            } else {
                // lopdf uses the option as a predicate for ordinary objects, and
                // the returned value for objects packed in an object stream.
                Some((id, object.clone()))
            }
        }),
        ..LoadOptions::with_max_decompressed_size(STREAM_LIMIT)
    };
    let doc = if original.metadata()?.len() > 64 * MIB {
        // inspect() also accepts caller-owned mutable paths. Snapshot to an
        // unnamed file before mapping so another writer cannot truncate it.
        let mut snapshot = tempfile::tempfile_in(output)?;
        let size = original.metadata()?.len();
        if io::copy(&mut File::open(original)?.take(size), &mut snapshot)? != size {
            return Err(invalid("PDF changed during import"));
        }
        // SAFETY: the unnamed snapshot has no external writer and is never
        // modified while the read-only map is live.
        let map = unsafe { memmap2::Mmap::map(&snapshot)? };
        Document::load_mem_with_options(&map, options)
    } else {
        Document::load_with_options(original, options)
    }
    .map_err(invalid)?;
    if doc.is_encrypted() || doc.was_encrypted() {
        return Err(FormatError::Unsupported("encrypted PDF".into()));
    }
    let catalog = doc.catalog().map_err(invalid)?;
    let info = doc
        .trailer
        .get_deref(b"Info", &doc)
        .and_then(Object::as_dict)
        .ok();
    let string = |dict: &Dictionary, key: &[u8]| {
        dict.get_deref(key, &doc)
            .ok()
            .and_then(|v| decode_text_string(v).ok())
            .filter(|s| !s.trim().is_empty())
    };
    let mut title = info.and_then(|d| string(d, b"Title"));
    book.authors = info.and_then(|d| string(d, b"Author")).unwrap_or_default();
    book.lang = string(catalog, b"Lang").unwrap_or_default();
    if let Ok(stream) = catalog
        .get_deref(b"Metadata", &doc)
        .and_then(Object::as_stream)
        && let Ok(data) = stream.get_plain_content_with_limit(MAX_MARKUP as usize)
        && let Ok(s) = std::str::from_utf8(&data)
        && let Ok(xmp) = xml(s)
    {
        let values = |key: &str| {
            xmp.descendants()
                .find(|n| {
                    n.tag_name().namespace() == Some("http://purl.org/dc/elements/1.1/")
                        && n.tag_name().name() == key
                })
                .map(|n| {
                    n.descendants()
                        .filter(|c| c.has_tag_name("li"))
                        .map(node_text)
                        .collect::<Vec<_>>()
                })
                .unwrap_or_default()
        };
        if title.is_none() {
            title = values("title").into_iter().next();
        }
        if book.authors.is_empty() {
            book.authors = values("creator").join(", ");
        }
        if book.lang.is_empty() {
            book.lang = values("language").into_iter().next().unwrap_or_default();
        }
    }
    if let Some(title) = title {
        book.title = title;
    }
    let mut pages = HashMap::new();
    let mut font_cache = HashMap::new();
    let mut order = Vec::new();
    for page in doc.page_iter() {
        if book.parts.len() >= MAX_PAGES {
            return Err(FormatError::Limit("PDF page count"));
        }
        pages.insert(page, book.parts.len() as u32);
        book.page_meta.push(page_geometry(&doc, page)?.meta);
        order.push(page);
        book.parts.push(String::new());
    }
    if pages.is_empty() {
        return Err(invalid("PDF has no pages"));
    }
    book.toc = outlines(&doc, catalog, &pages);
    desktop::enrich_pdf(original, output, book)?;
    let mut text_size: usize = book.parts.iter().map(String::len).sum();
    for (page, part) in order.into_iter().zip(&mut book.parts) {
        if !part.is_empty() {
            continue;
        }
        let mut text = String::new();
        if let Ok(content) = doc.get_page_content_with_limit(page, STREAM_LIMIT) {
            let resources = inherited(&doc, page, b"Resources").and_then(|o| o.as_dict().ok());
            let mut budget = STREAM_LIMIT.saturating_sub(content.len());
            index_stream(
                &doc,
                &content,
                resources,
                &mut text,
                &mut budget,
                0,
                &mut font_cache,
            );
        }
        text_size += text.len();
        if text_size > 64 * MIB as usize {
            return Err(FormatError::Limit("PDF search text"));
        }
        *part = text.trim().to_owned();
    }
    Ok(())
}

fn inherited<'a>(doc: &'a Document, mut id: ObjectId, key: &[u8]) -> Option<&'a Object> {
    for _ in 0..128 {
        let d = doc.get_dictionary(id).ok()?;
        if let Ok(value) = d.get_deref(key, doc) {
            return Some(value);
        }
        id = d.get(b"Parent").ok()?.as_reference().ok()?;
    }
    None
}

pub(super) struct PageGeometry {
    bounds: [f32; 4],
    meta: PageMeta,
}

impl PageGeometry {
    /// Inverse of the displayed crop-box transform. PDF annotations use default user units.
    pub(super) fn pdf_point(&self, x: f32, y: f32) -> [f32; 2] {
        let [left, bottom, right, top] = self.bounds;
        let (w, h) = (right - left, top - bottom);
        match self.meta.rotation {
            90 => [left + y * w, bottom + x * h],
            180 => [right - x * w, bottom + y * h],
            270 => [right - y * w, top - x * h],
            _ => [left + x * w, top - y * h],
        }
    }
}

pub(super) fn page_geometry(doc: &Document, page: ObjectId) -> Result<PageGeometry> {
    let bbox = |key: &[u8]| {
        let a = inherited(doc, page, key)?.as_array().ok()?;
        let v = |i: usize| {
            doc.dereference(a.get(i)?)
                .ok()?
                .1
                .as_float()
                .ok()
                .filter(|n| n.is_finite())
        };
        let (x, y, xx, yy) = (v(0)?, v(1)?, v(2)?, v(3)?);
        Some([x.min(xx), y.min(yy), x.max(xx), y.max(yy)])
    };
    let media = bbox(b"MediaBox").unwrap_or([0., 0., 612., 792.]);
    let crop = bbox(b"CropBox").unwrap_or(media);
    let unit = doc
        .get_dictionary(page)
        .and_then(|d| d.get_deref(b"UserUnit", doc))
        .and_then(Object::as_float)
        .unwrap_or(1.);
    let bounds = [
        media[0].max(crop[0]),
        media[1].max(crop[1]),
        media[2].min(crop[2]),
        media[3].min(crop[3]),
    ];
    let mut w = (bounds[2] - bounds[0]) * unit;
    let mut h = (bounds[3] - bounds[1]) * unit;
    let mut rotation = inherited(doc, page, b"Rotate")
        .and_then(|o| o.as_i64().ok())
        .unwrap_or(0)
        .rem_euclid(360) as u16;
    if !rotation.is_multiple_of(90) {
        rotation = 0;
    }
    if matches!(rotation, 90 | 270) {
        std::mem::swap(&mut w, &mut h);
    }
    if !w.is_finite() || !h.is_finite() || w <= 0. || h <= 0. || unit <= 0. {
        return Err(invalid("invalid PDF page box"));
    }
    Ok(PageGeometry {
        bounds,
        meta: PageMeta {
            width: w,
            height: h,
            rotation,
        },
    })
}

fn index_stream<'a>(
    doc: &'a Document,
    data: &[u8],
    resources: Option<&'a Dictionary>,
    text: &mut String,
    budget: &mut usize,
    depth: u8,
    font_cache: &mut HashMap<*const Dictionary, Option<std::rc::Rc<Encoding<'a>>>>,
) {
    let Ok(content) = Content::decode(data) else {
        return;
    };
    let dict = |key: &[u8]| resources.and_then(|r| r.get_deref(key, doc).ok()?.as_dict().ok());
    let mut fonts = HashMap::new();
    let mut current = None;
    let mut states = Vec::new();
    for op in &content.operations {
        if text.len() > STREAM_LIMIT {
            break;
        }
        let first = op.operands.first();
        match op.operator.as_str() {
            "q" => states.push(current),
            "Q" => current = states.pop().flatten(),
            "Tf" => {
                current = first.and_then(|o| o.as_name().ok());
                if let Some(name) = current {
                    fonts.entry(name).or_insert_with(|| {
                        let font = dict(b"Font")?.get_deref(name, doc).ok()?.as_dict().ok()?;
                        // Dictionaries have stable addresses in this immutable Document.
                        if font_cache.len() >= 8 {
                            font_cache.clear();
                        }
                        font_cache
                            .entry(std::ptr::from_ref(font))
                            .or_insert_with(|| {
                                font.get_font_encoding_with_limit(doc, STREAM_LIMIT)
                                    .ok()
                                    .map(std::rc::Rc::new)
                            })
                            .clone()
                    });
                }
            }
            "Tj" | "TJ" | "'" | "\"" => {
                if matches!(op.operator.as_str(), "'" | "\"") {
                    text.push('\n');
                }
                if let Some(font) = current
                    .and_then(|key| fonts.get(key))
                    .and_then(Option::as_ref)
                    && let Some(arg) = op.operands.last()
                {
                    let append = |v: &Object, text: &mut String| {
                        if let Ok(bytes) = v.as_str() {
                            let _ = Encoding::write_to_string(font, bytes, text);
                        } else if v.as_float().is_ok_and(|f| f < -100.) {
                            text.push(' ');
                        }
                    };
                    if let Ok(a) = arg.as_array() {
                        for v in a {
                            append(v, text);
                        }
                    } else {
                        append(arg, text);
                    }
                }
            }
            "ET" | "T*" | "Tm" | "Td" | "TD" if !text.ends_with(char::is_whitespace) => {
                text.push('\n')
            }
            "Do" if depth < 16 && *budget > 0 => {
                if let Some(stream) = first
                    .and_then(|o| o.as_name().ok())
                    .and_then(|key| dict(b"XObject")?.get_deref(key, doc).ok()?.as_stream().ok())
                    && stream
                        .dict
                        .get(b"Subtype")
                        .and_then(Object::as_name)
                        .is_ok_and(|s| s == b"Form")
                    && let Ok(content) = stream.get_plain_content_with_limit(*budget)
                {
                    *budget = budget.saturating_sub(content.len().max(1));
                    let nested = stream
                        .dict
                        .get_deref(b"Resources", doc)
                        .and_then(Object::as_dict)
                        .ok()
                        .or(resources);
                    index_stream(doc, &content, nested, text, budget, depth + 1, font_cache);
                }
            }
            _ => {}
        }
    }
}

fn outlines(doc: &Document, catalog: &Dictionary, pages: &HashMap<ObjectId, u32>) -> Vec<TocEntry> {
    let Ok(root) = catalog
        .get_deref(b"Outlines", doc)
        .and_then(Object::as_dict)
    else {
        return Vec::new();
    };
    let ref_at = |dict: &Dictionary, key: &[u8]| dict.get(key).and_then(Object::as_reference).ok();
    let Some(first) = ref_at(root, b"First") else {
        return Vec::new();
    };
    let mut named = HashMap::new();
    if let Ok(d) = catalog.get_deref(b"Dests", doc).and_then(Object::as_dict) {
        named.extend(d.iter().map(|(k, v)| (k.as_slice(), v)));
    }
    if let Ok(tree) = catalog
        .get_deref(b"Names", doc)
        .and_then(Object::as_dict)
        .and_then(|d| d.get_deref(b"Dests", doc))
        .and_then(Object::as_dict)
    {
        let mut stack = vec![tree];
        let mut visited = HashSet::new();
        while let Some(d) = stack.pop() {
            if visited.len() > MAX_PAGES {
                break;
            }
            if let Ok(names) = d.get_deref(b"Names", doc).and_then(Object::as_array) {
                for [key, value] in names.as_chunks::<2>().0 {
                    if let Ok(k) = key.as_str() {
                        named.insert(k, value);
                    }
                }
            }
            if let Ok(kids) = d.get_deref(b"Kids", doc).and_then(Object::as_array) {
                for kid in kids {
                    if let Ok(id) = kid.as_reference()
                        && visited.insert(id)
                        && let Ok(d) = doc.get_dictionary(id)
                    {
                        stack.push(d);
                    }
                }
            }
        }
    }
    let mut stack = vec![(first, 1)];
    let mut seen = HashSet::new();
    let mut toc = Vec::new();
    while let Some((id, level)) = stack.pop() {
        if !seen.insert(id) || seen.len() > MAX_PAGES * 2 {
            continue;
        }
        let Ok(d) = doc.get_dictionary(id) else {
            continue;
        };
        if let Some(next) = ref_at(d, b"Next") {
            stack.push((next, level));
        }
        if let Some(first) = ref_at(d, b"First") {
            stack.push((first, level + 1));
        }
        let dest = d.get_deref(b"Dest", doc).ok().or_else(|| {
            let a = d.get_deref(b"A", doc).ok()?.as_dict().ok()?;
            (a.get(b"S").ok()?.as_name().ok()? == b"GoTo")
                .then(|| a.get_deref(b"D", doc).ok())
                .flatten()
        });
        let Some(mut dest) = dest else { continue };
        if let Ok(key) = dest.as_str().or_else(|_| dest.as_name()) {
            let Some(value) = named.get(key).and_then(|o| doc.dereference(o).ok()) else {
                continue;
            };
            dest = value.1;
        }
        if let Ok(dict) = dest.as_dict() {
            let Ok(value) = dict.get_deref(b"D", doc) else {
                continue;
            };
            dest = value;
        }
        if let Some(index) = dest
            .as_array()
            .ok()
            .and_then(|v| v.first()?.as_reference().ok())
            .and_then(|id| pages.get(&id))
            && let Ok(title) = d.get_deref(b"Title", doc).and_then(decode_text_string)
        {
            toc.push(TocEntry {
                title,
                index: *index,
                level,
            });
        }
    }
    toc
}
