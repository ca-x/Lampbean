#[tokio::main]
async fn main() -> anyhow::Result<()> {
    rd_api::cli::run(rd_store::Mode::Server).await
}
