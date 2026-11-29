use std::path::Path;

use crate::{FormatError, Publication, Result, TextBlock};

pub(super) fn enrich_pdf(_: &Path, _: &Path, _: &mut Publication) -> Result<()> {
    Ok(())
}

pub(super) fn render_pdf(_: &Path, _: &Path, _: u32, _: u32) -> Result<Vec<u8>> {
    Err(FormatError::Unavailable("Poppler PDF rendering"))
}
pub(super) fn convert_pdf(_: &Path, _: &Path) -> Result<()> {
    Err(FormatError::Unavailable("ddjvu"))
}
pub(super) fn convert_epub(_: &Path, _: &Path, _: &str) -> Result<()> {
    Err(FormatError::Unavailable("ebook-convert"))
}
pub(super) fn ocr(_: &Path, _: &Path, _: u32, _: &str) -> Result<Vec<TextBlock>> {
    Err(FormatError::Unavailable("Tesseract OCR"))
}
pub(super) fn searchable_pdf(_: &Path, _: &Path, _: &str) -> Result<Vec<u8>> {
    Err(FormatError::Unavailable("Tesseract PDF export"))
}
