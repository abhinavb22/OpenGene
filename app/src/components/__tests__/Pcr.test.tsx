// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import sample from "../../../dev-fixtures/sample_with_primers.json";
import type { OpenedFile, SeqRecord } from "../../types";

const calls: { cmd: string; args: Record<string, unknown> }[] = [];
vi.mock("@tauri-apps/api/core", () => ({
  invoke: async (cmd: string, args: Record<string, unknown> = {}) => {
    calls.push({ cmd, args });
    return null;
  },
}));
vi.mock("@tauri-apps/plugin-dialog", () => ({ save: async () => null, open: async () => null, ask: async () => true }));
(window as unknown as Record<string, unknown>).__TAURI_INTERNALS__ = {};
vi.mock("@tauri-apps/api/window", () => ({ getCurrentWindow: () => ({ label: "workspace-1", setTitle: async () => {} }) }));
vi.mock("@tauri-apps/api/webview", () => ({ getCurrentWebview: () => ({ onDragDropEvent: async () => () => {} }) }));
vi.mock("@tauri-apps/api/event", () => ({ emit: async () => {}, listen: async () => () => {} }));

const { useWorkspace } = await import("../../store");
const { PcrDialog } = await import("../PcrDialog");
const { useTmSettings } = await import("../../tmSettings");
const { reverseComplement } = await import("../../lib/seq");

const record = sample as unknown as SeqRecord;
const seq = record.sequence;
const [fwd, rev] = record.primers;

const open = (...records: SeqRecord[]) => {
  useWorkspace.setState({ docs: [], panes: [null, null, null, null], paneCount: 1, activePane: 0, pcrDialog: false });
  records.forEach((r, i) =>
    useWorkspace.getState().addDocument({ path: `/d/${i}.gbk`, fileName: `${r.name}.gbk`, record: r, recordCount: 1 }),
  );
  useWorkspace.getState().openPcrDialog(true);
  return render(<PcrDialog />);
};

beforeEach(() => {
  calls.length = 0;
  useTmSettings.setState({ method: "builtin" }); // no network from the tests
});
afterEach(cleanup);

/** The product the PCR made, which a project space keeps in its own list. */
function openedDoc(): OpenedFile {
  const docs = useWorkspace.getState().docs;
  return docs[docs.length - 1].store.getState().doc;
}

describe("simulating a PCR", () => {
  it("starts from the open sequence and its two primers", () => {
    open(record);
    expect(screen.getByLabelText("Template")).toBeTruthy();
    expect((screen.getByLabelText("Forward primer") as HTMLSelectElement).selectedOptions[0].text).toMatch(/Coa4-fwd/);
    expect((screen.getByLabelText("Reverse primer") as HTMLSelectElement).selectedOptions[0].text).toMatch(/Coa4-rev/);

    // 1817..2076 of the template, plus 12 bases of overhang at each end.
    expect(screen.getByText("Product").parentElement!.textContent).toContain("284 bp");
    expect(screen.getByText("From template").parentElement!.textContent).toContain("260 bp");
    expect(screen.getByText("Added by primers").parentElement!.textContent).toContain("24 nt");
  });

  it("keeps the fragment in the project space", async () => {
    open(record);
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Run PCR" })));

    // It stays here, ready for the next step, rather than opening on its own.
    expect(calls.some((c) => c.cmd === "new_window")).toBe(false);
    expect(useWorkspace.getState().docs).toHaveLength(2);
    const doc = openedDoc();
    expect(doc.path).toBe(""); // nothing to save back to yet
    expect(doc.record.topology).toBe("linear");
    expect(doc.record.sequence).toBe(
      fwd.sequence.slice(0, 12) + seq.slice(1816, 2076) + reverseComplement(rev.sequence.slice(0, 12)),
    );
    expect(doc.record.sequence).toHaveLength(284);
    // Both primers come with it, at the ends.
    expect(doc.record.primers.map((p) => [p.name, p.start, p.end, p.strand])).toEqual([
      ["Coa4-fwd", 12, 37, "forward"],
      ["Coa4-rev", 247, 272, "reverse"],
    ]);
    // The dialog closes once it has run.
    expect(useWorkspace.getState().pcrDialog).toBe(false);
  });

  it("takes the template from one sequence and the primers from another", async () => {
    const primersOnly: SeqRecord = { ...record, name: "oligos", sequence: record.sequence, features: [] };
    const bareTemplate: SeqRecord = { ...record, name: "template", primers: [] };
    open(bareTemplate, primersOnly);
    // The active pane's sequence is the template; its primers are gone, but
    // the other file's are still on offer.
    expect((screen.getByLabelText("Forward primer") as HTMLSelectElement).selectedOptions[0].text).toMatch(/Coa4-fwd/);
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Run PCR" })));
    expect(openedDoc().record.sequence).toHaveLength(284);
  });

  it("says so when the primers cannot make a product", () => {
    const [, reverse] = record.primers;
    // Point the "reverse" primer the same way as the forward one.
    const broken: SeqRecord = {
      ...record,
      primers: [record.primers[0], { ...reverse, sequence: seq.slice(3000, 3025), start: 3000, end: 3025 }],
    };
    open(broken);
    expect(screen.getByText(/does not anneal to the bottom strand/)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Run PCR" }).hasAttribute("disabled")).toBe(true);
  });

  it("carries the template's features into the fragment", async () => {
    open(record);
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Run PCR" })));
    const kept = openedDoc().record.features;
    const inside = record.features.filter((f) =>
      f.location.spans.some((s) => s.start < 2076 && s.end > 1816),
    );
    expect(kept).toHaveLength(inside.length);
    expect(kept.length).toBeGreaterThan(0);
    for (const feature of kept) {
      for (const span of feature.location.spans) {
        expect(span.start).toBeGreaterThanOrEqual(0);
        expect(span.end).toBeLessThanOrEqual(284);
      }
    }
  });
});
