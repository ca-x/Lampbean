//! Imports a file received from the operating system without loading the book into memory.
use std::{io::SeekFrom, path::PathBuf, time::Duration};

use anyhow::{Context, Result, ensure};
use reqwest::{Client, RequestBuilder, Response, StatusCode, Url};
use serde::Deserialize;
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use tokio::{
    fs::File,
    io::{AsyncReadExt, AsyncSeekExt},
    sync::watch,
};

#[derive(Deserialize)]
struct Limits {
    max_book_bytes: u64,
    chunk_bytes: u64,
}
#[derive(Deserialize)]
struct Session {
    id: String,
    received: u64,
    chunk_bytes: u64,
    doc_id: Option<String>,
}
#[derive(Deserialize)]
struct Offset {
    received: u64,
}
#[derive(Deserialize)]
struct Finished {
    doc_id: String,
}

async fn checked(request: RequestBuilder) -> Result<Response> {
    let response = request.send().await?;
    if let Err(error) = response.error_for_status_ref() {
        let detail = response.json::<Value>().await.unwrap_or_default();
        return Err(error).context(
            detail["message"]
                .as_str()
                .unwrap_or("Import failed")
                .to_owned(),
        );
    }
    ensure!(
        response.status().is_success(),
        "Unexpected import response ({})",
        response.status()
    );
    Ok(response)
}

fn retryable(error: &anyhow::Error) -> bool {
    error.downcast_ref::<reqwest::Error>().is_some_and(|err| {
        err.is_timeout()
            || err.is_connect()
            || err.is_body()
            || err.is_request()
            || err.is_decode()
            || err
                .status()
                .is_some_and(|s| s.is_server_error() || matches!(s.as_u16(), 404 | 408 | 429))
    })
}

struct Upload<'a> {
    client: Client,
    base: Url,
    token: &'a str,
    name: &'a str,
    size: u64,
    digest: String,
    chunk: u64,
    progress: watch::Sender<(&'static str, u32)>,
}

impl Upload<'_> {
    fn url(&self, segments: &[&str]) -> Url {
        let mut url = self.base.clone();
        url.path_segments_mut()
            .expect("validated HTTP origin")
            .extend(segments);
        url
    }

    async fn begin(&self) -> Result<Session> {
        let body = json!({"name":self.name,"size":self.size,"sha256":self.digest});
        Ok(checked(
            self.client
                .post(self.url(&["uploads"]))
                .bearer_auth(self.token)
                .json(&body),
        )
        .await?
        .json()
        .await?)
    }

    async fn transfer(&self, file: &mut File, previous: &mut Option<String>) -> Result<String> {
        // The server owns the committed offset. A repeated begin after a restart
        // identifies the same owner's file by its name, size and full digest.
        let session = if let Some(id) = previous.as_deref() {
            let request = self
                .client
                .get(self.url(&["uploads", id]))
                .bearer_auth(self.token);
            match checked(request).await {
                Ok(response) => response.json().await?,
                Err(e)
                    if e.downcast_ref::<reqwest::Error>()
                        .and_then(reqwest::Error::status)
                        == Some(StatusCode::NOT_FOUND) =>
                {
                    self.begin().await?
                }
                Err(e) => return Err(e),
            }
        } else {
            self.begin().await?
        };
        ensure!(
            !session.id.is_empty() && session.chunk_bytes == self.chunk,
            "Invalid upload session"
        );
        *previous = Some(session.id.clone());
        let id = session.id.as_str();
        let doc = if let Some(doc) = session.doc_id {
            doc
        } else {
            let mut at = session.received;
            ensure!(
                at <= self.size && (at == self.size || at.is_multiple_of(self.chunk)),
                "Invalid upload offset"
            );
            while at < self.size {
                self.progress
                    .send_replace(("uploading", (100 * at / self.size) as u32));
                let length = (self.size - at).min(self.chunk);
                file.seek(SeekFrom::Start(at)).await?;
                let chunk = file.try_clone().await?.take(length);
                let number = (at / self.chunk).to_string();
                let request = self
                    .client
                    .put(self.url(&["uploads", id, "chunks", &number]))
                    .bearer_auth(self.token)
                    .header("Content-Type", "application/octet-stream")
                    .header("Content-Length", length)
                    .body(reqwest::Body::wrap_stream(
                        tokio_util::io::ReaderStream::new(chunk),
                    ));
                let ack: Offset = checked(request).await?.json().await?;
                ensure!(
                    ack.received >= at + length
                        && ack.received <= self.size
                        && (ack.received == self.size || ack.received.is_multiple_of(self.chunk)),
                    "Invalid confirmed upload offset"
                );
                at = ack.received;
            }
            self.progress.send_replace(("parsing", 100));
            let finish = self
                .client
                .post(self.url(&["uploads", id, "finish"]))
                .bearer_auth(self.token)
                .timeout(Duration::from_secs(900));
            checked(finish).await?.json::<Finished>().await?.doc_id
        };
        ensure!(!doc.is_empty(), "Import returned no document");
        checked(
            self.client
                .get(self.url(&["docs", &doc]))
                .bearer_auth(self.token),
        )
        .await?;
        Ok(doc)
    }
}

pub async fn file(
    path: PathBuf,
    origin: String,
    token: String,
    progress: watch::Sender<(&'static str, u32)>,
) -> Result<String> {
    let mut url = Url::parse(&origin)?;
    ensure!(
        matches!(url.scheme(), "http" | "https") && url.origin().ascii_serialization() == origin,
        "Invalid library origin"
    );
    ensure!(path.is_absolute(), "Expected an absolute file path");
    let name = path
        .file_name()
        .and_then(|v| v.to_str())
        .context("Invalid file name")?;
    let mut file = File::open(&path).await?;
    let metadata = file.metadata().await?;
    ensure!(metadata.is_file(), "Choose a regular file");
    let size = metadata.len();
    let client = Client::builder()
        .redirect(reqwest::redirect::Policy::none())
        .connect_timeout(Duration::from_secs(15))
        .timeout(Duration::from_secs(120))
        .build()?;
    url.set_path("/api/v1/uploads/limits");
    let limits = match checked(client.get(url.clone()).bearer_auth(&token)).await {
        Ok(response) => Some(response.json::<Limits>().await?),
        Err(e)
            if e.downcast_ref::<reqwest::Error>()
                .and_then(reqwest::Error::status)
                == Some(StatusCode::NOT_FOUND) =>
        {
            None
        }
        Err(e) => return Err(e),
    };
    if let Some(limits) = &limits {
        ensure!(
            size <= limits.max_book_bytes,
            "BOOK_LIMIT={}",
            limits.max_book_bytes
        );
        ensure!(
            limits.chunk_bytes > 0 && limits.max_book_bytes > 0,
            "Invalid upload limits"
        );
    }
    // Older servers accept only the streaming document import. Small files fit
    // in one chunk and use the same entry point without a second read.
    let Some(limits) = limits.filter(|l| size > l.chunk_bytes) else {
        url.set_path("/api/v1/docs");
        url.query_pairs_mut().append_pair("name", name);
        let document = checked(
            client
                .post(url)
                .bearer_auth(token)
                .timeout(Duration::from_secs(900))
                .header("Content-Type", "application/octet-stream")
                .header("Content-Length", size)
                .body(reqwest::Body::wrap_stream(
                    tokio_util::io::ReaderStream::new(file),
                )),
        )
        .await?
        .json::<Value>()
        .await?;
        return document["id"]
            .as_str()
            .filter(|id| !id.is_empty())
            .map(str::to_owned)
            .context("Import returned no document");
    };
    let mut hash = Sha256::new();
    let mut scanned = 0;
    let mut buffer = vec![0; 128 * 1024];
    loop {
        let n = file.read(&mut buffer).await?;
        if n == 0 {
            break;
        }
        hash.update(&buffer[..n]);
        scanned += n as u64;
        ensure!(scanned <= size, "The file changed during import");
        let percent = (100 * scanned / size) as u32;
        progress.send_if_modified(|old| {
            let next = ("checking", percent);
            if *old == next {
                false
            } else {
                *old = next;
                true
            }
        });
    }
    ensure!(scanned == size, "The file changed during import");
    url.set_path("/api/v1");
    let upload = Upload {
        client,
        base: url,
        token: &token,
        name,
        size,
        digest: format!("{:x}", hash.finalize()),
        chunk: limits.chunk_bytes,
        progress,
    };
    let mut session = None;
    for attempt in 0_u32.. {
        match upload.transfer(&mut file, &mut session).await {
            Err(e) if attempt < 2 && retryable(&e) => {
                upload.progress.send_replace(("retrying", 0));
                tokio::time::sleep(Duration::from_millis(350 << attempt)).await;
            }
            result => return result,
        }
    }
    unreachable!()
}
