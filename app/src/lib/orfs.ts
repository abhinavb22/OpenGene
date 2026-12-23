// Open reading frame (ORF) finder: ATG … stop, in all six frames.

import type { SeqRecord, Topology } from "../types";
import { complement, PROTEIN_COLORS } from "./seq";
import { translateCodon, type Codon } from "./translate";


export interface Orf {
  strand: "forward" | "reverse";
  /** Reading frame: 1, 2, 3 on the top strand; -1, -2, -3 on the bottom. */
  frame: number;
  /** 0-based start (lowest position covered). */
  start: number;
  /** End, exclusive and including the stop codon. Exceeds the sequence length when the ORF wraps the origin. */
  end: number;
  /** Amino acids, not counting the stop. */
  length: number;
  /** Every codon in reading order, the stop codon last. */
  codons: Codon[];
}

const STOPS = new Set(["TAA", "TAG", "TGA"]);

/**
 * Finds ATG…stop ORFs in all six frames coding for at least `minLength`
 * amino acids (the stop is not counted). Each ORF starts at the first ATG
 * after the previous stop in its frame, so it is the longest possible; ATGs
 * inside it are not reported separately. On a circular sequence ORFs may run
 * across the origin.
 */
export function findOrfs(sequence: string, topology: Topology, minLength: number): Orf[] {
  const len = sequence.length;
  if (len < 6) return [];
  const circular = topology === "circular";
  const orfs: Orf[] = [];

  for (const strand of ["forward", "reverse"] as const) {
    // Read the bottom strand as its reverse complement, then map back.
    const read = strand === "forward" ? sequence : complement(sequence).split("").reverse().join("");
    const text = circular ? read + read : read;
    // Position in `sequence` of base i of `read`, and whether it is complemented.
    const toSeq = (i: number) => (strand === "forward" ? i % len : len - 1 - (i % len));

    for (let f = 0; f < 3; f++) {
      // ATGs since the last stop; the first one still within reach opens the ORF.
      let starts: number[] = [];
      for (let i = f; i + 3 <= text.length; i += 3) {
        const codon = text.slice(i, i + 3);
        if (codon === "ATG" && i < len) starts.push(i);
        // An ORF cannot be longer than the whole circle: give up on that ATG, not on later ones.
        if (starts.length > 0 && i + 3 - starts[0] > len) starts.shift();
        if (!STOPS.has(codon)) continue;
        if (starts.length === 0) continue;
        const orfStart = starts[0];

        const end = i + 3;
        const aminoAcids = (end - orfStart) / 3 - 1;
        if (aminoAcids >= minLength) {
          const codons: Codon[] = [];
          for (let k = orfStart; k < end; k += 3) {
            const triplet = text.slice(k, k + 3);
            codons.push({
              aa: translateCodon(triplet),
              positions: [toSeq(k), toSeq(k + 1), toSeq(k + 2)],
              reverse: strand === "reverse",
            });
          }
          // Express as start…end on the top strand, end > len when wrapping.
          let start: number, stop: number;
          if (strand === "forward") {
            start = orfStart;
            stop = end;
          } else {
            start = len - end;
            stop = len - orfStart;
            if (start < 0) {
              start += len;
              stop += len;
            }
          }
          orfs.push({
            strand,
            frame: (strand === "forward" ? 1 : -1) * (f + 1),
            start,
            end: stop,
            length: aminoAcids,
            codons,
          });
        }
        starts = [];
      }
    }
  }
  // On a circle the same stop can be reached from an ATG after the origin and,
  // further round, from one before it. Keep only the longest ORF per stop.
  const longest = new Map<string, Orf>();
  for (const orf of orfs) {
    const key = `${orf.strand}:${orf.codons[orf.codons.length - 1].positions[2]}`;
    const kept = longest.get(key);
    if (!kept || orf.length > kept.length) longest.set(key, orf);
  }
  return [...longest.values()].sort((a, b) => a.start - b.start || b.length - a.length);
}

let cached: { sequence: string; topology: Topology; minLength: number; orfs: Orf[] } | null = null;

/**
 * ORFs in the chosen frames of at least `minLength` amino acids. The search
 * is remembered, so editing features or changing frames does not repeat it.
 */
export function orfsFor(record: SeqRecord, frames: readonly number[], minLength: number): Orf[] {
  const { sequence, topology } = record;
  if (!cached || cached.sequence !== sequence || cached.topology !== topology || cached.minLength !== minLength) {
    cached = { sequence, topology, minLength, orfs: findOrfs(sequence, topology, minLength) };
  }
  return cached.orfs.filter((orf) => frames.includes(orf.frame));
}

export function orfColor(orf: Orf): string {
  return PROTEIN_COLORS[orf.strand];
}
