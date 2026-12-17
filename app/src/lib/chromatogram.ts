// Drawing a chromatogram: turning the sample readings in a trace into the
// four wavy lines people know, with the called bases sitting over their peaks.
//
// A trace that was read off the bottom strand is drawn turned over, so it
// reads left to right along the sequence it was placed on. That means walking
// the samples backwards and swapping each dye for its partner: a peak the
// machine called A is a T on the top strand.

import type { Trace } from "../types";

/**
 * A wrapped trace: the read runs in rows down the pane, the way the sequence
 * view wraps bases, so a long read is read down the page rather than scrolled
 * sideways for a minute.
 */
export const TRACE_ROW = {
  /** Room at the left for the position each row starts at. */
  gutter: 56,
  padRight: 14,
  /** Height of one lane of features over the row. */
  featureLane: 15,
  /** The sequence's own bases, over the read's. */
  reference: 16,
  /** Called bases and their quality bars. */
  header: 28,
  /** The dye lines themselves. */
  trace: 84,
  /** Position numbers under the lines. */
  footer: 13,
  /** Space between one row and the next. */
  gap: 14,
};

export const CHROMATOGRAM = {
  /** Room above the lines for the called bases and their quality bars. */
  headerHeight: 30,
  /** How tall the lines themselves are drawn. */
  traceHeight: 96,
  /** Room below for the numbers. */
  footerHeight: 16,
  minPxPerBase: 4,
  maxPxPerBase: 48,
  /** Quality bars are drawn this tall for a score of 50 or more. */
  qualityHeight: 14,
};

export const CHANNELS = ["A", "C", "G", "T"] as const;
export type Channel = (typeof CHANNELS)[number];

const PARTNER: Record<Channel, Channel> = { A: "T", T: "A", C: "G", G: "C" };

export function chromatogramHeight(): number {
  return CHROMATOGRAM.headerHeight + CHROMATOGRAM.traceHeight + CHROMATOGRAM.footerHeight;
}

/**
 * A trace seen from the direction it was placed in. Oriented index 0 is the
 * leftmost base as drawn, which for a reversed read is the *last* base of the
 * file.
 */
export interface Oriented {
  trace: Trace;
  reverse: boolean;
  /** How many bases the read has. */
  length: number;
}

export function oriented(trace: Trace, reverse: boolean): Oriented {
  return { trace, reverse, length: trace.sequence.length };
}

/** Which base of the file an oriented index is. */
export function fileAt(o: Oriented, index: number): number {
  return o.reverse ? o.length - 1 - index : index;
}

export function baseAt(o: Oriented, index: number): string {
  const base = o.trace.sequence[fileAt(o, index)] ?? "";
  if (!o.reverse) return base;
  return { A: "T", T: "A", G: "C", C: "G" }[base] ?? base;
}

export function qualityAt(o: Oriented, index: number): number {
  return o.trace.quality[fileAt(o, index)] ?? 0;
}

/** Total number of sample points in the trace. */
export function samples(o: Oriented): number {
  return o.trace.channels.a.length;
}

/** Where a base's peak sits, counted in the direction being drawn. */
export function peakAt(o: Oriented, index: number): number {
  const peak = o.trace.peaks[fileAt(o, index)] ?? 0;
  return o.reverse ? Math.max(0, samples(o) - 1 - peak) : peak;
}

function readingAt(o: Oriented, channel: Channel, at: number): number {
  const dye = o.reverse ? PARTNER[channel] : channel;
  const data = o.trace.channels[dye.toLowerCase() as "a" | "c" | "g" | "t"];
  const index = o.reverse ? samples(o) - 1 - at : at;
  return data[index] ?? 0;
}

export interface BaseMark {
  index: number;
  base: string;
  quality: number;
  /** Centre of the base, in pixels from the left of the drawn stretch. */
  x: number;
}

export interface ChromatogramLayout {
  from: number;
  to: number;
  width: number;
  /** One path per dye, in the order they should be drawn. */
  paths: { channel: Channel; d: string }[];
  bases: BaseMark[];
  /** The tallest reading in this stretch, which the lines are scaled against. */
  scale: number;
}

/**
 * Lays out the bases `from`…`to` of a read at `pxPerBase` pixels each.
 * Only the stretch asked for is worked out, so scrolling a long read stays
 * cheap however many thousand samples it holds.
 */
export function chromatogram(o: Oriented, from: number, to: number, pxPerBase: number, height: number): ChromatogramLayout {
  const first = Math.max(0, Math.min(from, o.length));
  const last = Math.max(first, Math.min(to, o.length));
  const width = (last - first) * pxPerBase;
  const bases: BaseMark[] = [];
  for (let i = first; i < last; i++) {
    bases.push({ index: i, base: baseAt(o, i), quality: qualityAt(o, i), x: (i - first) * pxPerBase + pxPerBase / 2 });
  }
  if (!bases.length || !samples(o)) return { from: first, to: last, width, paths: [], bases, scale: 1 };

  // The samples that belong to this stretch: from the first peak to the last,
  // with half a base of margin so the lines do not stop dead at the edges.
  const margin = Math.round((peakAt(o, last - 1) - peakAt(o, first)) / Math.max(1, last - first - 1) / 2) || 1;
  const startSample = Math.max(0, peakAt(o, first) - margin);
  const endSample = Math.min(samples(o) - 1, peakAt(o, last - 1) + margin);

  let scale = 1;
  for (let s = startSample; s <= endSample; s++) {
    for (const channel of CHANNELS) scale = Math.max(scale, readingAt(o, channel, s));
  }

  // Each sample sits between the peaks either side of it, so the lines line
  // up with the bases however unevenly the machine spaced them.
  const xOf = (sample: number): number => {
    let i = first;
    while (i < last - 1 && peakAt(o, i + 1) <= sample) i++;
    const here = peakAt(o, i);
    const next = i < last - 1 ? peakAt(o, i + 1) : here + Math.max(1, margin * 2);
    const span = Math.max(1, next - here);
    const base = (i - first) * pxPerBase + pxPerBase / 2;
    return base + ((sample - here) / span) * pxPerBase;
  };

  const paths = CHANNELS.map((channel) => {
    let d = "";
    for (let s = startSample; s <= endSample; s++) {
      const x = xOf(s);
      const y = height - (readingAt(o, channel, s) / scale) * height;
      d += `${d ? "L" : "M"}${x.toFixed(1)},${y.toFixed(1)}`;
    }
    return { channel, d };
  });

  return { from: first, to: last, width, paths, bases, scale };
}

/** How tall a quality bar is drawn: full height at 50, nothing at 0. */
export function qualityBar(quality: number): number {
  return Math.max(0, Math.min(1, quality / 50)) * CHROMATOGRAM.qualityHeight;
}

/** How many bases fit on one row at this zoom. Always a whole ten, so the
 * numbers down the left edge stay easy to count from. */
export function traceBasesPerRow(width: number, pxPerBase: number): number {
  const room = width - TRACE_ROW.gutter - TRACE_ROW.padRight;
  const fit = Math.floor(room / Math.max(1, pxPerBase));
  return Math.max(10, Math.floor(fit / 10) * 10);
}

/** How tall one row is, with room for the sequence over it where there is one. */
export function traceRowHeight(featureLanes: number, aligned: boolean): number {
  const above = aligned ? featureLanes * TRACE_ROW.featureLane + TRACE_ROW.reference : 0;
  return above + TRACE_ROW.header + TRACE_ROW.trace + TRACE_ROW.footer + TRACE_ROW.gap;
}

/** Which rows are on screen, with one either side so scrolling shows no gap. */
export function visibleRows(scrollTop: number, viewHeight: number, rowHeight: number, rowCount: number): [number, number] {
  if (rowHeight <= 0) return [0, rowCount];
  const first = Math.max(0, Math.floor(scrollTop / rowHeight) - 1);
  const last = Math.min(rowCount, Math.ceil((scrollTop + viewHeight) / rowHeight) + 1);
  return [first, Math.max(first, last)];
}

/** Which bases are in view, given how far the strip has been scrolled. */
export function visibleBases(scrollLeft: number, width: number, pxPerBase: number, length: number, pad = 20): [number, number] {
  const first = Math.max(0, Math.floor(scrollLeft / pxPerBase) - pad);
  const last = Math.min(length, Math.ceil((scrollLeft + width) / pxPerBase) + pad);
  return [first, Math.max(first, last)];
}
