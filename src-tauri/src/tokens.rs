//! Token handling: refresh tokens live in the OS keychain (with a private file as fallback),
//! access tokens are cached in memory and refreshed on demand.

use std::collections::{BTreeMap, HashMap};
use std::path::PathBuf;
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use crate::config::OAuthClient;
use crate::error::{BackendError, Result};
use crate::oauth::{self, TokenSet};
use crate::storage;

const KEYRING_SERVICE: &str = "de.camori.calendar";
const TOKENS_FILE: &str = "tokens.json";
/// Access tokens are refreshed this long before they expire.
const EXPIRY_SKEW: Duration = Duration::from_secs(60);

#[derive(Debug, Clone)]
struct AccessToken {
    value: String,
    expires_at: Instant,
}

impl AccessToken {
    fn new(tokens: &TokenSet) -> Self {
        Self {
            value: tokens.access_token.clone(),
            expires_at: Instant::now() + Duration::from_secs(tokens.expires_in),
        }
    }

    fn is_fresh(&self) -> bool {
        self.expires_at > Instant::now() + EXPIRY_SKEW
    }
}

/// One slot per account; the async mutex serializes refreshes of the same account.
type Session = Arc<tokio::sync::Mutex<Option<AccessToken>>>;

pub struct TokenStore {
    vault: Arc<Vault>,
    sessions: Mutex<HashMap<String, Session>>,
}

impl TokenStore {
    pub fn new(data_dir: PathBuf) -> Self {
        Self {
            vault: Arc::new(Vault {
                fallback_file: data_dir.join(TOKENS_FILE),
                file_lock: Mutex::new(()),
            }),
            sessions: Mutex::new(HashMap::new()),
        }
    }

    fn session(&self, account_id: &str) -> Session {
        let mut sessions = self.sessions.lock().unwrap_or_else(|e| e.into_inner());
        sessions.entry(account_id.to_string()).or_default().clone()
    }

    /// Returns a valid access token, refreshing it if necessary. Pass the token the provider
    /// just rejected (HTTP 401) as `rejected` to force a refresh unless another request has
    /// already replaced it.
    pub async fn access_token(
        &self,
        http: &reqwest::Client,
        client: &OAuthClient,
        account_id: &str,
        rejected: Option<&str>,
    ) -> Result<String> {
        let session = self.session(account_id);
        let mut cached = session.lock().await;
        if let Some(token) = cached.as_ref() {
            if token.is_fresh() && rejected != Some(token.value.as_str()) {
                return Ok(token.value.clone());
            }
        }
        let refresh_token = self
            .refresh_token(account_id)
            .await?
            .ok_or_else(|| BackendError::auth_expired(client.provider()))?;
        let tokens = oauth::refresh(http, client, &refresh_token).await?;
        // Microsoft rotates refresh tokens.
        if let Some(rotated) = tokens.refresh_token.as_deref() {
            if rotated != refresh_token {
                self.store_refresh_token(account_id, rotated).await?;
            }
        }
        let token = AccessToken::new(&tokens);
        let value = token.value.clone();
        *cached = Some(token);
        Ok(value)
    }

    /// Persists the result of an interactive login.
    pub async fn save_login(&self, account_id: &str, tokens: &TokenSet) -> Result<()> {
        let session = self.session(account_id);
        let mut cached = session.lock().await;
        if let Some(refresh_token) = tokens.refresh_token.as_deref() {
            self.store_refresh_token(account_id, refresh_token).await?;
        }
        *cached = Some(AccessToken::new(tokens));
        Ok(())
    }

    pub async fn refresh_token(&self, account_id: &str) -> Result<Option<String>> {
        self.blocking(account_id, |vault, id| vault.load(&id)).await
    }

    /// Deletes all tokens of an account.
    pub async fn forget(&self, account_id: &str) -> Result<()> {
        let session = self.session(account_id);
        *session.lock().await = None;
        self.sessions
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .remove(account_id);
        self.blocking(account_id, |vault, id| vault.delete(&id))
            .await
    }

    async fn store_refresh_token(&self, account_id: &str, token: &str) -> Result<()> {
        let token = token.to_string();
        self.blocking(account_id, move |vault, id| vault.store(&id, &token))
            .await
    }

    /// Keychain access can block (D-Bus, unlock prompts), so it runs off the async workers.
    async fn blocking<T: Send + 'static>(
        &self,
        account_id: &str,
        op: impl FnOnce(&Vault, String) -> Result<T> + Send + 'static,
    ) -> Result<T> {
        let vault = self.vault.clone();
        let id = account_id.to_string();
        tokio::task::spawn_blocking(move || op(&vault, id))
            .await
            .map_err(|e| BackendError::internal(format!("Tokenspeicher nicht verfügbar: {e}")))?
    }
}

/// Refresh token persistence: OS keychain first, `tokens.json` (mode 0600) if the keychain is
/// unavailable.
struct Vault {
    fallback_file: PathBuf,
    file_lock: Mutex<()>,
}

impl Vault {
    fn entry(account_id: &str) -> keyring::Result<keyring::Entry> {
        keyring::Entry::new(KEYRING_SERVICE, account_id)
    }

    fn load(&self, account_id: &str) -> Result<Option<String>> {
        // No entry, no keychain or an unreadable entry: fall back to the file.
        let from_keychain = Self::entry(account_id)
            .and_then(|e| e.get_secret())
            .ok()
            .and_then(|secret| String::from_utf8(secret).ok());
        if from_keychain.is_some() {
            return Ok(from_keychain);
        }
        let _guard = self.file_lock.lock().unwrap_or_else(|e| e.into_inner());
        let tokens: BTreeMap<String, String> = storage::read_json(&self.fallback_file)?;
        Ok(tokens.get(account_id).cloned())
    }

    fn store(&self, account_id: &str, token: &str) -> Result<()> {
        // Raw bytes instead of a password string: Windows' credential store limits blobs to
        // 2560 bytes and would store passwords as UTF-16; Microsoft refresh tokens are long.
        let in_keychain = Self::entry(account_id)
            .and_then(|e| e.set_secret(token.as_bytes()))
            .is_ok();
        self.update_file(|tokens| {
            if in_keychain {
                tokens.remove(account_id);
            } else {
                tokens.insert(account_id.to_string(), token.to_string());
            }
        })
    }

    fn delete(&self, account_id: &str) -> Result<()> {
        if let Ok(entry) = Self::entry(account_id) {
            let _ = entry.delete_credential();
        }
        self.update_file(|tokens| {
            tokens.remove(account_id);
        })
    }

    fn update_file(&self, change: impl FnOnce(&mut BTreeMap<String, String>)) -> Result<()> {
        let _guard = self.file_lock.lock().unwrap_or_else(|e| e.into_inner());
        let mut tokens: BTreeMap<String, String> = storage::read_json(&self.fallback_file)?;
        let before = tokens.clone();
        change(&mut tokens);
        if tokens == before {
            return Ok(());
        }
        if tokens.is_empty() {
            return std::fs::remove_file(&self.fallback_file)
                .or_else(|e| match e.kind() {
                    std::io::ErrorKind::NotFound => Ok(()),
                    _ => Err(e),
                })
                .map_err(|e| BackendError::storage("tokens.json konnte nicht gelöscht werden", e));
        }
        storage::write_json(&self.fallback_file, &tokens)
    }
}
