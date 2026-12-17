import { describe, expect, it } from "vitest";
import { PROTOCOL_FORMAT, protocolData, protocolFileName, protocolJson } from "./protocolFile";
import { addStep, newStep, runProtocol, setStep, EMPTY_PROTOCOL, type Catalogue, type Protocol } from "./protocol";
import type { SeqRecord } from "../types";

const bases = (n: number) => "ACGTTGCA".repeat(Math.ceil(n / 8)).slice(0, n);
const SEQUENCE = bases(100) + "GAATTC" + bases(400) + "GGATCC" + bases(150);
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
const catalogue: Catalogue = { sequences: [{ id: "doc-1", name: "pTest", record }], primers: [], enzymeSet: "commercial" };
const WHEN = "2026-12-16T10:24:00";

function design(enzymes = ["EcoRI", "BamHI"]): Protocol {
  let p = EMPTY_PROTOCOL;
  const source = newStep("source");
  p = setStep(addStep(p, source), source.id, { source: "doc-1" });
  const cut = newStep("digest", [source.id]);
  return setStep(addStep(p, cut), cut.id, { enzymes, pick: 2 });
}

const data = (p: Protocol) => protocolData(p, runProtocol(p, catalogue), catalogue, { title: "Test plan", created: WHEN });

describe("a design as data", () => {
  it("says what it is, and what the design is called", () => {
    const file = data(design());
    expect(file.format).toBe(PROTOCOL_FORMAT);
    expect(file.version).toBe(1);
    expect(file.title).toBe("Test plan");
    expect(file.created).toBe(WHEN);
    expect(file.summary).toContain("Runs through:");
  });

  it("keeps every choice the step was given, so the design can be built again", () => {
    const [source, cut] = data(design()).steps;
    expect(source).toMatchObject({ number: 1, kind: "source", inputs: [], sequence: "pTest" });
    expect(cut).toMatchObject({
      number: 2,
      kind: "digest",
      label: "Digest",
      inputs: [source.id],
      enzymes: ["EcoRI", "BamHI"],
      pick: 2,
    });
  });

  it("records what each step made, and what it chose between", () => {
    const [, cut] = data(design()).steps;
    expect(cut.gives).toEqual({ name: "pTest_BamHI_EcoRI_cut", length: 256, topology: "linear" });
    expect(cut.choices).toEqual(["406 bp · EcoRI / BamHI", "256 bp · BamHI / EcoRI"]);
    expect(cut.error).toBeNull();
  });

  it("carries the sequence of what the design ends with, and nothing in between", () => {
    const file = data(design());
    expect(file.makes).toHaveLength(1);
    expect(file.makes[0].sequence).toHaveLength(256);
    // The plasmid that went in is named, not copied.
    expect(JSON.stringify(file.steps)).not.toContain(SEQUENCE.slice(0, 60));
  });

  it("says plainly what failed", () => {
    const file = data(design(["EcoRI"]));
    expect(file.failed).toHaveLength(1);
    expect(file.failed[0]).toContain("2. Digest: EcoRI cuts pTest only once");
    expect(file.steps[1].gives).toBeNull();
    expect(file.makes).toEqual([]);
  });

  it("writes itself as JSON that can be read as it is", () => {
    const text = protocolJson(design(), runProtocol(design(), catalogue), catalogue, { title: "Test plan" });
    expect(text.endsWith("}\n")).toBe(true);
    expect(text.split("\n")[1]).toBe('  "format": "opengene.protocol",');
    expect(JSON.parse(text).steps).toHaveLength(2);
  });

  it("takes its file name from the title", () => {
    expect(protocolFileName("Coa4 into pTest")).toBe("Coa4_into_pTest.json");
  });
});
