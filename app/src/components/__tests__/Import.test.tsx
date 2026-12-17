// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";

const lookUp = vi.fn();
const downloadSequences = vi.fn();
const downloadFolder = vi.fn(async () => "/Users/someone/Documents/OpenGene/sample");
const chooseDownloadFolder = vi.fn();
const openFiles = vi.fn(async () => {});

vi.mock("../../api", () => ({
  lookUp,
  downloadSequences,
  downloadFolder,
  chooseDownloadFolder,
  openFiles,
  windowKind: "sequence",
  inDesktopApp: true,
}));

const { ImportDialog } = await import("../ImportDialog");
const { useWorkspace } = await import("../../store");

const ACT1 = {
  database: "sgd" as const,
  locus: {
    name: "ACT1",
    systematic: "YFL039C",
    id: "S000001855",
    kind: "ORF",
    qualifier: "Verified",
    description: "Actin, structural protein in cytoskeleton",
    aliases: ["ABY1"],
  },
  entries: [
    { kind: "flank" as const, residues: "ACGT".repeat(10), length: 3437, chromosome: "Chromosome VI", start: 52260, end: 55696, strand: "reverse" as const, strain: "S288C" },
    { kind: "genomic" as const, residues: "ACGT".repeat(5), length: 1437, chromosome: "Chromosome VI", start: 53260, end: 54696, strand: "reverse" as const, strain: "S288C" },
    { kind: "cds" as const, residues: "ATG", length: 1128, chromosome: null, start: null, end: null, strand: null, strain: "S288C" },
    { kind: "protein" as const, residues: "MDS", length: 375, chromosome: null, start: null, end: null, strand: null, strain: "S288C" },
  ],
};

const search = (text: string) => {
  fireEvent.change(screen.getByLabelText("Gene"), { target: { value: text } });
  fireEvent.submit(screen.getByLabelText("Import a sequence"));
};
const tick = (label: string) => screen.getByTitle(new RegExp(label, "i")).querySelector("input")!;

beforeEach(() => {
  vi.clearAllMocks();
  useWorkspace.setState({ importDialog: true, notice: null });
  lookUp.mockResolvedValue(ACT1);
  downloadSequences.mockResolvedValue([{ path: "/Users/someone/Documents/OpenGene/sample/ACT1_YFL039C_1kb.fasta", kind: "flank" }]);
});
afterEach(cleanup);

describe("looking a gene up", () => {
  it("asks the database that is chosen, for what was typed", async () => {
    render(<ImportDialog />);
    expect((screen.getByLabelText("Database") as HTMLSelectElement).value).toBe("sgd");
    search("ACT1");
    await waitFor(() => expect(lookUp).toHaveBeenCalledWith("sgd", "ACT1"));
  });

  it("shows what was found before anything is written", async () => {
    render(<ImportDialog />);
    search("YFL039C");
    expect(await screen.findByText("ACT1 · YFL039C")).toBeTruthy();
    expect(screen.getByText("S000001855")).toBeTruthy();
    expect(screen.getByText("ORF · Verified")).toBeTruthy();
    expect(screen.getByText("ABY1")).toBeTruthy();
    expect(screen.getByText(/Actin, structural protein/)).toBeTruthy();
    expect(downloadSequences).not.toHaveBeenCalled();
  });

  it("gives each sequence's size, and starts with the kilobase either side ticked", async () => {
    render(<ImportDialog />);
    search("ACT1");
    await screen.findByText("ACT1 · YFL039C");
    expect(tick("gene with a kilobase either side").checked).toBe(true);
    expect(tick("as it sits on the chromosome").checked).toBe(false);
    expect(screen.getByText("3,437 bp · Chromosome VI 52,260–55,696, reverse")).toBeTruthy();
    expect(screen.getByText("375 aa")).toBeTruthy();
  });

  it("says what went wrong, and writes nothing", async () => {
    lookUp.mockRejectedValue(new Error("NOTAGENE is not in SGD"));
    render(<ImportDialog />);
    search("NOTAGENE");
    expect(await screen.findByText("NOTAGENE is not in SGD")).toBeTruthy();
    expect(screen.queryByText("What to download")).toBeNull();
  });

  it("greys out a sequence the gene does not have", async () => {
    lookUp.mockResolvedValue({ ...ACT1, entries: ACT1.entries.slice(0, 1) });
    render(<ImportDialog />);
    search("tP(UGG)A");
    await screen.findByText("ACT1 · YFL039C");
    expect(tick("What is translated").disabled).toBe(true);
    expect(screen.getAllByText("not held")).toHaveLength(3);
  });
});

describe("downloading", () => {
  it("writes only what is ticked, and opens the DNA", async () => {
    render(<ImportDialog />);
    search("ACT1");
    await screen.findByText("ACT1 · YFL039C");
    fireEvent.click(tick("What is translated"));
    fireEvent.click(screen.getByRole("button", { name: "Download 2 files" }));
    await waitFor(() => expect(downloadSequences).toHaveBeenCalledWith(ACT1, ["flank", "cds"]));
    await waitFor(() =>
      expect(openFiles).toHaveBeenCalledWith(["/Users/someone/Documents/OpenGene/sample/ACT1_YFL039C_1kb.fasta"]),
    );
    expect(useWorkspace.getState().notice?.text).toContain("ACT1_YFL039C_1kb.fasta");
    expect(useWorkspace.getState().importDialog).toBe(false);
  });

  it("leaves a protein file to sit on disk rather than opening it", async () => {
    downloadSequences.mockResolvedValue([{ path: "/x/ACT1_YFL039C_protein.fasta", kind: "protein" }]);
    render(<ImportDialog />);
    search("ACT1");
    await screen.findByText("ACT1 · YFL039C");
    fireEvent.click(tick("gene with a kilobase either side"));
    fireEvent.click(tick("amino acids"));
    fireEvent.click(screen.getByRole("button", { name: "Download" }));
    await waitFor(() => expect(downloadSequences).toHaveBeenCalledWith(ACT1, ["protein"]));
    expect(openFiles).not.toHaveBeenCalled();
  });

  it("says where the files will go, and lets that be changed", async () => {
    chooseDownloadFolder.mockResolvedValue("/Users/someone/Desktop");
    render(<ImportDialog />);
    expect(await screen.findByText("OpenGene/sample")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Change…" }));
    await waitFor(() => expect(screen.getByText("someone/Desktop")).toBeTruthy());
  });

  it("cannot download before anything has been looked up", () => {
    render(<ImportDialog />);
    expect((screen.getByRole("button", { name: "Download" }) as HTMLButtonElement).disabled).toBe(true);
  });
});
