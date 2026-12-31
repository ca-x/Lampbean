use axum::{
    Json, Router,
    extract::{DefaultBodyLimit, FromRequest, FromRequestParts, Query, Request},
    http::request::Parts,
    routing::{delete, get, post, put},
};
use serde::de::DeserializeOwned;

use crate::{
    ApiError, Result, Store, accounts, auth, collections, devices, folders, library, notes,
    reading, reading_plan, search, stats, sync,
};

pub(super) struct Body<T>(pub T);
impl<S: Send + Sync, T: DeserializeOwned> FromRequest<S> for Body<T> {
    type Rejection = ApiError;
    async fn from_request(request: Request, state: &S) -> Result<Self> {
        Json::<T>::from_request(request, state)
            .await
            .map(|Json(v)| Self(v))
            .map_err(ApiError::from)
    }
}
pub(super) struct Params<T>(pub T);
impl<S: Send + Sync, T: DeserializeOwned> FromRequestParts<S> for Params<T> {
    type Rejection = ApiError;
    async fn from_request_parts(parts: &mut Parts, state: &S) -> Result<Self> {
        Query::<T>::from_request_parts(parts, state)
            .await
            .map(|Query(v)| Self(v))
            .map_err(|err| ApiError::bad(&err.body_text()))
    }
}

/// Reader domain and authentication endpoints relative to the API prefix.
pub fn router() -> Router<Store> {
    Router::new()
        .route("/status", get(accounts::status))
        .route("/auth/register", post(accounts::register))
        .route("/auth/login", post(auth::login))
        .route("/auth/logout", post(auth::logout))
        .route("/auth/local", post(auth::local))
        .route("/auth/sessions", get(auth::sessions))
        .route("/auth/sessions/{id}", delete(auth::revoke_session))
        .route("/me", get(accounts::me).patch(accounts::profile))
        .route("/me/password", post(auth::change_password))
        .route(
            "/me/avatar",
            get(crate::avatars::get)
                .put(crate::avatars::put)
                .delete(crate::avatars::remove),
        )
        .route("/users", get(accounts::users_list).post(accounts::add_user))
        .route(
            "/settings/registration",
            get(accounts::registration).patch(accounts::set_registration),
        )
        .route(
            "/users/{id}",
            get(accounts::user_detail)
                .patch(accounts::edit_user)
                .delete(accounts::disable_user),
        )
        .route(
            "/invites",
            get(accounts::list_invites).post(accounts::add_invite),
        )
        .route("/invites/{id}", delete(accounts::delete_invite))
        .route("/keys", get(accounts::keys).post(accounts::add_key))
        .route("/keys/{id}", delete(accounts::delete_key))
        .route("/devices", get(devices::list))
        .route("/devices/{id}", put(devices::register))
        .route("/folders", get(folders::list).post(folders::create))
        .route("/folders/group", post(folders::group_books))
        .route(
            "/folders/{id}",
            get(folders::detail)
                .patch(folders::update)
                .delete(folders::remove),
        )
        .route("/folders/books", put(folders::move_books))
        .route("/reading-list/books", put(library::set_read_later))
        .route(
            "/collections",
            get(collections::list).post(collections::create),
        )
        .route(
            "/collections/{id}",
            get(collections::detail)
                .patch(collections::rename)
                .delete(collections::remove),
        )
        .route(
            "/collections/{id}/docs",
            get(collections::books)
                .post(collections::add_books)
                .delete(collections::remove_books),
        )
        .route(
            "/collections/{id}/docs/{doc_id}",
            put(collections::add_one).delete(collections::remove_one),
        )
        .route("/docs", get(library::list).delete(library::remove_many))
        .route(
            "/docs/{id}",
            get(library::detail)
                .patch(library::patch)
                .delete(library::remove),
        )
        .route("/trash", get(library::trash))
        .route("/trash/{id}/restore", post(library::restore))
        .route("/search", get(search::search))
        .route("/annotations", get(notes::all))
        .route(
            "/docs/{id}/annotations",
            get(notes::for_doc).post(notes::create),
        )
        .route(
            "/docs/{id}/annotations/{aid}",
            get(notes::detail).patch(notes::patch).delete(notes::remove),
        )
        .route("/export/notes", get(notes::export))
        .route("/docs/{id}/notes.md", get(notes::book_export))
        .route(
            "/docs/{id}/progress",
            get(reading::get_progress).put(reading::put_progress),
        )
        .route("/sessions/heartbeat", post(reading::heartbeat))
        .route(
            "/plugins/reading-plan",
            get(reading_plan::get).put(reading_plan::toggle),
        )
        .route("/reading-plan", put(reading_plan::save))
        .route("/stats/daily", get(reading::daily))
        .route("/stats/books", get(reading::books))
        .route("/stats/goal", get(stats::get).put(stats::set))
        .route("/stats", delete(stats::clear))
        .route("/sync/pull", post(sync::pull))
        .route("/sync/push", post(sync::push))
        .layer(DefaultBodyLimit::max(2 * 1024 * 1024))
}
