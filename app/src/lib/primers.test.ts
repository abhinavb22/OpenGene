import { describe, expect, it } from "vitest";
import sample from "../../dev-fixtures/sample_1.json";
import {
  buildPrimer,
  findBindingSites,
  MIN_ANNEAL,
  siteLabel,
  meltingTemp,
  primerBinding,
  primerMismatch,
  primerSelection,
  primerStats,
  primerTail,
  nextPrimerName,
} from "./primers";
import type { Primer, SeqRecord } from "../types";

const record = sample as unknown as SeqRecord;
const seq = record.sequence;
const seqLen = seq.length;

describe("primers", () => {
  it("a forward primer with a 5' tail keeps the tail out of the annealing range", () => {
    const primer = buildPrimer({ name: "EcoRI-fwd", start: 101, end: 120, strand: "forward", tail: "ccggaattc" }, record);
    expect(primer.sequence).toBe("CCGGAATTC" + seq.slice(100, 120));
    expect(primer.start).toBe(100);
    expect(primer.end).toBe(120);
    expect(primerTail(primer)).toBe("CCGGAATTC");
    expect(primerSelection(primer, seqLen)).toEqual({ start: 100, end: 120 });
    expect(primerMismatch(primer, seq)).toBe(false);
  });

  it("a reverse primer reads the bottom strand", () => {
    const primer = buildPrimer({ name: "rev", start: 201, end: 225, strand: "reverse", tail: "AAA" }, record);
    const top = seq.slice(200, 225);
    const rc = [...top].reverse().map((b) => ({ A: "T", T: "A", G: "C", C: "G" })[b] ?? b).join("");
    expect(primer.sequence).toBe("AAA" + rc);
    expect(primerBinding(primer, seq)).toBe(rc);
  });

  it("a primer across the origin ends past the length", () => {
    const primer = buildPrimer({ name: "origin", start: seqLen - 7, end: 12, strand: "forward", tail: "" }, record);
    expect(primer.start).toBe(seqLen - 8);
    expect(primer.end).toBe(seqLen + 12);
    expect(primer.sequence).toBe(seq.slice(seqLen - 8) + seq.slice(0, 12));
    expect(primerSelection(primer, seqLen)).toEqual({ start: seqLen - 8, end: 12 });
  });

  it("notices when the sequence under a primer has changed", () => {
    const primer: Primer = { name: "p", sequence: "ACGTACGTACGTACGTACGT", start: 10, end: 30, strand: "forward" };
    expect(primerMismatch(primer, seq)).toBe(true);
    expect(primerMismatch(buildPrimer({ name: "p", start: 11, end: 30, strand: "forward", tail: "" }, record), seq)).toBe(false);
  });

  it("melting temperature follows nearest-neighbour values", () => {
    // A 20-mer of known Tm: within a degree or two of published calculators.
    expect(meltingTemp("GTAAAACGACGGCCAGT")).toBeGreaterThan(50);
    expect(meltingTemp("GTAAAACGACGGCCAGT")).toBeLessThan(62);
    expect(meltingTemp("AAAAAAAAAAAAAAAAAAAA")!).toBeLessThan(meltingTemp("GCGCGCGCGCGCGCGCGCGC")!);
    expect(meltingTemp("ACGT")).toBeNull(); // too short
    expect(meltingTemp("ACGTNNNNACGT")).toBeNull(); // not plain bases
  });

  it("stats use the annealing part for Tm and flag likely problems", () => {
    const binding = seq.slice(100, 120);
    const stats = primerStats("CCGGAATTC" + binding, binding.length);
    expect(stats.length).toBe(29);
    expect(stats.tailLength).toBe(9);
    expect(stats.tm).toBe(meltingTemp(binding));
    expect(stats.tmWhole).toBe(meltingTemp("CCGGAATTC" + binding));
    expect(primerStats("AAAAAAAAAAAAAAAAAAAA", 20).warnings.join(" ")).toMatch(/same base in a row|No G or C/);
  });

  it("suggests an unused name", () => {
    expect(nextPrimerName([])).toBe("Primer 1");
    const used = [{ name: "Primer 1" }, { name: "x" }] as Primer[];
    expect(nextPrimerName(used)).toBe("Primer 3");
  });
});

describe("finding where a primer anneals", () => {
  it("takes the longest run at the 3′ end and leaves the rest as the overhang", () => {
    const sites = findBindingSites(seq, "circular", "CCGGAATTC" + seq.slice(100, 120));
    expect(sites).toHaveLength(1);
    expect(sites[0]).toMatchObject({ start: 100, end: 120, strand: "forward", matchLength: 20 });
  });

  it("finds a primer that reads the bottom strand", () => {
    const top = seq.slice(200, 225);
    const rc = [...top].reverse().map((b) => ({ A: "T", T: "A", G: "C", C: "G" })[b] ?? b).join("");
    const sites = findBindingSites(seq, "circular", "GGGTTT" + rc);
    expect(sites).toEqual([{ start: 200, end: 225, strand: "reverse", matchLength: 25 }]);
  });

  it("returns every place the 3′ end matches, so the caller can ask", () => {
    const repeat = "ACGTACGGTTCA";
    const made = "TTTT" + repeat + "GGGGGGGGGGCCCCC" + repeat + "AAAA";
    const sites = findBindingSites(made, "linear", repeat);
    expect(sites.map((s) => s.start)).toEqual([4, 31]);
    // One more base at the 3′ end tells them apart.
    expect(findBindingSites(made, "linear", repeat + "A").map((s) => s.start)).toEqual([31]);
  });

  it("finds a primer that runs across the origin of a plasmid", () => {
    const across = seq.slice(seq.length - 8) + seq.slice(0, 12);
    const sites = findBindingSites(seq, "circular", across);
    expect(sites).toEqual([{ start: seq.length - 8, end: seq.length + 12, strand: "forward", matchLength: 20 }]);
    // On a linear sequence it cannot wrap, so only the part after the origin anneals.
    expect(findBindingSites(seq, "linear", across)).toEqual([{ start: 0, end: 12, strand: "forward", matchLength: 12 }]);
  });

  it("needs at least 10 matching bases at the 3′ end", () => {
    // Nine matching bases, and the tenth deliberately wrong: not enough to prime.
    const wrong = seq[99] === "A" ? "C" : "A";
    expect(findBindingSites(seq, "circular", "TTTTT" + wrong + seq.slice(100, 109))).toEqual([]);
    expect(findBindingSites(seq, "circular", seq.slice(100, 110))).toHaveLength(1);
    expect(MIN_ANNEAL).toBe(10);
  });

  it("names a site for the dialog", () => {
    expect(siteLabel({ start: 1816, end: 1841, strand: "forward", matchLength: 25 }, seqLen)).toBe("1,817..1,841 →");
    expect(siteLabel({ start: seqLen - 2, end: seqLen + 3, strand: "reverse", matchLength: 5 }, seqLen)).toBe("6,462..3 ←");
  });
});
