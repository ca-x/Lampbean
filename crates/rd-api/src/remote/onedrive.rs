//! Microsoft public-client device authorization. Browser responses never contain Graph tokens.
use super::{Cloud, RemoteUser, activation};
use crate::now;
use axum::{
    Extension, Json,
    extract::{Path, State},
};
use rd_store::{ApiError, Store};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::{collections::HashMap, sync::Arc, time::Duration};
use tokio::sync::Mutex;
use uuid::Uuid;

const AUTHORITY: &str = "https://login.microsoftonline.com/common/oauth2/v2.0";
const SCOPE: &str = "https://graph.microsoft.com/Files.Read offline_access";

#[derive(Clone, Deserialize, Serialize)]
pub(super) struct Grant {
    client_id: String,
    pub access_token: String,
    refresh_token: String,
    pub expires_at: i64,
}

struct Flow {
    owner: String,
    activation: i64,
    expires: i64,
    state: Mutex<Step>,
}
enum Step {
    Waiting {
        client: String,
        code: String,
        interval: i64,
        next: i64,
    },
    Authorized(Grant),
    Closed,
}

pub(super) struct Microsoft {
    http: tokio::sync::OnceCell<reqwest::Client>,
    authority: String,
    // Per-request locks keep unrelated readers independent while serializing polls for a device code.
    flows: Mutex<HashMap<String, Arc<Flow>>>,
    default_client: Option<String>,
}

impl Microsoft {
    pub(super) fn new() -> Self {
        Self {
            http: tokio::sync::OnceCell::new(),
            authority: AUTHORITY.to_owned(),
            flows: Mutex::default(),
            default_client: std::env::var("LAMPBEAN_ONEDRIVE_CLIENT_ID")
                .ok()
                .and_then(|id| Uuid::parse_str(id.trim()).ok())
                .map(|id| id.to_string()),
        }
    }

    pub(super) fn configured(&self) -> bool {
        self.default_client.is_some()
    }

    async fn form(&self, action: &str, params: &[(&str, &str)]) -> Result<Value, ApiError> {
        let client = self
            .http
            .get_or_try_init(|| async {
                reqwest::Client::builder()
                    .redirect(reqwest::redirect::Policy::none())
                    .timeout(Duration::from_secs(20))
                    .build()
                    .map_err(ApiError::internal)
            })
            .await?;
        let response = client
            .post(format!("{}/{action}", self.authority))
            .form(params)
            .send()
            .await
            .map_err(|_| ApiError::bad("could not reach Microsoft sign-in"))?;
        if response.status().is_redirection() {
            return Err(ApiError::bad("Microsoft sign-in redirected unexpectedly"));
        }
        let mut response = response;
        let mut body = Vec::new();
        while let Some(chunk) = response
            .chunk()
            .await
            .map_err(|_| ApiError::bad("incomplete Microsoft response"))?
        {
            if body.len() + chunk.len() > 128 * 1024 {
                return Err(ApiError::bad("invalid Microsoft response"));
            }
            body.extend_from_slice(&chunk);
        }
        serde_json::from_slice(&body)
            .map_err(|_| ApiError::bad("invalid Microsoft sign-in response"))
    }

    async fn flow(&self, user: &str, id: &str, activation: i64) -> Result<Arc<Flow>, ApiError> {
        let mut flows = self.flows.lock().await;
        flows.retain(|_, flow| flow.expires > now());
        flows
            .get(id)
            .filter(|flow| flow.owner == user && flow.activation == activation)
            .cloned()
            .ok_or_else(ApiError::missing)
    }

    pub(super) async fn grant(
        &self,
        owner: &str,
        id: &str,
        activation: i64,
    ) -> Result<Grant, ApiError> {
        let flow = self.flow(owner, id, activation).await?;
        match &*flow.state.lock().await {
            Step::Authorized(grant) => Ok(grant.clone()),
            _ => Err(ApiError::bad("complete Microsoft sign-in first")),
        }
    }

    pub(super) async fn forget(&self, id: &str) {
        self.flows.lock().await.remove(id);
    }

    pub(super) async fn refresh(&self, grant: &mut Grant) -> Result<(), ApiError> {
        let value = self
            .form(
                "token",
                &[
                    ("client_id", &grant.client_id),
                    ("grant_type", "refresh_token"),
                    ("refresh_token", &grant.refresh_token),
                    ("scope", SCOPE),
                ],
            )
            .await?;
        let next = tokens(&value, &grant.client_id, Some(&grant.refresh_token))?;
        *grant = next;
        Ok(())
    }

    async fn begin(
        &self,
        owner: String,
        activation: i64,
        supplied: Option<String>,
    ) -> Result<Value, ApiError> {
        let client = supplied
            .filter(|id| !id.trim().is_empty())
            .or_else(|| self.default_client.clone())
            .and_then(|id| Uuid::parse_str(id.trim()).ok())
            .ok_or_else(|| ApiError::bad("a Microsoft public application ID is required"))?
            .to_string();
        let value = self
            .form("devicecode", &[("client_id", &client), ("scope", SCOPE)])
            .await?;
        let endpoint = required(&value, "verification_uri")?;
        let url = url::Url::parse(endpoint)
            .map_err(|_| ApiError::bad("invalid Microsoft sign-in address"))?;
        if url.scheme() != "https"
            || !matches!(
                url.host_str(),
                Some(
                    "microsoft.com"
                        | "www.microsoft.com"
                        | "login.microsoftonline.com"
                        | "aka.ms"
                        | "login.live.com"
                )
            )
        {
            return Err(ApiError::bad("unexpected Microsoft sign-in address"));
        }
        let code = required(&value, "device_code")?.to_owned();
        let user_code = required(&value, "user_code")?;
        let lifetime = value["expires_in"]
            .as_i64()
            .filter(|n| *n > 0)
            .ok_or_else(|| ApiError::bad("invalid Microsoft sign-in expiry"))?
            .min(1200);
        let interval = value["interval"].as_i64().unwrap_or(5).clamp(1, 60);
        let id = Uuid::new_v4().to_string();
        let mut flows = self.flows.lock().await;
        flows.retain(|_, f| f.expires > now());
        if flows.len() >= 256 || flows.values().filter(|f| f.owner == owner).count() >= 5 {
            return Err(ApiError::bad("too many pending sign-ins; try again later"));
        }
        flows.insert(
            id.clone(),
            Arc::new(Flow {
                owner,
                activation,
                expires: now() + lifetime,
                state: Mutex::new(Step::Waiting {
                    client,
                    code,
                    interval,
                    next: now() + interval,
                }),
            }),
        );
        Ok(
            json!({"id":id,"user_code":user_code,"verification_uri":endpoint,"expires_in":lifetime,"interval":interval}),
        )
    }

    async fn poll(&self, owner: &str, id: &str, activation: i64) -> Result<Value, ApiError> {
        let flow = self.flow(owner, id, activation).await?;
        let mut state = flow.state.lock().await;
        let Step::Waiting {
            client,
            code,
            interval,
            next,
        } = &mut *state
        else {
            return match *state {
                Step::Authorized(_) => Ok(json!({"status":"authorized","interval":0})),
                _ => Err(ApiError::bad("Microsoft sign-in has ended")),
            };
        };
        if now() >= *next {
            *next = now() + *interval;
            let value = self
                .form(
                    "token",
                    &[
                        ("client_id", client),
                        ("device_code", code),
                        ("grant_type", "urn:ietf:params:oauth:grant-type:device_code"),
                    ],
                )
                .await?;
            match value["error"].as_str() {
                Some("authorization_pending") => (),
                Some("slow_down") => {
                    *interval += 5;
                    *next = now() + *interval;
                }
                Some(_) => {
                    *state = Step::Closed;
                    return Err(ApiError::bad("Microsoft sign-in expired or was declined"));
                }
                None => {
                    *state = Step::Authorized(tokens(&value, client, None)?);
                    return Ok(json!({"status":"authorized","interval":0}));
                }
            }
        }
        Ok(json!({"status":"pending","interval":(*next-now()).max(1)}))
    }
}

fn required<'a>(value: &'a Value, key: &str) -> Result<&'a str, ApiError> {
    value[key]
        .as_str()
        .filter(|v| !v.is_empty())
        .ok_or_else(|| ApiError::bad("Microsoft sign-in was not accepted"))
}

fn tokens(value: &Value, client: &str, previous: Option<&str>) -> Result<Grant, ApiError> {
    Ok(Grant {
        client_id: client.to_owned(),
        access_token: required(value, "access_token")?.to_owned(),
        refresh_token: value["refresh_token"]
            .as_str()
            .filter(|s| !s.is_empty())
            .or(previous)
            .ok_or_else(|| ApiError::bad("Microsoft did not grant offline access"))?
            .to_owned(),
        expires_at: now() + value["expires_in"].as_i64().unwrap_or(3600).clamp(1, 86400),
    })
}

#[derive(Deserialize)]
pub(super) struct Start {
    client_id: Option<String>,
}

pub(super) async fn start(
    RemoteUser(user): RemoteUser,
    State(store): State<Store>,
    Extension(cloud): Extension<Cloud>,
    Json(req): Json<Start>,
) -> Result<Json<Value>, ApiError> {
    let epoch = activation(&store, &user.id, "onedrive").await?;
    let _slot = cloud.slot()?;
    Ok(Json(
        cloud.microsoft.begin(user.id, epoch, req.client_id).await?,
    ))
}
pub(super) async fn poll(
    RemoteUser(user): RemoteUser,
    State(store): State<Store>,
    Extension(cloud): Extension<Cloud>,
    Path(id): Path<String>,
) -> Result<Json<Value>, ApiError> {
    let epoch = activation(&store, &user.id, "onedrive").await?;
    let _slot = cloud.slot()?;
    Ok(Json(cloud.microsoft.poll(&user.id, &id, epoch).await?))
}

#[cfg(test)]
mod tests {
    use super::*;
    use axum::{Form, Router, routing::post};
    use std::sync::atomic::{AtomicUsize, Ordering};

    #[tokio::test]
    async fn device_sign_in_bounds_polls_binds_the_owner_and_rotates_refresh_tokens() {
        let polls = Arc::new(AtomicUsize::new(0));
        let counter = polls.clone();
        let app=Router::new()
            .route("/devicecode",post(|Form(fields):Form<HashMap<String,String>>|async move {
                assert_eq!(fields["scope"],SCOPE);
                assert!(Uuid::parse_str(&fields["client_id"]).is_ok());
                Json(json!({"device_code":"device-only","user_code":"READ-123","expires_in":900,"interval":5,
                    "verification_uri":"https://microsoft.com/devicelogin"}))
            }))
            .route("/token",post(move |Form(fields):Form<HashMap<String,String>>| {
                let counter=counter.clone();
                async move {
                    if fields["grant_type"]=="refresh_token" {
                        assert_eq!(fields["refresh_token"],"offline-private");
                        return Json(json!({"access_token":"renewed","refresh_token":"rotated","expires_in":3600}));
                    }
                    assert_eq!(fields["device_code"],"device-only");
                    match counter.fetch_add(1,Ordering::SeqCst) {
                        0=>Json(json!({"error":"authorization_pending"})),
                        1=>Json(json!({"error":"slow_down"})),
                        _=>Json(json!({"access_token":"private","refresh_token":"offline-private","expires_in":3600})),
                    }
                }
            }));
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let mut ms = Microsoft::new();
        ms.authority = format!("http://{}", listener.local_addr().unwrap());
        let server = tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });
        let public = ms
            .begin("owner".into(), 3, Some(Uuid::new_v4().to_string()))
            .await
            .unwrap();
        let id = public["id"].as_str().unwrap();
        assert_eq!(public["user_code"], "READ-123");
        assert!(!public.to_string().contains("device-only"));
        assert!(ms.poll("other", id, 3).await.is_err());
        assert!(ms.poll("owner", id, 4).await.is_err());
        assert!(ms.grant("owner", id, 3).await.is_err());
        assert_eq!(ms.poll("owner", id, 3).await.unwrap()["status"], "pending");
        assert_eq!(polls.load(Ordering::SeqCst), 0);
        for expected in ["pending", "pending", "authorized"] {
            let flow = ms.flow("owner", id, 3).await.unwrap();
            if let Step::Waiting { next, .. } = &mut *flow.state.lock().await {
                *next = 0;
            }
            let reply = ms.poll("owner", id, 3).await.unwrap();
            assert_eq!(reply["status"], expected);
            assert!(!reply.to_string().contains("private"));
            if polls.load(Ordering::SeqCst) == 2 {
                assert!(reply["interval"].as_i64().unwrap() >= 9);
            }
        }
        let mut grant = ms.grant("owner", id, 3).await.unwrap();
        ms.refresh(&mut grant).await.unwrap();
        assert_eq!(grant.access_token, "renewed");
        assert_eq!(grant.refresh_token, "rotated");
        ms.forget(id).await;
        assert!(ms.grant("owner", id, 3).await.is_err());
        server.abort();
    }
}
