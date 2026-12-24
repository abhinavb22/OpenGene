// Messages between OpenGene's windows (sequence and project space windows, and
// the Features window). In the desktop app these are Tauri events; in a plain browser
// during development a BroadcastChannel between tabs stands in.

import { emit, listen } from "@tauri-apps/api/event";
import type { Feature, Primer } from "./types";
import type { TmSettings } from "./lib/nebTm";
import type { AppSettings } from "./appSettings";
import type { NewVersion } from "./updates";

const inDesktopApp = "__TAURI_INTERNALS__" in window;
const channel = inDesktopApp ? null : new BroadcastChannel("opengene");

export interface FeaturesState {
  fileName: string | null;
  seqLen: number;
  features: Feature[];
  selectedFeature: number | null;
}

export interface PrimersState {
  fileName: string | null;
  seqLen: number;
  /** The sequence, so the list can tell when a primer no longer matches it. */
  sequence: string;
  primers: Primer[];
  selectedPrimer: number | null;
}

export interface BusEvents {
  /** Main → Features window: what to show. */
  "features-state": FeaturesState;
  /** Features window → main: the window has opened and wants the state. */
  "features-window-ready": null;
  /** Features window → main: a feature was clicked. */
  "feature-clicked": number;
  /** Features window → main: open the dialog to edit a feature (or add one with -1). */
  "feature-edit": number;
  /** Features window → main: copy a feature, so the copy can be moved or renamed. */
  "feature-duplicate": number;
  /** Features window → main: remove a feature. */
  "feature-delete": number;
  /** Main → Primers window: what to show. */
  "primers-state": PrimersState;
  /** Primers window → main: the window has opened and wants the state. */
  "primers-window-ready": null;
  /** Primers window → main: a primer was clicked. */
  "primer-clicked": number;
  /** Primers window → main: open the dialog to edit a primer (or add one with -1). */
  "primer-edit": number;
  /** A sequence or project space window was focused: it now owns the Features window. */
  "active-window": string;
  /** Any window → all: the Tm calculator settings were changed. */
  "tm-settings": TmSettings;
  "app-settings": AppSettings;
  /** Any window → all: a newer version of OpenGene was found. */
  "update-available": NewVersion;
  /** A window that has just opened → all: has a newer version been found? */
  "update-wanted": null;
}

export async function send<K extends keyof BusEvents>(event: K, payload: BusEvents[K]): Promise<void> {
  if (channel) channel.postMessage({ event, payload });
  else await emit(event, payload);
}

export async function receive<K extends keyof BusEvents>(
  event: K,
  handler: (payload: BusEvents[K]) => void,
): Promise<() => void> {
  if (channel) {
    const onMessage = (e: MessageEvent) => {
      if (e.data?.event === event) handler(e.data.payload);
    };
    channel.addEventListener("message", onMessage);
    return () => channel.removeEventListener("message", onMessage);
  }
  return listen<BusEvents[K]>(event, (e) => handler(e.payload));
}
