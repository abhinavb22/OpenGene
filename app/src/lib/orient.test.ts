// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from "vitest";
import { findOri, orientToOri, orientationNotice } from "./orient";
import { reverseComplement } from "./seq";
import { DEFAULT_APP_SETTINGS, useAppSettings } from "../appSettings";
import { useWorkspace } from "../store";
import type { Feature, SeqRecord } from "../types";

const feature = (start: number, end: number, label: string, strand: "forward" | "reverse" = "forward", kind = "misc_feature"): Feature => ({
  kind,
  label,
  strand,
  qualifiers: [],
  location: { raw: "", spans: [{ start, end, strand, partialStart: false, partialEnd: false }] },
});

const bases = (() => {
  let seed = 11;
  let out = "";
  for (let i = 0; i < 600; i++) {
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

const on = { ...DEFAULT_APP_SETTINGS, startAtOri: true, orientToOri: true };

describe("finding the ori", () => {
  it("takes a rep_origin feature whatever it is called", () => {
    const r = record({ features: [feature(200, 300, "pUC origin", "forward", "rep_origin")] });
    expect(findOri(r)!.index).toBe(0);
  });

  it("takes a feature called ori, however it is spelled", () => {
    for (const label of ["ori", "ORI", "oriV", "ColE1", "origin of replication"]) {
      expect(findOri(record({ features: [feature(100, 200, label)] }))).not.toBeNull();
    }
  });

  it("leaves other features alone", () => {
    expect(findOri(record({ features: [feature(100, 200, "AmpR"), feature(300, 400, "lac promoter")] }))).toBeNull();
    expect(findOri(record())).toBeNull();
  });

  it("takes the first by position when several share a name", () => {
    const r = record({ features: [feature(400, 500, "ori"), feature(100, 200, "ori")] });
    expect(findOri(r)!.feature.location.spans[0].start).toBe(100);
  });

  it("takes the first by name when several are named differently, wherever they sit", () => {
    const r = record({ features: [feature(100, 200, "pMB1 ori", "forward", "rep_origin"), feature(400, 500, "CEN/ARS ori", "forward", "rep_origin")] });
    expect(findOri(r)!.feature.label).toBe("CEN/ARS ori");
  });

  it("keeps the same ori after orienting a plasmid with two", () => {
    const r = record({ features: [feature(100, 200, "ori"), feature(400, 500, "f1 ori", "reverse", "rep_origin")] });
    const once = orientToOri(r, on);
    const twice = orientToOri(once.record, on);
    expect(twice.record).toBe(once.record);
  });
});

describe("laying a plasmid out", () => {
  it("numbers it from the ori", () => {
    const r = record({ features: [feature(150, 250, "ori"), feature(300, 400, "AmpR")] });
    const out = orientToOri(r, on);
    expect(out.movedTo).toBe(150);
    expect(out.flipped).toBe(false);
    expect(out.record.sequence.slice(0, 100)).toBe(bases.slice(150, 250));
    expect(findOri(out.record)!.feature.location.spans[0].start).toBe(0);
    expect(out.record.features.find((f) => f.label === "AmpR")!.location.spans[0].start).toBe(150);
  });

  it("turns it over when the ori reads backwards, then numbers it from there", () => {
    const r = record({ features: [feature(150, 250, "ori", "reverse")] });
    const out = orientToOri(r, on);
    expect(out.flipped).toBe(true);
    const ori = findOri(out.record)!;
    expect(ori.feature.strand).toBe("forward");
    expect(ori.feature.location.spans[0].start).toBe(0);
    expect(out.record.sequence).toHaveLength(bases.length);
    // The ori's bases are the other strand's, read the other way.
    expect(out.record.sequence.slice(0, 100)).toBe(reverseComplement(bases.slice(150, 250)));
  });

  it("does nothing when the ori already starts it and reads forwards", () => {
    const r = record({ features: [feature(0, 100, "ori")] });
    const out = orientToOri(r, on);
    expect(out.record).toBe(r);
    expect(orientationNotice("pTest", out)).toBeNull();
  });

  it("leaves linear sequences and plasmids with no ori alone", () => {
    const linear = record({ topology: "linear", features: [feature(150, 250, "ori")] });
    expect(orientToOri(linear, on).record).toBe(linear);
    const noOri = record({ features: [feature(150, 250, "AmpR")] });
    expect(orientToOri(noOri, on).record).toBe(noOri);
  });

  it("obeys the settings", () => {
    const r = record({ features: [feature(150, 250, "ori", "reverse")] });
    expect(orientToOri(r, { ...on, startAtOri: false, orientToOri: false }).record).toBe(r);

    // Only turn it over.
    const flipOnly = orientToOri(r, { ...on, startAtOri: false });
    expect(flipOnly.flipped).toBe(true);
    expect(flipOnly.movedTo).toBeNull();
    expect(findOri(flipOnly.record)!.feature.location.spans[0].start).toBe(bases.length - 250);

    // Only renumber it, leaving the ori on the bottom strand.
    const moveOnly = orientToOri(r, { ...on, orientToOri: false });
    expect(moveOnly.flipped).toBe(false);
    expect(moveOnly.movedTo).toBe(150);
    expect(findOri(moveOnly.record)!.feature.strand).toBe("reverse");
  });

  it("says what it did", () => {
    const both = orientToOri(record({ features: [feature(150, 250, "ori", "reverse")] }), on);
    expect(orientationNotice("pTest", both)).toBe("pTest turned over and numbered from its ori");
    const moved = orientToOri(record({ features: [feature(150, 250, "ori")] }), on);
    expect(orientationNotice("pTest", moved)).toBe("pTest numbered from its ori");
  });
});

describe("opening a sequence", () => {
  beforeEach(() => {
    useAppSettings.setState({ ...on });
    useWorkspace.setState({ docs: [], panes: [null, null, null, null], paneCount: 1, activePane: 0, notice: null, error: null });
  });

  const open = (over: Partial<SeqRecord>) => {
    const id = useWorkspace.getState().addDocument({ path: "p.gb", fileName: "p.gb", record: record(over), recordCount: 1 });
    return useWorkspace.getState().docs.find((d) => d.id === id)!.store.getState();
  };

  it("lays a plasmid out as it opens, and marks it changed", () => {
    const state = open({ features: [feature(150, 250, "ori", "reverse")] });
    expect(state.doc.record.sequence.slice(0, 100)).toBe(reverseComplement(bases.slice(150, 250)));
    expect(state.edited).toBe(true);
    expect(useWorkspace.getState().notice?.text).toBe("pTest turned over and numbered from its ori");
  });

  it("leaves it exactly as it was read when the settings are off", () => {
    useAppSettings.setState({ startAtOri: false, orientToOri: false });
    const state = open({ features: [feature(150, 250, "ori", "reverse")] });
    expect(state.doc.record.sequence).toBe(bases);
    expect(state.edited).toBe(false);
    expect(useWorkspace.getState().notice).toBeNull();
  });
});
