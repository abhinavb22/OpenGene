import { describe, expect, it } from "vitest";
import { cutsOf, digest, digestProblem, endOfCut, endText, enzymeChoices, findEnzyme, strandEnds } from "./digest";
import { reverseComplement } from "./seq";
import type { Feature, SeqRecord, Topology } from "../types";

const enzyme = (name: string) => {
  const found = findEnzyme(name, "commercial");
  if (!found) throw new Error(`no ${name}`);
  return found;
};

const feature = (start: number, end: number, label = "gene"): Feature => ({
  kind: "CDS",
  label,
  strand: "forward",
  qualifiers: [],
  location: { raw: "", spans: [{ start, end, strand: "forward", partialStart: false, partialEnd: false }] },
});

const record = (sequence: string, topology: Topology = "circular", features: Feature[] = []): SeqRecord => ({
  name: "pTest",
  definition: null,
  accession: null,
  molecule: "DNA",
  topology,
  sequence,
  features,
  primers: [],
});

/** Filler with no sites of its own. */
const pad = (n: number) => "ACCATCAGCT".repeat(Math.ceil(n / 10)).slice(0, n);

describe("where enzymes cut", () => {
  it("finds every cut, once, however many enzymes recognise the site", () => {
    const seq = pad(50) + "GAATTC" + pad(100) + "GAATTC" + pad(50);
    const cuts = cutsOf(record(seq), [enzyme("EcoRI")]);
    expect(cuts).toHaveLength(2);
    expect(cuts[0].top).toBe(51); // G^AATTC
    expect(cuts[0].bottom).toBe(55);
    expect(cuts.map((c) => c.enzyme)).toEqual(["EcoRI", "EcoRI"]);
  });

  it("reads a 5′ overhang, a 3′ overhang and a blunt cut", () => {
    const seq = pad(30) + "GAATTC" + pad(30) + "CTGCAG" + pad(30) + "CCCGGG" + pad(30);
    const ends = [enzyme("EcoRI"), enzyme("PstI"), enzyme("SmaI")].map((e) => {
      const [cut] = cutsOf(record(seq), [e]);
      return endOfCut(seq, cut);
    });
    expect(ends[0]).toMatchObject({ kind: "5", top: "AATT", enzyme: "EcoRI" });
    expect(ends[1]).toMatchObject({ kind: "3", top: "TGCA", enzyme: "PstI" });
    expect(ends[2]).toMatchObject({ kind: "blunt", top: "" });
    expect(endText(ends[0])).toBe("EcoRI, 5′ AATT");
    expect(endText(ends[2])).toBe("SmaI, blunt");
  });

  it("offers the enzymes that cut, rarest first, and leaves out those that do not", () => {
    const seq = pad(20) + "GAATTC" + pad(40) + "GAATTC" + pad(20) + "CCCGGG" + pad(20);
    const choices = enzymeChoices(record(seq), "commercial");
    const by = (name: string) => choices.find((c) => c.name === name);
    expect(by("EcoRI")!.cuts).toBe(2);
    expect(by("SmaI")!.cuts).toBe(1);
    expect(by("BamHI")).toBeUndefined();
    expect(choices[0].cuts).toBeLessThanOrEqual(choices[choices.length - 1].cuts);
    expect(choices.findIndex((c) => c.name === "SmaI")).toBeLessThan(choices.findIndex((c) => c.name === "EcoRI"));
  });
});

describe("digesting", () => {
  it("cuts a plasmid into as many fragments as there are cuts", () => {
    const seq = pad(100) + "GAATTC" + pad(500) + "GAATTC" + pad(200);
    const fragments = digest(record(seq), [enzyme("EcoRI")]);
    expect(fragments).toHaveLength(2);
    expect(fragments.map((f) => f.sequence.length).sort((a, b) => a - b)).toEqual([306, 506]);
    // Every base of the plasmid is in exactly one fragment.
    expect(fragments.reduce((n, f) => n + f.sequence.length, 0)).toBe(seq.length);
    for (const f of fragments) {
      expect(f.left).toMatchObject({ kind: "5", top: "AATT" });
      expect(f.right).toMatchObject({ kind: "5", top: "AATT" });
      expect(f.record.topology).toBe("linear");
      expect(f.record.ends).toEqual({ left: f.left, right: f.right });
    }
  });

  it("opens a plasmid cut once into a single linear fragment", () => {
    const seq = pad(200) + "GAATTC" + pad(200);
    const fragments = digest(record(seq), [enzyme("EcoRI")]);
    expect(fragments).toHaveLength(1);
    expect(fragments[0].sequence).toHaveLength(seq.length);
    expect(fragments[0].sequence.startsWith("AATTC")).toBe(true); // the cut runs G^AATTC
  });

  it("gives a linear sequence one more fragment than it has cuts, keeping its own ends", () => {
    const seq = pad(100) + "GAATTC" + pad(100);
    const fragments = digest(record(seq, "linear"), [enzyme("EcoRI")]);
    expect(fragments).toHaveLength(2);
    const [first] = fragments.filter((f) => f.start === 0);
    expect(first.left).toMatchObject({ kind: "blunt", enzyme: null });
    expect(first.right).toMatchObject({ kind: "5", top: "AATT", enzyme: "EcoRI" });
  });

  it("cuts with two enzymes at once", () => {
    const seq = pad(100) + "GAATTC" + pad(100) + "GGATCC" + pad(100);
    const fragments = digest(record(seq), [enzyme("EcoRI"), enzyme("BamHI")]);
    expect(fragments).toHaveLength(2);
    const ends = fragments.map((f) => [f.left.enzyme, f.right.enzyme].join("/")).sort();
    expect(ends).toEqual(["BamHI/EcoRI", "EcoRI/BamHI"].sort());
  });

  it("carries the features into the fragment that holds them, dropping what was cut", () => {
    const seq = pad(100) + "GAATTC" + pad(500) + "GAATTC" + pad(200);
    const whole = feature(300, 400, "inside");
    const across = feature(90, 150, "across");
    const fragments = digest(record(seq, "circular", [whole, across]), [enzyme("EcoRI")]);
    const big = fragments[0];
    const inside = big.record.features.find((f) => f.label === "inside")!;
    expect(inside.location.spans[0]).toMatchObject({ start: 300 - 101, end: 400 - 101, partialStart: false, partialEnd: false });
    const cutThrough = fragments.flatMap((f) => f.record.features).filter((f) => f.label === "across");
    expect(cutThrough).toHaveLength(0); // disrupted, so neither fragment keeps it
  });

  it("names a fragment after where it came from and the enzymes that cut it", () => {
    const seq = pad(100) + "GAATTC" + pad(500) + "GAATTC" + pad(200);
    const both = digest(record(seq), [enzyme("EcoRI")]);
    expect(both[0].record.name).toBe("pTest_EcoRI_EcoRI_cut");
    expect(both[1].record.name).toBe("pTest_EcoRI_EcoRI_cut_2"); // same ends: numbered apart
    expect(both[0].record.definition).toContain("EcoRI + EcoRI");

    const mixed = digest(record(pad(100) + "GAATTC" + pad(300) + "GGATCC" + pad(100)), [
      enzyme("EcoRI"),
      enzyme("BamHI"),
    ]);
    expect(mixed.map((f) => f.record.name).sort()).toEqual(["pTest_BamHI_EcoRI_cut", "pTest_EcoRI_BamHI_cut"]);

    // A PCR product cut later keeps the PCR_ in front, so the name is a history.
    const product = { ...record(pad(80) + "GAATTC" + pad(80), "linear"), name: "PCR_pUC19" };
    expect(digest(product, [enzyme("EcoRI")]).map((f) => f.record.name)).toEqual([
      "PCR_pUC19_EcoRI_end_cut",
      "PCR_pUC19_end_EcoRI_cut",
    ]);

    // An end the sequence already had is written "end".
    const linear = digest(record(pad(80) + "GAATTC" + pad(80), "linear"), [enzyme("EcoRI")]);
    expect(linear.map((f) => f.record.name)).toContain("pTest_end_EcoRI_cut");
  });

  it("says why it cannot run", () => {
    const seq = pad(200);
    expect(digestProblem(null, [], [])).toBe("Choose a sequence.");
    expect(digestProblem(record(seq), [], [])).toBe("Choose at least one enzyme.");
    expect(digestProblem(record(seq), [enzyme("EcoRI")], [])).toBe("EcoRI do not cut pTest.");
    expect(digest(record(seq), [enzyme("EcoRI")])).toEqual([]);
  });

  it("leaves the fragment's own strand readable", () => {
    const seq = pad(100) + "GAATTC" + pad(500) + "GAATTC" + pad(200);
    for (const f of digest(record(seq), [enzyme("EcoRI")])) {
      expect(f.sequence).toMatch(/^[ACGT]+$/);
      expect(reverseComplement(reverseComplement(f.sequence))).toBe(f.sequence);
    }
  });
});

describe("sticky ends as drawn", () => {
  it("leaves the bottom strand short at a 5′ end and long at a 3′ end", () => {
    const filler = "ACGTTGCA".repeat(10);
    const seq = filler + "GAATTC" + filler + "CTGCAG" + filler;
    const [, middle] = digest(record(seq, "linear"), [enzyme("EcoRI"), enzyme("PstI")]).sort((a, b) => a.start - b.start);
    // EcoRI on the left: AATT single on the top strand, so the bottom is 4 short.
    // PstI on the right: TGCA single on the top strand, so the bottom is 4 short there too.
    expect(strandEnds(middle.record)).toEqual({ leftMissing: 4, rightMissing: 4, leftExtra: "", rightExtra: "" });
    const [first, , last] = digest(record(seq, "linear"), [enzyme("EcoRI"), enzyme("PstI")]).sort((a, b) => a.start - b.start);
    // The EcoRI end on the right of the first piece: the bottom runs on with TTAA.
    expect(strandEnds(first.record)).toMatchObject({ rightExtra: "TTAA", rightMissing: 0 });
    // The PstI end on the left of the last piece: the bottom runs on with ACGT.
    expect(strandEnds(last.record)).toMatchObject({ leftExtra: "ACGT", leftMissing: 0 });
  });

  it("draws plain sequences and circles unchanged", () => {
    expect(strandEnds(record("ACGT", "linear"))).toEqual({ leftMissing: 0, rightMissing: 0, leftExtra: "", rightExtra: "" });
  });
});
