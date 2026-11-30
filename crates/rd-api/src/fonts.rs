use crate::{
    documents::Filename,
    entity::font,
    files::{self, Upload},
};
use axum::{
    Json, Router,
    extract::{Path, Query, Request, State},
    http::HeaderMap,
    response::{IntoResponse, Response},
    routing::get,
};
use rd_store::{ApiError, Store, User};
use sea_orm::{
    ActiveModelTrait, ColumnTrait, Condition, EntityTrait, QueryFilter, QueryOrder, Set,
    TransactionTrait,
};
use serde::{Deserialize, Serialize};
use std::{borrow::Cow, collections::BTreeMap, path::PathBuf};
use ttf_parser::{Face, name_id};
const MAX_FONT: usize = 32 * 1024 * 1024;
const MAX_EXPANDED: usize = 64 * 1024 * 1024;
pub fn router() -> Router<Store> {
    Router::new()
        .route("/fonts", get(list).post(upload))
        .route("/fonts/{id}/file", get(file))
        .route("/fonts/{id}", axum::routing::delete(remove).patch(share))
}
fn visible(user: &str) -> Condition {
    Condition::any()
        .add(font::Column::UserId.eq(user))
        .add(font::Column::Shared.eq(true))
}
#[derive(Serialize)]
struct FontDetails {
    #[serde(flatten)]
    font: font::Model,
    owned: bool,
}
impl FontDetails {
    fn for_user(font: font::Model, user: &User) -> Self {
        Self {
            owned: font.user_id == user.id,
            font,
        }
    }
}
async fn list(user: User, State(store): State<Store>) -> Result<Json<Vec<FontDetails>>, ApiError> {
    let fonts = font::Entity::find()
        .filter(visible(&user.id))
        .order_by_asc(font::Column::Family)
        .all(store.db())
        .await
        .map_err(ApiError::internal)?;
    Ok(Json(
        fonts
            .into_iter()
            .map(|font| FontDetails::for_user(font, &user))
            .collect(),
    ))
}
struct FaceInfo {
    family: String,
    style: String,
    weight: i32,
    coverage: String,
}
fn metadata(bytes: &[u8]) -> Result<(Vec<FaceInfo>, &'static str), ApiError> {
    let magic = bytes
        .get(..4)
        .ok_or_else(|| ApiError::bad("invalid font header"))?;
    let (data, mime) = match magic {
        b"wOFF" | b"wOF2" => {
            let output = bytes
                .get(16..20)
                .and_then(|s| s.try_into().ok())
                .map(u32::from_be_bytes)
                .unwrap_or(0);
            if output == 0 || output as usize > MAX_EXPANDED {
                return Err(ApiError::bad("expanded font exceeds limit"));
            }
            let decoded = if magic == b"wOFF" {
                wuff::decompress_woff1(bytes)
            } else {
                wuff::decompress_woff2(bytes)
            }
            .map_err(|_| ApiError::bad("invalid compressed font"))?;
            if decoded.len() > MAX_EXPANDED {
                return Err(ApiError::bad("expanded font exceeds limit"));
            }
            (
                Cow::Owned(decoded),
                if magic == b"wOFF" {
                    "font/woff"
                } else {
                    "font/woff2"
                },
            )
        }
        b"ttcf" => (Cow::Borrowed(bytes), "font/collection"),
        b"OTTO" => (Cow::Borrowed(bytes), "font/otf"),
        [0, 1, 0, 0] | b"true" => (Cow::Borrowed(bytes), "font/ttf"),
        _ => return Err(ApiError::bad("unsupported font format")),
    };
    let count = ttf_parser::fonts_in_collection(&data).unwrap_or(1);
    if !(1..=32).contains(&count) {
        return Err(ApiError::bad("invalid number of faces"));
    }
    let mut result = vec![];
    for index in 0..count {
        let face = Face::parse(&data, index).map_err(|_| ApiError::bad("invalid font face"))?;
        let name = |id| {
            face.names()
                .into_iter()
                .filter(|n| n.name_id == id)
                .find_map(|n| n.to_string())
                .filter(|s| !s.trim().is_empty())
        };
        let family = name(name_id::TYPOGRAPHIC_FAMILY)
            .or_else(|| name(name_id::FAMILY))
            .ok_or_else(|| ApiError::bad("missing font family"))?;
        let style = name(name_id::SUBFAMILY).unwrap_or_else(|| "Regular".into());
        let mut coverage = BTreeMap::new();
        for (lang, sample) in [
            ("en", "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz"),
            (
                "zh",
                "的一是在不了有和人这中大为上个国我以要他时来用们生到作地于出就分对成会可",
            ),
            ("ja", "あいうえおかきくけこアイウエオカキクケコ"),
            ("ko", "가나다라마바사아자차카타파하"),
            ("ar", "ابتثجحخدذرزسشصضطظعغفقكلمنهوي"),
        ] {
            coverage.insert(
                lang,
                sample
                    .chars()
                    .filter(|&c| face.glyph_index(c).is_some())
                    .count()
                    * 100
                    / sample.chars().count(),
            );
        }
        result.push(FaceInfo {
            family,
            style,
            weight: i32::from(face.weight().to_number()),
            coverage: serde_json::to_string(&coverage).map_err(ApiError::internal)?,
        });
    }
    Ok((result, mime))
}
async fn upload(
    user: User,
    State(store): State<Store>,
    Query(q): Query<Filename>,
    req: Request,
) -> Result<Json<Vec<FontDetails>>, ApiError> {
    let input = Upload::receive(&store.root().join("staging"), q.name, req, MAX_FONT).await?;
    let hash = input.hash.clone();
    let size = input.size;
    let path = store.root().join("fonts").join(&hash);
    let (faces, mime) = tokio::task::spawn_blocking(move || -> Result<_, ApiError> {
        let bytes = std::fs::read(input.file.path()).map_err(ApiError::internal)?;
        let info = metadata(&bytes)?;
        files::persist(input.file, &path).map_err(ApiError::internal)?;
        Ok(info)
    })
    .await
    .map_err(ApiError::internal)??;
    let tx = store.db().begin().await.map_err(ApiError::internal)?;
    for (i, face) in faces.into_iter().enumerate() {
        let model = font::ActiveModel {
            id: Set(uuid::Uuid::now_v7().to_string()),
            user_id: Set(user.id.clone()),
            hash: Set(hash.clone()),
            face: Set(i as i32),
            family: Set(face.family),
            style: Set(face.style),
            weight: Set(face.weight),
            mime: Set(mime.into()),
            size: Set(size),
            coverage: Set(face.coverage),
            shared: Set(false),
        };
        font::Entity::insert(model)
            .on_conflict(
                sea_orm::sea_query::OnConflict::columns([
                    font::Column::UserId,
                    font::Column::Hash,
                    font::Column::Face,
                ])
                .do_nothing()
                .to_owned(),
            )
            .exec_without_returning(&tx)
            .await
            .map_err(ApiError::internal)?;
    }
    tx.commit().await.map_err(ApiError::internal)?;
    let fonts = font::Entity::find()
        .filter(font::Column::UserId.eq(&user.id))
        .filter(font::Column::Hash.eq(hash))
        .order_by_asc(font::Column::Face)
        .all(store.db())
        .await
        .map_err(ApiError::internal)?;
    Ok(Json(
        fonts
            .into_iter()
            .map(|font| FontDetails::for_user(font, &user))
            .collect(),
    ))
}
async fn file(
    user: User,
    State(store): State<Store>,
    Path(id): Path<String>,
    headers: HeaderMap,
) -> Result<Response, ApiError> {
    let font = font::Entity::find_by_id(id)
        .filter(visible(&user.id))
        .one(store.db())
        .await
        .map_err(ApiError::internal)?
        .ok_or_else(ApiError::missing)?;
    let path: PathBuf = store.root().join("fonts").join(&font.hash);
    if font.mime == "font/collection" {
        let dir = store.root().join("fonts");
        let face = font.face as u32;
        let derived = dir.join(format!("{}-{face}.sfnt", font.hash));
        let (file, mime) = tokio::task::spawn_blocking(move || -> Result<_, ApiError> {
            use std::io::{Read, Write};
            if !derived.exists() {
                let bytes = std::fs::read(path).map_err(ApiError::internal)?;
                let sfnt =
                    rd_format::ttc_face(&bytes, face).map_err(|e| ApiError::bad(&e.to_string()))?;
                let mut temp = tempfile::NamedTempFile::new_in(&dir).map_err(ApiError::internal)?;
                temp.write_all(&sfnt).map_err(ApiError::internal)?;
                files::persist(temp, &derived).map_err(ApiError::internal)?;
            }
            let mut magic = [0; 4];
            std::fs::File::open(&derived)
                .and_then(|mut f| f.read_exact(&mut magic))
                .map_err(ApiError::internal)?;
            Ok((
                derived,
                if &magic == b"OTTO" {
                    "font/otf"
                } else {
                    "font/ttf"
                },
            ))
        })
        .await
        .map_err(ApiError::internal)??;
        return files::serve(file, mime, headers).await;
    }
    files::serve(path, &font.mime, headers).await
}
async fn remove(
    user: User,
    State(store): State<Store>,
    Path(id): Path<String>,
) -> Result<Response, ApiError> {
    let result = font::Entity::delete_by_id(id)
        .filter(font::Column::UserId.eq(user.id))
        .exec(store.db())
        .await
        .map_err(ApiError::internal)?;
    if result.rows_affected == 0 {
        return Err(ApiError::missing());
    }
    Ok(axum::http::StatusCode::NO_CONTENT.into_response())
}
#[derive(Deserialize)]
struct Sharing {
    shared: bool,
}
async fn share(
    user: User,
    State(store): State<Store>,
    Path(id): Path<String>,
    Json(q): Json<Sharing>,
) -> Result<Json<FontDetails>, ApiError> {
    if user.role != "admin" {
        return Err(ApiError::forbidden());
    }
    let font = font::Entity::find_by_id(id)
        .filter(font::Column::UserId.eq(&user.id))
        .one(store.db())
        .await
        .map_err(ApiError::internal)?
        .ok_or_else(ApiError::missing)?;
    let mut update: font::ActiveModel = font.into();
    update.shared = Set(q.shared);
    let font = update
        .update(store.db())
        .await
        .map_err(ApiError::internal)?;
    Ok(Json(FontDetails::for_user(font, &user)))
}
