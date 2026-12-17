// App state in two layers:
//
// - The workspace (`useWorkspace`, one for the window): which sequences are
//   open, which pane shows which, how many panes, the text size, notices.
// - One store per open sequence (`DocStore`): its view, selection, ORF
//   settings, dialog. A pane provides its sequence's store to the views
//   inside it through `DocContext`, so two panes never share a selection.

import { createContext, useContext } from "react";
import { create, useStore } from "zustand";
import { createStore, type StoreApi } from "zustand/vanilla";
import type { AlignedTrace, Feature, OpenedFile, Primer, SeqRecord, Selection } from "./types";
import { featureSelection } from "./lib/seq";
import { primerSelection } from "./lib/primers";
import { codonsSelection } from "./lib/copy";
import type { Codon } from "./lib/translate";
import { DEFAULT_FONT_SIZE, FONT_SIZES } from "./lib/sequenceLayout";
import type { EnzymeSet } from "./lib/enzymes";
import { flipSelection, moveSelection, reverseComplementRecord, setOrigin } from "./lib/transform";
import { orientToOri, orientationNotice } from "./lib/orient";
import { withTrace, withoutTrace } from "./lib/trace";
import { EMPTY_PROTOCOL, type Protocol } from "./lib/protocol";
import { appSettings } from "./appSettings";

export type View = "map" | "sequence" | "trace";

/** A workspace window shows either its panes of sequences or a workflow. */
export type WorkspaceView = "panes" | "flow";

/** How wide one base is drawn in the trace view, and the steps its zoom takes. */
export const TRACE_ZOOMS = [6, 10, 16, 24, 36];
export const DEFAULT_TRACE_ZOOM = 16;
/** Stands for a trace file's own chromatogram, as against one added to a sequence. */
export const SELF_TRACE = "self";

/** What the Add/Edit Feature dialog is doing, or null when it is closed. */
export type FeatureDialog = { mode: "add" } | { mode: "edit"; index: number } | null;

/** What the Add/Edit Primer dialog is doing, or null when it is closed. */
export type PrimerDialog = { mode: "add" } | { mode: "edit"; index: number } | null;

export const ALL_FRAMES = [1, 2, 3, -1, -2, -3] as const;
export const DEFAULT_ORF_MIN_LENGTH = 75;

// ------------------------------------------------------------ one sequence

export interface DocState {
  doc: OpenedFile;
  view: View;
  /** null when nothing is selected. */
  selection: Selection | null;
  selectedFeature: number | null;
  /** Amino acids picked in a translation or ORF strip (their DNA is the selection). */
  selectedCodons: Codon[] | null;
  hoveredFeature: number | null;
  showComplement: boolean;
  /** Translations under every coding feature in the sequence view. */
  showTranslations: boolean;
  /** Open reading frames (ATG…stop) in the sequence view. */
  showOrfs: boolean;
  /** Reading frames whose ORFs are shown: 1, 2, 3 (top strand), -1, -2, -3. */
  orfFrames: number[];
  /** ORFs must be longer than this many amino acids. */
  orfMinLength: number;
  featureDialog: FeatureDialog;
  primerDialog: PrimerDialog;
  /** Primers on the map and sequence. */
  showPrimers: boolean;
  selectedPrimer: number | null;
  hoveredPrimer: number | null;
  /** Restriction sites on the map and sequence. */
  showEnzymes: boolean;
  /** Show enzymes that cut at most this many times (1: unique sites). */
  enzymeMaxCuts: number;
  /** Which enzymes to look for. */
  enzymeSet: EnzymeSet;
  /** Features or primers were added, edited or deleted since the file was opened. */
  edited: boolean;
  /** The file the sequence was last saved to, once it has been saved here. */
  savedPath?: string;
  /** What the sequence view is showing now (set by the view; depends on the pane's width). */
  seqLayout: { fontSize: number; basesPerRow: number } | null;
  /** Bumped when another view asks the sequence view to scroll to the selection. */
  revealToken: number;
  /** Which trace the trace view shows: its id, or SELF_TRACE for a trace file's own. */
  selectedTrace: string | null;
  /** How wide one base is drawn in the trace view. */
  traceZoom: number;
  /** The called bases of any traces, under the sequence. */
  showTraces: boolean;

  setView: (view: View) => void;
  select: (selection: Selection | null, opts?: { reveal?: boolean }) => void;
  selectFeature: (index: number, opts?: { reveal?: boolean }) => void;
  selectAll: () => void;
  /** Read the whole sequence the other way round (Edit → Reverse Complement). */
  reverseComplementDoc: () => void;
  /** Number a circular sequence from `at` (Edit → Set Origin Here). */
  setOriginAt: (at: number) => void;
  /** Select amino acids (given in reading order) and the DNA that codes for them. */
  selectCodons: (codons: Codon[]) => void;
  hover: (index: number | null) => void;
  toggleComplement: () => void;
  toggleTranslations: () => void;
  toggleOrfs: () => void;
  setOrfFrames: (frames: number[]) => void;
  setOrfMinLength: (length: number) => void;
  openFeatureDialog: (dialog: FeatureDialog) => void;
  openPrimerDialog: (dialog: PrimerDialog) => void;
  togglePrimers: () => void;
  selectPrimer: (index: number | null, opts?: { reveal?: boolean }) => void;
  hoverPrimer: (index: number | null) => void;
  addPrimer: (primer: Primer) => void;
  updatePrimer: (index: number, primer: Primer) => void;
  deletePrimer: (index: number) => void;
  toggleEnzymes: () => void;
  setEnzymeMaxCuts: (cuts: number) => void;
  setEnzymeSet: (set: EnzymeSet) => void;
  addFeature: (feature: Feature) => void;
  updateFeature: (index: number, feature: Feature) => void;
  deleteFeature: (index: number) => void;
  /** After saving: the file it went to, and no unsaved changes. */
  markSaved: (path: string, fileName: string) => void;
  setSeqLayout: (layout: { fontSize: number; basesPerRow: number }) => void;
  /** Put a trace on this sequence, marking where it sits unless told not to. */
  addTrace: (aligned: AlignedTrace, opts?: { mark?: boolean }) => void;
  /** Take a trace off again, along with the feature that marked it. */
  removeTrace: (id: string) => void;
  selectTrace: (id: string | null) => void;
  setTraceZoom: (px: number) => void;
  toggleTraces: () => void;
}

export type DocStore = StoreApi<DocState>;

export function createDocStore(opened: OpenedFile): DocStore {
  // Files read before primers existed (and FASTA) have no primer list.
  const doc: OpenedFile = { ...opened, record: { ...opened.record, primers: opened.record.primers ?? [] } };
  return createStore<DocState>((set, get) => {
    const withFeatures = (features: Feature[]) => ({
      doc: { ...get().doc, record: { ...get().doc.record, features } },
      featureDialog: null,
      edited: true,
    });
    const withRecord = (record: SeqRecord) => ({
      doc: { ...get().doc, record },
      featureDialog: null,
      primerDialog: null,
      edited: true,
    });
    const withPrimers = (primers: Primer[]) => ({
      doc: { ...get().doc, record: { ...get().doc.record, primers } },
      primerDialog: null,
      edited: true,
    });
    return {
      doc,
      view: doc.record.trace ? "trace" : doc.record.topology === "circular" ? "map" : "sequence",
      selection: null,
      selectedFeature: null,
      selectedCodons: null,
      hoveredFeature: null,
      showComplement: true,
      showTranslations: false,
      showOrfs: false,
      orfFrames: [...ALL_FRAMES],
      orfMinLength: DEFAULT_ORF_MIN_LENGTH,
      featureDialog: null,
      primerDialog: null,
      showPrimers: true,
      selectedPrimer: null,
      hoveredPrimer: null,
      showEnzymes: true,
      enzymeMaxCuts: 1,
      enzymeSet: "commercial",
      edited: false,
      seqLayout: null,
      revealToken: 0,
      // A trace file opens on its own chromatogram; a sequence with traces
      // added opens on the first of them.
      selectedTrace: doc.record.trace ? SELF_TRACE : (doc.record.traces?.[0]?.id ?? null),
      traceZoom: DEFAULT_TRACE_ZOOM,
      showTraces: true,

      setView: (view) => set({ view, revealToken: get().revealToken + 1 }),
      select: (selection, opts) =>
        set((s) => ({
          selection,
          selectedFeature: null,
          selectedPrimer: null,
          selectedCodons: null,
          revealToken: opts?.reveal ? s.revealToken + 1 : s.revealToken,
        })),
      selectFeature: (index, opts) => {
        const { doc } = get();
        const feature = doc.record.features[index];
        if (!feature) return;
        set((s) => ({
          selection: featureSelection(feature, doc.record.sequence.length),
          selectedFeature: index,
          selectedPrimer: null,
          selectedCodons: null,
          revealToken: opts?.reveal ? s.revealToken + 1 : s.revealToken,
        }));
      },
      selectAll: () =>
        set({ selection: { start: 0, end: get().doc.record.sequence.length }, selectedFeature: null, selectedCodons: null }),
      reverseComplementDoc: () => {
        const { doc, selection } = get();
        const len = doc.record.sequence.length;
        if (!len) return;
        set({
          ...withRecord(reverseComplementRecord(doc.record)),
          selection: flipSelection(selection, len),
          selectedFeature: null,
          selectedPrimer: null,
          selectedCodons: null,
          hoveredFeature: null,
          hoveredPrimer: null,
        });
      },
      setOriginAt: (at) => {
        const { doc, selection } = get();
        const len = doc.record.sequence.length;
        if (!len || at % len === 0) return;
        set({
          ...withRecord(setOrigin(doc.record, at)),
          selection: moveSelection(selection, at, len),
          selectedFeature: null,
          selectedPrimer: null,
          selectedCodons: null,
          hoveredFeature: null,
          hoveredPrimer: null,
        });
      },
      selectCodons: (codons) => {
        if (codons.length === 0) return;
        set({
          selection: codonsSelection(codons, get().doc.record.sequence.length),
          selectedFeature: null,
          selectedCodons: codons,
        });
      },
      hover: (index) => set({ hoveredFeature: index }),
      toggleComplement: () => set((s) => ({ showComplement: !s.showComplement })),
      toggleTranslations: () => set((s) => ({ showTranslations: !s.showTranslations })),
      // Showing ORFs always starts from every frame on both strands; the frame
      // checkboxes only narrow that down afterwards.
      toggleOrfs: () => set((s) => (s.showOrfs ? { showOrfs: false } : { showOrfs: true, orfFrames: [...ALL_FRAMES] })),
      // Unticking the last frame hides ORFs (the next "show" brings all frames back).
      setOrfFrames: (orfFrames) => set({ orfFrames, showOrfs: orfFrames.length > 0 }),
      setOrfMinLength: (orfMinLength) => set({ orfMinLength }),
      openFeatureDialog: (featureDialog) => set({ featureDialog }),
      openPrimerDialog: (primerDialog) => set({ primerDialog, showPrimers: true }),
      togglePrimers: () => set((s) => ({ showPrimers: !s.showPrimers })),
      selectPrimer: (index, opts) => {
        const { doc } = get();
        const primer = index == null ? null : doc.record.primers[index];
        if (index != null && !primer) return;
        set((s) => ({
          selection: primer ? primerSelection(primer, doc.record.sequence.length) : null,
          selectedPrimer: index,
          selectedFeature: null,
          selectedCodons: null,
          revealToken: opts?.reveal ? s.revealToken + 1 : s.revealToken,
        }));
      },
      hoverPrimer: (hoveredPrimer) => set({ hoveredPrimer }),
      addPrimer: (primer) => {
        const primers = [...get().doc.record.primers, primer];
        set(withPrimers(primers));
        get().selectPrimer(primers.length - 1, { reveal: true });
      },
      updatePrimer: (index, primer) => {
        set(withPrimers(get().doc.record.primers.map((p, i) => (i === index ? primer : p))));
        get().selectPrimer(index);
      },
      deletePrimer: (index) =>
        set({
          ...withPrimers(get().doc.record.primers.filter((_, i) => i !== index)),
          selection: null,
          selectedPrimer: null,
          hoveredPrimer: null,
        }),
      toggleEnzymes: () => set((s) => ({ showEnzymes: !s.showEnzymes })),
      setEnzymeMaxCuts: (enzymeMaxCuts) => set({ enzymeMaxCuts, showEnzymes: true }),
      setEnzymeSet: (enzymeSet) => set({ enzymeSet, showEnzymes: true }),

      addFeature: (feature) => {
        const features = [...get().doc.record.features, feature];
        set(withFeatures(features));
        get().selectFeature(features.length - 1, { reveal: true });
      },
      updateFeature: (index, feature) => {
        set(withFeatures(get().doc.record.features.map((f, i) => (i === index ? feature : f))));
        get().selectFeature(index);
      },
      deleteFeature: (index) =>
        set({
          ...withFeatures(get().doc.record.features.filter((_, i) => i !== index)),
          selection: null,
          selectedFeature: null,
          selectedCodons: null,
          hoveredFeature: null,
        }),
      markSaved: (path, fileName) => set({ edited: false, savedPath: path, doc: { ...get().doc, path, fileName } }),
      setSeqLayout: (seqLayout) => {
        const now = get().seqLayout;
        if (now?.fontSize !== seqLayout.fontSize || now?.basesPerRow !== seqLayout.basesPerRow) set({ seqLayout });
      },
      addTrace: (aligned, opts) => {
        const record = withTrace(get().doc.record, aligned, { mark: opts?.mark !== false });
        set({ ...withRecord(record), selectedTrace: aligned.id, view: "trace" });
      },
      removeTrace: (id) => {
        const record = withoutTrace(get().doc.record, id);
        const left = record.traces ?? [];
        set({
          ...withRecord(record),
          selectedTrace: get().selectedTrace === id ? (left[0]?.id ?? null) : get().selectedTrace,
        });
      },
      selectTrace: (selectedTrace) => set({ selectedTrace }),
      setTraceZoom: (traceZoom) => set({ traceZoom }),
      toggleTraces: () => set((state) => ({ showTraces: !state.showTraces })),
    };
  });
}

/** The store of the sequence shown by the enclosing pane. */
export const DocContext = createContext<DocStore | null>(null);

export function useDocStore(): DocStore {
  const store = useContext(DocContext);
  if (!store) throw new Error("useDocStore must be used inside a sequence pane");
  return store;
}

/** Read the enclosing pane's sequence state, re-rendering when the selected part changes. */
export function useDoc<T>(selector: (s: DocState) => T): T {
  return useStore(useDocStore(), selector);
}

// --------------------------------------------------------------- workspace

export const MAX_PANES = 4;

export interface WorkspaceDoc {
  id: number;
  store: DocStore;
}

const FONT_SIZE_KEY = "opengene.fontSize";
function storedFontSize(): number {
  try {
    const v = Number(localStorage.getItem(FONT_SIZE_KEY));
    return (FONT_SIZES as readonly number[]).includes(v) ? v : DEFAULT_FONT_SIZE;
  } catch {
    return DEFAULT_FONT_SIZE;
  }
}

interface WorkspaceState {
  /** Every open sequence, in the order they were opened. */
  docs: WorkspaceDoc[];
  /** Which sequence each pane shows (by id), for all four panes; only the first paneCount are visible. */
  panes: (number | null)[];
  /** How many panes are visible: 1–4, never more than two side by side. */
  paneCount: number;
  /** The pane that menus and shortcuts act on. */
  activePane: number;
  /** The sequence list on the right. */
  sidebarOpen: boolean;
  /** What this workspace window is called, when it was given a name. */
  windowName: string | null;
  /** Sequence text size in px (one of FONT_SIZES). Remembered between launches. */
  seqFontSize: number;
  /** A short message shown briefly, e.g. after copying. */
  notice: { text: string; id: number } | null;
  error: string | null;
  /** The cloning dialogs, which work across the sequences in this window. */
  pcrDialog: boolean;
  digestDialog: boolean;
  ligateDialog: boolean;
  /** The Add Trace dialog. */
  traceDialog: boolean;
  /** The Import dialog (File → Import…), which fetches from a database. */
  importDialog: boolean;
  /** What the workspace window is showing: its panes, or a workflow. */
  workspaceView: WorkspaceView;
  /** The workflows in this window: cloning designs, each a chart of its own. */
  workflows: Workflow[];
  /** The workflow being shown, if one is. */
  activeWorkflow: number | null;

  /** Add a sequence (or bring it forward if that file is already open) and show it. */
  addDocument: (file: OpenedFile) => number;
  removeDocument: (id: number) => void;
  /** Show a sequence in a pane (the active one by default). If it is already visible elsewhere, the two panes swap. */
  showInPane: (id: number, pane?: number) => void;
  setPaneCount: (count: number) => void;
  setActivePane: (pane: number) => void;
  toggleSidebar: () => void;
  setSeqFontSize: (fontSize: number) => void;
  /** ⌘+ (1: bigger text, fewer bases per row) and ⌘− (-1). */
  stepTextSize: (direction: 1 | -1) => void;
  showNotice: (text: string) => void;
  setError: (error: string | null) => void;
  openPcrDialog: (open: boolean) => void;
  openDigestDialog: (open: boolean) => void;
  openLigateDialog: (open: boolean) => void;
  openTraceDialog: (open: boolean) => void;
  openImportDialog: (open: boolean) => void;
  setWindowName: (name: string | null) => void;
  setWorkspaceView: (view: WorkspaceView) => void;
  /** Start a workflow and show it. Unnamed, it is called Workflow 1, 2, … */
  newWorkflow: (name?: string) => number;
  openWorkflow: (id: number) => void;
  removeWorkflow: (id: number) => void;
  renameWorkflow: (id: number, name: string) => void;
  /** Replace the steps of the workflow being shown. */
  setProtocol: (protocol: Protocol) => void;
}

/** A cloning design: steps that feed one another, under a name. */
export interface Workflow {
  id: number;
  name: string;
  protocol: Protocol;
}

/** What the next workflow is called unless it is given a name. */
export function nextWorkflowName(workflows: Workflow[]): string {
  const taken = new Set(workflows.map((w) => w.name));
  let n = 1;
  while (taken.has(`Workflow ${n}`)) n++;
  return `Workflow ${n}`;
}

/** The steps of the workflow a window is showing, or none. */
export function activeProtocol(s: WorkspaceState): Protocol {
  return s.workflows.find((w) => w.id === s.activeWorkflow)?.protocol ?? EMPTY_PROTOCOL;
}

let nextId = 1;
let nextWorkflowId = 1;

export const useWorkspace = create<WorkspaceState>((set, get) => ({
  docs: [],
  panes: [null, null, null, null],
  paneCount: 1,
  activePane: 0,
  sidebarOpen: true,
  windowName: null,
  seqFontSize: storedFontSize(),
  notice: null,
  error: null,
  pcrDialog: false,
  digestDialog: false,
  ligateDialog: false,
  traceDialog: false,
  importDialog: false,
  workspaceView: "panes",
  workflows: [],
  activeWorkflow: null,

  addDocument: (file) => {
    // A sequence that came from a file is only opened once; one made here (a
    // PCR product, say) has no path and is always new.
    const existing = file.path ? get().docs.find((d) => d.store.getState().doc.path === file.path) : undefined;
    if (existing) {
      get().showInPane(existing.id);
      return existing.id;
    }
    // A plasmid is laid out from its origin of replication, unless that has
    // been turned off in Settings.
    const laid = orientToOri(file.record, appSettings());
    const moved = laid.record !== file.record;
    const opened = moved ? { ...file, record: laid.record } : file;
    const id = nextId++;
    const { panes, paneCount, activePane } = get();
    // The first empty visible pane, else the active one.
    const empty = panes.slice(0, paneCount).indexOf(null);
    const target = empty >= 0 ? empty : activePane;
    const next = [...panes];
    next[target] = id;
    const store = createDocStore(opened);
    // What is on screen is no longer what the file holds.
    if (moved) store.setState({ edited: true });
    set({ docs: [...get().docs, { id, store }], panes: next, activePane: target, error: null });
    const notice = moved ? orientationNotice(opened.record.name, laid) : null;
    if (notice) get().showNotice(notice);
    return id;
  },

  removeDocument: (id) => {
    const docs = get().docs.filter((d) => d.id !== id);
    const panes = get().panes.map((p) => (p === id ? null : p));
    // Refill emptied visible panes with sequences that are not on screen.
    const { paneCount } = get();
    for (let i = 0; i < paneCount; i++) {
      if (panes[i] != null) continue;
      const spare = docs.find((d) => !panes.slice(0, paneCount).includes(d.id));
      if (spare) panes[i] = spare.id;
    }
    set({ docs, panes });
  },

  showInPane: (id, pane) => {
    const { panes, paneCount, activePane } = get();
    // Showing a sequence is how one comes back from a workflow.
    if (get().workspaceView !== "panes") set({ workspaceView: "panes" });
    const target = pane ?? activePane;
    const visibleAt = panes.slice(0, paneCount).indexOf(id);
    if (visibleAt === target) return set({ activePane: target });
    if (visibleAt >= 0 && pane == null) return set({ activePane: visibleAt }); // already on screen: go to it
    const next = [...panes];
    if (visibleAt >= 0) next[visibleAt] = panes[target]; // dragged onto another pane: swap
    else {
      // It may be parked in a hidden pane; take it out of there.
      const hiddenAt = panes.indexOf(id);
      if (hiddenAt >= 0) next[hiddenAt] = null;
    }
    next[target] = id;
    set({ panes: next, activePane: target });
  },

  setPaneCount: (count) => {
    const paneCount = Math.min(MAX_PANES, Math.max(1, count));
    const { docs, activePane } = get();
    const panes = [...get().panes];
    // Newly shown panes get sequences that are not already on screen.
    for (let i = 0; i < paneCount; i++) {
      if (panes[i] != null) continue;
      const spare = docs.find((d) => !panes.slice(0, paneCount).includes(d.id));
      if (spare) panes[i] = spare.id;
    }
    set({ paneCount, panes, activePane: Math.min(activePane, paneCount - 1) });
  },

  setActivePane: (activePane) => {
    if (activePane !== get().activePane) set({ activePane });
  },
  toggleSidebar: () => set((s) => ({ sidebarOpen: !s.sidebarOpen })),
  openPcrDialog: (pcrDialog) => set({ pcrDialog }),
  openDigestDialog: (digestDialog) => set({ digestDialog }),
  openLigateDialog: (ligateDialog) => set({ ligateDialog }),
  openTraceDialog: (traceDialog) => set({ traceDialog }),
  openImportDialog: (importDialog) => set({ importDialog }),
  setWindowName: (windowName) => set({ windowName }),
  setWorkspaceView: (workspaceView) => set({ workspaceView }),

  newWorkflow: (name) => {
    const id = nextWorkflowId++;
    const workflow: Workflow = { id, name: name?.trim() || nextWorkflowName(get().workflows), protocol: EMPTY_PROTOCOL };
    set((s) => ({ workflows: [...s.workflows, workflow], activeWorkflow: id, workspaceView: "flow" }));
    return id;
  },
  openWorkflow: (id) => set({ activeWorkflow: id, workspaceView: "flow" }),
  removeWorkflow: (id) =>
    set((s) => ({
      workflows: s.workflows.filter((w) => w.id !== id),
      activeWorkflow: s.activeWorkflow === id ? null : s.activeWorkflow,
      workspaceView: s.activeWorkflow === id ? "panes" : s.workspaceView,
    })),
  renameWorkflow: (id, name) =>
    set((s) => ({ workflows: s.workflows.map((w) => (w.id === id ? { ...w, name } : w)) })),
  setProtocol: (protocol) =>
    set((s) => ({ workflows: s.workflows.map((w) => (w.id === s.activeWorkflow ? { ...w, protocol } : w)) })),

  setSeqFontSize: (seqFontSize) => {
    try {
      localStorage.setItem(FONT_SIZE_KEY, String(seqFontSize));
    } catch {
      // Not remembered; still applies now.
    }
    set({ seqFontSize });
  },
  stepTextSize: (direction) => {
    const sizes = FONT_SIZES as readonly number[];
    const i = Math.max(0, sizes.indexOf(get().seqFontSize));
    const next = sizes[Math.min(sizes.length - 1, Math.max(0, i + direction))];
    if (next !== get().seqFontSize) get().setSeqFontSize(next);
  },
  showNotice: (text) => set((s) => ({ notice: { text, id: (s.notice?.id ?? 0) + 1 } })),
  setError: (error) => set({ error }),
}));

/** The store of the sequence in the active pane, if any. */
export function activeDocStore(): DocStore | null {
  const { docs, panes, activePane } = useWorkspace.getState();
  const id = panes[activePane];
  return docs.find((d) => d.id === id)?.store ?? null;
}

/** React hook form of activeDocStore. */
export function useActiveDocStore(): DocStore | null {
  return useWorkspace((s) => s.docs.find((d) => d.id === s.panes[s.activePane])?.store ?? null);
}

export function docStoreById(id: number | null): DocStore | null {
  return useWorkspace.getState().docs.find((d) => d.id === id)?.store ?? null;
}

const NO_DOC: DocStore = createStore<DocState>(() => ({}) as DocState);

/** Read the active pane's sequence state, or `fallback` when no pane has a sequence. */
export function useActiveDoc<T>(selector: (s: DocState) => T, fallback: T): T {
  const store = useActiveDocStore();
  return useStore(store ?? NO_DOC, (s) => (store ? selector(s) : fallback));
}
