//! Starts the same local reader service in desktop, Android and iOS hosts.
use std::{path::PathBuf, sync::OnceLock, time::Duration};

use nsh_core::prelude::*;
use serde_json::{Value, json};
use tokio::{runtime::Runtime, sync::OnceCell};

mod qr;
mod upload;

#[native_module("lampbean-native")]
fn native(registry: &mut Registry) {
    registry.module::<LibraryHost>();
}

/// The device's offline library, shared by all of the app's windows.
#[module]
struct LibraryHost;

// NSH can destroy a JS scope when a window closes. SQLite and the HTTP
// listener must stay on their own runtime for the lifetime of the process.
static RUNTIME: OnceLock<Result<Runtime, std::io::Error>> = OnceLock::new();
static SERVER: OnceCell<rd_api::LocalServer> = OnceCell::const_new();
static SESSION: OnceCell<String> = OnceCell::const_new();

#[module]
impl LibraryHost {
    /// Reads a single QR payload from a camera photo or a user-selected image.
    pub async fn read_qr(bytes: Vec<u8>) -> Result<Option<String>, String> {
        let rt = RUNTIME
            .get_or_init(Runtime::new)
            .as_ref()
            .map_err(ToString::to_string)?;
        rt.spawn_blocking(move || qr::read(&bytes))
            .await
            .map_err(|e| e.to_string())
    }
    /// Opens the app-private library and returns its origin and exchanged session as JSON.
    pub async fn open(data_dir: String) -> Result<String, String> {
        let root = PathBuf::from(data_dir);
        if !root.is_absolute() {
            return Err("An absolute app data directory is required".into());
        }
        let rt = RUNTIME
            .get_or_init(Runtime::new)
            .as_ref()
            .map_err(ToString::to_string)?;
        // SQLx migrations borrow a connection across awaits during startup. Drive
        // that future on one blocking worker; the listener it spawns stays on rt.
        rt.spawn_blocking(move || {
            rt.block_on(async move {
                let server = SERVER
                    .get_or_try_init(|| rd_api::start_local(root.join("library")))
                    .await
                    .map_err(|err| format!("Opening the local library failed: {err:#}"))?;
                SESSION.get_or_try_init(|| exchange(server)).await.cloned()
            })
        })
        .await
        .map_err(|err| err.to_string())?
    }
    /// Imports an absolute path handed to Lampbean by the platform file-open event.
    pub async fn import_file(
        path: String,
        origin: String,
        token: String,
        #[args(phase, percent)] progress: Callback<(String, u32)>,
    ) -> Result<String, String> {
        let rt = RUNTIME
            .get_or_init(Runtime::new)
            .as_ref()
            .map_err(ToString::to_string)?;
        let (updates, mut receiver) = tokio::sync::watch::channel(("checking", 0));
        let task = rt.spawn(upload::file(PathBuf::from(path), origin, token, updates));
        while receiver.changed().await.is_ok() {
            let (phase, percent) = *receiver.borrow_and_update();
            progress.post((phase.to_owned(), percent));
        }
        task.await
            .map_err(|e| e.to_string())?
            .map_err(|e| format!("{e:#}"))
    }
}

async fn exchange(server: &rd_api::LocalServer) -> Result<String, String> {
    let origin = format!("http://{}", server.address);
    let client = reqwest::Client::builder()
        .no_proxy()
        .redirect(reqwest::redirect::Policy::none())
        .timeout(Duration::from_secs(15))
        .build()
        .map_err(|err| err.to_string())?;
    let login: Value = client
        .post(format!("{origin}/api/v1/auth/local"))
        .json(&json!({ "token": server.token }))
        .send()
        .await
        .and_then(reqwest::Response::error_for_status)
        .map_err(|err| format!("Local sign-in failed: {err}"))?
        .json()
        .await
        .map_err(|err| err.to_string())?;
    Ok(json!({ "origin": origin, "token": login["token"], "user": login["user"] }).to_string())
}
