use std::io::Cursor;

use image::{ImageReader, Limits};

pub(super) fn read(bytes: &[u8]) -> Option<String> {
    if bytes.len() > 12 * 1024 * 1024 {
        return None;
    }
    // The platform picker scales photos to 2048 px before passing them here.
    let mut reader = ImageReader::new(Cursor::new(bytes))
        .with_guessed_format()
        .ok()?;
    let mut limits = Limits::default();
    limits.max_image_width = Some(2048);
    limits.max_image_height = Some(2048);
    limits.max_alloc = Some(32 * 1024 * 1024);
    reader.limits(limits);
    let image = reader.decode().ok()?.into_luma8();
    let mut scanner = quircs::Quirc::default();
    let mut payload = None;
    for code in scanner
        .identify(
            image.width() as usize,
            image.height() as usize,
            image.as_raw(),
        )
        .flatten()
    {
        let Ok(data) = code.decode() else { continue };
        let value = String::from_utf8(data.payload).ok()?;
        if payload.as_ref().is_some_and(|prior| prior != &value) {
            return None;
        }
        payload = Some(value);
    }
    payload
}
