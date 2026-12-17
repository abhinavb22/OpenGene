import { describe, expect, it } from "vitest";
import { digest, findEnzyme } from "./digest";
import { ligations } from "./ligate";
import { pcrProducts } from "./pcr";
import { digestStep, ligationStep, pcrStep, stepFileName, stepText, STEP_FORMAT, type Step } from "./steps";
import type { Feature, Primer, SeqRecord } from "../types";

/** Bases with no repeats in them, so a primer anneals in one place only. */
let seed = 3;
const pad = (n: number) => {
  let out = "";
  for (let i = 0; i < n; i++) {
    seed = (seed * 48271) % 2147483647;
    out += "ACGT"[seed % 4];
  }
  return out;
};

const feature = (start: number, end: number, label: string): Feature => ({
  kind: "CDS",
  label,
  strand: "forward",
  qualifiers: [],
  location: { raw: "", spans: [{ start, end, strand: "forward", partialStart: false, partialEnd: false }] },
});

const template: SeqRecord = {
  name: "pUC19",
  definition: null,
  accession: null,
  molecule: "DNA",
  topology: "circular",
  sequence: pad(100) + "GAATTC" + pad(400) + "GGATCC" + pad(100),
  features: [feature(150, 300, "AmpR"), feature(50, 200, "cut-through")],
  primers: [],
};

const forward: Primer = { name: "f1", sequence: template.sequence.slice(120, 142), start: 120, end: 142, strand: "forward" };
const reverse: Primer = {
  name: "r1",
  // The reverse primer is the bottom strand of the stretch ending at 420.
  sequence: template.sequence
    .slice(398, 420)
    .split("")
    .reverse()
    .map((b) => ({ A: "T", C: "G", G: "C", T: "A" })[b] ?? b)
    .join(""),
  start: 398,
  end: 420,
  strand: "reverse",
};

function parsed(step: Step): Step {
  return JSON.parse(stepText(step)) as Step;
}

describe("a PCR step", () => {
  const product = pcrProducts(template, forward, reverse)[0];

  it("holds the template, both primers and the product", () => {
    const step = parsed(pcrStep(template, forward, reverse, product));
    expect(step.format).toBe(STEP_FORMAT);
    expect(step.kind).toBe("pcr");
    expect(step.name).toBe("PCR_pUC19");
    expect(step.summary).toBe("PCR on pUC19 with f1 and r1");
    expect(step.template).toMatchObject({ name: "pUC19", topology: "circular", length: template.sequence.length });
    expect(step.primers!.map((p) => p.name)).toEqual(["f1", "r1"]);
    expect(step.primers![0]).toMatchObject({ strand: "forward", bindsAt: { start: 121, end: 142 } });
    expect(step.product).toMatchObject({ name: "PCR_pUC19", topology: "linear", length: product.sequence.length });
    expect(step.product!.sequence).toBe(product.sequence);
    expect(new Date(step.created).getFullYear()).toBeGreaterThan(2000);
  });

  it("holds the product's features, 1-based, and nothing else's", () => {
    const step = parsed(pcrStep(template, forward, reverse, product));
    expect(step.product!.features).toHaveLength(product.record.features.length);
    const amp = step.product!.features.find((f) => f.label === "AmpR")!;
    expect(amp.kind).toBe("CDS");
    const kept = product.record.features.find((f) => f.label === "AmpR")!;
    expect(amp.spans[0].start).toBe(kept.location.spans[0].start + 1); // 1-based, as GenBank writes it
    expect(amp.spans[0].partial).toBe(false); // this one was amplified whole
    // One the primers cut through is marked, so a reader knows it is a piece.
    expect(step.product!.features.find((f) => f.label === "cut-through")!.spans[0].partial).toBe(true);
    // The template's own features are not copied in.
    expect(JSON.stringify(step.template)).not.toContain("AmpR");
  });

  it("is named after the product", () => {
    expect(stepFileName(pcrStep(template, forward, reverse, product))).toBe("PCR_pUC19.json");
  });
});

describe("a digest step", () => {
  const fragments = digest(template, [findEnzyme("EcoRI", "commercial")!, findEnzyme("BamHI", "commercial")!]);

  it("says what was cut, with what, and keeps only the fragments taken", () => {
    const step = parsed(digestStep(template, ["EcoRI", "BamHI"], [fragments[0]], fragments));
    expect(step.kind).toBe("digest");
    expect(step.name).toBe("pUC19_EcoRI_BamHI_digest");
    expect(step.summary).toBe("pUC19 cut with EcoRI and BamHI: 2 fragments, 1 kept");
    expect(step.enzymes).toEqual(["EcoRI", "BamHI"]);
    expect(step.products).toHaveLength(1);
    expect(step.products![0].name).toBe(fragments[0].record.name);
    expect(step.products![0].ends).toEqual({ left: "EcoRI, 5′ AATT", right: "BamHI, 5′ GATC" });
  });
});

describe("a ligation step", () => {
  const fragments = digest(template, [findEnzyme("EcoRI", "commercial")!, findEnzyme("BamHI", "commercial")!]).map(
    (f) => f.record,
  );

  it("lists what went in and what came out", () => {
    const product = ligations(fragments).find((p) => p.circular)!;
    const step = parsed(ligationStep(fragments, product));
    expect(step.kind).toBe("ligation");
    expect(step.parts!.map((p) => p.name)).toEqual(fragments.map((f) => f.name));
    expect(step.product!.topology).toBe("circular");
    expect(step.product!.length).toBe(template.sequence.length);
    expect(step.summary).toContain("ligated into a circular");
  });
});

describe("the file itself", () => {
  it("is readable JSON, ending in a newline", () => {
    const text = stepText(pcrStep(template, forward, reverse, pcrProducts(template, forward, reverse)[0]));
    expect(text.endsWith("}\n")).toBe(true);
    expect(text.split("\n")[1]).toMatch(/^ {2}"format"/); // indented, not one long line
    expect(() => JSON.parse(text)).not.toThrow();
  });
});
