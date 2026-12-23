// @vitest-environment jsdom
// A file saved with primers and reopened: the views must draw primers,
// features and restriction sites together.
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import { cleanup } from "@testing-library/react";
import saved from "../../../dev-fixtures/sample_with_primers.json";
import { PlasmidMap } from "../PlasmidMap";
import { SequenceView } from "../SequenceView";
import { doc, openTestDoc, renderInDoc } from "./testDoc";
import type { SeqRecord } from "../../types";

const record = saved as unknown as SeqRecord;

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

describe("reopening a file that has primers", () => {
  it("the record carries its primers, read back from primer_bind features", () => {
    expect(record.primers.map((p) => p.name)).toEqual(["Coa4-fwd", "Coa4-rev"]);
    expect(record.primers[0].sequence.startsWith("GGGTTTCTCGAG")).toBe(true);
    expect(record.features.some((f) => f.kind === "primer_bind")).toBe(false);
  });

  it("the map draws the primers next to the enzyme labels, not instead of them", () => {
    openTestDoc(record);
    const { container } = renderInDoc(<PlasmidMap />);
    expect(container.querySelectorAll(".map-primer").length).toBe(2);
    // Every enzyme label still names an enzyme (primer labels are not mistaken for sites).
    const sites = [...container.querySelectorAll(".site-label")];
    expect(sites.length).toBeGreaterThan(10);
    expect(sites.every((s) => (s.querySelector(".site-name")?.textContent ?? "").length > 1)).toBe(true);
  });

  it("the sequence view draws both primers with their 5′ tails", () => {
    openTestDoc(record);
    doc.setState({ view: "sequence" });
    const { container } = renderInDoc(<SequenceView />);
    const names = [...container.querySelectorAll(".seq-primer-label")].map((l) => l.textContent);
    expect(names).toEqual(["Coa4-fwd (+12 nt 5′)", "Coa4-rev (+12 nt 5′)"]);
    expect(container.querySelectorAll(".seq-primer-bases.raised").length).toBe(2);
  });
});
