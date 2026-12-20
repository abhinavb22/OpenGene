// Putting a Sanger read on a sequence: which base of the read sits over which
// base of the sequence, how good each call was, and where its peaks are in
// the chromatogram. The alignment itself is worked out by the Rust core
// (crates/opengene-core/src/align.rs); everything here reads what it found.

import { buildFeature } from "./featureEdit";
import { complement, tidyName } from "./seq";
import type { Alignment, AlignedTrace, Feature, SeqRecord, Trace } from "../types";

/** The colours a sequencer's four dyes are drawn in, as every other trace viewer draws them. */
export const BASE_COLOURS: Record<string, string> = {
  A: "#15803d",
  C: "#1d4ed8",
  G: "#334155",
  T: "#b91c1c",
  N: "#94a3b8",
};

/** The colour a trace's own feature is drawn in. */
export const TRACE_FEATURE_COLOUR = "#7c3aed";

/** A call at or above this is sound; below it the base is drawn faint. */
export const GOOD_QUALITY = 30;
/** Below this the machine was guessing. */
export const POOR_QUALITY = 20;

export function traceLength(trace: Trace): number {
  return trace.sequence.length;
}

/**
 * The read as it reads along the sequence it was placed on: a read that came
 * off the bottom strand is turned over, so index 0 is its leftmost base on
 * the top strand.
 */
export function orientedBase(aligned: AlignedTrace, index: number): string {
  const { trace, alignment } = aligned;
  if (alignment.strand === "forward") return trace.sequence[index] ?? "";
  const base = trace.sequence[trace.sequence.length - 1 - index];
  return base ? complement(base) : "";
}

/** Which base of the file an oriented index refers to. */
export function fileIndex(aligned: AlignedTrace, index: number): number {
  const { trace, alignment } = aligned;
  return alignment.strand === "forward" ? index : trace.sequence.length - 1 - index;
}

export function orientedQuality(aligned: AlignedTrace, index: number): number {
  return aligned.trace.quality[fileIndex(aligned, index)] ?? 0;
}

/**
 * The alignment walked out base by base, so a view can ask "what sits here?"
 * without walking the runs itself.
 */
export interface Mapping {
  /** The stretch of sequence covered. `refEnd` may run past the length when the read crosses the origin. */
  refStart: number;
  refEnd: number;
  readStart: number;
  readEnd: number;
  /** For each base of that stretch, the oriented read index over it, or -1 where the read skips it. */
  readAtRef: Int32Array;
  /** For each aligned base of the read, the sequence position under it, or -1 where the sequence has nothing. */
  refAtRead: Int32Array;
}

export function mapAlignment(alignment: Alignment): Mapping {
  const { start, end, readStart, readEnd } = alignment;
  const readAtRef = new Int32Array(Math.max(0, end - start)).fill(-1);
  const refAtRead = new Int32Array(Math.max(0, readEnd - readStart)).fill(-1);
  let ref = start;
  let read = readStart;
  for (const op of alignment.ops) {
    for (let i = 0; i < op.len; i++) {
      if (op.kind === "match") {
        if (ref - start < readAtRef.length) readAtRef[ref - start] = read;
        if (read - readStart < refAtRead.length) refAtRead[read - readStart] = ref;
        ref++;
        read++;
      } else if (op.kind === "insert") {
        read++;
      } else {
        ref++;
      }
    }
  }
  return { refStart: start, refEnd: end, readStart, readEnd, readAtRef, refAtRead };
}

/** The base of the sequence at `position`, wrapping a circular sequence round the origin. */
export function baseAt(record: SeqRecord, position: number): string {
  const length = record.sequence.length;
  if (!length) return "";
  const at = ((position % length) + length) % length;
  return record.sequence[at] ?? "";
}

/** True where the read disagrees with the sequence under it. */
export function isMismatch(record: SeqRecord, aligned: AlignedTrace, refPosition: number, readIndex: number): boolean {
  if (readIndex < 0) return false;
  const read = orientedBase(aligned, readIndex).toUpperCase();
  const reference = baseAt(record, refPosition).toUpperCase();
  return read !== "" && reference !== "" && read !== reference;
}

export function identity(alignment: Alignment): number {
  const total = alignment.matches + alignment.mismatches + alignment.gaps;
  return total ? alignment.matches / total : 0;
}

/** "468 bp, 99.4% matching, 3 mismatches" — what the dialogs and lists say. */
export function alignmentSummary(alignment: Alignment): string {
  const covered = alignment.end - alignment.start;
  const parts = [`${covered} bp`, `${(identity(alignment) * 100).toFixed(1)}% matching`];
  if (alignment.mismatches) parts.push(`${alignment.mismatches} mismatch${alignment.mismatches === 1 ? "" : "es"}`);
  if (alignment.gaps) parts.push(`${alignment.gaps} gap${alignment.gaps === 1 ? "" : "s"}`);
  return parts.join(", ");
}

/** Where it sits, in the 1-based way positions are shown to people. */
export function placeText(alignment: Alignment, length: number): string {
  const end = alignment.end > length ? alignment.end - length : alignment.end;
  const strand = alignment.strand === "forward" ? "→" : "←";
  return `${alignment.start + 1}–${end} ${strand}`;
}

let counter = 0;

/** Makes the record of a placed trace. */
export function placeTrace(trace: Trace, alignment: Alignment, path?: string | null): AlignedTrace {
  counter += 1;
  return { id: `trace-${counter}-${trace.name}`, trace, alignment, path };
}

/**
 * The feature that marks where a read sits. A GenBank file cannot hold a
 * chromatogram, so this is what is left after saving: the stretch the read
 * covered, how well it matched, and the file it came from.
 */
export function traceFeature(aligned: AlignedTrace, seqLen: number): Feature {
  const { trace, alignment } = aligned;
  // Positions are 1-based here, as the dialog and GenBank write them. A read
  // that crossed the origin ends up with its end before its start, which is
  // how a wrapped feature is written.
  const end = alignment.end > seqLen ? alignment.end - seqLen : alignment.end;
  const feature = buildFeature(
    {
      name: tidyName(trace.name) || "trace",
      kind: "misc_feature",
      segments: [{ start: alignment.start + 1, end }],
      strand: alignment.strand,
      color: TRACE_FEATURE_COLOUR,
      showTranslation: false,
    },
    seqLen,
  );
  feature.qualifiers.push({ key: "note", value: `Sanger trace: ${alignmentSummary(alignment)}` });
  if (aligned.path) feature.qualifiers.push({ key: "trace_file", value: aligned.path });
  return feature;
}

/** Adds a placed trace to a record, with the feature that marks it if asked for. */
export function withTrace(record: SeqRecord, aligned: AlignedTrace, { mark = true } = {}): SeqRecord {
  const traces = [...(record.traces ?? []), aligned];
  const features = mark ? [...record.features, traceFeature(aligned, record.sequence.length)] : record.features;
  return { ...record, traces, features };
}

/** Takes a trace off a record again, along with the feature that marked it. */
export function withoutTrace(record: SeqRecord, id: string): SeqRecord {
  const going = (record.traces ?? []).find((t) => t.id === id);
  const traces = (record.traces ?? []).filter((t) => t.id !== id);
  if (!going) return { ...record, traces };
  const mark = traceFeature(going, record.sequence.length);
  let dropped = false;
  const features = record.features.filter((f) => {
    if (dropped || f.kind !== mark.kind || f.label !== mark.label) return true;
    const sameSpan = f.location.spans[0]?.start === mark.location.spans[0]?.start;
    if (!sameSpan) return true;
    dropped = true;
    return false;
  });
  return { ...record, traces, features };
}

/**
 * A trace written out along the whole sequence, ready for the sequence view
 * to slice row by row: the read's own base at every position it covers, a
 * space where it covers nothing, and a flag where it disagrees.
 */
export interface TraceRow {
  name: string;
  letters: string;
  wrong: Uint8Array;
}

export function traceLetters(record: SeqRecord, aligned: AlignedTrace): TraceRow {
  const length = record.sequence.length;
  const letters = new Array<string>(length).fill(" ");
  const wrong = new Uint8Array(length);
  const map = mapAlignment(aligned.alignment);
  for (let i = 0; i < map.readAtRef.length; i++) {
    const read = map.readAtRef[i];
    if (read < 0) continue;
    // A read that crossed the origin carries on past the end of the sequence.
    const at = (map.refStart + i) % length;
    letters[at] = orientedBase(aligned, read) || " ";
    if (letters[at] !== record.sequence[at]?.toUpperCase()) wrong[at] = 1;
  }
  return { name: aligned.trace.name, letters: letters.join(""), wrong };
}

/** One feature over a stretch of a row, in the row's own base positions. */
export interface FeatureRun {
  /** Where the feature is in the record's list. */
  index: number;
  from: number;
  /** One past the last base, so `to - from` is how many bases it covers here. */
  to: number;
  /** Which line of the band it is drawn on, so overlapping features stack. */
  lane: number;
}

/**
 * The features that run through one row of a trace. `positions` holds the
 * sequence position under each base of the row, or null where the read has
 * nothing under it (its own insertions, or a read on no sequence at all).
 */
export function featureRuns(features: Feature[], positions: (number | null)[], seqLen: number): FeatureRun[] {
  if (!seqLen) return [];
  const covers = (feature: Feature, at: number): boolean => {
    const here = ((at % seqLen) + seqLen) % seqLen;
    return feature.location.spans.some((span) => here >= span.start && here < span.end);
  };
  const runs: Omit<FeatureRun, "lane">[] = [];
  features.forEach((feature, index) => {
    let from: number | null = null;
    for (let i = 0; i <= positions.length; i++) {
      const at = positions[i];
      const inside = i < positions.length && at != null && covers(feature, at);
      if (inside && from == null) from = i;
      if (!inside && from != null) {
        runs.push({ index, from, to: i });
        from = null;
      }
    }
  });
  // Lanes are filled greedily from the left, so a row with one feature uses
  // one line and only overlapping ones stack.
  const laneEnds: number[] = [];
  return runs
    .sort((a, b) => a.from - b.from || b.to - a.to)
    .map((run) => {
      let lane = laneEnds.findIndex((end) => end <= run.from);
      if (lane < 0) lane = laneEnds.push(0) - 1;
      laneEnds[lane] = run.to;
      return { ...run, lane };
    });
}

/** Why a trace cannot be put on this sequence, or null if it can. */
export function traceProblem(record: SeqRecord | null, trace: Trace | null): string | null {
  if (!record) return "Open a sequence to add a trace to.";
  if (!trace) return "Choose a trace to add.";
  if (!trace.sequence.length) return "That trace has no bases in it.";
  if ((record.traces ?? []).some((t) => t.trace.name === trace.name)) return `${trace.name} is already on this sequence.`;
  return null;
}
