// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { act, cleanup, fireEvent } from "@testing-library/react";
import { openTestDoc, renderInDoc, doc as useApp } from "./testDoc";
import { MapZoom } from "../MapZoom";
import { usePinchZoom } from "../../lib/hooks";
import { useRef } from "react";
import type { SeqRecord } from "../../types";

const record = { name: "p", sequence: "ACGT".repeat(100), topology: "circular", features: [], primers: [] } as unknown as SeqRecord;

describe("map zoom", () => {
  beforeEach(() => void openTestDoc(record));
  afterEach(cleanup);

  it("shows the zoom level, zooms the map and leaves the sequence text alone", () => {
    const { getByLabelText, getByRole } = renderInDoc(<MapZoom />);
    const text = useApp.getState().seqFontSize;
    expect(getByRole("button", { name: /%$/ }).textContent).toBe("100%");
    fireEvent.change(getByLabelText("Map zoom"), { target: { value: "0.5" } });
    expect(useApp.getState().mapZoom).toBeCloseTo(Math.sqrt(10));
    expect(getByRole("button", { name: /%$/ }).textContent).toBe("316%");
    expect(useApp.getState().seqFontSize).toBe(text);
  });

  it("follows a trackpad pinch, in either form it arrives, and ⌘+ goes on from there", () => {
    function Pinchable() {
      const ref = useRef<HTMLDivElement>(null);
      usePinchZoom(ref, true, () => useApp.getState().mapZoom, (z) => useApp.getState().setMapZoom(z));
      return <div ref={ref} data-testid="map" />;
    }
    const map = renderInDoc(<Pinchable />).getByTestId("map");
    const gesture = (type: string, scale: number) =>
      act(() => void map.dispatchEvent(Object.assign(new Event(type, { cancelable: true }), { scale, clientX: 0 })));
    gesture("gesturestart", 1);
    gesture("gesturechange", 2);
    gesture("gesturechange", 2.5); // measured from the start, not from the last change
    expect(useApp.getState().mapZoom).toBe(2.5);
    act(() => useApp.getState().stepMapZoom(1));
    expect(useApp.getState().mapZoom).toBe(3);
    fireEvent.wheel(map, { deltaY: 10 }); // an ordinary scroll
    expect(useApp.getState().mapZoom).toBe(3);
    fireEvent.wheel(map, { deltaY: -10, ctrlKey: true });
    expect(useApp.getState().mapZoom).toBeGreaterThan(3);
    gesture("gesturestart", 1);
    gesture("gesturechange", 0.01);
    expect(useApp.getState().mapZoom).toBe(1);
  });

  it("zooms in and out with the + and − buttons", () => {
    const { getByLabelText } = renderInDoc(<MapZoom />);
    fireEvent.click(getByLabelText("Zoom in"));
    expect(useApp.getState().mapZoom).toBe(1.5);
    fireEvent.click(getByLabelText("Zoom out"));
    expect(useApp.getState().mapZoom).toBe(1);
  });

  it("steps within its limits, and the percentage undoes zoom and turn", () => {
    const { getByRole } = renderInDoc(<MapZoom />);
    act(() => useApp.getState().stepMapZoom(-1));
    expect(useApp.getState().mapZoom).toBe(1);
    act(() => { for (let i = 0; i < 9; i++) useApp.getState().stepMapZoom(1); });
    expect(useApp.getState().mapZoom).toBe(10);
    act(() => useApp.getState().setMapTurn(1));
    fireEvent.click(getByRole("button", { name: /%$/ }));
    expect([useApp.getState().mapZoom, useApp.getState().mapTurn]).toEqual([1, 0]);
  });
});
