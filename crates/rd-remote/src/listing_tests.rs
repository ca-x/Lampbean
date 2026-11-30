//! Exercise OpenDAL's actual cloud listers through bounded protocol fixtures.
use super::*;
use http::{Request, Response};
use opendal::{
    Buffer, HttpBody, HttpTransport,
    services::{Github, Onedrive},
};
use serde_json::{Value, json};

fn reply(body: impl Into<Buffer>) -> Response<HttpBody> {
    let buf = body.into();
    let length = buf.len() as u64;
    Response::builder()
        .header("content-length", length)
        .body(HttpBody::new(
            futures_util::stream::iter([Ok(buf)]),
            Some(length),
        ))
        .unwrap()
}

fn graph_entry(name: &str, parent: &str, directory: bool) -> Value {
    let mut item = json!({"id":name,"name":name,"lastModifiedDateTime":"2026-01-01T00:00:00Z",
        "eTag":"v1","size":4,"parentReference":{"path":parent,"driveId":"d","id":"p"}});
    if directory {
        item["folder"] = json!({"childCount": 3});
    } else {
        item["file"] = json!({"mimeType":"text/plain"});
    }
    item
}

struct Graph;
impl HttpTransport for Graph {
    async fn fetch(&self, req: Request<Buffer>) -> opendal::Result<Response<HttpBody>> {
        assert_eq!(req.method(), "GET");
        assert_eq!(req.uri().host(), Some("graph.microsoft.com"));
        assert_eq!(req.headers()["authorization"], "Bearer owner-token");
        let page = match req.uri().path() {
            "/v1.0/me/drive/root/children" => {
                json!({"value":[graph_entry("Books","/drive/root:",true)]})
            }
            "/v1.0/me/drive/root" => graph_entry("root", "", true),
            "/v1.0/me/drive/root:/Books" => graph_entry("Books", "/drive/root:", true),
            "/v1.0/me/drive/root:/Books:/children" => {
                assert!(req.uri().query().unwrap().contains("remoteItem"));
                json!({"value":[{"name":"notebook","package":{"type":"oneNote"}},
                    {"name":"shared.txt","remoteItem":{"file":{}},"file":{"mimeType":"text/plain"}}],
                    "@odata.nextLink":"https://graph.microsoft.com/v1.0/drives/d/items/p/children?$skiptoken=as%2BB"})
            }
            "/v1.0/drives/d/items/p/children" => {
                assert_eq!(req.uri().query(), Some("$skiptoken=as%2BB"));
                json!({"value":[graph_entry("book.txt","/drives/d/root:/Books",false)]})
            }
            "/v1.0/me/drive/root:/Books/book.txt:/content" => return Ok(reply("book")),
            _ => panic!("unexpected Graph fixture path {}", req.uri().path()),
        };
        Ok(reply(page.to_string()))
    }
}

#[tokio::test]
async fn graph_scans_mixed_folders_and_follows_opaque_pagination() {
    let operator = Operator::new(Onedrive::default().access_token("owner-token"))
        .unwrap()
        .with_context(OperationContext::new().with_http_transport(HttpTransporter::new(Graph)));
    let shelf = OpenDalRemote {
        operator,
        prefix: String::new(),
    };
    let rows = shelf.scan().await.unwrap();
    assert_eq!(rows.len(), 1);
    assert_eq!(rows[0].path, "Books/book.txt");
    assert_eq!(rows[0].version.as_deref(), Some("v1"));
    let chunks: Vec<_> = shelf
        .read(&rows[0].path)
        .await
        .unwrap()
        .try_collect()
        .await
        .unwrap();
    assert_eq!(chunks.concat(), b"book");
}

struct Repo {
    count: usize,
}
impl HttpTransport for Repo {
    async fn fetch(&self, req: Request<Buffer>) -> opendal::Result<Response<HttpBody>> {
        assert_eq!(req.uri().host(), Some("api.github.com"));
        assert_eq!(
            req.headers()["accept"],
            "application/vnd.github.object+json"
        );
        let mut entries = vec![json!({"path":".gitkeep","sha":"empty","size":0,"type":"file"})];
        entries.extend((2..self.count).map(
            |n| json!({"path":format!("sample-{n}.bin"),"sha":"other","size":8,"type":"file"}),
        ));
        entries.push(json!({"path":"novel.txt","sha":"v1","size":4,"type":"file"}));
        Ok(reply(
            json!({"entries":entries, "git_url":"https://api.github.com/git/trees/fixture"})
                .to_string(),
        ))
    }
}

#[tokio::test]
async fn github_rejects_capped_directory_responses_before_opendal_filters_them() {
    for count in [999, 1000] {
        let operator = Operator::new(Github::default().owner("owner").repo("books"))
            .unwrap()
            .with_context(
                OperationContext::new().with_http_transport(HttpTransporter::new(Repo { count })),
            );
        let result = OpenDalRemote {
            operator,
            prefix: String::new(),
        }
        .scan()
        .await;
        if count == 1000 {
            assert_eq!(result, Err(Error::GithubDirectoryLimit));
        } else {
            let entries = result.unwrap();
            assert_eq!(entries.len(), 1);
            assert_eq!(entries[0].path, "novel.txt");
        }
    }
}
