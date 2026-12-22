// @vitest-environment jsdom
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, screen } from "@testing-library/react";
import { render } from "@testing-library/react";
import sample from "../../../dev-fixtures/sample_1.json";
import type { Primer, SeqRecord } from "../../types";

vi.mock("@tauri-apps/api/core", () => ({ invoke: async () => null }));
vi.mock("@tauri-apps/plugin-dialog", () => ({ save: async () => null, open: async () => null, ask: async () => true }));
(window as unknown as Record<string, unknown>).__TAURI_INTERNALS__ = {};
vi.mock("@tauri-apps/api/window", () => ({ getCurrentWindow: () => ({ label: "primers", setTitle: async () => {} }) }));
vi.mock("@tauri-apps/api/webview", () => ({ getCurrentWebview: () => ({ onDragDropEvent: async () => () => {} }) }));
const listeners = new Map<string, ((payload: unknown) => void)[]>();
vi.mock("@tauri-apps/api/event", () => ({
  emit: async (event: string, payload: unknown) => (listeners.get(event) ?? []).forEach((fn) => fn(payload)),
  listen: async (event: string, handler: (e: { payload: unknown }) => void) => {
    const fn = (payload: unknown) => handler({ payload });
    listeners.set(event, [...(listeners.get(event) ?? []), fn]);
    return () => listeners.set(event, (listeners.get(event) ?? []).filter((f) => f !== fn));
  },
}));

const { PrimerDialog } = await import("../PrimerDialog");
const { PrimersWindow } = await import("../PrimersWindow");
const { SettingsWindow } = await import("../SettingsWindow");
const { doc, openTestDoc, renderInDoc } = await import("./testDoc");
const { clearNebCache } = await import("../../lib/nebTm");
const { useTmSettings } = await import("../../tmSettings");
const { meltingTemp } = await import("../../lib/primers");

const record = sample as unknown as SeqRecord;
const seq = record.sequence;

/**
 * A stand-in for NEB's service: it answers with the length of each sequence,
 * so the number on screen says plainly where it came from.
 */
const requests: { prodcode: string; conc: number; seqpairs: string[][] }[] = [];
let fail: string | null = null;
beforeAll(() => {
  globalThis.fetch = (async (_url: string, init: RequestInit) => {
    if (fail) throw new TypeError(fail);
    const body = JSON.parse(String(init.body)) as { prodcode: string; conc: number; seqpairs: string[][] };
    requests.push(body);
    return new Response(
      JSON.stringify({
        success: true,
        data: body.seqpairs.map(([a, b]) => ({
          tm1: a.length,
          tm1min: a.length,
          tm1max: a.length,
          ...(b ? { tm2: b.length, tm2min: b.length, tm2max: b.length, ta: 63.3 } : {}),
        })),
      }),
      { status: 200 },
    );
  }) as unknown as typeof fetch;
});

beforeEach(() => {
  requests.length = 0;
  fail = null;
  clearNebCache();
  localStorage.clear();
  useTmSettings.setState({ method: "neb", product: "q5-0", conc: 0.5, monosalt: 50 });
  openTestDoc(record, "/d/sample.gbk");
});
afterEach(cleanup);

describe("the primer dialog", () => {
  it("shows NEB's Tm for the annealing part and for the whole primer", async () => {
    doc.getState().openPrimerDialog({ mode: "add" });
    renderInDoc(<PrimerDialog />);
    const field = screen.getByLabelText("Primer, 5′→3′");
    await act(async () => fireEvent.change(field, { target: { value: "ccggaattc" + seq.slice(100, 125) } }));

    // The fake answers with each sequence's length: 25 anneal, 34 in all.
    expect(await screen.findByText("25 °C")).toBeTruthy();
    expect(screen.getByText("34 °C")).toBeTruthy();
    expect(requests[0]).toMatchObject({ prodcode: "q5-0", conc: 0.5 });
    expect(requests[0].seqpairs).toEqual([[seq.slice(100, 125)], ["CCGGAATTC" + seq.slice(100, 125)]]);
    expect((screen.getByLabelText("Tm calculator") as HTMLSelectElement).value).toBe("q5-0");
  });

  it("asks NEB again when the product changes, and not when it has the answer already", async () => {
    doc.setState({ selection: { start: 100, end: 125 } });
    doc.getState().openPrimerDialog({ mode: "add" });
    renderInDoc(<PrimerDialog />);
    expect(await screen.findByText("25 °C")).toBeTruthy();
    expect(requests).toHaveLength(1);

    await act(async () => fireEvent.change(screen.getByLabelText("Tm calculator"), { target: { value: "taq-0" } }));
    await act(async () => new Promise((r) => setTimeout(r, 400)));
    expect(requests).toHaveLength(2);
    expect(requests[1].prodcode).toBe("taq-0");

    // Back to Q5: that answer is already in hand.
    await act(async () => fireEvent.change(screen.getByLabelText("Tm calculator"), { target: { value: "q5-0" } }));
    await act(async () => new Promise((r) => setTimeout(r, 400)));
    expect(requests).toHaveLength(2);
  });

  it("falls back to OpenGene's own number, and says why, when NEB cannot be reached", async () => {
    fail = "Failed to fetch";
    doc.setState({ selection: { start: 100, end: 125 } });
    doc.getState().openPrimerDialog({ mode: "add" });
    renderInDoc(<PrimerDialog />);

    expect(await screen.findByText(/Could not reach NEB/)).toBeTruthy();
    expect(screen.getByText(`${meltingTemp(seq.slice(100, 125))} °C`)).toBeTruthy();
  });

  it("asks nobody when the calculator is OpenGene's own", async () => {
    useTmSettings.setState({ method: "builtin" });
    doc.setState({ selection: { start: 100, end: 125 } });
    doc.getState().openPrimerDialog({ mode: "add" });
    renderInDoc(<PrimerDialog />);
    await act(async () => new Promise((r) => setTimeout(r, 400)));
    expect(requests).toHaveLength(0);
    expect(screen.getByText(`${meltingTemp(seq.slice(100, 125))} °C`)).toBeTruthy();
    expect((screen.getByLabelText("Tm calculator") as HTMLSelectElement).value).toBe("builtin");
  });

  it("does not bother NEB with a primer it would refuse", async () => {
    doc.getState().openPrimerDialog({ mode: "add" });
    renderInDoc(<PrimerDialog />);
    await act(async () =>
      fireEvent.change(screen.getByLabelText("Primer, 5′→3′"), { target: { value: seq.slice(100, 106) } }),
    );
    await act(async () => new Promise((r) => setTimeout(r, 400)));
    expect(requests).toHaveLength(0);
  });
});

describe("the primers window", () => {
  const primerAt = (name: string, start: number, end: number, strand: "forward" | "reverse"): Primer => ({
    name,
    sequence:
      strand === "forward"
        ? seq.slice(start, end)
        : [...seq.slice(start, end)].reverse().map((b) => ({ A: "T", T: "A", G: "C", C: "G" })[b] ?? b).join(""),
    start,
    end,
    strand,
  });

  const show = async (primers: Primer[]) => {
    render(<PrimersWindow />);
    await act(async () => {
      (listeners.get("primers-state") ?? []).forEach((fn) =>
        fn({ fileName: "sample.gbk", seqLen: seq.length, sequence: seq, primers, selectedPrimer: null }),
      );
    });
  };

  it("lists NEB's Tm, and the annealing temperature for a forward and reverse pair", async () => {
    await show([primerAt("fwd", 100, 125, "forward"), primerAt("rev", 400, 422, "reverse")]);

    expect(await screen.findByText("25 °C")).toBeTruthy();
    expect(screen.getByText("22 °C")).toBeTruthy();
    // One request covers both primers and the pair.
    expect(requests).toHaveLength(1);
    expect(requests[0].seqpairs).toHaveLength(3);
    expect(requests[0].seqpairs[2]).toHaveLength(2);
    expect(screen.getByText("63.3 °C")).toBeTruthy();
  });

  it("gives both temperatures for primers with overhangs", async () => {
    const tailed = (p: Primer): Primer => ({ ...p, sequence: "GGGTTTCTCGAG" + p.sequence });
    await show([tailed(primerAt("fwd", 100, 125, "forward")), tailed(primerAt("rev", 400, 422, "reverse"))]);

    // The annealing parts, then the whole primers: 25 and 37, 22 and 34.
    expect(await screen.findByText("25 °C")).toBeTruthy();
    expect(screen.getByText("37 °C")).toBeTruthy();
    expect(screen.getByText("22 °C")).toBeTruthy();
    expect(screen.getByText("34 °C")).toBeTruthy();
    expect(screen.getByText("Tm (whole)")).toBeTruthy();
    // Both pairs were asked about: the annealing parts and the whole primers.
    const pairs = requests[0].seqpairs.filter((p) => p.length === 2);
    expect(pairs).toHaveLength(2);
    expect(pairs[1][0]).toMatch(/^GGGTTTCTCGAG/);
    expect(screen.getByText("Anneal at, first")).toBeTruthy();
    expect(screen.getByText("then")).toBeTruthy();
  });

  it("leaves the annealing temperature out when there is no pair to make", async () => {
    await show([primerAt("fwd", 100, 125, "forward")]);
    expect(await screen.findByText("25 °C")).toBeTruthy();
    expect(screen.getByText("no reverse primer")).toBeTruthy();
    expect(requests[0].seqpairs).toHaveLength(1);
  });

  it("follows a calculator chosen in another window", async () => {
    await show([primerAt("fwd", 100, 125, "forward")]);
    expect(await screen.findByText("25 °C")).toBeTruthy();

    // What the sequence window sends when its dialog changes the setting.
    await act(async () => {
      (listeners.get("tm-settings") ?? []).forEach((fn) =>
        fn({ method: "builtin", product: "q5-0", conc: 0.5, monosalt: 50 }),
      );
    });
    expect(screen.getByText(`${meltingTemp(seq.slice(100, 125))} °C`)).toBeTruthy();
  });
});

describe("the settings window", () => {
  const showPrimerSettings = () => {
    render(<SettingsWindow />);
    fireEvent.click(screen.getByRole("tab", { name: "Primers" }));
  };

  it("sets the calculator every window starts from, and keeps it", async () => {
    showPrimerSettings();
    const select = screen.getByLabelText("Calculator") as HTMLSelectElement;
    expect(select.value).toBe("q5-0");

    await act(async () => fireEvent.change(select, { target: { value: "phusion-0" } }));
    fireEvent.change(screen.getByLabelText("Primer"), { target: { value: "0.2" } });

    expect(useTmSettings.getState().product).toBe("phusion-0");
    expect(useTmSettings.getState().conc).toBe(0.2);
    expect(JSON.parse(localStorage.getItem("opengene.tm")!)).toMatchObject({ product: "phusion-0", conc: 0.2 });
  });

  it("offers the salt only for a custom buffer", async () => {
    showPrimerSettings();
    expect(screen.queryByLabelText("Na⁺")).toBeNull();
    await act(async () => fireEvent.change(screen.getByLabelText("Calculator"), { target: { value: "custom" } }));
    expect(screen.getByLabelText("Na⁺")).toBeTruthy();
  });
});
