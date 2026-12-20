import { describe, expect, it } from "vitest";
import { findHits } from "./search";

const filler = "ACGTTGCA".repeat(20);

describe("findHits", () => {
  it("finds an exact copy on the top strand", () => {
    const seq = filler + "GGATCCTAGCTAGGATC" + filler;
    const hits = findHits(seq, "GGATCCTAGCTAGGATC", false, true);
    expect(hits).toHaveLength(1);
    expect(hits[0]).toMatchObject({ start: 160, end: 177, strand: 1, edits: 0 });
  });
  it("finds the reverse strand", () => {
    const hits = findHits(filler + "GATCCTAGCTAGGATCC" + filler, "GGATCCTAGCTAGGATC", false, true);
    expect(hits.map((h) => h.strand)).toContain(-1);
  });
  it("catches a near miss and reports the mismatch", () => {
    const seq = filler + "GGATCCTAGCTAGGATC" + filler;
    const query = "GGATCCTAGGTAGGATC"; // C→G at offset 9
    expect(findHits(seq, query, false, true)).toHaveLength(0);
    const hits = findHits(seq, query, false, false);
    expect(hits).toHaveLength(1);
    expect(hits[0].mismatches).toEqual([160 + 9]);
    expect(hits[0].identity).toBeCloseTo(16 / 17);
  });
  it("finds a hit across the origin of a circular sequence", () => {
    const seq = "CTAGGATC" + filler + "GGATCCTAG";
    const hits = findHits(seq, "GGATCCTAGCTAGGATC", true, true);
    expect(hits).toHaveLength(1);
    expect(hits[0].end).toBeGreaterThan(seq.length);
    expect(findHits(seq, "GGATCCTAGCTAGGATC", false, true)).toHaveLength(0);
  });
  it("keeps short queries exact", () => {
    expect(findHits(filler + "GGATCC" + filler, "GGATCG", false, false)).toHaveLength(0);
  });
});
