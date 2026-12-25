//! OAuth 2.0 authorization code flow with PKCE (S256) and a loopback redirect, plus token
//! refresh and revocation.

use std::collections::HashMap;
use std::net::Ipv4Addr;
use std::time::Duration;

use base64::engine::general_purpose::URL_SAFE_NO_PAD;
use base64::Engine;
use rand::RngCore;
use serde::Deserialize;
use sha2::{Digest, Sha256};
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::{TcpListener, TcpStream};
use tokio::sync::oneshot;
use url::Url;

use crate::config::OAuthClient;
use crate::error::{BackendError, ErrorCode, Result};
use crate::models::Provider;

const GOOGLE_AUTH_URL: &str = "https://accounts.google.com/o/oauth2/v2/auth";
const GOOGLE_TOKEN_URL: &str = "https://oauth2.googleapis.com/token";
const GOOGLE_REVOKE_URL: &str = "https://oauth2.googleapis.com/revoke";
const GOOGLE_SCOPES: &str = "openid email profile https://www.googleapis.com/auth/calendar";
const MICROSOFT_SCOPES: &str = "offline_access openid profile email User.Read Calendars.ReadWrite";

/// How long we wait for the browser to come back.
const LOGIN_TIMEOUT: Duration = Duration::from_secs(5 * 60);
/// Per-connection limit for the loopback server, so a stalled client cannot block it.
const REQUEST_TIMEOUT: Duration = Duration::from_secs(10);
const MAX_REQUEST_BYTES: usize = 16 * 1024;

/// Tokens returned by a token endpoint.
#[derive(Debug, Clone, Deserialize)]
pub struct TokenSet {
    pub access_token: String,
    /// Lifetime of the access token in seconds.
    #[serde(default = "default_expires_in")]
    pub expires_in: u64,
    #[serde(default)]
    pub refresh_token: Option<String>,
}

fn default_expires_in() -> u64 {
    3600
}

/// Who signed in.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Identity {
    pub email: String,
    pub display_name: Option<String>,
}

impl OAuthClient {
    pub fn provider(&self) -> Provider {
        match self {
            OAuthClient::Google { .. } => Provider::Google,
            OAuthClient::Microsoft { .. } => Provider::Outlook,
        }
    }

    fn client_id(&self) -> &str {
        match self {
            OAuthClient::Google { client_id, .. } | OAuthClient::Microsoft { client_id, .. } => {
                client_id
            }
        }
    }

    fn authorize_endpoint(&self) -> String {
        match self {
            OAuthClient::Google { .. } => GOOGLE_AUTH_URL.to_string(),
            OAuthClient::Microsoft { tenant, .. } => {
                format!("https://login.microsoftonline.com/{tenant}/oauth2/v2.0/authorize")
            }
        }
    }

    fn token_endpoint(&self) -> String {
        match self {
            OAuthClient::Google { .. } => GOOGLE_TOKEN_URL.to_string(),
            OAuthClient::Microsoft { tenant, .. } => {
                format!("https://login.microsoftonline.com/{tenant}/oauth2/v2.0/token")
            }
        }
    }

    fn scopes(&self) -> &'static str {
        match self {
            OAuthClient::Google { .. } => GOOGLE_SCOPES,
            OAuthClient::Microsoft { .. } => MICROSOFT_SCOPES,
        }
    }

    /// Google expects the IP literal, Microsoft only allows arbitrary ports for `localhost`.
    fn redirect_uri(&self, port: u16) -> String {
        match self {
            OAuthClient::Google { .. } => format!("http://127.0.0.1:{port}"),
            OAuthClient::Microsoft { .. } => format!("http://localhost:{port}"),
        }
    }

    /// Adds the client credentials (and Microsoft's scope) to a token request.
    fn token_params<'a>(&'a self, params: &mut Vec<(&'static str, &'a str)>) {
        params.push(("client_id", self.client_id()));
        match self {
            OAuthClient::Google { client_secret, .. } => {
                params.push(("client_secret", client_secret))
            }
            OAuthClient::Microsoft { .. } => params.push(("scope", MICROSOFT_SCOPES)),
        }
    }
}

fn random_token(bytes: usize) -> String {
    let mut buf = vec![0u8; bytes];
    rand::rng().fill_bytes(&mut buf);
    URL_SAFE_NO_PAD.encode(buf)
}

fn pkce_challenge(verifier: &str) -> String {
    URL_SAFE_NO_PAD.encode(Sha256::digest(verifier.as_bytes()))
}

fn authorization_url(
    client: &OAuthClient,
    redirect_uri: &str,
    challenge: &str,
    state: &str,
    login_hint: Option<&str>,
) -> Result<Url> {
    let mut url = Url::parse(&client.authorize_endpoint())
        .map_err(|_| BackendError::internal("Ungültige Anmeldeadresse."))?;
    {
        let mut query = url.query_pairs_mut();
        query
            .append_pair("client_id", client.client_id())
            .append_pair("response_type", "code")
            .append_pair("redirect_uri", redirect_uri)
            .append_pair("scope", client.scopes())
            .append_pair("state", state)
            .append_pair("code_challenge", challenge)
            .append_pair("code_challenge_method", "S256");
        match client {
            OAuthClient::Google { .. } => {
                // `consent` guarantees a refresh token; without a hint let the user pick the account.
                let prompt = if login_hint.is_some() {
                    "consent"
                } else {
                    "select_account consent"
                };
                query
                    .append_pair("access_type", "offline")
                    .append_pair("prompt", prompt);
            }
            OAuthClient::Microsoft { .. } => {
                query.append_pair("response_mode", "query");
                if login_hint.is_none() {
                    query.append_pair("prompt", "select_account");
                }
            }
        }
        if let Some(hint) = login_hint {
            query.append_pair("login_hint", hint);
        }
    }
    Ok(url)
}

/// Runs the interactive login: opens the browser via `open_browser`, waits for the loopback
/// redirect (5 min, abortable through `cancel`) and exchanges the code for tokens.
pub async fn authorize(
    http: &reqwest::Client,
    client: &OAuthClient,
    login_hint: Option<&str>,
    open_browser: impl FnOnce(&str) -> Result<()>,
    cancel: oneshot::Receiver<()>,
) -> Result<TokenSet> {
    let listener = TcpListener::bind((Ipv4Addr::LOCALHOST, 0))
        .await
        .map_err(|e| {
            BackendError::internal(format!("Lokaler Anmeldeserver nicht verfügbar: {e}"))
        })?;
    let port = listener
        .local_addr()
        .map_err(|e| BackendError::internal(format!("Lokaler Anmeldeserver nicht verfügbar: {e}")))?
        .port();
    let redirect_uri = client.redirect_uri(port);
    let verifier = random_token(64);
    let state = random_token(32);
    let url = authorization_url(
        client,
        &redirect_uri,
        &pkce_challenge(&verifier),
        &state,
        login_hint,
    )?;
    open_browser(url.as_str())?;

    let code = tokio::select! {
        result = tokio::time::timeout(LOGIN_TIMEOUT, receive_code(&listener, &state)) => {
            result.map_err(|_| BackendError::new(
                ErrorCode::Timeout,
                "Die Anmeldung hat zu lange gedauert. Bitte versuche es erneut.",
            ))??
        }
        // Fires on `cancel_connect` and when a newer login replaces this one.
        _ = cancel => return Err(BackendError::cancelled()),
    };
    drop(listener);

    let mut params = vec![
        ("grant_type", "authorization_code"),
        ("code", code.as_str()),
        ("redirect_uri", redirect_uri.as_str()),
        ("code_verifier", verifier.as_str()),
    ];
    client.token_params(&mut params);
    request_tokens(http, client, &params, |error, description| {
        BackendError::auth_failed(failure_message(client.provider(), error, description))
    })
    .await
}

/// Exchanges a refresh token for a new access token. An invalid refresh token yields
/// `auth_expired`.
pub async fn refresh(
    http: &reqwest::Client,
    client: &OAuthClient,
    refresh_token: &str,
) -> Result<TokenSet> {
    let mut params = vec![
        ("grant_type", "refresh_token"),
        ("refresh_token", refresh_token),
    ];
    client.token_params(&mut params);
    request_tokens(http, client, &params, |error, description| {
        if matches!(
            error,
            "invalid_grant" | "interaction_required" | "unauthorized_client"
        ) {
            BackendError::auth_expired(client.provider())
        } else {
            BackendError::auth_failed(failure_message(client.provider(), error, description))
        }
    })
    .await
}

/// Best-effort revocation of a Google token; failures are ignored.
pub async fn revoke_google(http: &reqwest::Client, token: &str) {
    let _ = http
        .post(GOOGLE_REVOKE_URL)
        .form(&[("token", token)])
        .timeout(Duration::from_secs(10))
        .send()
        .await;
}

#[derive(Debug, Default, Deserialize)]
struct TokenError {
    #[serde(default)]
    error: String,
    #[serde(default)]
    error_description: Option<String>,
}

async fn request_tokens(
    http: &reqwest::Client,
    client: &OAuthClient,
    params: &[(&str, &str)],
    on_rejected: impl FnOnce(&str, Option<&str>) -> BackendError,
) -> Result<TokenSet> {
    let response = http
        .post(client.token_endpoint())
        .form(params)
        .send()
        .await?;
    let status = response.status();
    let body = response.bytes().await?;
    if status.is_success() {
        return serde_json::from_slice(&body).map_err(|_| {
            BackendError::auth_failed(format!(
                "Unerwartete Antwort vom Anmeldedienst ({}).",
                client.provider().label()
            ))
        });
    }
    let error: TokenError = serde_json::from_slice(&body).unwrap_or_default();
    if error.error.is_empty() {
        return Err(BackendError::api(format!(
            "Der Anmeldedienst von {} antwortet nicht wie erwartet (HTTP {}).",
            client.provider().label(),
            status.as_u16()
        )));
    }
    Err(on_rejected(
        &error.error,
        error.error_description.as_deref(),
    ))
}

fn failure_message(provider: Provider, error: &str, description: Option<&str>) -> String {
    // Microsoft descriptions carry trace ids on further lines; the first line is enough.
    let detail = description
        .and_then(|d| d.lines().next())
        .map(str::trim)
        .filter(|d| !d.is_empty())
        .unwrap_or(error);
    let detail: String = detail.chars().take(240).collect();
    format!(
        "Die Anmeldung bei {} ist fehlgeschlagen: {detail}",
        provider.label()
    )
}

/// Outcome of one request to the loopback server.
#[derive(Debug, PartialEq, Eq)]
enum Callback {
    /// Unrelated request (e.g. `/favicon.ico`); keep waiting.
    Ignore,
    Code(String),
    Failed(BackendError),
}

fn parse_callback(target: &str, expected_state: &str) -> Callback {
    let Ok(url) = Url::parse("http://localhost/").and_then(|base| base.join(target)) else {
        return Callback::Ignore;
    };
    if url.path() != "/" {
        return Callback::Ignore;
    }
    let params: HashMap<String, String> = url.query_pairs().into_owned().collect();
    if !params.contains_key("code") && !params.contains_key("error") {
        return Callback::Ignore;
    }
    if params.get("state").map(String::as_str) != Some(expected_state) {
        return Callback::Failed(BackendError::auth_failed(
            "Die Antwort des Anmeldedienstes war ungültig. Bitte versuche es erneut.",
        ));
    }
    match (params.get("code"), params.get("error")) {
        (_, Some(error)) if error == "access_denied" => Callback::Failed(BackendError::cancelled()),
        (_, Some(error)) => {
            let detail = params.get("error_description").unwrap_or(error);
            Callback::Failed(BackendError::auth_failed(format!(
                "Die Anmeldung ist fehlgeschlagen: {detail}"
            )))
        }
        (Some(code), None) => Callback::Code(code.clone()),
        (None, None) => Callback::Ignore,
    }
}

/// Serves the loopback redirect until a callback with a code or an error arrives.
async fn receive_code(listener: &TcpListener, expected_state: &str) -> Result<String> {
    loop {
        let Ok((mut stream, _)) = listener.accept().await else {
            continue;
        };
        let target =
            match tokio::time::timeout(REQUEST_TIMEOUT, read_request_target(&mut stream)).await {
                Ok(Some(target)) => target,
                _ => continue,
            };
        match parse_callback(&target, expected_state) {
            Callback::Ignore => respond(&mut stream, "404 Not Found", "").await,
            Callback::Code(code) => {
                respond(&mut stream, "200 OK", &result_page(Page::Connected)).await;
                return Ok(code);
            }
            Callback::Failed(err) => {
                let page = if err.code == ErrorCode::Cancelled {
                    Page::Cancelled
                } else {
                    Page::Failed
                };
                respond(&mut stream, "200 OK", &result_page(page)).await;
                return Err(err);
            }
        }
    }
}

/// Reads the request head and returns the request target of a `GET`.
async fn read_request_target(stream: &mut TcpStream) -> Option<String> {
    let mut buf = Vec::with_capacity(1024);
    let mut chunk = [0u8; 1024];
    while !buf.windows(4).any(|w| w == b"\r\n\r\n") {
        let n = stream.read(&mut chunk).await.ok()?;
        if n == 0 || buf.len() + n > MAX_REQUEST_BYTES {
            break;
        }
        buf.extend_from_slice(&chunk[..n]);
    }
    let head = String::from_utf8_lossy(&buf);
    let mut parts = head.lines().next()?.split_whitespace();
    match (parts.next(), parts.next()) {
        (Some("GET"), Some(target)) => Some(target.to_string()),
        _ => None,
    }
}

async fn respond(stream: &mut TcpStream, status: &str, body: &str) {
    let response = format!(
        "HTTP/1.1 {status}\r\nContent-Type: text/html; charset=utf-8\r\nContent-Length: {}\r\n\
         Cache-Control: no-store\r\nConnection: close\r\n\r\n{body}",
        body.len()
    );
    let _ = stream.write_all(response.as_bytes()).await;
    let _ = stream.shutdown().await;
}

#[derive(Debug, Clone, Copy)]
enum Page {
    Connected,
    Cancelled,
    Failed,
}

fn result_page(page: Page) -> String {
    let (icon, accent, title, text) = match page {
        Page::Connected => (
            "✓",
            "#2e7d32",
            "Camori ist verbunden.",
            "Du kannst dieses Fenster schließen.",
        ),
        Page::Cancelled => (
            "✕",
            "#b3261e",
            "Die Anmeldung wurde abgebrochen.",
            "Du kannst dieses Fenster schließen.",
        ),
        Page::Failed => (
            "!",
            "#b3261e",
            "Die Anmeldung ist fehlgeschlagen.",
            "Du kannst dieses Fenster schließen und es in Camori erneut versuchen.",
        ),
    };
    format!(
        r#"<!doctype html>
<html lang="de">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Camori</title>
<style>
  :root {{ color-scheme: light dark; }}
  body {{ margin: 0; min-height: 100vh; display: grid; place-items: center;
         font-family: system-ui, -apple-system, "Segoe UI", Roboto, sans-serif;
         background: #f4f4f6; color: #1c1b1f; }}
  main {{ text-align: center; padding: 40px 48px; border-radius: 24px; background: #fff;
          box-shadow: 0 4px 24px rgba(0, 0, 0, .08); max-width: 360px; }}
  .icon {{ width: 56px; height: 56px; margin: 0 auto 16px; border-radius: 50%; display: grid;
           place-items: center; font-size: 28px; color: #fff; background: {accent}; }}
  h1 {{ font-size: 20px; margin: 0 0 8px; }}
  p {{ margin: 0; opacity: .75; line-height: 1.5; }}
  @media (prefers-color-scheme: dark) {{
    body {{ background: #141218; color: #e6e1e5; }}
    main {{ background: #211f26; box-shadow: none; }}
  }}
</style>
</head>
<body>
<main>
  <div class="icon">{icon}</div>
  <h1>{title}</h1>
  <p>{text}</p>
</main>
</body>
</html>
"#
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    fn google() -> OAuthClient {
        OAuthClient::Google {
            client_id: "gid".into(),
            client_secret: "gsecret".into(),
        }
    }

    fn microsoft() -> OAuthClient {
        OAuthClient::Microsoft {
            client_id: "mid".into(),
            tenant: "organizations".into(),
        }
    }

    fn query(url: &Url) -> HashMap<String, String> {
        url.query_pairs().into_owned().collect()
    }

    #[test]
    fn pkce_matches_rfc7636_example() {
        assert_eq!(
            pkce_challenge("dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk"),
            "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM"
        );
        let verifier = random_token(64);
        assert!((43..=128).contains(&verifier.len()));
    }

    #[test]
    fn builds_google_authorization_url() {
        let url =
            authorization_url(&google(), "http://127.0.0.1:4711", "chal", "st", None).unwrap();
        assert!(url.as_str().starts_with(GOOGLE_AUTH_URL));
        let q = query(&url);
        assert_eq!(q["client_id"], "gid");
        assert_eq!(q["redirect_uri"], "http://127.0.0.1:4711");
        assert_eq!(q["scope"], GOOGLE_SCOPES);
        assert_eq!(q["code_challenge_method"], "S256");
        assert_eq!(q["access_type"], "offline");
        assert_eq!(q["prompt"], "select_account consent");
        assert!(!q.contains_key("client_secret"));

        let url =
            authorization_url(&google(), "http://127.0.0.1:1", "c", "s", Some("a@b.de")).unwrap();
        let q = query(&url);
        assert_eq!(q["prompt"], "consent");
        assert_eq!(q["login_hint"], "a@b.de");
    }

    #[test]
    fn builds_microsoft_authorization_url() {
        let client = microsoft();
        assert_eq!(client.redirect_uri(5000), "http://localhost:5000");
        let url = authorization_url(&client, "http://localhost:5000", "c", "s", None).unwrap();
        assert!(url
            .as_str()
            .starts_with("https://login.microsoftonline.com/organizations/oauth2/v2.0/authorize?"));
        let q = query(&url);
        assert_eq!(q["scope"], MICROSOFT_SCOPES);
        assert_eq!(q["response_mode"], "query");
        assert_eq!(q["prompt"], "select_account");
        assert_eq!(
            client.token_endpoint(),
            "https://login.microsoftonline.com/organizations/oauth2/v2.0/token"
        );
    }

    #[test]
    fn token_params_include_client_credentials() {
        let client = google();
        let mut params = vec![];
        client.token_params(&mut params);
        assert_eq!(params, [("client_id", "gid"), ("client_secret", "gsecret")]);
        let client = microsoft();
        let mut params = vec![];
        client.token_params(&mut params);
        assert_eq!(params, [("client_id", "mid"), ("scope", MICROSOFT_SCOPES)]);
    }

    #[test]
    fn parses_callbacks() {
        assert_eq!(parse_callback("/favicon.ico", "s"), Callback::Ignore);
        assert_eq!(parse_callback("/", "s"), Callback::Ignore);
        assert_eq!(
            parse_callback("/?code=4%2F0Ab&state=s&scope=email", "s"),
            Callback::Code("4/0Ab".into())
        );
        assert_eq!(
            parse_callback("/?error=access_denied&state=s", "s"),
            Callback::Failed(BackendError::cancelled())
        );
        let Callback::Failed(err) = parse_callback("/?code=x&state=other", "s") else {
            panic!("state mismatch must fail");
        };
        assert_eq!(err.code, ErrorCode::AuthFailed);
        let Callback::Failed(err) = parse_callback(
            "/?error=invalid_scope&error_description=Bad+scope&state=s",
            "s",
        ) else {
            panic!("provider error must fail");
        };
        assert!(err.message.ends_with("Bad scope"));
    }

    #[test]
    fn failure_message_uses_first_description_line() {
        let msg = failure_message(
            Provider::Outlook,
            "invalid_client",
            Some("AADSTS7000218: The request body must contain client_secret.\r\nTrace ID: 1"),
        );
        assert_eq!(
            msg,
            "Die Anmeldung bei Outlook ist fehlgeschlagen: AADSTS7000218: The request body must contain client_secret."
        );
    }

    #[tokio::test]
    async fn loopback_server_returns_code_and_ignores_noise() {
        let listener = TcpListener::bind((Ipv4Addr::LOCALHOST, 0)).await.unwrap();
        let port = listener.local_addr().unwrap().port();
        let browser = async move {
            let send = |path: &'static str| async move {
                let mut stream = TcpStream::connect((Ipv4Addr::LOCALHOST, port))
                    .await
                    .unwrap();
                let request = format!("GET {path} HTTP/1.1\r\nHost: 127.0.0.1\r\n\r\n");
                stream.write_all(request.as_bytes()).await.unwrap();
                let mut response = String::new();
                stream.read_to_string(&mut response).await.unwrap();
                response
            };
            let favicon = send("/favicon.ico").await;
            assert!(favicon.starts_with("HTTP/1.1 404"));
            send("/?state=xyz&code=abc").await
        };
        let (code, page) = tokio::join!(receive_code(&listener, "xyz"), browser);
        assert_eq!(code.unwrap(), "abc");
        assert!(page.starts_with("HTTP/1.1 200 OK"));
        assert!(page.contains("Camori ist verbunden."));
    }
}
