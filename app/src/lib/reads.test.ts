import { describe, expect, it } from "vitest";
import { deleteSeq, insertSeq } from "./edit";
import {
  chooseStored,
  cigarFromAlignment,
  compactIsSmaller,
  decodeCompact,
  encodeCompact,
  readDifferences,
  coverage,
  formatCigar,
  isLinked,
  latestRead,
  mergeReads,
  parseCigar,
  readAfterDelete,
  readAfterFlip,
  readAfterInsert,
  readLength,
  refLength,
  refine,
  savedSize,
  splitReads,
  toAlignment,
  type LinkedRead,
} from "./reads";
import { reverseComplementRecord } from "./transform";
import type { Alignment, SeqRecord } from "../types";

const SEQ = "ACGTTGCA".repeat(5); // 40 bp, no restriction sites to worry about

/** A read built from a compact CIGAR against SEQ, so its bases are consistent with it. */
function made(text: string, strand: "forward" | "reverse" = "forward", stored: "compact" | "full" = "compact", start = 0): LinkedRead {
  const got = decodeCompact(text, start, strand, SEQ);
  if ("problem" in got) throw new Error(got.problem);
  return { id: "m", name: "M", date: "2026-01-01T00:00:00.000Z", strand, stored, read: got.read, start, cigar: got.cigar };
}

function record(extra: Partial<SeqRecord> = {}): SeqRecord {
  return {
    name: "p", definition: null, accession: null, molecule: null,
    topology: "linear", sequence: SEQ, features: [], primers: [], ...extra,
  };
}

function read(cigar: string, extra: Partial<LinkedRead> = {}): LinkedRead {
  const ops = parseCigar(cigar)!;
  return {
    id: "r1", name: "R1", date: "2026-01-01T00:00:00.000Z", strand: "forward", stored: "full",
    read: SEQ.slice(10, 10 + readLength(ops)).padEnd(readLength(ops), "A"), start: 10, cigar: ops, ...extra,
  };
}

describe("cigar", () => {
  it("parses, formats and measures", () => {
    const ops = parseCigar("2S10M1X3I5M2D4M")!;
    expect(formatCigar(ops)).toBe("2S10M1X3I5M2D4M");
    expect(refLength(ops)).toBe(22);
    expect(readLength(ops)).toBe(25);
    expect(parseCigar("10Q")).toBeNull();
  });

  it("is built from an aligner result, telling mismatches from matches", () => {
    const a = {
      start: 0, end: 4, strand: "forward", readStart: 1, readEnd: 5, matches: 0, mismatches: 0, gaps: 0, score: 0,
      ops: [{ kind: "match", len: 2 }, { kind: "insert", len: 1 }, { kind: "match", len: 1 }],
    } as Alignment;
    // read: x AC T G + trailing T ; reference ACGT…: A=A C=C, T inserted, G vs G? ref[2]=G
    expect(formatCigar(cigarFromAlignment(a, "xACTGT", SEQ))).toBe("1S2M1I1M1S");
    expect(formatCigar(cigarFromAlignment(a, "xACTAT", SEQ))).toBe("1S2M1I1X1S");
  });

  it("re-tells matches from mismatches against the current sequence", () => {
    const r = read("5M", { read: "ACGTT", start: 0 });
    expect(formatCigar(refine(r, "ACGTT" + "A".repeat(5)))).toBe("5M");
    expect(formatCigar(refine(r, "ACCTT" + "A".repeat(5)))).toBe("2M1X2M");
  });

  it("reports coverage as the share of the sequence confirmed", () => {
    expect(coverage(read("10M1X9M"), 40)).toBeCloseTo(19 / 40);
  });

  it("draws as an alignment", () => {
    const a = toAlignment(read("2S3M1D2M1I1X1S"));
    expect(a).toMatchObject({ start: 10, end: 17, readStart: 2, matches: 5, mismatches: 1, gaps: 2 });
    expect(a.readEnd).toBe(readLength(parseCigar("2S3M1D2M1I1X1S")!) - 1);
    expect(a.ops.map((o) => o.kind)).toEqual(["match", "delete", "match", "insert", "match"]);
  });
});

describe("edits", () => {
  it("an insertion inside the read is a gap in the read, and stops being confirmed", () => {
    const r = readAfterInsert(read("20M"), 15, 3, 40, false);
    expect(formatCigar(r.cigar)).toBe("5M3D15M");
    expect(r.start).toBe(10);
    expect(coverage(r, 43)).toBeCloseTo(20 / 43);
  });

  it("an insertion on a read's edge stays outside it", () => {
    expect(formatCigar(readAfterInsert(read("20M"), 10, 3, 40, false).cigar)).toBe("20M");
    expect(readAfterInsert(read("20M"), 10, 3, 40, false).start).toBe(13);
    expect(readAfterInsert(read("20M"), 30, 3, 40, false).start).toBe(10);
    expect(formatCigar(readAfterInsert(read("20M"), 30, 3, 40, false).cigar)).toBe("20M");
  });

  it("an insertion before the read moves it", () => {
    expect(readAfterInsert(read("20M"), 2, 5, 40, false).start).toBe(15);
  });

  it("an insertion into a gap widens the gap", () => {
    expect(formatCigar(readAfterInsert(read("5M4D5M"), 17, 2, 40, false).cigar)).toBe("5M6D5M");
  });

  it("a deletion inside the read turns its bases into extra bases in the read", () => {
    const r = readAfterDelete(read("20M"), 15, 18, 40);
    expect(formatCigar(r.cigar)).toBe("5M3I12M");
    expect(r.start).toBe(10);
  });

  it("a deletion across a gap removes the gap", () => {
    expect(formatCigar(readAfterDelete(read("5M4D5M"), 15, 19, 40).cigar)).toBe("10M");
  });

  it("a deletion over the read's edge leaves those bases unaligned", () => {
    const r = readAfterDelete(read("20M"), 5, 15, 40);
    expect(formatCigar(r.cigar)).toBe("5S15M");
    expect(r.start).toBe(5);
  });

  it("a deletion before the read moves it; one after leaves it", () => {
    expect(readAfterDelete(read("20M"), 0, 4, 40).start).toBe(6);
    expect(readAfterDelete(read("20M"), 35, 38, 40).start).toBe(10);
  });

  it("a read confirms nothing once its bases are all deleted, but is kept", () => {
    const r = readAfterDelete(read("10M"), 0, 40, 40);
    expect(coverage(r, 0)).toBe(0);
    expect(readLength(r.cigar)).toBe(10);
  });

  it("follows a read across the origin of a circle", () => {
    const wrapped = read("20M", { start: 30 }); // 30..40 then 0..10
    expect(formatCigar(readAfterInsert(wrapped, 4, 2, 40, true).cigar)).toBe("14M2D6M");
    expect(readAfterInsert(wrapped, 4, 2, 40, true).start).toBe(32);
    const cut = readAfterDelete(wrapped, 2, 5, 40);
    expect(formatCigar(cut.cigar)).toBe("12M3I5M");
    expect(cut.start).toBe(27);
  });

  it("edits to the record carry the reads along", () => {
    const rec = record({ reads: [read("20M")] });
    expect(formatCigar(insertSeq(rec, 15, "AAA").record.reads![0].cigar)).toBe("5M3D15M");
    expect(formatCigar(deleteSeq(rec, 15, 18).record.reads![0].cigar)).toBe("5M3I12M");
  });

  it("reversing the sequence flips a read onto the other strand", () => {
    const flipped = readAfterFlip(read("5M2D15M"), 40);
    expect(flipped).toMatchObject({ start: 8, strand: "reverse" });
    expect(formatCigar(flipped.cigar)).toBe("15M2D5M");
    expect(reverseComplementRecord(record({ reads: [read("20M")] })).reads![0].start).toBe(10);
  });
});

describe("the file", () => {
  it("writes each read as a marked feature and takes it back out", () => {
    const rec = record({ reads: [made("5I{TTTTT}10M1X{G>C}5M3D4M2I{AA}", "reverse", "full")] });
    const saved = mergeReads(rec);
    expect(saved.reads).toBeUndefined();
    expect(saved.features).toHaveLength(1);
    expect(saved.features[0].kind).toBe("misc_feature");
    expect(saved.features[0].qualifiers.find((q) => q.key === "opengene_cigar")?.value).toBe("5S10M1X5M3D4M2S");
    const back = splitReads(saved);
    expect(back.features).toEqual([]);
    expect(back.reads).toHaveLength(1);
    expect(back.reads![0]).toMatchObject({ strand: "reverse", start: 0, stored: "full", read: rec.reads![0].read });
  });

  it("leaves out a read whose alignment does not fit its bases, with a warning", () => {
    const saved = mergeReads(record({ reads: [read("20M")] }));
    const q = saved.features[0].qualifiers.find((x) => x.key === "opengene_read")!;
    q.value = "ACGT";
    const back = splitReads(saved);
    expect(back.reads).toEqual([]);
    expect(back.warnings?.[0]).toMatch(/left out/);
  });

  it("writes a read that crosses the origin of a circle as a join", () => {
    const rec = record({ topology: "circular", reads: [read("20M", { start: 30 })] });
    const feature = mergeReads(rec).features[0];
    expect(feature.location.spans.map((s) => [s.start, s.end])).toEqual([[30, 40], [0, 10]]);
    expect(splitReads(mergeReads(rec)).reads![0].start).toBe(30);
  });

  it("estimates a size that grows with the read", () => {
    const small = savedSize(read("10M"), SEQ);
    const big = savedSize(read("30M"), SEQ);
    expect(big).toBeGreaterThan(small);
  });
});

describe("choosing", () => {
  const a = read("10M", { id: "a", date: "2026-01-01T00:00:00.000Z" });
  const b = read("20M", { id: "b", date: "2026-02-01T00:00:00.000Z" });
  const c = read("30M", { id: "c", date: "2026-02-01T00:00:00.000Z" });

  it("shows the newest, and the one covering most when dates tie", () => {
    expect(latestRead([a, b], 40)?.id).toBe("b");
    expect(latestRead([a, b, c], 40)?.id).toBe("c");
    expect(latestRead([], 40)).toBeNull();
  });

  it("knows a read is already linked by its bases", () => {
    expect(isLinked([a], a.read.toLowerCase())?.id).toBe("a");
    expect(isLinked([a], "TTTT")).toBeNull();
  });
});

describe("compact storage", () => {
  const TEXT = "5I{TTTTT}10M1X{G>C}5M3D4M2I{AA}";

  it("spells out only what differs, and an end insertion is an unaligned end", () => {
    const r = made(TEXT);
    expect(formatCigar(r.cigar)).toBe("5S10M1X5M3D4M2S");
    expect(r.read).toBe("TTTTT" + SEQ.slice(0, 10) + "C" + SEQ.slice(11, 16) + SEQ.slice(19, 23) + "AA");
    expect(encodeCompact(r, SEQ)).toBe(TEXT);
  });

  it("an identical read is just its length", () => {
    expect(encodeCompact(made("40M"), SEQ)).toBe("40M");
  });

  it("walks a reverse read back to the bases it came as", () => {
    const r = made(TEXT, "reverse");
    expect(encodeCompact(r, SEQ)).toBe(TEXT);
    expect(r.read.endsWith("AAAAA")).toBe(true); // the reverse complement of the aligned read, whose start was TTTTT
    expect(r.read.startsWith("TT")).toBe(true);
  });

  it("is written without /opengene_read and read back the same", () => {
    const rec = record({ reads: [made(TEXT)] });
    const feature = mergeReads(rec).features[0];
    const keys = feature.qualifiers.map((q) => q.key);
    expect(keys).toContain("opengene_refcheck");
    expect(keys).not.toContain("opengene_read");
    const back = splitReads(mergeReads(rec)).reads![0];
    expect(back).toMatchObject({ stored: "compact", read: rec.reads![0].read });
    expect(back.staleCheck).toBeUndefined();
  });

  it("works across the origin of a circle", () => {
    const wrapped = decodeCompact("30M1X{C>T}", 20, "forward", SEQ);
    expect("problem" in wrapped).toBe(false);
    const r = { ...made("1M"), start: 20, ...(wrapped as object) } as LinkedRead;
    const rec = record({ topology: "circular", reads: [r] });
    expect(splitReads(mergeReads(rec)).reads![0].read).toBe(r.read);
  });

  it("flags a read whose sequence changed since it was linked, and keeps flagging it", () => {
    const rec = record({ reads: [made(TEXT)] });
    const file = mergeReads(rec);
    const changed = { ...file, sequence: SEQ.slice(0, 13) + "A" + SEQ.slice(14) };
    const back = splitReads(changed).reads![0];
    expect(back.staleCheck).toBeDefined();
    const again = mergeReads({ ...changed, reads: [back], features: [] }).features[0];
    expect(again.qualifiers.find((q) => q.key === "opengene_refcheck")?.value).toBe(back.staleCheck);
  });

  it("leaves out a read with a malformed expansion, with a warning", () => {
    const file = mergeReads(record({ reads: [made(TEXT)] }));
    file.features[0].qualifiers.find((q) => q.key === "opengene_cigar")!.value = "3I{AA}10M";
    const back = splitReads(file);
    expect(back.reads).toEqual([]);
    expect(back.warnings?.[0]).toMatch(/left out/);
  });

  it("still reads the older form, with = for matches, and keeps it full", () => {
    const rec = record({ reads: [made("20M", "forward", "full", 10)] });
    const file = mergeReads(rec);
    file.features[0].qualifiers.find((q) => q.key === "opengene_cigar")!.value = "20=";
    const back = splitReads(file).reads![0];
    expect(back).toMatchObject({ stored: "full", read: SEQ.slice(10, 30) });
    expect(formatCigar(back.cigar)).toBe("20M");
  });

  it("is much smaller for a long clean read, and not for a noisy one", () => {
    const long = "ACGTTGCA".repeat(1000);
    const clean: LinkedRead = { ...made("1M"), read: long, cigar: parseCigar("8000M")!, start: 0 };
    expect(compactIsSmaller(clean, long)).toBe(true);
    expect(savedSize(clean, long, "compact")).toBeLessThan(savedSize(clean, long, "full") / 20);
    const noisy = made("1X{C>A}1X{G>A}1X{T>A}1X{T>C}", "forward", "compact", 0);
    expect(compactIsSmaller(noisy, SEQ)).toBe(false);
  });

  it("picks the form for a new read from the setting, falling back to full where compact is larger", () => {
    const long = "ACGTTGCA".repeat(1000);
    const clean: LinkedRead = { ...made("1M"), read: long, cigar: parseCigar("8000M")!, start: 0 };
    expect(chooseStored(clean, long, "compact")).toBe("compact");
    expect(chooseStored(clean, long, "full")).toBe("full");
    expect(chooseStored(made("1X{C>A}1X{G>A}1X{T>A}1X{T>C}"), SEQ, "compact")).toBe("full");
  });

  it("lists every difference in order", () => {
    const d = readDifferences(made(TEXT), SEQ);
    expect(d.map((x) => [x.kind, x.start, x.length])).toEqual([["X", 10, 1], ["D", 16, 3]]);
    expect(d[0]).toMatchObject({ ref: "G", bases: "C" });
    expect(d[1]).toMatchObject({ ref: SEQ.slice(16, 19) });
  });
});

describe("reference differences", () => {
  it("marks mismatches as one combined feature, and keeps kind and reference through a save", async () => {
    const { differenceRanges, mergeReads, splitReads, DIFFER_TYPE } = await import("./reads");
    const seq = "ACGTTGCA".repeat(5);
    const read = {
      id: "r1",
      name: "ref",
      date: "2026-01-01T00:00:00Z",
      strand: "forward" as const,
      stored: "full" as const,
      kind: "addgene" as const,
      reference: true,
      read: seq.slice(0, 4) + "C" + seq.slice(5, 20) + "A" + seq.slice(21),
      start: 0,
      cigar: [{ op: "M" as const, len: 40 }],
    };
    const record = { name: "p", sequence: seq, topology: "circular", features: [], primers: [], reads: [read] } as unknown as SeqRecord;
    expect(differenceRanges(record.reads, seq)).toEqual([{ start: 4, end: 5 }, { start: 20, end: 21 }]);
    const saved = mergeReads(record);
    const f = saved.features.find((x) => x.qualifiers.some((q) => q.key === "opengene_type" && q.value === DIFFER_TYPE));
    expect(f?.location.raw).toBe("join(5,21)");
    const back = splitReads(saved);
    expect(back.features).toHaveLength(0);
    expect(back.reads?.[0]).toMatchObject({ kind: "addgene", reference: true });
    expect(differenceRanges([{ ...read, reference: false }], seq)).toEqual([]);
  });
});
