// @vitest-environment jsdom
// The Manual workflow: what the dialogs write down when something is run by
// hand. It is a record, so it is never renamed and never edited here.
import { beforeEach, describe, expect, it } from "vitest";
import sample from "../dev-fixtures/sample_1.json";
import { MANUAL_NAME, useWorkspace } from "./store";
import type { OpenedFile, SeqRecord } from "./types";

const base = sample as unknown as SeqRecord;
const file = (name: string): OpenedFile => ({
  path: `/data/${name}.gbk`,
  fileName: `${name}.gbk`,
  record: { ...base, name },
  recordCount: 1,
});

const ws = () => useWorkspace.getState();
const manual = () => ws().workflows.find((w) => w.manual)!;
const steps = () => manual().protocol.steps;

beforeEach(() => {
  useWorkspace.setState({
    docs: [],
    panes: [null, null, null, null],
    paneCount: 1,
    activePane: 0,
    workflows: [],
    activeWorkflow: null,
    workspaceView: "panes",
  });
});

describe("the Manual workflow", () => {
  it("starts itself on the first hand-run step, without taking over the window", () => {
    const plasmid = ws().addDocument(file("pTest"));
    ws().recordManual({ kind: "pcr", inputs: [plasmid], forward: "fwd", reverse: "rev" });

    expect(ws().workflows).toHaveLength(1);
    expect(manual().name).toBe(MANUAL_NAME);
    // Running a dialog is not a request to be shown a chart.
    expect(ws().workspaceView).toBe("panes");
    expect(ws().activeWorkflow).toBeNull();

    // The sequence it ran on stands at the start, with the PCR hanging off it.
    expect(steps().map((s) => s.kind)).toEqual(["source", "pcr"]);
    expect(steps()[0].source).toBe(String(plasmid));
    expect(steps()[1].inputs).toEqual([steps()[0].id]);
    expect(steps()[1]).toMatchObject({ forward: "fwd", reverse: "rev" });
  });

  it("keeps one Manual workflow, and one Sequence step per sequence it ran on", () => {
    const plasmid = ws().addDocument(file("pTest"));
    ws().recordManual({ kind: "digest", inputs: [plasmid], enzymes: ["EcoRI"], pick: 1 });
    ws().recordManual({ kind: "digest", inputs: [plasmid], enzymes: ["BamHI"], pick: 2 });

    expect(ws().workflows).toHaveLength(1);
    expect(steps().map((s) => s.kind)).toEqual(["source", "digest", "digest"]);
    // Both digests branch off the one sequence, rather than standing it up twice.
    expect(steps()[1].inputs).toEqual([steps()[0].id]);
    expect(steps()[2].inputs).toEqual([steps()[0].id]);
  });

  it("hooks a step onto whatever made what it took in", () => {
    const plasmid = ws().addDocument(file("pTest"));
    const cut = ws().addDocument(file("fragment"), "generated");
    ws().recordManual({ kind: "digest", inputs: [plasmid], output: cut, enzymes: ["EcoRI"], pick: 1 });
    // Ligating that fragment: it came from the digest, so the two join up.
    ws().recordManual({ kind: "ligate", inputs: [cut], pick: 1 });

    const [source, digest, ligate] = steps();
    expect([source.kind, digest.kind, ligate.kind]).toEqual(["source", "digest", "ligate"]);
    expect(ligate.inputs).toEqual([digest.id]);
    expect(manual().outputs).toEqual({ [digest.id]: cut });
  });

  it("will not be renamed", () => {
    const plasmid = ws().addDocument(file("pTest"));
    ws().recordManual({ kind: "pcr", inputs: [plasmid], forward: "fwd", reverse: "rev" });
    ws().renameWorkflow(manual().id, "My design");
    expect(manual().name).toBe(MANUAL_NAME);

    // A workflow of one's own still renames.
    const mine = ws().newWorkflow("Draft");
    ws().renameWorkflow(mine, "My design");
    expect(ws().workflows.find((w) => w.id === mine)!.name).toBe("My design");
  });
});
