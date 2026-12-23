import { describe, expect, it } from "vitest";
import { FILE_PROTOCOL_VERSION, buildWorkspaceFile, isWorkspacePath, parseWorkspaceFile, primerLibrary, remapWorkflow } from "./workspaceFile";
import type { SeqRecord } from "../types";

const rec = (name: string, primers: SeqRecord["primers"] = []): SeqRecord => ({
  name, definition: null, accession: null, molecule: null, topology: "circular",
  sequence: "ACGTTGCA".repeat(10), features: [], primers,
});
const primer = { name: "F1", sequence: "ACGTTG", start: 0, end: 6, strand: "forward" } as never;

describe("workspace file", () => {
  it("round-trips sequences, primers and workflows, remapping ids", () => {
    const file = buildWorkspaceFile({
      name: "W",
      docs: [
        { id: 3, fileName: "a.gb", edited: false, record: rec("a", [primer]) },
        { id: 4, fileName: "b.gb", edited: true, record: rec("b", [primer]) },
      ],
      workflows: [{ id: 1, name: "F", protocol: { steps: [{ id: "s1", kind: "source", inputs: [], source: "3" } as never] }, outputs: { s1: 4 } }],
    });
    const back = parseWorkspaceFile(JSON.stringify(file));
    expect(back.sequences).toHaveLength(2);
    expect(back.primers).toHaveLength(1);
    expect(back.primers[0].on).toEqual(["a", "b"]);
    const m = remapWorkflow(back.workflows[0], new Map([[3, 10], [4, 11]]));
    expect(m.protocol.steps[0].source).toBe("10");
    expect(m.outputs).toEqual({ s1: 11 });
  });
  it("knows its files by .ogp, and by the older .ogspace", () => {
    expect(["/a/W.ogp", "/a/W.OGP", "/a/W.ogspace", "/a/W.gb"].map(isWorkspacePath)).toEqual([true, true, true, false]);
  });
  it("rejects other files", () => {
    expect(() => parseWorkspaceFile("{}")).toThrow();
    expect(() => parseWorkspaceFile("nope")).toThrow();
  });
  it("writes file_protocol_version, and refuses a newer or unreadable one", () => {
    const file = buildWorkspaceFile({ name: "W", docs: [], workflows: [] });
    expect(file.file_protocol_version).toBe(FILE_PROTOCOL_VERSION);
    const as = (v: unknown) => JSON.stringify({ ...file, file_protocol_version: v });
    expect(() => parseWorkspaceFile(as(FILE_PROTOCOL_VERSION + 1))).toThrow(/newer OpenGene/);
    expect(() => parseWorkspaceFile(as("two"))).toThrow(/file_protocol_version/);
  });
  it("brings every older version up to the current one", () => {
    const old = {
      format: "opengene-workspace",
      name: "Old",
      sequences: [{ id: 1, fileName: "a.gb", edited: false, record: rec("a", [primer]) }],
    };
    for (const stamp of [{}, { version: 1 }]) {
      const back = parseWorkspaceFile(JSON.stringify({ ...old, ...stamp }));
      expect(back.file_protocol_version).toBe(FILE_PROTOCOL_VERSION);
      expect(back).not.toHaveProperty("version");
      expect(back.sequences[0].role).toBe("source");
      expect(back.primers[0].on).toEqual(["a"]);
      expect(back.workflows).toEqual([]);
    }
  });
  it("dedupes the primer library", () => {
    expect(primerLibrary([{ record: rec("a", [primer]) }, { record: rec("a", [primer]) }])).toHaveLength(1);
  });
});
