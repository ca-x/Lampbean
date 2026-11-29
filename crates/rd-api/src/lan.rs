//! A private-IP, upload-only TLS listener and its paired sender for standalone libraries.

use std::{
    collections::{HashSet, VecDeque},
    io,
    net::{IpAddr, SocketAddr},
    sync::{
        Arc,
        atomic::{AtomicU32, Ordering},
    },
    time::Duration,
};

use axum::{
    Extension, Json, Router,
    body::{Body, to_bytes},
    extract::{DefaultBodyLimit, Path, Query, Request, State},
    http::{HeaderValue, StatusCode, header},
    routing::{delete, get, post},
    serve::Listener,
};
use base64::{Engine, engine::general_purpose::URL_SAFE_NO_PAD};
use hyper_util::rt::TokioIo;
use rcgen::{
    CertificateParams, DistinguishedName, DnType, ExtendedKeyUsagePurpose, KeyPair, KeyUsagePurpose,
};
use rd_store::{ApiError, Mode, Store, User};
use ring::{
    digest,
    rand::{SecureRandom, SystemRandom},
};
use serde::Deserialize;
use serde_json::{Value, json};
use tokio::{
    net::{TcpListener, TcpStream},
    sync::{Mutex, Semaphore, watch},
    task::JoinSet,
    time::{Instant, sleep, sleep_until, timeout},
};
use tokio_rustls::{
    TlsAcceptor, TlsConnector,
    rustls::{
        self, ClientConfig, RootCertStore, ServerConfig,
        pki_types::{CertificateDer, PrivatePkcs8KeyDer, ServerName},
    },
    server::TlsStream,
};
use tower_http::{limit::RequestBodyLimitLayer, set_header::SetResponseHeaderLayer};
use url::{Host, Url};
use uuid::Uuid;

use crate::{MAX_BOOK_BYTES, Services, documents, files::Upload};

const LIFE: Duration = Duration::from_secs(600);
const HANDSHAKE: Duration = Duration::from_secs(5);
const MAX_FILES: usize = 16;
type Result<T> = std::result::Result<T, ApiError>;
type Registry = Arc<Mutex<Option<Arc<Session>>>>;

pub(super) fn router() -> Router<Store> {
    let registry: Registry = Arc::new(Mutex::new(None));
    Router::new()
        .route("/transfer/lan", get(status).post(start))
        .route("/transfer/lan/{id}", delete(close))
        .route("/transfer/lan/send", post(send))
        .layer(Extension(registry))
        .layer(SetResponseHeaderLayer::overriding(
            header::CACHE_CONTROL,
            HeaderValue::from_static("no-store"),
        ))
}

struct Session {
    owner: String,
    id: String,
    url: String,
    fingerprint: String,
    token_hash: blake3::Hash,
    deadline: Instant,
    expires: i64,
    stop: watch::Sender<bool>,
    closed: watch::Receiver<bool>,
    files: AtomicU32,
    completed: Mutex<HashSet<String>>,
    attempts: Mutex<VecDeque<Instant>>,
    slots: Semaphore,
    remaining: Semaphore,
}

impl Session {
    fn active(&self) -> bool {
        Instant::now() < self.deadline && !*self.stop.borrow() && !*self.closed.borrow()
    }
    fn info(&self) -> Value {
        json!({"id":self.id,"url":self.url,"fingerprint":self.fingerprint,"expires":self.expires,"files":self.files.load(Ordering::Relaxed)})
    }
    async fn stopping(&self) {
        let mut stop = self.stop.subscribe();
        tokio::select! {_ = sleep_until(self.deadline)=>{}, _=stop.wait_for(|v|*v)=>{}}
    }
}

fn local(store: &Store) -> Result<()> {
    if store.mode() != Mode::Local {
        return Err(ApiError::forbidden());
    }
    Ok(())
}

fn private(ip: IpAddr) -> bool {
    match ip {
        IpAddr::V4(v) => v.is_private() || v.is_link_local(),
        IpAddr::V6(v) => v.is_unique_local(),
    }
}

fn addresses() -> Result<Vec<IpAddr>> {
    let mut ips: Vec<_> = if_addrs::get_if_addrs()
        .map_err(ApiError::internal)?
        .into_iter()
        .filter(|i| private(i.ip()))
        .map(|i| {
            let device = i.name.as_str();
            let virtual_net = ["br-", "docker", "veth", "tun", "wg", "utun"]
                .iter()
                .any(|p| device.starts_with(p));
            ((virtual_net, i.ip().is_ipv6()), i.ip())
        })
        .collect();
    ips.sort_unstable();
    let mut seen = HashSet::new();
    Ok(ips
        .into_iter()
        .map(|(_, ip)| ip)
        .filter(|ip| seen.insert(*ip))
        .collect())
}

async fn status(
    user: User,
    State(store): State<Store>,
    Extension(registry): Extension<Registry>,
) -> Result<Json<Value>> {
    local(&store)?;
    let lock = registry.lock().await;
    let owned = lock.as_ref().filter(|s| s.owner == user.id);
    let current = owned.filter(|s| s.active()).map(|s| s.info());
    let last = owned
        .filter(|s| !s.active())
        .map(|s| json!({"id":s.id,"files":s.files.load(Ordering::Relaxed)}));
    Ok(Json(
        json!({"addresses":addresses()?,"session":current,"last":last}),
    ))
}

#[derive(Deserialize)]
struct Start {
    address: Option<IpAddr>,
}

async fn start(
    user: User,
    State(store): State<Store>,
    Extension(svc): Extension<Services>,
    Extension(registry): Extension<Registry>,
    Json(q): Json<Start>,
) -> Result<Json<Value>> {
    local(&store)?;
    let mut registry = registry.lock().await;
    if let Some(s) = registry.as_ref().filter(|s| s.active()) {
        if s.owner != user.id {
            return Err(ApiError::forbidden());
        }
        return Ok(Json(s.info()));
    }
    let ips = addresses()?;
    let ip = q
        .address
        .or_else(|| ips.first().copied())
        .filter(|ip| ips.contains(ip))
        .ok_or_else(|| ApiError::bad("choose an available local network address"))?;
    let session = listen(store, svc, user.id, ip, LIFE).await?;
    let result = session.info();
    *registry = Some(session);
    Ok(Json(result))
}

async fn close(
    user: User,
    State(store): State<Store>,
    Extension(registry): Extension<Registry>,
    Path(id): Path<String>,
) -> Result<StatusCode> {
    local(&store)?;
    let mut lock = registry.lock().await;
    let Some(session) = lock.as_ref() else {
        return Ok(StatusCode::NO_CONTENT);
    };
    if session.owner != user.id || session.id != id {
        return Err(ApiError::missing());
    }
    session.stop.send_replace(true);
    let mut closed = session.closed.clone();
    let _ = closed.wait_for(|v| *v).await;
    *lock = None;
    Ok(StatusCode::NO_CONTENT)
}

fn fingerprint(der: &[u8]) -> String {
    digest::digest(&digest::SHA256, der)
        .as_ref()
        .iter()
        .map(|b| format!("{b:02x}"))
        .collect()
}

async fn listen(
    store: Store,
    svc: Services,
    owner: String,
    ip: IpAddr,
    life: Duration,
) -> Result<Arc<Session>> {
    let tcp = TcpListener::bind((ip, 0))
        .await
        .map_err(ApiError::internal)?;
    let addr = tcp.local_addr().map_err(ApiError::internal)?;
    let now = time::OffsetDateTime::now_utc();
    let mut params = CertificateParams::new(vec![ip.to_string()]).map_err(ApiError::internal)?;
    params.distinguished_name = DistinguishedName::new();
    params
        .distinguished_name
        .push(DnType::CommonName, "Lampbean");
    params.not_before = now - time::Duration::seconds(30);
    params.not_after = now + life;
    params.key_usages = vec![KeyUsagePurpose::DigitalSignature];
    params.extended_key_usages = vec![ExtendedKeyUsagePurpose::ServerAuth];
    let key = KeyPair::generate().map_err(ApiError::internal)?;
    let cert = params.self_signed(&key).map_err(ApiError::internal)?;
    let der = cert.der().clone();
    let fp = fingerprint(&der);
    let provider = Arc::new(rustls::crypto::ring::default_provider());
    let mut config = ServerConfig::builder_with_provider(provider)
        .with_protocol_versions(&[&rustls::version::TLS13])
        .map_err(ApiError::internal)?
        .with_no_client_auth()
        .with_single_cert(
            vec![der.clone()],
            PrivatePkcs8KeyDer::from(key.serialize_der()).into(),
        )
        .map_err(ApiError::internal)?;
    config.alpn_protocols = vec![b"http/1.1".to_vec()];
    let mut random = [0; 32];
    SystemRandom::new()
        .fill(&mut random)
        .map_err(|_| ApiError::internal("could not generate transfer key"))?;
    let token = URL_SAFE_NO_PAD.encode(random);
    let url = format!(
        "https://{addr}/#token={token}&fp={fp}&cert={}",
        URL_SAFE_NO_PAD.encode(&der)
    );
    let (stop, _) = watch::channel(false);
    let (done, closed) = watch::channel(false);
    let session = Arc::new(Session {
        owner,
        id: Uuid::new_v4().to_string(),
        url,
        fingerprint: fp,
        token_hash: blake3::hash(token.as_bytes()),
        deadline: Instant::now() + life,
        expires: params.not_after.unix_timestamp(),
        stop,
        closed,
        files: AtomicU32::new(0),
        completed: Mutex::new(HashSet::new()),
        attempts: Mutex::new(VecDeque::new()),
        remaining: Semaphore::new(MAX_FILES),
        slots: Semaphore::new(2),
    });
    let app = Router::new()
        .route("/upload", post(upload))
        .layer(DefaultBodyLimit::max(MAX_BOOK_BYTES))
        .layer(RequestBodyLimitLayer::new(MAX_BOOK_BYTES))
        .layer(SetResponseHeaderLayer::overriding(
            header::CACHE_CONTROL,
            HeaderValue::from_static("no-store"),
        ))
        .layer(SetResponseHeaderLayer::overriding(
            header::X_CONTENT_TYPE_OPTIONS,
            HeaderValue::from_static("nosniff"),
        ))
        .with_state(Receiver {
            store,
            svc,
            session: session.clone(),
        });
    let listener = SecureListener {
        tcp,
        tls: TlsAcceptor::from(Arc::new(config)),
        handshakes: JoinSet::new(),
        _closed: Closed(done),
    };
    let shutdown = session.clone();
    tokio::spawn(async move {
        if let Err(e) = axum::serve(listener, app)
            .with_graceful_shutdown(async move { shutdown.stopping().await })
            .await
        {
            tracing::warn!(%e,"LAN receiver stopped");
        }
    });
    Ok(session)
}

// Notify close callers only after dropping the TCP listener and any unfinished handshakes.
struct Closed(watch::Sender<bool>);
impl Drop for Closed {
    fn drop(&mut self) {
        self.0.send_replace(true);
    }
}

struct SecureListener {
    tcp: TcpListener,
    tls: TlsAcceptor,
    handshakes: JoinSet<Option<(TlsStream<TcpStream>, SocketAddr)>>,
    _closed: Closed,
}

impl Listener for SecureListener {
    type Io = TlsStream<TcpStream>;
    type Addr = SocketAddr;
    fn local_addr(&self) -> io::Result<SocketAddr> {
        self.tcp.local_addr()
    }
    async fn accept(&mut self) -> (Self::Io, Self::Addr) {
        loop {
            tokio::select! {
                ready=self.handshakes.join_next(),if !self.handshakes.is_empty()=>{
                    if let Some(Ok(Some(conn)))=ready{return conn;}
                }
                accepted=self.tcp.accept(),if self.handshakes.len()<32=>{
                    match accepted {
                        Ok((stream,peer))=>{
                            let tls=self.tls.clone();
                            self.handshakes.spawn(async move{Some((timeout(HANDSHAKE,tls.accept(stream)).await.ok()?.ok()?,peer))});
                        }
                        Err(_)=>sleep(Duration::from_millis(100)).await,
                    }
                }
            }
        }
    }
}

#[derive(Clone)]
struct Receiver {
    store: Store,
    svc: Services,
    session: Arc<Session>,
}
#[derive(Deserialize)]
struct Filename {
    name: String,
    #[serde(default)]
    finish: bool,
}

fn filename(s: &str) -> Result<()> {
    if s.trim().is_empty()
        || s.len() > 512
        || s.contains(['/', '\\'])
        || s.chars().any(char::is_control)
        || matches!(s, "." | "..")
    {
        return Err(ApiError::bad("invalid file name"));
    }
    Ok(())
}

async fn upload(
    State(r): State<Receiver>,
    Query(q): Query<Filename>,
    req: Request,
) -> Result<(StatusCode, Json<Value>)> {
    let s = &r.session;
    if !s.active() {
        return Err(ApiError::missing());
    }
    let token = req
        .headers()
        .get(header::AUTHORIZATION)
        .and_then(|h| h.to_str().ok())
        .and_then(|v| v.strip_prefix("Bearer "))
        .ok_or_else(ApiError::unauthorized)?;
    if token.len() != 43 || blake3::hash(token.as_bytes()) != s.token_hash {
        return Err(ApiError::forbidden());
    }
    {
        let mut attempts = s.attempts.lock().await;
        let now = Instant::now();
        while attempts
            .front()
            .is_some_and(|t| now.duration_since(*t) >= Duration::from_secs(60))
        {
            attempts.pop_front();
        }
        if attempts.len() >= 4 * MAX_FILES {
            return Ok((
                StatusCode::TOO_MANY_REQUESTS,
                Json(json!({
                    "code":"rate_limit", "message":"upload limit reached; retry in a minute"
                })),
            ));
        }
        attempts.push_back(now);
    }
    filename(&q.name)?;
    if req
        .headers()
        .get(header::CONTENT_TYPE)
        .and_then(|h| h.to_str().ok())
        != Some("application/octet-stream")
    {
        return Err(ApiError::bad("expected raw book data"));
    }
    let _slot = s
        .slots
        .try_acquire()
        .map_err(|_| ApiError::bad("receiver is busy; retry this file"))?;
    let dir = r.store.root().join("staging");
    let input = tokio::select! {
        result=Upload::receive(&dir,Some(q.name),req,MAX_BOOK_BYTES)=>result?,
        _=s.stopping()=>return Err(ApiError::missing()),
    };
    if !s.active() {
        return Err(ApiError::missing());
    }
    let hash = input.hash.clone();
    let receipt = || {
        if q.finish || s.files.load(Ordering::Relaxed) as usize >= MAX_FILES {
            // Graceful shutdown flushes this request's receipt before closing its connection.
            s.stop.send_replace(true);
        }
        (StatusCode::CREATED, Json(json!({"received":true})))
    };
    if s.completed.lock().await.contains(&hash) {
        return Ok(receipt());
    }
    let file = s
        .remaining
        .try_acquire()
        .map_err(|_| ApiError::bad("transfer file limit reached"))?;
    documents::import(&r.store, &r.svc, &s.owner, input)
        .await
        .map_err(|e| {
            if e.status.is_server_error() {
                tracing::warn!(error=%e,"LAN import failed");
                ApiError::internal("book import failed")
            } else {
                ApiError::bad("book rejected by the library")
            }
        })?;
    if s.completed.lock().await.insert(hash) {
        file.forget();
        s.files.fetch_add(1, Ordering::Relaxed);
    }
    Ok(receipt())
}

struct Pair {
    addr: SocketAddr,
    token: String,
    cert: CertificateDer<'static>,
}

fn invalid_pair() -> ApiError {
    ApiError::bad("invalid LAN pairing link")
}

impl Pair {
    fn parse(raw: &str) -> Result<Self> {
        if raw.len() > 2600 {
            return Err(invalid_pair());
        }
        let url = Url::parse(raw).map_err(|_| invalid_pair())?;
        if url.scheme() != "https"
            || !url.username().is_empty()
            || url.password().is_some()
            || url.path() != "/"
            || url.query().is_some()
        {
            return Err(invalid_pair());
        }
        let ip = match url.host() {
            Some(Host::Ipv4(ip)) => IpAddr::V4(ip),
            Some(Host::Ipv6(ip)) => IpAddr::V6(ip),
            _ => return Err(invalid_pair()),
        };
        if !private(ip) {
            return Err(invalid_pair());
        }
        let port = url.port().filter(|v| *v > 0).ok_or_else(invalid_pair)?;
        let mut token = None;
        let mut fp = None;
        let mut cert = None;
        for (k, v) in
            url::form_urlencoded::parse(url.fragment().ok_or_else(invalid_pair)?.as_bytes())
        {
            let slot = match k.as_ref() {
                "token" => &mut token,
                "fp" => &mut fp,
                "cert" => &mut cert,
                _ => return Err(invalid_pair()),
            };
            if slot.replace(v.into_owned()).is_some() {
                return Err(invalid_pair());
            }
        }
        let token = token.ok_or_else(invalid_pair)?;
        if URL_SAFE_NO_PAD
            .decode(&token)
            .map_err(|_| invalid_pair())?
            .len()
            != 32
        {
            return Err(invalid_pair());
        }
        let cert = URL_SAFE_NO_PAD
            .decode(cert.ok_or_else(invalid_pair)?)
            .map_err(|_| invalid_pair())?;
        if cert.len() > 1500 || fp.as_deref() != Some(fingerprint(&cert).as_str()) {
            return Err(invalid_pair());
        }
        Ok(Self {
            addr: SocketAddr::new(ip, port),
            token,
            cert: CertificateDer::from(cert),
        })
    }
}

async fn send(
    _user: User,
    State(store): State<Store>,
    Query(q): Query<Filename>,
    req: Request,
) -> Result<Json<Value>> {
    local(&store)?;
    filename(&q.name)?;
    let pair = Pair::parse(
        req.headers()
            .get("x-lampbean-pair")
            .and_then(|v| v.to_str().ok())
            .ok_or_else(invalid_pair)?,
    )?;
    timeout(LIFE, send_pinned(pair, q, req))
        .await
        .map_err(|_| ApiError::bad("LAN upload timed out"))?
}

async fn send_pinned(pair: Pair, file: Filename, req: Request) -> Result<Json<Value>> {
    // This trust store belongs to a single connection. WebPKI still checks the IP SAN,
    // expiry and TLS handshake signature. Require the scanned leaf before releasing the body.
    let mut roots = RootCertStore::empty();
    roots.add(pair.cert.clone()).map_err(|_| invalid_pair())?;
    let provider = Arc::new(rustls::crypto::ring::default_provider());
    let mut config = ClientConfig::builder_with_provider(provider)
        .with_protocol_versions(&[&rustls::version::TLS13])
        .map_err(ApiError::internal)?
        .with_root_certificates(roots)
        .with_no_client_auth();
    config.alpn_protocols = vec![b"http/1.1".to_vec()];
    let connect = async {
        let tcp = TcpStream::connect(pair.addr)
            .await
            .map_err(|_| ApiError::bad("receiver is unreachable"))?;
        TlsConnector::from(Arc::new(config))
            .connect(ServerName::IpAddress(pair.addr.ip().into()), tcp)
            .await
            .map_err(|_| ApiError::bad("receiver certificate verification failed"))
    };
    let tls = timeout(HANDSHAKE, connect)
        .await
        .map_err(|_| ApiError::bad("receiver connection timed out"))??;
    if tls
        .get_ref()
        .1
        .peer_certificates()
        .and_then(|chain| chain.first())
        != Some(&pair.cert)
    {
        return Err(ApiError::bad("receiver fingerprint changed"));
    }
    let (mut sender, connection) = hyper::client::conn::http1::handshake(TokioIo::new(tls))
        .await
        .map_err(|_| ApiError::bad("receiver connection failed"))?;
    let url = {
        let mut query = url::form_urlencoded::Serializer::new(String::from("/upload?"));
        query.append_pair("name", &file.name);
        if file.finish {
            query.append_pair("finish", "true");
        }
        query.finish()
    };
    let mut builder = Request::post(url)
        .header(header::HOST, pair.addr.to_string())
        .header(header::AUTHORIZATION, format!("Bearer {}", pair.token))
        .header(header::CONTENT_TYPE, "application/octet-stream")
        .header(header::CONNECTION, "close");
    if let Some(length) = req.headers().get(header::CONTENT_LENGTH) {
        builder = builder.header(header::CONTENT_LENGTH, length);
    }
    let request = builder.body(req.into_body()).map_err(|_| invalid_pair())?;
    let transmit = async {
        let peer = sender
            .send_request(request)
            .await
            .map_err(|_| ApiError::bad("upload interrupted; retry this file"))?;
        if peer.status() != StatusCode::CREATED {
            return Err(ApiError::bad(
                "receiver rejected the upload; check the file and pairing link",
            ));
        }
        let body = to_bytes(Body::new(peer.into_body()), 1024)
            .await
            .map_err(|_| ApiError::bad("incomplete upload receipt"))?;
        let receipt: Value =
            serde_json::from_slice(&body).map_err(|_| ApiError::bad("invalid upload receipt"))?;
        if receipt.get("received") != Some(&Value::Bool(true)) {
            return Err(ApiError::bad("invalid upload receipt"));
        }
        Ok(Json(json!({"received":true})))
    };
    // Poll HTTP I/O and receipt together. Dropping this request also drops the peer connection.
    tokio::pin!(transmit);
    tokio::select! {
        biased;
        result=&mut transmit=>result,
        outcome=connection=>{outcome.map_err(|_|ApiError::bad("upload connection lost"))?;transmit.await}
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn services() -> Services {
        Services {
            workers: Arc::new(Semaphore::new(1)),
            events: tokio::sync::broadcast::channel(1).0,
            cache_bytes: 0,
            counters: Default::default(),
        }
    }

    #[tokio::test]
    async fn expiry_closes_the_socket_even_during_an_unfinished_tls_handshake() {
        let data = tempfile::tempdir().unwrap();
        let store = Store::open(data.path(), Mode::Local).await.unwrap();
        let session = listen(
            store,
            services(),
            "receiver".into(),
            std::net::Ipv4Addr::LOCALHOST.into(),
            Duration::from_secs(1),
        )
        .await
        .unwrap();
        let url = Url::parse(&session.url).unwrap();
        let addr = SocketAddr::from((std::net::Ipv4Addr::LOCALHOST, url.port().unwrap()));
        let _waiting = TcpStream::connect(addr).await.unwrap();
        let mut closed = session.closed.clone();
        let _ = timeout(Duration::from_secs(4), closed.wait_for(|done| *done))
            .await
            .unwrap()
            .unwrap();
        assert!(!session.active());
        assert!(TcpStream::connect(addr).await.is_err());
    }

    #[tokio::test]
    async fn pinned_upload_imports_once_and_closes_on_the_final_retry() {
        let data = tempfile::tempdir().unwrap();
        let store = Store::open(data.path(), Mode::Local).await.unwrap();
        let (_, owner) = store
            .exchange_local(store.local_token().unwrap())
            .await
            .unwrap();
        let _app = crate::application(store.clone(), 0).await.unwrap();
        let ip = IpAddr::from(std::net::Ipv4Addr::LOCALHOST);
        let session = listen(store, services(), owner.id, ip, LIFE).await.unwrap();
        // Exercise TLS on loopback even on CI hosts that have no private LAN interface.
        let url = Url::parse(&session.url).unwrap();
        let addr = SocketAddr::new(ip, url.port().unwrap());
        let fields: std::collections::HashMap<_, _> =
            url::form_urlencoded::parse(url.fragment().unwrap().as_bytes()).collect();
        let pair = || Pair {
            addr,
            cert: CertificateDer::from(URL_SAFE_NO_PAD.decode(fields["cert"].as_bytes()).unwrap()),
            token: fields["token"].to_string(),
        };
        let bytes = "A local reading note.";
        let file = |finish| Filename {
            name: "Notes.txt".into(),
            finish,
        };
        let body = || Request::new(Body::from(bytes));
        let mut wrong = pair();
        let other = rcgen::generate_simple_self_signed(vec![ip.to_string()]).unwrap();
        wrong.cert = other.cert.der().clone();
        let error = send_pinned(wrong, file(false), body()).await.unwrap_err();
        assert!(
            error
                .to_string()
                .contains("certificate verification failed")
        );
        let blob = data
            .path()
            .join("blobs")
            .join(blake3::hash(bytes.as_bytes()).to_hex().as_str());
        assert!(!blob.exists());
        for finish in [false, true] {
            let receipt = send_pinned(pair(), file(finish), body()).await.unwrap();
            assert_eq!(receipt.0, json!({"received":true}));
        }
        assert_eq!(std::fs::read(blob).unwrap(), bytes.as_bytes());
        assert_eq!(session.files.load(Ordering::Relaxed), 1);
        let mut closed = session.closed.clone();
        assert!(
            timeout(HANDSHAKE, closed.wait_for(|done| *done))
                .await
                .unwrap()
                .is_ok()
        );
        assert!(TcpStream::connect(addr).await.is_err());
    }

    #[test]
    fn pairing_links_require_private_literal_ips_and_a_matching_certificate_fingerprint() {
        let data = b"test certificate";
        let token = URL_SAFE_NO_PAD.encode([9; 32]);
        let fragment = format!(
            "token={token}&fp={}&cert={}",
            fingerprint(data),
            URL_SAFE_NO_PAD.encode(data)
        );
        let pair = |origin: &str| Pair::parse(&format!("{origin}#{fragment}"));
        assert!(pair("https://192.168.1.3:40000/").is_ok());
        assert!(pair("https://[fd01::2]:40000/").is_ok());
        for origin in [
            "http://10.1.1.1:40000/",
            "https://localhost:40000/",
            "https://127.0.0.1:40000/",
            "https://8.8.8.8:40000/",
            "https://10.1.1.1:40000/library",
            "https://host@10.1.1.1:40000/",
            "https://10.1.1.1:40000/?token=abc",
        ] {
            assert!(pair(origin).is_err(), "{origin}");
        }
        assert!(Pair::parse(&format!("https://10.1.1.1:40000/#{fragment}&fp=extra")).is_err());
        let bad = fragment.replace(&fingerprint(data), &"0".repeat(64));
        assert!(Pair::parse(&format!("https://10.1.1.1:40000/#{bad}")).is_err());
    }
}
