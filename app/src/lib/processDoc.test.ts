import { describe, expect, it } from "vitest";
import { printedIn, processAddition, processDocName, processMarkdown, processStep, stepsIn } from "./processDoc";
import type { Step } from "./steps";

const WHEN = "2026-12-16T10:24:00";
const LATER = "2026-12-16T11:02:00";

const pcr: Step = {
  format: "opengene.step",
  version: 1,
  kind: "pcr",
  name: "PCR_pTest",
  summary: "PCR on pTest with f1 and r1",
  created: WHEN,
  template: { name: "pTest", length: 600, topology: "circular", sequence: "ACGT".repeat(150) },
  primers: [{ name: "f1", sequence: "ACGTACGTACGTACGTACGTAC", strand: "forward", bindsAt: { start: 1, end: 22 } }],
  product: {
    name: "PCR_pTest",
    length: 120,
    topology: "linear",
    sequence: "ACGT".repeat(30),
    features: [],
  },
};
const cut: Step = {
  ...pcr,
  kind: "digest",
  name: "PCR_pTest_EcoRI_BamHI_digest",
  summary: "PCR_pTest cut with EcoRI and BamHI: 2 fragments, 1 kept",
  created: LATER,
  enzymes: ["EcoRI", "BamHI"],
  primers: undefined,
  product: undefined,
  products: [{ ...pcr.product!, name: "PCR_pTest_EcoRI_BamHI_cut", ends: { left: "EcoRI, 5′ AATT", right: "BamHI, 5′ GATC" } }],
};

describe("a whole process in one file", () => {
  const text = processMarkdown([pcr, cut], { title: "Coa4 into pTest", created: WHEN });

  it("opens with the scheme, before any of the detail", () => {
    expect(text.startsWith("# Coa4 into pTest\n\n2 steps, in the order they were run.\n")).toBe(true);
    expect(text).toContain("- **Started** 16 December 2026, 10:24");
    expect(text).toContain("- **Ends with** PCR_pTest_EcoRI_BamHI_cut — 120 bp");
    expect(text).toContain("| 1   | PCR                | PCR_pTest                 | 120 bp |");
    expect(text).toContain("| 2   | Restriction digest | PCR_pTest_EcoRI_BamHI_cut | 120 bp |");
  });

  it("numbers the steps, and gives each one in full", () => {
    expect(text).toContain("## 1. PCR — PCR_pTest");
    expect(text).toContain("### Primers");
    expect(text).toContain("## 2. Restriction digest — PCR_pTest_EcoRI_BamHI_cut");
    expect(text).toContain("- **Ends** EcoRI, 5′ AATT / BamHI, 5′ GATC");
    // Inside a process the step's own parts sit one level down.
    expect(text).not.toContain("\n## Primers");
    expect(text).not.toContain("\n\n\n");
  });

  it("drops the per-step date, since the process has one of its own", () => {
    expect(processStep(pcr, 1)).not.toContain("**Made**");
    expect(processStep(pcr, 1).startsWith("## 1. PCR — PCR_pTest\n")).toBe(true);
  });

  it("takes its name from the title", () => {
    expect(processDocName("Coa4 into pTest")).toBe("Coa4_into_pTest.md");
  });
});

describe("growing a process file a step at a time", () => {
  it("writes the header with the first step, and nothing but the step after that", () => {
    const first = processAddition("", pcr, "Coa4 into pTest");
    expect(first.startsWith("# Coa4 into pTest\n")).toBe(true);
    expect(first).toContain("## 1. PCR — PCR_pTest");
    // Nothing is claimed about steps that have not been run yet.
    expect(first).toContain("Each PCR, digest and ligation is added here as it is run.");
    expect(first).not.toContain("| 1   |");

    const second = processAddition(first, cut);
    expect(second.startsWith("\n## 2. Restriction digest")).toBe(true);
    expect(second).not.toContain("# Coa4 into pTest");
  });

  it("counts what is in the file already, however it was made", () => {
    expect(stepsIn("")).toBe(0);
    const grown = processAddition("", pcr) + processAddition(processAddition("", pcr), cut);
    expect(stepsIn(grown)).toBe(2);
    // A heading that is not a step's is not counted.
    expect(stepsIn("## Notes\n\n## 1. PCR — x\n")).toBe(1);
  });

  it("leaves exactly one blank line between steps, whatever the file ends with", () => {
    for (const ending of ["", "\n", "\n\n"]) {
      const file = `# A process\n\n## 1. PCR — PCR_pTest${ending}`;
      expect(`${file}${processAddition(file, cut)}`).toContain("PCR_pTest\n\n## 2. Restriction digest");
    }
  });
});

describe("sequences a document has written out already", () => {
  it("points back at the step that holds one instead of repeating it", () => {
    const text = processMarkdown([pcr, cut], { title: "Twice", created: WHEN });
    // Both steps work on pTest: step 1 writes it out, step 2 says where.
    expect(text.match(/<summary>Template — pTest, 600 bp/g)).toHaveLength(1);
    expect(text).toContain("- **Sequence cut** pTest — 600 bp, circular, written out in step 1");
    expect(text).not.toContain("<summary>Sequence cut");
  });

  it("reads what is in the file already before adding the next step", () => {
    const first = processAddition("", pcr, "Twice");
    expect(printedIn(first).get("PCR_pTest")).toBe(1);
    expect(printedIn(first).get("pTest")).toBe(1);
    // The digest takes in what the PCR made, which step 1 already holds.
    const second = processAddition(first, { ...cut, template: { ...pcr.product! } });
    expect(second).toContain("- **Sequence cut** PCR_pTest — 120 bp, linear, written out in step 1");
    expect(second).not.toContain("<summary>Sequence cut");
  });
});
