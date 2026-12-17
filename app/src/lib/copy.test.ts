import { describe, expect, it } from "vitest";
import sample from "../../dev-fixtures/sample_1.json";
import { bottomStrandText, codonsSelection, proteinText, topStrandText } from "./copy";
import { translateFeature } from "./translate";
import { selectionLength } from "./seq";
import { findOrfs } from "./orfs";
import type { SeqRecord } from "../types";

const record = sample as unknown as SeqRecord;
const seq = record.sequence;
const len = seq.length;
const byLabel = (l: string) => record.features.find((f) => f.label === l)!;

describe("codonsSelection", () => {
  it("covers 5 forward codons as 15 bp (AmpR's first five: MSIQH)", () => {
    const codons = translateFeature(byLabel("AmpR"), seq).slice(0, 5);
    const sel = codonsSelection(codons, len);
    expect(sel).toEqual({ start: 5432, end: 5447 });
    expect(selectionLength(sel, len)).toBe(15);
    expect(topStrandText(sel, seq)).toBe("ATGAGTATTCAACAT");
  });

  it("mirrors the range on the bottom strand (URA3's first codon)", () => {
    const [first] = translateFeature(byLabel("URA3"), seq);
    const sel = codonsSelection([first], len);
    expect(sel).toEqual({ start: 4307, end: 4310 });
    expect(bottomStrandText(sel, seq)).toBe("ATG"); // the codon as read on the bottom strand
  });

  it("gives a wrapping selection for codons across the origin", () => {
    const gene = "ATG" + "GCT".repeat(59) + "TAA";
    const s = gene.slice(30) + "C".repeat(40) + gene.slice(0, 30);
    const orf = findOrfs(s, "circular", 50)[0];
    const sel = codonsSelection(orf.codons.slice(8, 12), s.length); // codons 9–12 straddle the origin
    expect(sel.start).toBeGreaterThan(sel.end);
    expect(selectionLength(sel, s.length)).toBe(12);
  });
});

describe("copy text", () => {
  const sel = { start: 5432, end: 5447 };

  it("copies top and bottom strands 5'→3'", () => {
    expect(topStrandText(sel, seq)).toBe("ATGAGTATTCAACAT");
    expect(bottomStrandText(sel, seq)).toBe("ATGTTGAATACTCAT");
  });

  it("copies selected amino acids exactly", () => {
    const codons = translateFeature(byLabel("AmpR"), seq).slice(0, 5);
    expect(proteinText({ sequence: seq, selection: sel, selectedCodons: codons, selectedFeature: null })).toBe("MSIQH");
  });

  it("copies a selected CDS's whole protein without the final stop", () => {
    const p = proteinText({ sequence: seq, selection: null, selectedCodons: null, selectedFeature: byLabel("AmpR") });
    expect(p).toMatch(/^MSIQHFRVALIPFFAAF/);
    expect(p.endsWith("*")).toBe(false);
  });

  it("otherwise translates the selected DNA from its first base", () => {
    expect(proteinText({ sequence: seq, selection: sel, selectedCodons: null, selectedFeature: null })).toBe("MSIQH");
    expect(proteinText({ sequence: seq, selection: { start: 5432, end: 5436 }, selectedCodons: null, selectedFeature: null })).toBe("M");
    expect(proteinText({ sequence: seq, selection: null, selectedCodons: null, selectedFeature: null })).toBe("");
  });
});
