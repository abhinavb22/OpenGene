// Offering a newer release: once as the app starts, if the setting is on, and
// whenever Settings → Check Now is pressed. Rust does the checking, the
// download and the signature check (src-tauri/src/updates.rs).

import { invoke } from "@tauri-apps/api/core";
import { message } from "@tauri-apps/plugin-dialog";
import { create } from "zustand";
import { appSettings } from "./appSettings";
import { receive, send } from "./bus";

const inDesktopApp = "__TAURI_INTERNALS__" in window;

export interface NewVersion {
  version: string;
  current: string;
}

/** The newer version, once one is found, and whether it is being installed. */
export const useUpdate = create<{ found: NewVersion | null; installing: boolean }>(() => ({
  found: null,
  installing: false,
}));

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
    if (found) offer(found);
  } catch (err) {
    console.warn("update check failed:", err);
  }
}

/** Asked for by hand: returns what to say about it. */
export async function checkForUpdateNow(): Promise<string> {
  try {
    const found = await invoke<NewVersion | null>("check_for_update");
    if (!found) return "OpenGene is up to date.";
    offer(found);
    return `Version ${found.version} is available.`;
  } catch (err) {
    return `Could not check for updates: ${String(err)}`;
  }
}

/** Shows the update button in every window. */
function offer(found: NewVersion): void {
  useUpdate.setState({ found });
  void send("update-available", found);
}

/** Keeps this window's update button in step with the others, whichever of them did the checking. */
export async function connectUpdates(): Promise<() => void> {
  const stops = await Promise.all([
    receive("update-available", (found) => useUpdate.setState({ found })),
    receive("update-wanted", () => {
      const { found } = useUpdate.getState();
      if (found) void send("update-available", found);
    }),
  ]);
  // A window opened after the check asks the ones already open.
  if (!useUpdate.getState().found) void send("update-wanted", null);
  return () => stops.forEach((stop) => stop());
}

/** Downloads and installs the update, then restarts the app. */
export async function installUpdate(): Promise<void> {
  if (useUpdate.getState().installing) return;
  useUpdate.setState({ installing: true });
  try {
    await invoke("install_update");
  } catch (err) {
    useUpdate.setState({ installing: false });
    await message(
      `The update could not be installed: ${String(err)}\n\nYou can download it from github.com/abhinavb22/OpenGene/releases.`,
      { title: "Update failed", kind: "error" },
    );
  }
}
