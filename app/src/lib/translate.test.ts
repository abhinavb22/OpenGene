import { describe, expect, it } from "vitest";
import sample from "../../dev-fixtures/sample_1.json";
import { aminoAcidName, codonBases, onwardFeature, translateCodon, translateFeature, translateOnward } from "./translate";
import { buildRows, rowGeometry, ROW } from "./sequenceLayout";
import { isDirectional } from "./seq";
import type { Feature, SeqRecord } from "../types";

const record = sample as unknown as SeqRecord;
const byLabel = (label: string) => record.features.find((f) => f.label === label)!;
const protein = (f: Feature) => translateFeature(f, record.sequence).map((c) => c.aa).join("");

describe("translation", () => {
  it("uses the standard code", () => {
    expect(translateCodon("ATG")).toBe("M");
    expect(translateCodon("TGG")).toBe("W");
    expect(translateCodon("TAA")).toBe("*");
    expect(translateCodon("TGA")).toBe("*");
    expect(translateCodon("GCN")).toBe("X");
  });

  it("translates AmpR (forward strand) to β-lactamase", () => {
    expect(protein(byLabel("AmpR"))).toMatch(/^MSIQHFRVALIPFFAAF/);
  });

  it("translates URA3 (reverse strand) from the bottom strand", () => {
    expect(protein(byLabel("URA3"))).toMatch(/^MSKATYKERAATHPSPVAAKLFNIMHEKQTNLCASLDV/);
  });

  it("maps each codon to its bases, descending on the reverse strand", () => {
    const first = translateFeature(byLabel("URA3"), record.sequence)[0];
    expect(first.positions).toEqual([4309, 4308, 4307]);
  });

  it("honours codon_start and follows joins across the origin", () => {
    // Bases 10–11 then 0–1 (wrapping the origin) read A A T G; codon_start=2 skips the first A.
    const seq = "TGXXXXXXXXAA";
    const f: Feature = {
      kind: "CDS", label: "x", strand: "forward",
      qualifiers: [{ key: "codon_start", value: "2" }],
      location: { raw: "", spans: [
        { start: 10, end: 12, strand: "forward", partialStart: false, partialEnd: false },
        { start: 0, end: 2, strand: "forward", partialStart: false, partialEnd: false },
      ] },
    };
    expect(translateFeature(f, seq).map((c) => c.aa).join("")).toBe("M");
  });
});

describe("codon details for hovering", () => {
  it("gives the bases read on the codon's own strand", () => {
    const amp = translateFeature(byLabel("AmpR"), record.sequence)[0];
    expect(amp.reverse).toBe(false);
    expect(codonBases(amp, record.sequence)).toBe("ATG");
    const ura3 = translateFeature(byLabel("URA3"), record.sequence)[0];
    expect(ura3.reverse).toBe(true);
    expect(codonBases(ura3, record.sequence)).toBe("ATG"); // read on the bottom strand
  });

  it("names amino acids", () => {
    expect(aminoAcidName("M")).toBe("Met");
    expect(aminoAcidName("*")).toBe("Stop");
  });
});

describe("rows with translations", () => {
  it("makes lanes with a coding feature taller only when translations are on", () => {
    const off = buildRows(record.features, record.sequence.length, "circular", 100, { showComplement: true, directional: isDirectional });
    const on = buildRows(record.features, record.sequence.length, "circular", 100, {
      showComplement: true, directional: isDirectional, translated: (i) => record.features[i].kind === "CDS" });
    const ampRow = Math.floor(5500 / 100);
    expect(on[ampRow].height - off[ampRow].height).toBe(ROW.aminoAcidHeight);
    expect(on[ampRow].laneTranslated).toContain(true);
  });

  it("puts the ruler between the strands", () => {
    const g = rowGeometry(true);
    expect(g.topBaseline).toBeLessThan(g.rulerY);
    expect(g.rulerY).toBeLessThan(g.bottomBaseline);
  });
});

describe("reading on past a CDS", () => {
  const cds = (start: number, end: number, strand: "forward" | "reverse"): Feature => ({
    kind: "CDS", label: "tag", strand, qualifiers: [],
    location: { raw: "", spans: [{ start, end, strand, partialStart: false, partialEnd: false }] },
  });
  const aas = (codons: { aa: string }[]) => codons.map((c) => c.aa).join("");

  it("carries on in frame to the next stop, forward", () => {
    // ATG GCC | AAA TGG TAA GGG
    const seq = "ATGGCCAAATGGTAAGGG";
    const onward = translateOnward(translateFeature(cds(0, 6, "forward"), seq), seq, false);
    expect(aas(onward)).toBe("KW*");
    expect(onward[0].positions).toEqual([6, 7, 8]);
    expect(onwardFeature(onward, cds(0, 6, "forward")).location.spans).toMatchObject([{ start: 6, end: 15 }]);
  });

  it("carries on along the bottom strand, leftwards", () => {
    // Bottom strand read right to left: CDS covers 12..18 (ATG GCC); before it TTA (stop) then AAA.
    const top = "GGGTTATTTGGC" + "GGCCAT";
    const onward = translateOnward(translateFeature(cds(12, 18, "reverse"), top), top, false);
    expect(aas(onward)).toBe("AK*");
  });

  it("adds nothing after a stop, and stops at the end of a linear sequence", () => {
    const seq = "ATGTAAAAAAAA";
    expect(translateOnward(translateFeature(cds(0, 6, "forward"), seq), seq, false)).toEqual([]);
    const open = "ATGAAAAAAAA";
    expect(aas(translateOnward(translateFeature(cds(0, 3, "forward"), open), open, false))).toBe("KK");
  });

  it("reads through the origin of a circular sequence", () => {
    // CDS ATG at 3..6; then AAA at 6..9; wraps: positions 9,0,1 = "T"+"AA" = TAA.
    const seq = "AAGATGAAAT";
    const onward = translateOnward(translateFeature(cds(3, 6, "forward"), seq), seq, true);
    expect(aas(onward)).toBe("K*");
    expect(onward[1].positions).toEqual([9, 0, 1]);
  });

  it("an onward reading shares its CDS's lane", () => {
    const seq = "ATGGCCAAATGGTAAGGG" + "ACGTTGCA".repeat(4);
    // Feature 1 lies only where the reading carries on (6..15), and is longer than the CDS.
    const features = [cds(0, 6, "forward"), cds(8, 30, "forward")];
    const onward = translateOnward(translateFeature(features[0], seq), seq, false);
    const all = [...features, onwardFeature(onward, features[0])];
    const rows = buildRows(all, seq.length, "linear", 100, {
      showComplement: true,
      directional: isDirectional,
      translated: () => true,
      follows: (i) => (i === 2 ? 0 : undefined),
    });
    const lane = (i: number) => rows[0].pieces.find((p) => p.featureIndex === i)!.lane;
    expect(lane(2)).toBe(lane(0));
    expect(lane(1)).not.toBe(lane(0));
    const single = buildRows([features[0], all[2]], seq.length, "linear", 100, {
      showComplement: true, directional: isDirectional, translated: () => true, follows: (i) => (i === 1 ? 0 : undefined),
    });
    expect(single[0].pieces.map((p) => p.lane)).toEqual([0, 0]);
  });
});
