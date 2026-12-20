// Layout for the overview strip: the whole sequence flattened onto one line,
// carrying the map's features, so you can see where you are and move about
// while reading the bases. Pure functions.

import type { Feature } from "../types";
import { assignLanes, niceTickStep } from "./circularLayout";
import { featureArcs, featureColor, featureGaps, formatBp, isDirectional } from "./seq";

export const OVERVIEW = {
  /** Space either side of the line, so the ends are not against the frame. */
  padX: 14,
  padTop: 3,
  laneHeight: 6,
  laneGap: 2,
  /** The sequence's own line, under the features. */
  backboneHeight: 2,
  /** The lane of primers, under the line. */
  primerHeight: 5,
  /** The numbers along the bottom. */
  axisHeight: 11,
  /** Features past this many lanes share the last one. */
  maxLanes: 3,
  /** Nothing is drawn narrower than this, so a 20 bp feature still shows. */
  minWidth: 2,
  /** Length of an arrowhead, when the feature has room for one. */
  head: 4,
};

export interface Block {
  x: number;
  width: number;
  head: "none" | "start" | "end";
}

export interface OverviewFeature {
  index: number;
  label: string;
  color: string;
  lane: number;
  blocks: Block[];
  /** Gaps between the blocks (introns), as x ranges for a thin joining line. */
  gaps: { x0: number; x1: number }[];
}

export interface Tick {
  pos: number;
  x: number;
  label: string;
}

export interface OverviewLayout {
  width: number;
  laneCount: number;
  /** Top of lane 0; lanes stack downwards towards the line. */
  lanesTop: number;
  /** Top of the sequence's own line. */
  backboneY: number;
  /** Top of the primer lane. */
  primersY: number;
  /** Baseline of the numbers along the bottom. */
  axisBaseline: number;
  height: number;
  features: OverviewFeature[];
  ticks: Tick[];
}

/** Where base `pos` (0-based) falls across a strip `width` px wide. */
export function xOfBase(width: number, seqLen: number, pos: number): number {
  const inner = Math.max(1, width - 2 * OVERVIEW.padX);
  return OVERVIEW.padX + (Math.max(0, Math.min(seqLen, pos)) / Math.max(1, seqLen)) * inner;
}

/** The base under x, clamped to the sequence. */
export function baseAtX(width: number, seqLen: number, x: number): number {
  const inner = Math.max(1, width - 2 * OVERVIEW.padX);
  const pos = Math.round(((x - OVERVIEW.padX) / inner) * seqLen);
  return Math.max(0, Math.min(Math.max(0, seqLen - 1), pos));
}

/**
 * A block from base `start` to base `end`, never thinner than minWidth, and
 * with an arrowhead only when there is room for one.
 */
export function blockFor(width: number, seqLen: number, start: number, end: number, head: "none" | "start" | "end"): Block {
  const x = xOfBase(width, seqLen, start);
  const w = Math.max(OVERVIEW.minWidth, xOfBase(width, seqLen, Math.min(end, seqLen)) - x);
  return { x, width: w, head: w >= OVERVIEW.head * 2 ? head : "none" };
}

/** SVG path for one block: a rectangle, pointed at one end when directional. */
export function blockPath(block: Block, y: number, height: number): string {
  const { x, width } = block;
  const right = x + width;
  const mid = y + height / 2;
  const head = Math.min(OVERVIEW.head, width);
  if (block.head === "end") return `M ${x} ${y} H ${right - head} L ${right} ${mid} L ${right - head} ${y + height} H ${x} Z`;
  if (block.head === "start") return `M ${right} ${y} H ${x + head} L ${x} ${mid} L ${x + head} ${y + height} H ${right} Z`;
  return `M ${x} ${y} H ${right} V ${y + height} H ${x} Z`;
}

/** Top of a feature lane, counted from the top of the strip. */
export function laneY(layout: OverviewLayout, lane: number): number {
  return layout.lanesTop + lane * (OVERVIEW.laneHeight + OVERVIEW.laneGap);
}

/**
 * The whole strip: which lane each feature sits in, where its blocks fall,
 * and where the line, the primers and the numbers go. The strip is only as
 * tall as its features need, up to maxLanes.
 */
export function overviewLayout(width: number, seqLen: number, features: Feature[]): OverviewLayout {
  const shown = features
    .map((feature, index) => ({
      feature,
      index,
      arcs: featureArcs(feature, seqLen),
    }))
    .filter((f) => f.feature.kind !== "source" && f.arcs.length > 0);

  // Keep a few pixels between neighbours on a lane, so they read as two.
  const pad = seqLen > 0 ? Math.max(1, Math.round((3 / Math.max(1, width - 2 * OVERVIEW.padX)) * seqLen)) : 0;
  const lanes = assignLanes(
    shown.map((f) => ({
      start: f.arcs[0].start,
      end: f.arcs[f.arcs.length - 1].end,
    })),
    seqLen,
    pad,
  );

  const drawn: OverviewFeature[] = shown.map((f, k) => {
    const directional = isDirectional(f.feature);
    const pointed = f.feature.strand === "forward" ? "end" : "start";
    return {
      index: f.index,
      label: f.feature.label,
      color: featureColor(f.feature),
      lane: Math.min(lanes[k], OVERVIEW.maxLanes - 1),
      gaps: featureGaps(f.feature, seqLen).flatMap((g) =>
        // A gap across the origin is drawn at both ends of the strip.
        g.end <= seqLen
          ? [{ x0: xOfBase(width, seqLen, g.start), x1: xOfBase(width, seqLen, g.end) }]
          : [
              { x0: xOfBase(width, seqLen, g.start), x1: xOfBase(width, seqLen, seqLen) },
              { x0: xOfBase(width, seqLen, 0), x1: xOfBase(width, seqLen, g.end - seqLen) },
            ],
      ),
      blocks: f.arcs.flatMap((arc) => {
        const head = directional && arc.head ? (pointed as "start" | "end") : "none";
        // A feature across the origin is drawn as two pieces, one at each end.
        if (arc.end <= seqLen) return [blockFor(width, seqLen, arc.start, arc.end, head)];
        return [
          blockFor(width, seqLen, arc.start, seqLen, pointed === "end" ? "none" : head),
          blockFor(width, seqLen, 0, arc.end - seqLen, pointed === "end" ? head : "none"),
        ];
      }),
    };
  });

  const laneCount = Math.max(1, ...drawn.map((f) => f.lane + 1));
  const lanesTop = OVERVIEW.padTop;
  const backboneY = lanesTop + laneCount * (OVERVIEW.laneHeight + OVERVIEW.laneGap);
  const primersY = backboneY + OVERVIEW.backboneHeight + 1;
  const height = primersY + OVERVIEW.primerHeight + OVERVIEW.axisHeight;

  const step = niceTickStep(seqLen);
  const ticks: Tick[] = [];
  for (let pos = step; pos < seqLen; pos += step) {
    const x = xOfBase(width, seqLen, pos);
    // Leave the right-hand end to the sequence's own length.
    if (x > width - OVERVIEW.padX - 44) break;
    ticks.push({ pos, x, label: formatBp(pos) });
  }

  return {
    width,
    laneCount,
    lanesTop,
    backboneY,
    primersY,
    axisBaseline: height - 3,
    height,
    features: drawn,
    ticks,
  };
}
