mod dictzip;

use std::{
    collections::HashMap,
    fs::File,
    io::{BufRead, BufReader, Read, Seek, SeekFrom},
    path::{Path, PathBuf},
};

use anyhow::{Context, Result, ensure};
use quireink_stardict::Info;

use super::{MAX_ENTRIES, MAX_RECORD, Output, text};

const MAX_INFO: usize = 16 * 1024;
const MAX_KEY: usize = 255;

pub(super) struct Source {
    pub(super) info: PathBuf,
    pub(super) index: PathBuf,
    pub(super) synonyms: Option<PathBuf>,
    pub(super) data: Data,
}

pub(super) enum Data {
    Plain(PathBuf),
    Dictzip(PathBuf),
}

struct Span {
    offset: u64,
    size: usize,
}

impl Source {
    pub(super) fn read(self, output: &mut Output) -> Result<()> {
        output.check_active()?;
        let mut index = BufReader::new(File::open(self.index)?);
        let index_size = index.get_ref().metadata()?.len();
        let info = read_info(&self.info, index_size, self.synonyms.is_some())?;
        let mut data = match self.data {
            Data::Plain(path) => File::open(path)?,
            Data::Dictzip(path) => dictzip::expand(&path, output)?,
        };
        let payload_size = data.metadata()?.len();
        let mut spans = Vec::with_capacity(if self.synonyms.is_some() {
            info.word_count as usize
        } else {
            0
        });
        let mut previous = String::new();
        let mut raw = Vec::new();
        for _ in 0..info.word_count {
            output.check_active()?;
            let term = read_key(&mut index, &previous)?;
            let offset = if info.offset_bits == 64 {
                u64::from_be_bytes(read_number(&mut index)?)
            } else {
                u64::from(u32::from_be_bytes(read_number(&mut index)?))
            };
            let size = u32::from_be_bytes(read_number(&mut index)?) as usize;
            ensure!(size <= MAX_RECORD, "oversized StarDict record");
            ensure!(
                offset
                    .checked_add(size as u64)
                    .is_some_and(|end| end <= payload_size),
                "StarDict record outside payload"
            );
            let span = Span { offset, size };
            emit(
                &mut data,
                &span,
                &mut raw,
                &term,
                info.types.as_deref(),
                output,
            )?;
            if self.synonyms.is_some() {
                spans.push(span);
            }
            previous = term;
        }
        ensure!(
            index.fill_buf()?.is_empty(),
            "unexpected trailing StarDict index data"
        );
        if let Some(path) = self.synonyms {
            let mut synonyms = BufReader::new(File::open(path)?);
            previous.clear();
            for _ in 0..info.syn_count {
                output.check_active()?;
                let term = read_key(&mut synonyms, &previous)?;
                let ordinal = u32::from_be_bytes(read_number(&mut synonyms)?) as usize;
                let span = spans
                    .get(ordinal)
                    .context("invalid StarDict synonym target")?;
                emit(
                    &mut data,
                    span,
                    &mut raw,
                    &term,
                    info.types.as_deref(),
                    output,
                )?;
                previous = term;
            }
            ensure!(
                synonyms.fill_buf()?.is_empty(),
                "unexpected trailing StarDict synonym data"
            );
        }
        Ok(())
    }
}

fn read_info(path: &Path, index_size: u64, has_synonyms: bool) -> Result<Info> {
    let mut text = String::new();
    File::open(path)?
        .take(MAX_INFO as u64 + 1)
        .read_to_string(&mut text)?;
    ensure!(text.len() <= MAX_INFO, "StarDict metadata limit exceeded");
    let mut lines = text.trim_start_matches('\u{feff}').lines();
    ensure!(
        lines.next() == Some("StarDict's dict ifo file"),
        "invalid StarDict signature"
    );
    let mut fields = HashMap::new();
    for line in lines {
        if let Some((key, value)) = line.split_once('=') {
            ensure!(
                fields.insert(key.trim(), value.trim()).is_none(),
                "duplicate StarDict metadata field"
            );
        }
    }
    let version = fields.get("version").copied();
    ensure!(
        matches!(version, Some("2.4.2" | "3.0.0")),
        "unsupported StarDict version"
    );
    ensure!(
        fields.get("bookname").is_some_and(|name| !name.is_empty()),
        "missing StarDict book name"
    );
    ensure!(
        fields
            .get("idxfilesize")
            .and_then(|value| value.parse::<u64>().ok())
            == Some(index_size),
        "incorrect StarDict index size"
    );
    match fields.get("idxoffsetbits").copied() {
        None | Some("32") => {}
        Some("64") if version == Some("3.0.0") => {}
        _ => anyhow::bail!("unsupported StarDict offset width"),
    }
    let count = fields
        .get("synwordcount")
        .map_or(Ok(0), |count| count.parse::<u32>())?;
    ensure!(
        has_synonyms == (count > 0),
        "StarDict synonym file and count must agree"
    );
    if let Some(types) = fields.get("sametypesequence") {
        ensure!(
            !types.is_empty()
                && types.len() <= 64
                && types.bytes().all(|byte| byte.is_ascii_alphabetic()),
            "invalid StarDict field types"
        );
    }
    let info = Info::parse(&text).map_err(|error| anyhow::anyhow!("{error}"))?;
    ensure!(
        info.word_count
            .checked_add(info.syn_count)
            .is_some_and(|total| total <= MAX_ENTRIES),
        "StarDict entry count limit exceeded"
    );
    Ok(info)
}

fn read_number<const N: usize>(reader: &mut impl Read) -> Result<[u8; N]> {
    let mut bytes = [0; N];
    reader.read_exact(&mut bytes)?;
    Ok(bytes)
}

fn read_key(reader: &mut impl BufRead, previous: &str) -> Result<String> {
    let mut key = Vec::new();
    reader.take(MAX_KEY as u64 + 1).read_until(0, &mut key)?;
    ensure!(
        key.pop() == Some(0) && !key.is_empty(),
        "invalid StarDict headword"
    );
    let key = String::from_utf8(key)?;
    let order = previous
        .bytes()
        .map(|b| b.to_ascii_lowercase())
        .cmp(key.bytes().map(|b| b.to_ascii_lowercase()));
    ensure!(
        order.then_with(|| previous.cmp(&key)).is_le(),
        "unsorted StarDict index"
    );
    Ok(key)
}

fn emit(
    data: &mut File,
    span: &Span,
    raw: &mut Vec<u8>,
    term: &str,
    types: Option<&str>,
    output: &mut Output,
) -> Result<()> {
    output.charge_record(span.size + term.len())?;
    raw.resize(span.size, 0);
    data.seek(SeekFrom::Start(span.offset))?;
    data.read_exact(raw)?;
    output.entry(term, &decode(raw, types)?)
}

fn decode(mut rest: &[u8], types: Option<&str>) -> Result<String> {
    let mut output = String::new();
    if let Some(types) = types {
        for (index, kind) in types.bytes().enumerate() {
            let field = if index + 1 == types.len() {
                if kind.is_ascii_lowercase() {
                    // A final text field may also carry its optional NUL terminator.
                    rest.strip_suffix(&[0]).unwrap_or(rest)
                } else {
                    rest
                }
            } else {
                split_field(&mut rest, kind)?
            };
            append_field(&mut output, kind, field)?;
        }
    } else {
        while let Some((&kind, fields)) = rest.split_first() {
            rest = fields;
            let field = split_field(&mut rest, kind)?;
            append_field(&mut output, kind, field)?;
        }
    }
    Ok(output)
}

fn split_field<'a>(rest: &mut &'a [u8], kind: u8) -> Result<&'a [u8]> {
    if kind.is_ascii_uppercase() {
        let length = u32::from_be_bytes(read_number(rest)?) as usize;
        let (field, tail) = rest
            .split_at_checked(length)
            .context("truncated StarDict binary field")?;
        *rest = tail;
        return Ok(field);
    }
    ensure!(kind.is_ascii_lowercase(), "invalid StarDict field type");
    let end = rest
        .iter()
        .position(|&byte| byte == 0)
        .context("unterminated StarDict text field")?;
    let field = &rest[..end];
    *rest = &rest[end + 1..];
    Ok(field)
}

fn append_field(output: &mut String, kind: u8, field: &[u8]) -> Result<()> {
    if kind.is_ascii_uppercase() {
        return Ok(());
    }
    ensure!(!field.contains(&0), "unexpected NUL in StarDict text field");
    let value = match kind {
        b'l' => text::clean(&String::from_utf8_lossy(field)),
        b'm' | b'y' | b't' => text::clean(std::str::from_utf8(field)?),
        b'h' | b'g' | b'x' | b'k' | b'w' => text::from_markup(std::str::from_utf8(field)?)?,
        _ => return Ok(()),
    };
    let value = value.trim();
    if !value.is_empty() {
        if !output.is_empty() {
            output.push('\n');
        }
        if kind == b't' {
            output.push('[');
        }
        output.push_str(value);
        if kind == b't' {
            output.push(']');
        }
        ensure!(output.len() <= MAX_RECORD, "StarDict text limit exceeded");
    }
    Ok(())
}
