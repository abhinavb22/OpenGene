// Cutting a sequence with restriction enzymes, and the fragments that fall
// out of it. A fragment remembers the ends it was cut with, so a ligation can
// tell which fragments will go back together.

import type { Feature, FragmentEnd, Span, SeqRecord } from "../types";
import { enzymeGroups, findSites, type CutSite, type EnzymeGroup, type EnzymeSet } from "./enzymes";
import { complement, formatBp, reverseComplement, tidyName } from "./seq";

/**
 * One end of a fragment. `top` is the single-stranded stretch read along the
 * top strand, whichever strand actually carries it — written that way, two
 * ends that anneal have the same `kind` and the same `top`.
 */
export type End = FragmentEnd;

export const BLUNT_END: End = { kind: "blunt", top: "", enzyme: null };

/** One cut: where it falls on each strand, and whose it is. */
export interface Cut {
  /** Boundary on the top strand, 0…length-1. */
  top: number;
  /** Boundary on the bottom strand. */
  bottom: number;
  enzyme: string;
}

export interface Fragment {
  /** The fragment's top strand, 5′→3′, overhangs included. */
  sequence: string;
  left: End;
  right: End;
  /** Where the top strand starts on the sequence it was cut from. */
  start: number;
  /** The fragment, ready to open in a window. */
  record: SeqRecord;
}

/** Enzymes by name, for the dialog to offer. */
export function digestEnzymes(set: EnzymeSet): EnzymeGroup[] {
  return enzymeGroups(set)
    .filter((g) => g.fst5 != null && g.fst3 != null && g.scd5 == null)
    .sort((a, b) => a.names[0].localeCompare(b.names[0]));
}

/** The named enzyme, whichever set it is in. */
export function findEnzyme(name: string, set: EnzymeSet): EnzymeGroup | null {
  const wanted = name.toLowerCase();
  return enzymeGroups(set).find((g) => g.names.some((n) => n.toLowerCase() === wanted)) ?? null;
}

/** Every cut these enzymes make in the sequence, in order along the top strand. */
export function cutsOf(record: SeqRecord, enzymes: EnzymeGroup[]): Cut[] {
  const found = findSites(record.sequence, record.topology, enzymes);
  const cuts: Cut[] = [];
  for (const [group, sites] of found) {
    for (const site of sites) {
      for (const cut of site.cuts) cuts.push({ top: cut.top, bottom: cut.bottom, enzyme: group.names[0] });
    }
  }
  // Two enzymes cutting at the same boundary are the same cut, once.
  const seen = new Set<string>();
  return cuts
    .filter((c) => {
      const key = `${c.top}|${c.bottom}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    })
    .sort((a, b) => a.top - b.top || a.bottom - b.bottom);
}

/** An enzyme the dialog can offer, with how often it cuts this sequence. */
export interface EnzymeChoice {
  name: string;
  group: EnzymeGroup;
  cuts: number;
}

/**
 * Every enzyme that cuts this sequence, the rarest cutters first — those are
 * the ones worth cloning with.
 */
export function enzymeChoices(record: SeqRecord, set: EnzymeSet): EnzymeChoice[] {
  const groups = digestEnzymes(set);
  const found = findSites(record.sequence, record.topology, groups);
  return groups
    .map((group) => ({
      name: group.names[0],
      group,
      cuts: (found.get(group) ?? []).reduce((n: number, site: CutSite) => n + site.cuts.length, 0),
    }))
    .filter((choice) => choice.cuts > 0)
    .sort((a, b) => a.cuts - b.cuts || a.name.localeCompare(b.name));
}

/**
 * The end a cut leaves. The piece before the cut and the piece after it get
 * the same reading: they meet over the same stretch of sequence, and only
 * which strand carries it single-stranded differs. Two ends anneal exactly
 * when their kind and their `top` match, which is what a ligation looks for.
 */
export function endOfCut(sequence: string, cut: Cut): End {
  const lo = Math.min(cut.top, cut.bottom);
  const hi = Math.max(cut.top, cut.bottom);
  return {
    kind: cut.bottom === cut.top ? "blunt" : cut.bottom > cut.top ? "5" : "3",
    top: hi > lo ? slice(sequence, lo, hi - lo) : "",
    enzyme: cut.enzyme,
  };
}

/** `length` bases from `start`, running past the end of a circular sequence. */
function slice(sequence: string, start: number, length: number): string {
  const len = sequence.length;
  let out = "";
  for (let i = 0; i < length; i++) out += sequence[(start + i) % len];
  return out;
}

/** The ranges of the original sequence a fragment covers (two if it wraps). */
function windowRanges(start: number, length: number, seqLen: number): [number, number][] {
  if (start + length <= seqLen) return [[start, start + length]];
  return [
    [start, seqLen],
    [0, start + length - seqLen],
  ];
}

/**
 * A feature moved into a fragment's coordinates, or null when the fragment
 * holds none of it. A feature the enzymes cut through is disrupted, so it is
 * dropped: no fragment carries it, nor anything made from them later.
 */
function carryFeature(feature: Feature, start: number, length: number, seqLen: number): Feature | null {
  const spans: Span[] = [];
  for (const span of feature.location.spans) {
    for (const [from, to] of windowRanges(start, length, seqLen)) {
      const lo = Math.max(span.start, from);
      const hi = Math.min(span.end, to);
      if (lo >= hi) continue;
      if (lo > span.start || hi < span.end) return null;
      const shift = (base: number) => (base - start + seqLen) % seqLen;
      spans.push({
        start: shift(lo),
        end: shift(lo) + (hi - lo),
        strand: span.strand,
        partialStart: span.partialStart,
        partialEnd: span.partialEnd,
      });
    }
  }
  if (!spans.length) return null;
  spans.sort((a, b) => a.start - b.start);
  return { ...feature, location: { spans, raw: "" } };
}

/**
 * What a fragment is called: where it came from, then the two enzymes that
 * made its ends, then `cut` — `pUC19_EcoRI_BamHI_cut`, or
 * `PCR_pUC19_EcoRI_BamHI_cut` for a PCR product cut afterwards. An end the
 * sequence already had is written `end`. Fragments that would share a name
 * are numbered apart.
 */
export function fragmentName(source: string, left: End, right: End): string {
  const from = tidyName(source) || "fragment";
  const ends = [left.enzyme, right.enzyme].map((e) => tidyName(e ?? "") || "end");
  return `${from.slice(0, 28)}_${ends.join("_")}_cut`;
}

/** Fragment names, with any repeats numbered apart. */
function uniqueNames(names: string[]): string[] {
  const used = new Map<string, number>();
  return names.map((name) => {
    const seen = used.get(name) ?? 0;
    used.set(name, seen + 1);
    return seen ? `${name}_${seen + 1}` : name;
  });
}

/**
 * Every fragment the enzymes cut the sequence into, longest first.
 *
 * A circular sequence with n cuts gives n fragments; a linear one gives n + 1,
 * the first and last keeping the ends it already had. One cut in a plasmid
 * gives one linear fragment — the whole thing, opened up.
 */
export function digest(record: SeqRecord, enzymes: EnzymeGroup[]): Fragment[] {
  const sequence = record.sequence.toUpperCase();
  const seqLen = sequence.length;
  const cuts = cutsOf(record, enzymes);
  if (!seqLen || !cuts.length) return [];
  const circular = record.topology === "circular";

  const pieces: { start: number; length: number; left: End; right: End }[] = [];
  if (circular) {
    cuts.forEach((cut, i) => {
      const next = cuts[(i + 1) % cuts.length];
      // One cut opens the whole plasmid; otherwise each piece runs to the next cut.
      const length = (next.top - cut.top + seqLen) % seqLen || seqLen;
      pieces.push({ start: cut.top, length, left: endOfCut(sequence, cut), right: endOfCut(sequence, next) });
    });
  } else {
    const bounds = [0, ...cuts.map((c) => c.top), seqLen];
    for (let i = 0; i < bounds.length - 1; i++) {
      const length = bounds[i + 1] - bounds[i];
      if (length <= 0) continue;
      pieces.push({
        start: bounds[i],
        length,
        left: i === 0 ? { ...BLUNT_END } : endOfCut(sequence, cuts[i - 1]),
        right: i === bounds.length - 2 ? { ...BLUNT_END } : endOfCut(sequence, cuts[i]),
      });
    }
  }

  const names = uniqueNames(pieces.map((piece) => fragmentName(record.name, piece.left, piece.right)));
  const fragments = pieces.map((piece, i) => {
    const seq = slice(sequence, piece.start, piece.length);
    const features = record.features
      .map((f) => carryFeature(f, piece.start, piece.length, seqLen))
      .filter((f): f is Feature => f !== null);
    const cutWith = [piece.left.enzyme, piece.right.enzyme].filter(Boolean).join(" + ") || "the ends it had";
    return {
      sequence: seq,
      left: piece.left,
      right: piece.right,
      start: piece.start,
      record: {
        name: names[i],
        definition: `${formatBp(seq.length)} bp ${record.name || "fragment"} cut with ${cutWith}`,
        accession: null,
        molecule: record.molecule,
        topology: "linear" as const,
        sequence: seq,
        features,
        primers: [],
        header: null,
        warnings: [],
        ends: { left: piece.left, right: piece.right },
      },
    };
  });

  return fragments.sort((a, b) => b.sequence.length - a.sequence.length || a.start - b.start);
}

/** How an end reads for people: "EcoRI, 5′ AATT" or "SmaI, blunt". */
export function endText(end: End): string {
  const where = end.enzyme ? `${end.enzyme}, ` : "";
  if (end.kind === "blunt") return `${where}blunt`;
  return `${where}${end.kind}′ ${end.top}`;
}

/** The fragment's ends read from its own top strand, for a tooltip. */
export function endDetail(end: End): string {
  if (end.kind === "blunt") return "Blunt end";
  const strand = end.kind === "5" ? "5′ overhang" : "3′ overhang";
  return `${strand} ${end.top} (${reverseComplement(end.top)} on the other strand)`;
}

/**
 * How a cut fragment's bottom strand differs from its top at the two ends, for
 * drawing. The top strand is the sequence itself; at a 5′ end on the left (or
 * a 3′ end on the right) the bottom strand stops short, and at a 3′ end on the
 * left (or a 5′ end on the right) it runs on past the top. `leftExtra` and
 * `rightExtra` are those bottom bases, written 3′→5′ as the view draws them.
 */
export interface StrandEnds {
  leftMissing: number;
  rightMissing: number;
  leftExtra: string;
  rightExtra: string;
}

export const PLAIN_ENDS: StrandEnds = { leftMissing: 0, rightMissing: 0, leftExtra: "", rightExtra: "" };

export function strandEnds(record: Pick<SeqRecord, "ends" | "topology" | "sequence">): StrandEnds {
  const ends = record.ends;
  if (!ends || record.topology !== "linear") return PLAIN_ENDS;
  const { left, right } = ends;
  const len = record.sequence.length;
  return {
    leftMissing: left.kind === "5" ? Math.min(left.top.length, len) : 0,
    rightMissing: right.kind === "3" ? Math.min(right.top.length, len) : 0,
    leftExtra: left.kind === "3" ? complement(left.top) : "",
    rightExtra: right.kind === "5" ? complement(right.top) : "",
  };
}

/** Why a digest cannot be run, in a sentence, or null when it can. */
export function digestProblem(record: SeqRecord | null, enzymes: EnzymeGroup[], cuts: Cut[]): string | null {
  if (!record) return "Choose a sequence.";
  if (!enzymes.length) return "Choose at least one enzyme.";
  if (!cuts.length) return `${enzymes.map((e) => e.names[0]).join(" and ")} do not cut ${record.name}.`;
  return null;
}
