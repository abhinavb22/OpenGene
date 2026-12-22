import { describe, expect, it } from "vitest";
import { protocolDocName, protocolMarkdown } from "./protocolDoc";
import { addStep, newStep, runProtocol, setStep, EMPTY_PROTOCOL, type Catalogue, type Protocol } from "./protocol";
import { reverseComplement } from "./seq";
import type { Primer, SeqRecord } from "../types";

// Filler with no site of its own in it, so the only cuts are the ones put
// here on purpose: a random fixture grows a stray EcoRI site soon enough.
const bases = (n: number) => "ACGTTGCA".repeat(Math.ceil(n / 8)).slice(0, n);

const SEQUENCE = bases(100) + "GAATTC" + bases(400) + "GGATCC" + bases(150);
const primer = (name: string, start: number, end: number, strand: "forward" | "reverse"): Primer => ({
  name,
  sequence: strand === "forward" ? SEQUENCE.slice(start, end) : reverseComplement(SEQUENCE.slice(start, end)),
  start,
  end,
  strand,
});
const record: SeqRecord = {
  name: "pTest",
  definition: null,
  accession: null,
  molecule: "DNA",
  topology: "circular",
  sequence: SEQUENCE,
  features: [],
  primers: [],
};
const catalogue: Catalogue = {
  sequences: [{ id: "doc-1", name: "pTest", record }],
  primers: [primer("fwd", 150, 172, "forward"), primer("rev", 400, 422, "reverse")],
  enzymeSet: "commercial",
};
const WHEN = "2026-12-16T10:24:00";

/** A plasmid, cut with two enzymes, with the big piece carried on. */
function design(): Protocol {
  let p = EMPTY_PROTOCOL;
  const source = newStep("source");
  p = setStep(addStep(p, source), source.id, { source: "doc-1" });
  const cut = newStep("digest", [source.id]);
  p = setStep(addStep(p, cut), cut.id, { enzymes: ["EcoRI", "BamHI"], pick: 1 });
  return p;
}

const write = (p: Protocol) =>
  protocolMarkdown(p, runProtocol(p, catalogue), catalogue, { title: "Test plan", created: WHEN });

describe("a design as Markdown", () => {
  it("says at the top what the design makes", () => {
    const text = write(design());
    expect(text.startsWith("# Test plan\n")).toBe(true);
    expect(text).toContain("Runs through: pTest_EcoRI_BamHI_cut (406 bp).");
    expect(text).toContain("- **Written** 16 December 2026, 10:24");
    expect(text).toContain("- **Steps** 2");
    expect(text).toContain("- **Makes** pTest_EcoRI_BamHI_cut (406 bp, linear)");
  });

  it("draws the chart as a diagram, with an arrow for each join", () => {
    const text = write(design());
    expect(text).toContain("```mermaid\nflowchart LR\n");
    expect(text).toContain('s1["1. Input Sequence<br>pTest<br>662 bp"]');
    expect(text).toContain('s2["2. Digest<br>EcoRI + BamHI<br>406 bp"]');
    expect(text).toContain("s1 --> s2");
  });

  it("writes every step out with the choices made in it", () => {
    const text = write(design());
    expect(text).toContain("## 1. Input Sequence — pTest");
    expect(text).toContain("- **Takes** nothing: this is where the design starts");
    expect(text).toContain("## 2. Digest — pTest_EcoRI_BamHI_cut");
    expect(text).toContain("- **Takes** step 1 (Input Sequence)");
    expect(text).toContain("- **Enzymes** EcoRI + BamHI");
    expect(text).toContain("- **Takes fragment** 1, counting from the biggest");
  });

  it("sums the whole scheme up before any of the detail", () => {
    const lines = write(design()).split("\n");
    const head = lines.indexOf("| #   | Step           | Made                  | Size   |");
    expect(head).toBeGreaterThan(0);
    expect(lines[head + 2]).toBe("| 1   | Input Sequence | pTest                 | 662 bp |");
    expect(lines[head + 3]).toBe("| 2   | Digest         | pTest_EcoRI_BamHI_cut | 406 bp |");
    expect(head).toBeLessThan(lines.indexOf("## 1. Input Sequence — pTest"));
  });

  it("gives each step in full, as its own step file would", () => {
    const text = write(design());
    // The digest's fragment, with the ends it was cut with and its sequence.
    expect(text).toContain("### The product");
    expect(text).toContain("- **Ends** EcoRI, 5′ AATT / BamHI, 5′ GATC");
    expect(text).toContain("<summary>Sequence cut — pTest, 662 bp, circular</summary>");
    // A sequence step stands for something already open: nothing to write.
    const source = text.split("## 1. Input Sequence")[1].split("## 2.")[0];
    expect(source).not.toContain("###");
  });

  it("shows the fragments it had to choose between, and which one was taken", () => {
    const text = write(design());
    expect(text).toContain("| 1   | 406 bp · EcoRI / BamHI | yes   |");
    expect(text).toContain("| 2   | 256 bp · BamHI / EcoRI |       |");
  });

  it("ends tidily, with the sequences it made inside the steps that made them", () => {
    const text = write(design());
    expect(text).toContain("### Sequence\n\n```text\n  1 ");
    expect(text.endsWith("(Cloning → Workflow).\n")).toBe(true);
    expect(text).not.toContain("\n\n\n");
  });

  it("says plainly what is stopping a design that cannot run", () => {
    let p = design();
    const second = p.steps[1];
    p = setStep(p, second.id, { enzymes: ["EcoRI"] });
    const text = write(p);
    expect(text).toContain("- **Cannot run** 1 step");
    expect(text).toContain("## What is stopping it");
    expect(text).toContain("| 2. Digest | EcoRI cuts pTest only once");
    expect(text).toContain("classDef broken");
  });

  it("marks a step that is only waiting on the one before it", () => {
    let p = EMPTY_PROTOCOL;
    const source = newStep("source"); // nothing chosen
    p = addStep(p, source);
    const cut = newStep("digest", [source.id]);
    p = setStep(addStep(p, cut), cut.id, { enzymes: ["EcoRI"] });
    const text = write(p);
    expect(text).toContain("- **Waiting** on the step before it");
    expect(text).toContain("classDef waiting");
  });

  it("takes its file name from the plan's title", () => {
    expect(protocolDocName("Coa4 into pTest")).toBe("Coa4_into_pTest.md");
    expect(protocolDocName()).toBe("Cloning_plan.md");
  });
});
