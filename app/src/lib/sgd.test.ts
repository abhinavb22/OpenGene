import { describe, expect, it } from "vitest";
import {
  dayText,
  downloadName,
  fastaHeader,
  fastaText,
  parseLocus,
  parseSequences,
  placeText,
  sizeText,
} from "./sgd";

// Trimmed from what SGD actually sends for ACT1: the same shape, shorter.
const LOCUS = {
  display_name: "ACT1",
  format_name: "YFL039C",
  gene_name: "ACT1",
  sgdid: "S000001855",
  locus_type: "ORF",
  qualifier: "Verified",
  description: "Actin, structural protein in cytoskeleton; involved in cell polarization",
  aliases: [{ display_name: "ABY1", category: "Alias" }, { display_name: "ACT1", category: "Alias" }],
};

const strain = (name: string, status?: string) => ({ display_name: name, ...(status ? { status } : {}) });
const dna = (name: string, residues: string, extra: Record<string, unknown> = {}) => ({
  strain: strain(name, name === "S288C" ? "Reference" : undefined),
  residues,
  contig: { display_name: "Chromosome VI", format_name: "Chromosome_VI" },
  start: 53260,
  end: 54696,
  strand: "-",
  ...extra,
});

const SEQUENCES = {
  "1kb": [dna("AWRI796", "TTTT"), dna("S288C", "ACGT".repeat(20), { start: 52260, end: 55696 })],
  genomic_dna: [dna("S288C", "ACGT".repeat(10))],
  coding_dna: [dna("S288C", "ATGGCT")],
  protein: [{ strain: strain("S288C", "Reference"), residues: "MDSEVAALVID", protein_length: 11 }],
};

describe("what SGD says about a gene", () => {
  const locus = parseLocus(LOCUS);

  it("picks out the three names a gene goes by", () => {
    expect(locus.name).toBe("ACT1");
    expect(locus.systematic).toBe("YFL039C");
    expect(locus.id).toBe("S000001855");
  });

  it("keeps what the gene is, and what else it has been called", () => {
    expect(locus.kind).toBe("ORF");
    expect(locus.qualifier).toBe("Verified");
    expect(locus.description).toContain("Actin, structural protein");
    // The gene's own name is not one of its other names.
    expect(locus.aliases).toEqual(["ABY1"]);
  });

  it("falls back to the systematic name for a gene nobody has named", () => {
    const quiet = parseLocus({ display_name: "YFL040W", format_name: "YFL040W", sgdid: "S000001856" });
    expect(quiet.name).toBe("YFL040W");
    expect(quiet.description).toBeNull();
    expect(quiet.aliases).toEqual([]);
  });

  it("says so when the answer is not a gene at all", () => {
    expect(() => parseLocus(null)).toThrow(/does not look like a gene/);
    expect(() => parseLocus({ some: "thing" })).toThrow();
  });
});

describe("the sequences it holds", () => {
  const entries = parseSequences(SEQUENCES);

  it("takes the reference strain's copy, not whichever came first", () => {
    expect(entries.map((e) => e.strain)).toEqual(["S288C", "S288C", "S288C", "S288C"]);
    expect(entries[0].length).toBe(80);
  });

  it("gives each kind with where it came from", () => {
    expect(entries.map((e) => e.kind)).toEqual(["flank", "genomic", "cds", "protein"]);
    expect(placeText(entries[0])).toBe("Chromosome VI 52,260–55,696, reverse");
    expect(sizeText(entries[0])).toBe("80 bp");
    // A protein sits nowhere on a chromosome, and is counted in residues.
    expect(placeText(entries[3])).toBeNull();
    expect(sizeText(entries[3])).toBe("11 aa");
  });

  it("leaves out a kind the gene does not have", () => {
    const rna = parseSequences({ "1kb": SEQUENCES["1kb"], coding_dna: [], protein: [{ strain: strain("S288C") }] });
    expect(rna.map((e) => e.kind)).toEqual(["flank"]);
  });
});

describe("what gets written", () => {
  const locus = parseLocus(LOCUS);
  const entries = parseSequences(SEQUENCES);

  const DAY = new Date(2026, 11, 16);

  it("opens the file with a line saying what the sequence is", () => {
    expect(fastaHeader(locus, entries[0], DAY)).toBe(
      ">YFL039C | ACT1 | SGDID:S000001855 | Genomic DNA ± 1 kb | Chromosome VI 52,260–55,696, reverse | 80 bp | S288C | 2026-12-16",
    );
    // The first word is the name the app will read back out of the file.
    expect(fastaHeader(locus, entries[0], DAY).split(" ")[0]).toBe(">YFL039C");
  });

  it("leaves out a name a gene has not got, rather than an empty bar", () => {
    const quiet = parseLocus({ format_name: "YFL040W", sgdid: "S000001856" });
    expect(fastaHeader(quiet, entries[3], DAY)).toBe(
      ">YFL040W | SGDID:S000001856 | Protein | 11 aa | S288C | 2026-12-16",
    );
  });

  it("dates it the day it was fetched", () => {
    expect(dayText(new Date(2027, 0, 5))).toBe("2027-01-05");
    expect(fastaHeader(locus, entries[0]).endsWith(dayText())).toBe(true);
  });

  it("writes the sequence sixty letters to a line", () => {
    const text = fastaText(locus, entries[0]);
    const lines = text.trim().split("\n");
    expect(lines).toHaveLength(3);
    expect(lines[1]).toHaveLength(60);
    expect(lines[2]).toHaveLength(20);
    expect(text.endsWith("\n")).toBe(true);
  });

  it("names the file after the gene and what was taken", () => {
    expect(downloadName(locus, entries[0])).toBe("ACT1_YFL039C_1kb.fasta");
    expect(downloadName(locus, entries[2])).toBe("ACT1_YFL039C_cds.fasta");
    expect(downloadName(locus, entries[3])).toBe("ACT1_YFL039C_protein.fasta");
    // A gene with no name of its own is not named twice over.
    const quiet = parseLocus({ format_name: "YFL040W", sgdid: "S000001856" });
    expect(downloadName(quiet, entries[1])).toBe("YFL040W_genomic.fasta");
  });
});
