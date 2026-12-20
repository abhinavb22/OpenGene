// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { mergeReads, parseCigar, type LinkedRead } from "./lib/reads";
import { createDocStore } from "./store";
import type { OpenedFile, SeqRecord } from "./types";

const SEQ = "ACGTTGCA".repeat(5);

const read: LinkedRead = {
  id: "r1", name: "R1", date: "2026-01-01T00:00:00.000Z", strand: "forward", stored: "full",
  read: SEQ.slice(10, 30), start: 10, cigar: parseCigar("20M")!,
};

function open(reads: LinkedRead[] = [read]) {
  const record: SeqRecord = {
    name: "x", definition: null, accession: null, molecule: null,
    topology: "linear", sequence: SEQ, features: [], primers: [], reads,
  };
  // As a file arrives from Rust: the reads are features.
  const file: OpenedFile = { path: "/x.gb", fileName: "x.gb", recordCount: 1, record: mergeReads(record) };
  return createDocStore(file);
}

describe("linked reads in the store", () => {
  it("takes the reads out of the features on open", () => {
    const state = open().getState();
    expect(state.doc.record.features).toEqual([]);
    expect(state.doc.record.reads).toHaveLength(1);
  });

  it("holds an edit back with a warning, and applies it on Ignore", () => {
    const store = open();
    store.getState().select({ start: 15, end: 15 });
    expect(store.getState().typeBases("GGG")).toBeNull();
    expect(store.getState().readsWarning).not.toBeNull();
    expect(store.getState().doc.record.sequence).toBe(SEQ);
    store.getState().answerReadsWarning("ignore");
    expect(store.getState().doc.record.sequence.length).toBe(SEQ.length + 3);
    expect(store.getState().doc.record.reads![0].cigar).toEqual(parseCigar("5M3D15M"));
    // Ignoring lasts until the file is saved: the next edit does not ask.
    store.getState().select({ start: 0, end: 0 });
    expect(store.getState().typeBases("A")).not.toBeNull();
    expect(store.getState().readsWarning).toBeNull();
    store.getState().markSaved("/x.gb", "x.gb");
    expect(store.getState().readsWarn).toBe("ask");
  });

  it("cancelling leaves the sequence alone; 'do not show again' lasts for this document only", () => {
    const store = open();
    store.getState().select({ start: 15, end: 15 });
    store.getState().typeBases("G");
    store.getState().answerReadsWarning("cancel");
    expect(store.getState().doc.record.sequence).toBe(SEQ);
    expect(store.getState().readsWarn).toBe("ask");
    store.getState().typeBases("G");
    store.getState().answerReadsWarning("off");
    store.getState().markSaved("/x.gb", "x.gb");
    expect(store.getState().readsWarn).toBe("off");
    // A reopened file is a new document store: it asks again.
    expect(open().getState().readsWarn).toBe("ask");
  });

  it("does not ask for a sequence without reads", () => {
    const store = open([]);
    store.getState().select({ start: 15, end: 15 });
    expect(store.getState().typeBases("G")).not.toBeNull();
    expect(store.getState().readsWarning).toBeNull();
  });

  it("compacting is a step undo takes back", () => {
    const store = open();
    store.getState().compactReads([store.getState().doc.record.reads![0].id]);
    expect(store.getState().doc.record.reads![0].stored).toBe("compact");
    expect(store.getState().edited).toBe(true);
    expect(store.getState().undo()).toBe(true);
    expect(store.getState().doc.record.reads![0].stored).toBe("full");
  });

  it("linking and unlinking are steps undo takes back", () => {
    const store = open([]);
    store.getState().addReads([read]);
    expect(store.getState().doc.record.reads).toHaveLength(1);
    expect(store.getState().view).toBe("sequencing");
    store.getState().removeReads(["r1"]);
    expect(store.getState().doc.record.reads).toEqual([]);
    expect(store.getState().undo()).toBe(true);
    expect(store.getState().doc.record.reads).toHaveLength(1);
  });
});
