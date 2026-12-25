//! OAuth client configuration.
//!
//! Client credentials cannot be shipped with the app, so users register their own Google and
//! Microsoft apps. Each value is taken from (in this order) the environment at runtime,
//! `oauth.json` in the app config directory (written by the settings page), or the
//! environment at compile time.

use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};

use crate::error::{BackendError, ErrorCode, Result};
use crate::models::{
    OAuthSettings, OAuthSettingsView, OAuthSources, OAuthValueSource, Provider, ProviderStatus,
};
use crate::storage;

pub const OAUTH_FILE: &str = "oauth.json";

const GOOGLE_CLIENT_ID: &str = "CAMORI_GOOGLE_CLIENT_ID";
const GOOGLE_CLIENT_SECRET: &str = "CAMORI_GOOGLE_CLIENT_SECRET";
const MS_CLIENT_ID: &str = "CAMORI_MS_CLIENT_ID";
const MS_TENANT: &str = "CAMORI_MS_TENANT";

/// Values baked in at compile time (`option_env!` needs literals).
const BUILT_IN: [(&str, Option<&str>); 4] = [
    (GOOGLE_CLIENT_ID, option_env!("CAMORI_GOOGLE_CLIENT_ID")),
    (
        GOOGLE_CLIENT_SECRET,
        option_env!("CAMORI_GOOGLE_CLIENT_SECRET"),
    ),
    (MS_CLIENT_ID, option_env!("CAMORI_MS_CLIENT_ID")),
    (MS_TENANT, option_env!("CAMORI_MS_TENANT")),
];

/// A fully configured OAuth client for one provider.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum OAuthClient {
    /// Google "Desktop app" clients need the (not actually secret) client secret.
    Google {
        client_id: String,
        client_secret: String,
    },
    /// Microsoft public client; `tenant` is `common`, `organizations` or a tenant id/domain.
    Microsoft { client_id: String, tenant: String },
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct OAuthFile {
    #[serde(skip_serializing_if = "Option::is_none")]
    google_client_id: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    google_client_secret: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    microsoft_client_id: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    microsoft_tenant: Option<String>,
}

impl OAuthFile {
    fn from_settings(settings: &OAuthSettings) -> Self {
        let clean = |v: &str| Some(v.trim().to_string()).filter(|v| !v.is_empty());
        Self {
            google_client_id: clean(&settings.google_client_id),
            google_client_secret: clean(&settings.google_client_secret),
            microsoft_client_id: clean(&settings.microsoft_client_id),
            microsoft_tenant: clean(&settings.microsoft_tenant),
        }
    }

    fn to_settings(&self) -> OAuthSettings {
        let get = |v: &Option<String>| v.as_deref().unwrap_or_default().trim().to_string();
        OAuthSettings {
            google_client_id: get(&self.google_client_id),
            google_client_secret: get(&self.google_client_secret),
            microsoft_client_id: get(&self.microsoft_client_id),
            microsoft_tenant: get(&self.microsoft_tenant),
        }
    }
}

fn built_in(key: &str) -> Option<String> {
    BUILT_IN
        .iter()
        .find(|(k, _)| *k == key)
        .and_then(|(_, v)| v.map(str::to_string))
}

fn present(value: Option<String>) -> Option<String> {
    value
        .map(|v| v.trim().to_string())
        .filter(|v| !v.is_empty())
}

fn valid_tenant(tenant: &str) -> bool {
    tenant
        .chars()
        .all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '.')
}

/// The values stored in `oauth.json`, where each effective value comes from, and the
/// resulting provider status.
pub fn settings_view(config_dir: &Path) -> Result<OAuthSettingsView> {
    let file = config_dir.join(OAUTH_FILE);
    let values: OAuthFile = storage::read_json(&file)?;
    Ok(view_with(|key| std::env::var(key).ok(), values, file))
}

/// Validates and stores the credentials entered in the settings.
pub fn save_settings(config_dir: &Path, settings: &OAuthSettings) -> Result<OAuthSettingsView> {
    let values = OAuthFile::from_settings(settings);
    if let Some(tenant) = &values.microsoft_tenant {
        if !valid_tenant(tenant) {
            return Err(BackendError::new(
                ErrorCode::NotConfigured,
                "Der Tenant darf nur Buchstaben, Ziffern, Punkte und Bindestriche enthalten.",
            ));
        }
    }
    let file = config_dir.join(OAUTH_FILE);
    storage::write_json(&file, &values)?;
    settings_view(config_dir)
}

fn view_with(
    env: impl Fn(&str) -> Option<String>,
    values: OAuthFile,
    file: PathBuf,
) -> OAuthSettingsView {
    let source = |key: &str, from_file: &Option<String>| {
        if present(env(key)).is_some() {
            Some(OAuthValueSource::Env)
        } else if present(from_file.clone()).is_some() {
            Some(OAuthValueSource::File)
        } else if present(built_in(key)).is_some() {
            Some(OAuthValueSource::BuiltIn)
        } else {
            None
        }
    };
    let sources = OAuthSources {
        google_client_id: source(GOOGLE_CLIENT_ID, &values.google_client_id),
        google_client_secret: source(GOOGLE_CLIENT_SECRET, &values.google_client_secret),
        microsoft_client_id: source(MS_CLIENT_ID, &values.microsoft_client_id),
        microsoft_tenant: source(MS_TENANT, &values.microsoft_tenant),
    };
    let settings = values.to_settings();
    let config = OAuthConfig::resolve(&env, values, file.clone());
    OAuthSettingsView {
        values: settings,
        sources,
        status: config.status(),
        file: file.display().to_string(),
    }
}

#[derive(Debug, Clone)]
pub struct OAuthConfig {
    google_client_id: Option<String>,
    google_client_secret: Option<String>,
    microsoft_client_id: Option<String>,
    microsoft_tenant: Option<String>,
    file: PathBuf,
}

impl OAuthConfig {
    pub fn load(config_dir: &Path) -> Result<Self> {
        let file = config_dir.join(OAUTH_FILE);
        let values: OAuthFile = storage::read_json(&file)?;
        Ok(Self::resolve(|key| std::env::var(key).ok(), values, file))
    }

    fn resolve(env: impl Fn(&str) -> Option<String>, values: OAuthFile, file: PathBuf) -> Self {
        let pick = |key: &str, from_file: Option<String>| {
            [env(key), from_file, built_in(key)]
                .into_iter()
                .find_map(present)
        };
        Self {
            google_client_id: pick(GOOGLE_CLIENT_ID, values.google_client_id),
            google_client_secret: pick(GOOGLE_CLIENT_SECRET, values.google_client_secret),
            microsoft_client_id: pick(MS_CLIENT_ID, values.microsoft_client_id),
            microsoft_tenant: pick(MS_TENANT, values.microsoft_tenant),
            file,
        }
    }

    pub fn status(&self) -> ProviderStatus {
        ProviderStatus {
            google_configured: self.client(Provider::Google).is_ok(),
            outlook_configured: self.client(Provider::Outlook).is_ok(),
        }
    }

    /// The OAuth client for `provider`, or `not_configured` naming what is missing.
    pub fn client(&self, provider: Provider) -> Result<OAuthClient> {
        match provider {
            Provider::Google => match (&self.google_client_id, &self.google_client_secret) {
                (Some(id), Some(secret)) => Ok(OAuthClient::Google {
                    client_id: id.clone(),
                    client_secret: secret.clone(),
                }),
                (id, secret) => {
                    let missing: Vec<&str> =
                        [(id, GOOGLE_CLIENT_ID), (secret, GOOGLE_CLIENT_SECRET)]
                            .into_iter()
                            .filter(|(value, _)| value.is_none())
                            .map(|(_, key)| key)
                            .collect();
                    Err(self.not_configured(provider, &missing))
                }
            },
            Provider::Outlook => {
                let client_id = self
                    .microsoft_client_id
                    .clone()
                    .ok_or_else(|| self.not_configured(provider, &[MS_CLIENT_ID]))?;
                let tenant = self.microsoft_tenant.as_deref().unwrap_or("common");
                if !valid_tenant(tenant) {
                    return Err(BackendError::new(
                        ErrorCode::NotConfigured,
                        format!("{MS_TENANT} enthält einen ungültigen Wert."),
                    ));
                }
                Ok(OAuthClient::Microsoft {
                    client_id,
                    tenant: tenant.to_string(),
                })
            }
        }
    }

    fn not_configured(&self, provider: Provider, missing: &[&str]) -> BackendError {
        BackendError::new(
            ErrorCode::NotConfigured,
            format!(
                "{} ist nicht eingerichtet. Bitte die Zugangsdaten unter Einstellungen → Kalender eintragen (fehlt: {}, Datei: {}).",
                provider.label(),
                missing.join(", "),
                self.file.display()
            ),
        )
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn config(env: &[(&str, &str)], file: OAuthFile) -> OAuthConfig {
        let env: Vec<(String, String)> = env
            .iter()
            .map(|(k, v)| (k.to_string(), v.to_string()))
            .collect();
        OAuthConfig::resolve(
            |key| env.iter().find(|(k, _)| k == key).map(|(_, v)| v.clone()),
            file,
            PathBuf::from("/config/oauth.json"),
        )
    }

    #[test]
    fn env_wins_over_file_and_blank_values_are_ignored() {
        let file = OAuthFile {
            google_client_id: Some("file-id".into()),
            google_client_secret: Some("file-secret".into()),
            microsoft_client_id: Some("ms-file".into()),
            microsoft_tenant: None,
        };
        let cfg = config(
            &[(GOOGLE_CLIENT_ID, "env-id"), (GOOGLE_CLIENT_SECRET, "  ")],
            file,
        );
        assert_eq!(
            cfg.client(Provider::Google).unwrap(),
            OAuthClient::Google {
                client_id: "env-id".into(),
                client_secret: "file-secret".into()
            }
        );
        assert_eq!(
            cfg.client(Provider::Outlook).unwrap(),
            OAuthClient::Microsoft {
                client_id: "ms-file".into(),
                tenant: "common".into()
            }
        );
    }

    #[test]
    fn reports_missing_values() {
        if BUILT_IN.iter().any(|(_, v)| v.is_some()) {
            return; // compiled with built-in credentials
        }
        let cfg = config(&[(GOOGLE_CLIENT_ID, "id")], OAuthFile::default());
        assert_eq!(
            cfg.status(),
            ProviderStatus {
                google_configured: false,
                outlook_configured: false
            }
        );
        let err = cfg.client(Provider::Google).unwrap_err();
        assert_eq!(err.code, ErrorCode::NotConfigured);
        assert!(err.message.contains(GOOGLE_CLIENT_SECRET));
        assert!(!err.message.contains(GOOGLE_CLIENT_ID));
        let err = cfg.client(Provider::Outlook).unwrap_err();
        assert!(err.message.contains(MS_CLIENT_ID));
    }

    #[test]
    fn view_reports_sources_with_env_over_file_over_built_in() {
        let file = OAuthFile {
            google_client_id: Some("file-id".into()),
            google_client_secret: Some(" file-secret ".into()),
            microsoft_client_id: Some("ms-file".into()),
            microsoft_tenant: None,
        };
        let env = |key: &str| (key == MS_CLIENT_ID).then(|| "ms-env".to_string());
        let view = view_with(env, file, PathBuf::from("/config/oauth.json"));
        assert_eq!(view.values.google_client_secret, "file-secret");
        assert_eq!(view.values.microsoft_client_id, "ms-file");
        assert_eq!(view.sources.google_client_id, Some(OAuthValueSource::File));
        assert_eq!(
            view.sources.microsoft_client_id,
            Some(OAuthValueSource::Env)
        );
        assert!(view.status.google_configured);
        assert!(view.status.outlook_configured);
        if built_in(MS_TENANT).is_none() {
            assert_eq!(view.sources.microsoft_tenant, None);
        }
    }

    #[test]
    fn saves_trimmed_settings_and_rejects_invalid_tenant() {
        let dir = std::env::temp_dir().join(format!("camori-oauth-{}", std::process::id()));
        let settings = OAuthSettings {
            google_client_id: " id ".into(),
            google_client_secret: "secret".into(),
            microsoft_client_id: String::new(),
            microsoft_tenant: "contoso.onmicrosoft.com".into(),
        };
        let view = save_settings(&dir, &settings).unwrap();
        assert_eq!(view.values.google_client_id, "id");
        let json = std::fs::read_to_string(dir.join(OAUTH_FILE)).unwrap();
        assert!(json.contains("\"googleClientId\": \"id\""));
        assert!(!json.contains("microsoftClientId"));

        let bad = OAuthSettings {
            microsoft_tenant: "../evil".into(),
            ..OAuthSettings::default()
        };
        assert_eq!(
            save_settings(&dir, &bad).unwrap_err().code,
            ErrorCode::NotConfigured
        );
        // The rejected input must not replace the stored values.
        assert_eq!(std::fs::read_to_string(dir.join(OAUTH_FILE)).unwrap(), json);
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn rejects_invalid_tenant() {
        let cfg = config(
            &[(MS_CLIENT_ID, "id"), (MS_TENANT, "../evil")],
            OAuthFile::default(),
        );
        assert_eq!(
            cfg.client(Provider::Outlook).unwrap_err().code,
            ErrorCode::NotConfigured
        );
    }
}
