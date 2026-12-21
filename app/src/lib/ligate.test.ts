import { describe, expect, it } from "vitest";
import { digest, findEnzyme } from "./digest";
import { fits, ligateProblem, ligations, MAX_PARTS } from "./ligate";
import { reverseComplement } from "./seq";
import type { Feature, SeqRecord, Topology } from "../types";

const enzyme = (name: string) => {
  const found = findEnzyme(name, "commercial");
  if (!found) throw new Error(`no ${name}`);
  return found;
};

const pad = (n: number, from = 0) => "ACCATCAGCT".repeat(Math.ceil((n + from) / 10)).slice(from, from + n);

const record = (name: string, sequence: string, topology: Topology = "linear", features: Feature[] = []): SeqRecord => ({
  name,
  definition: null,
  accession: null,
  molecule: "DNA",
  topology,
  sequence,
  features,
  primers: [],
});

const feature = (start: number, end: number, label: string): Feature => ({
  kind: "CDS",
  label,
  strand: "forward",
  qualifiers: [],
  location: { raw: "", spans: [{ start, end, strand: "forward", partialStart: false, partialEnd: false }] },
});

/** A plasmid with two EcoRI sites and a gene across one of them. */
const plasmid = record(
  "pTest",
  pad(100) + "GAATTC" + pad(500, 1) + "GAATTC" + pad(200, 3),
  "circular",
  [feature(200, 300, "inside"), feature(90, 160, "across")],
);

describe("which ends go together", () => {
  it("joins the same overhang and refuses a different one", () => {
    expect(fits({ kind: "5", top: "AATT", enzyme: "EcoRI" }, { kind: "5", top: "AATT", enzyme: "MfeI" })).toBe(true);
    expect(fits({ kind: "5", top: "AATT", enzyme: "EcoRI" }, { kind: "5", top: "GATC", enzyme: "BamHI" })).toBe(false);
    // A 5′ overhang does not anneal to a 3′ one over the same bases.
    expect(fits({ kind: "5", top: "TGCA", enzyme: "x" }, { kind: "3", top: "TGCA", enzyme: "PstI" })).toBe(false);
    expect(fits({ kind: "blunt", top: "", enzyme: "SmaI" }, { kind: "blunt", top: "", enzyme: null })).toBe(true);
  });
});

describe("ligating", () => {
  it("puts a cut plasmid back together, whole", () => {
    const fragments = digest(plasmid, [enzyme("EcoRI")]);
    const products = ligations(fragments.map((f) => f.record));
    const circular = products.filter((p) => p.circular);
    expect(circular.length).toBeGreaterThan(0);
    const back = circular.find((p) => p.sequence.length === plasmid.sequence.length)!;
    expect(back.record.topology).toBe("circular");
    // The same bases, read from wherever the first fragment starts.
    expect((back.sequence + back.sequence).includes(plasmid.sequence.slice(0, 200))).toBe(true);
  });

  it("does not bring back a feature the cut disrupted", () => {
    const fragments = digest(plasmid, [enzyme("EcoRI")]);
    const back = ligations(fragments.map((f) => f.record)).find(
      (p) => p.circular && p.sequence.length === plasmid.sequence.length,
    )!;
    const across = back.record.features.filter((f) => f.label === "across");
    expect(across).toHaveLength(0);
    const inside = back.record.features.filter((f) => f.label === "inside");
    expect(inside).toHaveLength(1);
  });

  it("circularises a single fragment whose own ends fit", () => {
    const [one] = digest(record("p", pad(200) + "GAATTC" + pad(200, 7), "circular"), [enzyme("EcoRI")]);
    const products = ligations([one.record]);
    expect(products).toHaveLength(1);
    expect(products[0].circular).toBe(true);
    expect(products[0].sequence).toBe(one.sequence);
  });

  it("will not join ends that do not match", () => {
    const eco = digest(record("a", pad(50) + "GAATTC" + pad(50, 1), "circular"), [enzyme("EcoRI")])[0].record;
    const bam = digest(record("b", pad(50, 3) + "GGATCC" + pad(50, 5), "circular"), [enzyme("BamHI")])[0].record;
    expect(ligations([eco, bam])).toEqual([]);
  });

  it("turns a fragment over when that is the way it fits", () => {
    // Two fragments with one EcoRI end and one BamHI end each. Only one
    // arrangement puts EcoRI against EcoRI and BamHI against BamHI.
    const source = record("src", pad(80) + "GAATTC" + pad(300, 1) + "GGATCC" + pad(80, 3), "circular");
    const fragments = digest(source, [enzyme("EcoRI"), enzyme("BamHI")]).map((f) => f.record);
    const products = ligations(fragments);
    const circular = products.filter((p) => p.circular);
    expect(circular).toHaveLength(1);
    expect(circular[0].sequence.length).toBe(source.sequence.length);
    expect(circular[0].order.map((o) => o.flipped)).toEqual([false, false]);
  });

  it("gives one answer for a molecule, not the same one turned over", () => {
    const fragments = digest(plasmid, [enzyme("EcoRI")]).map((f) => f.record);
    const products = ligations(fragments);
    const keys = products.map((p) => [p.sequence, reverseComplement(p.sequence)].sort()[0] + p.circular);
    expect(new Set(keys).size).toBe(keys.length);
  });

  it("offers the linear joins too, circles first", () => {
    const fragments = digest(plasmid, [enzyme("EcoRI")]).map((f) => f.record);
    const products = ligations(fragments);
    expect(products[0].circular).toBe(true);
    expect(products.some((p) => !p.circular)).toBe(true);
    const linear = products.find((p) => !p.circular)!;
    expect(linear.record.topology).toBe("linear");
    expect(linear.record.ends).toBeTruthy();
  });

  it("says why it cannot run", () => {
    expect(ligateProblem([])).toBe("Add at least one fragment.");
    expect(ligateProblem([plasmid])).toContain("is circular");
    const many = Array.from({ length: MAX_PARTS + 1 }, (_, i) => record(`f${i}`, pad(20)));
    expect(ligateProblem(many)).toContain(String(MAX_PARTS));
  });

  it("joins blunt fragments in any order", () => {
    const a = record("a", "AAAACCCGGGTTTT");
    const b = record("b", "GGGGCCCCAAAATT");
    const products = ligations([a, b]);
    expect(products.length).toBeGreaterThan(0);
    for (const p of products) expect(p.sequence).toHaveLength(a.sequence.length + b.sequence.length);
  });

  it("keeps both sites when the insert has to go in the other way round", () => {
    // A directional cloning: the vector reads XhoI … SacI, the insert SacI … XhoI,
    // so the insert is turned over. Its overhangs must come with it.
    const f = (n: number, k = 0) => "ACGTTGCA".repeat(n).slice(k);
    const vector = record("vec", f(30) + "CTCGAG" + f(5) + "GAGCTC" + f(30), "circular");
    const insert = record("ins", f(8) + "GAGCTC" + f(40) + "CTCGAG" + f(8));
    const cut = (r: SeqRecord) => digest(r, [enzyme("SacI"), enzyme("XhoI")]);
    const backbone = cut(vector).reduce((a, b) => (b.record.sequence.length > a.record.sequence.length ? b : a)).record;
    const piece = cut(insert).reduce((a, b) => (b.record.sequence.length > a.record.sequence.length ? b : a)).record;
    const circular = ligations([backbone, piece]).filter((p) => p.circular);
    expect(circular).toHaveLength(1);
    const seq = circular[0].sequence;
    const doubled = seq + seq;
    // Both sites are back, once each, and nothing was lost at the joins.
    // (a site can straddle the origin, so look at the circle read round.)
    const round = doubled.slice(0, seq.length + 5);
    expect(round.match(/(?=GAGCTC)/g)).toHaveLength(1);
    expect(round.match(/(?=CTCGAG)/g)).toHaveLength(1);
    // Vector less its 5 repeats + two sites, plus the insert's 40 repeats + two sites.
    expect(seq).toHaveLength(vector.sequence.length - 40 - 12 + 320 + 12);
    expect(circular[0].order[1].flipped).toBe(true);
  });
});
