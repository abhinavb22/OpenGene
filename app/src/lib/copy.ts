// What the three copy commands put on the clipboard.

import type { Feature, Selection } from "../types";
import { reverseComplement, selectedBases } from "./seq";
import { isTranslatable, translateCodon, translateFeature, type Codon } from "./translate";

/**
 * The DNA selection covering a run of codons given in reading order, from
 * the first base of the first codon to the last base of the last. On the
 * bottom strand reading runs right to left, so the range is mirrored. A run
 * that crosses the origin gives start > end, as other wrapping selections do.
 */
export function codonsSelection(codons: Codon[], seqLen: number): Selection {
  const first = codons[0];
  const last = codons[codons.length - 1];
  if (!first.reverse) return { start: first.positions[0], end: last.positions[2] + 1 };
  return { start: last.positions[2], end: first.positions[0] + 1 === seqLen ? seqLen : first.positions[0] + 1 };
}

/** Top strand of the selection, 5'→3'. */
export function topStrandText(selection: Selection, sequence: string): string {
  return selectedBases(selection, sequence);
}

/** Bottom strand of the selection, read 5'→3' (the reverse complement). */
export function bottomStrandText(selection: Selection, sequence: string): string {
  return reverseComplement(selectedBases(selection, sequence));
}

/**
 * The protein to copy, in order of preference:
 * 1. amino acids selected in a translation or ORF strip, exactly as shown;
 * 2. the selected CDS feature's translation, without its final stop;
 * 3. the selected DNA translated from its first base on the top strand.
 */
export function proteinText(opts: {
  sequence: string;
  selection: Selection | null;
  selectedCodons: Codon[] | null;
  selectedFeature: Feature | null;
}): string {
  const { sequence, selection, selectedCodons, selectedFeature } = opts;
  if (selectedCodons?.length) return selectedCodons.map((c) => c.aa).join("");
  if (selectedFeature && isTranslatable(selectedFeature)) {
    return translateFeature(selectedFeature, sequence)
      .map((c) => c.aa)
      .join("")
      .replace(/\*$/, "");
  }
  if (!selection) return "";
  const dna = selectedBases(selection, sequence);
  let protein = "";
  for (let i = 0; i + 3 <= dna.length; i += 3) protein += translateCodon(dna.slice(i, i + 3));
  return protein;
}
