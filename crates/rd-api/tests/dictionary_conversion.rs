use std::{convert::Infallible, time::Duration};

use axum::{
    Router,
    body::{Body, Bytes, to_bytes},
    http::{Request, StatusCode, header},
    response::Response,
};
use mdictlib::{MdxBuilder, WriteCompression, WriteEncoding, WriteOptions};
use rd_store::{Mode, SESSION_COOKIE, Store};
use serde_json::{Value, json};
use tokio::sync::mpsc;
use tokio_stream::{self as stream, StreamExt, wrappers::ReceiverStream};
use tower::ServiceExt;

const BOUNDARY: &str = "lampbean-dictionary-test";
const MIB: usize = 1024 * 1024;

struct Client {
    app: Router,
    token: String,
    owner: String,
}

impl Client {
    fn request(&self, body: Body, owner: &str) -> Request<Body> {
        Request::post("/api/v1/dictionary/convert")
            .header(
                header::CONTENT_TYPE,
                format!("multipart/form-data; boundary={BOUNDARY}"),
            )
            .header(header::COOKIE, format!("{SESSION_COOKIE}={}", self.token))
            .header("x-lampbean-owner", owner)
            .body(body)
            .unwrap()
    }

    async fn send(&self, body: Body) -> Response {
        self.app
            .clone()
            .oneshot(self.request(body, &self.owner))
            .await
            .unwrap()
    }

    async fn convert(&self, files: &[(&str, &[u8])]) -> Vec<Value> {
        let response = self.send(multipart(files)).await;
        assert_eq!(response.status(), StatusCode::OK);
        assert_eq!(
            response.headers()[header::CONTENT_TYPE],
            "application/x-ndjson"
        );
        assert_eq!(response.headers()[header::CACHE_CONTROL], "no-store");
        let body = to_bytes(response.into_body(), 32 * MIB).await.unwrap();
        let stream = std::str::from_utf8(&body).unwrap();
        assert!(stream.is_empty() || stream.ends_with('\n'));
        stream
            .lines()
            .map(|line| serde_json::from_str(line).unwrap())
            .collect()
    }
}

fn part(name: &str) -> String {
    format!(
        "--{BOUNDARY}\r\nContent-Disposition: form-data; name=\"files\"; filename=\"{name}\"\r\nContent-Type: application/octet-stream\r\n\r\n"
    )
}

fn multipart(files: &[(&str, &[u8])]) -> Body {
    let mut body = Vec::new();
    for (name, bytes) in files {
        body.extend(part(name).as_bytes());
        body.extend(*bytes);
        body.extend(b"\r\n");
    }
    body.extend(format!("--{BOUNDARY}--\r\n").as_bytes());
    Body::from(body)
}

#[tokio::test]
async fn authenticated_binary_dictionary_conversion() {
    let directory = tempfile::tempdir().unwrap();
    let store = Store::open(directory.path(), Mode::Local).await.unwrap();
    let (token, user) = store
        .exchange_local(store.local_token().unwrap())
        .await
        .unwrap();
    let app = rd_api::application(store, MIB as u64).await.unwrap();
    let client = Client {
        app,
        token,
        owner: user.id,
    };

    let mut request = client.request(multipart(&[("input.mdx", b"bad")]), &client.owner);
    request.headers_mut().remove(header::COOKIE);
    assert_eq!(
        client.app.clone().oneshot(request).await.unwrap().status(),
        StatusCode::UNAUTHORIZED
    );
    let request = client.request(multipart(&[("input.mdx", b"bad")]), "different-owner");
    assert_eq!(
        client.app.clone().oneshot(request).await.unwrap().status(),
        StatusCode::FORBIDDEN
    );

    for files in [
        vec![("entries.tsv", b"hello\tworld".as_slice())],
        vec![("../entries.mdx", b"binary".as_slice())],
        vec![("a.ifo", b"x"), ("b.idx", b"y"), ("a.dict", b"z")],
        vec![
            ("a.ifo", b"x"),
            ("a.idx", b"y"),
            ("a.idx", b"y"),
            ("a.dict", b"z"),
        ],
        vec![
            ("a.ifo", b"x"),
            ("a.idx", b"y"),
            ("a.dict", b"z"),
            ("a.dict.dz", b"z"),
        ],
        vec![("a.ifo", b"x"), ("a.idx", b"y")],
    ] {
        assert_eq!(
            client.send(multipart(&files)).await.status(),
            StatusCode::BAD_REQUEST
        );
    }
    check_mdict(&client).await;
    check_stardict(&client).await;
    check_limits(&client).await;
    check_cancellation(&client).await;
}

async fn check_mdict(client: &Client) {
    let mut bad_checksum = Vec::new();
    for (encoding, compression) in [
        (WriteEncoding::Utf8, WriteCompression::Zlib),
        (WriteEncoding::Utf16Le, WriteCompression::None),
    ] {
        let options = WriteOptions::new()
            .with_encoding(encoding)
            .with_compression(compression)
            .with_key_block_target_bytes(16)
            .with_record_block_target_bytes(32);
        let mut builder = MdxBuilder::with_options(options);
        for (key, value) in [
            ("alias", "@@@LINK=café"),
            (
                "café",
                "<p onclick='x > y'>one &eacute;</p><script>secret()</script><style>hidden</style><template>discard</template><iframe src='https://example.com'>frame</iframe><img src='https://example.com'><div>two</div>",
            ),
            ("café", "second meaning"),
            ("last", "final record"),
        ] {
            builder.add_entry(key, value).unwrap();
        }
        let mut mdx = Vec::new();
        builder.finish(&mut mdx).unwrap();
        assert_eq!(
            client.convert(&[("Dict.MDX", &mdx)]).await,
            [
                json!({"term": "café", "definition": "one é\ntwo"}),
                json!({"term": "café", "definition": "second meaning"}),
                json!({"term": "last", "definition": "final record"}),
                json!({"done": true}),
            ]
        );
        assert!(
            client
                .convert(&[("truncated.mdx", &mdx[..mdx.len() - 1])])
                .await
                .is_empty()
        );
        bad_checksum = mdx;
    }
    *bad_checksum.last_mut().unwrap() ^= 1;
    assert_eq!(
        client.convert(&[("checksum.mdx", &bad_checksum)]).await,
        [
            json!({"term": "café", "definition": "one é\ntwo"}),
            json!({"term": "café", "definition": "second meaning"}),
        ]
    );
    assert!(
        client
            .convert(&[("bad.mdx", b"not a dictionary")])
            .await
            .is_empty()
    );
}

fn index_row(index: &mut Vec<u8>, term: &[u8], offset: &[u8], size: u32) {
    index.extend(term);
    index.push(0);
    index.extend(offset);
    index.extend(size.to_be_bytes());
}

fn info(index: &[u8], count: u32, more: &str) -> String {
    format!(
        "StarDict's dict ifo file\nversion=3.0.0\nbookname=Test\nwordcount={count}\nidxfilesize={}\n{more}",
        index.len()
    )
}

async fn check_stardict(client: &Client) {
    const CROSSING: &[u8] = "<div>café &amp; thé</div><br>crossed".as_bytes();
    const OFFSET: u32 = 58_310;
    // Regenerate with Debian dictzip 1.13.0, `dictzip -n -k fixture.dict`, using `plain` below.
    const DICTZIP: &[u8] = include_bytes!("fixtures/dictionary.dict.dz");
    let mut plain = vec![b'_'; OFFSET as usize];
    plain.extend(CROSSING);
    plain.extend(b"last");
    let mut index = Vec::new();
    index_row(
        &mut index,
        b"word",
        &OFFSET.to_be_bytes(),
        CROSSING.len() as u32,
    );
    index_row(
        &mut index,
        b"word",
        &(OFFSET + CROSSING.len() as u32).to_be_bytes(),
        4,
    );
    let mut synonyms = b"alias\0".to_vec();
    synonyms.extend(1u32.to_be_bytes());
    let metadata =
        info(&index, 2, "sametypesequence=h\nsynwordcount=1\n").replacen("3.0.0", "2.4.2", 1);
    let expected = [
        json!({"term": "word", "definition": "café & thé\ncrossed"}),
        json!({"term": "word", "definition": "last"}),
        json!({"term": "alias", "definition": "last"}),
        json!({"done": true}),
    ];
    let bundle = |name, data| {
        [
            (name, data),
            ("fixture.IDX", index.as_slice()),
            ("fixture.syn", synonyms.as_slice()),
            ("fixture.ifo", metadata.as_bytes()),
        ]
    };
    assert_eq!(
        client.convert(&bundle("fixture.dict", &plain)).await,
        expected
    );
    assert_eq!(
        client.convert(&bundle("fixture.DICT.DZ", DICTZIP)).await,
        expected
    );

    let mut bad = DICTZIP.to_vec();
    bad[20..22].copy_from_slice(&0u16.to_le_bytes()); // RA chunk count
    assert!(
        client
            .convert(&bundle("fixture.dict.dz", &bad))
            .await
            .is_empty()
    );
    let mut bad = DICTZIP.to_vec();
    let footer = bad.len() - 8;
    bad[footer] ^= 1;
    assert!(
        client
            .convert(&bundle("fixture.dict.dz", &bad))
            .await
            .is_empty()
    );
    let mut bad = DICTZIP.to_vec();
    bad[22] = bad[22].wrapping_sub(1); // First compressed chunk length
    assert!(
        client
            .convert(&bundle("fixture.dict.dz", &bad))
            .await
            .is_empty()
    );
    assert!(
        client
            .convert(&bundle("fixture.dict.dz", &DICTZIP[..footer]))
            .await
            .is_empty()
    );

    let mut invalid_syn = synonyms.clone();
    *invalid_syn.last_mut().unwrap() = 2;
    assert_eq!(
        client
            .convert(&[
                ("fixture.dict", &plain),
                ("fixture.idx", &index),
                ("fixture.syn", &invalid_syn),
                ("fixture.ifo", metadata.as_bytes())
            ])
            .await,
        expected[..2]
    );
    assert!(
        client
            .convert(&[
                ("fixture.dict", &plain),
                ("fixture.idx", &index),
                ("fixture.ifo", metadata.as_bytes())
            ])
            .await
            .is_empty()
    );

    let mut index = Vec::new();
    let typed = b"tpronunciation\0W\0\0\0\x02\x99\x88mmeaning <literal>\0";
    index_row(&mut index, b"ok", &0u64.to_be_bytes(), typed.len() as u32);
    let metadata = info(&index, 1, "idxoffsetbits=64\n");
    assert_eq!(
        client
            .convert(&[
                ("fixture.dict", typed),
                ("fixture.idx", &index),
                ("fixture.ifo", metadata.as_bytes())
            ])
            .await,
        [
            json!({"term": "ok", "definition": "[pronunciation]\nmeaning <literal>"}),
            json!({"done": true}),
        ]
    );
    let mut bad = *typed;
    bad[19] = 0xff; // Binary field declares a span beyond the record.
    assert!(
        client
            .convert(&[
                ("fixture.dict", &bad),
                ("fixture.idx", &index),
                ("fixture.ifo", metadata.as_bytes())
            ])
            .await
            .is_empty()
    );
    index[3..11].copy_from_slice(&u64::MAX.to_be_bytes());
    assert!(
        client
            .convert(&[
                ("fixture.dict", typed),
                ("fixture.idx", &index),
                ("fixture.ifo", metadata.as_bytes())
            ])
            .await
            .is_empty()
    );
}

async fn check_limits(client: &Client) {
    let chunk = Bytes::from(vec![0; MIB]);
    let upload = stream::once(Ok(Bytes::from(part("oversized.mdx"))))
        .chain(stream::iter(
            (0..65)
                .map(|_| Ok(chunk.clone()))
                .collect::<Vec<Result<Bytes, Infallible>>>(),
        ))
        .chain(stream::once(Ok(Bytes::from(format!(
            "\r\n--{BOUNDARY}--\r\n"
        )))));
    assert_eq!(
        client.send(Body::from_stream(upload)).await.status(),
        StatusCode::PAYLOAD_TOO_LARGE
    );

    let mut index = Vec::new();
    let definition = vec![b'a'; 64 * 1024];
    for i in 0..520 {
        index_row(
            &mut index,
            format!("word{i:05}").as_bytes(),
            &0u32.to_be_bytes(),
            definition.len() as u32,
        );
    }
    let metadata = info(&index, 100_001, "sametypesequence=m\n");
    assert!(
        client
            .convert(&[
                ("large.dict", &definition),
                ("large.idx", &index),
                ("large.ifo", metadata.as_bytes())
            ])
            .await
            .is_empty()
    );
    let metadata = info(&index, 520, "sametypesequence=m\n");
    let response = client
        .send(multipart(&[
            ("large.dict", &definition),
            ("large.idx", &index),
            ("large.ifo", metadata.as_bytes()),
        ]))
        .await;
    assert_eq!(response.status(), StatusCode::OK);
    let body = to_bytes(response.into_body(), 32 * MIB).await.unwrap();
    assert!(body.len() > 31 * MIB);
    assert!(!body.ends_with(b"{\"done\":true}\n"));
}

async fn check_cancellation(client: &Client) {
    let mut index = Vec::new();
    for i in 0..40 {
        index_row(
            &mut index,
            format!("word{i:05}").as_bytes(),
            &0u32.to_be_bytes(),
            1,
        );
    }
    let metadata = info(&index, 40, "sametypesequence=m\n");
    let files = [
        ("many.ifo", metadata.as_bytes()),
        ("many.idx", &index),
        ("many.dict", b"x"),
    ];
    let response = client.send(multipart(&files)).await;
    assert_eq!(response.status(), StatusCode::OK);

    let (sender, stream) = mpsc::channel::<Result<Bytes, Infallible>>(1);
    sender
        .send(Ok(Bytes::from(part("stalled.mdx"))))
        .await
        .unwrap();
    let request = client.request(
        Body::from_stream(ReceiverStream::new(stream)),
        &client.owner,
    );
    let upload = tokio::spawn(client.app.clone().oneshot(request));
    // Once the channel has space the worker has started consuming the upload.
    drop(sender.reserve().await.unwrap());
    assert_eq!(
        client.send(multipart(&files)).await.status(),
        StatusCode::SERVICE_UNAVAILABLE
    );
    upload.abort();
    assert!(upload.await.unwrap_err().is_cancelled());
    drop(response);

    tokio::time::timeout(Duration::from_secs(5), async {
        loop {
            let first = client.send(multipart(&files)).await;
            if first.status() == StatusCode::OK {
                let second = client.send(multipart(&files)).await;
                if second.status() == StatusCode::OK {
                    drop(first);
                    let response = to_bytes(second.into_body(), 4096).await.unwrap();
                    assert!(response.ends_with(b"{\"done\":true}\n"));
                    break;
                }
                assert_eq!(second.status(), StatusCode::SERVICE_UNAVAILABLE);
            } else {
                assert_eq!(first.status(), StatusCode::SERVICE_UNAVAILABLE);
            }
            tokio::time::sleep(Duration::from_millis(10)).await;
        }
    })
    .await
    .unwrap();
    assert!(sender.is_closed());
}
