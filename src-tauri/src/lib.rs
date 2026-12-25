//! Camori backend: Google Calendar and Microsoft Outlook (Graph) sync for the frontend.

mod accounts;
mod api;
mod commands;
mod config;
mod datetime;
mod error;
mod google;
mod models;
mod oauth;
mod outlook;
mod rrule;
mod state;
mod storage;
mod tokens;
mod tz;

use tauri::Manager;

use crate::state::AppState;

pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            if let Some(window) = app.get_webview_window("main") {
                let _ = window.unminimize();
                let _ = window.show();
                let _ = window.set_focus();
            }
        }))
        .plugin(tauri_plugin_store::Builder::default().build())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_clipboard_manager::init())
        .plugin(tauri_plugin_global_shortcut::Builder::new().build())
        .plugin(tauri_plugin_autostart::init(
            tauri_plugin_autostart::MacosLauncher::LaunchAgent,
            None,
        ))
        .setup(|app| {
            let paths = app.path();
            let state = AppState::new(paths.app_config_dir()?, paths.app_data_dir()?)?;
            app.manage(state);
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            commands::provider_status,
            commands::get_oauth_settings,
            commands::save_oauth_settings,
            commands::list_accounts,
            commands::connect_account,
            commands::cancel_connect,
            commands::reconnect_account,
            commands::disconnect_account,
            commands::list_calendars,
            commands::list_events,
            commands::create_event,
            commands::update_event,
            commands::delete_event,
        ])
        .run(tauri::generate_context!())
        .expect("error while running Camori");
}
