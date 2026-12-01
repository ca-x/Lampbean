use axum::{
    Json, Router,
    extract::State,
    http::{HeaderValue, header},
    routing::get,
};
use rd_plugins::{BUILT_INS, Plugin};
use rd_store::{ScopedUser, Store};
use serde_json::{Value, json};
use tower_http::set_header::SetResponseHeaderLayer;

pub(super) fn router() -> Router<Store> {
    Router::new()
        .route("/plugins", get(index))
        .layer(SetResponseHeaderLayer::overriding(
            header::CACHE_CONTROL,
            HeaderValue::from_static("private, no-store"),
        ))
}

async fn index(ScopedUser(user): ScopedUser, State(store): State<Store>) -> Json<Vec<Value>> {
    let access = crate::device_send::access(&store, &user);
    let providers = rd_remote::providers();
    let plugins = BUILT_INS
        .iter()
        .map(|p| p as &dyn Plugin)
        .chain(providers.iter().map(|p| p as &dyn Plugin));
    Json(
        plugins
            .map(|p| {
                json!({
                    "id": p.descriptor().id,
                    "capability": p.descriptor().capability,
                    "scope": p.descriptor().scope,
                    "available": p.available(access),
                })
            })
            .collect(),
    )
}
