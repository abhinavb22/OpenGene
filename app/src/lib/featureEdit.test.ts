import { describe, expect, it } from "vitest";
import { buildFeature, locationSegments, makeLocation, orderSegments, rangeError, rangeLength, segmentsError, segmentsLength } from "./featureEdit";
import { featureSelection } from "./seq";

describe("makeLocation", () => {
  it("converts a 1-based range to 0-based spans", () => {
    expect(makeLocation(5433, 6293, "forward", 6463)).toMatchObject({
      raw: "5433..6293",
      spans: [{ start: 5432, end: 6293, strand: "forward" }],
    });
    expect(makeLocation(10, 20, "reverse", 100).raw).toBe("complement(10..20)");
    expect(makeLocation(7, 7, "forward", 100).raw).toBe("7");
  });

  it("wraps the origin when start is after end", () => {
    const fwd = makeLocation(6400, 50, "forward", 6463);
    expect(fwd.raw).toBe("join(6400..6463,1..50)");
    expect(fwd.spans.map((s) => [s.start, s.end])).toEqual([[6399, 6463], [0, 50]]);
    const rev = makeLocation(6400, 50, "reverse", 6463);
    expect(rev.raw).toBe("complement(join(6400..6463,1..50))");
    expect(rev.spans.map((s) => [s.start, s.end])).toEqual([[0, 50], [6399, 6463]]);
  });
});

describe("ranges", () => {
  it("validates against the sequence", () => {
    expect(rangeError(1, 100, 100, "linear")).toBeNull();
    expect(rangeError(0, 10, 100, "linear")).toMatch(/start at 1/);
    expect(rangeError(1, 101, 100, "linear")).toMatch(/only 100 bp/);
    expect(rangeError(90, 10, 100, "linear")).toMatch(/linear/);
    expect(rangeError(90, 10, 100, "circular")).toBeNull();
    expect(rangeError(1.5, 10, 100, "linear")).toMatch(/whole numbers/);
  });

  it("measures length, including across the origin", () => {
    expect(rangeLength(5433, 6293, 6463)).toBe(861);
    expect(rangeLength(6400, 50, 6463)).toBe(114);
  });
});

describe("buildFeature", () => {
  const draft = { name: " My CDS ", kind: "CDS", segments: [{ start: 1817, end: 2077 }], strand: "forward" as const, color: "#ff0000", showTranslation: true };

  it("makes a labelled feature that selects its own range", () => {
    const f = buildFeature(draft, 6463);
    expect(f.label).toBe("My CDS");
    expect(f.qualifiers[0]).toEqual({ key: "label", value: "My CDS" });
    expect(f.color).toBe("#ff0000");
    expect(f.showTranslation).toBe(true);
    expect(featureSelection(f, 6463)).toEqual({ start: 1816, end: 2077 });
  });

  it("only keeps the translation option for CDS", () => {
    expect(buildFeature({ ...draft, kind: "promoter" }, 6463).showTranslation).toBeUndefined();
  });

  it("keeps the original's other qualifiers when editing", () => {
    const original = buildFeature(draft, 6463);
    original.qualifiers.push({ key: "note", value: "keep me" });
    const edited = buildFeature({ ...draft, name: "Renamed" }, 6463, original);
    expect(edited.qualifiers).toEqual([
      { key: "label", value: "Renamed" },
      { key: "note", value: "keep me" },
    ]);
  });

  it("joins several segments, listed lowest first, in 5'→3' order", () => {
    const segments = [{ start: 500, end: 600 }, { start: 100, end: 200 }];
    const fwd = buildFeature({ ...draft, segments }, 6463, undefined, "linear");
    expect(fwd.location.raw).toBe("join(100..200,500..600)");
    expect(fwd.location.spans.map((s) => [s.start, s.end])).toEqual([[99, 200], [499, 600]]);
    const rev = buildFeature({ ...draft, segments, strand: "reverse" }, 6463, undefined, "linear");
    expect(rev.location.raw).toBe("complement(join(100..200,500..600))");
    expect(rev.location.spans.map((s) => [s.start, s.end])).toEqual([[499, 600], [99, 200]]);
    expect(locationSegments(rev.location, "reverse", 6463)).toEqual([{ start: 100, end: 200 }, { start: 500, end: 600 }]);
  });
});

describe("segments", () => {
  const draft = { name: "x", kind: "exon", segments: [], strand: "forward" as const, color: "#000", showTranslation: false };
  it("keeps the first segment first on a circle, so a feature can cross the origin", () => {
    const segs = [{ start: 6000, end: 6100 }, { start: 100, end: 200 }, { start: 6300, end: 50 }];
    expect(orderSegments(segs, "circular")).toEqual([segs[0], segs[2], segs[1]]);
    expect(orderSegments(segs.slice(0, 2), "linear")).toEqual([segs[1], segs[0]]);
  });

  it("reads a wrapped piece back as one segment", () => {
    const loc = buildFeature({ ...draft, segments: [{ start: 6000, end: 6100 }, { start: 6400, end: 50 }] }, 6463).location;
    expect(loc.raw).toBe("join(6000..6100,6400..6463,1..50)");
    expect(locationSegments(loc, "forward", 6463)).toEqual([{ start: 6000, end: 6100 }, { start: 6400, end: 50 }]);
  });

  it("rejects overlaps and reports which segment is wrong", () => {
    expect(segmentsError([{ start: 1, end: 10 }, { start: 10, end: 20 }], 100, "linear")).toMatch(/overlap/);
    expect(segmentsError([{ start: 1, end: 10 }, { start: 11, end: 200 }], 100, "linear")).toMatch(/^Segment 2: .*only 100/);
    expect(segmentsError([{ start: 1, end: 10 }, { start: 11, end: 20 }], 100, "linear")).toBeNull();
    expect(segmentsLength([{ start: 1, end: 10 }, { start: 95, end: 5 }], 100)).toBe(21);
  });
});
