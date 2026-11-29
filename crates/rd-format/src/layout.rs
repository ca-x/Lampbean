//! Content bounds and two-column reading suggestions from a displayed page raster.

use std::{
    fs::File,
    io::{self, BufReader},
    path::Path,
};

use image::{DynamicImage, GenericImageView};
use serde::{Deserialize, Serialize};

use crate::{
    Layout, MAX_ENTRY, Result, Source, desktop, invalid, pictures, read_limited, write_asset,
};

const PREVIEW: u32 = 384;
const FULL_PAGE: [f32; 4] = [0., 0., 1., 1.];

/// Suggested reading rectangles in normalized, uncropped display coordinates.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct PageLayout {
    /// The visible content with a small margin. A blank or full-bleed page uses the whole page.
    pub crop: [f32; 4],
    /// Left and right reading columns, or an empty list when a gutter is ambiguous.
    pub columns: Vec<[f32; 4]>,
}

impl PageLayout {
    /// Analyzes a rendered PNG, including a page rasterized by a client using PDF.js.
    ///
    /// # Errors
    /// Returns an error for oversized or invalid PNG data.
    pub fn from_png(png: &[u8]) -> Result<Self> {
        if png.len() as u64 > MAX_ENTRY || !png.starts_with(b"\x89PNG\r\n\x1a\n") {
            return Err(invalid("expected a bounded PNG page"));
        }
        Ok(analyze(&pictures::decode(png)?))
    }
}

/// Returns auto-crop and column suggestions, computing and saving them on first use.
///
/// # Errors
/// Returns an error for an invalid fixed page, unreadable assets or unavailable PDF rendering.
pub fn page_layout(original: &Path, output: &Path, n: u32) -> Result<PageLayout> {
    let book = Layout::open(output)?;
    book.fixed(n)?;
    let cache = output.join(format!("layout/{n}.json"));
    match File::open(&cache) {
        Ok(f) => return Ok(serde_json::from_reader(BufReader::new(f))?),
        Err(e) if e.kind() == io::ErrorKind::NotFound => {}
        Err(e) => return Err(e.into()),
    }
    let layout = match book.source {
        Source::Sections => return Err(invalid("reflowable document has no fixed page")),
        Source::OriginalPdf => {
            PageLayout::from_png(&desktop::render_pdf(original, output, n, PREVIEW)?)?
        }
        Source::ConvertedPdf => PageLayout::from_png(&desktop::render_pdf(
            &output.join("converted.pdf"),
            output,
            n,
            PREVIEW,
        )?)?,
        Source::OriginalImage => analyze(&pictures::decode(&read_limited(original, MAX_ENTRY)?)?),
        Source::Images(names) => {
            let name = names
                .get(n as usize)
                .ok_or_else(|| invalid("missing page image"))?;
            analyze(&pictures::decode(&read_limited(
                &output.join("resources").join(name),
                MAX_ENTRY,
            )?)?)
        }
    };
    write_asset(&cache, &serde_json::to_vec(&layout)?)?;
    Ok(layout)
}

fn analyze(image: &DynamicImage) -> PageLayout {
    let mut result = PageLayout {
        crop: FULL_PAGE,
        columns: vec![],
    };
    let (width, height) = image.dimensions();
    let im = if width.max(height) > PREVIEW {
        image.thumbnail(PREVIEW, PREVIEW).into_rgba8()
    } else {
        image.to_rgba8()
    };
    let (w, h) = (im.width() as usize, im.height() as usize);
    if w < 16 || h < 16 {
        return result;
    }
    let mut rows = vec![0usize; h];
    let mut cols = vec![0usize; w];
    let mut mask = vec![0u8; w * h];
    for (x, y, p) in im.enumerate_pixels() {
        let (x, y) = (x as usize, y as usize);
        // Alpha is composited on white so transparent black does not register as ink.
        let darkness = u16::from(255 - p[0].min(p[1]).min(p[2])) * u16::from(p[3]) / 255;
        if darkness > 28 {
            mask[y * w + x] = 1;
            rows[y] += 1;
            cols[x] += 1;
        }
    }
    // Two independent pixels in a row/column keep isolated scanner dust out of the margins.
    let span = |v: &[usize]| {
        Some((
            v.iter().position(|&n| n >= 2)?,
            v.iter().rposition(|&n| n >= 2)? + 1,
        ))
    };
    let Some(((left, right), (top, bottom))) = span(&cols).zip(span(&rows)) else {
        return result;
    };
    let bw = right - left;
    let bh = bottom - top;
    if bw < w / 8 || bh < h / 12 || bw * bh < w * h / 20 {
        return result;
    }
    let px = (w / 100).max(2);
    let py = (h / 100).max(2);
    let rect = |l: usize, t: usize, r: usize, b: usize| {
        [
            l as f32 / w as f32,
            t as f32 / h as f32,
            r as f32 / w as f32,
            b as f32 / h as f32,
        ]
    };
    let l = left.saturating_sub(px);
    let r = (right + px).min(w);
    let t = top.saturating_sub(py);
    let b = (bottom + py).min(h);
    result.crop = rect(l, t, r, b);

    let active = rows[top..bottom].iter().filter(|&&v| v >= 2).count();
    let mut gap = None;
    let mut longest = (0, 0);
    let from = left + bw / 4;
    let to = right - bw / 4;
    // Titles crossing the gutter are common. Permit ink on a small fraction of body rows.
    for (x, &count) in cols.iter().enumerate().take(to + 1).skip(from) {
        if x < to && count <= active / 6 {
            gap.get_or_insert(x);
        } else if let Some(start) = gap.take()
            && x - start > longest.1 - longest.0
        {
            longest = (start, x);
        }
    }
    let (a, z) = longest;
    if z - a < (bw / 30).max(4) {
        return result;
    }
    let mut bands = [0; 2];
    let mut prev = [false; 2];
    let mut paired = 0;
    let mut y0 = bottom;
    let mut y1 = top;
    for (offset, row) in mask.chunks_exact(w).enumerate().skip(top).take(bh) {
        let ink = |s: &[u8]| s.iter().filter(|&&v| v != 0).take(3).count() >= 3;
        let side = [ink(&row[left..a]), ink(&row[z..right])];
        for i in 0..2 {
            if side[i] && !prev[i] {
                bands[i] += 1;
            }
        }
        prev = side;
        if side == [true, true] && !row[a..z].contains(&1) {
            paired += 1;
            y0 = y0.min(offset);
            y1 = offset + 1;
        }
    }
    if bands.iter().any(|&v| v < 3) || paired * 2 < active || y1.saturating_sub(y0) < bh / 3 {
        return result;
    }
    let top = y0.saturating_sub(py);
    let bottom = (y1 + py).min(h);
    let middle = (a + z) / 2;
    result.columns = vec![rect(l, top, middle, bottom), rect(middle, top, r, bottom)];
    result
}
