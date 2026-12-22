// @vitest-environment jsdom
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { ProtocolView } from "../ProtocolView";
import { useWorkspace } from "../../store";
import { reverseComplement } from "../../lib/seq";
import type { Primer, SeqRecord } from "../../types";

let seed = 5;
const bases = (n: number) => {
  let out = "";
  for (let i = 0; i < n; i++) {
    seed = (seed * 48271) % 2147483647;
    out += "ACGT"[seed % 4];
  }
  return out;
};

/** A plasmid with one EcoRI site and one BamHI site, and two primers on it. */
const SEQUENCE = bases(100) + "GAATTC" + bases(400) + "GGATCC" + bases(150);
const primer = (name: string, start: number, end: number, strand: "forward" | "reverse"): Primer => ({
  name,
  sequence: strand === "forward" ? SEQUENCE.slice(start, end) : reverseComplement(SEQUENCE.slice(start, end)),
  start,
  end,
  strand,
});
const plasmid: SeqRecord = {
  name: "pTest",
  definition: null,
  accession: null,
  molecule: "DNA",
  topology: "circular",
  sequence: SEQUENCE,
  features: [],
  primers: [primer("fwd", 150, 172, "forward"), primer("rev", 400, 422, "reverse")],
};

function openWorkspace() {
  useWorkspace.setState({
    docs: [],
    panes: [null, null, null, null],
    paneCount: 1,
    activePane: 0,
    notice: null,
    error: null,
    workflows: [],
    activeWorkflow: null,
    workspaceView: "panes",
  });
  // The chart shows a workflow, so the window needs one open on it.
  useWorkspace.getState().newWorkflow("Test workflow");
  useWorkspace.getState().addDocument({ path: "", fileName: "pTest.gb", record: plasmid, recordCount: 1 });
  useWorkspace.setState({ workspaceView: "flow" });
}

/** Starts a chain from the + on the first level, which adds a sequence. */
const addSequence = () => fireEvent.click(screen.getByRole("button", { name: "Add a sequence" }));
/** Adds a step from the + on the right of a card, so it takes what that made. */
const addAfter = (n: number, label: string) => {
  fireEvent.click(within(node(n)).getByRole("button", { name: /^Add a step that takes/ }));
  fireEvent.click(screen.getByRole("menuitem", { name: label }));
};
const cards = () => [...document.querySelectorAll<HTMLElement>(".protocol-card")];
const card = (n: number) => cards()[n];
const node = (n: number) => [...document.querySelectorAll<HTMLElement>(".protocol-node")][n];

/** Picks the plasmid on a Sequence card. Its id depends on what has been
 *  opened before, so the option is found by name rather than guessed. */
const chooseSequence = (on: HTMLElement) => {
  const select = within(on).getByRole("combobox") as HTMLSelectElement;
  const option = [...select.options].find((o) => o.textContent?.startsWith("pTest"))!;
  fireEvent.change(select, { target: { value: option.value } });
};

/** Types an enzyme into a digest card's search box and takes it with Enter. */
const addEnzyme = (on: HTMLElement, name: string) => {
  const box = within(on).getByLabelText("Search enzymes");
  fireEvent.change(box, { target: { value: name } });
  fireEvent.keyDown(box, { key: "Enter" });
};

beforeAll(() => {
  window.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver;
});
afterEach(cleanup);

describe("building a design", () => {
  it("says what the chart is for until there is a step on it", () => {
    openWorkspace();
    render(<ProtocolView />);
    expect(screen.getByText(/Build a cloning design out of steps/)).toBeTruthy();
  });

  it("stands a sequence at the start, and says what it is", () => {
    openWorkspace();
    render(<ProtocolView />);
    addSequence();
    chooseSequence(card(0));
    expect(within(card(0)).getByText("662 bp · circular")).toBeTruthy();
    expect(screen.queryByRole("status")).toBeNull();
  });

  it("offers only the steps that take a sequence in from a card's +", () => {
    openWorkspace();
    render(<ProtocolView />);
    addSequence();
    fireEvent.click(within(node(0)).getByRole("button", { name: /^Add a step that takes/ }));
    // A sequence is not among them: one cannot be added to another.
    expect(screen.getAllByRole("menuitem").map((b) => b.textContent)).toEqual(["PCR", "Digest", "Ligate"]);
  });

  it("asks a PCR and a digest for one sequence only, and a ligation for as many as it likes", () => {
    openWorkspace();
    render(<ProtocolView />);
    addSequence();
    chooseSequence(card(0));
    addSequence();
    chooseSequence(card(1));
    addAfter(0, "Digest");
    // The digest is full once the sequence feeds it, so it is offered no second one.
    expect(within(card(2)).queryByLabelText("Add an input")).toBeNull();
    addAfter(0, "Ligate");
    expect(within(card(3)).getByLabelText("Add an input")).toBeTruthy();
  });

  it("hooks a new step onto the card its + hangs from", () => {
    openWorkspace();
    render(<ProtocolView />);
    addSequence();
    chooseSequence(card(0));
    addAfter(0, "PCR");
    // The PCR card says what feeds it, and asks for its primers.
    expect(within(card(1)).getByText("Input Sequence: pTest")).toBeTruthy();
    expect(within(card(1)).getByText("Choose a forward and a reverse primer.")).toBeTruthy();
    fireEvent.change(within(card(1)).getByLabelText(/Forward/), { target: { value: "fwd" } });
    fireEvent.change(within(card(1)).getByLabelText(/Reverse/), { target: { value: "rev" } });
    expect(within(card(1)).getByText("272 bp from pTest")).toBeTruthy();
    expect(within(card(1)).getByRole("button", { name: "Open PCR_pTest" })).toBeTruthy();
    // The bar only speaks up when something cannot run.
    expect(screen.queryByRole("status")).toBeNull();
  });

  it("numbers a digest's fragments by size, biggest first", () => {
    openWorkspace();
    render(<ProtocolView />);
    addSequence();
    chooseSequence(card(0));
    addAfter(0, "Digest");
    expect(within(card(1)).getByText("Choose at least one enzyme.")).toBeTruthy();
    addEnzyme(card(1), "EcoRI");
    addEnzyme(card(1), "BamHI");
    expect(within(card(1)).getByText("fragment 1 of 2 · 406 bp")).toBeTruthy();
    // The fragments are offered biggest first, whatever order they are cut in.
    const fragment = within(card(1)).getByLabelText(/Fragment/);
    expect([...fragment.querySelectorAll("option")].map((o) => o.textContent)).toEqual([
      "1 · 406 bp · EcoRI / BamHI",
      "2 · 256 bp · BamHI / EcoRI",
    ]);
    fireEvent.change(fragment, { target: { value: "2" } });
    expect(within(card(1)).getByText("fragment 2 of 2 · 256 bp")).toBeTruthy();
  });

  it("joins two fragments back into a circle", () => {
    openWorkspace();
    render(<ProtocolView />);
    addSequence();
    chooseSequence(card(0));
    const cut = (pick: string) => {
      addAfter(0, "Digest");
      const made = cards()[cards().length - 1];
      addEnzyme(made, "EcoRI");
      addEnzyme(made, "BamHI");
      fireEvent.change(within(made).getByLabelText(/Fragment/), { target: { value: pick } });
    };
    cut("1");
    cut("2");
    addAfter(1, "Ligate");
    const join = cards()[cards().length - 1];
    // The ligation starts hooked to the digest that was selected; the other
    // is added from its own list, which names what each step made.
    const feed = within(join).getByLabelText("Add an input") as HTMLSelectElement;
    const other = [...feed.options].find((o) => o.textContent?.startsWith("Digest"))!;
    fireEvent.change(feed, { target: { value: other.value } });
    // The whole plasmid, back in one piece.
    expect(join.querySelector(".protocol-detail")?.textContent).toBe("circular · 662 bp");
    expect(join.className).toContain("good");
    expect(screen.queryByRole("status")).toBeNull();
  });
});

describe("what the chart says about a design that cannot work", () => {
  it("marks the step that fails and says why", () => {
    openWorkspace();
    render(<ProtocolView />);
    addSequence();
    chooseSequence(card(0));
    addAfter(0, "Digest");
    addEnzyme(card(1), "EcoRI");
    expect(within(card(1)).getByText(/cuts pTest only once/)).toBeTruthy();
    expect(card(1).className).toContain("bad");
    expect(screen.getByRole("status").textContent).toBe("1 step cannot run.");
  });

  it("holds the steps behind a failure rather than blaming them", () => {
    openWorkspace();
    render(<ProtocolView />);
    addSequence();
    addAfter(0, "Digest"); // nothing chosen on the sequence, so both are stuck
    expect(within(card(0)).getByText("Choose a sequence.")).toBeTruthy();
    expect(within(card(1)).getByText("waiting on input sequence")).toBeTruthy();
    expect(card(1).className).toContain("waiting");
    expect(screen.getByRole("status").textContent).toBe("1 step cannot run, and 1 waiting on it.");
  });

  it("takes a step out, and unhooks whatever it fed", () => {
    openWorkspace();
    render(<ProtocolView />);
    addSequence();
    chooseSequence(card(0));
    addAfter(0, "PCR");
    expect(cards()).toHaveLength(2);
    fireEvent.click(within(card(0)).getByRole("button", { name: "Remove Input Sequence step" }));
    expect(cards()).toHaveLength(1);
    expect(within(card(0)).getByText("Nothing feeds this step.")).toBeTruthy();
  });

  it("clears the whole chart when asked", () => {
    openWorkspace();
    render(<ProtocolView />);
    addSequence();
    act(() => void fireEvent.click(screen.getByRole("button", { name: "Clear" })));
    expect(cards()).toHaveLength(0);
    expect(screen.getByText(/Build a cloning design out of steps/)).toBeTruthy();
  });
});
