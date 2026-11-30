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

/// Text markup supported by PDF viewers. Custom appearances retain the pen stroke.
#[derive(Clone, Copy, Debug, Default, Eq, PartialEq, Serialize, Deserialize)]
pub enum PdfMarkStyle {
    #[default]
    Highlight,
    Underline,
    Dashed,
    Double,
    Squiggly,
}

/// An annotated passage on a fixed PDF page.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct PdfMark {
    /// Zero-based page in reading order.
    pub page: u32,
    /// Normalized left, top, right, bottom on the displayed page before reader zoom or trimming.
    pub rect: [f32; 4],
    /// Selection fragments in reading order. Older annotations have only a bounding rectangle.
    #[serde(default)]
    pub lines: Vec<[f32; 4]>,
    #[serde(default)]
    pub style: PdfMarkStyle,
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
    let mut fragments = 0usize;
    for mark in marks {
        let &page = pages
            .get(mark.page as usize)
            .ok_or_else(|| invalid("annotation page out of range"))?;
        fragments = fragments.saturating_add(mark.lines.len().max(1));
        if fragments > MAX_PAGES * 8 {
            return Err(FormatError::Limit("PDF annotation fragments"));
        }
        if std::iter::once(&mark.rect)
            .chain(&mark.lines)
            .any(|r| r[0] >= r[2] || r[1] >= r[3] || r.iter().any(|v| !(0.0..=1.0).contains(v)))
            || !mark.color.iter().all(|v| (0.0..=1.0).contains(v))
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
            // Adobe and PDF.js use top-left, top-right, bottom-left, bottom-right in reading order.
            let lines = if mark.lines.is_empty() {
                std::slice::from_ref(&mark.rect)
            } else {
                &mark.lines
            };
            let quads: Vec<_> = lines
                .iter()
                .map(|&[l, t, r, b]| {
                    [
                        space.pdf_point(l, t),
                        space.pdf_point(r, t),
                        space.pdf_point(l, b),
                        space.pdf_point(r, b),
                    ]
                })
                .collect();
            let rect = quads.iter().flatten().fold(
                [
                    f32::INFINITY,
                    f32::INFINITY,
                    f32::NEG_INFINITY,
                    f32::NEG_INFINITY,
                ],
                |[l, b, r, t], &[x, y]| [l.min(x), b.min(y), r.max(x), t.max(y)],
            );
            let filled = mark.style == PdfMarkStyle::Highlight;
            let appearance = if filled && quads.len() == 1 {
                match appearances.entry(mark.color.map(f32::to_bits)) {
                    std::collections::hash_map::Entry::Occupied(v) => *v.get(),
                    std::collections::hash_map::Entry::Vacant(v) => {
                        *v.insert(appearance(&mut changes, mark.color)?)
                    }
                }
            } else {
                passage_appearance(&mut changes, mark, &quads, rect)?
            };
            let subtype = match mark.style {
                PdfMarkStyle::Highlight => "Highlight",
                PdfMarkStyle::Squiggly => "Squiggly",
                _ => "Underline",
            };
            let contents = if mark.note.is_empty() {
                &mark.quote
            } else {
                &mark.note
            };
            let annotation = changes.add_object(dictionary! {
                "Type" => "Annot", "Subtype" => subtype, "P" => page, "F" => 4,
                "Rect" => numbers(rect), "QuadPoints" => numbers(quads.into_iter().flatten().flatten()),
                "C" => numbers(mark.color), "CA" => if filled { 0.4 } else { 1.0 },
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

fn passage_appearance(
    changes: &mut Document,
    mark: &PdfMark,
    quads: &[[[f32; 2]; 4]],
    bounds: [f32; 4],
) -> Result<ObjectId> {
    let mut ops = Vec::new();
    let mut resources = dictionary! {};
    if mark.style == PdfMarkStyle::Highlight {
        resources.set("ExtGState", dictionary! { "Ink" => dictionary! { "Type" => "ExtGState", "BM" => "Multiply", "ca" => 0.4 }});
        ops.push(Operation::new("gs", vec!["Ink".into()]));
    }
    let rgb: Vec<_> = mark.color.into_iter().map(Object::Real).collect();
    ops.push(Operation::new(
        if mark.style == PdfMarkStyle::Highlight {
            "rg"
        } else {
            "RG"
        },
        rgb,
    ));
    for &[top_left, _, [x, y], bottom_right] in quads {
        // Work in the line's coordinate system, including cropped and rotated pages.
        let (dx, dy) = (bottom_right[0] - x, bottom_right[1] - y);
        let (ux, uy) = (top_left[0] - x, top_left[1] - y);
        let w = dx.hypot(dy);
        let h = ux.hypot(uy);
        if !(w > 0. && h > 0.) {
            continue;
        }
        let ink = (h * 0.085).min(2.);
        ops.push(Operation::new("q", vec![]));
        ops.push(Operation::new(
            "cm",
            [dx / w, dy / w, ux / h, uy / h, x, y]
                .into_iter()
                .map(Object::Real)
                .collect(),
        ));
        if mark.style == PdfMarkStyle::Highlight {
            ops.push(Operation::new(
                "re",
                vec![0.into(), 0.into(), w.into(), h.into()],
            ));
            ops.push(Operation::new("f", vec![]));
        } else {
            ops.push(Operation::new("w", vec![ink.into()]));
            if mark.style == PdfMarkStyle::Dashed {
                ops.push(Operation::new(
                    "d",
                    vec![numbers([ink * 3., ink * 2.]), 0.into()],
                ));
            }
            ops.push(Operation::new("m", vec![0.into(), ink.into()]));
            if mark.style == PdfMarkStyle::Squiggly {
                let steps = (w / (ink * 2.)).ceil().clamp(1., 256.) as u32;
                for i in 1..=steps {
                    let height = if i % 2 == 0 { ink } else { ink * 2.4 };
                    ops.push(Operation::new(
                        "l",
                        vec![Object::Real(w * i as f32 / steps as f32), height.into()],
                    ));
                }
            } else {
                ops.push(Operation::new("l", vec![w.into(), ink.into()]));
                if mark.style == PdfMarkStyle::Double {
                    ops.push(Operation::new("m", vec![0.into(), Object::Real(ink * 3.)]));
                    ops.push(Operation::new("l", vec![w.into(), Object::Real(ink * 3.)]));
                }
            }
            ops.push(Operation::new("S", vec![]));
        }
        ops.push(Operation::new("Q", vec![]));
    }
    let content = Content { operations: ops }.encode().map_err(invalid)?;
    Ok(changes.add_object(Stream::new(dictionary! {"Type"=>"XObject", "Subtype"=>"Form", "BBox"=>numbers(bounds), "Resources"=>resources},content)))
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
