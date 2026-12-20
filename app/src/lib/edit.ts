// Typing into the sequence: inserting and deleting bases. Everything on the
// sequence moves with the edit — features grow or shrink around it, while a
// primer or trace whose site the edit cuts into no longer fits and is dropped.
// Pure functions.

import { readAfterDelete, readAfterInsert } from "./reads";
import type { AlignedTrace, Feature, Primer, SeqRecord, Selection, Span, Strand } from "../types";

/** One step of an edit, in the order it was made. */
export type EditOp = { kind: "insert"; at: number; n: number } | { kind: "delete"; start: number; end: number };

/** Bases between two boundaries, start < end. */
export interface Range {
  start: number;
  end: number;
}

export interface EditResult {
  /** What was done to the sequence, step by step. */
  ops: EditOp[];
  record: SeqRecord;
  /** Where the caret goes afterwards. */
  caret: number;
  /** Names of primers whose site the edit cut into. */
  droppedPrimers: string[];
  /** How many traces no longer line up and were taken off. */
  droppedTraces: number;
}

/** The only letters that can be typed in: A, T, G, C and N. */
const BASES = /^[ATGCN]*$/i;

/**
 * Bases from typed or pasted text: spaces, line breaks and numbers (as in a
 * GenBank ORIGIN block) are left out; anything else is refused.
 */
export function cleanBases(text: string): { bases: string } | { error: string } {
  const bases = text.replace(/[\s\d]/g, "");
  if (!bases) return { error: "Nothing to add: the text has no bases." };
  if (!BASES.test(bases)) {
    const bad = [...new Set(bases.replace(/[ATGCN]/gi, ""))].slice(0, 5).join(" ");
    return { error: `Only A, T, G, C and N can be added (not ${bad}).` };
  }
  return { bases: bases.toUpperCase() };
}

/** Bases in the same case as the sequence they go into. */
function matchCase(bases: string, sequence: string): string {
  const letter = sequence.match(/[A-Za-z]/)?.[0];
  return letter && letter === letter.toLowerCase() ? bases.toLowerCase() : bases.toUpperCase();
}

/**
 * Where an interval [start, end) — `end` may run past `len` on a circular
 * sequence — sits after `n` bases are inserted at `at`, or null when the
 * insertion falls inside it.
 */
function intervalAfterInsert(start: number, end: number, at: number, n: number, len: number, circular: boolean) {
  const inside = (x: number) => start < x && x < end;
  if (inside(at) || (circular && inside(at + len))) return null;
  return at <= start ? { start: start + n, end: end + n } : { start, end };
}

/** The same after [ds, de) is deleted, or null when the deletion touches it. */
function intervalAfterDelete(start: number, end: number, ds: number, de: number, len: number, circular: boolean) {
  const overlaps = (a: number, b: number) => a < end && start < b;
  if (overlaps(ds, de) || (circular && overlaps(ds + len, de + len))) return null;
  const d = de - ds;
  return start >= de ? { start: start - d, end: end - d } : { start, end };
}

function movedPrimers(primers: Primer[], move: (s: number, e: number) => { start: number; end: number } | null) {
  const kept: Primer[] = [];
  const dropped: string[] = [];
  for (const p of primers) {
    const at = move(p.start, p.end);
    if (at) kept.push({ ...p, ...at });
    else dropped.push(p.name);
  }
  return { kept, dropped };
}

function movedTraces(
  traces: AlignedTrace[] | undefined,
  move: (s: number, e: number) => { start: number; end: number } | null,
) {
  if (!traces) return { kept: undefined, dropped: 0 };
  const kept: AlignedTrace[] = [];
  for (const t of traces) {
    const at = move(t.alignment.start, t.alignment.end);
    if (at) kept.push({ ...t, alignment: { ...t.alignment, ...at } });
  }
  return { kept, dropped: traces.length - kept.length };
}

function withSpans(feature: Feature, spans: Span[]): Feature {
  return { ...feature, location: { raw: "", spans } };
}

/** `bases` put into the top strand at boundary `at` (0…length). */
export function insertSeq(record: SeqRecord, at: number, bases: string): EditResult {
  const len = record.sequence.length;
  const n = bases.length;
  const circular = record.topology === "circular";
  const sequence = record.sequence.slice(0, at) + matchCase(bases, record.sequence) + record.sequence.slice(at);
  // A span grows when the bases go strictly inside it, and moves when they go before it.
  const shift = (x: number, isEnd: boolean) => (x > at || (x === at && !isEnd) ? x + n : x);
  const features = record.features.map((f) =>
    withSpans(
      f,
      f.location.spans.map((s) => ({ ...s, start: shift(s.start, false), end: shift(s.end, true) })),
    ),
  );
  const move = (s: number, e: number) => intervalAfterInsert(s, e, at, n, len, circular);
  const primers = movedPrimers(record.primers, move);
  const traces = movedTraces(record.traces, move);
  return {
    record: {
      ...record,
      sequence,
      features,
      primers: primers.kept,
      ...(traces.kept ? { traces: traces.kept } : {}),
      ...(record.reads ? { reads: record.reads.map((r) => readAfterInsert(r, at, n, len, circular)) } : {}),
    },
    caret: at + n,
    ops: [{ kind: "insert", at, n }],
    droppedPrimers: primers.dropped,
    droppedTraces: traces.dropped,
  };
}

/** The bases in [start, end) taken out (start < end, not wrapping). */
export function deleteSeq(record: SeqRecord, start: number, end: number): EditResult {
  const len = record.sequence.length;
  const d = end - start;
  const circular = record.topology === "circular";
  const map = (x: number) => (x <= start ? x : x >= end ? x - d : start);
  const features = record.features
    .map((f) =>
      withSpans(
        f,
        f.location.spans
          .map((s) => ({ ...s, start: map(s.start), end: map(s.end) }))
          .filter((s) => s.end > s.start),
      ),
    )
    .filter((f) => f.location.spans.length > 0);
  const move = (s: number, e: number) => intervalAfterDelete(s, e, start, end, len, circular);
  const primers = movedPrimers(record.primers, move);
  const traces = movedTraces(record.traces, move);
  return {
    record: {
      ...record,
      sequence: record.sequence.slice(0, start) + record.sequence.slice(end),
      features,
      primers: primers.kept,
      ...(traces.kept ? { traces: traces.kept } : {}),
      ...(record.reads ? { reads: record.reads.map((r) => readAfterDelete(r, start, end, len)) } : {}),
    },
    caret: start,
    ops: [{ kind: "delete", start, end }],
    droppedPrimers: primers.dropped,
    droppedTraces: traces.dropped,
  };
}

function chain(first: EditResult, second: EditResult): EditResult {
  return {
    record: second.record,
    caret: second.caret,
    ops: [...first.ops, ...second.ops],
    droppedPrimers: [...first.droppedPrimers, ...second.droppedPrimers],
    droppedTraces: first.droppedTraces + second.droppedTraces,
  };
}

/** The selected bases taken out; a selection across the origin goes in two pieces. */
export function deleteSelection(record: SeqRecord, sel: Selection): EditResult | null {
  if (sel.start === sel.end) return null;
  if (sel.start < sel.end) return deleteSeq(record, sel.start, sel.end);
  const tail = deleteSeq(record, sel.start, record.sequence.length);
  const head = deleteSeq(tail.record, 0, sel.end);
  return { ...chain(tail, head), caret: head.record.sequence.length };
}

/** Typing or pasting: the selection (if any) replaced by `bases`. */
export function replaceSelection(record: SeqRecord, sel: Selection, bases: string): EditResult {
  const cleared = deleteSelection(record, sel);
  const at = cleared ? cleared.caret : sel.start;
  const inserted = insertSeq(cleared ? cleared.record : record, at, bases);
  return cleared ? chain(cleared, inserted) : inserted;
}

/** Backspace (or Delete, `forward`): the selection, or one base beside the caret. */
export function deleteKey(record: SeqRecord, sel: Selection, forward: boolean): EditResult | null {
  if (sel.start !== sel.end) return deleteSelection(record, sel);
  const at = sel.start;
  if (forward) return at < record.sequence.length ? deleteSeq(record, at, at + 1) : null;
  return at > 0 ? deleteSeq(record, at - 1, at) : null;
}

/**
 * Ranges (the bases typed in so far) carried through an edit: they move and
 * shrink with it, and inserted bases become ranges of their own. Touching
 * ranges are merged.
 */
export function rangesAfter(ranges: Range[], ops: EditOp[]): Range[] {
  let out = ranges;
  for (const op of ops) {
    if (op.kind === "insert") {
      const { at, n } = op;
      const shift = (x: number, isEnd: boolean) => (x > at || (x === at && !isEnd) ? x + n : x);
      out = [...out.map((r) => ({ start: shift(r.start, false), end: shift(r.end, true) })), { start: at, end: at + n }];
    } else {
      const { start, end } = op;
      const map = (x: number) => (x <= start ? x : x >= end ? x - (end - start) : start);
      out = out.map((r) => ({ start: map(r.start), end: map(r.end) })).filter((r) => r.end > r.start);
    }
  }
  out = [...out].sort((a, b) => a.start - b.start);
  const merged: Range[] = [];
  for (const r of out) {
    const last = merged[merged.length - 1];
    if (last && r.start <= last.end) last.end = Math.max(last.end, r.end);
    else merged.push({ ...r });
  }
  return merged;
}

/** The next free name in Insertion-1, Insertion-2, … */
export function nextInsertionName(features: Feature[]): string {
  let most = 0;
  for (const f of features) {
    const m = /^Insertion-(\d+)$/.exec(f.label);
    if (m) most = Math.max(most, Number(m[1]));
  }
  return `Insertion-${most + 1}`;
}

/** A feature marking inserted bases [start, end). */
export function insertionFeature(name: string, start: number, end: number, strand: Strand = "forward"): Feature {
  return {
    kind: "misc_feature",
    label: name,
    strand,
    qualifiers: [{ key: "label", value: name }],
    location: { raw: "", spans: [{ start, end, strand, partialStart: false, partialEnd: false }] },
  };
}

/** Feature `index` stretched to end at `end` (typing on past its last base). */
export function extendFeature(record: SeqRecord, index: number, end: number): SeqRecord {
  const features = record.features.map((f, i) => {
    if (i !== index) return f;
    const spans = f.location.spans.map((s, k) => (k === f.location.spans.length - 1 ? { ...s, end } : s));
    return withSpans(f, spans);
  });
  return { ...record, features };
}
