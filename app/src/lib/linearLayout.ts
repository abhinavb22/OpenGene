// Layout for the linear map: the sequence drawn as a straight line, features
// stacked above it, primers and restriction sites below. Pure functions.

export const LINEAR = {
  /** Space either side of the line. */
  padX: 48,
  /** Height of a feature band. */
  band: 16.1,
  /** Space between feature lanes. */
  laneGap: 6,
  /** Height of a row of outside labels. */
  rowHeight: 16,
  /** Smallest gap between two labels in one row. */
  labelGap: 8,
  /** Height of a primer arrow, and the space between primer lanes. */
  primerBand: 5,
  primerGap: 7,
  /** Length of a feature's arrowhead. */
  head: 8,
};

/** Where base boundary `pos` falls across a map `width` px wide. */
export function xOfPos(width: number, seqLen: number, pos: number): number {
  const inner = Math.max(1, width - 2 * LINEAR.padX);
  return LINEAR.padX + (Math.max(0, Math.min(seqLen, pos)) / Math.max(1, seqLen)) * inner;
}

/** The base boundary nearest x, clamped to the sequence. */
export function posAtX(width: number, seqLen: number, x: number): number {
  const inner = Math.max(1, width - 2 * LINEAR.padX);
  return Math.max(0, Math.min(seqLen, Math.round(((x - LINEAR.padX) / inner) * seqLen)));
}

/** SVG path for a band from x0 to x1, pointed at one end when it has room. */
export function bandPath(x0: number, x1: number, y: number, height: number, head: "none" | "start" | "end", headLen = LINEAR.head): string {
  const w = Math.max(1.5, x1 - x0);
  const right = x0 + w;
  const mid = y + height / 2;
  const h = Math.min(headLen, w * 0.6);
  if (head === "end") return `M ${x0} ${y} H ${right - h} L ${right} ${mid} L ${right - h} ${y + height} H ${x0} Z`;
  if (head === "start") return `M ${right} ${y} H ${x0 + h} L ${x0} ${mid} L ${x0 + h} ${y + height} H ${right} Z`;
  return `M ${x0} ${y} H ${right} V ${y + height} H ${x0} Z`;
}

export interface LabelWant {
  id: number;
  /** Where the label points: it is centred here when it can be. */
  x: number;
  width: number;
}

export interface PackedLabel {
  id: number;
  /** Left edge of the text. */
  left: number;
  width: number;
  /** The point it was asked for, for its leader line. */
  anchorX: number;
  /** 0 is the row nearest the line. */
  row: number;
}

/**
 * Put each label centred over its point, kept between minX and maxX, in the
 * first row (counting from the line) where it overlaps nothing.
 */
export function packLabelRows(wants: LabelWant[], minX: number, maxX: number, gap = LINEAR.labelGap): PackedLabel[] {
  const sorted = [...wants].sort((a, b) => a.x - b.x || a.id - b.id);
  const rowsRight: number[] = [];
  return sorted.map((w) => {
    const left = Math.max(minX, Math.min(maxX - w.width, w.x - w.width / 2));
    let row = 0;
    while (rowsRight[row] != null && rowsRight[row] + gap > left) row++;
    rowsRight[row] = left + w.width;
    return { id: w.id, left, width: w.width, anchorX: w.x, row };
  });
}
