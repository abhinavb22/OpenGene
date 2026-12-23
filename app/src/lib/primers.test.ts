import { describe, expect, it } from "vitest";
import sample from "../../dev-fixtures/sample_1.json";
import {
  buildPrimer,
  findBindingSites,
  ANCHOR_3P,
  primerPlacement,
  MIN_ANNEAL,
  siteLabel,
  meltingTemp,
  primerBinding,
  primerMismatch,
  primerMismatches,
  primerSelection,
  primerStats,
  primerTail,
  nextPrimerName,
} from "./primers";
import { reverseComplement } from "./seq";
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
  it("takes the best-scoring stretch at the 3′ end and leaves the rest as the overhang", () => {
    const sites = findBindingSites(seq, "circular", "CCGGAATTC" + seq.slice(100, 120));
    expect(sites).toHaveLength(1);
    expect(sites[0]).toMatchObject({ start: 100, end: 120, strand: "forward", matchLength: 20, mismatches: 0 });
  });

  it("finds a primer that reads the bottom strand", () => {
    const top = seq.slice(200, 225);
    const rc = [...top].reverse().map((b) => ({ A: "T", T: "A", G: "C", C: "G" })[b] ?? b).join("");
    const sites = findBindingSites(seq, "circular", "GGGTTT" + rc);
    expect(sites).toHaveLength(1);
    expect(sites[0]).toMatchObject({ start: 200, end: 225, strand: "reverse", matchLength: 25, mismatches: 0 });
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
    expect(sites).toHaveLength(1);
    expect(sites[0]).toMatchObject({ start: seq.length - 8, end: seq.length + 12, strand: "forward", matchLength: 20, mismatches: 0 });
    // On a linear sequence it cannot wrap, so only the part after the origin anneals.
    expect(findBindingSites(seq, "linear", across)[0]).toMatchObject({ start: 0, end: 12, strand: "forward", matchLength: 12, mismatches: 0 });
  });

  it("is not fooled by a short match propped up by mismatches", () => {
    // Nine matching bases, and the tenth deliberately wrong: not enough to prime.
    const wrong = seq[99] === "A" ? "C" : "A";
    expect(findBindingSites(seq, "circular", "TTTTT" + wrong + seq.slice(100, 109))).toEqual([]);
    expect(findBindingSites(seq, "circular", seq.slice(100, 110))).toHaveLength(1);
    expect(MIN_ANNEAL).toBe(10);
  });

  it("names a site for the dialog", () => {
    expect(siteLabel({ start: 1816, end: 1841, strand: "forward", matchLength: 25, mismatches: 0 }, seqLen)).toBe("1,817..1,841 →");
    expect(siteLabel({ start: seqLen - 2, end: seqLen + 3, strand: "reverse", matchLength: 5, mismatches: 0 }, seqLen)).toBe("6,462..3 ←");
  });
});

describe("a primer that does not match everywhere", () => {
  /** 24 template bases from 1,000, as a forward primer would read them. */
  const window = { start: 1000, end: 1024 };
  const template = primerBinding({ ...window, strand: "forward" }, seq);

  it("finds the base a mutagenic primer changes", () => {
    const changed = template[8] === "A" ? "C" : "A";
    const mutagenic = template.slice(0, 8) + changed + template.slice(9);
    const primer: Primer = { name: "mut", sequence: mutagenic, ...window, strand: "forward" };
    expect(primerMismatches(primer, seq)).toEqual([1008]);
    expect(primerMismatch(primer, seq)).toBe(true);
    expect(primerMismatch({ ...primer, sequence: template }, seq)).toBe(false);
  });

  it("reads a reverse primer's mismatch on the top strand", () => {
    const bottom = reverseComplement(template);
    const changed = bottom[20] === "A" ? "C" : "A";
    const mutagenic = bottom.slice(0, 20) + changed + bottom.slice(21);
    const primer: Primer = { name: "mut-rev", sequence: mutagenic, ...window, strand: "reverse" };
    // Base 20 of a reverse primer is base 24 - 1 - 20 along the top strand.
    expect(primerMismatches(primer, seq)).toEqual([1000 + 3]);
  });

  it("anneals a mutagenic primer over its mismatch", () => {
    // Carrying the changed base scores better than stopping 15 bases short of it.
    const changed = template[8] === "A" ? "C" : "A";
    const mutagenic = template.slice(0, 8) + changed + template.slice(9);
    const [site] = findBindingSites(seq, "circular", mutagenic);
    expect([site.start, site.end]).toEqual([1000, 1024]);
    expect(site.mismatches).toBe(1);
  });

  it("will not prime off a mismatched 3′ end", () => {
    // The same change, moved to the last base: the polymerase has nothing to extend.
    const changed = template[23] === "A" ? "C" : "A";
    const dead = template.slice(0, 23) + changed;
    expect(findBindingSites(seq, "circular", dead)).toEqual([]);
    expect(ANCHOR_3P).toBe(3);
  });

  it("leaves a real 5′ overhang as an overhang", () => {
    // A tag hung off the front, its last base chosen not to pair: bases that
    // cannot pair are an overhang, however much of the tag reads like the
    // template, because carrying them would cost more than stopping.
    const unpaired = seq[999] === "C" ? "G" : "C";
    const [site] = findBindingSites(seq, "circular", "CCGGAATT" + unpaired + template);
    expect([site.start, site.end]).toEqual([1000, 1024]);
    expect(site.mismatches).toBe(0);
  });

  it("counts a tail base that does pair as annealing", () => {
    // The aligner reads what pairs, not what the tag was meant to be: an
    // EcoRI site whose last base happens to match the template anneals there.
    const paired = seq[999];
    const [site] = findBindingSites(seq, "circular", "CCGGAATT" + paired + template);
    expect([site.start, site.end]).toEqual([999, 1024]);
    expect(site.mismatches).toBe(0);
  });
});

describe("a primer that anneals in two pieces", () => {
  /** A forward primer made of 1,000..1,012 and 1,032..1,044, skipping 20 bases. */
  const left = { start: 1000, end: 1012 };
  const right = { start: 1032, end: 1044 };
  const deletionPrimer =
    primerBinding({ ...left, strand: "forward" }, seq) + primerBinding({ ...right, strand: "forward" }, seq);

  it("anneals over a deletion and reports the gap", () => {
    const sites = findBindingSites(seq, "circular", deletionPrimer);
    expect(sites).toHaveLength(1);
    expect([sites[0].start, sites[0].end]).toEqual([1000, 1044]);
    expect(sites[0].mismatches).toBe(0);
    // Two arms, 24 bases of primer in all, with 20 bases of template skipped
    // between them. Where exactly the skip starts can slide by a base when the
    // template reads the same either side of it, so count rather than pin it.
    const blocks = sites[0].blocks!;
    expect(blocks).toHaveLength(2);
    expect(blocks.reduce((n, b) => n + (b.end - b.start), 0)).toBe(24);
    expect(blocks[1].start - blocks[0].end).toBe(20);
  });

  it("places every base of a deletion primer on the DNA, with the skip as a gap", () => {
    const primer: Primer = { name: "del", sequence: deletionPrimer, start: 1000, end: 1044, strand: "forward" };
    const placed = primerPlacement(primer, seq, "circular");
    expect(placed.gaps).toHaveLength(1);
    expect(placed.gaps[0].end - placed.gaps[0].start).toBe(20);
    expect(placed.bases).toHaveLength(24);
    // Every base pairs, so none is raised, and none sits inside the gap.
    expect(placed.bases.some((b) => b.raised)).toBe(false);
    expect(placed.bases.some((b) => b.pos >= placed.gaps[0].start && b.pos < placed.gaps[0].end)).toBe(false);
    expect([placed.start, placed.end]).toEqual([1000, 1044]);
  });

  it("raises the extra bases of an insertion primer over the join", () => {
    const sequence =
      primerBinding({ start: 1000, end: 1012, strand: "forward" }, seq) +
      "GGGG" +
      primerBinding({ start: 1012, end: 1024, strand: "forward" }, seq);
    const sites = findBindingSites(seq, "circular", sequence);
    expect(sites).toHaveLength(1);
    expect([sites[0].start, sites[0].end]).toEqual([1000, 1024]);
    const primer: Primer = { name: "ins", sequence, start: 1000, end: 1024, strand: "forward" };
    const placed = primerPlacement(primer, seq, "circular");
    const inserted = placed.bases.filter((b) => b.insert);
    expect(inserted).toHaveLength(4);
    expect(inserted.every((b) => b.raised && b.pos === 1012)).toBe(true);
    expect(placed.gaps).toEqual([]);
  });

  it("raises a mutagenic primer's changed base and its 5′ tail, and nothing else", () => {
    const template = primerBinding({ start: 1000, end: 1024, strand: "forward" }, seq);
    const changed = template[8] === "A" ? "C" : "A";
    const sequence = "CCGGAATTG" + template.slice(0, 8) + changed + template.slice(9);
    const primer: Primer = { name: "mut", sequence, start: 1000, end: 1024, strand: "forward" };
    const placed = primerPlacement(primer, seq, "circular");
    const raised = placed.bases.filter((b) => b.raised);
    // The nine tail bases, and the one changed base at 1,008.
    expect(raised).toHaveLength(10);
    expect(raised[raised.length - 1].pos).toBe(1008);
    expect(placed.bases.filter((b) => !b.raised)).toHaveLength(23);
  });
});
