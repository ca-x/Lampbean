use std::{
    collections::BTreeMap,
    fs::File,
    io::{BufReader, Read},
    path::Path,
};

use percent_encoding::percent_decode_str;
use zip::{ZipArchive, unstable::read::ZipIterable};

use crate::{FormatError, MAX_ENTRY, MIB, Result, extension, invalid};

const MAX_ENTRIES: usize = 16_384;
const MAX_EXPANDED: u64 = 512 * MIB;

pub(super) struct Archive {
    zip: ZipArchive<BufReader<File>>,
    entries: BTreeMap<String, usize>,
    remaining: u64,
}

impl Archive {
    pub(super) fn open(path: &Path) -> Result<Self> {
        let mut file = BufReader::new(File::open(path)?);
        let directory = ZipIterable::try_new(&mut file, Default::default()).map_err(invalid)?;
        if directory.len() > MAX_ENTRIES {
            return Err(FormatError::Limit("ZIP entry count"));
        }
        let mut zip = ZipArchive::new(file).map_err(invalid)?;
        zip.validate_header_consistency().map_err(invalid)?;
        if zip.has_overlapping_files().map_err(invalid)? {
            return Err(invalid("overlapping ZIP entries"));
        }
        let metadata = zip.metadata();
        let mut entries = BTreeMap::new();
        let mut total = 0u64;
        for i in 0..metadata.len() {
            let entry = metadata.entry(i).map_err(invalid)?;
            let name = entry.name().map_err(invalid)?;
            let path = name.strip_suffix('/').unwrap_or(&name);
            if path.len() > 4096
                || !safe_path(path)
                || path.split('/').any(|p| matches!(p, "" | "." | ".."))
                || entry.is_symlink()
            {
                return Err(invalid("invalid ZIP entry path"));
            }
            if entry.encrypted() {
                return Err(FormatError::Unsupported("encrypted ZIP".into()));
            }
            let size = entry.size();
            if size > MAX_ENTRY
                || (size > MIB && size > entry.compressed_size().saturating_mul(400))
            {
                return Err(FormatError::Limit("ZIP entry size or compression ratio"));
            }
            total = total.saturating_add(size);
            if total > MAX_EXPANDED {
                return Err(FormatError::Limit("expanded ZIP size"));
            }
            if !entry.is_dir() && entries.insert(path.to_owned(), i).is_some() {
                return Err(invalid("duplicate ZIP entry"));
            }
        }
        Ok(Self {
            zip,
            entries,
            remaining: MAX_EXPANDED + MAX_EXPANDED / 2,
        })
    }

    pub(super) fn contains(&self, name: &str) -> bool {
        self.entries.contains_key(name)
    }
    pub(super) fn names(&self) -> impl Iterator<Item = &str> {
        self.entries.keys().map(String::as_str)
    }

    pub(super) fn single_fb2(&self) -> Option<String> {
        let mut books = self.names().filter(|n| extension(n) == "fb2");
        let first = books.next()?;
        books.next().is_none().then(|| first.into())
    }

    pub(super) fn read(&mut self, name: &str, limit: u64) -> Result<Vec<u8>> {
        let index = *self
            .entries
            .get(name)
            .ok_or_else(|| invalid(format!("missing ZIP member {name}")))?;
        let entry = self.zip.by_index(index).map_err(invalid)?;
        let size = entry.size();
        let allowed = limit.min(self.remaining);
        if size > allowed {
            return Err(FormatError::Limit("expanded book content"));
        }
        let mut result = Vec::with_capacity(size as usize);
        entry.take(size + 1).read_to_end(&mut result)?;
        if result.len() as u64 != size {
            return Err(invalid("incorrect ZIP member size"));
        }
        self.remaining -= size;
        Ok(result)
    }
}

fn safe_path(path: &str) -> bool {
    !path.starts_with('/') && !path.contains(['\\', ':']) && !path.chars().any(char::is_control)
}

/// Resolve a publication URL within the archive's virtual root. The result is a map key only.
pub(super) fn resolve(base: &str, href: &str) -> Option<String> {
    let raw = href.trim().split(['#', '?']).next()?;
    if raw.is_empty() {
        return Some(base.to_owned());
    }
    let path = percent_decode_str(raw).decode_utf8().ok()?;
    if !safe_path(&path) {
        return None;
    }
    let mut parts: Vec<_> = base
        .rsplit_once('/')
        .map(|(dir, _)| dir.split('/').collect())
        .unwrap_or_default();
    for item in path.split('/') {
        match item {
            "" | "." => {}
            ".." => {
                parts.pop()?;
            }
            name => parts.push(name),
        }
    }
    (!parts.is_empty()).then(|| parts.join("/"))
}
