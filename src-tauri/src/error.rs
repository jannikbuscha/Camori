//! The single error type returned by every Tauri command.

use serde::Serialize;

use crate::models::Provider;

/// Machine readable error category, mirrored by `BackendErrorCode` in the frontend.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum ErrorCode {
    NotConfigured,
    Cancelled,
    Timeout,
    AuthFailed,
    /// The refresh token is no longer valid; the user has to reconnect the account.
    AuthExpired,
    NotFound,
    Network,
    Api,
    Storage,
    Internal,
}

/// Serialized as `{ "code": "...", "message": "..." }`; `message` is short, German and user-facing.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, thiserror::Error)]
#[error("{message}")]
pub struct BackendError {
    pub code: ErrorCode,
    pub message: String,
}

pub type Result<T, E = BackendError> = std::result::Result<T, E>;

impl BackendError {
    pub fn new(code: ErrorCode, message: impl Into<String>) -> Self {
        Self {
            code,
            message: message.into(),
        }
    }

    pub fn cancelled() -> Self {
        Self::new(ErrorCode::Cancelled, "Die Anmeldung wurde abgebrochen.")
    }

    pub fn auth_failed(message: impl Into<String>) -> Self {
        Self::new(ErrorCode::AuthFailed, message)
    }

    /// The stored login is no longer accepted; the account has to be reconnected.
    pub fn auth_expired(provider: Provider) -> Self {
        Self::new(
            ErrorCode::AuthExpired,
            format!(
                "Die Anmeldung bei {} ist abgelaufen. Bitte verbinde das Konto erneut.",
                provider.label()
            ),
        )
    }

    pub fn api(message: impl Into<String>) -> Self {
        Self::new(ErrorCode::Api, message)
    }

    pub fn storage(context: &str, err: impl std::fmt::Display) -> Self {
        Self::new(ErrorCode::Storage, format!("{context}: {err}"))
    }

    pub fn internal(message: impl Into<String>) -> Self {
        Self::new(ErrorCode::Internal, message)
    }

    pub fn invalid_input(detail: impl std::fmt::Display) -> Self {
        Self::internal(format!("Ungültige Termindaten: {detail}"))
    }
}

impl From<reqwest::Error> for BackendError {
    fn from(err: reqwest::Error) -> Self {
        let message = if err.is_timeout() {
            "Zeitüberschreitung bei der Verbindung. Bitte prüfe deine Internetverbindung."
        } else if err.is_decode() {
            "Unerwartete Antwort vom Server."
        } else {
            "Keine Verbindung zum Server. Bitte prüfe deine Internetverbindung."
        };
        let code = if err.is_decode() {
            ErrorCode::Api
        } else {
            ErrorCode::Network
        };
        Self::new(code, message)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn serializes_to_frontend_shape() {
        let err = BackendError::new(ErrorCode::AuthExpired, "abgelaufen");
        let json = serde_json::to_value(&err).unwrap();
        assert_eq!(
            json,
            serde_json::json!({ "code": "auth_expired", "message": "abgelaufen" })
        );
        assert_eq!(
            serde_json::to_value(ErrorCode::NotConfigured).unwrap(),
            "not_configured"
        );
    }
}
