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
