import { describe, expect, it } from "vitest";
import { sequenceBlock, table } from "./markdown";
import { stepDocName, stepMarkdown } from "./stepDoc";
import type { Step } from "./steps";

const WHEN = "2026-12-16T10:24:00";

const pcr: Step = {
  format: "opengene.step",
  version: 1,
  kind: "pcr",
  name: "PCR_pUC19",
  summary: "PCR on pUC19 with f1 and r1",
  created: WHEN,
  template: { name: "pUC19", length: 2686, topology: "circular", sequence: "ACGT".repeat(671).slice(0, 2686) },
  primers: [
    { name: "f1", sequence: "ACGTACGTACGTACGTACGTAC", strand: "forward", bindsAt: { start: 121, end: 142 } },
    { name: "r1", sequence: "TGCATGCATGCATGCATGCATG", strand: "reverse", bindsAt: null },
  ],
  product: {
    name: "PCR_pUC19",
    length: 120,
    topology: "linear",
    sequence: "ACGT".repeat(30),
    features: [
      { label: "late", kind: "CDS", strand: "forward", spans: [{ start: 90, end: 110, partial: true }] },
      { label: "early", kind: "misc_feature", strand: "reverse", spans: [{ start: 2, end: 40, partial: false }] },
    ],
  },
};

describe("a step as Markdown", () => {
  const text = stepMarkdown(pcr);

  it("opens with what was done, in words", () => {
    expect(text.startsWith("# PCR: PCR_pUC19\n\nPCR on pUC19 with f1 and r1.\n")).toBe(true);
    expect(text).toContain("- **Made** 16 December 2026, 10:24");
    expect(text).toContain("- **Template** pUC19 — 2,686 bp, circular");
    expect(text).toContain("- **Product** PCR_pUC19 — 120 bp, linear");
  });

  it("gives each primer, and says where it anneals", () => {
    expect(text).toContain("| f1     | forward | 121–142    | 22 nt  | `ACGTACGTACGTACGTACGTAC` |");
    // A primer whose site is not known says so rather than inventing one.
    expect(text).toContain("| r1     | reverse | —          | 22 nt  | `TGCATGCATGCATGCATGCATG` |");
  });

  it("lists the product's features in the order they sit, and marks the cut ones", () => {
    const rows = text.split("\n").filter((line) => line.includes("| CDS") || line.includes("| misc_feature"));
    expect(rows[0]).toContain("early");
    expect(rows[1]).toContain("late");
    expect(rows[1]).toContain("cut through");
    expect(rows[0]).toContain("yes");
  });

  it("writes a short sequence out to be read, and folds a long one away", () => {
    expect(text).toContain("### Sequence\n\n```text\n 1 ACGTACGTAC");
    expect(text).toContain("<summary>Template — pUC19, 2,686 bp, circular</summary>");
  });

  it("ends in one newline, with no gaps left by the parts it skipped", () => {
    expect(text.endsWith("Written by OpenGene — PCR, 16 December 2026, 10:24.\n")).toBe(true);
    expect(text).not.toContain("\n\n\n");
  });

  it("takes its file name from the step", () => {
    expect(stepDocName(pcr)).toBe("PCR_pUC19.md");
  });

  it("writes a digest as its fragments, each with its ends", () => {
    const digest: Step = {
      ...pcr,
      kind: "digest",
      name: "pUC19_EcoRI_BamHI_digest",
      summary: "pUC19 cut with EcoRI and BamHI: 2 fragments, 1 kept",
      enzymes: ["EcoRI", "BamHI"],
      primers: undefined,
      product: undefined,
      products: [{ ...pcr.product!, ends: { left: "EcoRI, 5′ AATT", right: "BamHI, 5′ GATC" } }],
    };
    const cut = stepMarkdown(digest);
    expect(cut).toContain("# Restriction digest: pUC19_EcoRI_BamHI_digest");
    expect(cut).toContain("- **Enzymes** EcoRI + BamHI");
    expect(cut).toContain("## The product");
    expect(cut).toContain("- **Ends** EcoRI, 5′ AATT / BamHI, 5′ GATC");
    expect(cut).toContain("<summary>Sequence cut — pUC19, 2,686 bp, circular</summary>");
  });

  it("writes a ligation as the fragments that went in", () => {
    const ligation: Step = {
      ...pcr,
      kind: "ligation",
      name: "vector_insert",
      summary: "vector + insert ligated into a circular 2,806 bp molecule",
      template: undefined,
      primers: undefined,
      parts: [
        { name: "vector", length: 2686, topology: "linear", sequence: "A".repeat(2686) },
        { name: "insert", length: 120, topology: "linear", sequence: "C".repeat(120) },
      ],
    };
    const joined = stepMarkdown(ligation);
    expect(joined).toContain("# Ligation: vector_insert");
    expect(joined).toContain("| vector   | 2,686 bp | linear |");
    expect(joined).toContain("<summary>Fragment — vector, 2,686 bp, linear</summary>");
    expect(joined).not.toContain("Template");
  });
});

describe("the pieces a document is built from", () => {
  it("lines a table's columns up in the file itself", () => {
    expect(table(["Name", "Size"], [["a", 1], ["much longer", 2]]).split("\n")).toEqual([
      "| Name        | Size |",
      "| ----------- | ---- |",
      "| a           | 1    |",
      "| much longer | 2    |",
    ]);
  });

  it("keeps a cell from breaking the table it is in", () => {
    expect(table(["A"], [["one | two"]])).toContain("one \\| two");
  });

  it("numbers a sequence in tens, sixty to a line", () => {
    expect(sequenceBlock("ACGTACGTACGTACGT")).toBe("```text\n1 ACGTACGTAC GTACGT\n```");
    const long = sequenceBlock("A".repeat(130));
    expect(long).toContain("\n  1 ");
    expect(long).toContain("\n 61 ");
    expect(long).toContain("\n121 AAAAAAAAAA\n");
  });
});
