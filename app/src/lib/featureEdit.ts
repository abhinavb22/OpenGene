// Creating and editing features from the Add/Edit Feature dialog.

import type { Feature, Location, Span, Strand, Topology } from "../types";

/** Feature types offered in the dialog, most used first. */
export const FEATURE_TYPES = [
  "CDS", "gene", "promoter", "terminator", "RBS", "rep_origin", "primer_bind",
  "protein_bind", "misc_feature", "polyA_signal", "enhancer", "sig_peptide",
  "regulatory", "LTR", "repeat_region", "mRNA", "ncRNA", "exon", "intron", "misc_binding",
];

/** A piece of a feature, 1-based and inclusive as people type it. start > end wraps the origin. */
export interface Segment {
  start: number;
  end: number;
}

export interface FeatureDraft {
  name: string;
  kind: string;
  /** One or more pieces (exons, say), in order along the top strand. */
  segments: Segment[];
  strand: Strand;
  color: string;
  showTranslation: boolean;
}

/** Problem with the draft's range, or null when it is fine. */
export function rangeError(start: number, end: number, seqLen: number, topology: Topology): string | null {
  if (!Number.isInteger(start) || !Number.isInteger(end)) return "Start and end must be whole numbers.";
  if (start < 1 || end < 1) return "Positions start at 1.";
  if (start > seqLen || end > seqLen) return `The sequence is only ${seqLen.toLocaleString("en-US")} bp long.`;
  if (start > end && topology !== "circular") return "Start must not be after end on a linear sequence.";
  return null;
}

/** Length in bp of a 1-based inclusive range, wrapping the origin when start > end. */
export function rangeLength(start: number, end: number, seqLen: number): number {
  return start <= end ? end - start + 1 : seqLen - start + 1 + end;
}

/** A Location for a 1-based inclusive range, written as GenBank would write it. */
export function makeLocation(start: number, end: number, strand: Strand, seqLen: number): Location {
  return segmentsLocation([{ start, end }], strand, seqLen);
}

/**
 * A Location for one or more segments listed along the top strand. Spans are
 * kept in 5'→3' order, as the file reader does: reversed for the bottom strand.
 */
export function segmentsLocation(segments: Segment[], strand: Strand, seqLen: number): Location {
  const span = (s: number, e: number): Span => ({ start: s, end: e, strand, partialStart: false, partialEnd: false });
  const spans: Span[] = [];
  const parts: string[] = [];
  for (const { start, end } of segments) {
    if (start <= end) {
      spans.push(span(start - 1, end));
      parts.push(start === end ? `${start}` : `${start}..${end}`);
    } else {
      // Wraps the origin.
      spans.push(span(start - 1, seqLen), span(0, end));
      parts.push(`${start}..${seqLen}`, `1..${end}`);
    }
  }
  if (strand === "reverse") spans.reverse();
  const raw = parts.length === 1 ? parts[0] : `join(${parts.join(",")})`;
  return { spans, raw: strand === "reverse" ? `complement(${raw})` : raw };
}

/**
 * The segments of a location as the dialog lists them: along the top strand,
 * with the two halves of a piece that crosses the origin made one again.
 */
export function locationSegments(location: Location, strand: Strand, seqLen: number): Segment[] {
  const spans = location.spans.filter((s) => s.end > s.start);
  const ordered = strand === "reverse" ? [...spans].reverse() : spans;
  const segments: Segment[] = [];
  ordered.forEach((s, i) => {
    const prev = ordered[i - 1];
    if (prev && prev.end === seqLen && s.start === 0 && segments.length) {
      segments[segments.length - 1].end = s.end;
    } else {
      segments.push({ start: s.start + 1, end: s.end });
    }
  });
  return segments;
}

/**
 * Segments in order along the top strand. On a linear sequence that is by
 * position; on a circle the first one listed stays first, so a feature that
 * runs across the origin keeps the order it was given in.
 */
export function orderSegments(segments: Segment[], topology: Topology): Segment[] {
  const sorted = [...segments].sort((a, b) => a.start - b.start);
  if (topology !== "circular" || segments.length < 2) return sorted;
  const first = sorted.indexOf(segments[0]);
  return [...sorted.slice(first), ...sorted.slice(0, first)];
}

/** Problem with a set of segments, or null when they are fine. */
export function segmentsError(segments: Segment[], seqLen: number, topology: Topology): string | null {
  if (segments.length === 0) return "A feature needs at least one segment.";
  for (const [i, s] of segments.entries()) {
    const problem = rangeError(s.start, s.end, seqLen, topology);
    if (problem) return segments.length > 1 ? `Segment ${i + 1}: ${problem}` : problem;
  }
  if (segments.filter((s) => s.start > s.end).length > 1) return "Only one segment can run across the origin.";
  const pieces = segments
    .flatMap((s) => (s.start <= s.end ? [[s.start, s.end]] : [[s.start, seqLen], [1, s.end]]))
    .sort((a, b) => a[0] - b[0]);
  for (let i = 1; i < pieces.length; i++) if (pieces[i][0] <= pieces[i - 1][1]) return "Segments must not overlap.";
  return null;
}

/** Total length in bp of the segments. */
export function segmentsLength(segments: Segment[], seqLen: number): number {
  return segments.reduce((sum, s) => sum + rangeLength(s.start, s.end, seqLen), 0);
}

/**
 * Builds a feature from the dialog. When editing, the original's other
 * qualifiers (notes, database references, …) are kept; its label is replaced.
 */
export function buildFeature(draft: FeatureDraft, seqLen: number, original?: Feature, topology: Topology = "circular"): Feature {
  const name = draft.name.trim();
  const qualifiers = (original?.qualifiers ?? []).filter((q) => q.key !== "label");
  qualifiers.unshift({ key: "label", value: name });
  return {
    kind: draft.kind,
    location: segmentsLocation(orderSegments(draft.segments, topology), draft.strand, seqLen),
    qualifiers,
    label: name,
    strand: draft.strand,
    color: draft.color,
    showTranslation: draft.kind === "CDS" ? draft.showTranslation : undefined,
  };
}
