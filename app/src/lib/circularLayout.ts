// Geometry for the circular plasmid map. Pure functions, no DOM, so they can
// be unit-tested and reused for export.
//
// Angles are in radians, measured clockwise from 12 o'clock, so position 0
// sits at the top and the sequence runs clockwise.

const TAU = Math.PI * 2;

export interface Point {
  x: number;
  y: number;
}

export function angleOf(position: number, seqLen: number): number {
  return (TAU * position) / seqLen;
}

export function polar(cx: number, cy: number, r: number, angle: number): Point {
  return { x: cx + r * Math.sin(angle), y: cy - r * Math.cos(angle) };
}

/** The angle of a point around the centre, in [0, 2π). */
export function angleAt(cx: number, cy: number, p: Point): number {
  const a = Math.atan2(p.x - cx, cy - p.y);
  return a < 0 ? a + TAU : a;
}

/** The base boundary (0…len-1) nearest to an angle. */
export function positionAtAngle(angle: number, seqLen: number): number {
  return Math.round((angle / TAU) * seqLen) % seqLen;
}

// -------------------------------------------------------------------- lanes

export interface Interval {
  start: number;
  /** May exceed the sequence length for an interval that wraps the origin. */
  end: number;
}

export function overlapsOnCircle(a: Interval, b: Interval, seqLen: number, pad: number): boolean {
  for (const shift of [-seqLen, 0, seqLen]) {
    if (a.start < b.end + shift + pad && b.start + shift < a.end + pad) return true;
  }
  return false;
}

/**
 * Puts overlapping intervals on different rings. Longer intervals are placed
 * first so the main features sit on the innermost ring (the backbone).
 * `pad` keeps a small gap between neighbours on the same ring.
 */
export function assignLanes(intervals: Interval[], seqLen: number, pad = 0): number[] {
  const order = intervals
    .map((iv, i) => ({ i, len: iv.end - iv.start }))
    .sort((a, b) => b.len - a.len || intervals[a.i].start - intervals[b.i].start);
  const lanes: number[] = new Array(intervals.length).fill(0);
  const byLane: Interval[][] = [];
  for (const { i } of order) {
    let lane = 0;
    while (byLane[lane]?.some((other) => overlapsOnCircle(intervals[i], other, seqLen, pad))) lane++;
    (byLane[lane] ??= []).push(intervals[i]);
    lanes[i] = lane;
  }
  return lanes;
}

// ----------------------------------------------------------------- shapes

export type ArrowHead = "none" | "end" | "start";

/**
 * How much thicker the maps draw the feature bars and the DNA at a zoom level:
 * as drawn at 100%, rising in a straight line to double at 1000%.
 */
export function mapThickness(zoom: number): number {
  return 1 + (zoom - 1) / 9;
}

/**
 * SVG path for a curved band between angles a0 and a1 (a1 > a0) centred on
 * radius r, optionally ending in an arrowhead. `headLength` is in pixels and
 * is shortened for features too small to fit it.
 */
export function arcBandPath(
  cx: number,
  cy: number,
  r: number,
  thickness: number,
  a0: number,
  a1: number,
  head: ArrowHead,
  headLength = 9,
): string {
  const ro = r + thickness / 2;
  const ri = r - thickness / 2;
  const sweep = a1 - a0;
  const headAngle = head === "none" ? 0 : Math.min(headLength / r, sweep);
  const b0 = head === "start" ? a0 + headAngle : a0;
  const b1 = head === "end" ? a1 - headAngle : a1;
  const large = b1 - b0 > Math.PI ? 1 : 0;
  const p = (radius: number, angle: number) => {
    const pt = polar(cx, cy, radius, angle);
    return `${pt.x.toFixed(2)} ${pt.y.toFixed(2)}`;
  };

  let d = `M ${p(ro, b0)} A ${ro} ${ro} 0 ${large} 1 ${p(ro, b1)}`;
  d += head === "end" ? ` L ${p(r, a1)} L ${p(ri, b1)}` : ` L ${p(ri, b1)}`;
  d += ` A ${ri} ${ri} 0 ${large} 0 ${p(ri, b0)}`;
  d += head === "start" ? ` L ${p(r, a0)} Z` : " Z";
  return d;
}

/**
 * A path from a0 to a1 for text to follow, placed so the text is centred on
 * radius r. On the lower half of the circle the path runs anticlockwise so
 * the text is not upside down.
 *
 * Text sits on its path's baseline, rising to the path's left. WebKit (the
 * macOS and Linux app engine) ignores `dominant-baseline` on curved text, so
 * instead of asking the browser to centre it, the path is moved by
 * `baselineShift`: inwards when the text rises outwards (upper half), and
 * outwards when it rises inwards (lower half).
 */
export function textArcPath(
  cx: number,
  cy: number,
  r: number,
  a0: number,
  a1: number,
  baselineShift = 0,
): string {
  const mid = (((a0 + a1) / 2) % TAU + TAU) % TAU;
  const flip = mid > Math.PI / 2 && mid < (3 * Math.PI) / 2;
  const radius = flip ? r + baselineShift : r - baselineShift;
  const large = a1 - a0 > Math.PI ? 1 : 0;
  const s = polar(cx, cy, radius, flip ? a1 : a0);
  const e = polar(cx, cy, radius, flip ? a0 : a1);
  return `M ${s.x.toFixed(2)} ${s.y.toFixed(2)} A ${radius} ${radius} 0 ${large} ${flip ? 0 : 1} ${e.x.toFixed(2)} ${e.y.toFixed(2)}`;
}

/** A tick spacing that gives roughly 8–16 ticks around the circle. */
export function niceTickStep(seqLen: number): number {
  const target = seqLen / 10;
  const magnitude = 10 ** Math.floor(Math.log10(Math.max(target, 1)));
  for (const m of [1, 2, 2.5, 5, 10]) {
    if (m * magnitude >= target) return m * magnitude;
  }
  return 10 * magnitude;
}

// ----------------------------------------------------------------- labels

export interface LabelRequest {
  id: number;
  /** Angle of the point the label refers to. */
  angle: number;
  /** Radius of that point (the outer edge of the feature). */
  anchorRadius: number;
}

export interface PlacedLabel {
  id: number;
  side: "left" | "right";
  /** Where the text starts (right side) or ends (left side). */
  x: number;
  y: number;
  /** Leader line: anchor → elbow → text. */
  anchor: Point;
  elbow: Point;
}

interface Group {
  ids: number[];
  ideals: number[];
  top: number;
}

/**
 * Spreads labels out vertically so none overlap, keeping each as close as it
 * can to its ideal height. Overlapping labels are merged into groups that are
 * centred on the average of their ideal positions, repeatedly, until no
 * groups overlap (a standard 1-D label-placement method).
 */
export function spreadVertically(
  ideals: { id: number; y: number }[],
  lineHeight: number,
  minY: number,
  maxY: number,
): Map<number, number> {
  const sorted = [...ideals].sort((a, b) => a.y - b.y);
  let groups: Group[] = sorted.map((l) => ({ ids: [l.id], ideals: [l.y], top: l.y - lineHeight / 2 }));
  const clamp = (g: Group) => {
    const height = g.ids.length * lineHeight;
    g.top = Math.min(Math.max(g.top, minY), Math.max(minY, maxY - height));
  };
  groups.forEach(clamp);

  let changed = true;
  while (changed) {
    changed = false;
    const merged: Group[] = [];
    for (const g of groups) {
      const prev = merged[merged.length - 1];
      if (prev && prev.top + prev.ids.length * lineHeight > g.top) {
        prev.ids.push(...g.ids);
        prev.ideals.push(...g.ideals);
        const mean = prev.ideals.reduce((s, v) => s + v, 0) / prev.ideals.length;
        prev.top = mean - (prev.ids.length * lineHeight) / 2;
        clamp(prev);
        changed = true;
      } else {
        merged.push({ ...g, ids: [...g.ids], ideals: [...g.ideals] });
      }
    }
    groups = merged;
  }

  const result = new Map<number, number>();
  for (const g of groups) {
    g.ids.forEach((id, k) => result.set(id, g.top + (k + 0.5) * lineHeight));
  }
  return result;
}

/**
 * Places feature labels in two columns around the circle (right half and
 * left half), with leader lines back to their features.
 */
export function placeLabels(
  requests: LabelRequest[],
  cx: number,
  cy: number,
  labelRadius: number,
  lineHeight: number,
  minY: number,
  maxY: number,
): PlacedLabel[] {
  const placed: PlacedLabel[] = [];
  for (const side of ["right", "left"] as const) {
    const mine = requests.filter((r) => (Math.sin(r.angle) >= 0) === (side === "right"));
    const ys = spreadVertically(
      mine.map((r) => ({ id: r.id, y: cy - labelRadius * Math.cos(r.angle) })),
      lineHeight,
      minY,
      maxY,
    );
    for (const r of mine) {
      const y = ys.get(r.id)!;
      const dy = Math.max(-labelRadius, Math.min(labelRadius, y - cy));
      const dx = Math.max(Math.sqrt(labelRadius * labelRadius - dy * dy), 24);
      const sign = side === "right" ? 1 : -1;
      const anchor = polar(cx, cy, r.anchorRadius, r.angle);
      const elbow = polar(cx, cy, r.anchorRadius + 8, r.angle);
      placed.push({ id: r.id, side, x: cx + sign * (dx + 4), y, anchor, elbow });
    }
  }
  return placed;
}

// ----------------------------------------------------------------- zoomed in

/**
 * How far either side of 12 o'clock a ring stays inside the pane, for a circle
 * whose top is in view. π when nothing cuts it off.
 */
export function visibleHalfAngle(r: number, cy: number, width: number, height: number): number {
  const sides = r > width / 2 ? Math.asin(width / 2 / r) : Math.PI;
  const bottom = r > height - cy ? Math.acos(Math.max(-1, Math.min(1, (cy - height) / r))) : Math.PI;
  return Math.min(sides, bottom);
}

/** The longest piece of an arc within `half` of 12 o'clock, or null if none of it is. */
export function visiblePart(a0: number, a1: number, half: number): { a0: number; a1: number } | null {
  if (half >= Math.PI) return { a0, a1 };
  let best: { a0: number; a1: number } | null = null;
  for (let turn = Math.floor(a0 / TAU) - 1; turn <= Math.ceil(a1 / TAU) + 1; turn++) {
    const from = Math.max(a0, turn * TAU - half);
    const to = Math.min(a1, turn * TAU + half);
    if (to > from && (!best || to - from > best.a1 - best.a0)) best = { a0: from, a1: to };
  }
  return best;
}

/**
 * Places labels beside their own features just outside the circle, for a map
 * zoomed in so far that columns at its sides would be out of view. Labels whose
 * feature is outside the pane are left out, as are those with no free room.
 */
export function placeLabelsAlongArc(
  requests: LabelRequest[],
  textWidth: (id: number) => number,
  cx: number,
  cy: number,
  labelRadius: number,
  lineHeight: number,
  width: number,
  height: number,
): PlacedLabel[] {
  const margin = 6;
  const inView = requests
    .map((r) => ({ r, anchor: polar(cx, cy, r.anchorRadius, r.angle), at: polar(cx, cy, labelRadius, r.angle) }))
    .filter(({ anchor: p }) => p.x >= 0 && p.x <= width && p.y >= 0 && p.y <= height)
    // Outermost first: nearer ones then stack above, and no leader crosses a name.
    .sort((a, b) => Math.abs(b.at.x - cx) - Math.abs(a.at.x - cx));

  const placed: PlacedLabel[] = [];
  const boxes: { x0: number; x1: number; y: number }[] = [];
  for (const { r, anchor, at } of inView) {
    const side = Math.sin(r.angle) >= 0 ? "right" : "left";
    const w = textWidth(r.id);
    const up = Math.cos(r.angle) >= 0 ? -1 : 1;
    const find = () => {
      for (const shift of [0, 60, -60, 120, -120]) {
        const ideal = side === "right" ? at.x + shift : at.x - shift - w;
        const x0 = Math.max(margin, Math.min(width - margin - w, ideal));
        const x1 = x0 + w;
        const nearX = Math.max(x0, Math.min(x1, cx));
        for (let y = at.y; y >= lineHeight && y <= height - lineHeight; y += up * 4) {
          const nearY = Math.max(y - lineHeight / 2, Math.min(y + lineHeight / 2, cy));
          if (Math.hypot(nearX - cx, nearY - cy) < labelRadius - lineHeight) continue;
          if (boxes.some((b) => x0 < b.x1 + 8 && x1 > b.x0 - 8 && Math.abs(b.y - y) < lineHeight)) continue;
          return { x0, x1, y };
        }
      }
      return null;
    };
    const box = find();
    if (!box) continue;
    boxes.push(box);
    placed.push({
      id: r.id,
      side,
      x: side === "right" ? box.x0 : box.x1,
      y: box.y,
      anchor,
      elbow: polar(cx, cy, r.anchorRadius + 8, r.angle),
    });
  }
  return placed;
}
