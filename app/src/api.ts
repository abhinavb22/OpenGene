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
import { PROTOCOL_FORMAT, parseProtocolFile, protocolJson } from "./lib/protocolFile";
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
import { mergeReads } from "./lib/reads";
import { OLD_WORKSPACE_EXTENSION, WORKSPACE_EXTENSION, WORKSPACE_FORMAT, buildWorkspaceFile, isWorkspacePath, parseWorkspaceFile, primerKey, primerLibrary, remapWorkflow } from "./lib/workspaceFile";
import { primersTsv } from "./lib/primerExport";
import { loadRepository, repositoryEntry } from "./lib/primerRepository";
import { runOrder, type Catalogue, type Protocol, type ProtocolRun } from "./lib/protocol";
import { useWorkspace } from "./store";
import type { DocStore } from "./store";
import type { Alignment, Feature, OpenedFile, SeqRecord } from "./types";

export const inDesktopApp = "__TAURI_INTERNALS__" in window;

/** This window's label: "main" or "seq-N" (a sequence window), "workspace-N", or "features". */
export const windowLabel: string = inDesktopApp
  ? getCurrentWindow().label
  : location.hash === "#workspace"
    ? "workspace-1"
    : "main";

/**
 * Two kinds of window: a sequence window shows one sequence on its own; a
 * project space window holds several, in up to four panes.
 */
export const windowKind: "sequence" | "workspace" = windowLabel.startsWith("workspace-") ? "workspace" : "sequence";

const SEQUENCE_EXTENSIONS = ["gb", "gbk", "genbank", "gbff", "fa", "fasta", "fna", "fas", "dna", "ab1"];
export const TRACE_EXTENSIONS = ["ab1"];

/** Open a file into the project space and show it. Returns false if it could not be read. */
export async function openPath(path: string, { quiet = false } = {}): Promise<boolean> {
  // Dropped, double-clicked or chosen: a project space file is not a sequence.
  if (isWorkspacePath(path)) {
    await openWorkspacePath(path);
    return true;
  }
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

/** File types a sequencing result can come in: Sanger traces, Nanopore FASTA/FASTQ, or a GenBank of the consensus. */
export const READ_EXTENSIONS = ["ab1", "fa", "fasta", "fna", "fas", "fastq", "fq", "gb", "gbk", "genbank", "dna"];

/** What an alignment window shows. */
export interface AlignmentView {
  referenceName: string;
  reference: string;
  readName: string;
  read: string;
  alignment: Alignment;
  /** Which program placed the read. */
  aligner: string;
  /** The sequence's features, drawn under it in the alignment. */
  features?: Feature[];
}

/** Asks for a sequencing result file and reads every record in it. */
export async function chooseReadRecords(): Promise<{ path: string; records: SeqRecord[] } | null> {
  if (!inDesktopApp) return null;
  const path = await open({ multiple: false, filters: [{ name: "Sequencing result", extensions: READ_EXTENSIONS }] });
  if (typeof path !== "string") return null;
  try {
    return { path, records: await invoke<SeqRecord[]>("read_all_records", { path }) };
  } catch (err) {
    useWorkspace.getState().setError(`Could not open ${path.split(/[\\/]/).pop()}: ${String(err)}`);
    return null;
  }
}

/** A file's date for a linked read: when it was created, or last changed where the filesystem keeps no creation time. */
export async function readFileDate(path: string): Promise<{ date: string; kind: "created" | "modified" }> {
  try {
    const d = await invoke<{ created: number | null; modified: number | null }>("file_dates", { path });
    if (d.created != null) return { date: new Date(d.created).toISOString(), kind: "created" };
    if (d.modified != null) return { date: new Date(d.modified).toISOString(), kind: "modified" };
  } catch {
    // Falls through to now: the date can be edited in the dialog.
  }
  return { date: new Date().toISOString(), kind: "modified" };
}

/** Opens a window with one read aligned to its sequence. */
export async function openAlignmentWindow(view: AlignmentView): Promise<void> {
  if (!inDesktopApp) return;
  await invoke("open_alignment_window", { title: `${view.readName} → ${view.referenceName}`, alignment: view });
}

/** In an alignment window: what it was opened to show. */
export async function takeAlignmentView(): Promise<AlignmentView | null> {
  if (!inDesktopApp) return null;
  const init = await invoke<{ alignment?: AlignmentView | null }>("take_window_init");
  return init.alignment ?? null;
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

/** Add files to this project space window. */
export async function addPaths(paths: string[]): Promise<void> {
  for (const path of paths) await openPath(path);
}

/**
 * Open files "directly" (Open…, Finder, dropping on a sequence window): each
 * becomes a tab in this window.
 */
export async function openFiles(paths: string[]): Promise<void> {
  // Every file becomes a tab of this window, sequence window or project space alike.
  await addPaths(paths);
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
    const fileName = await invoke<string>("save_sequence_file", { path, record: mergeReads(doc.record) });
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

/** Reads a workflow saved as JSON into a new workflow of this project space. */
export async function loadProtocol(): Promise<void> {
  const workspace = useWorkspace.getState();
  if (!inDesktopApp) {
    workspace.showNotice("Loading a workflow needs the desktop app.");
    return;
  }
  const path = (await open({
    title: "Load workflow",
    multiple: false,
    filters: [{ name: "OpenGene workflow", extensions: ["json"] }],
  })) as string | null;
  if (!path) return;
  try {
    loadProtocolText(path, await invoke<string>("read_text_file", { path }));
  } catch (err) {
    workspace.setError(String(err instanceof Error ? err.message : err));
  }
}

/** Puts a workflow file's text into a new workflow of this window. Throws if it is not one. */
function loadProtocolText(path: string, text: string): void {
  const workspace = useWorkspace.getState();
  const loaded = parseProtocolFile(text);
  const missing: string[] = [];
  const steps = loaded.protocol.steps.map((step) => {
    const from = loaded.sources[step.id];
    if (!from) return step;
    // Use the sequence if it is already open here; otherwise open the one the file carried.
    const found = useWorkspace
      .getState()
      .docs.find((d) => {
        const r = d.store.getState().doc.record;
        return r.name === from.name && (!from.record || r.sequence === from.record.sequence);
      });
    if (found) return { ...step, source: String(found.id) };
    if (!from.record) {
      missing.push(from.name || "a sequence");
      return step;
    }
    const id = useWorkspace
      .getState()
      .addDocument({ path: "", fileName: `${from.record.name}.gb`, record: from.record, recordCount: 1 });
    return { ...step, source: String(id) };
  });
  const fileTitle = (path.split(/[\\/]/).pop() ?? "").replace(/\.json$/i, "");
  useWorkspace.getState().newWorkflow(loaded.title || fileTitle || undefined);
  useWorkspace.getState().setProtocol({ steps });
  workspace.showNotice(
    missing.length
      ? `Loaded ${loaded.title || fileTitle}; open ${missing.join(", ")} and choose it in the Sequence step.`
      : `Loaded ${loaded.title || fileTitle}`,
  );
}

/** The file this window's project space was opened from or last saved to. */
let workspaceFilePath: string | null = null;

/** Saves everything in this project space (sequences, primers, workflows) as one .ogp file. */
export async function saveWorkspace(saveAs = false): Promise<void> {
  const ws = useWorkspace.getState();
  if (!inDesktopApp) {
    ws.showNotice("Saving a project space needs the desktop app.");
    return;
  }
  const name = ws.windowName ?? defaultWorkspaceName;
  // Save writes straight to the file this project space came from or was last saved
  // to. One opened from an older .json or .ogspace asks once, to become an .ogp beside it.
  const legacy = workspaceFilePath !== null && /\.(json|ogspace)$/i.test(workspaceFilePath);
  const path =
    (!saveAs && !legacy && workspaceFilePath) ||
    (await save({
      title: "Save project space",
      defaultPath: legacy
        ? workspaceFilePath!.replace(/\.(json|ogspace)$/i, `.${WORKSPACE_EXTENSION}`)
        : `${name.replace(/[\\/:*?"<>|]+/g, "_")}.${WORKSPACE_EXTENSION}`,
      filters: [{ name: "OpenGene project space", extensions: [WORKSPACE_EXTENSION] }],
    }));
  if (!path) return;
  try {
    const file = buildWorkspaceFile({
      name,
      docs: ws.docs.map((d) => {
        const s = d.store.getState();
        return { id: d.id, fileName: s.doc.fileName, edited: s.edited, record: s.doc.record, role: d.role };
      }),
      workflows: ws.workflows,
      primerGroups: { groups: ws.primerGroups, of: ws.primerGroupOf },
    });
    const fileName = await invoke<string>("save_text_file", { path, text: JSON.stringify(file, null, 2) });
    workspaceFilePath = path;
    ws.showNotice(`Saved project space ${fileName}`);
  } catch (err) {
    ws.setError(String(err));
  }
}

/** Saves every primer of the project space as a tab-separated table (workspace_name_primers.tsv by default). */
export async function exportPrimersTsv(): Promise<void> {
  const ws = useWorkspace.getState();
  if (!inDesktopApp) {
    ws.showNotice("Exporting primers needs the desktop app.");
    return;
  }
  const primers = primerLibrary(ws.docs.map((d) => ({ record: d.store.getState().doc.record })));
  if (!primers.length) {
    ws.showNotice("There are no primers to export.");
    return;
  }
  const name = (ws.windowName ?? defaultWorkspaceName).replace(/[\\/:*?"<>|]+/g, "_");
  const path = await save({
    title: "Export primers",
    defaultPath: `${name}_primers.tsv`,
    filters: [{ name: "Tab-separated values", extensions: ["tsv"] }],
  });
  if (!path) return;
  try {
    const repo = loadRepository();
    const text = primersTsv(
      primers,
      (p) => ws.primerGroupOf[primerKey(p)] ?? null,
      (p) => repositoryEntry(repo, p) ?? null,
    );
    const fileName = await invoke<string>("save_text_file", { path, text });
    ws.showNotice(`Exported ${primers.length} ${primers.length === 1 ? "primer" : "primers"} to ${fileName}`);
  } catch (err) {
    ws.setError(String(err));
  }
}

/** Saves the whole central repository as a tab-separated table. */
export async function exportRepositoryTsv(): Promise<void> {
  const ws = useWorkspace.getState();
  if (!inDesktopApp) {
    ws.showNotice("Exporting primers needs the desktop app.");
    return;
  }
  const repo = loadRepository();
  if (!repo.length) {
    ws.showNotice("The repository is empty.");
    return;
  }
  const path = await save({
    title: "Export primer repository",
    defaultPath: "opengene_primer_repository.tsv",
    filters: [{ name: "Tab-separated values", extensions: ["tsv"] }],
  });
  if (!path) return;
  try {
    const rows = repo.map((e) => ({ ...e, on: [e.target] }));
    const text = primersTsv(rows, null, (p) => repositoryEntry(repo, p) ?? null);
    const fileName = await invoke<string>("save_text_file", { path, text });
    ws.showNotice(`Exported ${repo.length} ${repo.length === 1 ? "primer" : "primers"} to ${fileName}`);
  } catch (err) {
    ws.setError(String(err));
  }
}

/** Project space files opened in this window, so the same one is not opened twice. */
const openedWorkspaces = new Set<string>();

/** Opens a saved project space file chosen by the user (File → Open Project Space…). */
export async function openWorkspace(): Promise<void> {
  const ws = useWorkspace.getState();
  if (!inDesktopApp) {
    ws.showNotice("Opening a project space needs the desktop app.");
    return;
  }
  const path = (await open({
    title: "Open project space",
    multiple: false,
    // Project spaces were .json, then .ogspace, before .ogp.
    filters: [{ name: "OpenGene project space", extensions: [WORKSPACE_EXTENSION, OLD_WORKSPACE_EXTENSION, "json"] }],
  })) as string | null;
  if (path) await openWorkspacePath(path);
}

/** True when this window holds nothing: no sequences and no workflows. */
function windowIsEmpty(): boolean {
  const s = useWorkspace.getState();
  return s.docs.length === 0 && s.workflows.length === 0;
}

/**
 * A project space file goes into this window only when it is an empty project space
 * window; otherwise it gets a project space window of its own. On macOS that is a
 * native tab beside another project space, but never a tab of a sequence window.
 */
async function openWorkspacePath(path: string): Promise<void> {
  if (windowKind === "workspace" && windowIsEmpty()) return loadWorkspacePath(path);
  try {
    const asTab = windowKind === "workspace";
    await invoke("new_window", { kind: "workspace", paths: [], docs: [], name: null, workspace: path, asTab });
  } catch (err) {
    useWorkspace.getState().setError(String(err));
  }
}

/** Reads a saved project space file into this window: its sequences, primers and workflows. */
async function loadWorkspacePath(path: string): Promise<void> {
  const ws = useWorkspace.getState();
  // Forget the record once the project space has been emptied, so it can be reopened.
  if (useWorkspace.getState().docs.length === 0 && useWorkspace.getState().workflows.length === 0) openedWorkspaces.clear();
  if (openedWorkspaces.has(path)) {
    ws.showNotice("That project space is already open.");
    return;
  }
  try {
    const file = parseWorkspaceFile(await invoke<string>("read_text_file", { path }));
    workspaceFilePath = path;
    const ids = new Map<number, number>();
    let newSeqs = 0;
    let newFlows = 0;
    for (const s of file.sequences) {
      // Already open (opened from this same project space before): reuse it.
      const dup = useWorkspace.getState().docs.find((d) => {
        const st = d.store.getState().doc;
        return st.fileName === s.fileName && st.record.name === s.record.name && st.record.sequence === s.record.sequence;
      });
      if (dup) {
        ids.set(s.id, dup.id);
        continue;
      }
      newSeqs++;
      const role = s.role === "generated" || s.role === "final" ? s.role : "source";
      const id = useWorkspace
        .getState()
        .addDocument({ path: "", fileName: s.fileName, record: s.record, recordCount: 1 }, role);
      ids.set(s.id, id);
      if (s.edited) useWorkspace.getState().docs.find((d) => d.id === id)?.store.setState({ edited: true });
    }
    for (const w of file.workflows) {
      const m = remapWorkflow(w, ids);
      const now = useWorkspace.getState();
      if (now.workflows.some((x) => x.name === m.name && JSON.stringify(x.protocol) === JSON.stringify(m.protocol))) continue;
      newFlows++;
      const id = now.newWorkflow(m.name, m.manual);
      now.setProtocol(m.protocol);
      if (m.outputs) now.setWorkflowOutputs(id, m.outputs);
    }
    if (file.primerGroups) useWorkspace.getState().loadPrimerGroups(file.primerGroups.groups, file.primerGroups.of);
    openedWorkspaces.add(path);
    const after = useWorkspace.getState();
    after.setWorkspaceView("panes");
    if (file.name && !after.windowName) renameWorkspace(file.name);
    if (newSeqs === 0 && newFlows === 0) {
      after.showNotice(`${file.name ?? "This project space"} is already open.`);
      return;
    }
    after.showNotice(
      `Opened ${file.name ?? "project space"}: ${newSeqs} sequence${newSeqs === 1 ? "" : "s"}, ` +
        `${newFlows} workflow${newFlows === 1 ? "" : "s"}`,
    );
  } catch (err) {
    ws.setError(String(err instanceof Error ? err.message : err));
  }
}

/**
 * Runs a workflow from start to end and puts every sequence it made in the
 * project space: the intermediates and the end products alike. Running again
 * replaces what the last run made.
 */
export function runWorkflow(workflowId: number, protocol: Protocol, run: ProtocolRun): void {
  const ws = useWorkspace.getState();
  const workflow = ws.workflows.find((w) => w.id === workflowId);
  if (!workflow) return;
  const before = { panes: ws.panes, activePane: ws.activePane };

  // Take out what the last run made, unless it has been edited since.
  const kept = new Set<number>();
  for (const id of Object.values(workflow.outputs ?? {})) {
    const doc = ws.docs.find((d) => d.id === id);
    if (!doc) continue;
    if (doc.store.getState().edited) kept.add(id);
    else useWorkspace.getState().removeDocument(id);
  }

  const outputs: Record<string, number> = {};
  const order = runOrder(protocol) ?? [];
  let added = 0;
  for (const stepId of order) {
    const step = protocol.steps.find((s) => s.id === stepId);
    const record = run.results[stepId]?.record;
    if (!step || step.kind === "source" || !record) continue;
    outputs[stepId] = useWorkspace
      .getState()
      .addDocument(
        { path: "", fileName: `${record.name}.gb`, record, recordCount: 1 },
        run.products.includes(stepId) ? "final" : "generated",
      );
    added++;
  }
  // Making sequences must not shuffle what the panes were showing.
  const now = useWorkspace.getState();
  const stillThere = (id: number | null) => id === null || now.docs.some((d) => d.id === id);
  useWorkspace.setState({
    panes: before.panes.map((id) => (stillThere(id) ? id : null)),
    activePane: before.activePane,
  });
  useWorkspace.getState().setWorkflowOutputs(workflowId, outputs);

  const failed = run.failed.length;
  useWorkspace
    .getState()
    .showNotice(
      run.cyclic
        ? "These steps feed one another in a loop, so nothing ran."
        : `Ran ${order.length} step${order.length === 1 ? "" : "s"}: ${added} sequence${added === 1 ? "" : "s"} added to the project space` +
            (failed ? `; ${failed} step${failed === 1 ? "" : "s"} could not run.` : ".") +
            (kept.size ? ` ${kept.size} edited earlier result${kept.size === 1 ? " was" : "s were"} kept.` : ""),
    );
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

/** Process files whose sandbox access was switched back on this session. */
const restoredFiles = new Set<string>();

/** Adds one step to the end of the process file, making it if need be. */
async function addToProcess(step: Step, path: string): Promise<void> {
  const workspace = useWorkspace.getState();
  try {
    // The App Sandbox forgets a picked file when the app quits; its bookmark,
    // kept after each step, gives the access back.
    if (!restoredFiles.has(path)) {
      await invoke("restore_file_access", { path });
      restoredFiles.add(path);
    }
    const existing = await invoke<string>("read_text_file", { path });
    const text = processAddition(existing, step, processTitle(path));
    const fileName = await invoke<string>("append_text_file", { path, text });
    await invoke("keep_file_access", { path }).catch(() => {});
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
  // The macOS panel merges every filter into one allow-list and ignores "*",
  // so a file with no or an unknown extension is greyed out. Files are read
  // by content (detect_format), so on macOS offer every file.
  const isMac = /Mac/.test(navigator.userAgent);
  const paths = await open({
    multiple: true,
    directory: false,
    filters: isMac
      ? undefined
      : [
          { name: "Sequences, workflows and project spaces", extensions: [...SEQUENCE_EXTENSIONS, WORKSPACE_EXTENSION, OLD_WORKSPACE_EXTENSION, "json"] },
          { name: "Sequence files", extensions: SEQUENCE_EXTENSIONS },
          { name: "All files", extensions: ["*"] },
        ],
  });
  return paths ? (Array.isArray(paths) ? paths : [paths]) : [];
}

/**
 * Open…: sequences become tabs of this window, a workflow file becomes a
 * workflow here, and a project space file opens as its own project space (here only
 * if this is an empty project space window).
 */
export async function chooseAndOpen(): Promise<void> {
  if (!inDesktopApp) return openDevSample();
  const sequences: string[] = [];
  for (const path of await choosePaths()) {
    if (!/\.json$/i.test(path)) {
      sequences.push(path);
      continue;
    }
    try {
      const text = await invoke<string>("read_text_file", { path });
      const format = (() => {
        try {
          return (JSON.parse(text) as { format?: unknown } | null)?.format;
        } catch {
          return undefined;
        }
      })();
      if (format === WORKSPACE_FORMAT) await openWorkspacePath(path);
      else if (format === PROTOCOL_FORMAT) loadProtocolText(path, text);
      else throw new Error(`${path.split(/[\\/]/).pop()} is not an OpenGene project space or workflow file.`);
    } catch (err) {
      useWorkspace.getState().setError(String(err instanceof Error ? err.message : err));
    }
  }
  await openFiles(sequences);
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

/** A project space's "Add sequences…": into this project space. */
export async function chooseAndAdd(): Promise<void> {
  if (!inDesktopApp) return openDevSample();
  await addPaths(await choosePaths());
}

// --------------------------------------------------------- Add to Project Space

export interface WorkspaceInfo {
  label: string;
  title: string;
}

export async function listWorkspaces(): Promise<WorkspaceInfo[]> {
  return inDesktopApp ? invoke<WorkspaceInfo[]>("list_workspaces") : [];
}

/** Send a sequence (as it is now, edits included) to an open project space window. */
export async function sendToWorkspace(label: string, doc: OpenedFile): Promise<void> {
  if (inDesktopApp) await invoke("add_to_workspace", { label, doc });
}

/** Open a new project space window, by that name, holding this sequence. */
export async function newWorkspaceWith(doc: OpenedFile, name?: string): Promise<void> {
  if (inDesktopApp) await invoke("new_window", { kind: "workspace", paths: [], docs: [doc], name: name ?? null });
  else window.open(`${location.pathname}#workspace`, "opengene-workspace");
}

/**
 * Show a sequence OpenGene made itself — a PCR product — as a new tab (from a project space, in a window of its own). It has no file behind it until it is saved.
 */
export async function openInNewWindow(doc: OpenedFile): Promise<void> {
  // A sequence window keeps it as another tab; a project space opens it in a window of its own.
  if (inDesktopApp && windowKind === "workspace") await invoke("new_window", { kind: "sequence", paths: [], docs: [doc] });
  else useWorkspace.getState().addDocument(doc);
}

/** Ask before dropping a sequence whose features were changed (there is no Save yet). */
export async function confirmDiscard(name: string): Promise<boolean> {
  const message = `${name} has feature changes that are not saved. Remove it from the project space anyway?`;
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
    // A sequence window's "Add to Project Space".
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
  const init = await invoke<{ paths: string[]; docs: OpenedFile[]; name: string | null; workspace: string | null }>(
    "take_window_init",
  );
  useWorkspace.getState().setWindowName(init.name);
  for (const doc of init.docs) useWorkspace.getState().addDocument(doc);
  if (windowKind === "workspace") await addPaths(init.paths);
  else await openFiles(init.paths);
  if (init.workspace && windowKind === "workspace") await loadWorkspacePath(init.workspace);
  if (windowLabel === "main") await openPending(); // files from Finder or the command line
  return () => unlisten.forEach((u) => u());
}

/** What a project space window is called before anyone names it. */
export const defaultWorkspaceName = `Project Space ${windowLabel.replace("workspace-", "")}`;

/** Give this project space window a name; its title follows at once. */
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
