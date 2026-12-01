mod stardict;
mod text;

use std::{
    collections::HashMap,
    fs::File,
    io::Write,
    path::{Path, PathBuf},
    time::{Duration, Instant},
};

use anyhow::{Context, Result, ensure};
use axum::{
    Router,
    body::{Body, Bytes},
    extract::{DefaultBodyLimit, Multipart, multipart::MultipartError},
    http::{StatusCode, header},
    response::{IntoResponse, Response},
    routing::post,
};
use mdictlib::{ChecksumPolicy, Limits, MdxFile, OpenOptions};
use rd_store::{ApiError, ScopedUser, Store};
use serde::Serialize;
use tempfile::TempDir;
use tokio::{
    runtime::Handle,
    sync::{Semaphore, mpsc, oneshot},
};
use tokio_stream::wrappers::ReceiverStream;

const MIB: usize = 1024 * 1024;
const MAX_UPLOAD: usize = 64 * MIB;
const MAX_BODY: usize = MAX_UPLOAD + 64 * 1024;
const MAX_ENTRIES: u32 = 100_000;
const MAX_RECORD: usize = 64 * 1024;
const MAX_TERM: usize = 1024;
const DONE: &[u8] = b"{\"done\":true}\n";
const MAX_OUTPUT: usize = 32 * MIB;
const MAX_READ: usize = 128 * MIB;
const MAX_FILES: usize = 4;
const UPLOAD_TIMEOUT: Duration = Duration::from_secs(120);
const CONVERSION_TIMEOUT: Duration = Duration::from_secs(120);
const SEND_TIMEOUT: Duration = Duration::from_secs(15);
static SLOTS: Semaphore = Semaphore::const_new(2);

pub(super) fn router() -> Router<Store> {
    Router::new().route(
        "/dictionary/convert",
        post(convert).layer(DefaultBodyLimit::max(MAX_BODY)),
    )
}

#[derive(Clone, Copy, PartialEq, Eq, Hash)]
enum FileKind {
    Mdx,
    Info,
    Index,
    Data,
    Dictzip,
    Synonyms,
}

impl FileKind {
    fn from_name(name: &str) -> Option<(Self, &str)> {
        if name.len() > 255 || name.contains(['/', '\\', ':']) || name.chars().any(char::is_control)
        {
            return None;
        }
        let (stem, suffix) = name.rsplit_once('.')?;
        let (kind, stem) = match suffix.to_ascii_lowercase().as_str() {
            "mdx" => (Self::Mdx, stem),
            "ifo" => (Self::Info, stem),
            "idx" => (Self::Index, stem),
            "dict" => (Self::Data, stem),
            "syn" => (Self::Synonyms, stem),
            "dz" => {
                let (stem, dict) = stem.rsplit_once('.')?;
                if !dict.eq_ignore_ascii_case("dict") {
                    return None;
                }
                (Self::Dictzip, stem)
            }
            _ => return None,
        };
        (!stem.trim().is_empty() && !matches!(stem, "." | "..")).then_some((kind, stem))
    }

    fn staged_name(self) -> &'static str {
        match self {
            Self::Mdx => "input.mdx",
            Self::Info => "input.ifo",
            Self::Index => "input.idx",
            Self::Data => "input.dict",
            Self::Dictzip => "input.dict.dz",
            Self::Synonyms => "input.syn",
        }
    }
}

enum Source {
    Mdx(PathBuf),
    StarDict(stardict::Source),
}

impl Source {
    fn from_files(mut files: HashMap<FileKind, PathBuf>) -> Option<Self> {
        if let Some(mdx) = files.remove(&FileKind::Mdx) {
            return files.is_empty().then_some(Self::Mdx(mdx));
        }
        let data = match (
            files.remove(&FileKind::Data),
            files.remove(&FileKind::Dictzip),
        ) {
            (Some(path), None) => stardict::Data::Plain(path),
            (None, Some(path)) => stardict::Data::Dictzip(path),
            _ => return None,
        };
        Some(Self::StarDict(stardict::Source {
            info: files.remove(&FileKind::Info)?,
            index: files.remove(&FileKind::Index)?,
            synonyms: files.remove(&FileKind::Synonyms),
            data,
        }))
    }
}

enum UploadError {
    Multipart(MultipartError),
    Selection(&'static str),
    TooLarge,
    Timeout,
    Storage,
}

impl IntoResponse for UploadError {
    fn into_response(self) -> Response {
        match self {
            Self::Multipart(error) => error.into_response(),
            Self::Selection(message) => ApiError::bad(message).into_response(),
            Self::TooLarge => StatusCode::PAYLOAD_TOO_LARGE.into_response(),
            Self::Timeout => StatusCode::REQUEST_TIMEOUT.into_response(),
            Self::Storage => ApiError::internal("dictionary staging failed").into_response(),
        }
    }
}

async fn stage(mut multipart: Multipart, directory: &Path) -> Result<Source, UploadError> {
    let mut files = HashMap::new();
    let mut base = String::new();
    let mut total = 0;
    while let Some(mut part) = multipart
        .next_field()
        .await
        .map_err(UploadError::Multipart)?
    {
        if part.name() != Some("files") || files.len() == MAX_FILES {
            return Err(UploadError::Selection(
                "expected up to four dictionary files in the files field",
            ));
        }
        let (kind, stem) = part
            .file_name()
            .and_then(FileKind::from_name)
            .ok_or(UploadError::Selection("unsupported dictionary filename"))?;
        if files.is_empty() {
            base = stem.to_owned();
        }
        if stem != base || files.contains_key(&kind) {
            return Err(UploadError::Selection(
                "dictionary filenames must have matching stems and distinct extensions",
            ));
        }
        let path = directory.join(kind.staged_name());
        let mut file = File::create(&path).map_err(|_| UploadError::Storage)?;
        while let Some(chunk) = part.chunk().await.map_err(UploadError::Multipart)? {
            total += chunk.len();
            if total > MAX_UPLOAD {
                return Err(UploadError::TooLarge);
            }
            file.write_all(&chunk).map_err(|_| UploadError::Storage)?;
        }
        files.insert(kind, path);
    }
    Source::from_files(files).ok_or(UploadError::Selection(
        "select one MDX or a matching StarDict IFO, IDX and DICT or DICT.DZ bundle",
    ))
}

async fn convert(_: ScopedUser, multipart: Multipart) -> Response {
    let Ok(permit) = SLOTS.try_acquire() else {
        return StatusCode::SERVICE_UNAVAILABLE.into_response();
    };
    let (sender, receiver) = mpsc::channel(8);
    let (ready, accepted) = oneshot::channel();
    let runtime = Handle::current();
    tokio::task::spawn_blocking(move || {
        let _permit = permit;
        convert_on_worker(multipart, ready, sender, runtime);
    });
    match accepted.await {
        Ok(Ok(())) => {}
        Ok(Err(error)) => return error.into_response(),
        Err(_) => return StatusCode::INTERNAL_SERVER_ERROR.into_response(),
    }
    (
        [
            (header::CONTENT_TYPE, "application/x-ndjson"),
            (header::CACHE_CONTROL, "no-store"),
        ],
        Body::from_stream(ReceiverStream::new(receiver)),
    )
        .into_response()
}

fn convert_on_worker(
    multipart: Multipart,
    mut ready: oneshot::Sender<Result<(), UploadError>>,
    sender: mpsc::Sender<Result<Bytes, std::convert::Infallible>>,
    runtime: Handle,
) {
    let directory = match TempDir::with_prefix("lampbean-dictionary-") {
        Ok(directory) => directory,
        Err(_) => {
            let _ = ready.send(Err(UploadError::Storage));
            return;
        }
    };
    // File handles belong to this worker, including during async upload reads.
    // On cancellation they close before the staging directory is removed.
    let staged = runtime.block_on(async {
        tokio::select! {
            biased;
            () = ready.closed() => None,
            staged = tokio::time::timeout(UPLOAD_TIMEOUT, stage(multipart, directory.path())) => {
                Some(staged.unwrap_or(Err(UploadError::Timeout)))
            }
        }
    });
    let source = match staged {
        Some(Ok(source)) => source,
        Some(Err(error)) => {
            drop(directory);
            let _ = ready.send(Err(error));
            return;
        }
        None => return,
    };
    if ready.send(Ok(())).is_err() {
        return;
    }
    let mut output = Output {
        sender,
        runtime,
        deadline: Instant::now() + CONVERSION_TIMEOUT,
        bytes: 0,
        read_bytes: 0,
    };
    let result = match source {
        Source::Mdx(path) => read_mdx(&path, &mut output),
        Source::StarDict(files) => files.read(&mut output),
    };
    drop(directory);
    if result.is_ok() && output.check_active().is_ok() {
        let _ = output.send(Bytes::from_static(DONE));
    }
}

struct Output {
    sender: mpsc::Sender<Result<Bytes, std::convert::Infallible>>,
    runtime: Handle,
    deadline: Instant,
    bytes: usize,
    read_bytes: usize,
}

#[derive(Serialize)]
struct Entry<'a> {
    term: &'a str,
    definition: &'a str,
}

impl Output {
    fn check_active(&self) -> Result<()> {
        ensure!(
            !self.sender.is_closed() && Instant::now() < self.deadline,
            "dictionary conversion stopped"
        );
        Ok(())
    }

    fn charge_record(&mut self, size: usize) -> Result<()> {
        self.read_bytes += size;
        ensure!(
            self.read_bytes <= MAX_READ,
            "dictionary record byte limit exceeded"
        );
        Ok(())
    }

    fn send(&self, bytes: Bytes) -> Result<()> {
        self.runtime.block_on(async {
            tokio::time::timeout(
                SEND_TIMEOUT.min(self.deadline.saturating_duration_since(Instant::now())),
                self.sender.send(Ok(bytes)),
            )
            .await??;
            Ok(())
        })
    }

    fn entry(&mut self, term: &str, definition: &str) -> Result<()> {
        self.check_active()?;
        let term = text::clean(term);
        let term = term.trim();
        ensure!(
            term.len() <= MAX_TERM && definition.len() <= MAX_RECORD,
            "oversized dictionary entry"
        );
        if term.is_empty() || definition.is_empty() {
            return Ok(());
        }
        let mut line = serde_json::to_vec(&Entry { term, definition })?;
        line.push(b'\n');
        self.bytes += line.len();
        ensure!(
            self.bytes <= MAX_OUTPUT - DONE.len(),
            "dictionary output limit exceeded"
        );
        self.send(line.into())
    }
}

fn read_mdx(path: &Path, output: &mut Output) -> Result<()> {
    let limits = Limits::new()
        .with_header_xml_bytes(64 * 1024)
        .with_header_attributes(256)
        .with_key_index_bytes(4 * MIB)
        .with_record_index_bytes(4 * MIB)
        .with_compressed_block_bytes(8 * MIB)
        .with_decompressed_block_bytes(16 * MIB)
        .with_block_metadata_bytes(8 * MIB)
        .with_key_block_entries(u64::from(MAX_ENTRIES))
        .with_materialized_record_bytes(MAX_RECORD)
        .with_locator_entries(0)
        .with_locator_bytes(0)
        .with_working_memory_bytes(48 * MIB);
    let options = OpenOptions::new()
        .with_limits(limits)
        .with_checksum_policy(ChecksumPolicy::Verify);
    output.check_active()?;
    let dictionary = MdxFile::open_with_options(path, &options)?;
    ensure!(
        !dictionary.is_empty() && dictionary.len() <= u64::from(MAX_ENTRIES),
        "invalid MDX entry count"
    );
    let mut entries = dictionary.entries();
    for _ in 0..dictionary.len() {
        output.check_active()?;
        let entry = entries.next().transpose()?.context("missing MDX entry")?;
        ensure!(entry.text().len() <= MAX_RECORD, "oversized MDX text");
        output.charge_record(entry.text().len() + entry.key().len())?;
        if !entry.text().trim_start().starts_with("@@@LINK=") {
            output.entry(entry.key(), &text::from_markup(entry.text())?)?;
        }
    }
    ensure!(entries.next().is_none(), "unexpected trailing MDX entries");
    Ok(())
}
