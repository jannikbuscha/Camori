//! Shared application state managed by Tauri.

use std::path::PathBuf;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Mutex;
use std::time::Duration;

use tokio::sync::oneshot;

use crate::accounts::AccountStore;
use crate::api::ApiClient;
use crate::config::{self, OAuthConfig};
use crate::error::Result;
use crate::models::{OAuthSettings, OAuthSettingsView};
use crate::tokens::TokenStore;

pub struct AppState {
    pub http: reqwest::Client,
    pub accounts: AccountStore,
    pub tokens: TokenStore,
    config_dir: PathBuf,
    /// Cancels the pending interactive login (at most one at a time).
    pending_login: Mutex<Option<(u64, oneshot::Sender<()>)>>,
    login_ids: AtomicU64,
}

impl AppState {
    pub fn new(
        config_dir: PathBuf,
        data_dir: PathBuf,
    ) -> std::result::Result<Self, reqwest::Error> {
        let http = reqwest::Client::builder()
            .user_agent(concat!("Camori/", env!("CARGO_PKG_VERSION")))
            .connect_timeout(Duration::from_secs(15))
            .timeout(Duration::from_secs(60))
            .build()?;
        Ok(Self {
            http,
            accounts: AccountStore::new(data_dir.clone()),
            tokens: TokenStore::new(data_dir),
            config_dir,
            pending_login: Mutex::new(None),
            login_ids: AtomicU64::new(0),
        })
    }

    /// Reads the OAuth configuration fresh, so an edited `oauth.json` applies without restart.
    pub fn oauth_config(&self) -> Result<OAuthConfig> {
        OAuthConfig::load(&self.config_dir)
    }

    /// OAuth credentials as shown on the settings page.
    pub fn oauth_settings(&self) -> Result<OAuthSettingsView> {
        config::settings_view(&self.config_dir)
    }

    /// Stores the OAuth credentials entered on the settings page.
    pub fn save_oauth_settings(&self, settings: &OAuthSettings) -> Result<OAuthSettingsView> {
        config::save_settings(&self.config_dir, settings)
    }

    /// Request context for a connected account.
    pub fn api(&self, account_id: &str) -> Result<ApiClient<'_>> {
        let account = self.accounts.get(account_id)?;
        let client = self.oauth_config()?.client(account.provider)?;
        Ok(ApiClient::new(&self.http, &self.tokens, client, account))
    }

    /// Registers a new interactive login. A login that is still pending gets cancelled
    /// (its sender is dropped). The returned guard unregisters the login when dropped.
    pub fn begin_login(&self) -> (LoginGuard<'_>, oneshot::Receiver<()>) {
        let id = self.login_ids.fetch_add(1, Ordering::Relaxed);
        let (sender, receiver) = oneshot::channel();
        *self.lock_pending() = Some((id, sender));
        (LoginGuard { state: self, id }, receiver)
    }

    pub fn cancel_login(&self) {
        if let Some((_, sender)) = self.lock_pending().take() {
            let _ = sender.send(());
        }
    }

    fn lock_pending(&self) -> std::sync::MutexGuard<'_, Option<(u64, oneshot::Sender<()>)>> {
        self.pending_login.lock().unwrap_or_else(|e| e.into_inner())
    }
}

pub struct LoginGuard<'a> {
    state: &'a AppState,
    id: u64,
}

impl Drop for LoginGuard<'_> {
    fn drop(&mut self) {
        let mut pending = self.state.lock_pending();
        if pending.as_ref().is_some_and(|(id, _)| *id == self.id) {
            *pending = None;
        }
    }
}
