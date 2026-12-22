// @vitest-environment jsdom
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent } from "@testing-library/react";
import sample from "../../../dev-fixtures/sample_1.json";
import { SequenceView } from "../SequenceView";
import { doc, openTestDoc, renderInDoc } from "./testDoc";
import { OVERVIEW, baseAtX, xOfBase } from "../../lib/overview";
import type { SeqRecord } from "../../types";

const record = sample as unknown as SeqRecord;
const WIDTH = 900;
/** A view a few rows tall, so the strip has a part of the sequence to box. */
const HEIGHT = 300;
const seqLen = record.sequence.length;
const scrolls: number[] = [];

beforeAll(() => {
  Element.prototype.setPointerCapture = () => {};
  Element.prototype.releasePointerCapture = () => {};
  Element.prototype.scrollTo = ((opts: ScrollToOptions) => void scrolls.push(opts.top ?? 0)) as typeof Element.prototype.scrollTo;
  Object.defineProperty(HTMLElement.prototype, "clientWidth", { configurable: true, get: () => WIDTH });
  Object.defineProperty(HTMLElement.prototype, "clientHeight", { configurable: true, get: () => HEIGHT });
  globalThis.ResizeObserver = class {
    observe() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver;
  HTMLCanvasElement.prototype.getContext = (() => ({
    font: "",
    measureText: (t: string) => ({ width: t.length * 7 }),
  })) as unknown as typeof HTMLCanvasElement.prototype.getContext;
  Element.prototype.getBoundingClientRect = function () {
    return { left: 0, top: 0, right: WIDTH, bottom: 400, width: WIDTH, height: 400, x: 0, y: 0, toJSON() {} } as DOMRect;
  };
});
afterEach(() => {
  cleanup();
  scrolls.length = 0;
});

function show() {
  openTestDoc(record);
  doc.setState({ view: "sequence" });
  doc.setState({ seqFontSize: 15 });
  return renderInDoc(<SequenceView />);
}

/** Press the strip at the x where `base` sits. */
function pressAt(strip: Element, base: number) {
  const x = xOfBase(WIDTH, seqLen, base);
  fireEvent.pointerDown(strip, { button: 0, clientX: x, clientY: 20 });
  fireEvent.pointerUp(strip, { clientX: x, clientY: 20 });
}

describe("the overview strip", () => {
  it("sits under the bases and carries the map's features", () => {
    const { container } = show();
    const view = container.querySelector(".sequence-view")!;
    expect(view.children[0].className).toBe("sequence-scroll");
    expect(view.children[1].className).toBe("overview-strip");

    const features = [...container.querySelectorAll(".overview-feature")];
    // Every feature the map draws, bar the source, is on the strip.
    expect(features).toHaveLength(record.features.filter((f) => f.kind !== "source").length);
    expect(features.some((f) => f.querySelector("title")!.textContent!.startsWith("AmpR"))).toBe(true);
    // The strip stays thin.
    expect(Number(container.querySelector(".overview-strip svg")!.getAttribute("height"))).toBeLessThan(48);
  });

  it("leaves the cut sites off and draws the whole sequence's line", () => {
    const { container } = show();
    expect(container.querySelectorAll(".overview-site")).toHaveLength(0);
    const backbone = container.querySelector(".overview-backbone")!;
    expect(Number(backbone.getAttribute("x"))).toBe(OVERVIEW.padX);
    expect(Number(backbone.getAttribute("width"))).toBeCloseTo(WIDTH - 2 * OVERVIEW.padX);
  });

  it("shows the primers in the file", () => {
    const { container } = show();
    expect(container.querySelectorAll(".overview-primer")).toHaveLength(0);
    act(() => {
      doc.getState().addPrimer({
        name: "Coa4-fwd",
        sequence: record.sequence.slice(1800, 1830),
        start: 1800,
        end: 1830,
        strand: "forward",
      });
    });
    const primer = container.querySelector(".overview-primer")!;
    expect(primer.querySelector("title")!.textContent).toBe("Coa4-fwd · forward primer");
  });

  it("boxes the part of the sequence on screen", () => {
    const { container } = show();
    const box = container.querySelector(".overview-viewport")!;
    const left = Number(box.getAttribute("x"));
    const width = Number(box.getAttribute("width"));
    expect(left).toBeCloseTo(OVERVIEW.padX); // the view starts at the top
    expect(width).toBeGreaterThan(2);
    expect(width).toBeLessThan(WIDTH / 2); // only part of 6,463 bp is on screen

    // Scrolling down moves the box along.
    fireEvent.scroll(container.querySelector(".sequence-scroll")!, { target: { scrollTop: 2000 } });
    const moved = container.querySelector(".overview-viewport")!;
    expect(Number(moved.getAttribute("x"))).toBeGreaterThan(left);
    // Rows with enzyme names above them are taller, so a row more or less fits.
    const perRow = Number(container.querySelectorAll(".sequence-row .seq-position")[1].textContent) -
      Number(container.querySelectorAll(".sequence-row .seq-position")[0].textContent);
    const oneRow = xOfBase(WIDTH, seqLen, perRow) - xOfBase(WIDTH, seqLen, 0);
    expect(Math.abs(Number(moved.getAttribute("width")) - width)).toBeLessThan(oneRow + 0.01);
  });

  it("scrolls the bases to where it is pressed, and keeps scrolling while dragged", () => {
    const { container } = show();
    const strip = container.querySelector(".overview-strip svg")!;
    const far = xOfBase(WIDTH, seqLen, 5000);
    fireEvent.pointerDown(strip, { button: 0, clientX: far, clientY: 20 });
    expect(scrolls).toHaveLength(1);
    expect(scrolls[0]).toBeGreaterThan(0);

    fireEvent.pointerMove(strip, { clientX: xOfBase(WIDTH, seqLen, 1000), clientY: 20 });
    expect(scrolls).toHaveLength(2);
    expect(scrolls[1]).toBeLessThan(scrolls[0]); // dragging left goes back up the sequence

    // Once let go, moving over it does nothing.
    fireEvent.pointerUp(strip, { clientX: xOfBase(WIDTH, seqLen, 1000), clientY: 20 });
    fireEvent.pointerMove(strip, { clientX: xOfBase(WIDTH, seqLen, 4000), clientY: 20 });
    expect(scrolls).toHaveLength(2);
  });

  it("selects a feature when its block is clicked", () => {
    const { container } = show();
    const amp = [...container.querySelectorAll(".overview-feature")].find((f) =>
      f.querySelector("title")!.textContent!.startsWith("AmpR"),
    )!;
    const path = amp.querySelector("path")!;
    fireEvent.pointerDown(path, { button: 0, clientX: 400, clientY: 20 });
    fireEvent.pointerUp(path, { clientX: 400, clientY: 20 });
    const index = record.features.findIndex((f) => f.label === "AmpR");
    expect(doc.getState().selectedFeature).toBe(index);
    expect(amp.getAttribute("class")).toContain("selected");
  });

  it("hides the strip's primers when the primer layer is turned off", () => {
    const { container } = show();
    act(() => {
      doc.getState().addPrimer({
        name: "p",
        sequence: record.sequence.slice(100, 130),
        start: 100,
        end: 130,
        strand: "reverse",
      });
    });
    expect(container.querySelectorAll(".overview-primer")).toHaveLength(1);
    act(() => doc.setState({ showPrimers: false }));
    expect(container.querySelectorAll(".overview-primer")).toHaveLength(0);
  });

  it("reads a press back as the base under it", () => {
    expect(baseAtX(WIDTH, seqLen, xOfBase(WIDTH, seqLen, 4321))).toBe(4321);
    const { container } = show();
    pressAt(container.querySelector(".overview-strip svg")!, 0);
    expect(scrolls[scrolls.length - 1]).toBe(0); // the first row is already at the top
  });
});

afterEach(() => vi.restoreAllMocks());
