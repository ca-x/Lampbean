use std::{sync::Arc, time::Duration};

use aimux_core::{
    LanguageModel,
    generate::{GenerateTextOptions, generate_text},
    shared::provider_namespace,
    speech_model::{AudioData, SpeechCallOptions, generate_speech},
};
use aimux_provider_utils::{Fetch, FetchError, FetchFunction, FetchRequest, FetchResponse};
use aimux_providers::{
    anthropic::{AnthropicProviderSettings, create_anthropic},
    google::{GoogleProviderSettings, create_google},
    openai::{OpenAIProviderSettings, create_openai},
};
use axum::http::{Method, header};
use base64::{Engine, engine::general_purpose::STANDARD};
use rd_store::ApiError;
use serde::{Deserialize, Serialize};
use tokio_stream::StreamExt;
use url::Url;

const OUTPUT_LIMIT: usize = 8 * 1024 * 1024;
const CALL_TIMEOUT: Duration = Duration::from_secs(45);

#[derive(Clone, Copy, Debug, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub(crate) enum Protocol {
    OpenAiResponses,
    OpenAiChat,
    Claude,
    Gemini,
}

impl Protocol {
    pub(crate) const fn endpoint(self) -> &'static str {
        match self {
            Self::OpenAiResponses | Self::OpenAiChat => "https://api.openai.com/v1",
            Self::Claude => "https://api.anthropic.com/v1",
            Self::Gemini => "https://generativelanguage.googleapis.com/v1beta",
        }
    }
}

#[derive(Clone, Deserialize, Serialize)]
pub(crate) struct Connection {
    pub(crate) endpoint: String,
    pub(crate) model: String,
    pub(crate) key: String,
}

#[derive(Clone, Copy, Debug, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub(crate) enum SpeechProtocol {
    OpenAi,
    CloudflareEdge,
    Neutts,
}

struct Transport {
    origin: url::Origin,
    client: reqwest::Client,
}
#[async_trait::async_trait]
impl Fetch for Transport {
    async fn fetch(&self, request: FetchRequest) -> Result<FetchResponse, FetchError> {
        if request.url.origin() != self.origin {
            return Err(FetchError::Other("provider redirect changed origin".into()));
        }
        let mut builder = self
            .client
            .request(request.method, request.url)
            .headers(request.headers)
            .header(
                header::USER_AGENT,
                concat!("Lampbean/", env!("CARGO_PKG_VERSION")),
            )
            .body(request.body);
        if let Some(timeout) = request.timeout {
            builder = builder.timeout(timeout);
        }
        let response = builder
            .send()
            .await
            .map_err(|_| FetchError::Other("could not connect to provider".into()))?;
        if response.status().is_redirection() {
            return Err(FetchError::Other("provider redirected the request".into()));
        }
        if response
            .headers()
            .get(header::CONTENT_LENGTH)
            .and_then(|v| v.to_str().ok())
            .and_then(|v| v.parse::<usize>().ok())
            .is_some_and(|len| len > OUTPUT_LIMIT)
        {
            return Err(FetchError::Other("provider response exceeded limit".into()));
        }
        let mut count = 0usize;
        let (status, headers, url) = (
            response.status(),
            response.headers().clone(),
            response.url().clone(),
        );
        let body = Box::pin(response.bytes_stream().map(move |item| {
            let bytes =
                item.map_err(|_| FetchError::Other("could not read provider response".into()))?;
            count = count.saturating_add(bytes.len());
            if count > OUTPUT_LIMIT {
                return Err(FetchError::Other("provider response exceeded limit".into()));
            }
            Ok(bytes)
        }));
        Ok(FetchResponse {
            status,
            headers,
            url,
            body,
        })
    }
}

fn fetch(endpoint: &str, allow_private: bool) -> Result<FetchFunction, ApiError> {
    let parsed = Url::parse(endpoint).map_err(|_| ApiError::bad("invalid provider address"))?;
    let client = rd_remote::credentialed_http_client(&parsed, allow_private).map_err(upstream)?;
    Ok(Arc::new(Transport {
        origin: parsed.origin(),
        client,
    }))
}
fn upstream(_: impl std::fmt::Display) -> ApiError {
    ApiError::bad("provider request failed; check the protocol, address, model and credential")
}
fn openai(
    config: &Connection,
    transport: FetchFunction,
) -> Result<aimux_providers::openai::OpenAIProvider, ApiError> {
    create_openai(OpenAIProviderSettings {
        base_url: Some(config.endpoint.clone()),
        api_key: Some(config.key.clone()),
        fetch: Some(transport),
        ..Default::default()
    })
    .map_err(upstream)
}

pub(crate) async fn text(
    protocol: Protocol,
    config: &Connection,
    prompt: String,
    instructions: String,
    max: u32,
    allow_private: bool,
) -> Result<String, ApiError> {
    let transport = fetch(&config.endpoint, allow_private)?;
    let model: Box<dyn LanguageModel> = match protocol {
        Protocol::OpenAiResponses => Box::new(openai(config, transport)?.responses(&config.model)),
        Protocol::OpenAiChat => Box::new(openai(config, transport)?.chat(&config.model)),
        Protocol::Claude => Box::new(
            create_anthropic(AnthropicProviderSettings {
                base_url: Some(config.endpoint.clone()),
                api_key: Some(config.key.clone()),
                fetch: Some(transport),
                ..Default::default()
            })
            .map_err(upstream)?
            .messages(&config.model),
        ),
        Protocol::Gemini => Box::new(
            create_google(GoogleProviderSettings {
                base_url: Some(config.endpoint.clone()),
                api_key: Some(config.key.clone()),
                fetch: Some(transport),
                ..Default::default()
            })
            .map_err(upstream)?
            .chat(&config.model),
        ),
    };
    let provider_options = (protocol == Protocol::OpenAiResponses)
        .then(|| provider_namespace("openai", serde_json::json!({"store": false})))
        .transpose()
        .map_err(ApiError::internal)?;
    let result = tokio::time::timeout(
        CALL_TIMEOUT,
        generate_text(
            model.as_ref(),
            prompt,
            GenerateTextOptions {
                instructions: Some(instructions),
                max_output_tokens: Some(max),
                max_retries: Some(0),
                provider_options,
                ..Default::default()
            },
        ),
    )
    .await
    .map_err(upstream)?
    .map_err(upstream)?;
    let text = result.text();
    if text.trim().is_empty() {
        return Err(ApiError::bad("provider returned no text"));
    }
    Ok(text)
}

async fn openai_speech(
    config: &Connection,
    transport: FetchFunction,
    voice: &str,
    text: String,
) -> Result<Vec<u8>, ApiError> {
    let model = openai(config, transport)?.speech(&config.model);
    let mut opts = SpeechCallOptions::new(text);
    opts.voice = Some(voice.into());
    opts.output_format = Some("mp3".into());
    opts.max_retries = Some(0);
    let result = generate_speech(&model, opts).await.map_err(upstream)?;
    match result.audio {
        AudioData::Binary(bytes) => Ok(bytes),
        AudioData::Base64(s) => STANDARD.decode(s).map_err(upstream),
    }
}

fn edge_request(config: &Connection, method: Method, path: &str) -> Result<FetchRequest, ApiError> {
    let url = Url::parse(&format!("{}/{path}", config.endpoint)).map_err(upstream)?;
    let mut request = FetchRequest::new(method, url);
    if !config.key.is_empty() {
        let mut auth =
            header::HeaderValue::from_str(&format!("Bearer {}", config.key)).map_err(upstream)?;
        auth.set_sensitive(true);
        request.headers.insert(header::AUTHORIZATION, auth);
    }
    Ok(request)
}

async fn edge_response(
    transport: FetchFunction,
    request: FetchRequest,
    mime: &str,
) -> Result<Vec<u8>, ApiError> {
    let response = transport.fetch(request).await.map_err(upstream)?;
    if !response.status.is_success() {
        return Err(match response.status.as_u16() {
            401 | 403 => ApiError::bad("speech provider rejected the credential"),
            404 => ApiError::bad("speech endpoint not found; check the provider type and address"),
            _ => ApiError::bad("speech provider request failed"),
        });
    }
    if !response
        .headers
        .get(header::CONTENT_TYPE)
        .and_then(|v| v.to_str().ok())
        .is_some_and(|v| {
            v.split(';')
                .next()
                .is_some_and(|v| v.trim().eq_ignore_ascii_case(mime))
        })
    {
        return Err(ApiError::bad(
            "speech provider returned an unexpected content type",
        ));
    }
    let mut body = response.body;
    let mut data = Vec::new();
    while let Some(chunk) = body.next().await {
        data.extend_from_slice(&chunk.map_err(upstream)?);
    }
    Ok(data)
}

async fn edge_speech(
    config: &Connection,
    transport: FetchFunction,
    voice: &str,
    text: String,
) -> Result<Vec<u8>, ApiError> {
    let mut request = edge_request(config, Method::POST, "tts")?;
    request.headers.insert(
        header::CONTENT_TYPE,
        header::HeaderValue::from_static("application/json"),
    );
    request.body = serde_json::to_vec(&serde_json::json!({"text": text, "voice": voice}))
        .map_err(ApiError::internal)?
        .into();
    edge_response(transport, request, "audio/mpeg").await
}

#[derive(Deserialize)]
struct EdgeVoice {
    #[serde(rename = "ShortName")]
    id: String,
    #[serde(rename = "FriendlyName", default)]
    name: String,
    #[serde(rename = "Locale", default)]
    locale: String,
}

#[derive(Serialize)]
pub(crate) struct Voice {
    pub(crate) id: String,
    pub(crate) name: String,
    pub(crate) locale: String,
}

pub(crate) async fn voices(
    config: &Connection,
    allow_private: bool,
) -> Result<Vec<Voice>, ApiError> {
    #[derive(Deserialize)]
    struct Catalog {
        voices: Vec<EdgeVoice>,
    }

    let transport = fetch(&config.endpoint, allow_private)?;
    let request = edge_request(config, Method::GET, "voices")?;
    let data = tokio::time::timeout(
        Duration::from_secs(15),
        edge_response(transport, request, "application/json"),
    )
    .await
    .map_err(upstream)??;
    let catalog: Catalog = serde_json::from_slice(&data).map_err(upstream)?;
    let mut ids = std::collections::HashSet::new();
    let voices: Vec<_> = catalog
        .voices
        .into_iter()
        .filter_map(|voice| {
            let id = voice.id.trim();
            if id.is_empty()
                || id.len() > 128
                || !id.bytes().all(|c| c.is_ascii_alphanumeric() || c == b'-')
                || !ids.insert(id.to_owned())
            {
                return None;
            }
            let locale = voice.locale.trim();
            let readable_locale = locale
                .bytes()
                .all(|c| c.is_ascii_alphanumeric() || c == b'-');
            Some(Voice {
                id: id.to_owned(),
                name: voice
                    .name
                    .trim()
                    .chars()
                    .filter(|c| !c.is_control())
                    .take(100)
                    .collect(),
                locale: if readable_locale && locale.len() <= 35 {
                    locale.to_owned()
                } else {
                    String::new()
                },
            })
        })
        .take(1500)
        .collect();
    if voices.is_empty() {
        return Err(ApiError::bad(
            "speech provider returned an empty voice list",
        ));
    }
    Ok(voices)
}

pub(crate) async fn speech(
    protocol: SpeechProtocol,
    config: &Connection,
    voice: &str,
    text: String,
    allow_private: bool,
) -> Result<Vec<u8>, ApiError> {
    if protocol == SpeechProtocol::Neutts {
        return Err(ApiError::bad("expected a remote speech protocol"));
    }
    let transport = fetch(&config.endpoint, allow_private)?;
    let bytes = tokio::time::timeout(CALL_TIMEOUT, async {
        match protocol {
            SpeechProtocol::Neutts => unreachable!(),
            SpeechProtocol::OpenAi => openai_speech(config, transport, voice, text).await,
            SpeechProtocol::CloudflareEdge => edge_speech(config, transport, voice, text).await,
        }
    })
    .await
    .map_err(upstream)??;
    if bytes.len() > OUTPUT_LIMIT || !has_mp3_frame(&bytes) {
        return Err(ApiError::bad("provider did not return MP3 audio"));
    }
    Ok(bytes)
}

fn has_mp3_frame(audio: &[u8]) -> bool {
    let frames = if audio.starts_with(b"ID3") {
        let Some(size) = audio
            .get(6..10)
            .filter(|size| size.iter().all(|byte| *byte < 128))
        else {
            return false;
        };
        let data = size
            .iter()
            .fold(0_usize, |value, byte| (value << 7) | usize::from(*byte));
        let footer = if audio[5] & 0x10 != 0 { 10 } else { 0 };
        audio.get(10 + data + footer..).unwrap_or_default()
    } else {
        audio
    };
    frames.len() >= 32
        && frames.get(..3).is_some_and(|head| {
            head[0] == 0xff
                && head[1] & 0xe0 == 0xe0
                && head[1] & 0x18 != 0x08
                && head[1] & 0x06 == 0x02
                && !matches!(head[2] >> 4, 0 | 15)
                && head[2] & 0x0c != 0x0c
        })
}
