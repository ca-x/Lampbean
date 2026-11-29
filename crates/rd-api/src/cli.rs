//! Command-line hosts for the embedded reader service.
use anyhow::{Context, Result, bail};
use clap::Parser;
use directories::ProjectDirs;
use rd_store::{Mode, Store};
use std::{net::SocketAddr, path::PathBuf};
use tokio::net::TcpListener;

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
async fn shutdown() {
    #[cfg(unix)]
    if let Ok(mut term) = tokio::signal::unix::signal(tokio::signal::unix::SignalKind::terminate())
    {
        tokio::select! { _=term.recv()=>{}, _=tokio::signal::ctrl_c()=>{} }
        return;
    }
    let _ = tokio::signal::ctrl_c().await;
}
