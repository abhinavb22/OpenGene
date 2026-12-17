// @vitest-environment jsdom
import { afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import sample from "../../../dev-fixtures/sample_1.json";
import { Panes } from "../Panes";
import { WorkspacePanel } from "../WorkspacePanel";
import { PaneLayout } from "../Toolbar";
import { docStoreById, useWorkspace } from "../../store";
import type { OpenedFile, SeqRecord } from "../../types";

const base = sample as unknown as SeqRecord;
const file = (name: string): OpenedFile => ({
  path: `/data/${name}.gbk`,
  fileName: `${name}.gbk`,
  record: { ...base, name },
  recordCount: 1,
});

beforeAll(() => {
  Element.prototype.setPointerCapture = () => {}; // jsdom has no real pointers
  Object.defineProperty(HTMLElement.prototype, "clientWidth", { configurable: true, get: () => 800 });
  Object.defineProperty(HTMLElement.prototype, "clientHeight", { configurable: true, get: () => 600 });
  globalThis.ResizeObserver = class {
    observe() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver;
  HTMLCanvasElement.prototype.getContext = (() => ({
    font: "",
    measureText: (t: string) => ({ width: t.length * 8 }),
  })) as unknown as typeof HTMLCanvasElement.prototype.getContext;
});
beforeEach(() => {
  useWorkspace.setState({ docs: [], panes: [null, null, null, null], paneCount: 1, activePane: 0, sidebarOpen: true });
});
afterEach(cleanup);

const ws = () => useWorkspace.getState();
const nameIn = (pane: number) => docStoreById(ws().panes[pane])?.getState().doc.record.name ?? null;

describe("workspace rules", () => {
  it("opens into the active pane, and fills empty panes first", () => {
    ws().addDocument(file("A"));
    ws().addDocument(file("B")); // one pane: B replaces A on screen, A stays in the list
    expect(ws().docs).toHaveLength(2);
    expect(nameIn(0)).toBe("B");
    ws().setPaneCount(2); // the new pane gets the sequence not on screen
    expect([nameIn(0), nameIn(1)]).toEqual(["B", "A"]);
    ws().setPaneCount(3);
    expect(nameIn(2)).toBeNull();
    ws().addDocument(file("C")); // goes to the empty pane
    expect(nameIn(2)).toBe("C");
    expect(ws().activePane).toBe(2);
  });

  it("does not open the same file twice", () => {
    ws().addDocument(file("A"));
    ws().addDocument(file("A"));
    expect(ws().docs).toHaveLength(1);
  });

  it("goes to a sequence already on screen, and swaps when dragged onto another pane", () => {
    const a = ws().addDocument(file("A"));
    ws().setPaneCount(2);
    const b = ws().addDocument(file("B"));
    ws().setActivePane(1);
    ws().showInPane(a); // already in pane 1: just make that pane active
    expect([nameIn(0), nameIn(1), ws().activePane]).toEqual(["A", "B", 0]);
    ws().showInPane(b, 0); // drag B onto pane 1: swap
    expect([nameIn(0), nameIn(1)]).toEqual(["B", "A"]);
  });

  it("refills a pane when its sequence is removed", () => {
    ws().addDocument(file("A"));
    const b = ws().addDocument(file("B"));
    ws().setPaneCount(1);
    expect(nameIn(0)).toBe("B");
    ws().removeDocument(b);
    expect(nameIn(0)).toBe("A");
  });

  it("keeps a selection to its own sequence", () => {
    const a = ws().addDocument(file("A"));
    ws().setPaneCount(2);
    const b = ws().addDocument(file("B"));
    docStoreById(a)!.getState().select({ start: 10, end: 40 });
    expect(docStoreById(b)!.getState().selection).toBeNull();
  });
});

describe("workspace on screen", () => {
  it("lists sequences, sets 1–4 panes, and shows a sequence in the active pane", () => {
    ws().addDocument(file("Alpha"));
    ws().addDocument(file("Beta"));
    ws().addDocument(file("Gamma"));
    for (const d of ws().docs) d.store.setState({ view: "sequence" });
    const { container } = render(
      <>
        <Panes />
        <PaneLayout />
        <WorkspacePanel />
      </>,
    );
    // The layouts are behind one button in the toolbar.
    const layouts = () => {
      fireEvent.click(screen.getByRole("button", { name: /^Panes:/ }));
      return screen;
    };
    const list = screen.getByRole("list", { name: "Sequences in this workspace" });
    expect(within(list).getAllByRole("listitem").map((li) => li.querySelector(".workspace-item-name")!.textContent)).toEqual([
      "Alpha",
      "Beta",
      "Gamma",
    ]);
    expect(container.querySelectorAll(".pane")).toHaveLength(1);

    fireEvent.click(layouts().getByRole("menuitemradio", { name: "4 panes" }));
    expect(container.querySelectorAll(".pane")).toHaveLength(4);
    expect(container.querySelector(".panes")!.className).toContain("layout-4");
    expect([...container.querySelectorAll(".pane-header strong")].map((e) => e.textContent)).toEqual(["Gamma", "Alpha", "Beta"]);
    expect(container.querySelector('[data-pane="3"] .empty-pane')).toBeTruthy();

    fireEvent.click(layouts().getByRole("menuitemradio", { name: "3 panes" }));
    expect(container.querySelector(".panes")!.className).toContain("layout-3");

    // Click pane 2, then pick Gamma (already in pane 1) from the list: pane 1 becomes active again.
    fireEvent.pointerDown(container.querySelector('[data-pane="1"]')!);
    expect(ws().activePane).toBe(1);
    expect(container.querySelector('[data-pane="1"]')!.className).toContain("active");
    const gamma = within(list).getAllByRole("listitem")[2];
    fireEvent.pointerDown(gamma, { button: 0, clientX: 5, clientY: 5 });
    fireEvent.pointerUp(gamma, { clientX: 5, clientY: 5 });
    expect(ws().activePane).toBe(0);

    // The tab folds the list away and back.
    fireEvent.click(screen.getByRole("button", { name: /Workspace/ }));
    expect(screen.queryByRole("list", { name: "Sequences in this workspace" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /Workspace/ }));
    expect(screen.getByRole("list", { name: "Sequences in this workspace" })).toBeTruthy();
  });

  it("keeps the workflows above the sequences, and opens one when it is clicked", () => {
    useWorkspace.setState({ workflows: [], activeWorkflow: null, workspaceView: "panes" });
    ws().addDocument(file("Alpha"));
    for (const d of ws().docs) d.store.setState({ view: "sequence" });
    render(<WorkspacePanel />);

    act(() => {
      fireEvent.click(screen.getByRole("button", { name: "+ New workflow" }));
    });
    const list = screen.getByRole("list", { name: "Workflows in this workspace" });
    expect(within(list).getByText("Workflow 1")).toBeTruthy();
    // The box is ready for the next name, numbered past the one just made.
    expect((screen.getByLabelText("Name for a new workflow") as HTMLInputElement).placeholder).toBe("Workflow 2");
    expect(within(list).getByText("empty")).toBeTruthy();
    // A new workflow is shown at once.
    expect(ws().workspaceView).toBe("flow");
    expect(ws().activeWorkflow).not.toBeNull();

    // A name typed into the box is used instead, and the box clears.
    const box = screen.getByLabelText("Name for a new workflow") as HTMLInputElement;
    fireEvent.change(box, { target: { value: "  pRS416 build  " } });
    act(() => {
      fireEvent.keyDown(box, { key: "Enter" });
    });
    expect(within(list).getByText("pRS416 build")).toBeTruthy();
    expect(box.value).toBe("");

    // Clicking a sequence comes back to the panes.
    const sequences = screen.getByRole("list", { name: "Sequences in this workspace" });
    const alpha = within(sequences).getAllByRole("listitem")[0];
    fireEvent.pointerDown(alpha, { button: 0, clientX: 5, clientY: 5 });
    fireEvent.pointerUp(alpha, { clientX: 5, clientY: 5 });
    expect(ws().workspaceView).toBe("panes");

    // And a workflow goes back to it.
    act(() => {
      fireEvent.pointerDown(within(list).getAllByRole("listitem")[0]);
    });
    expect(ws().workspaceView).toBe("flow");

    // Double-clicking a name opens it for typing; Return keeps the new one.
    const first = within(list).getAllByRole("listitem")[0];
    fireEvent.doubleClick(within(first).getByText("Workflow 1"));
    const rename = screen.getByLabelText("Rename Workflow 1") as HTMLInputElement;
    fireEvent.change(rename, { target: { value: "Tagging" } });
    act(() => {
      fireEvent.keyDown(rename, { key: "Enter" });
    });
    expect(ws().workflows.map((w) => w.name)).toEqual(["Tagging", "pRS416 build"]);

    act(() => {
      fireEvent.click(screen.getByRole("button", { name: "Remove Tagging" }));
    });
    expect(ws().workflows.map((w) => w.name)).toEqual(["pRS416 build"]);
  });

  it("renames the workspace itself", () => {
    useWorkspace.setState({ windowName: "Coa4 cloning" });
    render(<WorkspacePanel />);
    fireEvent.doubleClick(screen.getByText("Coa4 cloning"));
    const box = screen.getByLabelText("Rename Coa4 cloning") as HTMLInputElement;
    fireEvent.change(box, { target: { value: "Coa4 tagging" } });
    act(() => {
      fireEvent.keyDown(box, { key: "Enter" });
    });
    expect(ws().windowName).toBe("Coa4 tagging");
    expect(screen.getByText("Coa4 tagging")).toBeTruthy();

    // Escape leaves the name as it was.
    fireEvent.doubleClick(screen.getByText("Coa4 tagging"));
    const again = screen.getByLabelText("Rename Coa4 tagging") as HTMLInputElement;
    fireEvent.change(again, { target: { value: "no" } });
    act(() => {
      fireEvent.keyDown(again, { key: "Escape" });
    });
    expect(ws().windowName).toBe("Coa4 tagging");
  });

  it("removes a sequence from the list", () => {
    ws().addDocument(file("Alpha"));
    ws().addDocument(file("Beta"));
    for (const d of ws().docs) d.store.setState({ view: "sequence" });
    render(<WorkspacePanel />);
    act(() => {
      fireEvent.click(screen.getByRole("button", { name: "Remove Alpha from the workspace" }));
    });
    return Promise.resolve().then(() => {
      expect(ws().docs.map((d) => d.store.getState().doc.record.name)).toEqual(["Beta"]);
    });
  });
});
