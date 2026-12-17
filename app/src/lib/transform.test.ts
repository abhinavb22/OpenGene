import { describe, expect, it } from "vitest";
import { flipSelection, moveSelection, originProblem, reverseComplementRecord, setOrigin } from "./transform";
import { reverseComplement } from "./seq";
import type { Feature, Primer, SeqRecord, Span } from "../types";

const span = (start: number, end: number, strand: "forward" | "reverse" = "forward"): Span => ({
  start,
  end,
  strand,
  partialStart: false,
  partialEnd: false,
});

const feature = (spans: Span[], strand: "forward" | "reverse" = "forward", label = "gene"): Feature => ({
  kind: "CDS",
  label,
  strand,
  qualifiers: [],
  location: { raw: "join(1..10)", spans },
});

const primer = (start: number, end: number, strand: "forward" | "reverse" = "forward"): Primer => ({
  name: "p1",
  sequence: "ACGTACGTACGT",
  start,
  end,
  strand,
});

/** 400 bases of nothing in particular. */
const bases = (() => {
  let seed = 7;
  let out = "";
  for (let i = 0; i < 400; i++) {
    seed = (seed * 48271) % 2147483647;
    out += "ACGT"[seed % 4];
  }
  return out;
})();

const record = (over: Partial<SeqRecord> = {}): SeqRecord => ({
  name: "pTest",
  definition: null,
  accession: null,
  molecule: "DNA",
  topology: "circular",
  sequence: bases,
  features: [],
  primers: [],
  ...over,
});

describe("reverse complement", () => {
  it("turns the sequence over", () => {
    const flipped = reverseComplementRecord(record());
    expect(flipped.sequence).toBe(reverseComplement(bases));
    expect(reverseComplementRecord(flipped).sequence).toBe(bases); // and back again
  });

  it("mirrors a feature and swaps its strand", () => {
    const flipped = reverseComplementRecord(record({ features: [feature([span(100, 150)], "forward")] }));
    const f = flipped.features[0];
    expect(f.strand).toBe("reverse");
    expect(f.location.spans[0]).toMatchObject({ start: 250, end: 300, strand: "reverse" });
    // The bases under the feature are the same ones, read the other way.
    expect(flipped.sequence.slice(250, 300)).toBe(reverseComplement(bases.slice(100, 150)));
  });

  it("keeps a join's pieces in reading order and swaps the partial marks", () => {
    const pieces = [
      { ...span(10, 20), partialStart: true },
      { ...span(40, 60), partialEnd: true },
    ];
    const f = reverseComplementRecord(record({ features: [feature(pieces)] })).features[0];
    expect(f.location.spans.map((s) => [s.start, s.end])).toEqual([
      [340, 360],
      [380, 390],
    ]);
    expect(f.location.spans[0].partialStart).toBe(true); // was the partial end of the second piece
    expect(f.location.spans[1].partialEnd).toBe(true);
    expect(f.location.raw).toBe(""); // saving writes a fresh location
  });

  it("moves a primer to the other strand without touching the oligo", () => {
    const p = reverseComplementRecord(record({ primers: [primer(100, 112, "forward")] })).primers[0];
    expect(p).toMatchObject({ start: 288, end: 300, strand: "reverse", sequence: "ACGTACGTACGT" });
  });

  it("mirrors a primer that runs across the origin", () => {
    const p = reverseComplementRecord(record({ primers: [primer(395, 405)] })).primers[0];
    expect(p.end - p.start).toBe(10);
    expect(p.start).toBe(395); // 400 - 405 wraps back round
    expect(p.end).toBe(405);
  });

  it("swaps the ends of a cut fragment", () => {
    const ends = {
      left: { kind: "5" as const, top: "AATT", enzyme: "EcoRI" },
      right: { kind: "3" as const, top: "TGCA", enzyme: "PstI" },
    };
    const flipped = reverseComplementRecord(record({ topology: "linear", ends }));
    expect(flipped.ends).toEqual({
      left: { kind: "3", top: "TGCA", enzyme: "PstI" },
      right: { kind: "5", top: "AATT", enzyme: "EcoRI" },
    });
  });

  it("mirrors the selection, and gives up on one that wrapped", () => {
    expect(flipSelection({ start: 100, end: 150 }, 400)).toEqual({ start: 250, end: 300 });
    expect(flipSelection({ start: 0, end: 400 }, 400)).toEqual({ start: 0, end: 400 });
    expect(flipSelection({ start: 380, end: 20 }, 400)).toBeNull();
    expect(flipSelection(null, 400)).toBeNull();
  });
});

describe("setting the origin", () => {
  it("numbers the sequence from the chosen base", () => {
    const moved = setOrigin(record(), 100);
    expect(moved.sequence).toHaveLength(400);
    expect(moved.sequence.slice(0, 50)).toBe(bases.slice(100, 150));
    expect(moved.sequence.slice(300)).toBe(bases.slice(0, 100));
  });

  it("leaves the sequence alone when the origin does not move", () => {
    const same = record();
    expect(setOrigin(same, 0)).toBe(same); // the very same record back
    expect(setOrigin(record(), 0).sequence).toBe(bases);
    expect(setOrigin(record(), 400).sequence).toBe(bases);
  });

  it("moves a feature with it", () => {
    const moved = setOrigin(record({ features: [feature([span(200, 260)])] }), 100);
    expect(moved.features[0].location.spans[0]).toMatchObject({ start: 100, end: 160 });
    expect(moved.sequence.slice(100, 160)).toBe(bases.slice(200, 260));
  });

  it("writes a feature that now runs across the origin as a join", () => {
    const moved = setOrigin(record({ features: [feature([span(50, 150)])] }), 100);
    const spans = moved.features[0].location.spans;
    expect(spans.map((s) => [s.start, s.end])).toEqual([
      [350, 400],
      [0, 50],
    ]);
    // Neither piece is marked partial: the feature is whole, just written in two.
    expect(spans.every((s) => !s.partialStart && !s.partialEnd)).toBe(true);
    expect(moved.sequence.slice(350) + moved.sequence.slice(0, 50)).toBe(bases.slice(50, 150));
  });

  it("moves a primer with it, keeping one that wraps past the end", () => {
    const moved = setOrigin(record({ primers: [primer(50, 70), primer(90, 110)] }), 100);
    expect(moved.primers[0]).toMatchObject({ start: 350, end: 370 });
    expect(moved.primers[1]).toMatchObject({ start: 390, end: 410 }); // runs past the origin
  });

  it("moves the selection with it", () => {
    expect(moveSelection({ start: 200, end: 260 }, 100, 400)).toEqual({ start: 100, end: 160 });
    expect(moveSelection({ start: 100, end: 100 }, 100, 400)).toEqual({ start: 0, end: 0 });
    expect(moveSelection({ start: 0, end: 400 }, 100, 400)).toEqual({ start: 0, end: 400 });
    // A selection the new origin falls inside wraps, which is how the app writes it.
    expect(moveSelection({ start: 50, end: 150 }, 100, 400)).toEqual({ start: 350, end: 50 });
  });

  it("says when it cannot move the origin", () => {
    expect(originProblem(record({ topology: "linear" }), 10)).toBe("Only a circular sequence can have its origin moved.");
    expect(originProblem(record(), null)).toBe("Click where the new origin should be, then try again.");
    expect(originProblem(record(), 0)).toBe("pTest already starts here.");
    expect(originProblem(record(), 10)).toBeNull();
  });
});
