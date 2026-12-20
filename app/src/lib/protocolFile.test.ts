import { describe, expect, it } from "vitest";
import { addStep, newStep, runProtocol, type Catalogue, type Protocol } from "./protocol";
import { parseProtocolFile, protocolJson } from "./protocolFile";
import type { SeqRecord } from "../types";

const record = {
  name: "tmpl",
  definition: null,
  accession: null,
  molecule: null,
  topology: "circular",
  sequence: "ACGTTGCA".repeat(20),
  features: [],
  primers: [],
} as unknown as SeqRecord;

const catalogue: Catalogue = { sequences: [{ id: "1", name: "tmpl", record }], primers: [], enzymeSet: "commercial" };

describe("workflow file", () => {
  it("round-trips the design and keeps new step ids clear of loaded ones", () => {
    const a = newStep("source");
    a.source = "1";
    const d = newStep("digest", [a.id]);
    d.enzymes = ["EcoRI"];
    d.pick = 2;
    const protocol: Protocol = addStep(addStep({ steps: [] }, a), d);
    const text = protocolJson(protocol, runProtocol(protocol, catalogue), catalogue, { title: "T" });
    const loaded = parseProtocolFile(text);
    expect(loaded.title).toBe("T");
    expect(loaded.protocol.steps.map((s) => [s.id, s.kind, s.inputs, s.enzymes, s.pick])).toEqual([
      [a.id, "source", [], undefined, undefined],
      [d.id, "digest", [a.id], ["EcoRI"], 2],
    ]);
    expect(loaded.sources[a.id].record?.sequence).toBe(record.sequence);
    expect(newStep("pcr").id).not.toBe(a.id);
  });
  it("rejects other files", () => {
    expect(() => parseProtocolFile("{}")).toThrow(/not an OpenGene/);
    expect(() => parseProtocolFile("nope")).toThrow(/valid JSON/);
  });
});
