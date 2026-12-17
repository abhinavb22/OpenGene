import { describe, expect, it } from "vitest";
import sample from "../../dev-fixtures/sample_1.json";
import { aminoAcidName, codonBases, translateCodon, translateFeature } from "./translate";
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
