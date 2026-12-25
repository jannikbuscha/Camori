//! Tauri commands. Every command returns `Result<T, BackendError>`.

use tauri::{AppHandle, State};
use tauri_plugin_opener::OpenerExt;

use crate::datetime::{format_instant, parse_instant};
use crate::error::{BackendError, Result};
use crate::models::{
    Account, CalendarEvent, EditScope, EventInput, OAuthSettings, OAuthSettingsView, Provider,
    ProviderStatus, RemoteCalendar,
};
use crate::state::AppState;
use crate::{google, oauth, outlook};

#[tauri::command]
pub async fn provider_status(state: State<'_, AppState>) -> Result<ProviderStatus> {
    Ok(state.oauth_config()?.status())
}

/// OAuth credentials for the settings page.
#[tauri::command]
pub async fn get_oauth_settings(state: State<'_, AppState>) -> Result<OAuthSettingsView> {
    state.oauth_settings()
}

/// Saves the OAuth credentials entered on the settings page.
#[tauri::command]
pub async fn save_oauth_settings(
    state: State<'_, AppState>,
    settings: OAuthSettings,
) -> Result<OAuthSettingsView> {
    state.save_oauth_settings(&settings)
}

#[tauri::command]
pub async fn list_accounts(state: State<'_, AppState>) -> Result<Vec<Account>> {
    state.accounts.list()
}

/// Connects a new account (or refreshes the login of an existing one) via the browser.
#[tauri::command]
pub async fn connect_account(
    app: AppHandle,
    state: State<'_, AppState>,
    provider: Provider,
) -> Result<Account> {
    login(&app, &state, provider, None).await
}

/// Aborts a pending `connect_account` / `reconnect_account`, which then fails with `cancelled`.
#[tauri::command]
pub async fn cancel_connect(state: State<'_, AppState>) -> Result<()> {
    state.cancel_login();
    Ok(())
}

/// Signs in again for an existing account. If the user picks a different account in the
/// browser, that account is stored and returned instead.
#[tauri::command]
pub async fn reconnect_account(
    app: AppHandle,
    state: State<'_, AppState>,
    account_id: String,
) -> Result<Account> {
    let account = state.accounts.get(&account_id)?;
    login(&app, &state, account.provider, Some(&account.email)).await
}

#[tauri::command]
pub async fn disconnect_account(state: State<'_, AppState>, account_id: String) -> Result<()> {
    let provider = state.accounts.get(&account_id).map(|a| a.provider);
    if provider == Ok(Provider::Google) {
        // Best effort: the local logout must not depend on Google being reachable.
        if let Ok(Some(refresh_token)) = state.tokens.refresh_token(&account_id).await {
            oauth::revoke_google(&state.http, &refresh_token).await;
        }
    }
    state.tokens.forget(&account_id).await?;
    state.accounts.remove(&account_id)
}

#[tauri::command]
pub async fn list_calendars(
    state: State<'_, AppState>,
    account_id: String,
) -> Result<Vec<RemoteCalendar>> {
    let api = state.api(&account_id)?;
    match api.account.provider {
        Provider::Google => google::list_calendars(&api).await,
        Provider::Outlook => outlook::list_calendars(&api).await,
    }
}

#[tauri::command]
pub async fn list_events(
    state: State<'_, AppState>,
    account_id: String,
    calendar_id: String,
    time_min: String,
    time_max: String,
) -> Result<Vec<CalendarEvent>> {
    let time_min = format_instant(parse_instant(&time_min)?);
    let time_max = format_instant(parse_instant(&time_max)?);
    let api = state.api(&account_id)?;
    match api.account.provider {
        Provider::Google => google::list_events(&api, &calendar_id, &time_min, &time_max).await,
        Provider::Outlook => outlook::list_events(&api, &calendar_id, &time_min, &time_max).await,
    }
}

#[tauri::command]
pub async fn create_event(
    state: State<'_, AppState>,
    account_id: String,
    calendar_id: String,
    event: EventInput,
) -> Result<CalendarEvent> {
    let api = state.api(&account_id)?;
    match api.account.provider {
        Provider::Google => google::create_event(&api, &calendar_id, &event).await,
        Provider::Outlook => outlook::create_event(&api, &calendar_id, &event).await,
    }
}

#[tauri::command]
pub async fn update_event(
    state: State<'_, AppState>,
    account_id: String,
    calendar_id: String,
    event_id: String,
    event: EventInput,
    scope: EditScope,
) -> Result<CalendarEvent> {
    let api = state.api(&account_id)?;
    match api.account.provider {
        Provider::Google => {
            google::update_event(&api, &calendar_id, &event_id, &event, scope).await
        }
        Provider::Outlook => {
            outlook::update_event(&api, &calendar_id, &event_id, &event, scope).await
        }
    }
}

#[tauri::command]
pub async fn delete_event(
    state: State<'_, AppState>,
    account_id: String,
    calendar_id: String,
    event_id: String,
    scope: EditScope,
) -> Result<()> {
    let api = state.api(&account_id)?;
    match api.account.provider {
        Provider::Google => google::delete_event(&api, &calendar_id, &event_id, scope).await,
        Provider::Outlook => outlook::delete_event(&api, &calendar_id, &event_id, scope).await,
    }
}

/// Interactive login: browser consent, identity lookup, token and account persistence.
async fn login(
    app: &AppHandle,
    state: &AppState,
    provider: Provider,
    login_hint: Option<&str>,
) -> Result<Account> {
    let client = state.oauth_config()?.client(provider)?;
    let (_guard, cancel) = state.begin_login();
    let open_browser = |url: &str| {
        app.opener()
            .open_url(url, None::<&str>)
            .map_err(|_| BackendError::internal("Der Browser konnte nicht geöffnet werden."))
    };
    let tokens = oauth::authorize(&state.http, &client, login_hint, open_browser, cancel).await?;

    let identity = match provider {
        Provider::Google => google::fetch_identity(&state.http, &tokens.access_token).await?,
        Provider::Outlook => outlook::fetch_identity(&state.http, &tokens.access_token).await?,
    };
    let account = Account::new(provider, &identity.email, identity.display_name);
    if tokens.refresh_token.is_none() && state.tokens.refresh_token(&account.id).await?.is_none() {
        return Err(BackendError::auth_failed(format!(
            "{} hat keine dauerhafte Anmeldung erlaubt. Bitte versuche es erneut.",
            provider.label()
        )));
    }
    state.tokens.save_login(&account.id, &tokens).await?;
    state.accounts.upsert(account.clone())?;
    Ok(account)
}
