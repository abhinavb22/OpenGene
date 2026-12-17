// Which Tm calculator the windows use. One choice for the whole app: it is
// kept between sessions, and a change in one window reaches the others.

import { create } from "zustand";
import { receive, send } from "./bus";
import { DEFAULT_TM_SETTINGS, NEB_PRODUCTS, type TmSettings } from "./lib/nebTm";

const KEY = "opengene.tm";

function stored(): TmSettings {
  try {
    const saved = JSON.parse(localStorage.getItem(KEY) ?? "null") as Partial<TmSettings> | null;
    if (!saved) return DEFAULT_TM_SETTINGS;
    const product = NEB_PRODUCTS.some((p) => p.code === saved.product) ? saved.product! : DEFAULT_TM_SETTINGS.product;
    return {
      method: saved.method === "builtin" ? "builtin" : "neb",
      product,
      conc: Number(saved.conc) > 0 ? Number(saved.conc) : DEFAULT_TM_SETTINGS.conc,
      monosalt: Number(saved.monosalt) > 0 ? Number(saved.monosalt) : DEFAULT_TM_SETTINGS.monosalt,
    };
  } catch {
    return DEFAULT_TM_SETTINGS;
  }
}

interface TmStore extends TmSettings {
  /** Change the settings here, and tell the other windows. */
  setTm: (change: Partial<TmSettings>) => void;
  /** Take settings changed in another window, without sending them back. */
  takeTm: (settings: TmSettings) => void;
}

export const useTmSettings = create<TmStore>((set, get) => ({
  ...stored(),
  setTm: (change) => {
    const next: TmSettings = { ...settingsOf(get()), ...change };
    set(next);
    try {
      localStorage.setItem(KEY, JSON.stringify(next));
    } catch {
      // Private browsing, or a full disk: the choice just will not stick.
    }
    void send("tm-settings", next);
  },
  takeTm: (settings) => set(settings),
}));

function settingsOf(state: TmSettings): TmSettings {
  return { method: state.method, product: state.product, conc: state.conc, monosalt: state.monosalt };
}

/** The settings as a plain object, outside React. */
export function tmSettings(): TmSettings {
  return settingsOf(useTmSettings.getState());
}

/** Follow changes made in another window. Call once per window. */
export async function connectTmSettings(): Promise<() => void> {
  return receive("tm-settings", (settings) => useTmSettings.getState().takeTm(settings));
}
