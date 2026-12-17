//! Fetching sequences from the databases the app knows.
//!
//! The windows never reach the network themselves: they name a database and
//! what they want from it, and this builds the address. A database that is
//! not in the list below cannot be asked for anything, so a page in the app
//! can only ever talk to the places listed here.
//!
//! What comes back is handed on as the text it arrived as; reading it is the
//! interface's job (`app/src/lib/sgd.ts`), where it can be tested without a
//! network.

use std::path::{Path, PathBuf};
use std::time::Duration;

/// How long to wait on a database before giving up.
const TIMEOUT: Duration = Duration::from_secs(30);

/// Said of the app, not of the person using it: no one is identified here.
const AGENT: &str = concat!("OpenGene/", env!("CARGO_PKG_VERSION"));

/// A database the app can fetch from, and how its addresses are built.
struct Database {
    name: &'static str,
    /// The record itself, by gene name, systematic name or id.
    locus: &'static str,
    /// Its sequences, by the id the record gives.
    sequences: &'static str,
}

const DATABASES: &[Database] = &[Database {
    name: "sgd",
    locus: "https://www.yeastgenome.org/backend/locus/{}",
    sequences: "https://www.yeastgenome.org/backend/locus/{}/sequence_details",
}];

/// Everything that is not plainly safe in a path is escaped, so a query can
/// never reach past the address it is put into.
fn escaped(query: &str) -> String {
    let mut out = String::with_capacity(query.len());
    for byte in query.trim().bytes() {
        match byte {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'_' | b'.' | b'~' => out.push(byte as char),
            _ => out.push_str(&format!("%{byte:02X}")),
        }
    }
    out
}

fn address(database: &str, what: &str, query: &str) -> Result<String, String> {
    let found = DATABASES
        .iter()
        .find(|d| d.name == database)
        .ok_or_else(|| format!("{database} is not a database OpenGene knows"))?;
    let pattern = match what {
        "locus" => found.locus,
        "sequences" => found.sequences,
        _ => return Err(format!("{what} is not something to ask a database for")),
    };
    if query.trim().is_empty() {
        return Err("Type a name to look for".into());
    }
    Ok(pattern.replace("{}", &escaped(query)))
}

/// Asks a database for one record, and hands back what it says.
#[tauri::command]
pub async fn fetch_web(database: String, what: String, query: String) -> Result<String, String> {
    let url = address(&database, &what, &query)?;
    let client = reqwest::Client::builder()
        .timeout(TIMEOUT)
        .user_agent(AGENT)
        .build()
        .map_err(|e| format!("could not start the request: {e}"))?;
    let answer = client
        .get(&url)
        .send()
        .await
        .map_err(|e| format!("could not reach {database}: {e}"))?;
    let status = answer.status();
    if status == reqwest::StatusCode::NOT_FOUND {
        return Err(format!("{} is not in {}", query.trim(), database.to_uppercase()));
    }
    if !status.is_success() {
        return Err(format!("{} answered {}", database.to_uppercase(), status.as_u16()));
    }
    answer
        .text()
        .await
        .map_err(|e| format!("could not read what {database} sent: {e}"))
}

/// Writes a file into a folder, making the folder if it is not there yet.
/// Returns the whole path, which is what the app shows afterwards.
#[tauri::command]
pub fn save_in_folder(folder: String, name: String, text: String) -> Result<String, String> {
    let safe = name.replace(['/', '\\'], "_");
    let dir = PathBuf::from(&folder);
    std::fs::create_dir_all(&dir).map_err(|e| format!("could not make {folder}: {e}"))?;
    let path = dir.join(safe);
    std::fs::write(&path, text).map_err(|e| format!("could not save {}: {e}", path.display()))?;
    Ok(path.to_string_lossy().into_owned())
}

/// Where fetched sequences are kept. It is a place on this machine rather
/// than a setting of the windows', so it lives in the app's own settings
/// file and is the same wherever the app is opened from.
fn settings_path(app: &tauri::AppHandle) -> Option<PathBuf> {
    use tauri::Manager;
    app.path().app_config_dir().ok().map(|d| d.join("settings.json"))
}

#[tauri::command]
pub fn download_dir(app: tauri::AppHandle) -> String {
    if let Some(path) = settings_path(&app)
        && let Ok(text) = std::fs::read_to_string(&path)
        && let Ok(value) = serde_json::from_str::<serde_json::Value>(&text)
        && let Some(dir) = value.get("downloadDir").and_then(|v| v.as_str())
        && !dir.is_empty()
    {
        return dir.to_owned();
    }
    // Failing that, the folder downloads usually go to.
    let home = std::env::var("HOME").unwrap_or_default();
    let downloads = Path::new(&home).join("Downloads");
    if downloads.is_dir() { downloads.to_string_lossy().into_owned() } else { home }
}

#[tauri::command]
pub fn set_download_dir(app: tauri::AppHandle, path: String) -> Result<String, String> {
    let file = settings_path(&app).ok_or("this machine has nowhere to keep settings")?;
    if let Some(parent) = file.parent() {
        std::fs::create_dir_all(parent).map_err(|e| format!("could not make {}: {e}", parent.display()))?;
    }
    let mut value = std::fs::read_to_string(&file)
        .ok()
        .and_then(|t| serde_json::from_str::<serde_json::Value>(&t).ok())
        .unwrap_or_else(|| serde_json::json!({}));
    value["downloadDir"] = serde_json::Value::String(path.clone());
    std::fs::write(&file, format!("{}\n", serde_json::to_string_pretty(&value).unwrap_or_default()))
        .map_err(|e| format!("could not save settings: {e}"))?;
    Ok(path)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn builds_an_address_for_each_thing_a_database_holds() {
        assert_eq!(
            address("sgd", "locus", "ACT1").unwrap(),
            "https://www.yeastgenome.org/backend/locus/ACT1"
        );
        assert_eq!(
            address("sgd", "sequences", "S000001855").unwrap(),
            "https://www.yeastgenome.org/backend/locus/S000001855/sequence_details"
        );
    }

    #[test]
    fn a_query_cannot_reach_past_the_address_it_is_put_into() {
        let url = address("sgd", "locus", "../../etc/passwd").unwrap();
        assert_eq!(url, "https://www.yeastgenome.org/backend/locus/..%2F..%2Fetc%2Fpasswd");
        // Names with brackets in them, like tRNA genes, still work.
        assert!(address("sgd", "locus", "tP(UGG)A").unwrap().ends_with("tP%28UGG%29A"));
    }

    #[test]
    fn refuses_anything_that_is_not_on_the_list() {
        assert!(address("elsewhere", "locus", "ACT1").is_err());
        assert!(address("sgd", "everything", "ACT1").is_err());
        assert!(address("sgd", "locus", "  ").is_err());
    }
}
