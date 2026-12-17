// Primers: the bases they anneal to, melting temperature, and making one from
// a selection. A primer's 5′ end may carry bases that are not in the sequence.

import type { Primer, SeqRecord, Selection, Strand, Topology } from "../types";
import { formatBp, gcPercent, reverseComplement } from "./seq";

export const PRIMER_COLOR = "#2bb3a3";

/**
 * How many bases at a primer's 3′ end must match the template. Shorter than
 * this and it will not prime reliably.
 */
export const MIN_ANNEAL = 10;

/** The part that anneals, as the primer reads it (5′→3′). */
export function primerBinding(primer: Pick<Primer, "start" | "end" | "strand">, sequence: string): string {
  const len = sequence.length;
  if (!len) return "";
  let top = "";
  for (let i = primer.start; i < primer.end; i++) top += sequence[i % len];
  return primer.strand === "reverse" ? reverseComplement(top) : top;
}

/** Bases at the 5′ end that do not anneal. */
export function primerTail(primer: Primer): string {
  return primer.sequence.slice(0, Math.max(0, primer.sequence.length - (primer.end - primer.start)));
}

/**
 * The stretch a primer covers on screen: the bases it anneals to plus its 5′
 * tail, which hangs off the start of a forward primer and the end of a
 * reverse one. `start` may be negative and `end` may exceed the length.
 */
export function primerDrawnRange(primer: Primer): { start: number; end: number } {
  const tail = primerTail(primer).length;
  return primer.strand === "forward"
    ? { start: primer.start - tail, end: primer.end }
    : { start: primer.start, end: primer.end + tail };
}

/**
 * The primer base to show above top-strand position `pos`, with whether it is
 * part of the 5′ tail. A forward primer reads left to right, a reverse primer
 * right to left, so both read 5′→3′ along their own strand.
 */
export function primerBaseAt(primer: Primer, pos: number, seqLen: number): { base: string; tail: boolean } | null {
  const { start, end } = primerDrawnRange(primer);
  const len = end - start;
  let k = pos - start;
  if (k < 0) k += seqLen; // the primer runs across the origin
  if (k < 0 || k >= len) return null;
  const index = primer.strand === "forward" ? k : len - 1 - k;
  const base = primer.sequence[index];
  return base ? { base, tail: index < primerTail(primer).length } : null;
}

/** Where a primer sits on the sequence, for selecting and drawing. */
export function primerSelection(primer: Primer, seqLen: number): Selection {
  return { start: primer.start, end: primer.end > seqLen ? primer.end - seqLen : primer.end };
}

/** A primer whose annealing bases no longer match the sequence under it. */
export function primerMismatch(primer: Primer, sequence: string): boolean {
  const annealing = primer.sequence.slice(primerTail(primer).length);
  return annealing !== primerBinding(primer, sequence);
}

// --------------------------------------------------------------- melting

// Unified nearest-neighbour parameters, SantaLucia (1998) PNAS 95:1460-1465.
// ΔH in kcal/mol, ΔS in cal/(mol·K).
const NN: Record<string, [number, number]> = {
  AA: [-7.9, -22.2], AT: [-7.2, -20.4], TA: [-7.2, -21.3], CA: [-8.5, -22.7],
  GT: [-8.4, -22.4], CT: [-7.8, -21.0], GA: [-8.2, -22.2], CG: [-10.6, -27.2],
  GC: [-9.8, -24.4], GG: [-8.0, -19.9],
};
const INIT_GC: [number, number] = [0.1, -2.8];
const INIT_AT: [number, number] = [2.3, 4.1];
const R = 1.987; // cal/(mol·K)

function nnPair(pair: string): [number, number] | undefined {
  return NN[pair] ?? NN[reverseComplement(pair)];
}

/**
 * Melting temperature in °C by nearest neighbour, with the salt correction of
 * SantaLucia (1998) — the same basis as most primer tools, though each uses
 * its own defaults, so numbers differ by a degree or two between programs.
 * Returns null for a sequence too short or with bases other than A/C/G/T.
 */
export function meltingTemp(seq: string, { primerMicroMolar = 0.5, sodiumMilliMolar = 50 } = {}): number | null {
  const s = seq.toUpperCase();
  if (s.length < 8 || !/^[ACGT]+$/.test(s)) return null;
  const [initH, initS] = /^[GC]/.test(s) ? INIT_GC : INIT_AT;
  const [endH, endS] = /[GC]$/.test(s) ? INIT_GC : INIT_AT;
  let dh = initH + endH;
  let ds = initS + endS;
  for (let i = 0; i + 1 < s.length; i++) {
    const nn = nnPair(s.slice(i, i + 2));
    if (!nn) return null;
    dh += nn[0];
    ds += nn[1];
  }
  // Salt correction on ΔS, then Tm for a non-self-complementary duplex.
  ds += 0.368 * (s.length - 1) * Math.log(sodiumMilliMolar / 1000);
  const tm = (dh * 1000) / (ds + R * Math.log(primerMicroMolar / 4e6)) - 273.15;
  return Math.round(tm * 10) / 10;
}

export interface PrimerStats {
  length: number;
  bindingLength: number;
  tailLength: number;
  gc: number;
  /** Tm of the annealing part: what matters in the first PCR cycles. */
  tm: number | null;
  /** Tm of the whole primer, once the tail is part of the template. */
  tmWhole: number | null;
  warnings: string[];
}

/**
 * Length, GC, Tm and anything worth flagging about a primer sequence. Pass
 * `tm` and `tmWhole` to use another calculator's numbers (NEB's, say) — the
 * warnings then follow those instead of OpenGene's own.
 */
export function primerStats(
  sequence: string,
  bindingLength: number,
  given: { tm?: number | null; tmWhole?: number | null } = {},
): PrimerStats {
  const seq = sequence.toUpperCase();
  const annealing = seq.slice(seq.length - bindingLength);
  const tm = given.tm ?? meltingTemp(annealing);
  const warnings: string[] = [];
  if (annealing.length && annealing.length < 15) warnings.push("The annealing part is short; 18–25 bases is usual.");
  if (tm != null && tm < 50) warnings.push(`Tm ${tm} °C is low for a 60 °C anneal.`);
  if (/(.)\1{4,}/.test(seq)) warnings.push("Five or more of the same base in a row.");
  if (annealing.length >= 5 && !/[GC]/.test(annealing.slice(-1))) warnings.push("No G or C at the 3′ end (a GC clamp helps it prime).");
  if (seq && !/^[ACGTRYSWKMBDHVN]+$/.test(seq)) warnings.push("The sequence has letters that are not DNA bases.");
  return {
    length: seq.length,
    bindingLength,
    tailLength: seq.length - bindingLength,
    gc: gcPercent(seq),
    tm,
    tmWhole: given.tmWhole ?? (seq.length === annealing.length ? tm : meltingTemp(seq)),
    warnings,
  };
}

// ---------------------------------------------------------------- making

export interface PrimerDraft {
  name: string;
  /** 1-based inclusive, as typed in the dialog. */
  start: number;
  end: number;
  strand: Strand;
  /** Extra bases at the 5′ end, in the primer's own direction. */
  tail: string;
}

/** Tidies typed bases: upper case, nothing but letters. */
export function cleanBases(text: string): string {
  return text.toUpperCase().replace(/[^A-Z]/g, "");
}

/** Builds a primer that anneals over the given range, with the tail on its 5′ end. */
export function buildPrimer(draft: PrimerDraft, record: SeqRecord, original?: Primer): Primer {
  const seqLen = record.sequence.length;
  const start = draft.start - 1;
  // A range that runs across the origin ends past the length.
  const end = draft.end >= draft.start ? draft.end : seqLen + draft.end;
  const binding = primerBinding({ start, end, strand: draft.strand }, record.sequence);
  return {
    name: draft.name.trim(),
    sequence: cleanBases(draft.tail) + binding,
    start,
    end,
    strand: draft.strand,
    qualifiers: original?.qualifiers,
  };
}

/** The default name for the next primer: Primer 1, Primer 2, … */
export function nextPrimerName(primers: Primer[]): string {
  const used = new Set(primers.map((p) => p.name));
  for (let n = primers.length + 1; ; n++) {
    const name = `Primer ${n}`;
    if (!used.has(name)) return name;
  }
}

// ------------------------------------------------------- finding the site

export interface BindingSite {
  /** On the top strand; `end` runs past the length when the site wraps. */
  start: number;
  end: number;
  strand: Strand;
  /** How many bases at the primer's 3′ end match here. */
  matchLength: number;
}

function occurrences(haystack: string, needle: string): number[] {
  const found: number[] = [];
  for (let i = haystack.indexOf(needle); i >= 0; i = haystack.indexOf(needle, i + 1)) found.push(i);
  return found;
}

/**
 * Where a primer anneals: the longest stretch at its 3′ end that matches the
 * sequence, on either strand. Everything before that is the 5′ tail. Returns
 * every place that stretch is found — more than one means the primer is not
 * specific — or nothing when fewer than `minMatch` bases match.
 */
export function findBindingSites(sequence: string, topology: Topology, primer: string, minMatch = MIN_ANNEAL): BindingSite[] {
  const seq = sequence.toUpperCase();
  const len = seq.length;
  const p = cleanBases(primer);
  if (len === 0 || p.length < minMatch) return [];
  for (let k = Math.min(p.length, len); k >= minMatch; k--) {
    // A site may run past the origin of a circular sequence.
    const haystack = topology === "circular" ? seq + seq.slice(0, Math.min(len, k - 1)) : seq;
    const threePrime = p.slice(p.length - k);
    const sites: BindingSite[] = [
      ...occurrences(haystack, threePrime).map((i) => ({ start: i, end: i + k, strand: "forward" as Strand, matchLength: k })),
      ...occurrences(haystack, reverseComplement(threePrime)).map((i) => ({
        start: i,
        end: i + k,
        strand: "reverse" as Strand,
        matchLength: k,
      })),
    ].filter((site) => site.start < len);
    if (sites.length) return sites.sort((a, b) => a.start - b.start || a.strand.localeCompare(b.strand));
  }
  return [];
}

/** How a binding site reads for people: "1,817..1,841 →". */
export function siteLabel(site: BindingSite, seqLen: number): string {
  const end = site.end > seqLen ? site.end - seqLen : site.end;
  return `${formatBp(site.start + 1)}..${formatBp(end)} ${site.strand === "forward" ? "→" : "←"}`;
}
