// Settings that are not about one sequence: how a plasmid is laid out when
// it is opened, and whether cloning steps are written out. One choice for
// the whole app, kept between sessions, and a change in one window reaches
// the others.

import { create } from "zustand";
import { receive, send } from "./bus";

const KEY = "opengene.app";

export interface AppSettings {
  /** Number a plasmid from its origin of replication when one is labelled. */
  startAtOri: boolean;
  /** Turn a plasmid over when its origin of replication reads backwards. */
  orientToOri: boolean;
  /** Offer to write a record of each PCR, digest and ligation. */
  saveSteps: boolean;
  /**
   * The process file every step is added to, if the user keeps one: a single
   * Markdown document holding the whole scheme, a step at a time. Null means
   * each step is saved on its own, wherever the save dialog is pointed.
   */
  processFile: string | null;
}

export const DEFAULT_APP_SETTINGS: AppSettings = {
  startAtOri: true,
  orientToOri: true,
  saveSteps: false,
  processFile: null,
};

function stored(): AppSettings {
  try {
    const saved = JSON.parse(localStorage.getItem(KEY) ?? "null") as Partial<AppSettings> | null;
    if (!saved) return DEFAULT_APP_SETTINGS;
    const flag = (value: unknown, fallback: boolean) => (typeof value === "boolean" ? value : fallback);
    return {
      startAtOri: flag(saved.startAtOri, DEFAULT_APP_SETTINGS.startAtOri),
      orientToOri: flag(saved.orientToOri, DEFAULT_APP_SETTINGS.orientToOri),
      saveSteps: flag(saved.saveSteps, DEFAULT_APP_SETTINGS.saveSteps),
      processFile: typeof saved.processFile === "string" ? saved.processFile : null,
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
    processFile: state.processFile,
  };
}

export const useAppSettings = create<AppSettingsStore>((set, get) => ({
  ...stored(),
  setAppSettings: (change) => {
    const next = { ...settingsOf(get()), ...change };
    set(next);
    try {
      localStorage.setItem(KEY, JSON.stringify(next));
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
