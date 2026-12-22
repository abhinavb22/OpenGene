// Offering a newer release: once as the app starts, if the setting is on, and
// whenever Settings → Check Now is pressed. Rust does the checking, the
// download and the signature check (src-tauri/src/updates.rs).

import { invoke } from "@tauri-apps/api/core";
import { ask, message } from "@tauri-apps/plugin-dialog";
import { appSettings } from "./appSettings";

const inDesktopApp = "__TAURI_INTERNALS__" in window;

interface NewVersion {
  version: string;
  current: string;
}

/** False in a browser, and in the Mac App Store build. */
export async function updatesSupported(): Promise<boolean> {
  return inDesktopApp && (await invoke<boolean>("updates_supported"));
}

/** As the app starts. Being offline is no reason to interrupt, so a failed check says nothing. */
export async function checkForUpdateAtLaunch(): Promise<void> {
  if (!appSettings().checkForUpdates) return;
  try {
    if (!(await updatesSupported())) return;
    const found = await invoke<NewVersion | null>("check_for_update");
    if (found) await offer(found);
  } catch (err) {
    console.warn("update check failed:", err);
  }
}

/** Asked for by hand: returns what to say about it. */
export async function checkForUpdateNow(): Promise<string> {
  try {
    const found = await invoke<NewVersion | null>("check_for_update");
    if (!found) return "OpenGene is up to date.";
    await offer(found);
    return `Version ${found.version} is available.`;
  } catch (err) {
    return `Could not check for updates: ${String(err)}`;
  }
}

async function offer({ version, current }: NewVersion): Promise<void> {
  const yes = await ask(
    `OpenGene ${version} is available; you have ${current}.\n\nInstalling it restarts the app. Save your work in every window first: unsaved changes are lost.`,
    { title: "Update available", kind: "info", okLabel: "Install and Restart", cancelLabel: "Later" },
  );
  if (!yes) return;
  try {
    await invoke("install_update");
  } catch (err) {
    await message(
      `The update could not be installed: ${String(err)}\n\nYou can download it from github.com/abhinavb22/OpenGene/releases.`,
      { title: "Update failed", kind: "error" },
    );
  }
}
