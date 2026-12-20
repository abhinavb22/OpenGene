// Translating coding features into amino acids, keeping track of which bases
// each codon came from so it can be drawn under the right place.

import type { Feature } from "../types";
import { complement } from "./seq";

// The standard genetic code (NCBI table 1; table 11 for bacteria and plasmids
// codes the same amino acids). Codons are ordered T, C, A, G at each position.
const BASES = "TCAG";
const STANDARD = "FFLLSSSSYY**CC*WLLLLPPPPHHQQRRRRIIIMTTTTNNKKSSRRVVVVAAAADDEEGGGG";

export function translateCodon(codon: string): string {
  if (codon.length !== 3) return "X";
  let index = 0;
  for (const base of codon.replace(/U/g, "T")) {
    const k = BASES.indexOf(base);
    if (k < 0) return "X";
    index = index * 4 + k;
  }
  return STANDARD[index];
}

export interface Codon {
  aa: string;
  /** The three bases, in reading order, as 0-based positions in the sequence. */
  positions: [number, number, number];
  /** True when read from the bottom strand. */
  reverse: boolean;
}

const NAMES: Record<string, string> = {
  A: "Ala", R: "Arg", N: "Asn", D: "Asp", C: "Cys", Q: "Gln", E: "Glu", G: "Gly", H: "His", I: "Ile",
  L: "Leu", K: "Lys", M: "Met", F: "Phe", P: "Pro", S: "Ser", T: "Thr", W: "Trp", Y: "Tyr", V: "Val",
  "*": "Stop", X: "Unknown",
};

/** Three-letter name of an amino acid: `M` → `Met`, `*` → `Stop`. */
export function aminoAcidName(aa: string): string {
  return NAMES[aa] ?? aa;
}

/** The codon's bases as read 5'→3' on its own strand, e.g. `ATG`. */
export function codonBases(codon: Codon, sequence: string): string {
  const bases = codon.positions.map((p) => sequence[p]).join("");
  return codon.reverse ? complement(bases) : bases;
}

/** Features that get a translation track. */
export function isTranslatable(feature: Feature): boolean {
  return feature.kind === "CDS";
}

/**
 * Codons of a coding feature in reading order. Follows the spans in their
 * 5'→3' order (so introns and origin-wrapping features work), reads reverse
 * spans on the bottom strand, and honours /codon_start.
 */
export function translateFeature(feature: Feature, sequence: string): Codon[] {
  const positions: number[] = [];
  const reverse: boolean[] = [];
  for (const span of feature.location.spans) {
    if (span.strand === "forward") {
      for (let p = span.start; p < span.end; p++) (positions.push(p), reverse.push(false));
    } else {
      for (let p = span.end - 1; p >= span.start; p--) (positions.push(p), reverse.push(true));
    }
  }

  const codonStart = Number(feature.qualifiers.find((q) => q.key === "codon_start")?.value ?? 1);
  const offset = codonStart >= 1 && codonStart <= 3 ? codonStart - 1 : 0;

  const codons: Codon[] = [];
  for (let i = offset; i + 3 <= positions.length; i += 3) {
    let triplet = "";
    for (let k = i; k < i + 3; k++) {
      const base = sequence[positions[k]];
      triplet += reverse[k] ? complement(base) : base;
    }
    codons.push({
      aa: translateCodon(triplet),
      positions: [positions[i], positions[i + 1], positions[i + 2]],
      reverse: reverse[i + 1],
    });
  }
  return codons;
}

/**
 * The codons a translation reads on into past its own end, in the same frame
 * and direction, up to and including the next stop codon. Empty when it
 * already ends on a stop. A linear sequence stops at its end; a circular one
 * reads through the origin, but never more than once round.
 */
export function translateOnward(codons: Codon[], sequence: string, circular: boolean): Codon[] {
  const last = codons[codons.length - 1];
  if (!last || last.aa === "*") return [];
  const n = sequence.length;
  const step = last.reverse ? -1 : 1;
  let p = last.positions[2];
  const onward: Codon[] = [];
  for (let read = 0; read + 3 <= n; read += 3) {
    const positions: number[] = [];
    for (let k = 0; k < 3; k++) {
      p += step;
      if (p < 0 || p >= n) {
        if (!circular) return onward;
        p = (p + n) % n;
      }
      positions.push(p);
    }
    const bases = positions.map((q) => sequence[q]).join("");
    const aa = translateCodon(last.reverse ? complement(bases) : bases);
    onward.push({ aa, positions: positions as [number, number, number], reverse: last.reverse });
    if (aa === "*") break;
  }
  return onward;
}

/**
 * A stand-in feature covering the bases of `codons`, so the sequence view can
 * give a translation's onward reading a lane of its own. Never stored.
 */
export function onwardFeature(codons: Codon[], of: Feature): Feature {
  const sorted = [...new Set(codons.flatMap((c) => c.positions))].sort((a, b) => a - b);
  const spans: Feature["location"]["spans"] = [];
  for (const p of sorted) {
    const span = spans[spans.length - 1];
    if (span && span.end === p) span.end = p + 1;
    else spans.push({ start: p, end: p + 1, strand: of.strand, partialStart: false, partialEnd: false });
  }
  return { kind: "misc_feature", label: `(in frame with ${of.label})`, strand: of.strand, qualifiers: [], location: { spans, raw: "" } };
}
