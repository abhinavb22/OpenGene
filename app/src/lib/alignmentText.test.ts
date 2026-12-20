import { describe, expect, it } from "vitest";
import { alignmentBlocks, alignmentColumns, differenceStops } from "./alignmentText";
import type { Alignment } from "../types";

function alignment(partial: Partial<Alignment>): Alignment {
  return {
    start: 0,
    end: 0,
    strand: "forward",
    readStart: 0,
    readEnd: 0,
    matches: 0,
    mismatches: 0,
    gaps: 0,
    score: 0,
    ops: [],
    ...partial,
  };
}

describe("alignmentColumns", () => {
  it("marks matches with | and mismatches with #", () => {
    const cols = alignmentColumns("AACGTTGCA", "CGATG", alignment({ start: 2, ops: [{ kind: "match", len: 5 }] }));
    expect(cols.top).toBe("CGTTG");
    expect(cols.middle).toBe("||#||");
    expect(cols.bottom).toBe("CGATG");
    expect(cols.topPos).toEqual([3, 4, 5, 6, 7]);
  });

  it("puts - on the side that is missing bases", () => {
    const ops = [
      { kind: "match" as const, len: 2 },
      { kind: "insert" as const, len: 1 },
      { kind: "match" as const, len: 2 },
      { kind: "delete" as const, len: 2 },
      { kind: "match" as const, len: 1 },
    ];
    const cols = alignmentColumns("ACGTCAG", "ACTGTG", alignment({ ops }));
    expect(cols.top).toBe("AC-GTCAG");
    expect(cols.middle).toBe("|| ||  |");
    expect(cols.bottom).toBe("ACTGT--G");
    expect(cols.bottomPos).toEqual([1, 2, 3, 4, 5, 0, 0, 6]);
  });

  it("turns a reverse read over but counts it in its file's direction", () => {
    // The read is the bottom strand of ACGTA.
    const cols = alignmentColumns("ACGTA", "TACGT", alignment({ strand: "reverse", ops: [{ kind: "match", len: 5 }] }));
    expect(cols.bottom).toBe("ACGTA");
    expect(cols.middle).toBe("|||||");
    expect(cols.bottomPos).toEqual([5, 4, 3, 2, 1]);
  });

  it("wraps across the origin of a circular sequence", () => {
    const cols = alignmentColumns("GTTACCA", "CAGT", alignment({ start: 5, ops: [{ kind: "match", len: 4 }] }));
    expect(cols.top).toBe("CAGT");
    expect(cols.topPos).toEqual([6, 7, 1, 2]);
  });
});

describe("alignmentBlocks", () => {
  it("cuts lines and gives the positions at each end, skipping gaps", () => {
    const cols = alignmentColumns(
      "ACGTCAG",
      "ACTGTG",
      alignment({
        ops: [
          { kind: "match", len: 2 },
          { kind: "insert", len: 1 },
          { kind: "match", len: 2 },
          { kind: "delete", len: 2 },
          { kind: "match", len: 1 },
        ],
      }),
    );
    const blocks = alignmentBlocks(cols, 3);
    expect(blocks.map((b) => b.top)).toEqual(["AC-", "GTC", "AG"]);
    expect(blocks[0]).toMatchObject({ topFrom: 1, topTo: 2, bottomFrom: 1, bottomTo: 3 });
    expect(blocks[2]).toMatchObject({ topFrom: 6, topTo: 7, bottomFrom: 6, bottomTo: 6 });
  });
});

describe("differenceStops", () => {
  it("finds each run that is not a match: mismatches, insertions and deletions alike", () => {
    expect(differenceStops("|||#||  |||#")).toEqual([
      { from: 3, to: 4 },
      { from: 6, to: 8 },
      { from: 11, to: 12 },
    ]);
  });

  it("joins neighbours into one stop, and has none for a perfect match", () => {
    expect(differenceStops("||# #||")).toEqual([{ from: 2, to: 5 }]);
    expect(differenceStops("||||")).toEqual([]);
    expect(differenceStops("")).toEqual([]);
  });
});
