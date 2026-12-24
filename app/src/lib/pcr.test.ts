import { describe, expect, it } from "vitest";
import { pcrProblem, pcrProducts } from "./pcr";
import { reverseComplement } from "./seq";
import type { Feature, Primer, SeqRecord, Topology } from "../types";

// A template that looks random but is the same every run, so a 22-base primer
// has one site and a product can be checked against the stretch it came from.
const BASES = "ACGT";
function bases(length: number): string {
  let x = 20_250_101;
  let out = "";
  for (let i = 0; i < length; i++) {
    // Lehmer: small enough to stay exact in a double, so every bit is real.
    x = (x * 48271) % 2147483647;
    out += BASES[x % 4];
  }
  return out;
}
const template = (length: number, topology: Topology = "circular"): SeqRecord => ({
  name: "pTest",
  definition: null,
  accession: null,
  molecule: "DNA",
  topology,
  sequence: bases(length),
  features: [],
  primers: [],
});

const primer = (name: string, sequence: string, strand: "forward" | "reverse" = "forward"): Primer => ({
  name,
  sequence,
  start: 0,
  end: sequence.length,
  strand,
});

const feature = (start: number, end: number, label: string): Feature => ({
  kind: "CDS",
  location: { spans: [{ start, end, strand: "forward", partialStart: false, partialEnd: false }], raw: `${start + 1}..${end}` },
  qualifiers: [],
  label,
  strand: "forward",
});

/** A primer pair amplifying [from, to) of `record`, with optional overhangs. */
function pair(record: SeqRecord, from: number, to: number, head = "", foot = "") {
  const seq = record.sequence;
  return {
    forward: primer("fwd", head + seq.slice(from, from + 22)),
    reverse: primer("rev", foot + reverseComplement(seq.slice(to - 22, to)), "reverse"),
  };
}

describe("the product", () => {
  it("runs from one primer's 5′ end to the other's", () => {
    const t = template(3000, "linear");
    const { forward, reverse } = pair(t, 500, 1200);
    const [product] = pcrProducts(t, forward, reverse);
    expect(product.sequence).toBe(t.sequence.slice(500, 1200));
    expect(product.sequence).toHaveLength(700);
    expect(product.record.topology).toBe("linear");
  });

  it("carries the overhangs, which is why they are there", () => {
    const t = template(3000, "linear");
    const { forward, reverse } = pair(t, 500, 1200, "ccggaattc", "gcggccgc");
    const [product] = pcrProducts(t, forward, reverse);
    expect(product.sequence).toBe("CCGGAATTC" + t.sequence.slice(500, 1200) + reverseComplement("GCGGCCGC"));
    expect(product.sequence).toHaveLength(9 + 700 + 8);
  });

  it("keeps both primers, at their ends of the fragment", () => {
    const t = template(3000, "linear");
    const { forward, reverse } = pair(t, 500, 1200, "ccggaattc");
    const [product] = pcrProducts(t, forward, reverse);
    const [f, r] = product.record.primers;
    // The forward primer's 3′ end is as far in as the whole oligo is long;
    // what sits before it is the tail. (A tail base that happens to match the
    // template anneals too, so the tail can measure one shorter than it reads.)
    expect(f).toMatchObject({ name: "fwd", strand: "forward" });
    expect(f.end).toBe(forward.sequence.length);
    expect(f.start).toBeGreaterThanOrEqual(8);
    // The reverse primer has no tail here, so it ends the fragment.
    expect(r).toMatchObject({ name: "rev", strand: "reverse" });
    expect(r.end).toBe(product.sequence.length);
    // Each one still reads as the bases of the fragment it sits on.
    expect(product.sequence.slice(f.start, f.end)).toBe(forward.sequence.slice(f.start).toUpperCase());
    expect(reverseComplement(product.sequence.slice(r.start, r.end))).toBe(reverse.sequence);
  });

  it("goes round the origin of a plasmid", () => {
    const t = template(2000);
    const forward = primer("fwd", t.sequence.slice(1900, 1922));
    const reverse = primer("rev", reverseComplement(t.sequence.slice(78, 100)), "reverse");
    const [product] = pcrProducts(t, forward, reverse);
    expect(product.sequence).toBe(t.sequence.slice(1900) + t.sequence.slice(0, 100));
    expect(product.sequence).toHaveLength(200);
  });

  it("amplifies the whole plasmid when the primers sit back to back", () => {
    const t = template(2000);
    const forward = primer("fwd", t.sequence.slice(400, 422));
    const reverse = primer("rev", reverseComplement(t.sequence.slice(378, 400)), "reverse");
    const [product] = pcrProducts(t, forward, reverse);
    expect(product.sequence).toHaveLength(2000);
    expect(product.sequence).toBe(t.sequence.slice(400) + t.sequence.slice(0, 400));
  });

  it("gives nothing when the primers face away from each other on a linear template", () => {
    const t = template(3000, "linear");
    const { forward, reverse } = pair(t, 1200, 2000);
    const backwards = primer("rev", reverseComplement(t.sequence.slice(100, 122)), "reverse");
    expect(pcrProducts(t, forward, backwards)).toHaveLength(0);
    expect(pcrProducts(t, forward, reverse)).toHaveLength(1);
  });

  it("gives one product per pair of sites when a primer binds twice", () => {
    const t = template(3000, "linear");
    // Repeat the forward primer's site further along.
    const site = t.sequence.slice(500, 522);
    const sequence = t.sequence.slice(0, 1500) + site + t.sequence.slice(1522);
    const repeated = { ...t, sequence };
    const forward = primer("fwd", site);
    const reverse = primer("rev", reverseComplement(sequence.slice(2000 - 22, 2000)), "reverse");
    const products = pcrProducts(repeated, forward, reverse);
    expect(products).toHaveLength(2);
    // Shortest first: the nearer site.
    expect(products[0].start).toBe(1500);
    expect(products[1].start).toBe(500);
  });
});

describe("features in the product", () => {
  const t = (): SeqRecord => ({
    ...template(3000, "linear"),
    features: [feature(600, 900, "inside"), feature(100, 300, "outside"), feature(1100, 1400, "cut")],
  });

  it("moves what was amplified and drops what was not", () => {
    const record = t();
    const { forward, reverse } = pair(record, 500, 1200, "ccggaattc");
    const [product] = pcrProducts(record, forward, reverse);
    const labels = product.record.features.map((f) => f.label);
    expect(labels).toEqual(["inside", "cut"]);

    const inside = product.record.features[0].location.spans[0];
    // 9 bases of overhang, then the template from 500: 600 → 109.
    expect(inside).toMatchObject({ start: 109, end: 409, partialStart: false, partialEnd: false });
  });

  it("marks a feature the primers cut through as partial", () => {
    const record = t();
    const { forward, reverse } = pair(record, 500, 1200);
    const [product] = pcrProducts(record, forward, reverse);
    const cut = product.record.features.find((f) => f.label === "cut")!;
    expect(cut.location.spans[0]).toMatchObject({ start: 600, end: 700, partialStart: false, partialEnd: true });
    // 1100..1400 was cut at 1200, so only 100 bases came through.
    expect(cut.location.raw).toBe("");
  });

  it("moves a feature that the product crosses the origin to reach", () => {
    const record: SeqRecord = { ...template(2000), features: [feature(1950, 1980, "near the origin")] };
    const forward = primer("fwd", record.sequence.slice(1900, 1922));
    const reverse = primer("rev", reverseComplement(record.sequence.slice(78, 100)), "reverse");
    const [product] = pcrProducts(record, forward, reverse);
    expect(product.record.features[0].location.spans[0]).toMatchObject({ start: 50, end: 80 });
  });
});

describe("before it runs", () => {
  const t = template(3000, "linear");

  it("says what is missing or will not work", () => {
    expect(pcrProblem(null, null, null)).toMatch(/Choose a template/);
    expect(pcrProblem(t, null, null)).toMatch(/forward and a reverse/);
    const { forward, reverse } = pair(t, 500, 1200);
    expect(pcrProblem(t, forward, reverse)).toBeNull();
    expect(pcrProblem(t, forward, forward)).toMatch(/same oligo/);
    const stranger = primer("other", "GGGGGGCCCCCCGGGGGGTTTTTT");
    expect(pcrProblem(t, stranger, reverse)).toMatch(/does not anneal to the top strand/);
    expect(pcrProblem(t, forward, stranger)).toMatch(/does not anneal to the bottom strand/);
  });
});

describe("mutagenesis", () => {
  /** The base at `pos` changed to something else. */
  const mutate = (seq: string, pos: number): string =>
    seq.slice(0, pos) + (seq[pos] === "A" ? "C" : "A") + seq.slice(pos + 1);

  it("carries a mismatch in the forward primer into the product", () => {
    const t = template(3000, "linear");
    const { forward, reverse } = pair(t, 500, 1200);
    // A change 8 bases in, well clear of the 3′ anchor, so it still anneals.
    const mutant = primer("fwd-mut", mutate(forward.sequence, 8));
    const [product] = pcrProducts(t, mutant, reverse);
    expect(product.sequence).toContain(mutant.sequence);
    expect(product.sequence).toBe(mutant.sequence + t.sequence.slice(522, 1200));
  });

  it("carries a mismatch in the reverse primer into the product", () => {
    const t = template(3000, "linear");
    const { forward, reverse } = pair(t, 500, 1200);
    const mutant = primer("rev-mut", mutate(reverse.sequence, 8), "reverse");
    const [product] = pcrProducts(t, forward, mutant);
    expect(product.sequence).toContain(reverseComplement(mutant.sequence));
    expect(product.sequence).toBe(t.sequence.slice(500, 1178) + reverseComplement(mutant.sequence));
  });

  it("keeps copying the template past the mutation", () => {
    const t = template(3000, "linear");
    const { forward, reverse } = pair(t, 500, 1200);
    const mutant = primer("fwd-mut", mutate(forward.sequence, 8));
    const [product] = pcrProducts(t, mutant, reverse);
    // Same length as the plain product, and template from the primer's 3′ end on.
    expect(product.sequence).toHaveLength(700);
    expect(product.sequence.slice(22)).toBe(t.sequence.slice(522, 1200));
  });

  it("carries an insertion the primer makes into the product", () => {
    const t = template(3000, "linear");
    const { forward, reverse } = pair(t, 500, 1200);
    // Six extra bases 11 in: a longer primer, and a longer product.
    const inserted = forward.sequence.slice(0, 11) + "GGATCC" + forward.sequence.slice(11);
    const mutant = primer("fwd-ins", inserted);
    const [product] = pcrProducts(t, mutant, reverse);
    expect(product.sequence).toBe(inserted + t.sequence.slice(522, 1200));
  });

  it("carries a mismatch on a circular template too", () => {
    const t = template(3000);
    // A product that runs across the origin: 2900 round to 100.
    const forward = primer("fwd", t.sequence.slice(2900, 2922));
    const reverse = primer("rev", reverseComplement(t.sequence.slice(78, 100)), "reverse");
    const mutant = primer("fwd-mut", mutate(forward.sequence, 8));
    const [product] = pcrProducts(t, mutant, reverse);
    expect(product.sequence).toHaveLength(200);
    expect(product.sequence).toBe(mutant.sequence + t.sequence.slice(2922) + t.sequence.slice(0, 100));
  });
});
