// @vitest-environment jsdom
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { DigestDialog } from "../DigestDialog";
import { LigateDialog } from "../LigateDialog";
import { useWorkspace } from "../../store";
import { useAppSettings } from "../../appSettings";
import { digest, findEnzyme } from "../../lib/digest";
import type { Feature, SeqRecord, Topology } from "../../types";

const opened: { fileName: string; record: SeqRecord }[] = [];
const steps: { kind: string; name: string }[] = [];
vi.mock("../../api", () => ({
  openInNewWindow: async (doc: { fileName: string; record: SeqRecord }) => void opened.push(doc),
  saveStep: async (step: { kind: string; name: string }) => void steps.push(step),
  windowKind: "workspace",
}));

const pad = (n: number, from = 0) => "ACCATCAGCT".repeat(Math.ceil((n + from) / 10)).slice(from, from + n);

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

/** A plasmid with one EcoRI site and one BamHI site. */
const plasmid = record(
  "pTest",
  pad(120) + "GAATTC" + pad(400, 1) + "GGATCC" + pad(150, 3),
  "circular",
  [feature(200, 300, "insert")],
);

function openWorkspace(records: SeqRecord[]) {
  useWorkspace.setState({ docs: [], panes: [null, null, null, null], paneCount: 1, activePane: 0, notice: null, error: null });
  for (const r of records) {
    useWorkspace.getState().addDocument({ path: "", fileName: `${r.name}.gb`, record: r, recordCount: 1 });
  }
}

beforeAll(() => {
  Element.prototype.setPointerCapture = () => {};
});
afterEach(() => {
  cleanup();
  opened.length = 0;
  steps.length = 0;
  useAppSettings.setState({ saveSteps: false });
  useWorkspace.setState({ digestDialog: false, ligateDialog: false });
});

describe("the Digest dialog", () => {
  function showDigest() {
    openWorkspace([plasmid]);
    useWorkspace.setState({ digestDialog: true });
    return render(<DigestDialog />);
  }

  it("offers only the enzymes that cut, rarest first", () => {
    const { container } = showDigest();
    const names = [...container.querySelectorAll(".enzyme-name")].map((n) => n.textContent);
    expect(names).toContain("EcoRI");
    expect(names).toContain("BamHI");
    const cuts = [...container.querySelectorAll(".enzyme-cuts")].map((n) => n.textContent);
    expect(cuts[0]).toBe("1 cut");
  });

  it("asks for an enzyme before it will cut anything", () => {
    const { container } = showDigest();
    expect(container.querySelector(".field-error")!.textContent).toBe("Choose at least one enzyme.");
    expect(container.querySelectorAll(".fragment-list label")).toHaveLength(0);
    expect((screen.getByRole("button", { name: "Keep fragment" }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("cuts with the enzymes ticked and lists the fragments with their ends", () => {
    const { container } = showDigest();
    fireEvent.click(screen.getByRole("checkbox", { name: /EcoRI/ }));
    const one = [...container.querySelectorAll(".fragment-list label")];
    expect(one).toHaveLength(1); // one cut in a plasmid: one linear fragment

    fireEvent.click(screen.getByRole("checkbox", { name: /BamHI/ }));
    const rows = [...container.querySelectorAll(".fragment-list label")];
    expect(rows).toHaveLength(2);
    const ends = rows.map((r) => r.querySelector(".fragment-ends")!.textContent);
    expect(ends.join(" ")).toContain("EcoRI, 5′ AATT");
    expect(ends.join(" ")).toContain("BamHI, 5′ GATC");
    expect(rows[0].querySelector(".fragment-size")!.textContent).toBe("406 bp"); // longest first
  });

  it("keeps the ticked fragments in the project space, ends and all", () => {
    showDigest();
    fireEvent.click(screen.getByRole("checkbox", { name: /EcoRI/ }));
    fireEvent.click(screen.getByRole("checkbox", { name: /BamHI/ }));
    // Both fragments.
    const [, second] = screen.getAllByRole("checkbox", { name: /bp/ });
    fireEvent.click(second);
    fireEvent.click(screen.getByRole("button", { name: "Keep 2 fragments" }));

    const docs = useWorkspace.getState().docs.map((d) => d.store.getState().doc.record);
    expect(docs).toHaveLength(3); // the plasmid and its two fragments
    const fragments = docs.slice(1);
    expect(fragments.every((f) => f.topology === "linear")).toBe(true);
    expect(fragments.every((f) => f.ends?.left.kind === "5")).toBe(true);
    expect(opened).toHaveLength(0); // they went to the project space, not to new windows
    expect(useWorkspace.getState().notice?.text).toBe("2 fragments added to the project space");
  });
});

describe("the Ligate dialog", () => {
  const fragments = digest(plasmid, [findEnzyme("EcoRI", "commercial")!, findEnzyme("BamHI", "commercial")!]).map(
    (f) => f.record,
  );

  function showLigate(records: SeqRecord[]) {
    openWorkspace(records);
    useWorkspace.setState({ ligateDialog: true });
    return render(<LigateDialog />);
  }

  it("starts empty and asks for fragments", () => {
    const { container } = showLigate(fragments);
    expect(container.querySelector(".empty-note")!.textContent).toBe("Nothing added yet.");
    expect(container.querySelector(".field-error")!.textContent).toBe("Add the fragments to ligate.");
    expect((screen.getByRole("button", { name: "Ligate" }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("adds fragments and shows each one's ends", () => {
    const { container } = showLigate(fragments);
    fireEvent.click(screen.getByRole("button", { name: "Add fragment" }));
    const parts = [...container.querySelectorAll(".ligate-part")];
    expect(parts).toHaveLength(1);
    expect(parts[0].querySelector(".part-ends")!.textContent).toMatch(/5′/);

    fireEvent.click(within(parts[0] as HTMLElement).getByRole("button", { name: /^Remove/ }));
    expect(container.querySelectorAll(".ligate-part")).toHaveLength(0);
  });

  it("puts the plasmid back together and keeps it", async () => {
    const { container } = showLigate(fragments);
    const select = screen.getByLabelText("Sequence to add") as HTMLSelectElement;
    fireEvent.click(screen.getByRole("button", { name: "Add fragment" }));
    fireEvent.change(select, { target: { value: "1" } });
    fireEvent.click(screen.getByRole("button", { name: "Add fragment" }));

    const shapes = [...container.querySelectorAll(".product-shape")].map((s) => s.textContent);
    expect(shapes[0]).toBe("circular"); // circles first
    const circular = container.querySelector(".product-list label")!;
    expect(circular.querySelector(".product-size")!.textContent).toBe("682 bp"); // the whole plasmid

    await act(async () => {
      fireEvent.submit(screen.getByRole("button", { name: "Ligate" }).closest("form")!);
    });
    // The product joins the project space rather than going off to a window of its own.
    expect(opened).toHaveLength(0);
    const docs = useWorkspace.getState().docs;
    const made = docs[docs.length - 1].store.getState().doc.record;
    expect(made.topology).toBe("circular");
    expect(made.sequence).toHaveLength(plasmid.sequence.length);
    // The insert the enzymes cut around is whole and in one piece.
    expect(made.features.filter((f) => f.label === "insert")).toHaveLength(1);
  });

  it("refuses ends that do not match", () => {
    const odd = record("other", pad(60) + "GAATTC" + pad(60, 7), "linear");
    const { container } = showLigate([fragments[0], odd]);
    fireEvent.click(screen.getByRole("button", { name: "Add fragment" }));
    fireEvent.change(screen.getByLabelText("Sequence to add"), { target: { value: "1" } });
    fireEvent.click(screen.getByRole("button", { name: "Add fragment" }));
    expect(container.querySelector(".field-error")!.textContent).toContain("These ends do not go together");
  });

  it("writes a step file when that is switched on", async () => {
    useAppSettings.setState({ saveSteps: true });
    showLigate(fragments);
    fireEvent.click(screen.getByRole("button", { name: "Add fragment" }));
    fireEvent.change(screen.getByLabelText("Sequence to add"), { target: { value: "1" } });
    fireEvent.click(screen.getByRole("button", { name: "Add fragment" }));
    await act(async () => {
      fireEvent.submit(screen.getByRole("button", { name: "Ligate" }).closest("form")!);
    });
    expect(steps).toHaveLength(1);
    expect(steps[0].kind).toBe("ligation");
  });

  it("will not ligate a circular sequence", () => {
    const { container } = showLigate([plasmid]);
    fireEvent.click(screen.getByRole("button", { name: "Add fragment" }));
    expect(container.querySelector(".field-error")!.textContent).toContain("is circular");
  });
});
