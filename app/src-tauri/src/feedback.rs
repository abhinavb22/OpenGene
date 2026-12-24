//! Help → Send Feedback…: a new message in the user's own email app, addressed
//! to the developer. OpenGene sends nothing itself.

use tauri::AppHandle;
use tauri_plugin_dialog::{DialogExt, MessageDialogKind};

const ADDRESS: &str = "abhinavb22@icloud.com";

/// Where feedback goes, for Settings to show.
#[tauri::command]
pub fn feedback_address() -> &'static str {
    ADDRESS
}

/// Opens the message, with the app's version and system at its foot. If there
/// is no email app to open, says where to write instead.
#[tauri::command]
pub fn send_feedback(app: AppHandle) {
    let url = format!(
        "mailto:{ADDRESS}?subject=OpenGene%20feedback&body=%0D%0A%0D%0A--%0D%0AOpenGene%20{}%20on%20{}%20({})",
        app.package_info().version,
        std::env::consts::OS,
        std::env::consts::ARCH,
    );
    if let Err(err) = tauri_plugin_opener::open_url(url, None::<&str>) {
        eprintln!("could not open an email app: {err}");
        app.dialog()
            .message(format!("No email app could be opened. You can write to {ADDRESS}."))
            .title("Send Feedback")
            .kind(MessageDialogKind::Info)
            .show(|_| {});
    }
}
