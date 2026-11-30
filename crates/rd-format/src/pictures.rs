use std::{cmp::Ordering, io::Cursor, path::Path};

use image::{
    DynamicImage, GenericImageView, ImageDecoder, ImageFormat, ImageReader, Limits,
    imageops::FilterType,
};
use resvg::{tiny_skia, usvg};

use crate::{
    FormatError, MAX_ENTRY, MAX_PAGES, MIB, PageMeta, Publication, Result, Source,
    archive::Archive, invalid, read_limited, resource, write_asset,
};

const MAX_PIXELS: u64 = 32_000_000;
const MAX_EDGE: u32 = 32_768;
const MAX_RENDER_PIXELS: f64 = 20_000_000.0;
const MAX_RENDER_EDGE: f64 = 8192.0;

pub(super) fn extension(format: ImageFormat) -> Result<&'static str> {
    match format {
        ImageFormat::Jpeg => Ok("jpg"),
        ImageFormat::Png => Ok("png"),
        ImageFormat::Gif => Ok("gif"),
        ImageFormat::WebP => Ok("webp"),
        ImageFormat::Bmp => Ok("bmp"),
        ImageFormat::Tiff => Ok("tiff"),
        _ => Err(FormatError::Unsupported(format!("{format:?} image"))),
    }
}

fn decoder(bytes: &[u8]) -> Result<impl ImageDecoder + '_> {
    let mut reader = ImageReader::new(Cursor::new(bytes)).with_guessed_format()?;
    let mut limits = Limits::default();
    limits.max_image_width = Some(MAX_EDGE);
    limits.max_image_height = Some(MAX_EDGE);
    limits.max_alloc = Some(160 * MIB);
    reader.limits(limits);
    let decoder = reader.into_decoder().map_err(invalid)?;
    let (w, h) = decoder.dimensions();
    if w == 0
        || h == 0
        || u64::from(w) * u64::from(h) > MAX_PIXELS
        || decoder.total_bytes() > 160 * MIB
    {
        return Err(FormatError::Limit("decoded image dimensions"));
    }
    Ok(decoder)
}

fn metadata(bytes: &[u8]) -> Result<PageMeta> {
    let mut decoder = decoder(bytes)?;
    let (mut w, mut h) = decoder.dimensions();
    if decoder.orientation().map_err(invalid)?.to_exif() >= 5 {
        std::mem::swap(&mut w, &mut h);
    }
    Ok(PageMeta {
        width: w as f32,
        height: h as f32,
        rotation: 0,
    })
}

pub(super) fn decode(bytes: &[u8]) -> Result<DynamicImage> {
    let mut decoder = decoder(bytes)?;
    let orient = decoder.orientation().map_err(invalid)?;
    let mut image = DynamicImage::from_decoder(decoder).map_err(invalid)?;
    image.apply_orientation(orient);
    Ok(image)
}

fn png(image: &DynamicImage) -> Result<Vec<u8>> {
    let mut bytes = Cursor::new(Vec::new());
    image
        .write_to(&mut bytes, ImageFormat::Png)
        .map_err(invalid)?;
    Ok(bytes.into_inner())
}

/// Encodes an orientation-correct shelf thumbnail with a maximum edge of 320 pixels.
///
/// # Errors
/// Returns an error if the image cannot be read or decoded within the import limits.
pub fn shelf_thumbnail(source: &Path) -> Result<Vec<u8>> {
    const EDGE: u32 = 320;
    let image = decode(&read_limited(source, MAX_ENTRY)?)?;
    let image = if image.width().max(image.height()) > EDGE {
        image.thumbnail(EDGE, EDGE)
    } else {
        image
    };
    let mut output = Cursor::new(Vec::new());
    image
        .write_to(&mut output, ImageFormat::WebP)
        .map_err(invalid)?;
    Ok(output.into_inner())
}

fn cover(bytes: &[u8], output: &Path, book: &mut Publication) -> Result<()> {
    let image = decode(bytes)?;
    write_asset(&output.join("cover.png"), &png(&image.thumbnail(384, 512))?)?;
    book.cover = Some("cover.png".into());
    Ok(())
}

pub(super) fn render_size(meta: &PageMeta, scale: f32) -> Result<(u32, u32)> {
    if !scale.is_finite() || !(0.05..=8.0).contains(&scale) {
        return Err(invalid("scale must be between 0.05 and 8"));
    }
    let (w, h) = (f64::from(meta.width), f64::from(meta.height));
    if !w.is_finite() || !h.is_finite() || w <= 0.0 || h <= 0.0 {
        return Err(invalid("invalid page dimensions"));
    }
    let factor = f64::from(scale)
        .min(MAX_RENDER_EDGE / w.max(h))
        .min((MAX_RENDER_PIXELS / (w * h)).sqrt());
    Ok((
        (w * factor).round().max(1.0) as u32,
        (h * factor).round().max(1.0) as u32,
    ))
}

pub(super) fn render(path: &Path, w: u32, h: u32) -> Result<Vec<u8>> {
    let image = decode(&read_limited(path, MAX_ENTRY)?)?;
    if image.dimensions() == (w, h) {
        png(&image)
    } else {
        png(&image.resize_exact(w, h, FilterType::Triangle))
    }
}

pub(super) fn single(path: &Path, output: &Path, book: &mut Publication) -> Result<()> {
    let bytes = read_limited(path, MAX_ENTRY)?;
    book.page_meta.push(metadata(&bytes)?);
    book.parts.push(String::new());
    cover(&bytes, output, book)
}

fn number_run(s: &[u8]) -> (&[u8], &[u8]) {
    s.split_at(
        s.iter()
            .position(|c| !c.is_ascii_digit())
            .unwrap_or(s.len()),
    )
}

fn natural(a: &str, b: &str) -> Ordering {
    let (mut x, mut y) = (a.as_bytes(), b.as_bytes());
    while let (Some((&a, ax)), Some((&b, by))) = (x.split_first(), y.split_first()) {
        let order = if a.is_ascii_digit() && b.is_ascii_digit() {
            let (left, next_x) = number_run(x);
            let (right, next_y) = number_run(y);
            x = next_x;
            y = next_y;
            let significant = |v: &[u8]| v.iter().position(|n| *n != b'0').unwrap_or(v.len());
            let (l, r) = (&left[significant(left)..], &right[significant(right)..]);
            l.len()
                .cmp(&r.len())
                .then(l.cmp(r))
                .then(left.len().cmp(&right.len()))
        } else {
            x = ax;
            y = by;
            a.to_ascii_lowercase().cmp(&b.to_ascii_lowercase())
        };
        if order != Ordering::Equal {
            return order;
        }
    }
    x.len().cmp(&y.len()).then(a.cmp(b))
}

pub(super) fn comic(zip: &mut Archive, output: &Path, book: &mut Publication) -> Result<Source> {
    let mut names: Vec<_> = zip
        .names()
        .filter(|p| {
            !p.split('/').any(|c| c.starts_with('.') || c == "__MACOSX")
                && matches!(
                    crate::extension(p).as_str(),
                    "jpg" | "jpeg" | "png" | "gif" | "webp" | "bmp" | "tif" | "tiff"
                )
        })
        .map(str::to_owned)
        .collect();
    if names.is_empty() {
        return Err(invalid("comic contains no supported images"));
    }
    if names.len() > MAX_PAGES {
        return Err(FormatError::Limit("comic page count"));
    }
    names.sort_by(|a, b| natural(a, b));
    let mut images = Vec::with_capacity(names.len());
    for name in names {
        let bytes = zip.read(&name, MAX_ENTRY)?;
        let format = image::guess_format(&bytes).map_err(invalid)?;
        book.page_meta.push(metadata(&bytes)?);
        if images.is_empty() {
            cover(&bytes, output, book)?;
        }
        images.push(resource(output, extension(format)?, &bytes)?);
        book.parts.push(String::new());
    }
    Ok(Source::Images(images))
}

/// Store browser-readable images. SVGs are rasterized with filesystem and nested image loading disabled.
pub(super) fn store_image(output: &Path, bytes: &[u8], svg: bool) -> Result<(String, PageMeta)> {
    if svg {
        if bytes.len() > (2 * MIB) as usize {
            return Err(FormatError::Limit("SVG size"));
        }
        let source = std::str::from_utf8(bytes).map_err(invalid)?;
        let doc = crate::xml(source)?;
        if doc.root_element().tag_name().name() != "svg"
            || doc.descendants().count() > 25_000
            || doc.descendants().any(|n| n.has_tag_name("filter"))
        {
            return Err(invalid("unsupported SVG complexity"));
        }
        let options = usvg::Options {
            image_href_resolver: usvg::ImageHrefResolver {
                resolve_data: Box::new(|_, _, _| None),
                resolve_string: Box::new(|_, _| None),
            },
            ..Default::default()
        };
        let tree = usvg::Tree::from_str(source, &options).map_err(invalid)?;
        let size = tree.size();
        let scale = (2048.0 / size.width().max(size.height())).min(1.0);
        let w = (size.width() * scale).round().max(1.0) as u32;
        let h = (size.height() * scale).round().max(1.0) as u32;
        let mut pixmap =
            tiny_skia::Pixmap::new(w, h).ok_or(FormatError::Limit("SVG dimensions"))?;
        resvg::render(
            &tree,
            tiny_skia::Transform::from_scale(scale, scale),
            &mut pixmap.as_mut(),
        );
        let data = pixmap.encode_png().map_err(invalid)?;
        return Ok((
            resource(output, "png", &data)?,
            PageMeta {
                width: w as f32,
                height: h as f32,
                rotation: 0,
            },
        ));
    }
    let format = image::guess_format(bytes).map_err(invalid)?;
    let meta = metadata(bytes)?;
    let name = if matches!(format, ImageFormat::Tiff | ImageFormat::Bmp) {
        resource(output, "png", &png(&decode(bytes)?)?)?
    } else {
        resource(output, extension(format)?, bytes)?
    };
    Ok((name, meta))
}
