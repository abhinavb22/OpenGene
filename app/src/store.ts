// App state in two layers:
//
// - The project space (`useWorkspace`, one for the window): which sequences are
//   open, which pane shows which, how many panes, the text size, notices.
// - One store per open sequence (`DocStore`): its view, selection, ORF
//   settings, dialog. A pane provides its sequence's store to the views
//   inside it through `DocContext`, so two panes never share a selection.

import { createContext, useContext } from "react";
import { create, useStore } from "zustand";
import { createStore, type StoreApi } from "zustand/vanilla";
import type { AlignedTrace, Feature, OpenedFile, Primer, SeqRecord, SeqRole, Selection } from "./types";
import { featureSelection, reverseComplement } from "./lib/seq";
import { primerSelection } from "./lib/primers";
import { codonsSelection } from "./lib/copy";
import type { Codon } from "./lib/translate";
import { DEFAULT_FONT_SIZE, FONT_SIZES } from "./lib/sequenceLayout";
import type { EnzymeSet } from "./lib/enzymes";
import { withInfo, type RecordInfo } from "./lib/recordInfo";
import { flipSelection, moveSelection, reverseComplementRecord, setOrigin } from "./lib/transform";
import { orientToOri, orientationNotice } from "./lib/orient";
import { withTrace, withoutTrace } from "./lib/trace";
import { splitReads, type LinkedRead } from "./lib/reads";
import { addStep, EMPTY_PROTOCOL, newStep, reserveStepIds, type Protocol, type StepKind } from "./lib/protocol";
import {
  deleteKey,
  extendFeature,
  insertSeq,
  insertionFeature,
  nextInsertionName,
  rangesAfter,
  replaceSelection,
  type EditResult,
  type Range,
} from "./lib/edit";
import { appSettings } from "./appSettings";

export type View = "map" | "sequence" | "trace" | "sequencing";

/**
 * A sequencing file that has been aligned and is waiting for the user to
 * confirm its name and date. `reads` are the ones not linked yet; `already`
 * are the linked reads that hold the same bases.
 */
export interface PendingSequencing {
  docId: number;
  defaultName: string;
  /** ISO date and time of the file, its creation date unless the filesystem keeps none. */
  date: string;
  dateKind: "created" | "modified";
  reads: LinkedRead[];
  already: LinkedRead[];
}

/** A project space window shows either its panes of sequences or a workflow. */
export type WorkspaceView = "panes" | "flow" | "primers";

/** How wide one base is drawn in the trace view, and the steps its zoom takes. */
export const TRACE_ZOOMS = [6, 10, 16, 24, 36];
export const DEFAULT_TRACE_ZOOM = 16;
/** The stops ⌘+ / ⌘− and the + / − buttons make as they zoom the map; pinching and the slider go anywhere between. */
export const MAP_ZOOMS = [1, 1.5, 2, 3, 4, 6, 8, 10];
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
  /** Sequence text size in px (one of FONT_SIZES), this sequence's own. New ones start at the last size chosen. */
  seqFontSize: number;
  /** Reads tab text size in px (one of READS_FONT_SIZES), this sequence's own. */
  readsFontSize: number;
  /** Translations under every coding feature in the sequence view. */
  showTranslations: boolean;
  /** Open reading frames (ATG…stop) in the sequence view. */
  showOrfs: boolean;
  /** Reading frames whose ORFs are shown: 1, 2, 3 (top strand), -1, -2, -3. */
  orfFrames: number[];
  /** ORFs must be at least this many amino acids long. */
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
  /** Bumped by ⌘F: the sequence view opens its search bar. */
  findToken: number;
  /** The bases can't be typed over while this is on (it is, as a sequence opens). */
  locked: boolean;
  /** The "Add to bottom strand" dialog: where its bases go, or null when closed. */
  bottomStrandDialog: { at: number } | null;
  /**
   * Bases typed, pasted or added since the sequence was opened, drawn in
   * their own colour. Only in the app: reopening the file forgets them.
   */
  editedRanges: Range[];
  /** Sequence edits that ⌘Z steps back through, latest last. */
  undoStack: EditSnapshot[];
  redoStack: EditSnapshot[];
  /** The run of bases being typed now: its caret and its Insertion feature, so typing on extends it. */
  typingRun: { end: number; feature: number | null } | null;
  /** Which trace the trace view shows: its id, or SELF_TRACE for a trace file's own. */
  selectedTrace: string | null;
  /** How wide one base is drawn in the trace view. */
  traceZoom: number;
  /** How far the map is zoomed in, from 1 (all of it) to the last of MAP_ZOOMS. */
  mapZoom: number;
  /** How far the circular map has been turned for viewing, in radians. */
  mapTurn: number;
  /** The called bases of any traces, under the sequence. */
  showTraces: boolean;
  /** Link sequencing reads to this sequence (they are saved in the file). */
  addReads: (reads: LinkedRead[]) => void;
  /** Make one linked sequence the reference (null: none); differences from it are marked on the sequence. */
  setReference: (id: string | null) => void;
  /** Take linked reads off this sequence. */
  removeReads: (ids: string[]) => void;
  /** Write linked reads compactly (only what differs from the sequence) when the file is saved. */
  compactReads: (ids: string[]) => void;
  /**
   * Whether editing the bases warns about the linked reads: asks, was
   * ignored until the next save, or was switched off for this open document.
   * Never saved: reopening the file asks again.
   */
  readsWarn: "ask" | "skip" | "off";
  /** The edit held back by the warning, waiting for the user's choice. */
  readsWarning: { retry: () => void } | null;
  answerReadsWarning: (answer: "ignore" | "off" | "cancel") => void;

  setView: (view: View) => void;
  openFind: () => void;
  select: (selection: Selection | null, opts?: { reveal?: boolean }) => void;
  selectFeature: (index: number, opts?: { reveal?: boolean }) => void;
  selectAll: () => void;
  /** Read the whole sequence the other way round (Edit → Reverse Complement). */
  reverseComplementDoc: () => void;
  /** Number a circular sequence from `at` (Edit → Set Origin Here). */
  setOriginAt: (at: number) => void;
  /** Change the locus name, definition, accession and molecule type. */
  setInfo: (info: RecordInfo) => void;
  /** Select amino acids (given in reading order) and the DNA that codes for them. */
  selectCodons: (codons: Codon[]) => void;
  hover: (index: number | null) => void;
  toggleComplement: () => void;
  setSeqFontSize: (fontSize: number) => void;
  /** ⌘+ (1: bigger text, fewer bases per row) and ⌘− (-1). */
  stepTextSize: (direction: 1 | -1) => void;
  setReadsFontSize: (fontSize: number) => void;
  /** ⌘+ / ⌘− while the Reads tab is showing. */
  stepReadsTextSize: (direction: 1 | -1) => void;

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
  setMapZoom: (zoom: number) => void;
  stepMapZoom: (direction: 1 | -1) => void;
  setMapTurn: (radians: number) => void;
  toggleTraces: () => void;
  toggleLocked: () => void;
  openBottomStrandDialog: (dialog: { at: number } | null) => void;
  /** Typing or pasting into the top strand: the selection replaced by `bases`. */
  typeBases: (bases: string, opts?: { typed?: boolean }) => EditResult | null;
  /** `bases`, read 5′→3′ on the bottom strand, put in at boundary `at`. */
  addToBottomStrand: (at: number, bases: string) => EditResult | null;
  /** Backspace / Delete. */
  deleteBases: (forward: boolean) => EditResult | null;
  /** Step back through sequence edits (⌘Z); false when there is nothing to undo. */
  undo: () => boolean;
  /** Step forward again (⌘⇧Z). */
  redo: () => boolean;
}

/** What an undo puts back. */
export interface EditSnapshot {
  record: SeqRecord;
  selection: Selection | null;
  editedRanges: Range[];
  edited: boolean;
}

const UNDO_LIMIT = 200;

export type DocStore = StoreApi<DocState>;

export function createDocStore(opened: OpenedFile): DocStore {
  // Files read before primers existed (and FASTA) have no primer list.
  // Linked sequencing reads come out of the features here, and go back in on save.
  const doc: OpenedFile = { ...opened, record: splitReads({ ...opened.record, primers: opened.record.primers ?? [] }) };
  return createStore<DocState>((set, get) => {
    // Primer edits aren't undone by ⌘Z, and undoing a sequence edit made
    // before them would lose them, so they start the history afresh.
    const noHistory = { undoStack: [] as EditSnapshot[], redoStack: [] as EditSnapshot[], typingRun: null };
    // Adding, editing or deleting a feature is a step ⌘Z takes back.
    const withFeatures = (features: Feature[]) => ({
      doc: { ...get().doc, record: { ...get().doc.record, features } },
      featureDialog: null,
      edited: true,
      undoStack: [...get().undoStack, snapshot()].slice(-UNDO_LIMIT),
      redoStack: [] as EditSnapshot[],
      typingRun: null,
    });
    // Linking or unlinking a read is a step ⌘Z takes back.
    const withReads = (reads: LinkedRead[]) => ({
      doc: { ...get().doc, record: { ...get().doc.record, reads } },
      edited: true,
      undoStack: [...get().undoStack, snapshot()].slice(-UNDO_LIMIT),
      redoStack: [] as EditSnapshot[],
      typingRun: null,
    });
    // Other changes to the record (reverse complement, origin, traces) can't
    // be undone, and would be lost by undoing an edit made before them, so
    // they end the edit history; their positions no longer match the coloured bases either.
    const withRecord = (record: SeqRecord) => ({
      doc: { ...get().doc, record },
      featureDialog: null,
      primerDialog: null,
      edited: true,
      ...noHistory,
      editedRanges: [],
    });
    const withPrimers = (primers: Primer[]) => ({
      doc: { ...get().doc, record: { ...get().doc.record, primers } },
      primerDialog: null,
      edited: true,
      ...noHistory,
    });
    /** A typed edit applied: the caret after it, and a word about anything it dropped. */
    const snapshot = (): EditSnapshot => {
      const { doc, selection, editedRanges, edited } = get();
      return { record: doc.record, selection, editedRanges, edited };
    };
    const restore = (shot: EditSnapshot) => ({
      doc: { ...get().doc, record: shot.record },
      selection: shot.selection,
      editedRanges: shot.editedRanges,
      edited: shot.edited,
      typingRun: null,
      selectedFeature: null,
      selectedPrimer: null,
      selectedCodons: null,
      hoveredFeature: null,
      hoveredPrimer: null,
    });
    /**
     * A sequence edit applied: the caret after it, the edited bases marked,
     * and a step to undo. A run of typing is one step, so ⌘Z takes it all back.
     */
    const applyEdit = (
      done: EditResult,
      opts: { continuing?: boolean; typingRun?: DocState["typingRun"] } = {},
    ): EditResult => {
      const traces = get().doc.record.traces ?? [];
      const selectedTrace = get().selectedTrace;
      const keptTraces = done.record.traces ?? [];
      const undoStack = opts.continuing ? get().undoStack : [...get().undoStack, snapshot()].slice(-UNDO_LIMIT);
      set({
        doc: { ...get().doc, record: done.record },
        featureDialog: null,
        primerDialog: null,
        edited: true,
        undoStack,
        redoStack: [],
        typingRun: opts.typingRun ?? null,
        editedRanges: rangesAfter(get().editedRanges, done.ops),
        selection: { start: done.caret, end: done.caret },
        selectedFeature: null,
        selectedPrimer: null,
        selectedCodons: null,
        hoveredFeature: null,
        hoveredPrimer: null,
        ...(traces.length !== keptTraces.length && !keptTraces.some((t) => t.id === selectedTrace)
          ? { selectedTrace: keptTraces[0]?.id ?? null }
          : {}),
      });
      return done;
    };
    const state: DocState = {
      doc,
      view: doc.record.trace ? "trace" : doc.record.topology === "circular" ? "map" : "sequence",
      selection: null,
      selectedFeature: null,
      selectedCodons: null,
      hoveredFeature: null,
      showComplement: true,
      seqFontSize: storedFontSize(),
      readsFontSize: storedReadsFontSize(),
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
      findToken: 0,
      // A trace file opens on its own chromatogram; a sequence with traces
      // added opens on the first of them.
      selectedTrace: doc.record.trace ? SELF_TRACE : (doc.record.traces?.[0]?.id ?? null),
      traceZoom: DEFAULT_TRACE_ZOOM,
      mapZoom: 1,
      mapTurn: 0,
      showTraces: true,
      locked: true,
      bottomStrandDialog: null,
      editedRanges: [],
      undoStack: [],
      redoStack: [],
      typingRun: null,

      readsWarn: "ask",
      readsWarning: null,
      answerReadsWarning: (answer) => {
        const held = get().readsWarning;
        set({ readsWarning: null, ...(answer === "ignore" ? { readsWarn: "skip" as const } : answer === "off" ? { readsWarn: "off" as const } : {}) });
        if (held && answer !== "cancel") held.retry();
      },
      addReads: (added) => {
        const reads = [...(get().doc.record.reads ?? []), ...added];
        set({ ...withReads(reads), view: "sequencing" });
      },
      compactReads: (ids) =>
        set(
          withReads(
            (get().doc.record.reads ?? []).map((r) => (ids.includes(r.id) ? { ...r, stored: "compact" as const } : r)),
          ),
        ),
      setReference: (id) =>
        set(
          withReads(
            (get().doc.record.reads ?? []).map((r) => {
              const { reference: _drop, ...rest } = r;
              return r.id === id ? { ...rest, reference: true } : rest;
            }),
          ),
        ),
      removeReads: (ids) => set(withReads((get().doc.record.reads ?? []).filter((r) => !ids.includes(r.id)))),
      setView: (view) => set({ view, revealToken: get().revealToken + 1 }),
      openFind: () => set({ findToken: get().findToken + 1 }),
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
      setInfo: (info) => {
        const { doc } = get();
        set({ doc: { ...doc, record: withInfo(doc.record, info) }, edited: true });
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
        setReadsFontSize: (readsFontSize) => {
          try {
            localStorage.setItem(READS_FONT_SIZE_KEY, String(readsFontSize));
          } catch {
            // Not remembered; still applies now.
          }
          set({ readsFontSize });
        },
        stepReadsTextSize: (direction) => {
          const sizes = READS_FONT_SIZES as readonly number[];
          const i = Math.max(0, sizes.indexOf(get().readsFontSize));
          const next = sizes[Math.min(sizes.length - 1, Math.max(0, i + direction))];
          if (next !== get().readsFontSize) get().setReadsFontSize(next);
        },
      // Annotated CDS only and ORFs are alternatives: showing one hides the other.
      toggleTranslations: () => set((s) => (s.showTranslations ? { showTranslations: false } : { showTranslations: true, showOrfs: false })),
      // Showing ORFs always starts from every frame on both strands; the frame
      // checkboxes only narrow that down afterwards.
      // With either kind of translation showing, the button hides it.
      toggleOrfs: () =>
        set((s) =>
          s.showOrfs || s.showTranslations
            ? { showOrfs: false, showTranslations: false }
            : { showOrfs: true, orfFrames: [...ALL_FRAMES] },
        ),
      // Unticking the last frame hides ORFs (the next "show" brings all frames back).
      setOrfFrames: (orfFrames) => set(orfFrames.length > 0 ? { orfFrames, showOrfs: true, showTranslations: false } : { orfFrames, showOrfs: false }),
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
      markSaved: (path, fileName) =>
        set({
          edited: false,
          savedPath: path,
          doc: { ...get().doc, path, fileName },
          readsWarn: get().readsWarn === "skip" ? "ask" : get().readsWarn,
        }),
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
      setMapZoom: (zoom) => {
        // Settle on exactly 100% when nearly there, so the whole map is easy to get back to.
        const mapZoom = zoom < 1.02 ? 1 : Math.min(zoom, MAP_ZOOMS[MAP_ZOOMS.length - 1]);
        set({ mapZoom });
      },
      stepMapZoom: (direction) => {
        const now = get().mapZoom;
        const next = direction > 0 ? MAP_ZOOMS.find((z) => z > now + 0.01) : MAP_ZOOMS.filter((z) => z < now - 0.01).pop();
        if (next) set({ mapZoom: next });
      },
      setMapTurn: (mapTurn) => set({ mapTurn }),
      toggleTraces: () => set((state) => ({ showTraces: !state.showTraces })),
      toggleLocked: () => set((s) => ({ locked: !s.locked })),
      openBottomStrandDialog: (bottomStrandDialog) => set({ bottomStrandDialog }),
      typeBases: (bases, opts) => {
        const { doc, selection, typingRun } = get();
        if (!selection) return null;
        const typed = !!opts?.typed;
        const caretHere = selection.start === selection.end ? selection.start : null;
        // Typing on from where the last key left the caret carries on the same run.
        const continuing = typed && typingRun != null && caretHere === typingRun.end;
        const done = replaceSelection(doc.record, selection, bases);
        const start = done.caret - bases.length;
        let feature: number | null = null;
        if (appSettings().insertionFeatures) {
          const run = continuing ? typingRun!.feature : null;
          const span = run != null ? done.record.features[run]?.location.spans.slice(-1)[0] : undefined;
          if (run != null && span && span.end === start) {
            done.record = extendFeature(done.record, run, done.caret);
            feature = run;
          } else {
            const name = nextInsertionName(done.record.features);
            done.record = { ...done.record, features: [...done.record.features, insertionFeature(name, start, done.caret)] };
            feature = done.record.features.length - 1;
          }
        }
        return applyEdit(done, { continuing, typingRun: typed ? { end: done.caret, feature } : null });
      },
      addToBottomStrand: (at, bases) => {
        // Read 5′→3′ on the bottom strand, so the top strand gets its reverse complement.
        const done = insertSeq(get().doc.record, at, reverseComplement(bases));
        if (appSettings().insertionFeatures) {
          const name = nextInsertionName(done.record.features);
          done.record = {
            ...done.record,
            features: [...done.record.features, insertionFeature(name, at, done.caret, "reverse")],
          };
        }
        set({ bottomStrandDialog: null });
        return applyEdit(done);
      },
      deleteBases: (forward) => {
        const { doc, selection, typingRun } = get();
        if (!selection) return null;
        const done = deleteKey(doc.record, selection, forward);
        if (!done) return null;
        // Backspacing a typo while typing stays in the same run (and the same undo step).
        const backspacing = !forward && typingRun != null && selection.start === selection.end && selection.start === typingRun.end;
        const feature = backspacing && typingRun!.feature != null && done.record.features[typingRun!.feature] ? typingRun!.feature : null;
        return applyEdit(done, {
          continuing: backspacing,
          typingRun: backspacing ? { end: done.caret, feature } : null,
        });
      },
      undo: () => {
        const { undoStack, redoStack } = get();
        const shot = undoStack[undoStack.length - 1];
        if (!shot) return false;
        set({ ...restore(shot), undoStack: undoStack.slice(0, -1), redoStack: [...redoStack, snapshot()] });
        return true;
      },
      redo: () => {
        const { undoStack, redoStack } = get();
        const shot = redoStack[redoStack.length - 1];
        if (!shot) return false;
        set({ ...restore(shot), redoStack: redoStack.slice(0, -1), undoStack: [...undoStack, snapshot()] });
        return true;
      },
    };
    // Editing the bases of a sequence with linked reads asks first (once, or never if told not to).
    const guard =
      <A extends unknown[], R>(edit: (...args: A) => R) =>
      (...args: A): R | null => {
        const { readsWarn, doc: now } = get();
        if (readsWarn === "ask" && now.record.reads?.length) {
          set({ readsWarning: { retry: () => void edit(...args) } });
          return null;
        }
        return edit(...args);
      };
    return {
      ...state,
      typeBases: guard(state.typeBases),
      addToBottomStrand: guard(state.addToBottomStrand),
      deleteBases: guard(state.deleteBases),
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

// --------------------------------------------------------------- project space

export const MAX_PANES = 4;

export interface WorkspaceDoc {
  id: number;
  store: DocStore;
  role: SeqRole;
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

/** Text size steps of the Reads tab, kept apart from the sequence view's. */
export const READS_FONT_SIZES = [9, 11, 13, 16, 20] as const;
export const DEFAULT_READS_FONT_SIZE = 13;
const READS_FONT_SIZE_KEY = "opengene.readsFontSize";
function storedReadsFontSize(): number {
  try {
    const v = Number(localStorage.getItem(READS_FONT_SIZE_KEY));
    return (READS_FONT_SIZES as readonly number[]).includes(v) ? v : DEFAULT_READS_FONT_SIZE;
  } catch {
    return DEFAULT_READS_FONT_SIZE;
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
  /** What this project space window is called, when it was given a name. */
  windowName: string | null;
  /** Primer groups, in the order made, and the group each primer (by `primerKey`) is in. */
  primerGroups: string[];
  primerGroupOf: Record<string, string>;
  addPrimerGroup: (name: string) => void;
  removePrimerGroup: (name: string) => void;
  /** Put a primer in a group (made if new), or in none with null. */
  setPrimerGroup: (key: string, group: string | null) => void;
  loadPrimerGroups: (groups: string[], of: Record<string, string>) => void;
  /** A short message shown briefly, e.g. after copying. */
  notice: { text: string; id: number } | null;
  error: string | null;
  /** The cloning dialogs, which work across the sequences in this window. */
  pcrDialog: boolean;
  digestDialog: boolean;
  ligateDialog: boolean;
  /** The Add Trace dialog. */
  traceDialog: boolean;
  /** The name prompt for File → Add Sequencing Result…, or null when closed. */
  sequencingImport: PendingSequencing | null;
  setSequencingImport: (p: PendingSequencing | null) => void;
  /** The Import dialog (File → Import…), which fetches from a database. */
  importDialog: boolean;
  /** What the project space window is showing: its panes, or a workflow. */
  workspaceView: WorkspaceView;
  /** The primer highlighted in the primers view (a `primerKey`). */
  selectedPrimer: string | null;
  /** The workflows in this window: cloning designs, each a chart of its own. */
  workflows: Workflow[];
  /** The workflow being shown, if one is. */
  activeWorkflow: number | null;

  /** Add a sequence (or bring it forward if that file is already open) and show it. */
  /** Adds a sequence; it is a source unless something here made it. */
  addDocument: (file: OpenedFile, role?: SeqRole) => number;
  removeDocument: (id: number) => void;
  /** Show a sequence in a pane (the active one by default). If it is already visible elsewhere, the two panes swap. */
  showInPane: (id: number, pane?: number) => void;
  setPaneCount: (count: number) => void;
  setActivePane: (pane: number) => void;
  toggleSidebar: () => void;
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
  newWorkflow: (name?: string, manual?: boolean) => number;
  /** Write a step someone ran by hand into this window's Manual workflow, starting it if there is none. */
  recordManual: (action: ManualAction) => void;
  openWorkflow: (id: number) => void;
  openPrimers: (key: string | null) => void;
  removeWorkflow: (id: number) => void;
  renameWorkflow: (id: number, name: string) => void;
  /** Replace the steps of the workflow being shown. */
  setProtocol: (protocol: Protocol) => void;
  /** Remember which documents a workflow's run made. */
  setWorkflowOutputs: (id: number, outputs: Record<string, number>) => void;
}

/** What the record of hand-run steps is called. There is at most one a window. */
export const MANUAL_NAME = "Manual";

/** One action run from a dialog, as the Manual workflow should remember it. */
export interface ManualAction {
  kind: Exclude<StepKind, "source">;
  /** The project space sequences it took in, in the order it took them. */
  inputs: number[];
  /** What it made, when that joined this project space rather than a window of its own. */
  output?: number;
  /** pcr: the primers, by name. */
  forward?: string;
  reverse?: string;
  /** digest: the enzymes it cut with, by name. */
  enzymes?: string[];
  /** Which product it carried on with, counting from 1 as the workflow numbers them. */
  pick?: number;
}

/** A cloning design: steps that feed one another, under a name. */
export interface Workflow {
  id: number;
  name: string;
  protocol: Protocol;
  /** The record of hand-run steps: it is written by the dialogs, never edited or renamed. */
  manual?: boolean;
  /** The sequences its last run made, by step id → document id. */
  outputs?: Record<string, number>;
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
  primerGroups: [],
  primerGroupOf: {},
  notice: null,
  error: null,
  pcrDialog: false,
  digestDialog: false,
  ligateDialog: false,
  traceDialog: false,
  sequencingImport: null,
  setSequencingImport: (sequencingImport) => set({ sequencingImport }),
  importDialog: false,
  workspaceView: "panes",
  selectedPrimer: null,
  workflows: [],
  activeWorkflow: null,

  addDocument: (file, role = "source") => {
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
    set({ docs: [...get().docs, { id, store, role }], panes: next, activePane: target, error: null });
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

  newWorkflow: (name, manual) => {
    const id = nextWorkflowId++;
    const workflow: Workflow = {
      id,
      name: manual ? MANUAL_NAME : name?.trim() || nextWorkflowName(get().workflows),
      protocol: EMPTY_PROTOCOL,
      ...(manual ? { manual: true } : {}),
    };
    set((s) => ({ workflows: [...s.workflows, workflow], activeWorkflow: id, workspaceView: "flow" }));
    return id;
  },

  recordManual: (action) => {
    const workflows = [...get().workflows];
    let at = workflows.findIndex((w) => w.manual);
    if (at < 0) {
      // Started quietly: someone running a dialog did not ask to be shown a chart.
      workflows.push({ id: nextWorkflowId++, name: MANUAL_NAME, protocol: EMPTY_PROTOCOL, manual: true });
      at = workflows.length - 1;
    }
    const manual = workflows[at];
    let protocol = manual.protocol;
    const outputs = { ...(manual.outputs ?? {}) };
    reserveStepIds(protocol);

    // Where each sequence it took in comes from: the step that made it, if one
    // here did, so a chain of hand-run steps reads as a chain; else a Sequence
    // step standing for what was open at the time.
    const inputs: string[] = [];
    for (const docId of action.inputs) {
      const made = Object.keys(outputs).find((step) => outputs[step] === docId);
      if (made && protocol.steps.some((s) => s.id === made)) {
        inputs.push(made);
        continue;
      }
      const standing = protocol.steps.find((s) => s.kind === "source" && s.source === String(docId));
      if (standing) {
        inputs.push(standing.id);
        continue;
      }
      const source = newStep("source");
      source.source = String(docId);
      protocol = addStep(protocol, source);
      inputs.push(source.id);
    }

    const step = newStep(action.kind, inputs);
    if (action.forward) step.forward = action.forward;
    if (action.reverse) step.reverse = action.reverse;
    if (action.enzymes) step.enzymes = action.enzymes;
    if (action.pick !== undefined) step.pick = action.pick;
    protocol = addStep(protocol, step);
    if (action.output !== undefined) outputs[step.id] = action.output;

    workflows[at] = { ...manual, protocol, outputs };
    set({ workflows });
  },
  openWorkflow: (id) => set({ activeWorkflow: id, workspaceView: "flow" }),
  addPrimerGroup: (name) => {
    const n = name.trim();
    if (n && !get().primerGroups.includes(n)) set((s) => ({ primerGroups: [...s.primerGroups, n] }));
  },
  removePrimerGroup: (name) =>
    set((s) => ({
      primerGroups: s.primerGroups.filter((g) => g !== name),
      primerGroupOf: Object.fromEntries(Object.entries(s.primerGroupOf).filter(([, g]) => g !== name)),
    })),
  setPrimerGroup: (key, group) =>
    set((s) => {
      const of = { ...s.primerGroupOf };
      if (group == null) delete of[key];
      else of[key] = group;
      const g = group?.trim();
      return { primerGroupOf: of, primerGroups: g && !s.primerGroups.includes(g) ? [...s.primerGroups, g] : s.primerGroups };
    }),
  loadPrimerGroups: (groups, of) =>
    set((s) => ({
      primerGroups: [...s.primerGroups, ...groups.filter((g) => !s.primerGroups.includes(g))],
      primerGroupOf: { ...of, ...s.primerGroupOf },
    })),
  openPrimers: (key) => set({ selectedPrimer: key, workspaceView: "primers" }),
  removeWorkflow: (id) =>
    set((s) => {
      const workflows = s.workflows.filter((w) => w.id !== id);
      if (s.activeWorkflow !== id) return { workflows };
      const at = s.workflows.findIndex((w) => w.id === id);
      const next = workflows[Math.min(at, workflows.length - 1)];
      return next
        ? { workflows, activeWorkflow: next.id }
        : { workflows, activeWorkflow: null };
    }),
  // The Manual workflow keeps its name: it says what it is.
  renameWorkflow: (id, name) =>
    set((s) => ({ workflows: s.workflows.map((w) => (w.id === id && !w.manual ? { ...w, name } : w)) })),
  setWorkflowOutputs: (id, outputs) =>
    set((s) => ({ workflows: s.workflows.map((w) => (w.id === id ? { ...w, outputs } : w)) })),
  setProtocol: (protocol) =>
    set((s) => ({ workflows: s.workflows.map((w) => (w.id === s.activeWorkflow ? { ...w, protocol } : w)) })),

  showNotice: (text) => set((s) => ({ notice: { text, id: (s.notice?.id ?? 0) + 1 } })),
  setError: (error) => set({ error }),
}));

/** The store of the sequence in the active pane, if any. */
export function activeDocId(): number | null {
  const { panes, activePane } = useWorkspace.getState();
  return panes[activePane] ?? null;
}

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
