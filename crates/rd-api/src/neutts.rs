//! Optional NeuTTS Mini 1 plugin. Only installation uses the network.
use anyhow::{Result, ensure};
use neutts_mini_1::{
    Runtime,
    download::{Downloader, FileStatus, Source},
};
use rd_store::ApiError;
use ring::digest::{SHA256, digest};
use std::{
    fs,
    io::{Cursor, Read},
    path::{Path, PathBuf},
    sync::Arc,
    time::Duration,
};
use tokio::sync::Mutex;

// Official 2.0.1 wheels are archives of the engine, dictionaries and stock voices.
// No Python interpreter or pip is needed. Never accept a caller-supplied library.
struct Asset {
    url: &'static str,
    hash: &'static str,
}
fn asset() -> Option<Asset> {
    #[cfg(target_arch = "x86_64")]
    if !std::is_x86_feature_detected!("avx2")
        || !std::is_x86_feature_detected!("fma")
        || !std::is_x86_feature_detected!("f16c")
    {
        return None;
    }
    #[cfg(all(target_arch = "aarch64", target_os = "linux"))]
    if !std::arch::is_aarch64_feature_detected!("dotprod")
        || !std::arch::is_aarch64_feature_detected!("fp16")
    {
        return None;
    }
    let (url, hash) = match (std::env::consts::OS, std::env::consts::ARCH) {
        ("macos", "aarch64") => (
            "https://files.pythonhosted.org/packages/a0/8b/190ba35689ca06a38648db4191c75497f50a3190ad6f1d6e7e1b7c8e40f0/neutts-2.0.1-py3-none-macosx_11_0_arm64.whl",
            "70d7bbab02e3ddc6d646acc1afeb31b5015ab15a8fbcc936f87f1574d814b8dc",
        ),
        ("linux", "aarch64") if cfg!(target_env = "gnu") => (
            "https://files.pythonhosted.org/packages/8b/d8/4aa650addd3a9dd88bc37ac219073641a58855db69f19ce49734ac17bf4a/neutts-2.0.1-py3-none-manylinux_2_27_aarch64.manylinux_2_28_aarch64.whl",
            "0342b5bb11134322873d29cf8ab0f118139b65dd06a362fc28c40d9a77aa3dc7",
        ),
        ("linux", "x86_64") if cfg!(target_env = "gnu") => (
            "https://files.pythonhosted.org/packages/1a/12/829998f8c98b59d02ef16d8d37abf54298c004bf969e349a823a224c41ff/neutts-2.0.1-py3-none-manylinux_2_27_x86_64.manylinux_2_28_x86_64.whl",
            "fcd679b7a0c96fd3c76f417a00dfbf998758d9ea111354b85f90563f12f3c3d9",
        ),
        ("windows", "x86_64") => (
            "https://files.pythonhosted.org/packages/ab/93/a9ae0dc467f7ed2c48e56345baae5c0401154996defda403fae23230592a/neutts-2.0.1-py3-none-win_amd64.whl",
            "32365bbc0da068cff984c03591e3e5c38aeb89910306ea00002c4676917115b9",
        ),
        _ => return None,
    };
    Some(Asset { url, hash })
}

fn checked_archive(bytes: Vec<u8>, asset: &Asset) -> Result<zip::ZipArchive<Cursor<Vec<u8>>>> {
    let hash = digest(&SHA256, &bytes)
        .as_ref()
        .iter()
        .map(|b| format!("{b:02x}"))
        .collect::<String>();
    ensure!(hash == asset.hash, "NeuTTS runtime checksum mismatch");
    Ok(zip::ZipArchive::new(Cursor::new(bytes))?)
}
const MAX_ARCHIVE: u64 = 12 * 1024 * 1024;
fn bundled() -> Option<PathBuf> {
    std::env::var_os("LAMPBEAN_NEUTTS_RUNTIME").map(PathBuf::from)
}
fn install(path: &Path) -> Result<()> {
    let asset = asset().ok_or_else(|| anyhow::anyhow!("unsupported CPU or OS"))?;
    let parent = path.parent().unwrap();
    fs::create_dir_all(parent)?;
    let stage = tempfile::tempdir_in(parent)?;
    let client = reqwest::blocking::Client::builder()
        .user_agent(concat!("Lampbean/", env!("CARGO_PKG_VERSION")))
        .http1_only()
        .https_only(true)
        .connect_timeout(Duration::from_secs(15))
        .timeout(Duration::from_secs(300))
        .build()?;
    let fetch = |url: &str| {
        client
            .get(url)
            .send()
            .and_then(|r| r.error_for_status())
            .map_err(std::io::Error::other)
    };
    if bundled().is_none() {
        let download = |url: &str| -> Result<Vec<u8>> {
            let mut bytes = Vec::new();
            fetch(url)?.take(MAX_ARCHIVE).read_to_end(&mut bytes)?;
            checked_archive(bytes.clone(), &asset)?;
            Ok(bytes)
        };
        // The same pinned wheel is available via a mainland PyPI mirror.
        let mirror = asset
            .url
            .replace("files.pythonhosted.org", "mirrors.aliyun.com/pypi");
        let bytes = download(&mirror).or_else(|_| download(asset.url))?;
        fs::write(stage.path().join("runtime.whl"), bytes)?;
    }
    let download = || {
        Downloader::new(Source::ModelScope)
            .with_voice_encoder()
            .download_with_transport(stage.path(), fetch, |_| {})
    };
    // A second attempt reuses fully verified models in the staging directory.
    download().or_else(|_| download())?;
    // Check ABI and model compatibility before publishing the installation.
    let (dir, model) = load(stage.path())?;
    drop(model);
    drop(dir);
    fs::rename(stage.path(), path)?;
    Ok(())
}

fn load(path: &Path) -> Result<(Option<tempfile::TempDir>, neutts_mini_1::Model)> {
    let asset = asset().ok_or_else(|| anyhow::anyhow!("unsupported CPU or OS"))?;
    let (dir, runtime_dir) = if let Some(path) = bundled() {
        ensure!(path.is_absolute(), "expected absolute NeuTTS runtime path");
        (None, path)
    } else {
        let mut bytes = Vec::new();
        fs::File::open(path.join("runtime.whl"))?
            .take(MAX_ARCHIVE)
            .read_to_end(&mut bytes)?;
        let dir = tempfile::tempdir_in(path.parent().unwrap())?;
        checked_archive(bytes, &asset)?.extract(dir.path())?;
        let root = dir.path().join("neutts");
        (Some(dir), root)
    };
    let reports = Downloader::new(Source::ModelScope)
        .with_voice_encoder()
        .verify(path)?;
    ensure!(
        reports.iter().all(|r| r.status == FileStatus::Valid),
        "NeuTTS model checksum mismatch"
    );
    // SAFETY: trusted operator-supplied directory or private extraction of the pinned 2.0.1 archive; the SDK
    // verified all GGUFs. The plugin lock excludes removal during use.
    let runtime = unsafe { Runtime::load(runtime_dir)? };
    Ok((dir, runtime.open(path)?))
}

#[derive(serde::Serialize, serde::Deserialize)]
pub(crate) struct Profile {
    pub data: String,
    pub transcript: String,
    pub language: String,
}
pub(crate) enum Operation {
    Speak(String, Option<Profile>, String),
    Encode(Vec<f32>, String, String),
}
impl Operation {
    fn process(self, model: &mut neutts_mini_1::Model) -> Result<Vec<u8>> {
        use base64::{Engine, engine::general_purpose::STANDARD};
        let temporary = || {
            tempfile::Builder::new()
                .suffix(".mtv")
                .tempfile()
                .map(|f| f.into_temp_path())
        };
        match self {
            Self::Encode(samples, transcript, language) => {
                let path = temporary()?;
                model.create_voice(&samples, 24000, &transcript, language.parse()?, &path)?;
                Ok(fs::read(path)?)
            }
            Self::Speak(id, profile, text) => {
                let audio = if let Some(profile) = profile {
                    let path = temporary()?;
                    fs::write(&path, STANDARD.decode(profile.data)?)?;
                    model
                        .open_voice(&path, &profile.transcript, profile.language.parse()?)?
                        .synthesize_long(&text)?
                } else {
                    model.stock_voice(&id)?.synthesize_long(&text)?
                };
                ensure!(
                    !audio.cut_short && !audio.samples.is_empty(),
                    "incomplete NeuTTS audio"
                );
                let mut wav = Vec::new();
                audio.write_wav(&mut wav)?;
                Ok(wav)
            }
        }
    }
}
struct Request {
    operation: Operation,
    reply: tokio::sync::oneshot::Sender<Result<Vec<u8>>>,
}
struct Worker {
    sender: std::sync::mpsc::Sender<Request>,
    thread: std::thread::JoinHandle<()>,
}

fn run(path: &Path, first: Request, receiver: std::sync::mpsc::Receiver<Request>) {
    let (_runtime, mut model) = match load(path) {
        Ok(v) => v,
        Err(err) => {
            let _ = first.reply.send(Err(err));
            return;
        }
    };
    let mut request = first;
    loop {
        if !request.reply.is_closed() {
            let result = request.operation.process(&mut model);
            let _ = request.reply.send(result);
        }
        let Ok(next) = receiver.recv_timeout(Duration::from_secs(300)) else {
            break;
        };
        request = next;
    }
}

#[derive(Clone)]
pub(crate) struct Plugin {
    path: PathBuf,
    worker: Arc<Mutex<Option<Worker>>>,
}
impl Plugin {
    pub(crate) fn new(root: &Path) -> Self {
        Self {
            path: root.join("plugins/neutts-mini-1-2.0.1"),
            worker: Arc::default(),
        }
    }
    pub(crate) fn status(&self, manage: bool) -> serde_json::Value {
        serde_json::json!({"supported":asset().is_some(),"installed":self.path.is_dir(),"manage":manage})
    }
    pub(crate) async fn change(&self, enabled: bool) -> Result<(), ApiError> {
        let mut guard = self
            .worker
            .clone()
            .try_lock_owned()
            .map_err(|_| ApiError::conflict("NeuTTS is busy"))?;
        let path = self.path.clone();
        tokio::task::spawn_blocking(move || -> Result<()> {
            if enabled == path.is_dir() {
                return Ok(());
            }
            if enabled {
                install(&path)?;
            } else {
                if let Some(worker) = guard.take() {
                    drop(worker.sender);
                    let _ = worker.thread.join();
                }
                fs::remove_dir_all(path)?;
            }
            Ok(())
        })
        .await
        .map_err(ApiError::internal)?
        .map_err(ApiError::internal)
    }
    pub(crate) async fn execute(&self, operation: Operation) -> Result<Vec<u8>, ApiError> {
        let mut guard = self.worker.lock().await;
        if !self.path.is_dir() {
            return Err(ApiError::bad("install NeuTTS first"));
        }
        let (reply, response) = tokio::sync::oneshot::channel();
        let request = Request { operation, reply };
        let first = match guard.as_ref() {
            None => Some(request),
            Some(worker) => worker.sender.send(request).err().map(|error| error.0),
        };
        if let Some(first) = first {
            let path = self.path.clone();
            let (sender, receiver) = std::sync::mpsc::channel();
            let thread = std::thread::Builder::new()
                .name("lampbean-neutts".into())
                .spawn(move || run(&path, first, receiver))
                .map_err(ApiError::internal)?;
            *guard = Some(Worker { sender, thread });
        }
        response
            .await
            .map_err(ApiError::internal)?
            .map_err(ApiError::internal)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[tokio::test]
    async fn no_implicit_download() {
        let dir = tempfile::tempdir().unwrap();
        let plugin = Plugin::new(dir.path());
        assert!(
            plugin
                .execute(Operation::Speak("wei".into(), None, "你好".into()))
                .await
                .is_err()
        );
        assert!(!plugin.path.exists());
    }
    #[tokio::test]
    #[ignore = "requires licensed fixtures or downloads NeuTTS assets"]
    async fn installed_voice_works_offline() {
        use base64::{Engine, engine::general_purpose::STANDARD};
        let dir = tempfile::tempdir().unwrap();
        let plugin = Plugin::new(dir.path());
        if let Some(root) = std::env::var_os("NEUTTS_TEST_MODELS") {
            fs::create_dir_all(&plugin.path).unwrap();
            for entry in fs::read_dir(root).unwrap().flatten() {
                if entry.file_name().to_string_lossy().ends_with(".gguf") {
                    fs::copy(entry.path(), plugin.path.join(entry.file_name())).unwrap();
                }
            }
            if bundled().is_none() {
                fs::copy(
                    std::env::var_os("NEUTTS_TEST_WHEEL").unwrap(),
                    plugin.path.join("runtime.whl"),
                )
                .unwrap();
            }
        } else if std::env::var("NEUTTS_TEST_DOWNLOAD").as_deref() == Ok("1") {
            plugin.change(true).await.unwrap();
        } else {
            return;
        }
        let text = "你好，这里是灯豆阅读。欢迎你来听书，一起享受美好的阅读时光。".to_owned();
        let source = plugin
            .execute(Operation::Speak("mei".into(), None, text.clone()))
            .await
            .unwrap();
        let samples = source[44..]
            .as_chunks::<2>()
            .0
            .iter()
            .map(|v| i16::from_le_bytes(*v) as f32 / 32768.)
            .collect();
        let data = plugin
            .execute(Operation::Encode(samples, text.clone(), "zh".into()))
            .await
            .unwrap();
        let profile = Profile {
            data: STANDARD.encode(data),
            transcript: text,
            language: "zh".into(),
        };
        let audio = plugin
            .execute(Operation::Speak(
                "custom".into(),
                Some(profile),
                "欢迎回来。".into(),
            ))
            .await
            .unwrap();
        assert!(audio.starts_with(b"RIFF") && audio.len() > 1000);
        plugin.change(false).await.unwrap();
        assert!(!plugin.path.exists());
    }
}
