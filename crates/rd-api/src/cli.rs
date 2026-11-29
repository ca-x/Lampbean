//! Command-line hosts for the embedded reader service.
use anyhow::{Context, Result, bail};
use clap::Parser;
use directories::ProjectDirs;
use rd_store::{Mode, Store};
use std::{env, net::SocketAddr, path::PathBuf};
use tokio::{io::AsyncReadExt, net::TcpListener};

#[derive(Parser)]
#[command(version, about = "Lampbean personal document reader")]
struct Options {
    /// Directory containing the SQLite database and original documents.
    #[arg(long, env = "LAMPBEAN_DATA_DIR")]
    data_dir: Option<PathBuf>,
    /// Bind address (local defaults to 127.0.0.1:0, server to 0.0.0.0:8080).
    #[arg(long, env = "LAMPBEAN_LISTEN")]
    listen: Option<SocketAddr>,
    /// Maximum on-disk rendered page cache in MiB.
    #[arg(long, env = "LAMPBEAN_CACHE_MIB", default_value_t = 256)]
    cache_mib: u32,
}

/// Runs the command-line entry point until interrupted.
///
/// # Errors
/// Returns the startup or serving error to the host process.
pub async fn run(mode: Mode) -> Result<()> {
    let opts = Options::parse();
    tracing_subscriber::fmt()
        .with_env_filter(tracing_subscriber::EnvFilter::from_default_env())
        .with_writer(std::io::stderr)
        .init();
    let local = matches!(mode, Mode::Local);
    let root = opts
        .data_dir
        .or_else(|| {
            ProjectDirs::from("org", "Lampbean", "Lampbean")
                .map(|p| p.data_dir().join(if local { "local" } else { "server" }))
        })
        .context("set --data-dir for this host")?;
    let address = opts.listen.unwrap_or_else(|| {
        if local {
            ([127, 0, 0, 1], 0).into()
        } else {
            ([0, 0, 0, 0], 8080).into()
        }
    });
    if local && !address.ip().is_loopback() {
        bail!("local mode requires a loopback listen address")
    }
    let listener = TcpListener::bind(address)
        .await
        .context("binding reader listener")?;
    let store = Store::open(&root, mode).await?;
    if !local {
        provision_first_admin(&store).await?;
    }
    let bootstrap = store.local_token().map(str::to_owned);
    let app = crate::application(store, u64::from(opts.cache_mib) * 1024 * 1024).await?;
    let host = listener.local_addr()?;
    if let Some(token) = bootstrap {
        println!("http://{host}/?token={token}");
    } else {
        println!("Lampbean listening on http://{host}");
    }
    axum::serve(
        listener,
        app.into_make_service_with_connect_info::<SocketAddr>(),
    )
    .with_graceful_shutdown(shutdown())
    .await?;
    Ok(())
}

async fn provision_first_admin(store: &Store) -> Result<()> {
    const USERNAME: &str = "LAMPBEAN_ADMIN_USERNAME";
    const PASSWORD: &str = "LAMPBEAN_ADMIN_PASSWORD";
    const PASSWORD_FILE: &str = "LAMPBEAN_ADMIN_PASSWORD_FILE";

    if store.status().await?.registered {
        return Ok(());
    }
    let setting = |key| env::var_os(key).filter(|value| !value.is_empty());
    let username = setting(USERNAME);
    let password = setting(PASSWORD);
    let file = setting(PASSWORD_FILE);
    if username.is_none() && password.is_none() && file.is_none() {
        return Ok(());
    }
    let username = username
        .with_context(|| format!("set {USERNAME} to provision the first administrator"))?
        .into_string()
        .map_err(|_| anyhow::anyhow!("{USERNAME} must be UTF-8"))?;
    let password = match (password, file) {
        (Some(value), None) => value
            .into_string()
            .map_err(|_| anyhow::anyhow!("{PASSWORD} must be UTF-8"))?,
        (None, Some(path)) => {
            let file = tokio::fs::File::open(path)
                .await
                .with_context(|| format!("could not open {PASSWORD_FILE}"))?;
            let mut value = String::new();
            // The credential permits 1024 bytes, plus one optional LF or CRLF.
            // Read one extra byte so an oversized file always fails validation.
            file.take(1027)
                .read_to_string(&mut value)
                .await
                .with_context(|| format!("could not read a UTF-8 secret from {PASSWORD_FILE}"))?;
            if value.ends_with('\n') {
                value.pop();
                if value.ends_with('\r') {
                    value.pop();
                }
            }
            value
        }
        _ => bail!("set exactly one of {PASSWORD} and {PASSWORD_FILE} with {USERNAME}"),
    };
    store
        .bootstrap_admin(&username, password)
        .await
        .context("could not provision the first administrator from LAMPBEAN_ADMIN_USERNAME and the configured password")?;
    Ok(())
}

async fn shutdown() {
    #[cfg(unix)]
    if let Ok(mut term) = tokio::signal::unix::signal(tokio::signal::unix::SignalKind::terminate())
    {
        tokio::select! { _=term.recv()=>{}, _=tokio::signal::ctrl_c()=>{} }
        return;
    }
    let _ = tokio::signal::ctrl_c().await;
}
