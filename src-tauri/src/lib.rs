mod files;

use keyring_core::{Entry, Error};
#[cfg(desktop)]
use tauri::Manager;

// Secrets live in Windows Credential Manager, or behind the Android Keystore.
fn entry(name: &str) -> Result<Entry, String> { Entry::new("Attic", name).map_err(|e| e.to_string()) }

#[tauri::command(async)]
fn secret_get(name: String) -> Result<Option<String>, String> {
    match entry(&name)?.get_password() {
        Ok(s) => Ok(Some(s)),
        Err(Error::NoEntry) => Ok(None),
        Err(e) => Err(e.to_string()),
    }
}
#[tauri::command(async)]
fn secret_set(name: String, value: String) -> Result<(), String> {
    entry(&name)?.set_password(&value).map_err(|e| e.to_string())
}
#[tauri::command(async)]
fn secret_delete(name: String) -> Result<(), String> {
    match entry(&name)?.delete_credential() {
        Ok(()) | Err(Error::NoEntry) => Ok(()),
        Err(e) => Err(e.to_string()),
    }
}

#[cfg(desktop)]
fn show(app: &tauri::AppHandle, label: &str) {
    if let Some(w) = app.get_webview_window(label) {
        let _ = w.show();
        let _ = w.unminimize();
        let _ = w.set_focus();
    }
}

#[cfg(desktop)]
fn desktop_extras(app: &tauri::App) -> tauri::Result<()> {
    use tauri::{WebviewUrl, WebviewWindowBuilder, menu::{Menu, MenuItem}, tray::TrayIconBuilder};
    use tauri_plugin_global_shortcut::{GlobalShortcutExt, ShortcutState};

    WebviewWindowBuilder::new(app, "quick", WebviewUrl::App("index.html?quick".into()))
        .title("Quick note").inner_size(480.0, 240.0).resizable(false).always_on_top(true)
        .skip_taskbar(true).center().visible(false).build()?;

    let open = MenuItem::with_id(app, "open", "Open Attic", true, None::<&str>)?;
    let note = MenuItem::with_id(app, "note", "Quick note", true, Some("Ctrl+Alt+N"))?;
    let quit = MenuItem::with_id(app, "quit", "Quit", true, None::<&str>)?;
    let mut tray = TrayIconBuilder::new().tooltip("Attic").menu(&Menu::with_items(app, &[&open, &note, &quit])?)
        .on_menu_event(|app, e| match e.id.as_ref() {
            "open" => show(app, "main"),
            "note" => show(app, "quick"),
            _ => app.exit(0),
        });
    if let Some(icon) = app.default_window_icon() { tray = tray.icon(icon.clone()); }
    tray.build(app)?;

    // Another program may already own the shortcut. The tray menu still works then.
    if let Err(e) = app.global_shortcut().on_shortcut("Ctrl+Alt+N", |app, _, e| {
        if e.state == ShortcutState::Pressed { show(app, "quick"); }
    }) { eprintln!("Quick note shortcut unavailable: {e}"); }
    Ok(())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let builder = tauri::Builder::default();
    #[cfg(desktop)]
    let builder = builder
        .plugin(tauri_plugin_single_instance::init(|app, _, _| show(app, "main")))
        .plugin(tauri_plugin_global_shortcut::Builder::new().build())
        // Closing hides the window, so quick notes and syncing keep working. Quit is in the tray.
        .on_window_event(|w, e| if let tauri::WindowEvent::CloseRequested { api, .. } = e {
            api.prevent_close();
            let _ = w.hide();
        });
    builder
        .plugin(tauri_plugin_opener::init())
        .setup(|_app| {
            #[cfg(windows)]
            keyring_core::set_default_store(windows_native_keyring_store::Store::new()?);
            #[cfg(target_os = "android")]
            keyring_core::set_default_store(android_native_keyring_store::Store::new()?);
            #[cfg(desktop)]
            desktop_extras(_app)?;
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            files::files_list, files::file_read, files::file_write, files::file_remove,
            files::state_get, files::state_set, secret_get, secret_set, secret_delete
        ])
        .run(tauri::generate_context!())
        .expect("Attic could not start");
}
