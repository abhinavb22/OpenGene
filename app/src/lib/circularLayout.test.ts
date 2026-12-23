import { describe, expect, it } from "vitest";
import { angleAt, angleOf, assignLanes, mapThickness, niceTickStep, placeLabels, polar, positionAtAngle, spreadVertically } from "./circularLayout";

describe("mapThickness", () => {
  it("rises in a straight line from 1 at 100% to double at 1000%", () => {
    expect([1, 5.5, 10].map(mapThickness)).toEqual([1, 1.5, 2]);
  });
});

describe("angles", () => {
  it("puts position 0 at the top and runs clockwise", () => {
    const top = polar(100, 100, 50, angleOf(0, 1000));
    expect(top.x).toBeCloseTo(100);
    expect(top.y).toBeCloseTo(50);
    const right = polar(100, 100, 50, angleOf(250, 1000));
    expect(right.x).toBeCloseTo(150);
    expect(right.y).toBeCloseTo(100);
  });

  it("round-trips a point back to its position", () => {
    for (const pos of [0, 1, 999, 1617, 3231, 6462]) {
      const p = polar(300, 200, 120, angleOf(pos, 6463));
      expect(positionAtAngle(angleAt(300, 200, p), 6463)).toBe(pos);
    }
  });
});

describe("assignLanes", () => {
  it("keeps non-overlapping features on the backbone", () => {
    expect(assignLanes([{ start: 0, end: 100 }, { start: 200, end: 300 }], 1000)).toEqual([0, 0]);
  });

  it("moves an overlapping feature out a ring, longest first", () => {
    expect(assignLanes([{ start: 50, end: 80 }, { start: 0, end: 500 }], 1000)).toEqual([1, 0]);
  });

  it("sees overlaps across the origin", () => {
    // 900…1100 wraps to 0…100 and so overlaps 50…60.
    expect(assignLanes([{ start: 900, end: 1100 }, { start: 50, end: 60 }], 1000)).toEqual([0, 1]);
  });
});

describe("labels", () => {
  it("spreads crowded labels so none overlap and stays within bounds", () => {
    const ys = spreadVertically(
      [1, 2, 3, 4, 5].map((id) => ({ id, y: 100 })),
      16,
      0,
      1000,
    );
    const sorted = [...ys.values()].sort((a, b) => a - b);
    for (let i = 1; i < sorted.length; i++) expect(sorted[i] - sorted[i - 1]).toBeGreaterThanOrEqual(16 - 1e-9);
    // Centred on the ideal position.
    expect((sorted[0] + sorted[4]) / 2).toBeCloseTo(100);
  });

  it("clamps groups that would run off the top", () => {
    const ys = spreadVertically([1, 2, 3].map((id) => ({ id, y: 0 })), 16, 10, 500);
    expect(Math.min(...ys.values())).toBeGreaterThanOrEqual(10 + 8 - 1e-9);
  });

  it("puts labels on the side of the circle their feature is on", () => {
    const placed = placeLabels(
      [
        { id: 0, angle: Math.PI / 2, anchorRadius: 100 },
        { id: 1, angle: (3 * Math.PI) / 2, anchorRadius: 100 },
      ],
      200, 200, 130, 16, 0, 400,
    );
    expect(placed.find((l) => l.id === 0)!.side).toBe("right");
    expect(placed.find((l) => l.id === 1)!.side).toBe("left");
    expect(placed.find((l) => l.id === 0)!.x).toBeGreaterThan(200 + 130);
  });
});

it("chooses round tick spacing", () => {
  expect(niceTickStep(6463)).toBe(1000);
  expect(niceTickStep(2686)).toBe(500);
  expect(niceTickStep(48502)).toBe(5000);
});

import { textArcPath } from "./circularLayout";

describe("curved label paths", () => {
  const start = (d: string) => d.split(" ").slice(1, 3).map(Number);
  it("moves the baseline inwards on the upper half so text centres on the band", () => {
    // Arc across the top (11 o'clock to 1 o'clock), centre (0,0), radius 100.
    const [, y] = start(textArcPath(0, 0, 100, -0.3, 0.3, 4));
    expect(Math.hypot(...start(textArcPath(0, 0, 100, -0.3, 0.3, 4)))).toBeCloseTo(96, 1);
    expect(y).toBeLessThan(0);
  });
  it("moves it outwards on the lower half, where the path is reversed", () => {
    const d = textArcPath(0, 0, 100, Math.PI - 0.3, Math.PI + 0.3, 4);
    expect(Math.hypot(...start(d))).toBeCloseTo(104, 1);
  });
});

import { placeLabelsAlongArc, visibleHalfAngle, visiblePart } from "./circularLayout";

describe("a zoomed-in map", () => {
  it("finds the part of a feature in view, across the origin too", () => {
    expect(visiblePart(0.1, 3, 0.5)).toEqual({ a0: 0.1, a1: 0.5 });
    expect(visiblePart(1, 2, 0.5)).toBeNull();
    const wrapped = visiblePart(2 * Math.PI - 1, 2 * Math.PI + 0.2, 0.5)!;
    expect(wrapped.a0).toBeCloseTo(2 * Math.PI - 0.5);
    expect(wrapped.a1).toBeCloseTo(2 * Math.PI + 0.2);
  });

  it("knows when the pane cuts the circle off", () => {
    expect(visibleHalfAngle(100, 200, 800, 400)).toBe(Math.PI);
    expect(visibleHalfAngle(1000, 1200, 1000, 800)).toBeCloseTo(Math.asin(0.5));
  });

  it("keeps labels in the pane and apart, and drops those out of view", () => {
    const requests = [...Array(8)].map((_, id) => ({ id, angle: id * 0.02, anchorRadius: 1000 }));
    requests.push({ id: 99, angle: Math.PI, anchorRadius: 1000 });
    const labels = placeLabelsAlongArc(requests, () => 80, 500, 1340, 1030, 16, 1000, 800);
    expect(labels.map((l) => l.id).sort()).toEqual([0, 1, 2, 3, 4, 5, 6, 7]);
    for (const a of labels) {
      expect(a.x).toBeGreaterThanOrEqual(0);
      expect(a.x + 80).toBeLessThanOrEqual(1000);
      for (const b of labels) {
        if (a !== b) expect(Math.abs(a.x - b.x) >= 80 || Math.abs(a.y - b.y) >= 16).toBe(true);
      }
    }
  });
});
