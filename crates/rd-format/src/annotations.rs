use std::{
    collections::{BTreeMap, HashMap},
    path::Path,
};

use lopdf::{
    Document, IncrementalDocument, LoadOptions, Object, ObjectId, Stream,
    content::{Content, Operation},
    dictionary, text_string,
};
use serde::{Deserialize, Serialize};

use crate::{FormatError, MAX_BOOK, MAX_MARKUP, MAX_PAGES, Result, invalid, pdf, read_limited};

/// A highlight and its comment on a fixed PDF page.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct PdfMark {
    /// Zero-based page in reading order.
    pub page: u32,
    /// Normalized left, top, right, bottom on the displayed page before reader zoom or trimming.
    pub rect: [f32; 4],
    /// Red, green and blue components from zero to one.
    pub color: [f32; 3],
    /// Selected text, stored as the annotation subject.
    pub quote: String,
    /// Comment shown by PDF viewers. An empty note uses the quote.
    pub note: String,
}

/// Exports a copy of the original vector PDF with printable, editable highlight annotations.
/// Preserves existing annotations and appends a revision when the original has a cross-reference table.
///
/// # Errors
/// Returns an error for unreadable or encrypted PDFs, invalid page or mark coordinates, and size limits.
pub fn annotated_pdf(original: &Path, marks: &[PdfMark]) -> Result<Vec<u8>> {
    if marks.len() > MAX_PAGES * 4 {
        return Err(FormatError::Limit("PDF annotations"));
    }
    let bytes = read_limited(original, MAX_BOOK)?;
    let mut doc = Document::load_mem_with_options(
        &bytes,
        LoadOptions::with_max_decompressed_size(pdf::STREAM_LIMIT),
    )
    .map_err(invalid)?;
    if doc.is_encrypted() || doc.was_encrypted() {
        return Err(FormatError::Unsupported("encrypted PDF".into()));
    }
    let pages: Vec<_> = doc.page_iter().take(MAX_PAGES + 1).collect();
    if pages.is_empty() {
        return Err(invalid("PDF has no pages"));
    }
    if pages.len() > MAX_PAGES {
        return Err(FormatError::Limit("PDF page count"));
    }
    if marks.is_empty() {
        return Ok(bytes);
    }

    let mut by_page = BTreeMap::<ObjectId, Vec<&PdfMark>>::new();
    let mut text_size = 0usize;
    for mark in marks {
        let &page = pages
            .get(mark.page as usize)
            .ok_or_else(|| invalid("annotation page out of range"))?;
        let [l, t, r, b] = mark.rect;
        if l >= r
            || t >= b
            || !mark
                .rect
                .iter()
                .chain(&mark.color)
                .all(|v| (0.0..=1.0).contains(v))
        {
            return Err(invalid("invalid annotation rectangle or RGB color"));
        }
        text_size = text_size
            .saturating_add(mark.quote.len())
            .saturating_add(mark.note.len());
        if text_size > MAX_MARKUP as usize {
            return Err(FormatError::Limit("annotation text"));
        }
        by_page.entry(page).or_default().push(mark);
    }
    // Each mark adds at most two objects, and a cross-reference stream may need a further ID.
    doc.max_id
        .checked_add(2 * marks.len() as u32 + 2)
        .ok_or(FormatError::Limit("PDF object IDs"))?;
    let mut changes = Document::new_from_prev(&doc);
    let mut appearances = HashMap::new();
    for (page, marks) in by_page {
        let space = pdf::page_geometry(&doc, page)?;
        let mut dictionary = doc.get_dictionary(page).map_err(invalid)?.clone();
        // Some PDFs share an indirect Annots array between pages. Change only this page's list.
        let mut list = match dictionary.get(b"Annots") {
            Err(_) => Vec::new(),
            Ok(old) => match doc.dereference(old).map_err(invalid)?.1 {
                Object::Null => Vec::new(),
                value => value.as_array().map_err(invalid)?.clone(),
            },
        };
        for mark in marks {
            let appearance = match appearances.entry(mark.color.map(f32::to_bits)) {
                std::collections::hash_map::Entry::Occupied(v) => *v.get(),
                std::collections::hash_map::Entry::Vacant(v) => {
                    *v.insert(appearance(&mut changes, mark.color)?)
                }
            };
            let [l, t, r, b] = mark.rect;
            // Adobe and PDF.js use top-left, top-right, bottom-left, bottom-right in reading order.
            let quad = [
                space.pdf_point(l, t),
                space.pdf_point(r, t),
                space.pdf_point(l, b),
                space.pdf_point(r, b),
            ];
            let [[x0, y0], _, _, [x1, y1]] = quad;
            let rect = [x0.min(x1), y0.min(y1), x0.max(x1), y0.max(y1)];
            let contents = if mark.note.is_empty() {
                &mark.quote
            } else {
                &mark.note
            };
            let annotation = changes.add_object(dictionary! {
                "Type" => "Annot", "Subtype" => "Highlight", "P" => page, "F" => 4,
                "Rect" => numbers(rect), "QuadPoints" => numbers(quad.into_iter().flatten()),
                "C" => numbers(mark.color), "CA" => 0.4,
                "Subj" => text_string(&mark.quote), "Contents" => text_string(contents),
                "AP" => dictionary! { "N" => appearance },
            });
            list.push(annotation.into());
        }
        dictionary.set("Annots", list);
        changes.set_object(page, dictionary);
    }

    let mut out = Vec::new();
    if doc.xref_start == 0 {
        // A repaired source has no previous cross-reference table to chain to.
        doc.max_id = changes.max_id;
        doc.objects.append(&mut changes.objects);
        doc.save_to(&mut out)?;
    } else {
        let mut revision = IncrementalDocument::create_from(bytes, doc);
        revision.new_document = changes;
        revision.save_to(&mut out)?;
    }
    Ok(out)
}

fn numbers(values: impl IntoIterator<Item = f32>) -> Object {
    Object::Array(values.into_iter().map(Object::Real).collect())
}

fn appearance(changes: &mut Document, color: [f32; 3]) -> Result<ObjectId> {
    let content = Content {
        operations: vec![
            Operation::new("gs", vec!["Ink".into()]),
            Operation::new("rg", color.into_iter().map(Object::Real).collect()),
            Operation::new("re", vec![0.into(), 0.into(), 1.into(), 1.into()]),
            Operation::new("f", vec![]),
        ],
    }
    .encode()
    .map_err(invalid)?;
    let resources = dictionary! { "ExtGState" => dictionary! {
        "Ink" => dictionary! { "Type" => "ExtGState", "BM" => "Multiply", "ca" => 0.4 }
    }};
    Ok(changes.add_object(Stream::new(
        dictionary! {
            "Type" => "XObject", "Subtype" => "Form", "BBox" => numbers([0.,0.,1.,1.]),
            "Resources" => resources,
        },
        content,
    )))
}
