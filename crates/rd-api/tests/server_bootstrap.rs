use axum::{
    body::{Body, to_bytes},
    http::{Request, StatusCode},
};
use hyper::client::conn::http1;
use hyper_util::rt::TokioIo;
use serde_json::{Value, json};
use std::{path::Path, process::Stdio, time::Duration};
use tokio::{
    io::{AsyncBufReadExt, BufReader},
    net::TcpStream,
    process::{Child, Command},
    time::timeout,
};

const NAME: &str = "LAMPBEAN_ADMIN_USERNAME";
const PASS: &str = "LAMPBEAN_ADMIN_PASSWORD";
const FILE: &str = "LAMPBEAN_ADMIN_PASSWORD_FILE";
const SERVER: &str = env!("CARGO_BIN_EXE_rd-server");
const LOCAL: &str = env!("CARGO_BIN_EXE_rd-local");

fn host(bin: &str, root: &Path, settings: &[(&str, &str)]) -> Command {
    let mut command = Command::new(bin);
    command
        .arg("--data-dir")
        .arg(root)
        .args(["--listen", "127.0.0.1:0"])
        .env_remove(NAME)
        .env_remove(PASS)
        .env_remove(FILE)
        .envs(settings.iter().copied())
        .stdout(Stdio::piped())
        .kill_on_drop(true);
    command
}

async fn start(mut command: Command) -> (Child, String) {
    let mut child = command.spawn().unwrap();
    let mut lines = BufReader::new(child.stdout.take().unwrap()).lines();
    let line = timeout(Duration::from_secs(30), lines.next_line())
        .await
        .unwrap()
        .unwrap()
        .expect("host exited before reporting its address");
    let (_, url) = line.split_once("http://").unwrap();
    (child, url.split('/').next().unwrap().to_owned())
}

async fn request(address: &str, path: &str, body: Option<Value>) -> (StatusCode, Value) {
    let io = TokioIo::new(TcpStream::connect(address).await.unwrap());
    let (mut sender, connection) = http1::handshake(io).await.unwrap();
    tokio::spawn(connection);
    let req = match body {
        Some(json) => Request::post(path)
            .header("Content-Type", "application/json")
            .header("Host", address)
            .body(Body::from(json.to_string())),
        None => Request::get(path)
            .header("Host", address)
            .body(Body::empty()),
    }
    .unwrap();
    let res = sender.send_request(req).await.unwrap();
    let status = res.status();
    let data = to_bytes(Body::new(res.into_body()), 16384).await.unwrap();
    (status, serde_json::from_slice(&data).unwrap())
}

async fn login(address: &str, name: &str, password: &str) -> (StatusCode, Value) {
    request(
        address,
        "/api/v1/auth/login",
        Some(json!({"name": name, "password": password})),
    )
    .await
}

#[tokio::test]
async fn server_setup_file_secret_and_existing_account_restart() {
    let dir = tempfile::tempdir().unwrap();
    let root = dir.path();
    let (mut server, addr) = start(host(SERVER, root, &[])).await;
    assert_eq!(
        request(&addr, "/api/v1/status", None).await,
        (StatusCode::OK, json!({"mode":"server","registered":false}))
    );
    server.kill().await.unwrap();

    let password = "  preserved spaces  ";
    let file = root.join("initial-secret");
    std::fs::write(&file, format!("{password}\r\n")).unwrap();
    let (mut server, addr) = start(host(
        SERVER,
        root,
        &[(NAME, " Owner "), (FILE, file.to_str().unwrap())],
    ))
    .await;
    assert_eq!(
        request(&addr, "/api/v1/status", None).await,
        (StatusCode::OK, json!({"mode":"server","registered":true}))
    );
    assert_eq!(
        request(&addr, "/api/v1/me", None).await.0,
        StatusCode::UNAUTHORIZED
    );
    assert_eq!(
        login(&addr, "Owner", password.trim()).await.0,
        StatusCode::UNAUTHORIZED
    );
    let (code, session) = login(&addr, "Owner", password).await;
    assert_eq!(code, StatusCode::OK);
    assert_eq!(session["user"]["role"], "admin");
    assert_eq!(session["user"]["name"], "Owner");
    let owner = &session["user"]["id"];
    server.kill().await.unwrap();
    std::fs::remove_file(&file).unwrap();

    let (mut server, addr) = start(host(
        SERVER,
        root,
        &[(NAME, "Other"), (PASS, "replacement credential")],
    ))
    .await;
    assert_eq!(
        login(&addr, "Other", "replacement credential").await.0,
        StatusCode::UNAUTHORIZED
    );
    assert_eq!(
        login(&addr, "Owner", "replacement credential").await.0,
        StatusCode::UNAUTHORIZED
    );
    assert_eq!(
        login(&addr, "Owner", password).await.1["user"]["id"],
        *owner
    );
    server.kill().await.unwrap();
    let (mut server, addr) = start(host(
        SERVER,
        root,
        &[(NAME, "Owner"), (FILE, file.to_str().unwrap())],
    ))
    .await;
    assert_eq!(login(&addr, "Owner", password).await.0, StatusCode::OK);
    server.kill().await.unwrap();
}

#[tokio::test]
async fn incomplete_credentials_fail_privately_and_local_mode_ignores_them() {
    let dir = tempfile::tempdir().unwrap();
    let marker = "not-for-the-startup-log";
    for (settings, expected) in [
        (vec![(NAME, marker)], PASS),
        (vec![(PASS, marker)], NAME),
        (vec![(NAME, "admin"), (PASS, marker), (FILE, marker)], FILE),
        (vec![(NAME, "admin"), (FILE, marker)], FILE),
        (vec![(NAME, marker), (PASS, "short")], "8 to 1024"),
    ] {
        let out = timeout(
            Duration::from_secs(15),
            host(SERVER, dir.path(), &settings).output(),
        )
        .await
        .unwrap()
        .unwrap();
        assert!(!out.status.success());
        let logs = format!(
            "{}{}",
            String::from_utf8_lossy(&out.stdout),
            String::from_utf8_lossy(&out.stderr)
        );
        assert!(logs.contains(expected), "{logs}");
        assert!(!logs.contains(marker));
    }
    let (mut local, addr) = start(host(LOCAL, dir.path(), &[(FILE, marker)])).await;
    assert_eq!(
        request(&addr, "/api/v1/status", None).await,
        (StatusCode::OK, json!({"mode":"local","registered":true}))
    );
    local.kill().await.unwrap();
}

#[tokio::test]
async fn two_server_processes_can_bootstrap_the_same_empty_database() {
    let dir = tempfile::tempdir().unwrap();
    let password = "first process password";
    let (a, b) = tokio::join!(
        start(host(SERVER, dir.path(), &[(NAME, "one"), (PASS, password)])),
        start(host(SERVER, dir.path(), &[(NAME, "two"), (PASS, password)])),
    );
    let ((mut a, addr_a), (mut b, addr_b)) = (a, b);
    for addr in [&addr_a, &addr_b] {
        let mut results = [
            login(addr, "one", password).await.0,
            login(addr, "two", password).await.0,
        ];
        results.sort();
        assert_eq!(results, [StatusCode::OK, StatusCode::UNAUTHORIZED]);
    }
    a.kill().await.unwrap();
    b.kill().await.unwrap();
}
