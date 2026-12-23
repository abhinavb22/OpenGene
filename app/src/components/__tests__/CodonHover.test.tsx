// @vitest-environment jsdom
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import { act, cleanup, fireEvent } from "@testing-library/react";
import sample from "../../../dev-fixtures/sample_1.json";
import { SequenceView } from "../SequenceView";
import { useWorkspace } from "../../store";
import { doc as useApp, openTestDoc, renderInDoc as render } from "./testDoc";
import { baseX, DEFAULT_FONT_SIZE, sequenceMetrics } from "../../lib/sequenceLayout";
import type { SeqRecord } from "../../types";

const record = sample as unknown as SeqRecord;
const CHAR = 8;
const WIDTH = 1000;
/** The pane's width, so a test can narrow it. */
let paneWidth = WIDTH;
const FONT = 15;
/** Layout the view uses at a given text size with the stub font below. */
const layoutAt = (fontSize: number, width = paneWidth) =>
  sequenceMetrics(width, record.sequence.length, CHAR / 13, fontSize).metrics;

beforeAll(() => {
  // jsdom has no layout or canvas: give the view a fixed size and font width.
  Object.defineProperty(HTMLElement.prototype, "clientWidth", { configurable: true, get: () => paneWidth });
  Object.defineProperty(HTMLElement.prototype, "clientHeight", { configurable: true, get: () => 100000 });
  globalThis.ResizeObserver = class {
    observe() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver;
  HTMLCanvasElement.prototype.getContext = (() => ({
    font: "",
    measureText: (t: string) => ({ width: t.length * CHAR }),
  })) as unknown as typeof HTMLCanvasElement.prototype.getContext;
});
afterEach(() => {
  cleanup();
  paneWidth = WIDTH;
});

function setup(label: string) {
  const index = record.features.findIndex((f) => f.label === label);
  const features = record.features.map((f, i) => (i === index ? { ...f, showTranslation: true } : f));
  openTestDoc({ ...record, features });
  useApp.setState({ view: "sequence", showComplement: true });
  useApp.setState({ seqFontSize: FONT });
  return render(<SequenceView />);
}

describe("hovering an amino acid", () => {
  const m = layoutAt(FONT);
  const rowOf = (pos: number) => Math.floor(pos / m.basesPerRow);

  it("highlights the codon on the top strand for a forward gene (AmpR's ATG)", () => {
    const { container } = setup("AmpR");
    // AmpR starts at 5433 (0-based 5432): its first codon is 5432–5434.
    const rowEl = container.querySelectorAll(".sequence-row");
    const row = [...rowEl].find((r) => r.querySelector(".seq-position")?.textContent === String(rowOf(5432) * m.basesPerRow + 1))!;
    const firstAa = [...row.querySelectorAll(".seq-protein-aa")].find((t) => t.textContent === "M")!;
    const hit = firstAa.parentElement!.querySelector(".seq-aa-hit")!;
    fireEvent.pointerEnter(hit);

    const highlights = container.querySelectorAll(".seq-codon-highlight");
    expect(highlights).toHaveLength(1);
    const h = highlights[0];
    const start = rowOf(5432) * m.basesPerRow;
    expect(Number(h.getAttribute("x"))).toBeCloseTo(baseX(m, 5432 - start) - 1);
    expect(Number(h.getAttribute("width"))).toBeCloseTo(baseX(m, 5434 - start) + m.charWidth - baseX(m, 5432 - start) + 2);
    expect(Number(h.getAttribute("y"))).toBeLessThan(20); // top strand
    expect(container.querySelector(".codon-tooltip")).toBeNull(); // tooltip needs a pointer position
    expect(hit.getAttribute("class")).toContain("hovered");

    fireEvent.pointerLeave(hit);
    expect(container.querySelectorAll(".seq-codon-highlight")).toHaveLength(0);
  });

  it("highlights the bottom strand for a reverse gene (URA3's ATG)", () => {
    const { container } = setup("URA3");
    // URA3 is complement(3507..4310): its ATG is bases 4308–4310 read on the bottom strand.
    const start = rowOf(4307) * m.basesPerRow;
    const row = [...container.querySelectorAll(".sequence-row")].find(
      (r) => r.querySelector(".seq-position")?.textContent === String(start + 1),
    )!;
    const hits = [...row.querySelectorAll('.seq-aa-hit[data-aa-source^="f"]')];
    // The M of URA3 is the right-most amino acid of that row's URA3 strip.
    const mHit = hits.find((h) => h.parentElement!.querySelector(".seq-protein-aa")!.textContent === "M" &&
      Number(h.getAttribute("x")) >= baseX(m, 4307 - start) - 1)!;
    fireEvent.pointerEnter(mHit);
    const h = container.querySelector(".seq-codon-highlight")!;
    expect(Number(h.getAttribute("x"))).toBeCloseTo(baseX(m, 4307 - start) - 1);
    expect(Number(h.getAttribute("y"))).toBeGreaterThan(30); // bottom strand, below the ruler
  });
});

describe("selecting amino acids and copying", () => {
  const m = layoutAt(FONT);
  const bpr = m.basesPerRow;

  beforeAll(() => {
    Element.prototype.setPointerCapture = () => {};
  });

  /** Pointer coordinates over base `pos` in its row (the view sits at 0,0). */
  function pointAt(container: HTMLElement, pos: number) {
    const rowStart = Math.floor(pos / bpr) * bpr;
    const row = [...container.querySelectorAll<SVGElement>(".sequence-row")].find(
      (r) => r.querySelector(".seq-position")?.textContent === String(rowStart + 1),
    )!;
    return { row, clientX: baseX(m, pos - rowStart) + m.charWidth / 2, clientY: parseFloat(row.style.top) + 8 };
  }

  function ampStart(container: HTMLElement) {
    const { row, ...point } = pointAt(container, 5433); // middle base of AmpR's first codon
    const hit = [...row.querySelectorAll(".seq-aa-hit")].find((h) => h.getAttribute("data-aa-index") === "0")!;
    return { hit, point, scroll: container.querySelector(".sequence-scroll")! };
  }

  it("clicking an amino acid selects its codon", () => {
    const { container } = setup("AmpR");
    const { hit, point, scroll } = ampStart(container);
    fireEvent.pointerDown(hit, { button: 0, ...point });
    fireEvent.pointerUp(scroll, point);
    const s = useApp.getState();
    expect(s.selection).toEqual({ start: 5432, end: 5435 });
    expect(s.selectedCodons!.map((c) => c.aa).join("")).toBe("M");
    expect(hit.getAttribute("class")).toContain("picked");
  });

  it("double-clicking an amino acid selects the whole translation", () => {
    const { container } = setup("AmpR");
    const { hit, point, scroll } = ampStart(container);
    for (let i = 0; i < 2; i++) {
      fireEvent.pointerDown(hit, { button: 0, ...point });
      fireEvent.pointerUp(scroll, point);
    }
    fireEvent.doubleClick(hit);
    const { start, end } = record.features.find((f) => f.label === "AmpR")!.location.spans[0];
    const s = useApp.getState();
    expect(s.selection).toEqual({ start, end });
    expect(s.selectedCodons).toHaveLength((end - start) / 3);
  });

  it("dragging across 5 amino acids selects their 15 bp, and the copies match", async () => {
    const { container } = setup("AmpR");
    const { hit, point, scroll } = ampStart(container);
    expect(Math.floor(5446 / bpr)).toBe(Math.floor(5432 / bpr)); // all on one row
    fireEvent.pointerDown(hit, { button: 0, ...point });
    const { row: _row, ...end } = pointAt(container, 5445); // middle base of the 5th codon
    fireEvent.pointerMove(scroll, end);
    fireEvent.pointerUp(scroll, end);

    const s = useApp.getState();
    expect(s.selection).toEqual({ start: 5432, end: 5447 });
    expect(s.selectedCodons!.map((c) => c.aa).join("")).toBe("MSIQH");

    const { copyContent, runCopy } = await import("../../copyCommands");
    expect(copyContent("top")).toEqual({ text: "ATGAGTATTCAACAT", message: "Copied 15 bp (top strand)" });
    expect(copyContent("bottom")).toMatchObject({ text: "ATGTTGAATACTCAT" });
    expect(copyContent("protein")).toEqual({ text: "MSIQH", message: "Copied 5 aa" });

    let clipboard = "";
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: { writeText: async (t: string) => void (clipboard = t) },
    });
    runCopy("protein");
    await new Promise((r) => setTimeout(r, 0));
    expect(clipboard).toBe("MSIQH");
    expect(useWorkspace.getState().notice?.text).toBe("Copied 5 aa");
  });

  it("dragging backwards on a reverse gene selects the codons in reading order", () => {
    const { container } = setup("URA3");
    // URA3 reads right to left; its first codons are 4308–4310, 4305–4307, 4302–4304.
    const { row, ...start } = pointAt(container, 4308);
    const hit = [...row.querySelectorAll(`[data-aa-index="0"]`)].find((h) => h.getAttribute("data-aa-source")?.startsWith("f"))!;
    const scroll = container.querySelector(".sequence-scroll")!;
    fireEvent.pointerDown(hit, { button: 0, ...start });
    const { row: _r, ...end } = pointAt(container, 4302);
    fireEvent.pointerMove(scroll, end);
    fireEvent.pointerUp(scroll, end);
    const s = useApp.getState();
    expect(s.selection).toEqual({ start: 4301, end: 4310 });
    expect(s.selectedCodons).toHaveLength(3);
    expect(s.selectedCodons![0].aa).toBe("M");
  });
});

describe("text size", () => {
  /** The first two row numbers, as they would read at `fontSize`. */
  const expectedStarts = (fontSize: number, width = paneWidth) => ["1", String(layoutAt(fontSize, width).basesPerRow + 1)];

  it("sets the text size, fills the rows with no gaps, and steps through five sizes", async () => {
    const { TextSize } = await import("../Toolbar");
    localStorage.clear();
    openTestDoc(record);
    useApp.setState({ view: "sequence" });
    useApp.setState({ seqFontSize: DEFAULT_FONT_SIZE });
    const { container, getByLabelText } = render(
      <>
        <TextSize />
        <SequenceView />
      </>,
    );
    const rowStarts = () => [...container.querySelectorAll(".sequence-row")].slice(0, 2).map((r) => r.querySelector(".seq-position")!.textContent);
    const perRow = layoutAt(DEFAULT_FONT_SIZE).basesPerRow;
    expect(rowStarts()).toEqual(expectedStarts(DEFAULT_FONT_SIZE));
    expect(container.querySelector(".text-size-info")!.textContent).toBe(`${DEFAULT_FONT_SIZE} px`);

    const row0 = container.querySelector(".sequence-row")!;
    const chunks = [...row0.querySelectorAll<SVGTextElement>(".seq-bases:not(.complement)")];
    expect(chunks.map((c) => c.textContent).join("")).toBe(record.sequence.slice(0, perRow));
    expect(chunks[0].style.fontSize).toBe(`${DEFAULT_FONT_SIZE}px`); // the chosen size, drawn as asked
    const step = Number(chunks[1].getAttribute("x")) - Number(chunks[0].getAttribute("x"));
    expect(step).toBeCloseTo(Number(chunks[0].getAttribute("textLength"))); // next ten start right after

    // Five stops on the slider.
    const slider = getByLabelText("Sequence text size") as HTMLInputElement;
    expect([slider.min, slider.max, slider.step]).toEqual(["0", "4", "1"]);

    // ⌘+ : bigger text, fewer bases; stops at the largest size.
    const sizes: number[] = [];
    for (let k = 0; k < 4; k++) {
      act(() => useApp.getState().stepTextSize(1));
      sizes.push(useApp.getState().seqFontSize);
    }
    expect(sizes).toEqual([15, 20, 24, 24]);
    expect(rowStarts()).toEqual(expectedStarts(24));
    expect(localStorage.getItem("opengene.fontSize")).toBe("24");

    // ⌘− back down to the smallest text.
    for (let k = 0; k < 6; k++) act(() => useApp.getState().stepTextSize(-1));
    expect(useApp.getState().seqFontSize).toBe(8);
    expect(rowStarts()).toEqual(expectedStarts(8));

    fireEvent.change(slider, { target: { value: "1" } });
    expect(useApp.getState().seqFontSize).toBe(DEFAULT_FONT_SIZE);
  });

  it("keeps the letters the same size in a narrow pane, and puts fewer bases on a row", () => {
    openTestDoc(record);
    useApp.setState({ view: "sequence" });
    useApp.setState({ seqFontSize: FONT });
    const shown = () => {
      const { container } = render(<SequenceView />);
      const row0 = container.querySelector(".sequence-row")!;
      const chunks = [...row0.querySelectorAll<SVGTextElement>(".seq-bases:not(.complement)")];
      const bases = chunks.map((c) => c.textContent).join("").length;
      const charWidth = Number(chunks[0].getAttribute("textLength")) / chunks[0].textContent!.length;
      return { fontSize: chunks[0].style.fontSize, bases, charWidth, container };
    };

    const wide = shown();
    cleanup();
    paneWidth = 560;
    const narrow = shown();

    expect(narrow.fontSize).toBe(wide.fontSize);
    expect(narrow.fontSize).toBe(`${FONT}px`);
    expect(narrow.charWidth).toBeCloseTo(wide.charWidth);
    expect(narrow.bases).toBeLessThan(wide.bases);
    expect(narrow.bases).toBe(layoutAt(FONT, 560).basesPerRow);
    // The row runs as far as the narrow pane allows: another ten would not fit.
    const chunks = narrow.container.querySelectorAll(".sequence-row")[0].querySelectorAll(".seq-bases:not(.complement)");
    const last = chunks[chunks.length - 1];
    const end = Number(last.getAttribute("x")) + Number(last.getAttribute("textLength"));
    expect(end + 13 * narrow.charWidth + 8).toBeGreaterThan(560);
  });
});
