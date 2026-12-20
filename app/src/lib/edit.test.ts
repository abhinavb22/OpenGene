import { describe, expect, it } from "vitest";
import type { Feature, Primer, SeqRecord } from "../types";
import {
  cleanBases,
  deleteKey,
  deleteSelection,
  extendFeature,
  insertSeq,
  insertionFeature,
  nextInsertionName,
  rangesAfter,
  replaceSelection,
} from "./edit";

function feature(start: number, end: number): Feature {
  return {
    kind: "misc_feature",
    label: "f",
    strand: "forward",
    qualifiers: [],
    location: { raw: "", spans: [{ start, end, strand: "forward", partialStart: false, partialEnd: false }] },
  };
}

function primer(name: string, start: number, end: number): Primer {
  return { name, sequence: "ACGT", start, end, strand: "forward" };
}

function record(sequence: string, extra: Partial<SeqRecord> = {}): SeqRecord {
  return {
    name: "r",
    definition: null,
    accession: null,
    molecule: null,
    topology: "linear",
    sequence,
    features: [],
    primers: [],
    ...extra,
  };
}

const span = (f: Feature) => [f.location.spans[0].start, f.location.spans[0].end];

describe("cleanBases", () => {
  it("drops spaces and numbers and upper-cases", () => {
    expect(cleanBases(" 1 acgt nn\n61 gg")).toEqual({ bases: "ACGTNNGG" });
  });
  it("refuses other letters", () => {
    expect(cleanBases("ACGXZ")).toHaveProperty("error");
    expect(cleanBases("  ")).toHaveProperty("error");
  });
});

describe("insertSeq", () => {
  it("inserts and moves features after it, grows those around it", () => {
    const r = record("AAAACCCC", { features: [feature(0, 2), feature(1, 6), feature(5, 8)] });
    const out = insertSeq(r, 4, "GG");
    expect(out.record.sequence).toBe("AAAAGGCCCC");
    expect(out.record.features.map(span)).toEqual([[0, 2], [1, 8], [7, 10]]);
    expect(out.caret).toBe(6);
  });
  it("keeps the sequence's case", () => {
    expect(insertSeq(record("aaaa"), 2, "GC").record.sequence).toBe("aagcaa");
  });
  it("moves primers outside it and drops ones it lands inside", () => {
    const r = record("AAAACCCCGGGG", { primers: [primer("a", 0, 3), primer("b", 2, 6), primer("c", 6, 10)] });
    const out = insertSeq(r, 4, "T");
    expect(out.record.primers.map((p) => [p.name, p.start, p.end])).toEqual([["a", 0, 3], ["c", 7, 11]]);
    expect(out.droppedPrimers).toEqual(["b"]);
  });
  it("drops a primer across the origin when inserting into its wrapped part", () => {
    const r = record("AAAACCCC", { topology: "circular", primers: [primer("w", 6, 10)] });
    expect(insertSeq(r, 1, "T").droppedPrimers).toEqual(["w"]);
    expect(insertSeq(r, 4, "T").record.primers[0]).toMatchObject({ start: 7, end: 11 });
  });
});

describe("deletion", () => {
  it("shrinks, moves and removes features", () => {
    const r = record("AAAACCCCGG", { features: [feature(0, 3), feature(2, 6), feature(4, 6), feature(7, 10)] });
    const out = deleteSelection(r, { start: 3, end: 6 })!;
    expect(out.record.sequence).toBe("AAACCGG");
    expect(out.record.features.map(span)).toEqual([[0, 3], [2, 3], [4, 7]]);
    expect(out.caret).toBe(3);
  });
  it("drops primers the deletion touches", () => {
    const r = record("AAAACCCCGG", { primers: [primer("a", 0, 3), primer("b", 5, 8)] });
    const out = deleteSelection(r, { start: 6, end: 7 })!;
    expect(out.droppedPrimers).toEqual(["b"]);
    expect(out.record.primers).toHaveLength(1);
  });
  it("deletes a selection across the origin in two pieces", () => {
    const r = record("ACGTTGCA", { topology: "circular" });
    const out = deleteSelection(r, { start: 6, end: 2 })!;
    expect(out.record.sequence).toBe("GTTG");
    expect(out.caret).toBe(4);
  });
  it("backspace and delete take one base beside the caret", () => {
    const r = record("ACGT");
    expect(deleteKey(r, { start: 2, end: 2 }, false)!.record.sequence).toBe("AGT");
    expect(deleteKey(r, { start: 2, end: 2 }, true)!.record.sequence).toBe("ACT");
    expect(deleteKey(r, { start: 0, end: 0 }, false)).toBeNull();
    expect(deleteKey(r, { start: 4, end: 4 }, true)).toBeNull();
  });
});

describe("replaceSelection", () => {
  it("replaces the selected bases", () => {
    const out = replaceSelection(record("AAAACCCC"), { start: 2, end: 6 }, "G");
    expect(out.record.sequence).toBe("AAGCC");
    expect(out.caret).toBe(3);
  });
});

describe("rangesAfter", () => {
  it("adds inserted bases and moves earlier ranges along", () => {
    const ranges = rangesAfter([{ start: 2, end: 4 }], [{ kind: "insert", at: 0, n: 3 }]);
    expect(ranges).toEqual([{ start: 0, end: 3 }, { start: 5, end: 7 }]);
  });
  it("merges a run typed one base at a time", () => {
    let ranges = rangesAfter([], [{ kind: "insert", at: 5, n: 1 }]);
    ranges = rangesAfter(ranges, [{ kind: "insert", at: 6, n: 1 }]);
    expect(ranges).toEqual([{ start: 5, end: 7 }]);
  });
  it("shrinks and drops ranges a deletion covers", () => {
    const ranges = rangesAfter([{ start: 2, end: 6 }, { start: 8, end: 9 }], [{ kind: "delete", start: 4, end: 9 }]);
    expect(ranges).toEqual([{ start: 2, end: 4 }]);
  });
});

describe("insertion features", () => {
  it("numbers on from the highest Insertion-N", () => {
    const f = (label: string) => ({ ...insertionFeature(label, 0, 1) });
    expect(nextInsertionName([])).toBe("Insertion-1");
    expect(nextInsertionName([f("Insertion-1"), f("Insertion-4"), f("GFP")])).toBe("Insertion-5");
  });
  it("extends a feature's last piece", () => {
    const r = record("ACGTACGT", { features: [insertionFeature("Insertion-1", 2, 3)] });
    expect(extendFeature(r, 0, 5).features[0].location.spans[0]).toMatchObject({ start: 2, end: 5 });
  });
});
