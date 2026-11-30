use std::io::{self, Write};

pub(crate) fn gzip(bytes: &[u8]) -> io::Result<Vec<u8>> {
    let mut writer = flate2::write::GzEncoder::new(Vec::new(), flate2::Compression::fast());
    writer.write_all(bytes)?;
    writer.finish()
}

pub(crate) fn brotli(mut bytes: &[u8]) -> io::Result<Vec<u8>> {
    let mut output = Vec::new();
    let params = brotli::enc::BrotliEncoderParams {
        quality: 4,
        lgwin: 20,
        ..Default::default()
    };
    brotli::BrotliCompress(&mut bytes, &mut output, &params)?;
    Ok(output)
}
