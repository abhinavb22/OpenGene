import type { Feature, Selection } from "../types";

const COMPLEMENT: Record<string, string> = {
  A: "T", T: "A", U: "A", G: "C", C: "G", R: "Y", Y: "R", K: "M", M: "K",
  B: "V", V: "B", D: "H", H: "D", S: "S", W: "W", N: "N",
};

export function complement(seq: string): string {
  let out = "";
  for (const base of seq) out += COMPLEMENT[base] ?? base;
  return out;
}

export function reverseComplement(seq: string): string {
  return complement(seq).split("").reverse().join("");
}

export function gcPercent(seq: string): number {
  if (seq.length === 0) return 0;
  let gc = 0;
  for (const base of seq) if (base === "G" || base === "C" || base === "S") gc++;
  return (100 * gc) / seq.length;
}

// ---------------------------------------------------------------- selection

export function selectionLength(sel: Selection, seqLen: number): number {
  return sel.end >= sel.start ? sel.end - sel.start : seqLen - sel.start + sel.end;
}

/** The selection as one or two plain ranges (two when it wraps the origin). */
export function selectionRanges(sel: Selection, seqLen: number): [number, number][] {
  if (sel.start === sel.end) return [];
  if (sel.end > sel.start) return [[sel.start, sel.end]];
  return [
    [sel.start, seqLen],
    [0, sel.end],
  ].filter(([a, b]) => b > a) as [number, number][];
}

export function selectedBases(sel: Selection, sequence: string): string {
  return selectionRanges(sel, sequence.length)
    .map(([a, b]) => sequence.slice(a, b))
    .join("");
}

// ----------------------------------------------------------------- features

/** Feature keys drawn as plain boxes rather than arrows. */
const UNDIRECTED = new Set([
  "misc_feature", "repeat_region", "protein_bind", "misc_binding", "source",
  "gap", "variation", "misc_difference", "mobile_element", "stem_loop",
]);

export function isDirectional(feature: Feature): boolean {
  return !UNDIRECTED.has(feature.kind);
}

/** Features worth drawing: everything except the whole-record `source`. */
export function visibleFeatures(features: Feature[]): Feature[] {
  return features.filter((f) => f.kind !== "source");
}

const KIND_COLORS: Record<string, string> = {
  CDS: "#f0846a",
  gene: "#86b8de",
  promoter: "#5aa469",
  terminator: "#d1495b",
  rep_origin: "#f2d14b",
  misc_feature: "#9aa6b2",
  protein_bind: "#4a90d9",
  primer_bind: "#9b5de5",
  RBS: "#2bb3a3",
  regulatory: "#2bb3a3",
  polyA_signal: "#e07a3f",
  enhancer: "#3f9d55",
  LTR: "#b07cc6",
  repeat_region: "#a8a8a8",
  sig_peptide: "#e56b9f",
  mRNA: "#7ea6c9",
  ncRNA: "#7ea6c9",
  tRNA: "#7ea6c9",
  rRNA: "#7ea6c9",
  intron: "#c2c2c2",
  exon: "#86b8de",
};

/** The default colour for a feature type. */
export function kindColor(kind: string): string {
  return KIND_COLORS[kind] ?? "#95a5a6";
}

/** Colour for selectable markers (antibiotic / auxotrophic resistance genes). */
export const MARKER_COLOR = "#7b86e8";

const MARKER_NAME =
  /^(amp|bla|kan|neo|cam|cat|tet|hyg|bsd|pac|zeo|ble|nat|sh ?ble|spec|aad|gent|aac|strep|URA3|LEU2|HIS3|TRP1|LYS2|ADE2|MET15)|resist|marker|^(Amp|Kan|Cm|Tet|Hyg|Zeo|Spec|Gent|Neo|Nat)R$|MX$/i;

/** A CDS that is a selectable marker, judged by its name, product or note. */
export function isMarker(feature: Feature): boolean {
  if (feature.kind !== "CDS") return false;
  const text = [feature.label, ...feature.qualifiers
    .filter((q) => ["gene", "product", "note"].includes(q.key))
    .map((q) => q.value ?? "")];
  return text.some((t) => MARKER_NAME.test(t.trim()));
}

export function featureColor(feature: Feature): string {
  return feature.color ?? (isMarker(feature) ? MARKER_COLOR : kindColor(feature.kind));
}

/** Protein strips: one colour for the top strand, one for the bottom. */
export const PROTEIN_COLORS = { forward: "#ffd08a", reverse: "#b9e8a5" } as const;

/** Mixes a #rrggbb colour with white: 0 keeps it, 1 gives white. */
export function tint(hex: string, amount: number): string {
  const n = parseInt(hex.slice(1), 16);
  const mix = (c: number) => Math.round(c + (255 - c) * amount);
  const [r, g, b] = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map(mix);
  return `#${((r << 16) | (g << 8) | b).toString(16).padStart(6, "0")}`;
}

/** Dark text on light fills, white text on dark ones. */
export function textColorOn(fill: string): string {
  const n = parseInt(fill.slice(1), 16);
  const r = (n >> 16) & 255, g = (n >> 8) & 255, b = n & 255;
  const luminance = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
  return luminance > 0.6 ? "#1d1f21" : "#ffffff";
}

/**
 * The stretch a feature covers, as a selection. For a feature that wraps the
 * origin (spans …6463 and 0…) this gives start > end.
 */
export function featureSelection(feature: Feature, seqLen: number): Selection {
  const arcs = featureArcs(feature, seqLen);
  if (arcs.length === 0) return { start: 0, end: 0 };
  const first = arcs[0];
  const last = arcs[arcs.length - 1];
  return { start: first.start, end: last.end > seqLen ? last.end - seqLen : last.end };
}

export interface Arc {
  /** 0-based start. */
  start: number;
  /** End, which may exceed the sequence length for a piece that wraps the origin. */
  end: number;
  /** Whether this piece carries the arrowhead. */
  head: boolean;
}

/**
 * The pieces to draw for a feature, in increasing position, with spans that
 * meet at the origin merged so a wrapping feature is one continuous arc.
 */
export function featureArcs(feature: Feature, seqLen: number): Arc[] {
  const spans = [...feature.location.spans]
    .filter((s) => s.end >= s.start)
    .map((s) => ({ start: s.start, end: s.end }))
    .sort((a, b) => a.start - b.start);
  if (spans.length === 0) return [];

  // Merge a piece ending at the origin with one starting at it.
  const last = spans[spans.length - 1];
  if (spans.length > 1 && last.end === seqLen && spans[0].start === 0) {
    const head = spans.shift()!;
    last.end = seqLen + head.end;
  }

  const forward = feature.strand === "forward";
  return spans.map((s, i) => ({
    ...s,
    head: forward ? i === spans.length - 1 : i === 0,
  }));
}

/**
 * The gaps between a feature's pieces (introns, say), each from the end of one
 * piece to the start of the next in the feature's own order. `end` may exceed
 * the sequence length for a gap across the origin. Pieces that only meet at
 * the origin are one piece, with no gap.
 */
export function featureGaps(feature: Feature, seqLen: number): { start: number; end: number }[] {
  const spans = feature.location.spans.filter((s) => s.end > s.start);
  const ordered = feature.strand === "reverse" ? [...spans].reverse() : spans;
  const gaps: { start: number; end: number }[] = [];
  for (let i = 1; i < ordered.length; i++) {
    const prev = ordered[i - 1];
    const cur = ordered[i];
    if (prev.end === seqLen && cur.start === 0) continue;
    if (cur.start === prev.end) continue;
    gaps.push({ start: prev.end, end: cur.start < prev.end ? cur.start + seqLen : cur.start });
  }
  return gaps;
}

/** A LOCUS name the GenBank writer can use: no spaces, nothing exotic. */
export function tidyName(text: string): string {
  return text.trim().replace(/[^A-Za-z0-9_.-]+/g, "_").replace(/^_|_$/g, "");
}

export function formatBp(n: number): string {
  return n.toLocaleString("en-US");
}

/** 1-based inclusive range text for people: `5433..6293`. */
export function rangeText(sel: Selection): string {
  return `${sel.start + 1}..${sel.end}`;
}
