use std::io::Cursor;

use axum::{
    Json,
    body::Bytes,
    extract::{Query, State},
    http::header,
    response::IntoResponse,
};
use image::{ImageFormat, ImageReader, imageops::FilterType};
use sea_orm::{ActiveModelTrait, EntityTrait, IntoActiveModel, Set, sea_query::OnConflict};
use serde::Deserialize;
use tokio::sync::Semaphore;

use crate::{ApiError, Result, Store, User, entities::user_avatars};

static IMAGE_WORKERS: Semaphore = Semaphore::const_new(2);

fn thumbnail(bytes: Bytes) -> Result<Vec<u8>> {
    let bad = || ApiError::bad("expected a valid PNG, JPEG or WebP image");
    let reader = ImageReader::new(Cursor::new(&bytes))
        .with_guessed_format()
        .map_err(|_| bad())?;
    let format = reader.format().ok_or_else(bad)?;
    if !matches!(
        format,
        ImageFormat::Jpeg | ImageFormat::Png | ImageFormat::WebP
    ) {
        return Err(bad());
    }
    let (w, h) = reader.into_dimensions().map_err(|_| bad())?;
    if w == 0 || h == 0 || u64::from(w) * u64::from(h) > 20_000_000 {
        return Err(ApiError::bad("avatar must contain at most 20 megapixels"));
    }
    let image = image::load_from_memory_with_format(&bytes, format).map_err(|_| bad())?;
    let side = w.min(h).min(256);
    let mut out = Cursor::new(Vec::new());
    image
        .resize_to_fill(side, side, FilterType::Triangle)
        .write_to(&mut out, ImageFormat::Png)
        .map_err(ApiError::internal)?;
    Ok(out.into_inner())
}

#[derive(Deserialize)]
pub(super) struct Version {
    v: Option<String>,
}

pub(super) async fn get(
    user: User,
    State(store): State<Store>,
    Query(version): Query<Version>,
) -> Result<impl IntoResponse> {
    let tx = sea_orm::TransactionTrait::begin(store.db()).await?;
    let profile = store.eligible_user(&tx, &user.id).await?;
    if version.v.is_some() && version.v != profile.avatar_hash {
        return Err(ApiError::missing());
    }
    let image = user_avatars::Entity::find_by_id(user.id)
        .one(&tx)
        .await?
        .ok_or_else(ApiError::missing)?;
    tx.commit().await?;
    Ok((
        [
            (header::CONTENT_TYPE, "image/png"),
            (header::CACHE_CONTROL, "private, no-store"),
            (header::X_CONTENT_TYPE_OPTIONS, "nosniff"),
        ],
        image.png,
    ))
}

pub(super) async fn put(
    user: User,
    State(store): State<Store>,
    bytes: Bytes,
) -> Result<Json<User>> {
    let permit = IMAGE_WORKERS.acquire().await.map_err(ApiError::internal)?;
    let png = tokio::task::spawn_blocking(move || {
        let _permit = permit;
        thumbnail(bytes)
    })
    .await
    .map_err(ApiError::internal)??;
    let hash = blake3::hash(&png).to_hex().to_string();
    let tx = store.write().await?;
    let mut row = store
        .eligible_user(&tx, &user.id)
        .await?
        .into_active_model();
    user_avatars::Entity::insert(user_avatars::ActiveModel {
        user_id: Set(user.id),
        png: Set(png),
    })
    .on_conflict(
        OnConflict::column(user_avatars::Column::UserId)
            .update_column(user_avatars::Column::Png)
            .to_owned(),
    )
    .exec_without_returning(&tx)
    .await?;
    row.avatar_hash = Set(Some(hash));
    let updated = row.update(&tx).await?;
    tx.commit().await?;
    Ok(Json(updated.into()))
}

pub(super) async fn remove(user: User, State(store): State<Store>) -> Result<Json<User>> {
    let tx = store.write().await?;
    let mut row = store
        .eligible_user(&tx, &user.id)
        .await?
        .into_active_model();
    user_avatars::Entity::delete_by_id(user.id)
        .exec(&tx)
        .await?;
    row.avatar_hash = Set(None);
    let updated = row.update(&tx).await?;
    tx.commit().await?;
    Ok(Json(updated.into()))
}
