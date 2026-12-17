// Creating and editing features from the Add/Edit Feature dialog.

import type { Feature, Location, Span, Strand, Topology } from "../types";

/** Feature types offered in the dialog, most used first. */
export const FEATURE_TYPES = [
  "CDS", "gene", "promoter", "terminator", "RBS", "rep_origin", "primer_bind",
  "protein_bind", "misc_feature", "polyA_signal", "enhancer", "sig_peptide",
  "regulatory", "LTR", "repeat_region", "mRNA", "ncRNA", "exon", "intron", "misc_binding",
];

export interface FeatureDraft {
  name: string;
  kind: string;
  /** 1-based, inclusive, as people type them. start > end wraps the origin. */
  start: number;
  end: number;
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
  const span = (s: number, e: number): Span => ({ start: s, end: e, strand, partialStart: false, partialEnd: false });
  let spans: Span[];
  let raw: string;
  if (start <= end) {
    spans = [span(start - 1, end)];
    raw = start === end ? `${start}` : `${start}..${end}`;
  } else {
    // Wraps the origin. Spans are kept in 5'→3' order, as the file reader does.
    const tail = span(start - 1, seqLen);
    const head = span(0, end);
    spans = strand === "forward" ? [tail, head] : [head, tail];
    raw = `join(${start}..${seqLen},1..${end})`;
  }
  return { spans, raw: strand === "reverse" ? `complement(${raw})` : raw };
}

/**
 * Builds a feature from the dialog. When editing, the original's other
 * qualifiers (notes, database references, …) are kept; its label is replaced.
 */
export function buildFeature(draft: FeatureDraft, seqLen: number, original?: Feature): Feature {
  const name = draft.name.trim();
  const qualifiers = (original?.qualifiers ?? []).filter((q) => q.key !== "label");
  qualifiers.unshift({ key: "label", value: name });
  return {
    kind: draft.kind,
    location: makeLocation(draft.start, draft.end, draft.strand, seqLen),
    qualifiers,
    label: name,
    strand: draft.strand,
    color: draft.color,
    showTranslation: draft.kind === "CDS" ? draft.showTranslation : undefined,
  };
}
