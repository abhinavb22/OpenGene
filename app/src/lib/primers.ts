// Primers: the bases they anneal to, melting temperature, and making one from
// a selection. A primer's 5′ end may carry bases that are not in the sequence.

import type { Primer, SeqRecord, Selection, Strand, Topology } from "../types";
import { complement, formatBp, gcPercent, reverseComplement } from "./seq";

export const PRIMER_COLOR = "#2bb3a3";

/**
 * The shortest anneal that will prime: a site has to be worth this many
 * matching bases, counted after the cost of any mismatch, to be a site at all.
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

/**
 * Top-strand positions where a primer's annealing bases disagree with the
 * sequence under them — a mutagenic primer's mismatch, or a sequence edited
 * after the primer was made. Positions are 0-based and wrapped.
 */
export function primerMismatches(primer: Pick<Primer, "sequence" | "start" | "end" | "strand">, sequence: string): number[] {
  const len = sequence.length;
  const annealLength = primer.end - primer.start;
  if (!len || annealLength <= 0) return [];
  const anneal = primer.sequence.slice(Math.max(0, primer.sequence.length - annealLength)).toUpperCase();
  if (anneal.length < annealLength) return [];
  // What the top strand would read if the primer matched everywhere.
  const expected = primer.strand === "forward" ? anneal : reverseComplement(anneal);
  const out: number[] = [];
  for (let i = 0; i < annealLength; i++) {
    const pos = (primer.start + i) % len;
    if (expected[i] !== sequence[pos]?.toUpperCase()) out.push(pos);
  }
  return out;
}

/** A primer whose annealing bases do not all match the sequence under it. */
export function primerMismatch(primer: Primer, sequence: string): boolean {
  return primerMismatches(primer, sequence).length > 0;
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
  /** How many bases of the primer anneal here, mismatches included. */
  matchLength: number;
  /** How many of those bases disagree with the template. */
  mismatches: number;
  /**
   * The paired runs, in top-strand order. A step in the positions between two
   * blocks is a deletion the primer carries; a step in the primer indices is
   * an insertion, bases with nothing on the template to pair with. Absent on
   * a site that was typed or dragged rather than aligned.
   */
  blocks?: AlignedBlock[];
}

/** One run of the alignment where primer and template pair base for base. */
export interface AlignedBlock {
  /** Top-strand span, in the site's own frame, so it may run past the length. */
  start: number;
  end: number;
  /** The primer bases, 5′→3′, that pair over it: always as many as the span. */
  primerStart: number;
  primerEnd: number;
}

/**
 * Bases at the very 3′ end that must match exactly. A polymerase will not
 * extend from a mismatched 3′ end, so a site that needs one is not a site at
 * all, however well the rest of the primer lines up.
 */
export const ANCHOR_3P = 3;

/** What one mismatch costs, counted in matching bases, when a site is scored. */
const MISMATCH_COST = 2;

/**
 * A site's score: matching bases, less `MISMATCH_COST` for each that differs.
 * A site has to be worth at least `minMatch` clean bases to prime at all, so
 * a short match propped up by mismatches does not count.
 */
function scoreOf(matched: number, mismatched: number): number {
  return matched - MISMATCH_COST * mismatched;
}

/** The most template bases a primer may skip and still be one primer. */
export const MAX_DELETION = 60;

/**
 * No gap may open within this many bases of the 3′ end. The bases that prime
 * have to pair in one piece, and without this a primer whose 3′ end is simply
 * wrong could dodge it by skipping a base or two of template.
 */
export const ANCHOR_ARM = 8;

/**
 * What a gap costs: opening one, and each further base of it. Skipping
 * template bases is a deletion the primer carries; skipping primer bases is an
 * insertion. Opening either costs more than simply carrying a mismatch, so a
 * gap is never used to dodge one, and a few bases of a tag cannot buy their
 * way onto the template by opening one. Carrying on past a gap is cheap, so a
 * long deletion stays affordable for a primer with real arms either side.
 */
const GAP = {
  deletionOpen: 8,
  deletionExtend: 0.1,
  insertionOpen: 8,
  insertionExtend: 0.5,
};

/** The three ways a step of the alignment can end. */
const PAIRED = 0;
const DELETED = 1;
const INSERTED = 2;

/** The alignment's working arrays, kept and grown so the search does not allocate per site. */
let scratch = {
  size: 0,
  paired: new Float64Array(0),
  deleted: new Float64Array(0),
  inserted: new Float64Array(0),
  fromPaired: new Int8Array(0),
  fromDeleted: new Int8Array(0),
  fromInserted: new Int8Array(0),
};

function scratchFor(size: number) {
  if (scratch.size < size) {
    scratch = {
      size,
      paired: new Float64Array(size),
      deleted: new Float64Array(size),
      inserted: new Float64Array(size),
      fromPaired: new Int8Array(size),
      fromDeleted: new Int8Array(size),
      fromInserted: new Int8Array(size),
    };
  }
  return scratch;
}

/**
 * Lines a primer up against the template with its 3′ end at `anchor`, reading
 * 5′-ward, and takes the annealing stretch that scores best.
 *
 * The alignment may carry gaps: template bases the primer skips, which is a
 * deletion, and primer bases with nothing to pair with, which is an insertion.
 * The 3′ anchor itself must pair exactly, with no gap.
 *
 * Where the anneal stops is what tells a 5′ tail from the rest: a restriction
 * site or a tag hung off the front scores worse than stopping before it, while
 * a mutagenic primer's changed base is cheaper to carry than to drop.
 */
function alignAt(
  seq: string,
  p: string,
  anchor: number,
  forward: boolean,
  circular: boolean,
  minMatch: number,
): { site: BindingSite; score: number } | null {
  const len = seq.length;
  const bases = p.length;
  /** The template base, read as the primer reads it, `k` bases 5′-ward of the anchor. */
  const templateAt = (k: number): string | null => {
    const raw = forward ? anchor - k : anchor + k;
    if (!circular && (raw < 0 || raw >= len)) return null;
    const pos = ((raw % len) + len) % len;
    return forward ? seq[pos] : complement(seq[pos]);
  };
  /** The primer base `j` from its 3′ end. */
  const primerAt = (j: number) => p[bases - 1 - j];

  // The anchor has to pair, base for base, before any of the rest is worth working out.
  for (let j = 0; j < ANCHOR_3P; j++) {
    if (primerAt(j) !== templateAt(j)) return null;
  }
  const reach = Math.min(bases + MAX_DELETION, circular ? Infinity : len);
  if (reach < minMatch) return null;
  const template: (string | null)[] = [];
  for (let k = 0; k < reach; k++) template.push(templateAt(k));
  const span = template.length;

  // Three scores per cell: the primer's base j paired with the template's base
  // k, in a deletion having just skipped template base k, or in an insertion
  // having just left primer base j unpaired.
  const size = bases * span;
  const NONE = -Infinity;
  const { paired, deleted, inserted, fromPaired, fromDeleted, fromInserted } = scratchFor(size);
  paired.fill(NONE, 0, size);
  deleted.fill(NONE, 0, size);
  inserted.fill(NONE, 0, size);
  const scoreAt = (j: number, k: number) => (primerAt(j) === template[k] ? 1 : -MISMATCH_COST);

  // The anchor: paired straight down the diagonal, nothing else allowed.
  for (let j = 0; j < ANCHOR_3P; j++) paired[j * span + j] = j + 1;

  for (let j = ANCHOR_3P; j < bases; j++) {
    // Gaps are only allowed once the 3′ arm is long enough to prime on its own.
    const mayGap = j >= ANCHOR_ARM;
    for (let k = 0; k < span; k++) {
      const cell = j * span + k;
      if (k > 0) {
        const back = (j - 1) * span + (k - 1);
        let best = paired[back];
        let from = PAIRED;
        if (deleted[back] > best) {
          best = deleted[back];
          from = DELETED;
        }
        if (inserted[back] > best) {
          best = inserted[back];
          from = INSERTED;
        }
        if (best > NONE && template[k] !== null) {
          paired[cell] = best + scoreAt(j, k);
          fromPaired[cell] = from;
        }
        // A deletion: this template base is skipped, the primer stays put.
        const open = paired[j * span + (k - 1)] - GAP.deletionOpen;
        const carry = deleted[j * span + (k - 1)] - GAP.deletionExtend;
        if (mayGap && template[k] !== null && (open > NONE || carry > NONE)) {
          deleted[cell] = Math.max(open, carry);
          fromDeleted[cell] = open >= carry ? PAIRED : DELETED;
        }
      }
      // An insertion: this primer base has nothing to pair with.
      const openInsert = paired[(j - 1) * span + k] - GAP.insertionOpen;
      const carryInsert = inserted[(j - 1) * span + k] - GAP.insertionExtend;
      if (mayGap && (openInsert > NONE || carryInsert > NONE)) {
        inserted[cell] = Math.max(openInsert, carryInsert);
        fromInserted[cell] = openInsert >= carryInsert ? PAIRED : INSERTED;
      }
    }
  }

  // Where to stop: the anneal ends on a paired base that matches, because a
  // mismatch at the 5′ edge is the start of an overhang, not part of the anneal.
  let best = { score: NONE, j: -1, k: -1 };
  for (let j = minMatch - 1; j < bases; j++) {
    for (let k = 0; k < span; k++) {
      const score = paired[j * span + k];
      if (score > best.score && primerAt(j) === template[k]) best = { score, j, k };
    }
  }
  if (best.j < 0 || best.score < minMatch) return null;

  // Walk the alignment back to the anchor, collecting the paired runs.
  const pairs: { j: number; k: number }[] = [];
  let state = PAIRED;
  let { j, k } = best;
  while (j >= 0 && k >= 0) {
    const cell = j * span + k;
    if (state === PAIRED) {
      pairs.push({ j, k });
      if (j === 0 || k === 0) break;
      state = fromPaired[cell];
      j--;
      k--;
    } else if (state === DELETED) {
      state = fromDeleted[cell];
      k--;
    } else {
      state = fromInserted[cell];
      j--;
    }
  }
  pairs.reverse(); // 5′-most pair first, so j and k both count down to the anchor

  const mismatches = pairs.filter((pair) => primerAt(pair.j) !== template[pair.k]).length;
  // A site that runs back past the origin is written as a range that wraps.
  const furthest = best.k;
  const rawStart = forward ? anchor - furthest : anchor;
  const start = ((rawStart % len) + len) % len;
  /** A template offset as a position in the site's own frame. */
  const posOf = (offset: number) => start + (forward ? furthest - offset : offset);

  // Paired runs, consecutive in both the primer and the template. A forward
  // primer reads along the top strand and a reverse one against it, so put the
  // pairs in top-strand order first and then join the ones that run on.
  const placed = pairs
    .map((pair) => ({ pos: posOf(pair.k), index: bases - 1 - pair.j }))
    .sort((a, b) => a.pos - b.pos);
  const blocks: AlignedBlock[] = [];
  for (const { pos, index } of placed) {
    const last = blocks[blocks.length - 1];
    const runsOn = last && last.end === pos && (forward ? last.primerEnd === index : last.primerStart === index + 1);
    if (last && runsOn) {
      last.end = pos + 1;
      if (forward) last.primerEnd = index + 1;
      else last.primerStart = index;
    } else {
      blocks.push({ start: pos, end: pos + 1, primerStart: index, primerEnd: index + 1 });
    }
  }

  return {
    site: {
      start,
      end: start + furthest + 1,
      strand: forward ? "forward" : "reverse",
      matchLength: best.j + 1,
      mismatches,
      blocks,
    },
    score: best.score,
  };
}

/**
 * Where a primer anneals: the best alignment of its 3′ end against the
 * sequence, on either strand, with mismatches allowed anywhere but the last
 * `ANCHOR_3P` bases. Everything 5′ of the anneal is the tail. Returns every
 * place that scores equally well — more than one means the primer is not
 * specific — or nothing when no site is worth `minMatch` clean bases.
 */
export function findBindingSites(sequence: string, topology: Topology, primer: string, minMatch = MIN_ANNEAL): BindingSite[] {
  const seq = sequence.toUpperCase();
  const len = seq.length;
  const p = cleanBases(primer);
  if (len === 0 || p.length < minMatch) return [];
  const circular = topology === "circular";

  let best: BindingSite[] = [];
  let bestScore = -Infinity;
  for (const forward of [true, false]) {
    for (let anchor = 0; anchor < len; anchor++) {
      const found = alignAt(seq, p, anchor, forward, circular, minMatch);
      if (!found) continue;
      const { site, score } = found;
      if (score < bestScore) continue;
      if (score > bestScore) {
        bestScore = score;
        best = [];
      }
      best.push(site);
    }
  }
  return best.sort((a, b) => a.start - b.start || a.strand.localeCompare(b.strand));
}

/**
 * The same scoring for a site the user picked or typed, so a chosen window is
 * kept on the same terms the aligner would have found it on. Null when it
 * would not prime there.
 */
export function siteScore(
  sequence: string,
  primer: string,
  site: Pick<BindingSite, "start" | "end" | "strand">,
  minMatch = MIN_ANNEAL,
): { mismatches: number; score: number; blocks: AlignedBlock[] } | null {
  const p = cleanBases(primer);
  const length = site.end - site.start;
  const len = sequence.length;
  if (!len || length < minMatch || p.length < length) return null;
  const wrong = primerMismatches({ sequence: p, start: site.start, end: site.end, strand: site.strand }, sequence);
  // How far each mismatch sits from the primer's 3′ end.
  const from3 = wrong.map((pos) => {
    const along = (((pos - site.start) % len) + len) % len;
    return site.strand === "forward" ? length - 1 - along : along;
  });
  if (from3.some((j) => j < ANCHOR_3P)) return null;
  const score = scoreOf(length - wrong.length, wrong.length);
  if (score < minMatch) return null;
  // A window someone typed or dragged is one unbroken run.
  const first = p.length - length;
  const blocks = [{ start: site.start, end: site.end, primerStart: first, primerEnd: p.length }];
  return { mismatches: wrong.length, score, blocks };
}

/** One base of a primer, placed over the sequence for drawing. */
export interface PlacedBase {
  base: string;
  /** The top-strand position it is drawn over, in the primer's own frame. */
  pos: number;
  /** Drawn above the DNA rather than on it: a 5′ tail, a mismatch or an insertion. */
  raised: boolean;
  /** An extra base with nothing to pair with: it hangs over the join at `pos`. */
  insert: boolean;
  /** Part of the 5′ tail, which never anneals. */
  tail: boolean;
}

export interface PrimerPlacement {
  /** Every base of the primer, in top-strand order. */
  bases: PlacedBase[];
  /** Stretches of template the primer skips, to be drawn as a line joining its parts. */
  gaps: { start: number; end: number }[];
  /** The whole stretch the primer is drawn over, tail included. */
  start: number;
  end: number;
  /** How many of the primer's bases anneal, insertions included. */
  annealBases: number;
}

/**
 * Where every base of a primer sits over the sequence. The alignment is worked
 * out again from the primer's 3′ end, so a primer with a deletion or an
 * insertion is drawn as it actually pairs: the bases that pair sit on the DNA,
 * the ones that cannot — the 5′ tail, a mismatch, an insertion — are raised
 * clear of it, and template the primer skips is left as a gap.
 */
export function primerPlacement(primer: Primer, sequence: string, topology: Topology): PrimerPlacement {
  const seq = sequence.toUpperCase();
  const len = seq.length;
  const p = cleanBases(primer.sequence);
  const forward = primer.strand === "forward";
  const anchor = forward ? (((primer.end - 1) % len) + len) % len : ((primer.start % len) + len) % len;
  const found = len ? alignAt(seq, p, anchor, forward, topology === "circular", Math.min(MIN_ANNEAL, p.length)) : null;

  // Without an alignment — an empty or heavily edited sequence — fall back to
  // the stored range, read straight through as it always was.
  const annealed = primer.end - primer.start;
  const blocks: AlignedBlock[] = found?.site.blocks?.length
    ? found.site.blocks
    : [{ start: primer.start, end: primer.end, primerStart: Math.max(0, p.length - annealed), primerEnd: p.length }];
  const annealBases = found ? found.site.matchLength : Math.min(p.length, annealed);
  if (!blocks.length) return { bases: [], gaps: [], start: primer.start, end: primer.end, annealBases: 0 };

  const first = blocks[0];
  const last = blocks[blocks.length - 1];
  /** Where the primer's base `index` sits, and whether it has anything to pair with. */
  const where = new Map<number, { pos: number; insert: boolean }>();
  for (const block of blocks) {
    for (let step = 0; step < block.end - block.start; step++) {
      const index = forward ? block.primerStart + step : block.primerEnd - 1 - step;
      where.set(index, { pos: block.start + step, insert: false });
    }
  }
  // Bases between two blocks with nothing to pair with hang over the join.
  const gaps: { start: number; end: number }[] = [];
  for (let i = 1; i < blocks.length; i++) {
    const left = blocks[i - 1];
    const right = blocks[i];
    if (right.start > left.end) gaps.push({ start: left.end, end: right.start });
    const from = forward ? left.primerEnd : right.primerEnd;
    const to = forward ? right.primerStart : left.primerStart;
    for (let index = from; index < to; index++) where.set(index, { pos: left.end, insert: true });
  }
  // The 5′ tail runs on past the anneal: left of it for a forward primer, right for a reverse one.
  if (forward) {
    for (let index = first.primerStart - 1; index >= 0; index--) {
      where.set(index, { pos: first.start - (first.primerStart - index), insert: false });
    }
  } else {
    for (let index = last.primerStart - 1; index >= 0; index--) {
      where.set(index, { pos: last.end + (last.primerStart - 1 - index), insert: false });
    }
  }

  const bases: PlacedBase[] = [];
  const order = forward ? [...where.keys()].sort((a, b) => a - b) : [...where.keys()].sort((a, b) => b - a);
  for (const index of order) {
    const at = where.get(index)!;
    const base = p[index];
    if (!base) continue;
    const template = seq[((at.pos % len) + len) % len];
    const expected = forward ? template : complement(template);
    // Raised clear of the DNA unless the base pairs with what is under it.
    const tail = isTailIndex(index, blocks, forward);
    const pairs = !at.insert && !tail && base === expected;
    bases.push({ base, pos: at.pos, raised: !pairs, insert: at.insert, tail });
  }
  return {
    bases,
    gaps,
    start: bases.length ? bases[0].pos : first.start,
    end: bases.length ? bases[bases.length - 1].pos + 1 : last.end,
    annealBases,
  };
}

/** Whether a primer base is part of the 5′ tail rather than the anneal. */
function isTailIndex(index: number, blocks: AlignedBlock[], forward: boolean): boolean {
  return forward ? index < blocks[0].primerStart : index < blocks[blocks.length - 1].primerStart;
}

/** How a binding site reads for people: "1,817..1,841 →". */
export function siteLabel(site: BindingSite, seqLen: number): string {
  const end = site.end > seqLen ? site.end - seqLen : site.end;
  return `${formatBp(site.start + 1)}..${formatBp(end)} ${site.strand === "forward" ? "→" : "←"}`;
}
