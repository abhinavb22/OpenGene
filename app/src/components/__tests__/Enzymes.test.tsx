// @vitest-environment jsdom
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import { act, cleanup, fireEvent, screen } from "@testing-library/react";
import sample from "../../../dev-fixtures/sample_1.json";
import { PlasmidMap } from "../PlasmidMap";
import { SequenceView } from "../SequenceView";
import { SideTools } from "../SideTools";
import { doc, openTestDoc, renderInDoc } from "./testDoc";
import type { SeqRecord } from "../../types";

const record = sample as unknown as SeqRecord;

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
afterEach(cleanup);

describe("restriction sites in the views", () => {
  it("the map shows the unique sites by default, with names and cut positions", () => {
    openTestDoc(record);
    const { container } = renderInDoc(<PlasmidMap />);
    const labels = [...container.querySelectorAll(".site-label")];
    expect(labels).toHaveLength(45);
    const ecoRV = labels.find((l) => l.querySelector(".site-name")!.textContent === "EcoRV")!;
    expect(ecoRV.querySelector(".site-position")!.textContent).toMatch(/^ \([\d,]+\)$/);
    expect(ecoRV.getAttribute("class")).toContain("unique");

    // Hovering it draws the site on both strands.
    fireEvent.pointerMove(container.querySelector("svg.plasmid-map")!, { clientX: 900, clientY: 100 });
    fireEvent.pointerEnter(ecoRV);
    expect(container.querySelector(".site-tooltip")!.textContent).toContain("GATATC");
    fireEvent.pointerLeave(ecoRV);
    expect(container.querySelector(".site-tooltip")).toBeNull();

    // Clicking a name selects its recognition site (6 bp for EcoRV).
    fireEvent.pointerDown(ecoRV.querySelector("text")!, { button: 0, clientX: 900, clientY: 100 });
    fireEvent.pointerUp(container.querySelector("svg.plasmid-map")!, { clientX: 900, clientY: 100 });
    const sel = doc.getState().selection!;
    expect(record.sequence.slice(sel.start, sel.end)).toBe("GATATC");
  });

  it("the sequence view draws how the hovered enzyme cuts", () => {
    openTestDoc(record);
    const { container } = renderInDoc(<SequenceView />);
    const site = container.querySelector(".seq-site")!;
    fireEvent.pointerMove(site, { clientX: 300, clientY: 100 });
    fireEvent.pointerEnter(site);
    expect(container.querySelector(".site-tooltip")!.textContent).toContain("Cuts after");
    expect(container.querySelector(".seq-site-cut-line")).not.toBeNull();
    expect(container.querySelector(".position-tooltip")).toBeNull();
  });

  it("the sequence view labels each site above its row and draws its cut", () => {
    openTestDoc(record);
    doc.setState({ view: "sequence" });
    doc.setState({ seqFontSize: 15 });
    const { container } = renderInDoc(<SequenceView />);
    const marks = [...container.querySelectorAll(".seq-site")];
    expect(marks.length).toBeGreaterThan(30); // rows far down the page are not drawn
    expect(container.querySelectorAll(".seq-site-cut").length).toBeGreaterThanOrEqual(marks.length);
    // The row holding EcoRV's site has room above its strands for the label.
    const row = marks.find((m) => m.querySelector("text")!.textContent === "EcoRV")!.closest("svg")!;
    expect(row.querySelector("g[transform]")!.getAttribute("transform")).toMatch(/translate\(0 1[0-9]\)/);
  });

  it("draws the cut as a tick through the top strand, and nothing on the bottom one", () => {
    openTestDoc(record);
    doc.setState({ view: "sequence", showComplement: true });
    doc.setState({ seqFontSize: 15 });
    const { container } = renderInDoc(<SequenceView />);
    for (const cut of container.querySelectorAll(".seq-site-cut")) {
      // "M x y V y2": straight down, no step across to a bottom-strand cut.
      expect(cut.getAttribute("d")).toMatch(/^M [\d.]+ [\d.]+ V [\d.]+$/);
    }
  });

  it("puts the cut on the strands even when a primer is drawn above them", () => {
    openTestDoc(record);
    doc.setState({ view: "sequence" });
    doc.setState({ seqFontSize: 15 });
    const { container } = renderInDoc(<SequenceView />);
    const speI = () =>
      [...container.querySelectorAll(".seq-site")].find((m) => m.querySelector("text")!.textContent === "SpeI")!;
    const cutIn = (row: Element) => row.querySelector(".seq-site-cut")!.getAttribute("d")!;
    const topOf = (d: string) => Number(d.split(" ")[2]);

    const row = speI().closest("svg")!;
    const before = topOf(cutIn(row));
    // Where the strands start in that row, as everything below the labels does.
    const strandsBefore = Number(row.querySelector("g[transform]")!.getAttribute("transform")!.match(/[\d.]+(?=\))/)![0]);
    expect(before).toBeGreaterThanOrEqual(strandsBefore);

    // A forward primer over the same stretch pushes the strands down; the cut
    // has to come with them.
    act(() => {
      doc.getState().addPrimer({
        name: "over-the-site",
        sequence: record.sequence.slice(1800, 1830),
        start: 1800,
        end: 1830,
        strand: "forward",
      });
    });
    const after = speI().closest("svg")!;
    const strandsAfter = Number(after.querySelector("g[transform]")!.getAttribute("transform")!.match(/[\d.]+(?=\))/)![0]);
    expect(strandsAfter).toBeGreaterThan(strandsBefore);
    expect(topOf(cutIn(after))).toBe(before + (strandsAfter - strandsBefore));
  });

  it("options: more cuts and all REBASE enzymes show more; the switch hides them", async () => {
    openTestDoc(record);
    const { container } = renderInDoc(
      <>
        <SideTools />
        <PlasmidMap />
      </>,
    );
    const count = () => container.querySelectorAll(".site-label").length;
    fireEvent.click(screen.getByRole("button", { name: "Restriction site options" }));
    expect(screen.getByText(/45 enzymes shown/)).toBeTruthy();
    await act(async () => fireEvent.click(screen.getByLabelText("Up to twice")));
    const twice = count();
    expect(twice).toBeGreaterThan(45);
    expect(container.querySelectorAll(".site-label:not(.unique)").length).toBeGreaterThan(0); // two-cutters not bold
    await act(async () => fireEvent.click(screen.getByLabelText("Once (unique sites)")));
    await act(async () => fireEvent.click(screen.getByLabelText(/Everything in REBASE/)));
    expect(count()).toBeGreaterThan(45);
    await act(async () => fireEvent.click(screen.getByLabelText("Show restriction sites")));
    expect(count()).toBe(0);
  });
});
