import { describe, expect, it } from "vitest";
import sample from "../../dev-fixtures/sample_1.json";
import { findOrfs, orfsFor } from "./orfs";
import { reverseComplement } from "./seq";
import type { SeqRecord } from "../types";

const record = sample as unknown as SeqRecord;
const filler = (n: number) => "C".repeat(n);
// ATG + 59 × GCT (Ala) + TAA: a 60-amino-acid ORF, 183 bp.
const gene = "ATG" + "GCT".repeat(59) + "TAA";

describe("findOrfs", () => {
  it("finds a forward ORF and reports frame, range and length", () => {
    const seq = filler(10) + gene + filler(10);
    const [orf] = findOrfs(seq, "linear", 50);
    expect(orf).toMatchObject({ strand: "forward", frame: 2, start: 10, end: 193, length: 60 });
    expect(orf.codons[0].aa).toBe("M");
    expect(orf.codons[orf.codons.length - 1].aa).toBe("*");
  });

  it("finds a reverse ORF on the bottom strand", () => {
    const seq = filler(10) + reverseComplement(gene) + filler(10);
    const [orf] = findOrfs(seq, "linear", 50);
    expect(orf).toMatchObject({ strand: "reverse", start: 10, end: 193, length: 60 });
    // The ATG is at the right-hand end, read right to left.
    expect(orf.codons[0].positions).toEqual([192, 191, 190]);
  });

  it("requires at least 50 amino acids", () => {
    const short = "ATG" + "GCT".repeat(48) + "TAA"; // 49 aa
    const just = "ATG" + "GCT".repeat(49) + "TAA"; // 50 aa
    expect(findOrfs(filler(5) + short + filler(5), "linear", 50)).toHaveLength(0);
    expect(findOrfs(filler(5) + just + filler(5), "linear", 50)).toHaveLength(1);
  });

  it("reports the longest ORF, not ATGs nested inside it", () => {
    const nested = "ATG" + "GCT".repeat(10) + "ATG" + "GCT".repeat(55) + "TAA";
    const orfs = findOrfs(filler(4) + nested + filler(4), "linear", 50);
    expect(orfs).toHaveLength(1);
    expect(orfs[0].length).toBe(67); // 1 + 10 + 1 + 55
  });

  it("follows an ORF across the origin of a circular sequence", () => {
    // Rotate the gene so it starts 30 bp before the end and wraps round.
    const seq = gene.slice(30) + filler(40) + gene.slice(0, 30);
    const len = seq.length;
    const orfs = findOrfs(seq, "circular", 50);
    expect(orfs).toHaveLength(1);
    expect(orfs[0]).toMatchObject({ start: len - 30, end: len - 30 + 183, length: 60 });
    // Not found at all when the same sequence is linear.
    expect(findOrfs(seq, "linear", 50)).toHaveLength(0);
  });

  it("keeps a later ATG when the first is over a whole circle from its stop", () => {
    // 181 bp, so the second lap reads two bases out of step and meets the TAA
    // at 5: 189 bp on from the ATG at 0 (too far), 129 bp on from the one at 60.
    const seq = "ATGCCTAA" + filler(52) + "ATG" + filler(118);
    expect(seq.length).toBe(181);
    const orfs = findOrfs(seq, "circular", 10);
    expect(orfs).toHaveLength(1);
    expect(orfs[0]).toMatchObject({ frame: 1, start: 60, end: 189, length: 42 });
  });

  it("finds AmpR and URA3 in the sample plasmid", () => {
    const orfs = findOrfs(record.sequence, record.topology, 75);
    const amp = orfs.find((o) => o.strand === "forward" && o.start === 5432);
    expect(amp?.codons.map((c) => c.aa).join("")).toMatch(/^MSIQHFRVALIPFFAAF.*\*$/);
    const ura3 = orfs.find((o) => o.strand === "reverse" && o.end === 4310);
    expect(ura3?.codons.map((c) => c.aa).join("")).toMatch(/^MSKATYKERAATHPSPVAAK/);
  });
});

describe("orfsFor", () => {
  it("filters by frame and by the length cut-off", () => {
    const all = orfsFor(record, [1, 2, 3, -1, -2, -3], 75);
    const forward = orfsFor(record, [1, 2, 3], 75);
    expect(forward.length).toBeGreaterThan(0);
    expect(forward.every((o) => o.strand === "forward")).toBe(true);
    expect(orfsFor(record, [-1], 75).every((o) => o.frame === -1)).toBe(true);
    expect(all.every((o) => o.length >= 75)).toBe(true);
    expect(orfsFor(record, [1, 2, 3, -1, -2, -3], 30).length).toBeGreaterThan(all.length);
  });
});
