// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { createDocStore } from "./store";
import type { OpenedFile } from "./types";

function open(sequence: string) {
  const file: OpenedFile = {
    path: "/x.gb",
    fileName: "x.gb",
    recordCount: 1,
    record: { name: "x", definition: null, accession: null, molecule: null, topology: "linear", sequence, features: [], primers: [] },
  };
  return createDocStore(file);
}

describe("editing a sequence in the store", () => {
  it("adding a feature is one undo step, and redo puts it back", () => {
    const store = open("AAAACCCC");
    const feature = { kind: "misc_feature", label: "f", location: { spans: [{ start: 1, end: 4, strand: 1 }] }, qualifiers: [], strand: 1 };
    store.getState().addFeature(feature as never);
    expect(store.getState().doc.record.features).toHaveLength(1);
    expect(store.getState().undo()).toBe(true);
    expect(store.getState().doc.record.features).toHaveLength(0);
    expect(store.getState().redo()).toBe(true);
    expect(store.getState().doc.record.features.map((f) => f.label)).toEqual(["f"]);
  });

  it("typing makes one Insertion feature that grows, and one undo step", () => {
    const store = open("AAAA");
    store.getState().select({ start: 2, end: 2 });
    for (const b of "GCT") store.getState().typeBases(b, { typed: true });
    const { doc, editedRanges, undoStack } = store.getState();
    expect(doc.record.sequence).toBe("AAGCTAA");
    expect(doc.record.features.map((f) => f.label)).toEqual(["Insertion-1"]);
    expect(doc.record.features[0].location.spans[0]).toMatchObject({ start: 2, end: 5 });
    expect(editedRanges).toEqual([{ start: 2, end: 5 }]);
    expect(undoStack).toHaveLength(1);

    expect(store.getState().undo()).toBe(true);
    expect(store.getState().doc.record.sequence).toBe("AAAA");
    expect(store.getState().doc.record.features).toHaveLength(0);
    expect(store.getState().editedRanges).toEqual([]);
    expect(store.getState().redo()).toBe(true);
    expect(store.getState().doc.record.sequence).toBe("AAGCTAA");
  });

  it("a paste and a bottom-strand insertion each get their own feature", () => {
    const store = open("AAAA");
    store.getState().select({ start: 4, end: 4 });
    store.getState().typeBases("GG");
    store.getState().addToBottomStrand(0, "CCA");
    const { doc } = store.getState();
    expect(doc.record.sequence).toBe("TGGAAAAGG");
    expect(doc.record.features.map((f) => [f.label, f.strand])).toEqual([
      ["Insertion-1", "forward"],
      ["Insertion-2", "reverse"],
    ]);
  });
});
