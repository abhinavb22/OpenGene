// Ligating fragments: which ones will go back together, in what order and
// which way round. Two ends anneal when they are the same kind of end over
// the same stretch of sequence (see lib/digest.ts), so the search is a walk
// over the orders and orientations whose joins all match.

import type { Feature, FragmentEnd, SeqRecord, Span } from "../types";
import { BLUNT_END, endText, type End } from "./digest";
import { formatBp, reverseComplement } from "./seq";

/** A fragment put in for ligation. */
export interface Part {
  record: SeqRecord;
  left: End;
  right: End;
}

export interface Placed {
  /** Which part, by its place in the list given. */
  index: number;
  flipped: boolean;
}

export interface Product {
  order: Placed[];
  circular: boolean;
  sequence: string;
  /** The joins, as the ends they were made from. */
  joins: End[];
  record: SeqRecord;
}

/** Most fragments one ligation will try; the search grows very fast. */
export const MAX_PARTS = 6;

export function partOf(record: SeqRecord): Part {
  return {
    record,
    left: record.ends?.left ?? { ...BLUNT_END },
    right: record.ends?.right ?? { ...BLUNT_END },
  };
}

/** Two ends anneal when they read the same way over the same bases. */
export function fits(right: End, left: End): boolean {
  return right.kind === left.kind && right.top === left.top;
}

function flipEnd(end: End): End {
  return { kind: end.kind, top: reverseComplement(end.top), enzyme: end.enzyme };
}

/**
 * A part the other way round: its ends swap and each is read the other way.
 *
 * A fragment's sequence is its top strand, so it holds an end's overhang only
 * where the top strand carries it (a 5′ end on the left, a 3′ end on the
 * right). Turned over, the other strand becomes the top: the overhangs it
 * carried have to be added (they are `end.top`, read along the old top
 * strand) and the ones it did not have taken off. Without this a flipped
 * fragment drops its overhangs and the ligated site loses those bases.
 */
function flip(part: Part): Part {
  const { left, right } = part;
  const len = part.record.sequence.length;
  const cutLeft = left.kind === "5" ? Math.min(left.top.length, len) : 0;
  const cutRight = right.kind === "3" ? Math.min(right.top.length, len - cutLeft) : 0;
  const addLeft = right.kind === "5" ? reverseComplement(right.top) : "";
  const addRight = left.kind === "3" ? reverseComplement(left.top) : "";
  const kept = part.record.sequence.slice(cutLeft, len - cutRight);
  return {
    record: {
      ...part.record,
      sequence: addLeft + reverseComplement(kept) + addRight,
      features: flipFeatures(part.record, cutLeft, cutRight, addLeft.length),
    },
    left: flipEnd(right),
    right: flipEnd(left),
  };
}

/** Features turned over with their fragment: bases trimmed from either end clip them, bases added shift them. */
function flipFeatures(record: SeqRecord, cutLeft: number, cutRight: number, addLeft: number): Feature[] {
  const len = record.sequence.length;
  const lo = cutLeft;
  const hi = len - cutRight;
  const out: Feature[] = [];
  for (const f of record.features) {
    const spans = f.location.spans
      .map((s) => ({ ...s, start: Math.max(s.start, lo), end: Math.min(s.end, hi), clipS: s.start < lo, clipE: s.end > hi }))
      .filter((s) => s.end > s.start)
      .map(
        (s): Span => ({
          start: hi - s.end + addLeft,
          end: hi - s.start + addLeft,
          strand: s.strand === "forward" ? "reverse" : "forward",
          partialStart: s.partialEnd || s.clipE,
          partialEnd: s.partialStart || s.clipS,
        }),
      )
      .sort((a, b) => a.start - b.start);
    if (!spans.length) continue;
    out.push({ ...f, strand: f.strand === "forward" ? "reverse" : "forward", location: { raw: "", spans } });
  }
  return out;
}

/**
 * Every way these fragments ligate into one molecule, each fragment used
 * once. Circular products come first: that is usually what a cloning is for.
 *
 * A product and the same product read the other way round are one molecule,
 * so only one of the two is returned.
 */
export function ligations(records: SeqRecord[]): Product[] {
  const parts = records.map(partOf);
  if (parts.length === 0 || parts.length > MAX_PARTS) return [];
  const both = parts.map((p) => [p, flip(p)] as const);
  const n = parts.length;
  const products: Product[] = [];
  const seen = new Set<string>();

  const place: Placed[] = [];
  const used = new Array(n).fill(false);

  const walk = () => {
    if (place.length === n) {
      const chain = place.map((p) => both[p.index][p.flipped ? 1 : 0]);
      // A single fragment either closes on itself or is no ligation at all.
      if (fits(chain[chain.length - 1].right, chain[0].left)) add(products, seen, place, chain, true);
      if (n > 1) add(products, seen, place, chain, false);
      return;
    }
    for (let i = 0; i < n; i++) {
      if (used[i]) continue;
      for (const flipped of [false, true]) {
        const next = both[i][flipped ? 1 : 0];
        const last = place.length ? both[place[place.length - 1].index][place[place.length - 1].flipped ? 1 : 0] : null;
        if (last && !fits(last.right, next.left)) continue;
        used[i] = true;
        place.push({ index: i, flipped });
        walk();
        place.pop();
        used[i] = false;
      }
    }
  };
  walk();

  return products.sort(
    (a, b) => Number(b.circular) - Number(a.circular) || b.sequence.length - a.sequence.length || a.order[0].index - b.order[0].index,
  );
}

function add(products: Product[], seen: Set<string>, place: Placed[], chain: Part[], circular: boolean) {
  const sequence = chain.map((p) => p.record.sequence).join("");
  if (!sequence) return;
  // The same molecule turns up more than once: turned over, and for a circle
  // started at any of its fragments. Keep one of each set.
  const key = `${circular}|${canonicalOrder(place, circular)}`;
  if (seen.has(key)) return;
  seen.add(key);

  const joins: End[] = chain.slice(0, -1).map((p) => p.right);
  if (circular) joins.push(chain[chain.length - 1].right);

  let at = 0;
  const features: Feature[] = [];
  for (const part of chain) {
    for (const feature of part.record.features) features.push(shift(feature, at));
    at += part.record.sequence.length;
  }

  const record: SeqRecord = {
    name: productName(chain),
    definition: `${formatBp(sequence.length)} bp ${circular ? "circular" : "linear"} ligation of ${chain
      .map((p) => p.record.name)
      .join(" + ")}`,
    accession: null,
    molecule: chain[0].record.molecule,
    topology: circular ? "circular" : "linear",
    sequence,
    features: mergeCutFeatures(features, sequence.length, circular),
    primers: [],
    header: null,
    warnings: [],
    ...(circular ? {} : { ends: { left: chain[0].left, right: chain[chain.length - 1].right } }),
  };

  products.push({ order: place.map((p) => ({ ...p })), circular, sequence, joins, record });
}

/**
 * One name for every way of writing the same molecule: a circle can start at
 * any fragment, and either molecule can be turned over.
 */
function canonicalOrder(place: Placed[], circular: boolean): string {
  const text = (list: Placed[]) => list.map((p) => `${p.index}${p.flipped ? "-" : "+"}`).join(",");
  const turned = (list: Placed[]) => [...list].reverse().map((p) => ({ index: p.index, flipped: !p.flipped }));
  const forms: Placed[][] = [];
  for (const list of [place, turned(place)]) {
    if (!circular) forms.push(list);
    else for (let i = 0; i < list.length; i++) forms.push([...list.slice(i), ...list.slice(0, i)]);
  }
  return forms.map(text).sort()[0];
}

function shift(feature: Feature, by: number): Feature {
  return {
    ...feature,
    location: {
      raw: "",
      spans: feature.location.spans.map((s) => ({ ...s, start: s.start + by, end: s.end + by })),
    },
  };
}

/**
 * A feature the enzymes cut in two is whole again once its pieces are back
 * together: join a partial end to the partial start that follows it when
 * they are the same feature.
 */
export function mergeCutFeatures(features: Feature[], seqLen: number, circular: boolean): Feature[] {
  const out = features.map((f) => ({ ...f, location: { raw: "", spans: f.location.spans.map((s) => ({ ...s })) } }));
  const same = (a: Feature, b: Feature) => a.label === b.label && a.kind === b.kind && a.strand === b.strand;
  const lastSpan = (f: Feature) => f.location.spans[f.location.spans.length - 1];
  const firstSpan = (f: Feature) => f.location.spans[0];

  for (let round = 0; round < out.length; round++) {
    let joined = false;
    for (let i = 0; i < out.length && !joined; i++) {
      for (let j = 0; j < out.length && !joined; j++) {
        if (i === j) continue;
        const a = lastSpan(out[i]);
        const b = firstSpan(out[j]);
        if (!a || !b || !same(out[i], out[j])) continue;
        const meets = a.end === b.start || (circular && a.end === seqLen && b.start === 0);
        if (!meets || !a.partialEnd || !b.partialStart) continue;
        if (a.end === b.start) {
          a.end = b.end;
          a.partialEnd = b.partialEnd;
          out[i].location.spans.push(...out[j].location.spans.slice(1));
        } else {
          // Across the origin: keep the two pieces, but they are no longer cut.
          a.partialEnd = false;
          b.partialStart = false;
          out[i].location.spans.push(...out[j].location.spans);
        }
        out.splice(j, 1);
        joined = true;
      }
    }
    if (!joined) break;
  }
  return out.map((f) => ({ ...f, location: { ...f.location, spans: f.location.spans.sort((a, b) => a.start - b.start) } }));
}

/** A LOCUS name the GenBank writer can use. */
function productName(chain: Part[]): string {
  const tidy = (text: string) => text.trim().replace(/[^A-Za-z0-9_.-]+/g, "_").replace(/^_|_$/g, "");
  const names = chain.map((p) => tidy(p.record.name) || "frag");
  return `${names.join("_")}`.slice(0, 40) || "ligation";
}

/** What to call the window a product opens in. */
export function productFileName(product: Product): string {
  return `${product.record.name}.gb`;
}

/** Why a ligation cannot be run, in a sentence, or null when it can. */
export function ligateProblem(records: SeqRecord[]): string | null {
  if (records.length < 1) return "Add at least one fragment.";
  if (records.length > MAX_PARTS) return `${MAX_PARTS} fragments at a time is the most this can try.`;
  const circular = records.find((r) => r.topology === "circular");
  if (circular) return `${circular.name} is circular: cut it first, then ligate the piece.`;
  return null;
}

/** How a join reads for people. */
export function joinText(end: FragmentEnd): string {
  return endText(end);
}
