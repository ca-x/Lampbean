//! Extraction of independently usable OpenType faces from shared-table collections.

use crate::{FormatError, MAX_ENTRY, Result, invalid};

fn checksum(bytes: &[u8]) -> u32 {
    bytes.as_chunks::<4>().0.iter().fold(0u32, |sum, word| {
        sum.wrapping_add(u32::from_be_bytes(*word))
    })
}

/// Extracts a zero-based TTC/OTC face as a standalone TrueType or CFF OpenType font.
///
/// Shared tables are copied, offsets are rebased and checksums are recomputed. A collection
/// signature cannot describe the derivative file and is omitted.
///
/// # Errors
/// Returns an error for invalid collections, table bounds, unsupported sizes or missing faces.
pub fn ttc_face(collection: &[u8], index: u32) -> Result<Vec<u8>> {
    let count = ttf_parser::fonts_in_collection(collection)
        .ok_or_else(|| invalid("expected an OpenType collection"))?;
    if index >= count || count > 1024 || collection.len() as u64 > MAX_ENTRY {
        return Err(invalid("invalid font collection size or face index"));
    }
    let face = ttf_parser::Face::parse(collection, index).map_err(invalid)?;
    let records: Vec<_> = face
        .raw_face()
        .table_records
        .into_iter()
        .filter(|r| r.tag.to_bytes() != *b"DSIG")
        .collect();
    let num = u16::try_from(records.len())
        .ok()
        .filter(|n| (1..4096).contains(n))
        .ok_or_else(|| invalid("invalid font table count"))?;
    let slot = 12 + 4 * index as usize;
    let offset = u32::from_be_bytes(
        collection
            .get(slot..slot + 4)
            .and_then(|b| b.try_into().ok())
            .ok_or_else(|| invalid("invalid face offset"))?,
    ) as usize;
    let flavor = collection
        .get(offset..)
        .and_then(|s| s.get(..4))
        .ok_or_else(|| invalid("invalid face header"))?;
    let mut out = vec![0; 12 + 16 * records.len()];
    out[..4].copy_from_slice(flavor);
    let selector = num.ilog2() as u16;
    let search_range = (1u16 << selector) * 16;
    for (pos, v) in [
        (4, num),
        (6, search_range),
        (8, selector),
        (10, num * 16 - search_range),
    ] {
        out[pos..pos + 2].copy_from_slice(&v.to_be_bytes());
    }
    let mut adjustment = None;
    for (i, rec) in records.into_iter().enumerate() {
        let table = collection
            .get(rec.offset as usize..)
            .and_then(|b| b.get(..rec.length as usize))
            .ok_or_else(|| invalid("font table outside collection"))?;
        let offset = out.len();
        if (offset + table.len()) as u64 > MAX_ENTRY {
            return Err(FormatError::Limit("standalone font size"));
        }
        out.extend_from_slice(table);
        if rec.tag.to_bytes() == *b"head" {
            if table.len() < 12 {
                return Err(invalid("truncated head table"));
            }
            out[offset + 8..offset + 12].fill(0);
            adjustment = Some(offset + 8);
        }
        out.resize(out.len().next_multiple_of(4), 0);
        let sum = checksum(&out[offset..]);
        let p = 12 + i * 16;
        for (j, v) in [rec.tag.0, sum, offset as u32, rec.length]
            .into_iter()
            .enumerate()
        {
            let pos = p + j * 4;
            out[pos..pos + 4].copy_from_slice(&v.to_be_bytes());
        }
    }
    let pos = adjustment.ok_or_else(|| invalid("missing head table"))?;
    let value = 0xb1b0_afbau32.wrapping_sub(checksum(&out));
    out[pos..pos + 4].copy_from_slice(&value.to_be_bytes());
    Ok(out)
}

pub(super) fn selected_face(collection: &[u8], fragment: &str) -> Option<u32> {
    if fragment.is_empty() {
        return Some(0);
    }
    let count = ttf_parser::fonts_in_collection(collection)?;
    (0..count.min(1024)).find(|&i| {
        ttf_parser::Face::parse(collection, i)
            .ok()
            .is_some_and(|face| {
                face.names().into_iter().any(|n| {
                    n.name_id == ttf_parser::name_id::POST_SCRIPT_NAME
                        && (n.to_string().as_deref() == Some(fragment)
                            || n.name == fragment.as_bytes())
                })
            })
    })
}
