//! Authenticated requests against the provider APIs: bearer token, one retry after HTTP 401
//! and mapping of error responses to [`BackendError`].

use reqwest::{RequestBuilder, Response, StatusCode};
use serde::de::DeserializeOwned;
use serde_json::Value;

use crate::config::OAuthClient;
use crate::error::{BackendError, ErrorCode, Result};
use crate::models::{Account, Provider};
use crate::tokens::TokenStore;

/// Request context for one account.
pub struct ApiClient<'a> {
    http: &'a reqwest::Client,
    tokens: &'a TokenStore,
    client: OAuthClient,
    pub account: Account,
}

impl<'a> ApiClient<'a> {
    pub fn new(
        http: &'a reqwest::Client,
        tokens: &'a TokenStore,
        client: OAuthClient,
        account: Account,
    ) -> Self {
        Self {
            http,
            tokens,
            client,
            account,
        }
    }

    pub fn http(&self) -> &reqwest::Client {
        self.http
    }

    /// Sends the request built by `build` with a bearer token. On HTTP 401 the token is
    /// refreshed and the request is sent once more. The status is not checked.
    pub async fn send_unchecked(&self, build: impl Fn() -> RequestBuilder) -> Result<Response> {
        let id = &self.account.id;
        let token = self
            .tokens
            .access_token(self.http, &self.client, id, None)
            .await?;
        let response = build().bearer_auth(&token).send().await?;
        if response.status() != StatusCode::UNAUTHORIZED {
            return Ok(response);
        }
        let token = self
            .tokens
            .access_token(self.http, &self.client, id, Some(&token))
            .await?;
        Ok(build().bearer_auth(&token).send().await?)
    }

    /// Like [`Self::send_unchecked`], but maps error statuses to [`BackendError`].
    pub async fn send(&self, build: impl Fn() -> RequestBuilder) -> Result<Response> {
        let response = self.send_unchecked(build).await?;
        check(self.account.provider, response).await
    }

    /// Sends the request and decodes the JSON response.
    pub async fn json<T: DeserializeOwned>(&self, build: impl Fn() -> RequestBuilder) -> Result<T> {
        let response = self.send(build).await?;
        decode(self.account.provider, response).await
    }
}

/// Passes successful responses through and turns error responses into [`BackendError`]s.
pub async fn check(provider: Provider, response: Response) -> Result<Response> {
    let status = response.status();
    if status.is_success() {
        return Ok(response);
    }
    let body = response.text().await.unwrap_or_default();
    Err(status_error(provider, status, &body))
}

pub async fn decode<T: DeserializeOwned>(provider: Provider, response: Response) -> Result<T> {
    let body = response.bytes().await?;
    serde_json::from_slice(&body).map_err(|_| unexpected_response(provider))
}

pub fn unexpected_response(provider: Provider) -> BackendError {
    BackendError::api(format!("Unerwartete Antwort von {}.", provider.label()))
}

fn status_error(provider: Provider, status: StatusCode, body: &str) -> BackendError {
    let name = provider.label();
    let detail = provider_message(body);
    match status {
        StatusCode::UNAUTHORIZED => BackendError::auth_expired(provider),
        StatusCode::NOT_FOUND | StatusCode::GONE => BackendError::new(
            ErrorCode::NotFound,
            format!(
                "Der Eintrag wurde bei {name} nicht gefunden. Möglicherweise wurde er gelöscht."
            ),
        ),
        StatusCode::FORBIDDEN => BackendError::api(format!(
            "{name} verweigert den Zugriff: {}",
            detail.as_deref().unwrap_or("keine Berechtigung")
        )),
        StatusCode::TOO_MANY_REQUESTS => BackendError::api(format!(
            "{name} meldet zu viele Anfragen. Bitte versuche es gleich noch einmal."
        )),
        s if s.is_server_error() => BackendError::api(format!(
            "{name} ist gerade nicht erreichbar (HTTP {}). Bitte versuche es später erneut.",
            s.as_u16()
        )),
        s => BackendError::api(format!(
            "{name} meldet einen Fehler: {}",
            detail.unwrap_or_else(|| format!("HTTP {}", s.as_u16()))
        )),
    }
}

/// Extracts the error text of Google (`error.message`), Graph (`error.message`) or OAuth
/// (`error_description`) error bodies.
fn provider_message(body: &str) -> Option<String> {
    let json: Value = serde_json::from_str(body).ok()?;
    json.pointer("/error/message")
        .or_else(|| json.get("error_description"))
        .or_else(|| json.get("error"))
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|m| !m.is_empty())
        .map(str::to_string)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn maps_statuses() {
        let google_403 =
            r#"{"error":{"code":403,"message":"Insufficient Permission","errors":[]}}"#;
        let err = status_error(Provider::Google, StatusCode::FORBIDDEN, google_403);
        assert_eq!(err.code, ErrorCode::Api);
        assert_eq!(
            err.message,
            "Google verweigert den Zugriff: Insufficient Permission"
        );

        let graph_404 = r#"{"error":{"code":"ErrorItemNotFound","message":"The specified object was not found in the store."}}"#;
        let err = status_error(Provider::Outlook, StatusCode::NOT_FOUND, graph_404);
        assert_eq!(err.code, ErrorCode::NotFound);

        assert_eq!(
            status_error(Provider::Google, StatusCode::GONE, "").code,
            ErrorCode::NotFound
        );
        assert_eq!(
            status_error(Provider::Outlook, StatusCode::UNAUTHORIZED, "").code,
            ErrorCode::AuthExpired
        );

        let err = status_error(Provider::Outlook, StatusCode::BAD_REQUEST, "<html>");
        assert_eq!(err.message, "Outlook meldet einen Fehler: HTTP 400");
        let err = status_error(
            Provider::Google,
            StatusCode::BAD_REQUEST,
            r#"{"error":{"message":"Invalid time zone definition for start time."}}"#,
        );
        assert_eq!(
            err.message,
            "Google meldet einen Fehler: Invalid time zone definition for start time."
        );
        assert!(status_error(Provider::Google, StatusCode::BAD_GATEWAY, "")
            .message
            .contains("HTTP 502"));
    }
}
