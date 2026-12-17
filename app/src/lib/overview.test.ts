import { describe, expect, it } from "vitest";
import { OVERVIEW, baseAtX, blockFor, blockPath, laneY, overviewLayout, xOfBase } from "./overview";
import type { Feature } from "../types";

const WIDTH = 900;
const LEN = 6463;

const feature = (spans: [number, number][], strand: "forward" | "reverse" = "forward", kind = "CDS", label = "f"): Feature => ({
  kind,
  label,
  strand,
  qualifiers: [],
  location: { raw: "", spans: spans.map(([start, end]) => ({ start, end, strand, partialStart: false, partialEnd: false })) },
});

describe("positions along the strip", () => {
  it("puts the first base at the left pad and the last at the right", () => {
    expect(xOfBase(WIDTH, LEN, 0)).toBe(OVERVIEW.padX);
    expect(xOfBase(WIDTH, LEN, LEN)).toBeCloseTo(WIDTH - OVERVIEW.padX);
  });

  it("maps a click back to the base under it", () => {
    for (const pos of [0, 1, 1000, 3231, 6462]) {
      expect(baseAtX(WIDTH, LEN, xOfBase(WIDTH, LEN, pos))).toBe(pos);
    }
  });

  it("clamps a click outside the line to the sequence", () => {
    expect(baseAtX(WIDTH, LEN, -40)).toBe(0);
    expect(baseAtX(WIDTH, LEN, WIDTH + 40)).toBe(LEN - 1);
  });
});

describe("blocks", () => {
  it("never draws a feature thinner than a hairline", () => {
    const tiny = blockFor(WIDTH, LEN, 100, 103, "end"); // 3 bp of 6,463
    expect(tiny.width).toBe(OVERVIEW.minWidth);
    expect(tiny.head).toBe("none"); // no room for an arrowhead
  });

  it("points a block the way the feature reads", () => {
    const forward = blockFor(WIDTH, LEN, 0, 2000, "end");
    const reverse = blockFor(WIDTH, LEN, 0, 2000, "start");
    expect(forward.head).toBe("end");
    expect(blockPath(forward, 0, 8)).toMatch(/^M [\d.]+ 0 H [\d.]+ L [\d.]+ 4 L [\d.]+ 8 H [\d.]+ Z$/);
    expect(blockPath(reverse, 0, 8)).toMatch(/^M [\d.]+ 0 H [\d.]+ L [\d.]+ 4 L [\d.]+ 8 H [\d.]+ Z$/);
    // The point is at the right for a forward feature and at the left for a reverse one.
    const tip = (d: string) => Number(d.split(" ")[6]);
    expect(tip(blockPath(forward, 0, 8))).toBeGreaterThan(tip(blockPath(reverse, 0, 8)));
  });

  it("draws a plain rectangle for a feature with no direction", () => {
    expect(blockPath(blockFor(WIDTH, LEN, 0, 2000, "none"), 2, 8)).toMatch(/^M [\d.]+ 2 H [\d.]+ V 10 H [\d.]+ Z$/);
  });
});

describe("the strip's layout", () => {
  it("stacks overlapping features in lanes and grows the strip to fit them", () => {
    const one = overviewLayout(WIDTH, LEN, [feature([[0, 3000]])]);
    const two = overviewLayout(WIDTH, LEN, [feature([[0, 3000]]), feature([[1000, 4000]])]);
    expect(one.laneCount).toBe(1);
    expect(two.laneCount).toBe(2);
    expect(two.height).toBeGreaterThan(one.height);
    expect(laneY(two, 1)).toBeGreaterThan(laneY(two, 0));
    expect(two.features[1].lane).toBe(1);
  });

  it("keeps the strip thin: features past the last lane share it", () => {
    const many = Array.from({ length: 8 }, (_, i) => feature([[i * 10, 3000 + i * 10]]));
    const layout = overviewLayout(WIDTH, LEN, many);
    expect(layout.laneCount).toBe(OVERVIEW.maxLanes);
    expect(Math.max(...layout.features.map((f) => f.lane))).toBe(OVERVIEW.maxLanes - 1);
    expect(layout.height).toBeLessThan(48); // a strip, not a second map
  });

  it("leaves the source feature out, as the map does", () => {
    const layout = overviewLayout(WIDTH, LEN, [feature([[0, LEN]], "forward", "source"), feature([[10, 500]])]);
    expect(layout.features.map((f) => f.index)).toEqual([1]);
  });

  it("draws a feature across the origin as a piece at each end", () => {
    const layout = overviewLayout(WIDTH, LEN, [
      feature(
        [
          [6000, LEN],
          [0, 200],
        ],
        "forward",
      ),
    ]);
    const blocks = layout.features[0].blocks;
    expect(blocks).toHaveLength(2);
    expect(blocks[0].x).toBeGreaterThan(blocks[1].x); // one at the right end, one at the left
    expect(blocks[1].head).toBe("end"); // the arrow is on the piece that ends it
    expect(blocks[0].head).toBe("none");
  });

  it("numbers the line without running into the length at the end", () => {
    const layout = overviewLayout(WIDTH, LEN, []);
    expect(layout.ticks.length).toBeGreaterThan(3);
    expect(layout.ticks[0].label).toMatch(/^[\d,]+$/);
    for (const t of layout.ticks) {
      expect(t.x).toBeGreaterThan(OVERVIEW.padX);
      expect(t.x).toBeLessThan(WIDTH - OVERVIEW.padX - 40);
      expect(t.x).toBeCloseTo(xOfBase(WIDTH, LEN, t.pos));
    }
  });

  it("puts the primers under the sequence's own line", () => {
    const layout = overviewLayout(WIDTH, LEN, [feature([[0, 3000]])]);
    expect(laneY(layout, 0)).toBeLessThan(layout.backboneY);
    expect(layout.primersY).toBeGreaterThan(layout.backboneY);
    expect(layout.axisBaseline).toBeGreaterThan(layout.primersY);
  });
});
