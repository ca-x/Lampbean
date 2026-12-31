use super::*;
use crate::neutts::{Operation, Profile};

pub(super) async fn synthesize(
    assistant: &Assistant,
    store: &Store,
    user: &User,
    config: &SpeechConfig,
    text: String,
) -> Result<Vec<u8>, ApiError> {
    if config.protocol != SpeechProtocol::Neutts {
        return ai_provider::speech(
            config.protocol,
            &config.connection,
            &config.voice,
            text,
            store.mode() == Mode::Local,
        )
        .await;
    }
    let id = &config.voice;
    let profile = if id.starts_with("custom-") {
        let blob: Vec<u8> =
            sqlx::query_scalar("SELECT profile FROM reader_voices WHERE owner=? AND id=?")
                .bind(&user.id)
                .bind(id)
                .fetch_optional(store.pool())
                .await?
                .ok_or_else(|| ApiError::bad("unknown voice"))?;
        Some(
            assistant
                .key()
                .await?
                .unseal(context(&user.id, id).as_bytes(), &blob)?,
        )
    } else {
        if !matches!(
            id.as_str(),
            "mei" | "wei" | "hao" | "amelia" | "oscar" | "chloe"
        ) {
            return Err(ApiError::bad("unknown voice"));
        }
        None
    };
    assistant
        .neutts
        .execute(Operation::Speak(id.clone(), profile, text))
        .await
}

#[derive(Deserialize)]
pub(super) struct Recording {
    revision: i64,
    authorized: bool,
    name: String,
    transcript: String,
    language: String,
    pcm: String,
}
fn decode(pcm: &str) -> Result<Vec<f32>, ApiError> {
    let bytes = STANDARD
        .decode(pcm)
        .map_err(|_| ApiError::bad("expected base64 PCM"))?;
    if !(96000..=960000).contains(&bytes.len()) || bytes.len() % 2 != 0 {
        return Err(ApiError::bad("expected 2–20 seconds of 24 kHz mono PCM16"));
    }
    let samples: Vec<_> = bytes
        .as_chunks::<2>()
        .0
        .iter()
        .map(|pair| i16::from_le_bytes(*pair) as f32 / 32768.)
        .collect();
    if !samples.iter().any(|x| x.abs() > 0.01) {
        return Err(ApiError::bad("silent recording"));
    }
    Ok(samples)
}

// Mutations share the assistant revision so a preview cannot save a deleted voice.
async fn reserve<'a>(
    store: &'a Store,
    user: &User,
    revision: i64,
) -> Result<sqlx::Transaction<'a, sqlx::Sqlite>, ApiError> {
    let mut tx = store.pool().begin().await?;
    let result = sqlx::query(
        "UPDATE reader_assistant SET revision=revision+1
        WHERE user_id=? AND revision=? AND enabled",
    )
    .bind(&user.id)
    .bind(revision)
    .execute(&mut *tx)
    .await?;
    if result.rows_affected() != 1 {
        return Err(changed());
    }
    Ok(tx)
}
pub(super) async fn add(
    ScopedUser(user): ScopedUser,
    State(store): State<Store>,
    Extension(assistant): Extension<Assistant>,
    Json(input): Json<Recording>,
) -> Result<Json<Value>, ApiError> {
    Row::load(&store, &user.id).await?.check(input.revision)?;
    if !input.authorized || !matches!(input.language.as_str(), "zh" | "en") {
        return Err(ApiError::bad("confirm recording rights and language"));
    }
    let name = short_field(input.name, 48, "enter a short voice name")?;
    let transcript = short_field(input.transcript, 500, "enter the recording transcript")?;
    let _slot = assistant.slot()?;
    let samples = decode(&input.pcm)?;
    let data = assistant
        .neutts
        .execute(Operation::Encode(
            samples,
            transcript.clone(),
            input.language.clone(),
        ))
        .await?;
    let profile = Profile {
        data: STANDARD.encode(data),
        transcript,
        language: input.language,
    };
    let id = format!("custom-{}", uuid::Uuid::new_v4());
    let blob = assistant
        .key()
        .await?
        .seal(context(&user.id, &id).as_bytes(), &profile)?;
    let mut tx = reserve(&store, &user, input.revision).await?;
    let result = sqlx::query(
        "INSERT OR IGNORE INTO reader_voices(id,owner,name,profile)
        SELECT ?,?,?,? WHERE (SELECT count(*) FROM reader_voices WHERE owner=?)<16",
    )
    .bind(id)
    .bind(&user.id)
    .bind(name)
    .bind(blob)
    .bind(&user.id)
    .execute(&mut *tx)
    .await?;
    if result.rows_affected() != 1 {
        return Err(ApiError::bad("duplicate name or voice limit reached"));
    }
    tx.commit().await?;
    settings(ScopedUser(user), State(store), Extension(assistant)).await
}
#[derive(Deserialize)]
pub(super) struct Removal {
    revision: i64,
}
pub(super) async fn remove(
    ScopedUser(user): ScopedUser,
    State(store): State<Store>,
    Extension(assistant): Extension<Assistant>,
    Path(id): Path<String>,
    Json(input): Json<Removal>,
) -> Result<Json<Value>, ApiError> {
    let row = Row::load(&store, &user.id).await?;
    row.check(input.revision)?;
    if row
        .speech(&assistant, &user.id)
        .await?
        .is_some_and(|s| s.protocol == SpeechProtocol::Neutts && s.voice == id)
    {
        return Err(ApiError::bad("change the active voice first"));
    }
    let mut tx = reserve(&store, &user, input.revision).await?;
    if sqlx::query("DELETE FROM reader_voices WHERE owner=? AND id=?")
        .bind(&user.id)
        .bind(id)
        .execute(&mut *tx)
        .await?
        .rows_affected()
        != 1
    {
        return Err(ApiError::bad("unknown voice"));
    }
    tx.commit().await?;
    settings(ScopedUser(user), State(store), Extension(assistant)).await
}

#[test]
fn recording_bounds() {
    for bytes in [
        vec![1; 95998],
        vec![1; 96001],
        vec![0; 96000],
        vec![1; 960002],
    ] {
        assert!(decode(&STANDARD.encode(bytes)).is_err());
    }
    assert_eq!(
        decode(&STANDARD.encode(vec![32; 96000])).unwrap().len(),
        48000
    );
}
