use std::{
    fs::File,
    io::{BufRead, BufReader, Read, Write},
    path::Path,
};

use anyhow::{Context, Result, ensure};
use flate2::{Crc, Decompress, FlushDecompress, Status};

use super::{Output, read_number};
use crate::dictionary::MIB;

const MAX_EXPANDED: u64 = 128 * MIB as u64;
const MAX_HEADER_STRING: u64 = 4096;
const MAX_DEFLATE_TAIL: u64 = 64;

pub(super) fn expand(path: &Path, output: &Output) -> Result<File> {
    let mut source = BufReader::new(File::open(path)?);
    let (chunk_size, lengths) = read_header(&mut source)?;
    ensure!(
        u64::from(chunk_size) * (lengths.len() as u64 - 1) < MAX_EXPANDED,
        "dictzip expansion limit exceeded"
    );
    let mut decoded_file =
        tempfile::tempfile_in(path.parent().context("missing staging directory")?)?;
    let mut crc = Crc::new();
    let mut inflate = Decompress::new(false);
    let mut compressed = Vec::new();
    // An extra byte detects chunks which expand beyond the declared chunk size.
    let mut decoded = vec![0; usize::from(chunk_size) + 1];
    let mut status = Status::Ok;
    let mut expanded = 0;
    for (index, &length) in lengths.iter().enumerate() {
        output.check_active()?;
        let last = index + 1 == lengths.len();
        compressed.resize(usize::from(length), 0);
        source.read_exact(&mut compressed)?;
        let (next_status, size) = inflate_part(&mut inflate, &compressed, &mut decoded)?;
        status = next_status;
        if last {
            ensure!(
                (1..=usize::from(chunk_size)).contains(&size),
                "invalid final dictzip chunk length"
            );
        } else {
            ensure!(
                size == usize::from(chunk_size) && status != Status::StreamEnd,
                "invalid dictzip chunk length"
            );
        }
        if status != Status::StreamEnd {
            ensure!(
                compressed.ends_with(&[0, 0, 255, 255]),
                "missing dictzip flush boundary"
            );
        }
        expanded += size as u64;
        ensure!(expanded <= MAX_EXPANDED, "dictzip expansion limit exceeded");
        crc.update(&decoded[..size]);
        decoded_file.write_all(&decoded[..size])?;
        if !last {
            // A full flush makes the next chunk independently decodable.
            inflate.reset(false);
        }
    }
    let mut tail = Vec::new();
    source.take(MAX_DEFLATE_TAIL + 9).read_to_end(&mut tail)?;
    ensure!(
        (8..=MAX_DEFLATE_TAIL as usize + 8).contains(&tail.len()),
        "invalid dictzip trailer length"
    );
    let (end, mut trailer) = tail.split_at(tail.len() - 8);
    if status == Status::StreamEnd {
        ensure!(end.is_empty(), "unexpected dictzip deflate tail");
    } else {
        let (status, size) = inflate_part(&mut inflate, end, &mut decoded)?;
        ensure!(
            status == Status::StreamEnd && size == 0,
            "invalid dictzip deflate tail"
        );
    }
    ensure!(
        u32::from_le_bytes(read_number(&mut trailer)?) == crc.sum(),
        "incorrect dictzip payload checksum"
    );
    ensure!(
        u64::from(u32::from_le_bytes(read_number(&mut trailer)?)) == expanded,
        "incorrect dictzip payload length"
    );
    Ok(decoded_file)
}

fn inflate_part(
    inflate: &mut Decompress,
    input: &[u8],
    output: &mut [u8],
) -> Result<(Status, usize)> {
    let (start_in, start_out) = (inflate.total_in(), inflate.total_out());
    let status = inflate.decompress(input, output, FlushDecompress::None)?;
    ensure!(
        inflate.total_in() - start_in == input.len() as u64,
        "unconsumed dictzip chunk data"
    );
    Ok((status, (inflate.total_out() - start_out) as usize))
}

fn read_header(source: &mut impl BufRead) -> Result<(u16, Vec<u16>)> {
    let fixed: [u8; 10] = read_number(source)?;
    let flags = fixed[3];
    ensure!(
        fixed[..3] == [31, 139, 8] && flags & 0xe0 == 0 && flags & 4 != 0,
        "invalid dictzip gzip header"
    );
    let len = read_number(source)?;
    let mut extra = vec![0; usize::from(u16::from_le_bytes(len))];
    source.read_exact(&mut extra)?;
    let mut ra = None;
    let mut fields = extra.as_slice();
    while !fields.is_empty() {
        let id: [u8; 2] = read_number(&mut fields)?;
        let length = usize::from(u16::from_le_bytes(read_number(&mut fields)?));
        let (data, remainder) = fields
            .split_at_checked(length)
            .context("truncated dictzip extra field")?;
        if &id == b"RA" {
            ensure!(ra.replace(data).is_none(), "duplicate dictzip RA table");
        }
        fields = remainder;
    }
    let mut table = ra.context("missing dictzip RA table")?;
    ensure!(
        u16::from_le_bytes(read_number(&mut table)?) == 1,
        "unsupported dictzip RA version"
    );
    let chunk_size = u16::from_le_bytes(read_number(&mut table)?);
    let chunks = usize::from(u16::from_le_bytes(read_number(&mut table)?));
    ensure!(
        chunk_size > 0 && chunks > 0 && table.len() == chunks * 2,
        "invalid dictzip RA geometry"
    );
    let (lengths, _) = table.as_chunks::<2>();
    let lengths: Vec<_> = lengths.iter().copied().map(u16::from_le_bytes).collect();
    ensure!(!lengths.contains(&0), "empty dictzip chunk");

    let mut header_crc = Crc::new();
    header_crc.update(&fixed);
    header_crc.update(&len);
    header_crc.update(&extra);
    for flag in [8, 16] {
        if flags & flag != 0 {
            let mut value = Vec::new();
            source.take(MAX_HEADER_STRING).read_until(0, &mut value)?;
            ensure!(
                value.last() == Some(&0),
                "unterminated dictzip header string"
            );
            header_crc.update(&value);
        }
    }
    if flags & 2 != 0 {
        let expected = u16::from_le_bytes(read_number(source)?);
        ensure!(
            header_crc.sum() as u16 == expected,
            "incorrect dictzip header checksum"
        );
    }
    Ok((chunk_size, lengths))
}
