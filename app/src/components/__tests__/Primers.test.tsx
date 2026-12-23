// @vitest-environment jsdom
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, screen, within } from "@testing-library/react";
import sample from "../../../dev-fixtures/sample_1.json";
import type { SeqRecord } from "../../types";

const calls: { cmd: string; args: Record<string, unknown> }[] = [];
let savePath: string | null = "/d/out.gb";
vi.mock("@tauri-apps/api/core", () => ({
  invoke: async (cmd: string, args: Record<string, unknown> = {}) => {
    calls.push({ cmd, args });
    if (cmd === "save_sequence_file") return String(args.path).split("/").pop();
    return null;
  },
}));
vi.mock("@tauri-apps/plugin-dialog", () => ({
  save: async (opts: Record<string, unknown>) => {
    calls.push({ cmd: "dialog:save", args: opts });
    return savePath;
  },
  open: async () => null,
  ask: async () => true,
  message: async () => {},
}));

// api.ts decides at import time whether it is running in the desktop app.
(window as unknown as Record<string, unknown>).__TAURI_INTERNALS__ = {};
vi.mock("@tauri-apps/api/window", () => ({ getCurrentWindow: () => ({ label: "main", setTitle: async () => {} }) }));
vi.mock("@tauri-apps/api/webview", () => ({ getCurrentWebview: () => ({ onDragDropEvent: async () => () => {} }) }));
// A stand-in event bus: what the window sends, and a way to send to it.
const bus: { event: string; payload: unknown }[] = [];
const listeners = new Map<string, ((payload: unknown) => void)[]>();
vi.mock("@tauri-apps/api/event", () => ({
  emit: async (event: string, payload: unknown) => {
    bus.push({ event, payload });
    (listeners.get(event) ?? []).forEach((fn) => fn(payload));
  },
  listen: async (event: string, handler: (e: { payload: unknown }) => void) => {
    const fn = (payload: unknown) => handler({ payload });
    listeners.set(event, [...(listeners.get(event) ?? []), fn]);
    return () => listeners.set(event, (listeners.get(event) ?? []).filter((f) => f !== fn));
  },
}));

const { useWorkspace } = await import("../../store");
const { PrimerDialog } = await import("../PrimerDialog");
const { SideTools } = await import("../SideTools");
const { SequenceView } = await import("../SequenceView");
const { saveDoc } = await import("../../api");
const { doc, openTestDoc, renderInDoc } = await import("./testDoc");
const { useTmSettings } = await import("../../tmSettings");
const { primerTail } = await import("../../lib/primers");

const record = sample as unknown as SeqRecord;
const seq = record.sequence;

beforeAll(() => {
  Element.prototype.setPointerCapture = () => {};
  Object.defineProperty(HTMLElement.prototype, "clientWidth", { configurable: true, get: () => 1100 });
  Object.defineProperty(HTMLElement.prototype, "clientHeight", { configurable: true, get: () => 100000 });
  globalThis.ResizeObserver = class {
    observe() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver;
  HTMLCanvasElement.prototype.getContext = (() => ({
    font: "",
    measureText: (t: string) => ({ width: t.length * 7 }),
  })) as unknown as typeof HTMLCanvasElement.prototype.getContext;
  Element.prototype.getBoundingClientRect = function () {
    return { left: 0, top: 0, right: 1100, bottom: 800, width: 1100, height: 800, x: 0, y: 0, toJSON() {} } as DOMRect;
  };
});

beforeEach(() => {
  calls.length = 0;
  savePath = "/d/out.gb";
  // These tests are about the primers themselves: keep Tm on OpenGene's own
  // calculator so nothing here reaches for the network.
  useTmSettings.setState({ method: "builtin" });
  openTestDoc(record, "/d/sample.gbk");
});
afterEach(cleanup);

const type = (label: string, value: string) => {
  fireEvent.change(screen.getByLabelText(label), { target: { value } });
};

describe("adding a primer over the selection", () => {
  it("starts from the selection, and an overhang typed on the front is kept out of the range", async () => {
    doc.setState({ selection: { start: 100, end: 120 } });
    doc.getState().openPrimerDialog({ mode: "add" });
    renderInDoc(<PrimerDialog />);

    // The bases of the selection are filled in, and the range read back from them.
    const field = screen.getByLabelText("Primer, 5′→3′") as HTMLTextAreaElement;
    expect(field.value).toBe(seq.slice(100, 120));
    expect((screen.getByLabelText("Anneals from") as HTMLInputElement).value).toBe("101");
    expect((screen.getByLabelText("to") as HTMLInputElement).value).toBe("120");

    type("Name", "EcoRI-fwd");
    await act(async () => fireEvent.change(field, { target: { value: "ccggaattc" + seq.slice(100, 120) } }));
    // The overhang does not match the template, so it stays out of the range.
    expect((screen.getByLabelText("Anneals from") as HTMLInputElement).value).toBe("101");
    expect(screen.getByText("Overhang").parentElement!.textContent).toContain("9 nt");

    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Add Primer" })));
    const primers = doc.getState().doc.record.primers;
    expect(primers).toHaveLength(1);
    expect(primers[0]).toMatchObject({
      name: "EcoRI-fwd",
      sequence: "CCGGAATTC" + seq.slice(100, 120),
      start: 100,
      end: 120,
      strand: "forward",
    });
    expect(doc.getState().edited).toBe(true);
    expect(doc.getState().selectedPrimer).toBe(0);
  });

  it("a primer typed from scratch finds its own site, strand and overhang", async () => {
    doc.getState().openPrimerDialog({ mode: "add" });
    renderInDoc(<PrimerDialog />);
    const field = screen.getByLabelText("Primer, 5′→3′");
    const top = seq.slice(200, 225);
    const rc = [...top].reverse().map((b) => ({ A: "T", T: "A", G: "C", C: "G" })[b] ?? b).join("");

    type("Name", "rev");
    await act(async () => fireEvent.change(field, { target: { value: "gggttt" + rc } }));
    // It matched the bottom strand, so the direction follows.
    expect(screen.getByRole("radio", { name: "← Reverse" }).getAttribute("aria-checked")).toBe("true");
    expect((screen.getByLabelText("Anneals from") as HTMLInputElement).value).toBe("201");
    expect((screen.getByLabelText("to") as HTMLInputElement).value).toBe("225");
    expect(screen.getByText("Overhang").parentElement!.textContent).toContain("6 nt");

    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Add Primer" })));
    expect(doc.getState().doc.record.primers[0]).toMatchObject({ sequence: "GGGTTT" + rc, start: 200, end: 225, strand: "reverse" });
  });

  it("refuses a 3′ end that does not match the sequence", async () => {
    doc.getState().openPrimerDialog({ mode: "add" });
    renderInDoc(<PrimerDialog />);
    type("Name", "p");
    await act(async () =>
      fireEvent.change(screen.getByLabelText("Primer, 5′→3′"), {
        target: { value: "ACGTACGTACGTTTTTTTTTTTTTTTTTTACCGGTACCGGT" },
      }),
    );
    expect(screen.getByText(/does not anneal anywhere/)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Add Primer" }).hasAttribute("disabled")).toBe(true);
  });

  it("asks which site when the 3′ end matches more than once, and warns about it", async () => {
    // A sequence of its own, with the same 12 bases in two places.
    const repeat = "ACGTACGGTTCA";
    openTestDoc({ ...record, sequence: "TTTT" + repeat + "GGGGGGGGGGCCCCC" + repeat + "AAAA", features: [], primers: [] });
    doc.getState().openPrimerDialog({ mode: "add" });
    renderInDoc(<PrimerDialog />);
    type("Name", "p");
    await act(async () => fireEvent.change(screen.getByLabelText("Primer, 5′→3′"), { target: { value: repeat } }));

    expect(screen.getByText("This primer binds in 2 places")).toBeTruthy();
    expect(screen.getByText(/non-specific products/)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Add Primer" }).hasAttribute("disabled")).toBe(true);

    const choices = within(screen.getByRole("radiogroup", { name: "Binding site" })).getAllByRole("radio");
    expect(choices).toHaveLength(2);
    await act(async () => fireEvent.click(choices[1]));
    expect(screen.getByRole("button", { name: "Add Primer" }).hasAttribute("disabled")).toBe(false);
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Add Primer" })));
    expect(doc.getState().doc.record.primers[0].start).toBe(31);
  });

  it("the annealing part can be re-anchored by typing a range, keeping the overhang", async () => {
    doc.setState({ selection: { start: 100, end: 120 } });
    doc.getState().openPrimerDialog({ mode: "add" });
    renderInDoc(<PrimerDialog />);
    const field = screen.getByLabelText("Primer, 5′→3′") as HTMLTextAreaElement;
    // An overhang whose last base differs from the template, so none of it anneals.
    const tail = "GGG" + (seq[99] === "A" ? "C" : "A");
    await act(async () => fireEvent.change(field, { target: { value: tail + seq.slice(100, 120) } }));
    expect(screen.getByText("Overhang").parentElement!.textContent).toContain(`${tail.length} nt`);

    await act(async () => {
      fireEvent.change(screen.getByLabelText("Anneals from"), { target: { value: "301" } });
      fireEvent.change(screen.getByLabelText("to"), { target: { value: "330" } });
      fireEvent.blur(screen.getByLabelText("to"), { target: { value: "330" } });
    });
    expect(field.value).toBe(tail + seq.slice(300, 330));
  });

  it("editing a primer loads its sequence and lets the annealing bases be changed", async () => {
    doc.getState().addPrimer({ name: "p1", sequence: "GGATCC" + seq.slice(10, 30), start: 10, end: 30, strand: "forward" });
    doc.getState().openPrimerDialog({ mode: "edit", index: 0 });
    renderInDoc(<PrimerDialog />);
    // An existing primer shows its overhang marked; clicking turns it back
    // into a plain box to type in.
    const shown = screen.getByLabelText("Primer, 5′→3′");
    expect(shown.textContent).toBe("GGATCC" + seq.slice(10, 30));
    await act(async () => fireEvent.click(shown));
    const field = screen.getByLabelText("Primer, 5′→3′") as HTMLTextAreaElement;
    expect(field.value).toBe("GGATCC" + seq.slice(10, 30));

    // Lengthen the annealing part: the stored range follows.
    await act(async () => fireEvent.change(field, { target: { value: "GGATCC" + seq.slice(10, 36) } }));
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Save" })));
    expect(doc.getState().doc.record.primers[0]).toMatchObject({ start: 10, end: 36, sequence: "GGATCC" + seq.slice(10, 36) });
  });

  it("the one sequence box is plain to type in and marks the overhang when left", async () => {
    doc.getState().openPrimerDialog({ mode: "add" });
    renderInDoc(<PrimerDialog />);
    const field = screen.getByLabelText("Primer, 5′→3′") as HTMLTextAreaElement;
    expect(field.tagName).toBe("TEXTAREA");
    await act(async () => fireEvent.change(field, { target: { value: "ccggaattc" + seq.slice(300, 325) } }));

    await act(async () => fireEvent.blur(field));
    const shown = screen.getByLabelText("Primer, 5′→3′");
    expect(shown.tagName).toBe("DIV");
    // The overhang is marked off from the part that anneals.
    expect(shown.querySelector(".primer-tail")!.textContent).toBe("CCGGAATTC");
    expect(shown.querySelector(".primer-binding")!.textContent).toBe(seq.slice(300, 325));
    // There is no second box showing the same thing.
    expect(screen.getAllByLabelText("Primer, 5′→3′")).toHaveLength(1);
  });

  it("the side tools open the dialog and switch primers off", () => {
    renderInDoc(<SideTools />);
    fireEvent.click(screen.getByRole("button", { name: "Add primer" }));
    expect(doc.getState().primerDialog).toEqual({ mode: "add" });
    expect(doc.getState().showPrimers).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: /primers \(0\)/i }));
    expect(doc.getState().showPrimers).toBe(false);
  });

  const withPrimers = (...primers: { name: string; sequence: string; start: number; end: number; strand: "forward" | "reverse" }[]) =>
    doc.setState({
      view: "sequence",
      doc: { ...doc.getState().doc, record: { ...record, primers } },
    });

  it("the sequence view spells out the primer, tail in its own colour, name above", () => {
    const binding = seq.slice(100, 120);
    withPrimers({ name: "EcoRI-fwd", sequence: "CCGGAATTC" + binding, start: 100, end: 120, strand: "forward" });
    const { container } = renderInDoc(<SequenceView />);
    const mark = container.querySelector(".seq-primer")!;
    expect(mark.querySelector(".seq-primer-label")!.textContent).toBe("EcoRI-fwd (+9 nt 5′)");
    // Every base of the primer is drawn, the tail marked as such.
    const runs = [...mark.querySelectorAll(".seq-primer-bases")];
    expect(runs.map((r) => r.textContent).join("")).toBe("CCGGAATTC" + binding);
    expect(runs.filter((r) => r.classList.contains("raised")).map((r) => r.textContent).join("")).toBe("CCGGAATTC");
    // The strip itself is pointed at the 3′ end, and the tail steps away in grey.
    const strips = [...mark.querySelectorAll(".seq-primer-strip")];
    expect(strips).toHaveLength(2);
    expect(strips[1].getAttribute("d")).toMatch(/L [\d.]+ [\d.]+ L/); // the point
    expect(strips[0].classList.contains("raised")).toBe(true);
    expect(mark.querySelector(".seq-primer-bend")).toBeTruthy();
    expect(mark.querySelector("title")!.textContent).toMatch(/29 nt, 9 nt 5′ tail · forward · Tm/);
  });

  it("a reverse primer reads right to left and its letters sit under the strands", () => {
    const top = seq.slice(200, 225);
    const rc = [...top].reverse().map((b) => ({ A: "T", T: "A", G: "C", C: "G" })[b] ?? b).join("");
    withPrimers(
      { name: "fwd", sequence: seq.slice(100, 120), start: 100, end: 120, strand: "forward" },
      { name: "rev", sequence: "AAA" + rc, start: 200, end: 225, strand: "reverse" },
    );
    const { container } = renderInDoc(<SequenceView />);
    const [fwd, rev] = [...container.querySelectorAll(".seq-primer")];
    // Forward primers are drawn above the strands block, reverse inside it.
    expect(fwd.parentElement!.tagName.toLowerCase()).toBe("svg");
    expect(rev.parentElement!.getAttribute("transform")).toMatch(/^translate\(0 /);
    // Right to left: left-most letter on screen is the primer's 3′ end.
    const letters = [...rev.querySelectorAll(".seq-primer-bases")].map((r) => r.textContent).join("");
    expect(letters).toBe([...("AAA" + rc)].reverse().join(""));
  });

  it("double-clicking a primer opens the dialog to edit it", () => {
    withPrimers({ name: "fwd", sequence: seq.slice(100, 120), start: 100, end: 120, strand: "forward" });
    const { container } = renderInDoc(<SequenceView />);
    fireEvent.doubleClick(container.querySelector(".seq-primer .seq-primer-bases")!, { bubbles: true });
    expect(doc.getState().primerDialog).toEqual({ mode: "edit", index: 0 });
  });
});

describe("saving", () => {
  const addPrimer = () =>
    doc.getState().addPrimer({ name: "p1", sequence: "GGATCC" + seq.slice(10, 30), start: 10, end: 30, strand: "forward" });

  it("Save writes the record, primers included, back to the GenBank file it came from", async () => {
    addPrimer();
    await act(async () => saveDoc(useWorkspace.getState().docs[0].store));
    expect(calls.some((c) => c.cmd === "dialog:save")).toBe(false);
    const call = calls.find((c) => c.cmd === "save_sequence_file")!;
    expect(call.args.path).toBe("/d/sample.gbk");
    const sent = call.args.record as SeqRecord;
    expect(sent.primers.map((p) => p.name)).toEqual(["p1"]);
    expect(primerTail(sent.primers[0])).toBe("GGATCC");
    expect(doc.getState().edited).toBe(false);
    expect(useWorkspace.getState().notice?.text).toBe("Saved sample.gbk");
  });

  it("Save As… asks for a name and suggests a .gb file", async () => {
    addPrimer();
    savePath = "/d/chosen.gb";
    await act(async () => saveDoc(useWorkspace.getState().docs[0].store, { saveAs: true }));
    const dialog = calls.find((c) => c.cmd === "dialog:save")!;
    expect(dialog.args.defaultPath).toBe("/d/sample.gb");
    expect(calls.find((c) => c.cmd === "save_sequence_file")!.args.path).toBe("/d/chosen.gb");
    expect(doc.getState().doc.fileName).toBe("chosen.gb");
  });

  it("a FASTA file is saved as GenBank, so it asks where; cancelling writes nothing", async () => {
    openTestDoc(record, "/d/sample.fasta");
    savePath = null;
    await act(async () => saveDoc(useWorkspace.getState().docs[0].store));
    expect(calls.some((c) => c.cmd === "dialog:save")).toBe(true);
    expect(calls.some((c) => c.cmd === "save_sequence_file")).toBe(false);
  });
});

describe("the Primers window", () => {
  it("lists each primer with its sequence, Tm and position, and asks to edit on a double-click", async () => {
    const { PrimersWindow } = await import("../PrimersWindow");
    const { send } = await import("../../bus");
    bus.length = 0;
    const { render } = await import("@testing-library/react");
    render(<PrimersWindow />);
    await act(async () => {
      await send("primers-state", {
        fileName: "sample.gbk",
        seqLen: seq.length,
        sequence: seq,
        primers: [
          { name: "Coa4-fwd", sequence: "GCGCACTAGT" + seq.slice(100, 120), start: 100, end: 120, strand: "forward" },
          { name: "stale", sequence: "ACGTACGTACGTACGTACGT", start: 300, end: 320, strand: "reverse" },
        ],
        selectedPrimer: null,
      });
    });

    expect(screen.getByText("2 primers")).toBeTruthy();
    const rows = screen.getAllByRole("row").slice(1);
    expect(rows[0].textContent).toContain("Coa4-fwd");
    expect(rows[0].textContent).toContain("GCGCACTAGT" + seq.slice(100, 120));
    expect(rows[0].textContent).toMatch(/30 nt \(\+10\)/);
    expect(rows[0].textContent).toMatch(/°C/);
    // A primer whose bases no longer match the sequence is flagged.
    expect(rows[1].textContent).toContain("⚠");

    await act(async () => fireEvent.doubleClick(rows[0]));
    expect(bus.some((m) => m.event === "primer-edit" && m.payload === 0)).toBe(true);
    await act(async () => fireEvent.click(rows[1]));
    expect(bus.some((m) => m.event === "primer-clicked" && m.payload === 1)).toBe(true);
  });
});
