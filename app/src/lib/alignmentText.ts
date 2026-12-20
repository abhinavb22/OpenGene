/**
 * A read laid out against a sequence the way Serial Cloner shows it: the
 * sequence on top, the read below, and between them `|` where the bases
 * match and `#` where they do not. A gap is a `-` on whichever side is
 * missing the bases, with a blank between.
 */
import { featureArcs, isDirectional, reverseComplement } from "./seq";
import type { Alignment, Feature } from "../types";

/** One wrapped line of the alignment. */
export interface AlignmentBlock {
  top: string;
  middle: string;
  bottom: string;
  /** 1-based positions of the first and last base shown on each side; null when the line is all gap there. */
  topFrom: number | null;
  topTo: number | null;
  bottomFrom: number | null;
  bottomTo: number | null;
}

export interface AlignmentColumns {
  top: string;
  middle: string;
  bottom: string;
  /** Per column: 1-based position on the sequence, or 0 for a gap there. */
  topPos: number[];
  /** Per column: 1-based position in the read as it is in its file, or 0 for a gap there. */
  bottomPos: number[];
}

/**
 * Walks the alignment into three equal-length strings. `read` is the read as
 * it is in its file; a reverse alignment uses it turned over, and its
 * positions are still counted in the file's direction.
 */
export function alignmentColumns(reference: string, read: string, alignment: Alignment): AlignmentColumns {
  const length = reference.length;
  const reverse = alignment.strand === "reverse";
  const oriented = (reverse ? reverseComplement(read) : read).toUpperCase();
  const ref = reference.toUpperCase();
  const top: string[] = [];
  const middle: string[] = [];
  const bottom: string[] = [];
  const topPos: number[] = [];
  const bottomPos: number[] = [];
  const readPos = (q: number) => (reverse ? oriented.length - q : q + 1);
  let r = alignment.start;
  let q = alignment.readStart;
  for (const op of alignment.ops) {
    for (let k = 0; k < op.len; k++) {
      if (op.kind === "match") {
        const a = ref[r % length];
        const b = oriented[q];
        top.push(a);
        bottom.push(b);
        middle.push(a === b ? "|" : "#");
        topPos.push((r % length) + 1);
        bottomPos.push(readPos(q));
        r++;
        q++;
      } else if (op.kind === "insert") {
        top.push("-");
        middle.push(" ");
        bottom.push(oriented[q]);
        topPos.push(0);
        bottomPos.push(readPos(q));
        q++;
      } else {
        top.push(ref[r % length]);
        middle.push(" ");
        bottom.push("-");
        topPos.push((r % length) + 1);
        bottomPos.push(0);
        r++;
      }
    }
  }
  return { top: top.join(""), middle: middle.join(""), bottom: bottom.join(""), topPos, bottomPos };
}

/**
 * Where the read differs from the sequence: each run of columns that is not a
 * match (`|`), as [from, to) column numbers. A mismatch, an insertion and a
 * deletion all count; neighbouring ones are one stop.
 */
export function differenceStops(middle: string): { from: number; to: number }[] {
  const stops: { from: number; to: number }[] = [];
  for (let i = 0; i < middle.length; i++) {
    if (middle[i] === "|") continue;
    const last = stops[stops.length - 1];
    if (last && last.to === i) last.to = i + 1;
    else stops.push({ from: i, to: i + 1 });
  }
  return stops;
}

function span(positions: number[]): [number | null, number | null] {
  const shown = positions.filter((p) => p > 0);
  return shown.length ? [shown[0], shown[shown.length - 1]] : [null, null];
}

/** The alignment cut into lines of `width` columns. */
export function alignmentBlocks(columns: AlignmentColumns, width: number): AlignmentBlock[] {
  const step = Math.max(1, Math.floor(width));
  const blocks: AlignmentBlock[] = [];
  for (let i = 0; i < columns.top.length; i += step) {
    const [topFrom, topTo] = span(columns.topPos.slice(i, i + step));
    const [bottomFrom, bottomTo] = span(columns.bottomPos.slice(i, i + step));
    blocks.push({
      top: columns.top.slice(i, i + step),
      middle: columns.middle.slice(i, i + step),
      bottom: columns.bottom.slice(i, i + step),
      topFrom,
      topTo,
      bottomFrom,
      bottomTo,
    });
  }
  return blocks;
}

/** One feature bar under a line of the alignment, as columns `from`..`to` (exclusive). */
export interface FeatureBar {
  from: number;
  to: number;
  feature: Feature;
  /** Which end carries the arrowhead, as in the sequence view; null for a plain stretch. */
  head: "start" | "end" | null;
}

/**
 * Lanes of feature bars to draw under one line of the alignment. `topPos` is
 * the line's per-column 1-based position on the sequence (0 at a gap). Bars
 * are packed into as few lanes as fit without touching, as in the sequence view.
 */
export function featureLanes(topPos: number[], features: Feature[], seqLen: number): FeatureBar[][] {
  const bars: FeatureBar[] = [];
  for (const feature of features) {
    const arcs = featureArcs(feature, seqLen);
    // 0-based positions of the base the arrowhead sits on (forward: last base, reverse: first).
    const heads = new Set(
      arcs.filter((a) => a.head).map((a) => (((feature.strand === "forward" ? a.end - 1 : a.start) % seqLen) + seqLen) % seqLen),
    );
    const covered = topPos.map(
      (p) => p > 0 && arcs.some((a) => (p - 1 >= a.start && p - 1 < a.end) || (p - 1 + seqLen >= a.start && p - 1 + seqLen < a.end)),
    );
    let i = 0;
    while (i < covered.length) {
      let j = i;
      while (j < covered.length && covered[j] === covered[i]) j++;
      if (covered[i]) {
        const forward = feature.strand === "forward";
        const head = !isDirectional(feature) ? null
          : forward ? (heads.has(topPos[j - 1] - 1) ? "end" : null)
          : heads.has(topPos[i] - 1) ? "start" : null;
        bars.push({ from: i, to: j, feature, head });
      }
      i = j;
    }
  }
  bars.sort((a, b) => a.from - b.from || b.to - a.to);
  const lanes: FeatureBar[][] = [];
  for (const bar of bars) {
    const lane = lanes.find((l) => l[l.length - 1].to < bar.from);
    if (lane) lane.push(bar);
    else lanes.push([bar]);
  }
  return lanes;
}
