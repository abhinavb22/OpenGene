//! Updating the app from its GitHub releases. Left out of the Mac App Store
//! build (`--no-default-features`), where Apple does the updating.

use serde::Serialize;
use tauri::AppHandle;

/// A newer version than the one running.
#[derive(Serialize)]
pub struct NewVersion {
    version: String,
    current: String,
}

/// Whether this build updates itself.
#[tauri::command]
pub fn updates_supported() -> bool {
    cfg!(feature = "updater")
}

/// Asks GitHub for a newer release. Nothing is downloaded yet.
#[cfg(feature = "updater")]
#[tauri::command]
pub async fn check_for_update(app: AppHandle) -> Result<Option<NewVersion>, String> {
    let update = find(&app).await?;
    Ok(update.map(|u| NewVersion { version: u.version, current: u.current_version }))
}

/// Downloads the newest release, checks its signature, installs it and
/// restarts. On Windows the installer closes the app itself.
#[cfg(feature = "updater")]
#[tauri::command]
pub async fn install_update(app: AppHandle) -> Result<(), String> {
    let update = find(&app).await?.ok_or("There is no newer version.")?;
    update.download_and_install(|_, _| {}, || {}).await.map_err(|e| e.to_string())?;
    app.restart()
}

#[cfg(feature = "updater")]
async fn find(app: &AppHandle) -> Result<Option<tauri_plugin_updater::Update>, String> {
    use tauri_plugin_updater::UpdaterExt;
    app.updater().map_err(|e| e.to_string())?.check().await.map_err(|e| e.to_string())
}

#[cfg(not(feature = "updater"))]
#[tauri::command]
pub async fn check_for_update(_app: AppHandle) -> Result<Option<NewVersion>, String> {
    Ok(None)
}

#[cfg(not(feature = "updater"))]
#[tauri::command]
pub async fn install_update(_app: AppHandle) -> Result<(), String> {
    Err("This version is updated by the App Store.".into())
}
