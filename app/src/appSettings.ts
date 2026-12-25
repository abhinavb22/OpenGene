// Settings that are not about one sequence: how a plasmid is laid out when
// it is opened, and whether cloning steps are written out. One choice for
// the whole app, kept between sessions, and a change in one window reaches
// the others.

import { create } from "zustand";
import { receive, send } from "./bus";

const KEY = "opengene.app";

/**
 * Written with the settings since the plasmid layout rules became off by
 * default. Every save holds all the settings, so in one without this mark a
 * layout rule that is on is most likely the old default, and is not kept.
 */
const LAYOUT_MARK = { layoutOffByDefault: true };

export interface AppSettings {
  /** Number a plasmid from its origin of replication when one is labelled. */
  startAtOri: boolean;
  /** Turn a plasmid over when its origin of replication reads backwards. */
  orientToOri: boolean;
  /** Offer to write a record of each PCR, digest and ligation. */
  saveSteps: boolean;
  /** Add an Insertion-N feature over every run of bases typed, pasted or added. */
  insertionFeatures: boolean;
  /**
   * The process file every step is added to, if the user keeps one: a single
   * Markdown document holding the whole scheme, a step at a time. Null means
   * each step is saved on its own, wherever the save dialog is pointed.
   */
  processFile: string | null;
  /**
   * How a sequencing read linked to a sequence is written in its GenBank file:
   * `compact` keeps only the differences from the sequence (a CIGAR), `full`
   * also writes every base of the read, which other programs can read directly.
   */
  readStorage: "compact" | "full";
  /** Light or dark, or follow the system. */
  appearance: "system" | "light" | "dark";
  /** Look for a newer release on GitHub as the app starts. */
  checkForUpdates: boolean;
}

export const DEFAULT_APP_SETTINGS: AppSettings = {
  startAtOri: false,
  orientToOri: false,
  saveSteps: false,
  insertionFeatures: true,
  processFile: null,
  readStorage: "compact",
  appearance: "system",
  checkForUpdates: true,
};

function stored(): AppSettings {
  try {
    const saved = JSON.parse(localStorage.getItem(KEY) ?? "null") as
      | (Partial<AppSettings> & Partial<typeof LAYOUT_MARK>)
      | null;
    if (!saved) return DEFAULT_APP_SETTINGS;
    const flag = (value: unknown, fallback: boolean) => (typeof value === "boolean" ? value : fallback);
    const layout = saved.layoutOffByDefault ? saved : DEFAULT_APP_SETTINGS;
    return {
      startAtOri: flag(layout.startAtOri, DEFAULT_APP_SETTINGS.startAtOri),
      orientToOri: flag(layout.orientToOri, DEFAULT_APP_SETTINGS.orientToOri),
      saveSteps: flag(saved.saveSteps, DEFAULT_APP_SETTINGS.saveSteps),
      insertionFeatures: flag(saved.insertionFeatures, DEFAULT_APP_SETTINGS.insertionFeatures),
      processFile: typeof saved.processFile === "string" ? saved.processFile : null,
      readStorage: saved.readStorage === "full" ? "full" : "compact",
      appearance: saved.appearance === "light" || saved.appearance === "dark" ? saved.appearance : "system",
      checkForUpdates: flag(saved.checkForUpdates, DEFAULT_APP_SETTINGS.checkForUpdates),
    };
  } catch {
    return DEFAULT_APP_SETTINGS;
  }
}

interface AppSettingsStore extends AppSettings {
  /** Change the settings here, and tell the other windows. */
  setAppSettings: (change: Partial<AppSettings>) => void;
  /** Take settings changed in another window, without sending them back. */
  takeAppSettings: (settings: AppSettings) => void;
}

function settingsOf(state: AppSettings): AppSettings {
  return {
    startAtOri: state.startAtOri,
    orientToOri: state.orientToOri,
    saveSteps: state.saveSteps,
    insertionFeatures: state.insertionFeatures,
    processFile: state.processFile,
    readStorage: state.readStorage,
    appearance: state.appearance,
    checkForUpdates: state.checkForUpdates,
  };
}

export const useAppSettings = create<AppSettingsStore>((set, get) => ({
  ...stored(),
  setAppSettings: (change) => {
    const next = { ...settingsOf(get()), ...change };
    set(next);
    try {
      localStorage.setItem(KEY, JSON.stringify({ ...next, ...LAYOUT_MARK }));
    } catch {
      // Private browsing, or a full disk: the choice just will not stick.
    }
    void send("app-settings", next);
  },
  takeAppSettings: (settings) => set(settings),
}));

/** The settings as a plain object, outside React. */
export function appSettings(): AppSettings {
  return settingsOf(useAppSettings.getState());
}

/** Follow changes made in another window. Call once per window. */
export async function connectAppSettings(): Promise<() => void> {
  return receive("app-settings", (settings) => useAppSettings.getState().takeAppSettings(settings));
}

/** Mark the page light or dark; the stylesheet follows the system when neither is set. */
function applyAppearance(appearance: AppSettings["appearance"]) {
  if (appearance === "system") document.documentElement.removeAttribute("data-theme");
  else document.documentElement.setAttribute("data-theme", appearance);
}
applyAppearance(useAppSettings.getState().appearance);
useAppSettings.subscribe((state, prev) => {
  if (state.appearance !== prev.appearance) applyAppearance(state.appearance);
});
