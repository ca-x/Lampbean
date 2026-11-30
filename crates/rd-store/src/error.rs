use std::{
    fmt,
    sync::atomic::{AtomicU64, Ordering},
};

use axum::{
    Json,
    http::StatusCode,
    response::{IntoResponse, Response},
};
use serde_json::json;

/// An HTTP error with a stable machine-readable code.
#[derive(Clone, Debug)]
pub struct ApiError {
    pub status: StatusCode,
    pub code: &'static str,
    message: String,
}

impl ApiError {
    pub(crate) fn new(status: StatusCode, code: &'static str, message: impl Into<String>) -> Self {
        Self {
            status,
            code,
            message: message.into(),
        }
    }
    pub fn bad(message: &str) -> Self {
        Self::new(StatusCode::BAD_REQUEST, "bad_request", message)
    }
    pub fn forbidden() -> Self {
        Self::new(StatusCode::FORBIDDEN, "forbidden", "permission denied")
    }
    pub fn unauthorized() -> Self {
        Self::new(
            StatusCode::UNAUTHORIZED,
            "unauthorized",
            "authentication required",
        )
    }
    pub fn missing() -> Self {
        Self::new(StatusCode::NOT_FOUND, "not_found", "resource not found")
    }
    pub fn internal(error: impl fmt::Display) -> Self {
        Self::new(
            StatusCode::INTERNAL_SERVER_ERROR,
            "internal",
            error.to_string(),
        )
    }
    pub(crate) fn conflict(message: &str) -> Self {
        Self::new(StatusCode::CONFLICT, "conflict", message)
    }
}

impl fmt::Display for ApiError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(f, "{}: {}", self.code, self.message)
    }
}
impl std::error::Error for ApiError {}

static SQLITE_BUSY_TOTAL: AtomicU64 = AtomicU64::new(0);

/// Number of SQLite BUSY results observed by this process, including extended BUSY codes.
/// Waits that SQLite resolves internally before returning are not reported by the driver.
pub fn sqlite_busy_total() -> u64 {
    SQLITE_BUSY_TOTAL.load(Ordering::Relaxed)
}

pub(crate) fn sqlite_code(error: &sqlx::Error) -> Option<i32> {
    error
        .as_database_error()?
        .code()?
        .parse::<i32>()
        .ok()
        .map(|v| v & 0xff)
}

/// Record an SQLx failure handled outside the usual API error conversions, such as a retried operation.
pub fn observe_sqlite_error(error: &sqlx::Error) {
    if sqlite_code(error) == Some(5) {
        SQLITE_BUSY_TOTAL.fetch_add(1, Ordering::Relaxed);
    }
}

impl From<sea_orm::DbErr> for ApiError {
    fn from(error: sea_orm::DbErr) -> Self {
        use sea_orm::{DbErr, RuntimeErr};
        if let DbErr::Conn(RuntimeErr::SqlxError(ref e))
        | DbErr::Exec(RuntimeErr::SqlxError(ref e))
        | DbErr::Query(RuntimeErr::SqlxError(ref e)) = error
        {
            observe_sqlite_error(e);
        }
        if matches!(
            error.sql_err(),
            Some(sea_orm::SqlErr::UniqueConstraintViolation(_))
        ) {
            return Self::conflict("record already exists");
        }
        match error {
            sea_orm::DbErr::RecordNotFound(_) => Self::missing(),
            error => Self::internal(error),
        }
    }
}

impl From<axum::extract::rejection::JsonRejection> for ApiError {
    fn from(error: axum::extract::rejection::JsonRejection) -> Self {
        Self::new(error.status(), "invalid_json", error.body_text())
    }
}

impl From<sqlx::Error> for ApiError {
    fn from(value: sqlx::Error) -> Self {
        observe_sqlite_error(&value);
        match value {
            sqlx::Error::RowNotFound => Self::missing(),
            sqlx::Error::Database(ref db) if db.is_unique_violation() => {
                Self::conflict("record already exists")
            }
            error => Self::internal(error),
        }
    }
}

impl IntoResponse for ApiError {
    fn into_response(self) -> Response {
        let message = if self.status.is_server_error() {
            "storage request failed"
        } else {
            &self.message
        };
        (
            self.status,
            Json(json!({"code":self.code,"message":message})),
        )
            .into_response()
    }
}
