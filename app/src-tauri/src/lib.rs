//! The desktop shell: opens files with `opengene-core`, builds the native
//! menu bar, and passes results to the interface.

use std::collections::HashMap;
use std::path::Path;
use std::sync::Mutex;
use std::sync::atomic::{AtomicUsize, Ordering};

use opengene_core::SeqRecord;
use serde::{Deserialize, Serialize};
use tauri::menu::{MenuBuilder, MenuItemBuilder, PredefinedMenuItem, SubmenuBuilder};
use tauri::{AppHandle, Emitter, Manager, WebviewUrl, WebviewWindow, WebviewWindowBuilder, WindowEvent};

mod web;

/// Label of the separate window that lists every feature.
const FEATURES_WINDOW: &str = "features";
const PRIMERS_WINDOW: &str = "primers";
const SETTINGS_WINDOW: &str = "settings";
/// Sequence windows are "main" (the first one) and "seq-N"; workspace
/// windows are "workspace-N". The interface reads the label to know which
/// kind it is.
const SEQUENCE_PREFIX: &str = "seq-";
const WORKSPACE_PREFIX: &str = "workspace-";

fn is_document_window(label: &str) -> bool {
    label == "main" || label.starts_with(SEQUENCE_PREFIX) || label.starts_with(WORKSPACE_PREFIX)
}

/// What a new window should show once its interface has loaded.
#[derive(Default, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct WindowInit {
    /// Files to open.
    paths: Vec<String>,
    /// Sequences handed over as they are (with any edited features), e.g.
    /// from a sequence window's "Add to Workspace".
    docs: Vec<serde_json::Value>,
    /// What to call a workspace window, when whoever asked for it said.
    #[serde(default)]
    name: Option<String>,
}

#[derive(Default)]
struct Windows {
    next_sequence: AtomicUsize,
    next_workspace: AtomicUsize,
    inits: Mutex<HashMap<String, WindowInit>>,
    /// The sequence or workspace window used last, which menu commands go to.
    last_focused: Mutex<Option<String>>,
}

#[derive(Serialize)]
struct WorkspaceInfo {
    label: String,
    title: String,
}

/// Files the operating system asked us to open (double-click in Finder,
/// "Open With", or a path on the command line) that the interface has not
/// picked up yet.
#[derive(Default)]
struct PendingFiles(Mutex<Vec<String>>);

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct OpenedFile {
    path: String,
    file_name: String,
    /// Only the first record is shown for now; multi-record files say how
    /// many there were so the interface can mention it.
    record: SeqRecord,
    record_count: usize,
}

#[tauri::command]
fn open_sequence_file(path: String) -> Result<OpenedFile, String> {
    let mut records = opengene_core::read_path(&path).map_err(|e| e.to_string())?;
    let record_count = records.len();
    let file_name = Path::new(&path)
        .file_name()
        .map(|n| n.to_string_lossy().into_owned())
        .unwrap_or_else(|| path.clone());
    Ok(OpenedFile { path, file_name, record: records.remove(0), record_count })
}

/// Writes a record to `path` as GenBank. The interface sends the record it
/// holds, so added features and primers are saved with it.
#[tauri::command]
fn save_sequence_file(path: String, record: SeqRecord) -> Result<String, String> {
    let text = opengene_core::write_genbank(&record);
    std::fs::write(&path, text).map_err(|e| format!("could not save {path}: {e}"))?;
    Ok(Path::new(&path)
        .file_name()
        .map(|n| n.to_string_lossy().into_owned())
        .unwrap_or(path))
}

/// Adds to the end of a file, making it if it is not there yet: how a process
/// file grows a step at a time.
#[tauri::command]
fn append_text_file(path: String, text: String) -> Result<String, String> {
    use std::io::Write;
    let mut file = std::fs::OpenOptions::new()
        .create(true)
        .append(true)
        .open(&path)
        .map_err(|e| format!("could not open {path}: {e}"))?;
    file.write_all(text.as_bytes())
        .map_err(|e| format!("could not write to {path}: {e}"))?;
    Ok(Path::new(&path)
        .file_name()
        .map(|n| n.to_string_lossy().into_owned())
        .unwrap_or(path))
}

/// A text file as it stands, or nothing at all when it is not there yet: how
/// a process file is counted up before the next step is added to it.
#[tauri::command]
fn read_text_file(path: String) -> String {
    std::fs::read_to_string(&path).unwrap_or_default()
}

/// Writes a cloning step (or any other text the app makes) to a file.
#[tauri::command]
fn save_text_file(path: String, text: String) -> Result<String, String> {
    std::fs::write(&path, text).map_err(|e| format!("could not save {path}: {e}"))?;
    Ok(Path::new(&path)
        .file_name()
        .map(|n| n.to_string_lossy().into_owned())
        .unwrap_or(path))
}

/// Works out where a read sits on a sequence, for putting a trace on a map.
/// `None` means the read does not belong to this sequence.
#[tauri::command]
fn align_read(reference: String, circular: bool, read: String) -> Option<opengene_core::Alignment> {
    opengene_core::align_read(&reference, circular, &read)
}

#[tauri::command]
fn take_pending_files(pending: tauri::State<PendingFiles>) -> Vec<String> {
    std::mem::take(&mut *pending.0.lock().unwrap())
}

/// Opens a sequence window ("sequence") or a workspace window ("workspace").
fn create_window(app: &AppHandle, kind: &str, init: WindowInit) -> tauri::Result<String> {
    let windows = app.state::<Windows>();
    let (label, title, width, height) = if kind == "workspace" {
        let n = windows.next_workspace.fetch_add(1, Ordering::Relaxed) + 1;
        let title = init.name.clone().unwrap_or_else(|| format!("Workspace {n}"));
        (format!("{WORKSPACE_PREFIX}{n}"), title, 1400.0, 860.0)
    } else {
        let n = windows.next_sequence.fetch_add(1, Ordering::Relaxed) + 1;
        (format!("{SEQUENCE_PREFIX}{n}"), "OpenGene".to_string(), 1180.0, 800.0)
    };
    windows.inits.lock().unwrap().insert(label.clone(), init);
    WebviewWindowBuilder::new(app, &label, WebviewUrl::App("index.html".into()))
        .title(title)
        .inner_size(width, height)
        .min_inner_size(820.0, 520.0)
        .build()?;
    Ok(label)
}

#[tauri::command]
fn new_window(
    app: AppHandle,
    kind: String,
    paths: Vec<String>,
    docs: Vec<serde_json::Value>,
    name: Option<String>,
) -> Result<String, String> {
    create_window(&app, &kind, WindowInit { paths, docs, name }).map_err(|e| e.to_string())
}

/// Called by each new window once: what it should open.
#[tauri::command]
fn take_window_init(window: WebviewWindow, windows: tauri::State<Windows>) -> WindowInit {
    windows.inits.lock().unwrap().remove(window.label()).unwrap_or_default()
}

/// Open workspace windows, oldest first, with their current titles.
#[tauri::command]
fn list_workspaces(app: AppHandle) -> Vec<WorkspaceInfo> {
    let mut list: Vec<(usize, WorkspaceInfo)> = app
        .webview_windows()
        .into_iter()
        .filter_map(|(label, window)| {
            let n = label.strip_prefix(WORKSPACE_PREFIX)?.parse().ok()?;
            let title = window.title().unwrap_or_else(|_| label.clone());
            Some((n, WorkspaceInfo { label, title }))
        })
        .collect();
    list.sort_by_key(|(n, _)| *n);
    list.into_iter().map(|(_, info)| info).collect()
}

/// Hands a sequence to an open workspace window.
#[tauri::command]
fn add_to_workspace(app: AppHandle, label: String, doc: serde_json::Value) -> Result<(), String> {
    if !label.starts_with(WORKSPACE_PREFIX) || app.get_webview_window(&label).is_none() {
        return Err("That workspace is no longer open.".into());
    }
    app.emit_to(label.as_str(), "workspace-add", doc).map_err(|e| e.to_string())
}

/// Files from Finder: the first window picks them up (it opens the first
/// file itself if it is empty, the rest in new windows). With no such
/// window, each file gets a new sequence window.
#[cfg_attr(not(target_os = "macos"), allow(dead_code))]
fn queue_files(app: &AppHandle, paths: Vec<String>) {
    if paths.is_empty() {
        return;
    }
    if app.get_webview_window("main").is_some() {
        app.state::<PendingFiles>().0.lock().unwrap().extend(paths);
        let _ = app.emit_to("main", "files-pending", ());
    } else {
        for path in paths {
            let _ = create_window(app, "sequence", WindowInit { paths: vec![path], docs: vec![], name: None });
        }
    }
}

fn document_windows(app: &AppHandle) -> Vec<WebviewWindow> {
    app.webview_windows().into_values().filter(|w| is_document_window(w.label())).collect()
}

/// The window menu commands act on: the focused sequence or workspace
/// window, else the one used last (e.g. while the Features window has focus).
fn command_target(app: &AppHandle) -> Option<WebviewWindow> {
    let windows = document_windows(app);
    if let Some(w) = windows.iter().find(|w| w.is_focused().unwrap_or(false)) {
        return Some(w.clone());
    }
    let last = app.state::<Windows>().last_focused.lock().unwrap().clone()?;
    windows.into_iter().find(|w| w.label() == last)
}

/// Sequence files passed on the command line (how Windows and Linux hand
/// over a double-clicked file).
fn command_line_files() -> Vec<String> {
    std::env::args()
        .skip(1)
        .filter(|arg| !arg.starts_with('-') && Path::new(arg).is_file())
        .collect()
}

/// Opens the Features window, or brings it to the front if already open.
/// It loads the same interface, which shows the feature table when it sees
/// it is running in the window labelled `features`.
fn show_features_window(app: &AppHandle) -> tauri::Result<()> {
    show_side_window(app, FEATURES_WINDOW, "Features", (720.0, 520.0))
}

/// Opens (or brings forward) one of the app's single windows: Features,
/// Primers or Settings.
fn show_side_window(app: &AppHandle, label: &str, title: &str, size: (f64, f64)) -> tauri::Result<()> {
    if let Some(window) = app.get_webview_window(label) {
        window.unminimize()?;
        return window.set_focus();
    }
    WebviewWindowBuilder::new(app, label, WebviewUrl::App("index.html".into()))
        .title(title)
        .inner_size(size.0, size.1)
        .min_inner_size(460.0, 240.0)
        .build()?;
    Ok(())
}

fn build_menu(app: &AppHandle) -> tauri::Result<()> {
    let open = MenuItemBuilder::with_id("open", "Open…")
        .accelerator("CmdOrCtrl+O")
        .build(app)?;
    let settings = MenuItemBuilder::with_id("settings", "Settings…")
        .accelerator("CmdOrCtrl+,")
        .build(app)?;
    // Select All is our own command so it selects the whole sequence rather
    // than the page's text.
    let select_all = MenuItemBuilder::with_id("select-all", "Select All")
        .accelerator("CmdOrCtrl+A")
        .build(app)?;
    // ⌘C stays the system Copy (so it also works in text fields); the page
    // fills the clipboard with the selected top-strand bases.
    let copy_top = PredefinedMenuItem::copy(app, Some("Copy Top Strand"))?;
    let copy_bottom = MenuItemBuilder::with_id("copy-bottom", "Copy Bottom Strand")
        .accelerator("CmdOrCtrl+Shift+C")
        .build(app)?;
    let copy_protein = MenuItemBuilder::with_id("copy-protein", "Copy Protein")
        .accelerator("CmdOrCtrl+Alt+C")
        .build(app)?;
    let view_map = MenuItemBuilder::with_id("view-map", "Map")
        .accelerator("CmdOrCtrl+1")
        .build(app)?;
    let view_sequence = MenuItemBuilder::with_id("view-sequence", "Sequence")
        .accelerator("CmdOrCtrl+2")
        .build(app)?;
    let view_trace = MenuItemBuilder::with_id("view-trace", "Trace")
        .accelerator("CmdOrCtrl+3")
        .build(app)?;

    let import = MenuItemBuilder::with_id("import-sequence", "Import…")
        .accelerator("CmdOrCtrl+Shift+I")
        .build(app)?;
    let new_workspace = MenuItemBuilder::with_id("new-workspace", "New Workspace")
        .accelerator("CmdOrCtrl+Shift+N")
        .build(app)?;
    let save = MenuItemBuilder::with_id("save", "Save")
        .accelerator("CmdOrCtrl+S")
        .build(app)?;
    let save_as = MenuItemBuilder::with_id("save-as", "Save As…")
        .accelerator("CmdOrCtrl+Shift+S")
        .build(app)?;
    let file = SubmenuBuilder::new(app, "File")
        .item(&open)
        .item(&import)
        .item(&new_workspace)
        .separator()
        .item(&save)
        .item(&save_as)
        .separator()
        .close_window();
    // On macOS, Settings belongs in the application menu.
    #[cfg(not(target_os = "macos"))]
    let file = file.separator().item(&settings).separator().quit();
    let file = file.build()?;

    let reverse_complement = MenuItemBuilder::with_id("reverse-complement", "Reverse Complement").build(app)?;
    let set_origin = MenuItemBuilder::with_id("set-origin", "Set Origin Here").build(app)?;
    let edit = SubmenuBuilder::new(app, "Edit")
        .undo()
        .redo()
        .separator()
        .cut()
        .item(&copy_top)
        .item(&copy_bottom)
        .item(&copy_protein)
        .paste()
        .item(&select_all)
        .separator()
        .item(&reverse_complement)
        .item(&set_origin)
        .build()?;
    // "=" so ⌘+ works without Shift on a US keyboard.
    let text_larger = MenuItemBuilder::with_id("text-larger", "Larger Text")
        .accelerator("CmdOrCtrl+=")
        .build(app)?;
    let text_smaller = MenuItemBuilder::with_id("text-smaller", "Smaller Text")
        .accelerator("CmdOrCtrl+-")
        .build(app)?;
    let view = SubmenuBuilder::new(app, "View")
        .item(&view_map)
        .item(&view_sequence)
        .item(&view_trace)
        .separator()
        .item(&text_larger)
        .item(&text_smaller)
        .separator()
        .fullscreen()
        .build()?;
    let add_primer = MenuItemBuilder::with_id("add-primer", "Add Primer…")
        .accelerator("CmdOrCtrl+Shift+P")
        .build(app)?;
    let add_feature = MenuItemBuilder::with_id("add-feature", "Add Feature…")
        .accelerator("CmdOrCtrl+T")
        .build(app)?;
    let show_features = MenuItemBuilder::with_id("show-features", "Show All Features")
        .accelerator("CmdOrCtrl+Shift+F")
        .build(app)?;
    let add_trace = MenuItemBuilder::with_id("add-trace", "Add Trace…")
        .accelerator("CmdOrCtrl+Shift+T")
        .build(app)?;
    let features = SubmenuBuilder::new(app, "Features")
        .item(&add_feature)
        .item(&add_trace)
        .separator()
        .item(&show_features)
        .build()?;
    let show_primers = MenuItemBuilder::with_id("show-primers", "Show All Primers")
        .accelerator("CmdOrCtrl+Shift+R")
        .build(app)?;
    let simulate_pcr = MenuItemBuilder::with_id("simulate-pcr", "Simulate PCR…")
        .accelerator("CmdOrCtrl+Shift+M")
        .build(app)?;
    let digest = MenuItemBuilder::with_id("digest", "Digest…")
        .accelerator("CmdOrCtrl+Shift+D")
        .build(app)?;
    let ligate = MenuItemBuilder::with_id("ligate", "Ligate…")
        .accelerator("CmdOrCtrl+Shift+L")
        .build(app)?;
    let flow_chart = MenuItemBuilder::with_id("workflow", "Workflow")
        .accelerator("CmdOrCtrl+Shift+E")
        .build(app)?;
    let cloning = SubmenuBuilder::new(app, "Cloning")
        .item(&simulate_pcr)
        .separator()
        .item(&digest)
        .item(&ligate)
        .separator()
        .item(&flow_chart)
        .build()?;

    let primers = SubmenuBuilder::new(app, "Primers")
        .item(&add_primer)
        .separator()
        .item(&show_primers)
        .build()?;
    let window = SubmenuBuilder::new(app, "Window").minimize().maximize().build()?;

    let menu = MenuBuilder::new(app);
    #[cfg(target_os = "macos")]
    let menu = menu.item(
        &SubmenuBuilder::new(app, "OpenGene")
            .about(None)
            .separator()
            .item(&settings)
            .separator()
            .services()
            .separator()
            .hide()
            .hide_others()
            .show_all()
            .separator()
            .quit()
            .build()?,
    );
    let menu = menu
        .items(&[&file, &edit, &view, &features, &primers, &cloning, &window])
        .build()?;
    app.set_menu(menu)?;
    Ok(())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let app = tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_clipboard_manager::init())
        .manage(PendingFiles(Mutex::new(command_line_files())))
        .manage(Windows::default())
        .setup(|app| {
            build_menu(app.handle())?;
            Ok(())
        })
        .on_menu_event(|app, event| {
            let id = event.id().as_ref();
            let result = match id {
                "show-features" => show_features_window(app),
                "show-primers" => show_side_window(app, PRIMERS_WINDOW, "Primers", (720.0, 520.0)),
                "settings" => show_side_window(app, SETTINGS_WINDOW, "Settings", (560.0, 420.0)),
                "new-workspace" => create_window(app, "workspace", WindowInit::default()).map(|_| ()),
                // Every other command is for the window being worked in.
                _ => match command_target(app) {
                    Some(window) => app.emit_to(window.label(), "menu", id),
                    // No window at all: Open starts a fresh sequence window.
                    None if id == "open" => create_window(app, "sequence", WindowInit::default()).map(|_| ()),
                    None => Ok(()),
                },
            };
            if let Err(err) = result {
                eprintln!("menu command {id} failed: {err}");
            }
        })
        .on_window_event(|window, event| {
            let app = window.app_handle();
            let label = window.label();
            match event {
                WindowEvent::Focused(true) if is_document_window(label) => {
                    *app.state::<Windows>().last_focused.lock().unwrap() = Some(label.to_string());
                }
                // The Features window shows a document window's features:
                // close it with the last one.
                WindowEvent::Destroyed if is_document_window(label) => {
                    let others = document_windows(app).into_iter().any(|w| w.label() != label);
                    if !others {
                        for label in [FEATURES_WINDOW, PRIMERS_WINDOW] {
                            if let Some(list) = app.get_webview_window(label) {
                                let _ = list.close();
                            }
                        }
                    }
                }
                _ => {}
            }
        })
        .invoke_handler(tauri::generate_handler![
            open_sequence_file,
            take_pending_files,
            new_window,
            take_window_init,
            list_workspaces,
            add_to_workspace,
            save_sequence_file,
            save_text_file,
            append_text_file,
            read_text_file,
            web::fetch_web,
            web::save_in_folder,
            web::download_dir,
            web::set_download_dir,
            align_read
        ])
        .build(tauri::generate_context!())
        .expect("error while starting OpenGene");

    app.run(|_app, _event| {
        // Clicking the Dock icon with no windows open starts a sequence window.
        #[cfg(target_os = "macos")]
        if let tauri::RunEvent::Reopen { has_visible_windows: false, .. } = _event
            && document_windows(_app).is_empty()
        {
            let _ = create_window(_app, "sequence", WindowInit::default());
        }
        // macOS delivers double-clicked files as an event rather than as
        // command-line arguments.
        #[cfg(target_os = "macos")]
        if let tauri::RunEvent::Opened { urls } = _event {
            let paths = urls
                .iter()
                .filter_map(|url| url.to_file_path().ok())
                .map(|p| p.to_string_lossy().into_owned())
                .collect();
            queue_files(_app, paths);
        }
    });
}
