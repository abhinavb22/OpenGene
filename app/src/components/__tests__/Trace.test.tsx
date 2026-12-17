// @vitest-environment jsdom
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { TraceView } from "../TraceView";
import { TraceDialog } from "../TraceDialog";
import { DocContext, activeDocStore, useWorkspace } from "../../store";
import { placeTrace } from "../../lib/trace";
import type { Alignment, Feature, SeqRecord, Topology, Trace } from "../../types";

/** What the Rust core would answer; set per test. */
let found: Alignment | null = null;
const chosen: { value: { path: string; fileName: string; record: SeqRecord; recordCount: number } | null } = { value: null };
vi.mock("../../api", () => ({
  alignTrace: async () => found,
  chooseTraceFile: async () => chosen.value,
  windowKind: "workspace",
  inDesktopApp: true,
}));

const feature = (start: number, end: number, label: string): Feature => ({
  kind: "CDS",
  label,
  strand: "forward",
  qualifiers: [],
  location: { raw: "", spans: [{ start, end, strand: "forward", partialStart: false, partialEnd: false }] },
});

const record = (name: string, sequence: string, topology: Topology = "circular", features: Feature[] = []): SeqRecord => ({
  name,
  definition: null,
  accession: null,
  molecule: "DNA",
  topology,
  sequence,
  features,
  primers: [],
});

/** A read of ten bases, each with a clean peak of its own. */
function trace(sequence: string, name = "well-A1"): Trace {
  const total = sequence.length * 10 + 20;
  const flat = () => new Array(total).fill(4);
  const channels = { a: flat(), c: flat(), g: flat(), t: flat() };
  const peaks = sequence.split("").map((_, i) => 10 + i * 10);
  sequence.split("").forEach((base, i) => {
    channels[base.toLowerCase() as "a" | "c" | "g" | "t"][peaks[i]] = 900;
  });
  return { name, sequence, quality: sequence.split("").map(() => 45), peaks, channels, machine: "3730xl", run: "2026-12-01" };
}

const alignment = (over: Partial<Alignment> = {}): Alignment => ({
  start: 10,
  end: 20,
  strand: "forward",
  readStart: 0,
  readEnd: 10,
  matches: 10,
  mismatches: 0,
  gaps: 0,
  score: 20,
  ops: [{ kind: "match", len: 10 }],
  ...over,
});

function openWorkspace(records: SeqRecord[]) {
  useWorkspace.setState({ docs: [], panes: [null, null, null, null], paneCount: 1, activePane: 0, notice: null, error: null });
  for (const r of records) {
    useWorkspace.getState().addDocument({ path: `/reads/${r.name}`, fileName: `${r.name}.gb`, record: r, recordCount: 1 });
  }
}

/** The trace view of whichever sequence is in the first pane. */
function showTrace() {
  const store = activeDocStore()!;
  return render(
    <DocContext.Provider value={store}>
      <TraceView />
    </DocContext.Provider>,
  );
}

beforeAll(() => {
  window.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver;
});
afterEach(() => {
  cleanup();
  found = null;
  chosen.value = null;
});

describe("a trace file on its own", () => {
  it("draws the called bases and a line for each dye", () => {
    const read = trace("ACGTACGTAC");
    openWorkspace([{ ...record("well-A1", read.sequence, "linear"), trace: read }]);
    const { container } = showTrace();
    expect(screen.getByText(/10 bases/)).toBeTruthy();
    expect(screen.getByText(/3730xl/)).toBeTruthy();
    expect(container.querySelectorAll("path.trace-line")).toHaveLength(4);
    expect([...container.querySelectorAll("text.trace-call")].map((t) => t.textContent).join("")).toBe("ACGTACGTAC");
  });

  it("has nothing to line it up against, so shows no sequence over it", () => {
    const read = trace("ACGTACGTAC");
    openWorkspace([{ ...record("well-A1", read.sequence, "linear"), trace: read }]);
    const { container } = showTrace();
    expect(container.querySelectorAll("text.trace-reference")).toHaveLength(0);
  });
});

describe("a trace on a sequence", () => {
  const plasmid = record("pTest", "TTTTTTTTTT" + "ACGTACGTAC" + "TTTTTTTTTT", "circular", [feature(8, 24, "insert")]);

  function withRead(read: Trace, over: Partial<Alignment> = {}) {
    openWorkspace([plasmid]);
    const store = activeDocStore()!;
    act(() => store.getState().addTrace(placeTrace(read, alignment(over), "/reads/well-A1.ab1")));
    return store;
  }

  it("shows the sequence's own bases over the read, and what it is sitting on", () => {
    withRead(trace("ACGTACGTAC"));
    const { container } = showTrace();
    expect([...container.querySelectorAll("text.trace-reference")].map((t) => t.textContent).join("")).toBe("ACGTACGTAC");
    expect(screen.getByText(/11–20 →/)).toBeTruthy();
    expect(screen.getByText(/100.0% matching/)).toBeTruthy();
  });

  it("marks the bases the read disagrees with", () => {
    withRead(trace("ACGTAAGTAC"), { matches: 9, mismatches: 1 });
    const { container } = showTrace();
    expect(container.querySelectorAll("rect.trace-mismatch")).toHaveLength(1);
  });

  it("names the features the read runs through", () => {
    withRead(trace("ACGTACGTAC"));
    const { container } = showTrace();
    // The bar carries the name, and a tooltip for when it is too small to.
    // The trace's own mark is a feature too, so it shows alongside.
    const labels = [...container.querySelectorAll("text.trace-feature-label")].map((t) => t.textContent);
    expect(labels).toContain("insert");
    expect(labels).toContain("well-A1");
    expect(container.querySelector("g.trace-feature title")?.textContent).toBe("insert");
  });

  it("wraps a long read into rows, each with the features it runs through", () => {
    const seq = "T".repeat(10) + "ACGT".repeat(40) + "T".repeat(10);
    const long = record("pLong", seq, "circular", [feature(10, 90, "first half"), feature(90, 170, "second half")]);
    openWorkspace([long]);
    const store = activeDocStore()!;
    const read = trace(seq.slice(10, 170));
    act(() =>
      store.getState().addTrace(
        placeTrace(read, alignment({ start: 10, end: 170, readStart: 0, readEnd: 160, matches: 160, ops: [{ kind: "match", len: 160 }] })),
      ),
    );
    const { container } = showTrace();
    const rows = container.querySelectorAll("svg.trace-row");
    expect(rows.length).toBeGreaterThan(1);
    // Each row says where it starts, and no row is wider than the pane.
    const numbers = [...container.querySelectorAll("text.trace-rownum")].map((t) => Number(t.textContent));
    expect(numbers[0]).toBe(11);
    expect(numbers[1]).toBe(11 + 50);
    const labels = [...container.querySelectorAll("text.trace-feature-label")].map((t) => t.textContent);
    expect(labels).toContain("first half");
    expect(labels).toContain("second half");
  });

  it("selects the base that was clicked, so the other views follow", () => {
    const store = withRead(trace("ACGTACGTAC"));
    const { container } = showTrace();
    const hits = container.querySelectorAll("rect.trace-hit");
    fireEvent.click(hits[2]);
    expect(store.getState().selection).toEqual({ start: 12, end: 13 });
  });

  it("takes the trace off again when asked", () => {
    const store = withRead(trace("ACGTACGTAC"));
    expect(store.getState().doc.record.features).toHaveLength(2); // the insert, and the trace's own mark
    showTrace();
    fireEvent.click(screen.getByRole("button", { name: "Remove" }));
    expect(store.getState().doc.record.traces).toHaveLength(0);
    expect(store.getState().doc.record.features).toHaveLength(1);
  });

  it("draws a read off the bottom strand turned over", () => {
    // GTACGTACGT is the other strand of ACGTACGTAC, so turned over it reads
    // the same way as the sequence.
    withRead(trace("GTACGTACGT"), { strand: "reverse" });
    const { container } = showTrace();
    expect([...container.querySelectorAll("text.trace-call")].map((t) => t.textContent).join("")).toBe("ACGTACGTAC");
    expect(screen.getByText(/11–20 ←/)).toBeTruthy();
  });
});

describe("adding a trace", () => {
  const plasmid = record("pTest", "TTTTTTTTTT" + "ACGTACGTAC" + "TTTTTTTTTT");

  it("offers the trace files already open and says where the read sits", async () => {
    const read = trace("ACGTACGTAC");
    openWorkspace([{ ...record("well-A1", read.sequence, "linear"), trace: read }, plasmid]);
    found = alignment();
    await act(async () => {
      render(<TraceDialog />);
      useWorkspace.getState().openTraceDialog(true);
    });
    expect(screen.getByRole("option", { name: /well-A1 \(10 bases\)/ })).toBeTruthy();
    expect(await screen.findByText("11–20 →")).toBeTruthy();
    expect(screen.getByText(/top/)).toBeTruthy();
  });

  it("puts it on the sequence, with a feature marking where it sits", async () => {
    const read = trace("ACGTACGTAC");
    openWorkspace([{ ...record("well-A1", read.sequence, "linear"), trace: read }, plasmid]);
    found = alignment();
    await act(async () => {
      render(<TraceDialog />);
      useWorkspace.getState().openTraceDialog(true);
    });
    await act(async () => void fireEvent.click(screen.getByRole("button", { name: "Add" })));
    const target = useWorkspace.getState().docs.find((d) => d.store.getState().doc.record.name === "pTest")!.store.getState().doc.record;
    expect(target.traces).toHaveLength(1);
    expect(target.features.map((f) => f.label)).toEqual(["well-A1"]);
    expect(useWorkspace.getState().traceDialog).toBe(false);
  });

  it("can leave the sequence unmarked", async () => {
    const read = trace("ACGTACGTAC");
    openWorkspace([{ ...record("well-A1", read.sequence, "linear"), trace: read }, plasmid]);
    found = alignment();
    await act(async () => {
      render(<TraceDialog />);
      useWorkspace.getState().openTraceDialog(true);
    });
    fireEvent.click(screen.getByLabelText("Mark where it sits with a feature"));
    await act(async () => void fireEvent.click(screen.getByRole("button", { name: "Add" })));
    const target = useWorkspace.getState().docs.find((d) => d.store.getState().doc.record.name === "pTest")!.store.getState().doc.record;
    expect(target.traces).toHaveLength(1);
    expect(target.features).toHaveLength(0);
  });

  it("says so when the read does not match the sequence", async () => {
    const read = trace("ACGTACGTAC");
    openWorkspace([{ ...record("well-A1", read.sequence, "linear"), trace: read }, plasmid]);
    found = null;
    await act(async () => {
      render(<TraceDialog />);
      useWorkspace.getState().openTraceDialog(true);
    });
    expect(await screen.findByText(/does not match pTest anywhere/)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Add" }).hasAttribute("disabled")).toBe(true);
  });
});
