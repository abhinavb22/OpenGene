// Layout for the wrapped sequence view: how many bases fit on a row, where
// each base sits, and which features appear on which rows. Pure functions.

import type { Feature, Strand, Topology } from "../types";
import { assignLanes, overlapsOnCircle } from "./circularLayout";
import { featureArcs, featureGaps, visibleFeatures } from "./seq";

/** Rows hold whole multiples of this many bases. */
export const GROUP = 10;
/**
 * The text sizes on offer, in px, from the smallest to the largest. The size
 * is what changes; how many bases reach the end of a row follows from the
 * width of the pane, so narrowing a window shortens its rows and leaves the
 * letters alone.
 */
export const FONT_SIZES = [8, 11, 15, 20, 24] as const;
export const DEFAULT_FONT_SIZE = 11;
/** Limits on the sequence text size, in px; 13 px is the reference size. */
export const FONT_SIZE = { min: 7, max: 24, default: 13 };

export interface Metrics {
  charWidth: number;
  /** Right edge of the position numbers. */
  numberRight: number;
  /** Where the 5′/3′ strand labels start. */
  primeX: number;
  /** Left edge of the first base (after the position numbers). */
  left: number;
  basesPerRow: number;
}

function digitsOf(seqLen: number): number {
  return String(Math.max(seqLen, 1)).length;
}

/**
 * Horizontal layout of a row. Bases run on without gaps: as many whole
 * groups of ten as fit across the pane.
 */
export function computeMetrics(
  width: number,
  charWidth: number,
  seqLen: number,
  /** Columns kept free at the right, for bases the bottom strand carries past the top strand. */
  padRight = 0,
): Metrics {
  const numberRight = (digitsOf(seqLen) + 0.5) * charWidth;
  const primeX = numberRight + charWidth;
  const left = Math.ceil(primeX + 2.6 * charWidth);
  // Keep room on the right for the 3′/5′ labels at the end of the sequence.
  const usable = width - left - (3 + padRight) * charWidth - 8;
  const fit = Math.floor(usable / charWidth / GROUP + 1e-6) * GROUP;
  return { charWidth, numberRight, primeX, left, basesPerRow: Math.max(GROUP, fit) };
}

/**
 * Text size and row layout at the chosen text size, where one character is
 * `charPerPx` px wide per px of font size. The size is held and the rows are
 * filled to the width of the pane.
 */
export function sequenceMetrics(
  width: number,
  seqLen: number,
  charPerPx: number,
  chosenSize: number,
  padRight = 0,
) {
  const fontSize = Math.min(FONT_SIZE.max, Math.max(FONT_SIZE.min, chosenSize));
  return { fontSize, metrics: computeMetrics(width, charPerPx * fontSize, seqLen, padRight) };
}

/** x of the left edge of the base at offset i within a row. */
export function baseX(m: Metrics, i: number): number {
  return m.left + i * m.charWidth;
}

/** x of the boundary before offset i (0…basesPerRow). */
export function boundaryX(m: Metrics, i: number): number {
  return baseX(m, i);
}

/** The boundary offset (0…rowLength) nearest to x. */
export function boundaryAtX(m: Metrics, x: number, rowLength: number): number {
  return Math.min(rowLength, Math.max(0, Math.round((x - m.left) / m.charWidth)));
}

// ----------------------------------------------------------------- rows

export interface FeaturePiece {
  featureIndex: number;
  /** Absolute positions, clipped to the row. */
  start: number;
  end: number;
  lane: number;
  /** True where the feature really starts/ends (not just clipped by the row). */
  startsHere: boolean;
  endsHere: boolean;
  /** Arrowhead at the end (forward) or start (reverse) of this piece. */
  head: "none" | "start" | "end";
}

export interface Row {
  index: number;
  /** Columns left empty before the first base: where a sticky end's bottom strand runs on. */
  lead: number;
  start: number;
  end: number;
  top: number;
  height: number;
  pieces: FeaturePiece[];
  /** Gaps between a feature's pieces (introns) in this row, drawn as a thin line in its lane. */
  gaps: { featureIndex: number; start: number; end: number; lane: number }[];
  laneCount: number;
  /** Top of each lane, relative to the top of the lane area. */
  laneTops: number[];
  /** Whether each lane carries a translation strip under its feature. */
  laneTranslated: boolean[];
  /** Strips (ORFs) in this row, each in its own lane below the features. */
  strips: StripPiece[];
  /** Top of the first strip lane, relative to the strands block (see sitesHeight). */
  stripsTop: number;
  /** Reverse primers in this row, each in its own lane under the strips. */
  primerPieces: StripPiece[];
  /** Top of the first reverse-primer lane, relative to the strands block. */
  primersTop: number;
  /** Forward primers, drawn above the top strand; lane 0 is nearest it. */
  topPrimerPieces: StripPiece[];
  /** Room taken above the strands by forward primers. */
  topPrimersHeight: number;
  /** Everything but the site labels and forward primers sits this far down. */
  aboveHeight: number;
  /** Height of one primer lane: its name, its bases and the step for its tail. */
  primerLaneHeight: number;
  /** How far the 5′ tail steps away from the DNA. */
  primerTailOffset: number;
  /** Features and strips move down by this to leave room for reverse primers. */
  lanesShift: number;
  /** Restriction-site labels in this row and the label line each sits on. */
  siteMarks: { index: number; lane: number }[];
  /**
   * Room above the strands for site labels. Everything else in the row
   * (strands, lanes, strips) sits this far down.
   */
  sitesHeight: number;
  /** The row's heights and label sizes, scaled to the sequence text size. */
  sizes: RowSizes;
}

/** Height of one line of restriction-site labels, at the reference text size. */
export const SITE_LANE = 13;

/**
 * The fixed heights below, and the label text sizes, at the reference size of
 * 13 px. Everything in a row is drawn from these.
 */
export const ROW = {
  padTop: 6,
  strandHeight: 18,
  rulerHeight: 12,
  laneHeight: 18,
  /** A CDS's protein above its bar: codon numbers, a ruler and the amino-acid letters. */
  aminoAcidHeight: 27,
  stripHeight: 18,
  /** The line above a primer's bases, holding its name. */
  primerNameHeight: 13,
  lanePad: 4,
  padBottom: 12,
};

/** Label text sizes at the reference size, in px. */
export const LABEL_SIZE = { label: 14, small: 11, tiny: 9 };

export interface RowSizes {
  padTop: number;
  rulerHeight: number;
  laneHeight: number;
  aminoAcidHeight: number;
  stripHeight: number;
  primerNameHeight: number;
  lanePad: number;
  padBottom: number;
  /** Height of one line of restriction-site labels. */
  siteLane: number;
  /** Feature, enzyme and primer names. */
  labelFont: number;
  /** Onward-reading labels and the like. */
  smallFont: number;
  /** Codon numbers under a protein ruler. */
  tinyFont: number;
  /** How much bigger than the reference everything in the row is drawn. */
  scale: number;
}

/**
 * Every fixed height and label size in a row, scaled to the sequence text
 * size, so zooming grows the features, proteins, enzymes and primers along
 * with the bases rather than leaving them behind.
 */
export function rowSizes(fontSize: number = FONT_SIZE.default): RowSizes {
  const scale = Math.min(FONT_SIZE.max, Math.max(FONT_SIZE.min, fontSize)) / FONT_SIZE.default;
  const at = (value: number, least: number) => Math.max(least, Math.round(value * scale));
  return {
    padTop: at(ROW.padTop, 3),
    rulerHeight: at(ROW.rulerHeight, 8),
    laneHeight: at(ROW.laneHeight, 11),
    aminoAcidHeight: at(ROW.aminoAcidHeight, 18),
    stripHeight: at(ROW.stripHeight, 11),
    primerNameHeight: at(ROW.primerNameHeight, 9),
    lanePad: at(ROW.lanePad, 2),
    padBottom: at(ROW.padBottom, 6),
    siteLane: at(SITE_LANE, 9),
    labelFont: at(LABEL_SIZE.label, 9),
    smallFont: at(LABEL_SIZE.small, 8),
    tinyFont: at(LABEL_SIZE.tiny, 7),
    scale,
  };
}

export interface RowGeometry {
  /** Height of one strand of bases; grows with the text size. */
  strandHeight: number;
  topBaseline: number;
  /** Top of the bottom strand. */
  bottomTop: number;
  /** y of the ruler line between the strands (or under the top strand). */
  rulerY: number;
  bottomBaseline: number;
  /** Top of the trace lines, under the bottom strand. */
  tracesTop: number;
  /** Bottom of the strands-and-ruler block, traces included. */
  strandsBottom: number;
  lanesTop: number;
}

/** Vertical positions within a row: top strand, ruler, bottom strand, lanes. */
export function rowGeometry(showComplement: boolean, fontSize: number = FONT_SIZE.default, traceCount = 0): RowGeometry {
  const sz = rowSizes(fontSize);
  const strandHeight = Math.max(12, Math.round(fontSize * 1.4)); // 18 at 13 px
  const descent = Math.round(fontSize * 0.38); // baseline sits this far above the strand's bottom
  const topBaseline = sz.padTop + strandHeight - descent;
  const rulerTop = sz.padTop + strandHeight;
  const rulerY = rulerTop + sz.rulerHeight / 2;
  const bottomTop = rulerTop + sz.rulerHeight;
  const bottomBaseline = bottomTop + strandHeight - descent;
  // Traces hang under the strands: one line of bases each, like a strand.
  const tracesTop = bottomTop + (showComplement ? strandHeight : 0);
  const strandsBottom = tracesTop + traceCount * strandHeight;
  return {
    strandHeight,
    topBaseline,
    bottomTop,
    rulerY,
    bottomBaseline,
    tracesTop,
    strandsBottom,
    lanesTop: strandsBottom + rowSizes(fontSize).lanePad,
  };
}

interface LinearPiece {
  featureIndex: number;
  start: number;
  end: number;
  head: "none" | "start" | "end";
}

/** Feature pieces on a straight line, splitting arcs that wrap the origin. */
export function linearPieces(features: Feature[], seqLen: number, directional: (f: Feature) => boolean): LinearPiece[] {
  const pieces: LinearPiece[] = [];
  features.forEach((feature, featureIndex) => {
    if (feature.kind === "source") return;
    const dir = directional(feature);
    const headSide = feature.strand === "forward" ? "end" : "start";
    for (const arc of featureArcs(feature, seqLen)) {
      const head = dir && arc.head ? headSide : "none";
      if (arc.end <= seqLen) {
        pieces.push({ featureIndex, start: arc.start, end: arc.end, head });
      } else {
        // Wraps the origin: the arrowhead goes on whichever piece holds the
        // feature's real end.
        pieces.push({ featureIndex, start: arc.start, end: seqLen, head: head === "start" ? "start" : "none" });
        pieces.push({ featureIndex, start: 0, end: arc.end - seqLen, head: head === "end" ? "end" : "none" });
      }
    }
  });
  return pieces;
}

/** A stretch drawn as a strip in its own lane, e.g. an ORF. */
export interface StripPiece {
  /** Index into the list of strips passed to buildRows. */
  index: number;
  /** Absolute positions, clipped to the row. */
  start: number;
  end: number;
  lane: number;
}

export interface RowOptions {
  /** Sequence text size in px; row heights follow it. */
  fontSize?: number;
  showComplement: boolean;
  directional: (f: Feature) => boolean;
  /** Which features get a translation strip; omit when translations are off. */
  translated?: (featureIndex: number) => boolean;
  /**
   * For a feature that carries on from another (a translation's onward
   * reading), the one it follows: it shares that feature's lane when it fits.
   */
  follows?: (featureIndex: number) => number | undefined;
  /** Extra strips under the features (ORFs); `end` may exceed the length when wrapping. */
  strips?: { start: number; end: number }[];
  /**
   * Restriction-site labels above the strands: `pos` is the cut (a boundary,
   * 0…length-1) and `width` the label's width in px, placed `charWidth` px per base.
   */
  sites?: { pos: number; width: number }[];
  charWidth?: number;
  /**
   * Primers: the range each anneals to (`end` may exceed the length when it
   * wraps), plus the tail bases hanging off its 5′ end, so the lanes leave
   * room for them.
   */
  primers?: { start: number; end: number; tail: number; strand: Strand }[];
  /** How many traces are shown under the strands; each takes one line. */
  traceCount?: number;
  /** Columns the first row leaves free at its left for the bottom strand's overhang. */
  lead?: number;
}

export function buildRows(
  features: Feature[],
  seqLen: number,
  topology: Topology,
  basesPerRow: number,
  {
    showComplement,
    directional,
    translated,
    follows,
    strips = [],
    fontSize,
    sites = [],
    charWidth = 8,
    primers = [],
    traceCount = 0,
    lead = 0,
  }: RowOptions,
): Row[] {
  const laneSpace = topology === "circular" ? seqLen : Number.MAX_SAFE_INTEGER / 4;

  // One lane per feature for the whole sequence, so a feature keeps its
  // relative place from row to row.
  const shown = visibleFeatures(features);
  const indexOf = new Map(shown.map((f) => [f, features.indexOf(f)]));
  const extentOf = (f: Feature) => {
    const arcs = featureArcs(f, seqLen);
    return { start: arcs[0]?.start ?? 0, end: arcs[arcs.length - 1]?.end ?? 0 };
  };
  const isFollower = (f: Feature) => follows?.(indexOf.get(f)!) != null;
  const leaders = shown.filter((f) => !isFollower(f));
  // A feature claims the room of whatever follows it too, so its follower
  // always fits in its lane and other features move to other lanes instead.
  const claimed = leaders.map((f) => {
    const own = extentOf(f);
    let { start, end } = own;
    for (const g of shown) {
      if (!isFollower(g) || follows!(indexOf.get(g)!) !== indexOf.get(f)) continue;
      const e = extentOf(g);
      const length = e.end - e.start;
      if (f.strand === "reverse") start -= length;
      else end += length;
    }
    return start < 0 ? { start: start + seqLen, end: end + seqLen } : { start, end };
  });
  const lanes = assignLanes(claimed, laneSpace, 0);
  const laneOf = new Map(leaders.map((f, i) => [indexOf.get(f)!, lanes[i]]));
  // A follower takes the lane of the feature it follows when it fits there
  // (it always should), otherwise the first lane that is free.
  for (const f of shown.filter(isFollower)) {
    const index = indexOf.get(f)!;
    const extent = extentOf(f);
    const taken = (lane: number) =>
      [...laneOf].some(([j, l]) => l === lane && overlapsOnCircle(extent, extentOf(features[j]), laneSpace, 0));
    let lane = laneOf.get(follows!(index)!) ?? 0;
    if (taken(lane)) for (lane = 0; taken(lane); lane++);
    laneOf.set(index, lane);
  }
  const pieces = linearPieces(features, seqLen, directional);
  const gapParts = shown.flatMap((f) => {
    const featureIndex = indexOf.get(f)!;
    return featureGaps(f, seqLen).flatMap((g) =>
      g.end <= seqLen
        ? [{ featureIndex, start: g.start, end: g.end }]
        : [
            { featureIndex, start: g.start, end: seqLen },
            { featureIndex, start: 0, end: g.end - seqLen },
          ],
    );
  });

  // Strips get their own lanes below the features, split where they wrap.
  const stripLanes = assignLanes(strips, laneSpace, 0);
  const stripPieces: { index: number; start: number; end: number }[] = [];
  strips.forEach((st, index) => {
    if (st.end <= seqLen) stripPieces.push({ index, start: st.start, end: st.end });
    else {
      stripPieces.push({ index, start: st.start, end: seqLen });
      stripPieces.push({ index, start: 0, end: st.end - seqLen });
    }
  });

  // A primer takes up its annealing range plus its 5′ tail, which hangs off
  // the start (forward) or the end (reverse).
  const primerExtents = primers.map((p) => ({
    start: p.strand === "forward" ? p.start - p.tail : p.start,
    end: p.strand === "forward" ? p.end : p.end + p.tail,
  }));
  const primerLanes = assignLanes(primerExtents, laneSpace, 2);
  // Forward primers go above the top strand, reverse ones below everything;
  // each group gets its own lanes, drawn over the bases the primer covers.
  const primerParts = primers.flatMap((_primer, index) => {
    const { start, end } = primerExtents[index];
    const parts: { index: number; start: number; end: number }[] = [];
    let from = start;
    if (from < 0) {
      if (topology === "circular") parts.push({ index, start: seqLen + from, end: seqLen });
      from = 0;
    }
    if (end > seqLen) {
      parts.push({ index, start: from, end: seqLen });
      if (topology === "circular") parts.push({ index, start: 0, end: end - seqLen });
    } else if (end > from) parts.push({ index, start: from, end });
    return parts;
  });
  const forward = (index: number) => primers[index].strand === "forward";
  // Lanes are numbered within each group so the two sides stack separately.
  const laneInGroup = new Map<number, number>();
  for (const side of [true, false]) {
    const members = primers.map((_, i) => i).filter((i) => forward(i) === side);
    const order = [...new Set(members.map((i) => primerLanes[i]))].sort((a, b) => a - b);
    members.forEach((i) => laneInGroup.set(i, order.indexOf(primerLanes[i])));
  }

  const geometry = rowGeometry(showComplement, fontSize, traceCount);
  const sizes = rowSizes(fontSize);
  // A primer lane holds its name, a line of bases aligned to the sequence,
  // and the step up (or down) to the 5′ tail, which does not anneal.
  const primerTailOffset = Math.round(geometry.strandHeight * 0.55);
  const primerLaneHeight = sizes.primerNameHeight + geometry.strandHeight + primerTailOffset;
  const rows: Row[] = [];
  let top = 0;
  const firstLead = Math.max(0, Math.min(lead, basesPerRow - 1));
  for (
    let start = 0, index = 0;
    start < seqLen || (seqLen === 0 && index === 0);
    start += index === 0 ? basesPerRow - firstLead : basesPerRow, index++
  ) {
    const end = Math.min(seqLen, start + (index === 0 ? basesPerRow - firstLead : basesPerRow));
    const here: FeaturePiece[] = [];
    for (const p of pieces) {
      if (p.end <= start || p.start >= end) continue;
      const s = Math.max(p.start, start);
      const e = Math.min(p.end, end);
      const startsHere = p.start >= start;
      const endsHere = p.end <= end;
      const head = (p.head === "end" && endsHere) || (p.head === "start" && startsHere) ? p.head : "none";
      here.push({ featureIndex: p.featureIndex, start: s, end: e, lane: laneOf.get(p.featureIndex) ?? 0, startsHere, endsHere, head });
    }
    const gapsHere: Row["gaps"] = [];
    for (const p of gapParts) {
      if (p.end <= start || p.start >= end) continue;
      gapsHere.push({ featureIndex: p.featureIndex, start: Math.max(p.start, start), end: Math.min(p.end, end), lane: laneOf.get(p.featureIndex) ?? 0 });
    }
    compactLanes([...here, ...gapsHere]);
    const laneCount = new Set([...here, ...gapsHere].map((p) => p.lane)).size;

    // A lane grows to hold a translation strip when any feature in it is translated.
    const laneTranslated: boolean[] = new Array(laneCount).fill(false);
    if (translated) for (const p of here) if (translated(p.featureIndex)) laneTranslated[p.lane] = true;
    const laneTops: number[] = [];
    let laneBottom = 0;
    laneTranslated.forEach((t) => {
      laneTops.push(laneBottom);
      laneBottom += sizes.laneHeight + (t ? sizes.aminoAcidHeight : 0);
    });

    const stripsHere: StripPiece[] = [];
    for (const p of stripPieces) {
      if (p.end <= start || p.start >= end) continue;
      stripsHere.push({ index: p.index, start: Math.max(p.start, start), end: Math.min(p.end, end), lane: stripLanes[p.index] });
    }
    compactLanes(stripsHere);
    const stripLaneCount = new Set(stripsHere.map((p) => p.lane)).size;

    const primersHere: StripPiece[] = [];
    const topPrimersHere: StripPiece[] = [];
    for (const p of primerParts) {
      if (p.end <= start || p.start >= end) continue;
      const piece = {
        index: p.index,
        start: Math.max(p.start, start),
        end: Math.min(p.end, end),
        lane: laneInGroup.get(p.index) ?? 0,
      };
      (forward(p.index) ? topPrimersHere : primersHere).push(piece);
    }
    compactLanes(primersHere);
    compactLanes(topPrimersHere);
    const primerLaneCount = new Set(primersHere.map((p) => p.lane)).size;
    const topPrimersHeight = new Set(topPrimersHere.map((p) => p.lane)).size * primerLaneHeight;

    // Reverse primers sit right under the bottom strand, above the features.
    const revHeight = primerLaneCount * primerLaneHeight;
    const primersTop = geometry.strandsBottom + (revHeight ? sizes.lanePad : 0);
    const lanesShift = revHeight ? revHeight + sizes.lanePad : 0;

    const featuresBottom = geometry.strandsBottom + lanesShift + (laneCount ? sizes.lanePad + laneBottom : 0);
    const stripsTop = featuresBottom + sizes.lanePad;
    // Site labels left to right, each on the first line where it fits.
    const siteMarks: { index: number; lane: number }[] = [];
    const laneEnds: number[] = [];
    sites
      .map((site, index) => ({ ...site, index }))
      .filter((site) => site.pos >= start && site.pos < end)
      .sort((a, b) => a.pos - b.pos)
      .forEach((site) => {
        const x0 = (site.pos - start) * charWidth - 2;
        let lane = laneEnds.findIndex((laneEnd) => laneEnd < x0);
        if (lane < 0) lane = laneEnds.push(0) - 1;
        laneEnds[lane] = x0 + site.width + 8;
        siteMarks.push({ index: site.index, lane });
      });
    const sitesHeight = laneEnds.length ? laneEnds.length * sizes.siteLane + 2 : 0;

    const contentBottom = stripLaneCount ? stripsTop + stripLaneCount * sizes.stripHeight : featuresBottom;
    const aboveHeight = sitesHeight + topPrimersHeight;
    const height = aboveHeight + contentBottom + sizes.padBottom;
    rows.push({
      index, lead: index === 0 ? firstLead : 0, start, end, top, height,
      pieces: here, gaps: gapsHere, laneCount, laneTops, laneTranslated,
      strips: stripsHere, stripsTop,
      primerPieces: primersHere, primersTop,
      topPrimerPieces: topPrimersHere, topPrimersHeight, aboveHeight, primerLaneHeight, primerTailOffset, lanesShift,
      siteMarks, sitesHeight, sizes,
    });
    top += height;
    if (seqLen === 0) break;
  }
  return rows;
}

/** Renumbers lanes used in one row as 0, 1, 2… keeping their order. */
function compactLanes(items: { lane: number }[]) {
  const used = [...new Set(items.map((p) => p.lane))].sort((a, b) => a - b);
  const compact = new Map(used.map((lane, i) => [lane, i]));
  items.forEach((p) => (p.lane = compact.get(p.lane)!));
}

/** Index of the row containing y (binary search over row tops). */
export function rowAtY(rows: Row[], y: number): number {
  let lo = 0, hi = rows.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (rows[mid].top <= y) lo = mid;
    else hi = mid - 1;
  }
  return lo;
}
