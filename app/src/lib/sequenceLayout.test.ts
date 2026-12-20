import { describe, expect, it } from "vitest";
import { baseX, boundaryAtX, buildRows, computeMetrics, GROUP, rowAtY, rowGeometry, sequenceMetrics } from "./sequenceLayout";
import { featureArcs, featureSelection, isDirectional, selectedBases, selectionLength } from "./seq";
import type { Feature } from "../types";

const feature = (spans: [number, number][], strand: "forward" | "reverse" = "forward", kind = "CDS"): Feature => ({
  kind,
  label: "f",
  strand,
  qualifiers: [],
  location: { raw: "", spans: spans.map(([start, end]) => ({ start, end, strand, partialStart: false, partialEnd: false })) },
});

describe("metrics", () => {
  it("fits whole groups of ten", () => {
    const m = computeMetrics(800, 8, 6463);
    expect(m.basesPerRow % 10).toBe(0);
    expect(baseX(m, m.basesPerRow - 1) + 8).toBeLessThanOrEqual(800);
  });

  it("maps x back to the nearest base boundary", () => {
    const m = computeMetrics(800, 8, 6463);
    for (const i of [0, 3, 10, 11, 20, 37]) expect(boundaryAtX(m, baseX(m, i), m.basesPerRow)).toBe(i);
  });
});

describe("text size", () => {
  it("puts no gap after every tenth base", () => {
    const m = computeMetrics(800, 8, 6463);
    for (const i of [1, 9, 10, 11, 20]) expect(baseX(m, i) - baseX(m, i - 1)).toBe(8);
  });

  it("fills the row to the pane, with no room for another group of ten", () => {
    const charPerPx = 0.6; // a typical monospace font
    for (let width = 500; width <= 2600; width += 37) {
      for (const seqLen of [900, 6463, 250000]) {
        for (const fontSize of [8, 11, 15, 20, 24]) {
          const { metrics: m } = sequenceMetrics(width, seqLen, charPerPx, fontSize);
          const rowEnd = (bases: number) => baseX(m, bases) + 3 * m.charWidth + 8;
          expect(rowEnd(m.basesPerRow)).toBeLessThanOrEqual(width + 1e-6);
          expect(rowEnd(m.basesPerRow + GROUP)).toBeGreaterThan(width);
        }
      }
    }
  });

  it("holds the text size when the pane narrows, and shortens the rows instead", () => {
    const charPerPx = 0.6;
    const wide = sequenceMetrics(1400, 6463, charPerPx, 15);
    const narrow = sequenceMetrics(700, 6463, charPerPx, 15);
    expect(narrow.fontSize).toBe(wide.fontSize);
    expect(narrow.metrics.charWidth).toBe(wide.metrics.charWidth);
    expect(narrow.metrics.basesPerRow).toBeLessThan(wide.metrics.basesPerRow);
    // Even a pane too narrow for ten bases keeps the text readable.
    expect(sequenceMetrics(120, 6463, charPerPx, 15).fontSize).toBe(15);
    expect(sequenceMetrics(120, 6463, charPerPx, 15).metrics.basesPerRow).toBe(GROUP);
  });

  it("fits more bases on a row with smaller text", () => {
    const charPerPx = 0.6;
    const bases = (fontSize: number) => sequenceMetrics(2000, 6463, charPerPx, fontSize).metrics.basesPerRow;
    expect(bases(8)).toBeGreaterThan(bases(11));
    expect(bases(11)).toBeGreaterThan(bases(15));
    expect(bases(15)).toBeGreaterThan(bases(20));
    expect(bases(20)).toBeGreaterThan(bases(24));
  });

  it("grows the strands with the text size", () => {
    expect(rowGeometry(true, 13).strandHeight).toBe(18);
    expect(rowGeometry(true, 24).strandHeight).toBeGreaterThan(30);
    expect(rowGeometry(true, 24).bottomBaseline).toBeGreaterThan(rowGeometry(true, 13).bottomBaseline);
  });
});

describe("rows", () => {
  it("covers the whole sequence and splits a feature across rows", () => {
    const rows = buildRows([feature([[95, 130]])], 250, "linear", 100, { showComplement: true, directional: isDirectional });
    expect(rows.map((r) => [r.start, r.end])).toEqual([[0, 100], [100, 200], [200, 250]]);
    expect(rows[0].pieces[0]).toMatchObject({ start: 95, end: 100, head: "none", startsHere: true, endsHere: false });
    expect(rows[1].pieces[0]).toMatchObject({ start: 100, end: 130, head: "end", endsHere: true });
    expect(rows[2].pieces).toHaveLength(0);
    expect(rowAtY(rows, rows[1].top + 1)).toBe(1);
  });

  it("puts the arrowhead on the right piece of an origin-wrapping feature", () => {
    const fwd = buildRows([feature([[240, 250], [0, 5]])], 250, "circular", 100, { showComplement: false, directional: isDirectional });
    expect(fwd[0].pieces[0]).toMatchObject({ start: 0, end: 5, head: "end" });
    expect(fwd[2].pieces[0]).toMatchObject({ start: 240, end: 250, head: "none" });

    const rev = buildRows([feature([[0, 5], [240, 250]], "reverse")], 250, "circular", 100, { showComplement: false, directional: isDirectional });
    expect(rev[0].pieces[0].head).toBe("none");
    expect(rev[2].pieces[0].head).toBe("start");
  });
});

describe("selection helpers", () => {
  it("handles a feature that wraps the origin", () => {
    const f = feature([[240, 250], [0, 5]]);
    expect(featureArcs(f, 250)).toEqual([{ start: 240, end: 255, head: true }]);
    const sel = featureSelection(f, 250);
    expect(sel).toEqual({ start: 240, end: 5 });
    expect(selectionLength(sel, 250)).toBe(15);
    expect(selectedBases({ start: 3, end: 1 }, "ABCDE")).toBe("DEA");
  });
});

describe("strips (ORFs)", () => {
  it("puts overlapping strips in separate lanes below the features and splits wrapping ones", () => {
    const rows = buildRows([feature([[0, 50]])], 250, "circular", 100, {
      showComplement: true,
      directional: isDirectional,
      strips: [{ start: 10, end: 90 }, { start: 40, end: 60 }, { start: 230, end: 270 }],
    });
    expect(rows[0].strips.map((s) => [s.index, s.start, s.end, s.lane])).toEqual([
      [0, 10, 90, 0],
      [1, 40, 60, 1],
      [2, 0, 20, 1], // overlaps strip 0 at 10–20, shares a lane with strip 1
    ]);
    expect(rows[2].strips).toEqual([{ index: 2, start: 230, end: 250, lane: 0 }]);
    expect(rows[1].strips).toHaveLength(0);
    expect(rows[0].stripsTop).toBeGreaterThan(rows[1].height - 20);
  });
});

describe("primers in a row", () => {
  const rowsWith = (primers: { start: number; end: number; tail: number; strand: "forward" | "reverse" }[]) =>
    buildRows([feature([[0, 50]])], 250, "circular", 100, {
      showComplement: true,
      directional: isDirectional,
      primers,
      charWidth: 8,
    });

  it("forward primers go above the strands, reverse ones between the strands and the features", () => {
    const rows = rowsWith([
      { start: 10, end: 30, tail: 6, strand: "forward" },
      { start: 50, end: 70, tail: 4, strand: "reverse" },
    ]);
    expect(rows[0].topPrimerPieces.map((p) => p.index)).toEqual([0]);
    expect(rows[0].primerPieces.map((p) => p.index)).toEqual([1]);
    // The forward primer takes room above; the reverse one pushes the features down.
    expect(rows[0].aboveHeight).toBe(rows[0].sitesHeight + rows[0].primerLaneHeight);
    expect(rows[0].lanesShift).toBeGreaterThanOrEqual(rows[0].primerLaneHeight);
    expect(rows[0].primerTailOffset).toBeGreaterThan(0);
    // A row with no primers keeps its old layout.
    expect(rows[1].topPrimersHeight).toBe(0);
    expect(rows[1].lanesShift).toBe(0);
  });

  it("a primer's drawn range covers its 5′ tail, and lanes stack within each strand", () => {
    const rows = rowsWith([
      { start: 10, end: 30, tail: 6, strand: "forward" },
      { start: 20, end: 40, tail: 0, strand: "forward" },
      { start: 60, end: 80, tail: 5, strand: "reverse" },
    ]);
    // The tail is part of what is drawn: primer 0 starts at 10 − 6.
    expect(rows[0].topPrimerPieces).toEqual([
      { index: 0, start: 4, end: 30, lane: 0 },
      { index: 1, start: 20, end: 40, lane: 1 },
    ]);
    // The reverse primer's tail hangs off its end, and it is lane 0 of its own side.
    expect(rows[0].primerPieces).toEqual([{ index: 2, start: 60, end: 85, lane: 0 }]);
  });
});

describe("a first row that leaves room for an overhang", () => {
  it("holds fewer bases, so the rows after it start where the columns say", () => {
    const rows = buildRows([], 250, "linear", 100, { showComplement: true, directional: isDirectional, lead: 4 });
    expect(rows.map((r) => [r.start, r.end, r.lead])).toEqual([[0, 96, 4], [96, 196, 0], [196, 250, 0]]);
  });
});
