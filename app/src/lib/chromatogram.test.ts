import { describe, expect, it } from "vitest";
import {
  TRACE_ROW,
  baseAt,
  chromatogram,
  oriented,
  peakAt,
  qualityAt,
  qualityBar,
  traceBasesPerRow,
  traceRowHeight,
  visibleBases,
  visibleRows,
} from "./chromatogram";
import type { Trace } from "../types";

/**
 * Five bases, their peaks ten samples apart, each dye quiet except under the
 * base it called — a tidy version of what comes off a machine.
 */
function trace(sequence = "ACGTA"): Trace {
  const total = 60;
  const flat = () => new Array(total).fill(5);
  const channels = { a: flat(), c: flat(), g: flat(), t: flat() };
  const peaks = sequence.split("").map((_, i) => 10 + i * 10);
  sequence.split("").forEach((base, i) => {
    const data = channels[base.toLowerCase() as "a" | "c" | "g" | "t"];
    data[peaks[i]] = 1000;
    data[peaks[i] - 1] = 400;
    data[peaks[i] + 1] = 400;
  });
  return {
    name: "well-A1",
    sequence,
    quality: [60, 40, 20, 10, 0],
    peaks,
    channels,
  };
}

describe("reading a trace in the direction it was placed", () => {
  it("reads it as it is when it came off the top strand", () => {
    const o = oriented(trace(), false);
    expect([0, 1, 2, 3, 4].map((i) => baseAt(o, i)).join("")).toBe("ACGTA");
    expect(peakAt(o, 0)).toBe(10);
    expect(qualityAt(o, 0)).toBe(60);
  });

  it("turns it over when it came off the bottom strand", () => {
    const o = oriented(trace(), true);
    // ACGTA turned over reads TACGT, and the last base is drawn first.
    expect([0, 1, 2, 3, 4].map((i) => baseAt(o, i)).join("")).toBe("TACGT");
    expect(qualityAt(o, 0)).toBe(0);
    // Its peak is the same distance from the other end of the samples.
    expect(peakAt(o, 0)).toBe(59 - 50);
    expect(peakAt(o, 4)).toBe(59 - 10);
  });
});

describe("laying out the lines", () => {
  const o = oriented(trace(), false);

  it("puts each base in the middle of its own slice", () => {
    const layout = chromatogram(o, 0, 5, 20, 100);
    expect(layout.width).toBe(100);
    expect(layout.bases.map((b) => b.x)).toEqual([10, 30, 50, 70, 90]);
    expect(layout.bases.map((b) => b.base).join("")).toBe("ACGTA");
  });

  it("draws one line per dye, scaled to the tallest peak in view", () => {
    const layout = chromatogram(o, 0, 5, 20, 100);
    expect(layout.paths.map((p) => p.channel)).toEqual(["A", "C", "G", "T"]);
    expect(layout.scale).toBe(1000);
    // The tallest reading touches the top of the strip; nothing goes above it.
    const ys = layout.paths.flatMap((p) => [...p.d.matchAll(/,(-?[\d.]+)/g)].map((m) => Number(m[1])));
    expect(Math.min(...ys)).toBe(0);
    expect(Math.max(...ys)).toBeLessThanOrEqual(100);
  });

  it("puts a peak at its base's own position", () => {
    const layout = chromatogram(o, 0, 5, 20, 100);
    const a = layout.paths.find((p) => p.channel === "A")!;
    const points = [...a.d.matchAll(/([\d.]+),([\d.]+)/g)].map((m) => [Number(m[1]), Number(m[2])]);
    const top = points.find(([, y]) => y === 0)!;
    expect(top[0]).toBeCloseTo(10, 1); // the first base's centre
  });

  it("swaps the dyes over for a read off the bottom strand", () => {
    const layout = chromatogram(oriented(trace(), true), 0, 5, 20, 100);
    // The last base called was A, which reads as T the other way round, so
    // the T line is the one that peaks first.
    const t = layout.paths.find((p) => p.channel === "T")!;
    const first = [...t.d.matchAll(/([\d.]+),([\d.]+)/g)].map((m) => [Number(m[1]), Number(m[2])]);
    expect(first.find(([, y]) => y === 0)![0]).toBeCloseTo(10, 1);
  });

  it("draws only the stretch asked for", () => {
    const layout = chromatogram(o, 2, 4, 20, 100);
    expect(layout.bases.map((b) => b.index)).toEqual([2, 3]);
    expect(layout.bases[0].x).toBe(10); // measured from the left of this stretch
    expect(layout.width).toBe(40);
  });

  it("does not run off the end of a read", () => {
    const layout = chromatogram(o, 3, 99, 20, 100);
    expect(layout.to).toBe(5);
    expect(layout.bases).toHaveLength(2);
  });

  it("copes with a trace that has no samples in it", () => {
    const bare = { ...trace(), channels: { a: [], c: [], g: [], t: [] } };
    const layout = chromatogram(oriented(bare, false), 0, 5, 20, 100);
    expect(layout.paths).toEqual([]);
    expect(layout.bases).toHaveLength(5);
  });
});

describe("the rest of the strip", () => {
  it("draws a quality bar in proportion, up to a point", () => {
    expect(qualityBar(0)).toBe(0);
    expect(qualityBar(25)).toBeCloseTo(7);
    expect(qualityBar(50)).toBeCloseTo(14);
    expect(qualityBar(93)).toBeCloseTo(14); // no taller than the room for it
  });

  it("works out what is on screen, with a little either side", () => {
    expect(visibleBases(0, 400, 20, 500)).toEqual([0, 40]);
    expect(visibleBases(2000, 400, 20, 500)).toEqual([80, 140]);
    // Never past the ends of the read.
    expect(visibleBases(9800, 400, 20, 500)).toEqual([470, 500]);
  });
});

describe("wrapping a read into rows", () => {
  it("fits whole tens across the pane", () => {
    // 900 px wide, less the gutter and the right margin, at 16 px a base.
    expect(traceBasesPerRow(900, 16)).toBe(50);
    expect(traceBasesPerRow(900, 36)).toBe(20);
    expect(traceBasesPerRow(900, 6)).toBe(130);
  });

  it("keeps a row readable however narrow the pane is", () => {
    expect(traceBasesPerRow(200, 36)).toBe(10);
    expect(traceBasesPerRow(60, 16)).toBe(10);
  });

  it("leaves room over the lines only when there is a sequence to show", () => {
    const alone = traceRowHeight(0, false);
    const placed = traceRowHeight(2, true);
    expect(placed).toBeGreaterThan(alone);
    // Two lanes of features, plus the row of sequence bases over the calls.
    expect(placed - alone).toBe(2 * TRACE_ROW.featureLane + 16);
  });

  it("draws the rows on screen and one either side", () => {
    expect(visibleRows(0, 600, 150, 40)).toEqual([0, 5]);
    expect(visibleRows(1500, 600, 150, 40)).toEqual([9, 15]);
    expect(visibleRows(5900, 600, 150, 40)).toEqual([38, 40]); // never past the last row
  });
});
