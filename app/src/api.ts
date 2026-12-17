// The bridge between the interface and the Rust side. In the desktop app the
// Rust core reads files; when the interface runs in a plain browser during
// development, a pre-parsed sample stands in so the views can be worked on.

import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { getCurrentWebview } from "@tauri-apps/api/webview";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { ask, open, save } from "@tauri-apps/plugin-dialog";
import { stepText, type Step } from "./lib/steps";
import { stepDocName, stepMarkdown } from "./lib/stepDoc";
import { protocolDocName, protocolMarkdown } from "./lib/protocolDoc";
import { protocolJson } from "./lib/protocolFile";
import { processAddition, processDocName, stepsIn } from "./lib/processDoc";
import {
  downloadName,
  fastaText,
  parseLocus,
  parseSequences,
  type DatabaseId,
  type Found,
  type SeqKind,
} from "./lib/sgd";
import { appSettings, useAppSettings } from "./appSettings";
import type { Catalogue, Protocol, ProtocolRun } from "./lib/protocol";
import { useWorkspace } from "./store";
import type { DocStore } from "./store";
import type { Alignment, OpenedFile, SeqRecord } from "./types";

export const inDesktopApp = "__TAURI_INTERNALS__" in window;

/** This window's label: "main" or "seq-N" (a sequence window), "workspace-N", or "features". */
export const windowLabel: string = inDesktopApp
  ? getCurrentWindow().label
  : location.hash === "#workspace"
    ? "workspace-1"
    : "main";

/**
 * Two kinds of window: a sequence window shows one sequence on its own; a
 * workspace window holds several, in up to four panes.
 */
export const windowKind: "sequence" | "workspace" = windowLabel.startsWith("workspace-") ? "workspace" : "sequence";

const SEQUENCE_EXTENSIONS = ["gb", "gbk", "genbank", "gbff", "fa", "fasta", "fna", "fas", "ab1"];
export const TRACE_EXTENSIONS = ["ab1"];

/** Open a file into the workspace and show it. Returns false if it could not be read. */
export async function openPath(path: string, { quiet = false } = {}): Promise<boolean> {
  try {
    const file = await invoke<OpenedFile>("open_sequence_file", { path });
    useWorkspace.getState().addDocument(file);
    return true;
  } catch (err) {
    const name = path.split(/[\\/]/).pop();
    if (!quiet) useWorkspace.getState().setError(`Could not open ${name}: ${String(err)}`);
    return false;
  }
}

/** Where a read sits on a sequence, or null if it does not sit on it at all. */
export async function alignTrace(record: SeqRecord, read: string): Promise<Alignment | null> {
  if (!inDesktopApp) return null;
  return await invoke<Alignment | null>("align_read", {
    reference: record.sequence,
    circular: record.topology === "circular",
    read,
  });
}

/** Opens a trace file chosen by the user, without putting it in a window. */
export async function chooseTraceFile(): Promise<OpenedFile | null> {
  if (!inDesktopApp) return null;
  const path = await open({ multiple: false, filters: [{ name: "Sanger trace", extensions: TRACE_EXTENSIONS }] });
  if (typeof path !== "string") return null;
  try {
    return await invoke<OpenedFile>("open_sequence_file", { path });
  } catch (err) {
    useWorkspace.getState().setError(`Could not open ${path.split(/[\\/]/).pop()}: ${String(err)}`);
    return null;
  }
}

/** Add files to this workspace window. */
export async function addPaths(paths: string[]): Promise<void> {
  for (const path of paths) await openPath(path);
}

/** Each file in a sequence window of its own. */
async function openInNewWindows(paths: string[]): Promise<void> {
  for (const path of paths) await invoke("new_window", { kind: "sequence", paths: [path], docs: [] });
}

/**
 * Open files "directly" (Open…, Finder, dropping on a sequence window): each
 * becomes a sequence window. An empty sequence window takes the first one.
 */
export async function openFiles(paths: string[]): Promise<void> {
  if (!paths.length) return;
  const empty = windowKind === "sequence" && useWorkspace.getState().docs.length === 0;
  if (empty) {
    await openPath(paths[0]);
    await openInNewWindows(paths.slice(1));
  } else await openInNewWindows(paths);
}

/**
 * Save a sequence as GenBank. File → Save writes back to the file it came
 * from (asking for a name the first time, or when it was read from FASTA);
 * Save As… always asks.
 */
export async function saveDoc(store: DocStore, { saveAs = false } = {}): Promise<void> {
  const { doc, markSaved } = store.getState();
  const workspace = useWorkspace.getState();
  if (!inDesktopApp) {
    workspace.showNotice("Saving needs the desktop app.");
    return;
  }
  let path: string | null = doc.path;
  const genbankPath = /\.(gb|gbk|genbank|gbff)$/i.test(doc.path);
  if (saveAs || !genbankPath || !doc.path) {
    path = await save({
      title: saveAs ? "Save As" : "Save",
      defaultPath: suggestedGenBankPath(doc),
      filters: [{ name: "GenBank", extensions: ["gb", "gbk"] }],
    });
  }
  if (!path) return;
  try {
    const fileName = await invoke<string>("save_sequence_file", { path, record: doc.record });
    markSaved(path, fileName);
    workspace.showNotice(`Saved ${fileName}`);
  } catch (err) {
    workspace.setError(String(err));
  }
}

/**
 * Write a cloning step out as JSON. Asks where to put it, and says so in the
 * status bar; a step nobody wants is simply cancelled.
 */
/** A workflow as a Markdown page: the diagram, the steps, what it makes. */
export async function saveProtocol(
  protocol: Protocol,
  run: ProtocolRun,
  catalogue: Catalogue,
  title: string,
): Promise<void> {
  const workspace = useWorkspace.getState();
  if (!inDesktopApp) {
    workspace.showNotice("Saving the plan needs the desktop app.");
    return;
  }
  const path = await save({
    title: "Save plan",
    defaultPath: protocolDocName(title),
    filters: [
      { name: "Markdown", extensions: ["md"] },
      { name: "OpenGene plan (data)", extensions: ["json"] },
    ],
  });
  if (!path) return;
  try {
    const text = path.toLowerCase().endsWith(".json")
      ? protocolJson(protocol, run, catalogue, { title })
      : protocolMarkdown(protocol, run, catalogue, { title });
    const fileName = await invoke<string>("save_text_file", { path, text });
    workspace.showNotice(`Saved ${fileName}`);
  } catch (err) {
    workspace.setError(String(err));
  }
}

/**
 * Where the process file is. Picking a new one starts a fresh document;
 * picking one that is there carries on adding to it.
 */
export async function chooseProcessFile(mode: "new" | "existing" = "new"): Promise<string | null> {
  const workspace = useWorkspace.getState();
  if (!inDesktopApp) {
    workspace.showNotice("Keeping a process file needs the desktop app.");
    return null;
  }
  const filters = [{ name: "Markdown", extensions: ["md"] }];
  const path =
    mode === "new"
      ? await save({ title: "New process file", defaultPath: processDocName(), filters })
      : ((await open({ title: "Add to a process file", multiple: false, filters })) as string | null);
  if (!path) return null;
  useAppSettings.getState().setAppSettings({ processFile: path });
  return path;
}

/** A process file's title, taken from what the file is called. */
export function processTitle(path: string): string {
  const name = (path.split(/[\\/]/).pop() ?? path).replace(/\.md$/i, "");
  return name.replace(/[_-]+/g, " ").trim() || "Cloning process";
}

/** Adds one step to the end of the process file, making it if need be. */
async function addToProcess(step: Step, path: string): Promise<void> {
  const workspace = useWorkspace.getState();
  try {
    const existing = await invoke<string>("read_text_file", { path });
    const text = processAddition(existing, step, processTitle(path));
    const fileName = await invoke<string>("append_text_file", { path, text });
    workspace.showNotice(`Step ${stepsIn(existing) + 1} added to ${fileName}`);
  } catch (err) {
    workspace.setError(String(err));
  }
}

export async function saveStep(step: Step): Promise<void> {
  const workspace = useWorkspace.getState();
  if (!inDesktopApp) {
    workspace.showNotice("Saving a step needs the desktop app.");
    return;
  }
  // One process file for the whole scheme, when that is how it is set up.
  const { processFile } = appSettings();
  if (processFile) return addToProcess(step, processFile);
  const path = await save({
    title: "Save step",
    defaultPath: stepDocName(step),
    filters: [
      { name: "Markdown", extensions: ["md"] },
      { name: "OpenGene step (data)", extensions: ["json"] },
    ],
  });
  if (!path) return;
  // Markdown by default, for reading; the extension chosen decides, so saving
  // the same step as .json still writes the data file.
  const text = path.toLowerCase().endsWith(".json") ? stepText(step) : stepMarkdown(step);
  try {
    const fileName = await invoke<string>("save_text_file", { path, text });
    workspace.showNotice(`Saved ${fileName}`);
  } catch (err) {
    workspace.setError(String(err));
  }
}

/** The same folder and name as the open file, but with a .gb ending. */
function suggestedGenBankPath(doc: OpenedFile): string {
  const base = (doc.path || doc.fileName || doc.record.name || "sequence").replace(/\.[^./\\]*$/, "");
  return `${base}.gb`;
}

async function choosePaths(): Promise<string[]> {
  const paths = await open({
    multiple: true,
    directory: false,
    filters: [
      { name: "Sequence files", extensions: SEQUENCE_EXTENSIONS },
      { name: "All files", extensions: ["*"] },
    ],
  });
  return paths ? (Array.isArray(paths) ? paths : [paths]) : [];
}

/** File → Open…: sequence windows. */
export async function chooseAndOpen(): Promise<void> {
  if (!inDesktopApp) return openDevSample();
  await openFiles(await choosePaths());
}

// ------------------------------------------------- Fetching from a database

/**
 * Looks a gene up: first the record itself, which settles what the gene is
 * and what its id is, then its sequences under that id. The desktop shell
 * does the fetching, so the only places that can be reached are the ones it
 * knows about.
 */
export async function lookUp(database: DatabaseId, query: string): Promise<Found> {
  if (!inDesktopApp) throw new Error("Fetching sequences needs the desktop app.");
  const locus = parseLocus(JSON.parse(await invoke<string>("fetch_web", { database, what: "locus", query })));
  const sequences = await invoke<string>("fetch_web", { database, what: "sequences", query: locus.id });
  const entries = parseSequences(JSON.parse(sequences));
  if (!entries.length) throw new Error(`${locus.name} has no sequences in ${database.toUpperCase()}.`);
  return { database, locus, entries };
}

/** Where fetched sequences are kept. Set in Settings; a folder on this machine. */
export async function downloadFolder(): Promise<string> {
  if (!inDesktopApp) return "";
  return invoke<string>("download_dir");
}

/** Picks that folder. */
export async function chooseDownloadFolder(): Promise<string | null> {
  if (!inDesktopApp) return null;
  const folder = (await open({ title: "Where fetched sequences go", directory: true, multiple: false })) as
    | string
    | null;
  if (!folder) return null;
  return invoke<string>("set_download_dir", { path: folder });
}

/** Writes the chosen sequences into that folder, and says where they went. */
export async function downloadSequences(
  found: Found,
  kinds: SeqKind[],
): Promise<{ path: string; kind: SeqKind }[]> {
  const folder = await downloadFolder();
  const written: { path: string; kind: SeqKind }[] = [];
  for (const entry of found.entries.filter((e) => kinds.includes(e.kind))) {
    const path = await invoke<string>("save_in_folder", {
      folder,
      name: downloadName(found.locus, entry),
      text: fastaText(found.locus, entry),
    });
    written.push({ path, kind: entry.kind });
  }
  return written;
}

/** A workspace's "Add sequences…": into this workspace. */
export async function chooseAndAdd(): Promise<void> {
  if (!inDesktopApp) return openDevSample();
  await addPaths(await choosePaths());
}

// --------------------------------------------------------- Add to Workspace

export interface WorkspaceInfo {
  label: string;
  title: string;
}

export async function listWorkspaces(): Promise<WorkspaceInfo[]> {
  return inDesktopApp ? invoke<WorkspaceInfo[]>("list_workspaces") : [];
}

/** Send a sequence (as it is now, edits included) to an open workspace window. */
export async function sendToWorkspace(label: string, doc: OpenedFile): Promise<void> {
  if (inDesktopApp) await invoke("add_to_workspace", { label, doc });
}

/** Open a new workspace window, by that name, holding this sequence. */
export async function newWorkspaceWith(doc: OpenedFile, name?: string): Promise<void> {
  if (inDesktopApp) await invoke("new_window", { kind: "workspace", paths: [], docs: [doc], name: name ?? null });
  else window.open(`${location.pathname}#workspace`, "opengene-workspace");
}

/**
 * Show a sequence OpenGene made itself — a PCR product — in a window of its
 * own. It has no file behind it until it is saved.
 */
export async function openInNewWindow(doc: OpenedFile): Promise<void> {
  if (inDesktopApp) await invoke("new_window", { kind: "sequence", paths: [], docs: [doc] });
  else useWorkspace.getState().addDocument(doc);
}

/** Ask before dropping a sequence whose features were changed (there is no Save yet). */
export async function confirmDiscard(name: string): Promise<boolean> {
  const message = `${name} has feature changes that are not saved. Remove it from the workspace anyway?`;
  if (!inDesktopApp) return window.confirm(message);
  return ask(message, { title: "Remove sequence", kind: "warning", okLabel: "Remove", cancelLabel: "Cancel" });
}

/** Development only: the sample plasmid, parsed ahead of time by the Rust core. */
export async function openDevSample(): Promise<void> {
  if (!import.meta.env.DEV) return;
  const record = (await import("../dev-fixtures/sample_1.json")).default as OpenedFile["record"];
  useWorkspace.getState().addDocument({ path: "sample_1.gbk", fileName: "YH3VWY_1_sample_1.gbk", record, recordCount: 1 });
}

async function openPending(): Promise<void> {
  await openFiles(await invoke<string[]>("take_pending_files"));
}

/** Hooks up menu commands, handed-over files and sequences, and drag-and-drop. */
export async function connectDesktop(onMenu: (id: string) => void): Promise<() => void> {
  if (!inDesktopApp) return () => {};
  const unlisten = await Promise.all([
    listen<string>("menu", (e) => onMenu(e.payload)),
    listen("files-pending", () => void openPending()),
    // A sequence window's "Add to Workspace".
    listen<OpenedFile>("workspace-add", (e) => {
      if (windowKind === "workspace") useWorkspace.getState().addDocument(e.payload);
    }),
    getCurrentWebview().onDragDropEvent((e) => {
      if (e.payload.type !== "drop" || !e.payload.paths.length) return;
      if (windowKind === "workspace") void addPaths(e.payload.paths);
      else void openFiles(e.payload.paths);
    }),
  ]);
  // What this window was opened with.
  const init = await invoke<{ paths: string[]; docs: OpenedFile[]; name: string | null }>("take_window_init");
  useWorkspace.getState().setWindowName(init.name);
  for (const doc of init.docs) useWorkspace.getState().addDocument(doc);
  if (windowKind === "workspace") await addPaths(init.paths);
  else await openFiles(init.paths);
  if (windowLabel === "main") await openPending(); // files from Finder or the command line
  return () => unlisten.forEach((u) => u());
}

/** What a workspace window is called before anyone names it. */
export const defaultWorkspaceName = `Workspace ${windowLabel.replace("workspace-", "")}`;

/** Give this workspace window a name; its title follows at once. */
export function renameWorkspace(name: string): void {
  useWorkspace.getState().setWindowName(name.trim() || null);
  setWindowTitle(null, useWorkspace.getState().docs.length);
}

/** The title shows what the window holds. */
export function setWindowTitle(fileName: string | null, docCount = 0): void {
  let title: string;
  if (windowKind === "workspace") {
    const called = useWorkspace.getState().windowName ?? defaultWorkspaceName;
    title = `${called}${docCount ? ` — ${docCount} ${docCount === 1 ? "sequence" : "sequences"}` : ""}`;
  } else title = fileName ? `${fileName} — OpenGene` : "OpenGene";
  if (inDesktopApp) void getCurrentWindow().setTitle(title);
  else document.title = title;
}
