import { describe, expect, it } from "vitest";
import {
  alignmentSummary,
  featureRuns,
  baseAt,
  fileIndex,
  identity,
  isMismatch,
  mapAlignment,
  orientedBase,
  orientedQuality,
  placeText,
  placeTrace,
  traceFeature,
  traceProblem,
  withTrace,
  withoutTrace,
} from "./trace";
import type { Alignment, Op, SeqRecord, Trace } from "../types";

const record = (sequence: string, topology: "linear" | "circular" = "circular"): SeqRecord => ({
  name: "pTest",
  definition: null,
  accession: null,
  molecule: "DNA",
  topology,
  sequence,
  features: [],
  primers: [],
});

const trace = (sequence: string): Trace => ({
  name: "well-A1",
  sequence,
  quality: sequence.split("").map((_, i) => 10 + i),
  peaks: sequence.split("").map((_, i) => i * 12),
  channels: { a: [1, 2], c: [3, 4], g: [5, 6], t: [7, 8] },
});

const alignment = (ops: Op[], over: Partial<Alignment> = {}): Alignment => {
  const refLen = ops.reduce((n, o) => n + (o.kind === "insert" ? 0 : o.len), 0);
  const readLen = ops.reduce((n, o) => n + (o.kind === "delete" ? 0 : o.len), 0);
  return {
    start: 10,
    end: 10 + refLen,
    strand: "forward",
    readStart: 0,
    readEnd: readLen,
    matches: refLen,
    mismatches: 0,
    gaps: 0,
    score: refLen * 2,
    ops,
    ...over,
  };
};

const placed = (t: Trace, a: Alignment) => placeTrace(t, a, "/reads/well-A1.ab1");

describe("walking an alignment", () => {
  it("lines each base of the read up with the base under it", () => {
    const map = mapAlignment(alignment([{ kind: "match", len: 5 }]));
    expect(Array.from(map.readAtRef)).toEqual([0, 1, 2, 3, 4]);
    expect(Array.from(map.refAtRead)).toEqual([10, 11, 12, 13, 14]);
  });

  it("leaves a hole where the sequence has a base the read does not", () => {
    const map = mapAlignment(
      alignment([
        { kind: "match", len: 3 },
        { kind: "delete", len: 1 },
        { kind: "match", len: 3 },
      ]),
    );
    expect(Array.from(map.readAtRef)).toEqual([0, 1, 2, -1, 3, 4, 5]);
    expect(Array.from(map.refAtRead)).toEqual([10, 11, 12, 14, 15, 16]);
  });

  it("marks a base of the read with nothing under it", () => {
    const map = mapAlignment(
      alignment([
        { kind: "match", len: 3 },
        { kind: "insert", len: 1 },
        { kind: "match", len: 3 },
      ]),
    );
    expect(Array.from(map.refAtRead)).toEqual([10, 11, 12, -1, 13, 14, 15]);
    expect(Array.from(map.readAtRef)).toEqual([0, 1, 2, 4, 5, 6]);
  });
});

describe("a read that came off the bottom strand", () => {
  const aligned = placed(trace("AAACG"), alignment([{ kind: "match", len: 5 }], { strand: "reverse" }));

  it("reads along the top strand, turned over", () => {
    // AAACG read backwards and complemented is CGTTT.
    expect([0, 1, 2, 3, 4].map((i) => orientedBase(aligned, i)).join("")).toBe("CGTTT");
  });

  it("still points at the right base of the file", () => {
    expect(fileIndex(aligned, 0)).toBe(4);
    expect(orientedQuality(aligned, 0)).toBe(14); // the last base's score
    expect(orientedQuality(aligned, 4)).toBe(10);
  });
});

describe("comparing a read with the sequence", () => {
  const seq = record("GGGGGGGGGGACGTACGTAC");
  const aligned = placed(trace("ACGTT"), alignment([{ kind: "match", len: 5 }]));

  it("finds the base that disagrees", () => {
    const map = mapAlignment(aligned.alignment);
    const wrong = [0, 1, 2, 3, 4].filter((i) => isMismatch(seq, aligned, 10 + i, map.readAtRef[i]));
    expect(wrong).toEqual([4]); // the read says T where the sequence says A
  });

  it("counts nothing where the read skips a base", () => {
    expect(isMismatch(seq, aligned, 12, -1)).toBe(false);
  });

  it("reads round the origin of a plasmid", () => {
    expect(baseAt(seq, 0)).toBe("G");
    expect(baseAt(seq, 20)).toBe("G"); // one lap on
    expect(baseAt(seq, 30)).toBe("A");
  });
});

describe("what a placement says", () => {
  it("gives the size, how much matched and what did not", () => {
    const a = alignment([{ kind: "match", len: 500 }], { matches: 494, mismatches: 4, gaps: 2 });
    expect(identity(a)).toBeCloseTo(0.988, 3);
    expect(alignmentSummary(a)).toBe("500 bp, 98.8% matching, 4 mismatches, 2 gaps");
  });

  it("does not mention mismatches when there are none", () => {
    expect(alignmentSummary(alignment([{ kind: "match", len: 20 }]))).toBe("20 bp, 100.0% matching");
  });

  it("writes where it sits the way people count bases", () => {
    expect(placeText(alignment([{ kind: "match", len: 90 }]), 3000)).toBe("11–100 →");
    const wrapped = alignment([{ kind: "match", len: 200 }], { start: 2900, end: 3100, strand: "reverse" });
    expect(placeText(wrapped, 3000)).toBe("2901–100 ←");
  });
});

describe("putting a trace on a sequence", () => {
  const seq = record("ACGT".repeat(50));
  const aligned = placed(trace("ACGTACGTAC"), alignment([{ kind: "match", len: 10 }], { mismatches: 1, matches: 9 }));

  it("keeps the trace and marks where it sits", () => {
    const next = withTrace(seq, aligned);
    expect(next.traces).toHaveLength(1);
    expect(next.features).toHaveLength(1);
    const [mark] = next.features;
    expect(mark.kind).toBe("misc_feature");
    expect(mark.label).toBe("well-A1");
    expect(mark.location.spans[0]).toMatchObject({ start: 10, end: 20 });
    expect(mark.qualifiers.find((q) => q.key === "note")?.value).toContain("Sanger trace:");
    // The file it came from is written down, since the chromatogram itself cannot be.
    expect(mark.qualifiers.find((q) => q.key === "trace_file")?.value).toBe("/reads/well-A1.ab1");
    expect(seq.traces).toBeUndefined(); // the record it was given is left alone
  });

  it("can add it without marking the sequence", () => {
    const next = withTrace(seq, aligned, { mark: false });
    expect(next.traces).toHaveLength(1);
    expect(next.features).toHaveLength(0);
  });

  it("writes a read that crossed the origin as a join", () => {
    const wrapped = placed(trace("ACGTACGTAC"), alignment([{ kind: "match", len: 10 }], { start: 195, end: 205 }));
    const mark = traceFeature(wrapped, 200);
    expect(mark.location.raw).toBe("join(196..200,1..5)");
  });

  it("takes the trace and its mark off again", () => {
    const next = withoutTrace(withTrace(seq, aligned), aligned.id);
    expect(next.traces).toHaveLength(0);
    expect(next.features).toHaveLength(0);
  });

  it("leaves other features alone when it does", () => {
    const other = traceFeature(placed(trace("TTTT"), alignment([{ kind: "match", len: 4 }], { start: 80 })), 200);
    const withBoth = { ...withTrace(seq, aligned), features: [other, ...withTrace(seq, aligned).features] };
    const next = withoutTrace(withBoth, aligned.id);
    expect(next.features).toEqual([other]);
  });
});

describe("what stops a trace being added", () => {
  const seq = record("ACGT".repeat(50));
  const aligned = placed(trace("ACGTACGTAC"), alignment([{ kind: "match", len: 10 }]));

  it("asks for a sequence and a trace first", () => {
    expect(traceProblem(null, trace("ACGT"))).toMatch(/Open a sequence/);
    expect(traceProblem(seq, null)).toMatch(/Choose a trace/);
    expect(traceProblem(seq, trace(""))).toMatch(/no bases/);
  });

  it("will not add the same trace twice", () => {
    expect(traceProblem(withTrace(seq, aligned), trace("ACGTACGTAC"))).toBe("well-A1 is already on this sequence.");
  });

  it("is happy with a trace that is not on it yet", () => {
    expect(traceProblem(seq, trace("ACGTACGTAC"))).toBeNull();
  });
});

describe("the features a row of a trace runs through", () => {
  const seq = record("ACGT".repeat(50));
  const span = (start: number, end: number, label: string) => ({
    kind: "CDS",
    label,
    strand: "forward" as const,
    qualifiers: [],
    location: { raw: "", spans: [{ start, end, strand: "forward" as const, partialStart: false, partialEnd: false }] },
  });

  it("gives the stretch of the row each feature covers", () => {
    const positions = [10, 11, 12, 13, 14, 15, 16, 17, 18, 19];
    const runs = featureRuns([span(12, 16, "insert")], positions, seq.sequence.length);
    expect(runs).toEqual([{ index: 0, from: 2, to: 6, lane: 0 }]);
  });

  it("breaks a run where the read has nothing under it", () => {
    const positions = [10, 11, null, 13, 14];
    const runs = featureRuns([span(0, 200, "whole thing")], positions, seq.sequence.length);
    expect(runs.map((r) => [r.from, r.to])).toEqual([
      [0, 2],
      [3, 5],
    ]);
  });

  it("stacks features that overlap, and reuses a line that is free", () => {
    const features = [span(10, 20, "a"), span(14, 24, "b"), span(30, 40, "c")];
    const positions = Array.from({ length: 40 }, (_, i) => 10 + i);
    const runs = featureRuns(features, positions, seq.sequence.length);
    const lane = (label: string) => runs.find((r) => features[r.index].label === label)!.lane;
    expect(lane("a")).toBe(0);
    expect(lane("b")).toBe(1); // it overlaps a, so it goes on the next line
    expect(lane("c")).toBe(0); // a has finished by then, so its line is free again
  });

  it("follows a feature round the origin", () => {
    const positions = [198, 199, 200, 201]; // past the end: the read carried on round
    const runs = featureRuns([span(0, 4, "at the origin")], positions, 200);
    expect(runs.map((r) => [r.from, r.to])).toEqual([[2, 4]]);
  });

  it("has nothing to say about a read that sits on nothing", () => {
    expect(featureRuns([span(0, 10, "x")], [null, null], 200)).toEqual([]);
    expect(featureRuns([span(0, 10, "x")], [1, 2], 0)).toEqual([]);
  });
});
