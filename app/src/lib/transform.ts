// Whole-sequence edits: reading a sequence the other way round, and moving
// the origin of a plasmid. Both move everything that sits on the sequence —
// features, primers, the selection — with it. Pure functions.

import type { Feature, FragmentEnd, Primer, SeqRecord, Selection, Span } from "../types";
import { readAfterFlip, readAfterOrigin } from "./reads";
import { reverseComplement } from "./seq";

/** Where a selection ends up, or null when it no longer makes sense. */
export type MovedSelection = Selection | null;

function flipSpan(span: Span, len: number): Span {
  return {
    start: len - span.end,
    end: len - span.start,
    strand: span.strand === "forward" ? "reverse" : "forward",
    partialStart: span.partialEnd,
    partialEnd: span.partialStart,
  };
}

function flipFeature(feature: Feature, len: number): Feature {
  return {
    ...feature,
    strand: feature.strand === "forward" ? "reverse" : "forward",
    // The pieces of a join read the other way round too.
    location: { raw: "", spans: feature.location.spans.map((s) => flipSpan(s, len)).reverse() },
  };
}

function flipEnd(end: FragmentEnd): FragmentEnd {
  return { kind: end.kind, top: reverseComplement(end.top), enzyme: end.enzyme };
}

/** A primer's site read on the other strand; the oligo itself does not change. */
function flipPrimer(primer: Primer, len: number): Primer {
  const start = (((len - primer.end) % len) + len) % len;
  return {
    ...primer,
    start,
    end: start + (primer.end - primer.start),
    strand: primer.strand === "forward" ? "reverse" : "forward",
  };
}

/**
 * The sequence read the other way round: the bottom strand becomes the top
 * one. Features and primers swap strands and move to their mirrored
 * positions; a primer's own oligo is unchanged, since it is the same oligo —
 * it just anneals to the other strand now.
 */
export function reverseComplementRecord(record: SeqRecord): SeqRecord {
  const len = record.sequence.length;
  return {
    ...record,
    sequence: reverseComplement(record.sequence),
    features: record.features.map((f) => flipFeature(f, len)),
    primers: record.primers.map((p) => flipPrimer(p, len)),
    ...(record.reads ? { reads: record.reads.map((r) => readAfterFlip(r, len)) } : {}),
    ...(record.ends ? { ends: { left: flipEnd(record.ends.right), right: flipEnd(record.ends.left) } } : {}),
  };
}

/** Where a selection lands after reversing, or null when it ran past the origin. */
export function flipSelection(selection: Selection | null, len: number): MovedSelection {
  if (!selection) return null;
  if (selection.start > selection.end) return null; // wrapped: no sensible mirror
  return { start: len - selection.end, end: len - selection.start };
}

/** `length` bases from `start`, running past the end of a circular sequence. */
function rotated(sequence: string, at: number): string {
  return sequence.slice(at) + sequence.slice(0, at);
}

/**
 * A span moved to the new numbering. One piece, or two when the span now
 * runs across the origin — which is how GenBank writes it, as a join.
 */
function moveSpan(span: Span, at: number, len: number): Span[] {
  const start = (((span.start - at) % len) + len) % len;
  const end = start + (span.end - span.start);
  if (end <= len) return [{ ...span, start, end }];
  return [
    { ...span, start, end: len, partialEnd: false },
    { ...span, start: 0, end: end - len, partialStart: false },
  ];
}

/**
 * The same plasmid, numbered from a different base: the base at `at` becomes
 * position 1. Everything on the sequence moves with it, and a feature that
 * now runs across the origin is written as a join of its two pieces.
 */
export function setOrigin(record: SeqRecord, at: number): SeqRecord {
  const len = record.sequence.length;
  const start = (((at % len) + len) % len);
  if (!len || start === 0) return record;
  return {
    ...record,
    sequence: rotated(record.sequence, start),
    features: record.features.map((f) => ({
      ...f,
      location: { raw: "", spans: f.location.spans.flatMap((s) => moveSpan(s, start, len)) },
    })),
    primers: record.primers.map((p) => {
      const from = (((p.start - start) % len) + len) % len;
      return { ...p, start: from, end: from + (p.end - p.start) };
    }),
    ...(record.reads ? { reads: record.reads.map((r) => readAfterOrigin(r, start, len)) } : {}),
  };
}

/** Where a selection lands after the origin moves. */
export function moveSelection(selection: Selection | null, at: number, len: number): MovedSelection {
  if (!selection || !len) return null;
  const shift = (base: number) => (((base - at) % len) + len) % len;
  if (selection.start === selection.end) return { start: shift(selection.start), end: shift(selection.start) };
  if (selection.start === 0 && selection.end === len) return selection; // the whole sequence, still
  const start = shift(selection.start);
  const end = shift(selection.end) || len;
  return { start, end };
}

/** Why the origin cannot be moved here, in a sentence, or null when it can. */
export function originProblem(record: SeqRecord, at: number | null): string | null {
  if (record.topology !== "circular") return "Only a circular sequence can have its origin moved.";
  if (at == null) return "Click where the new origin should be, then try again.";
  if (at % record.sequence.length === 0) return `${record.name} already starts here.`;
  return null;
}
