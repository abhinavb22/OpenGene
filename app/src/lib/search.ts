import { reverseComplement } from "./seq";

/** One place a query lines up with the sequence. */
export interface SearchHit {
  /** First base covered, 0-based. */
  start: number;
  /** One past the last base covered; may run past the sequence end on a circular one. */
  end: number;
  strand: 1 | -1;
  /** Sequence positions (0-based, wrapped) where the query disagrees: mismatches and bases the query lacks. */
  mismatches: number[];
  /** Query bases with no partner in the sequence. */
  insertions: number;
  /** Edits in all: mismatches, gaps either way. */
  edits: number;
  /** Fraction of the query that matches. */
  identity: number;
}

export const MAX_HITS = 500;
/** Shorter queries than this only ever match exactly: near misses would be noise. */
const MIN_FUZZY = 10;
/** Share of the query that may differ in a near miss. */
const FUZZY_SHARE = 0.2;

function maxEdits(m: number, perfect: boolean): number {
  return perfect || m < MIN_FUZZY ? 0 : Math.floor(m * FUZZY_SHARE);
}

function same(a: string, b: string): boolean {
  return a === b || a === "N" || b === "N";
}

/**
 * Best alignments of `query` on both strands of `sequence`: an end-gapped
 * (semi-global) alignment that covers the whole query, so it catches near
 * misses (mismatches and small gaps) as well as exact copies. With `perfect`,
 * only 100% cover and 100% identity count. Hits are the best of any that overlap.
 */
export function findHits(sequence: string, query: string, circular: boolean, perfect: boolean): SearchHit[] {
  const q = query.toUpperCase().replace(/[^A-Z]/g, "");
  const s = sequence.toUpperCase();
  const m = q.length;
  const n = s.length;
  if (!m || !n || m > n) return [];
  const limit = maxEdits(m, perfect);
  const text = circular ? s + s.slice(0, m - 1 + limit) : s;
  const found: SearchHit[] = [];
  const strands: [1 | -1, string][] = [[1, q]];
  const rc = reverseComplement(q);
  if (rc !== q) strands.push([-1, rc]);
  for (const [strand, pattern] of strands) {
    if (limit === 0) exactHits(text, s.length, pattern, strand, found);
    else fuzzyHits(text, n, pattern, strand, limit, found);
  }
  return pickBest(found, n);
}

function exactHits(text: string, n: number, p: string, strand: 1 | -1, out: SearchHit[]) {
  let i = text.indexOf(p);
  while (i !== -1 && i < n) {
    out.push({ start: i, end: i + p.length, strand, mismatches: [], insertions: 0, edits: 0, identity: 1 });
    if (out.length > MAX_HITS * 4) return;
    i = text.indexOf(p, i + 1);
  }
  // N in the query or sequence: fall back to a scan that treats N as a wildcard.
  if (!out.length && (p.includes("N") || text.includes("N"))) {
    for (let a = 0; a < n; a++) {
      let ok = a + p.length <= text.length;
      for (let k = 0; ok && k < p.length; k++) ok = same(p[k], text[a + k]);
      if (ok) out.push({ start: a, end: a + p.length, strand, mismatches: [], insertions: 0, edits: 0, identity: 1 });
    }
  }
}

function fuzzyHits(text: string, n: number, p: string, strand: 1 | -1, limit: number, out: SearchHit[]) {
  const m = p.length;
  // Sellers' algorithm: column by column, keeping the previous one only.
  let prev = new Int16Array(m + 1);
  let cur = new Int16Array(m + 1);
  for (let i = 0; i <= m; i++) prev[i] = i;
  const ends: number[] = [];
  const cost: number[] = [];
  const total = text.length;
  let lastCol = -2;
  for (let j = 1; j <= total; j++) {
    cur[0] = 0;
    const c = text[j - 1];
    for (let i = 1; i <= m; i++) {
      const diag = prev[i - 1] + (same(p[i - 1], c) ? 0 : 1);
      const up = cur[i - 1] + 1; // query base with no partner
      const left = prev[i] + 1; // sequence base with no partner
      cur[i] = diag < up ? (diag < left ? diag : left) : up < left ? up : left;
    }
    if (cur[m] <= limit) {
      const k = ends.length - 1;
      // Neighbouring end columns belong to one hit: keep the better.
      if (k >= 0 && lastCol === j - 1) {
        if (cur[m] < cost[k]) { ends[k] = j; cost[k] = cur[m]; }
      } else { ends.push(j); cost.push(cur[m]); }
      lastCol = j;
      if (ends.length > MAX_HITS * 4) break;
    }
    [prev, cur] = [cur, prev];
  }
  // Each cluster of neighbouring end columns is traced from its best one.
  for (let k = 0; k < ends.length; k++) {
    const hit = trace(text, p, ends[k], limit, strand);
    if (hit && hit.start < n) out.push(hit);
  }
}

/** Walks one alignment back from sequence column `end` (exclusive) to find where it starts and what differs. */
function trace(text: string, p: string, end: number, limit: number, strand: 1 | -1): SearchHit | null {
  const m = p.length;
  const from = Math.max(0, end - m - limit);
  const w = text.slice(from, end);
  const W = w.length;
  const D = Array.from({ length: m + 1 }, () => new Int16Array(W + 1));
  for (let i = 0; i <= m; i++) D[i][0] = i;
  for (let i = 1; i <= m; i++)
    for (let j = 1; j <= W; j++) {
      const diag = D[i - 1][j - 1] + (same(p[i - 1], w[j - 1]) ? 0 : 1);
      D[i][j] = Math.min(diag, D[i - 1][j] + 1, D[i][j - 1] + 1);
    }
  let i = m;
  let j = W;
  const bad: number[] = [];
  let insertions = 0;
  let edits = 0;
  while (i > 0) {
    if (j > 0 && D[i][j] === D[i - 1][j - 1] + (same(p[i - 1], w[j - 1]) ? 0 : 1)) {
      if (!same(p[i - 1], w[j - 1])) { bad.push(from + j - 1); edits++; }
      i--; j--;
    } else if (D[i][j] === D[i - 1][j] + 1) { insertions++; edits++; i--; }
    else if (j > 0) { bad.push(from + j - 1); edits++; j--; }
    else return null;
  }
  const start = from + j;
  return { start, end, strand, mismatches: bad.reverse(), insertions, edits, identity: Math.max(0, (m - edits) / m) };
}

/** Best first; of hits that overlap, only the best stays. Then in sequence order. */
function pickBest(hits: SearchHit[], n: number): SearchHit[] {
  const sorted = [...hits].sort((a, b) => a.edits - b.edits || a.start - b.start);
  const kept: SearchHit[] = [];
  for (const h of sorted) {
    const clash = kept.some((k) => k.start < h.end && h.start < k.end);
    // On a circle a hit past the end also covers the start.
    const wrapClash = kept.some(
      (k) => (k.end > n && h.start < k.end - n) || (h.end > n && k.start < h.end - n),
    );
    if (!clash && !wrapClash) kept.push(h);
    if (kept.length >= MAX_HITS) break;
  }
  return kept
    .map((h) => ({ ...h, mismatches: h.mismatches.map((x) => x % n) }))
    .sort((a, b) => a.start - b.start);
}
