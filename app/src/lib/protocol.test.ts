import { describe, expect, it } from "vitest";
import {
  addStep,
  chartLayout,
  connect,
  disconnect,
  insertAfter,
  levels,
  newStep,
  removeStep,
  reserveStepIds,
  runOrder,
  runProtocol,
  runSummary,
  setStep,
  stepColors,
  SOURCE_COLORS,
  wouldCycle,
  type Catalogue,
  type Protocol,
  type Step,
} from "./protocol";
import { reverseComplement } from "./seq";
import type { Primer, SeqRecord } from "../types";

/** Bases with no repeats in them, so a primer anneals in one place only. */
let seed = 5;
const bases = (n: number) => {
  let out = "";
  for (let i = 0; i < n; i++) {
    seed = (seed * 48271) % 2147483647;
    out += "ACGT"[seed % 4];
  }
  return out;
};

const record = (name: string, sequence: string, topology: "linear" | "circular" = "circular"): SeqRecord => ({
  name,
  definition: null,
  accession: null,
  molecule: "DNA",
  topology,
  sequence,
  features: [],
  primers: [],
});

// A plasmid with one EcoRI site and one BamHI site, 662 bp round.
const SEQUENCE = bases(100) + "GAATTC" + bases(400) + "GGATCC" + bases(150);
const plasmid = record("pTest", SEQUENCE);

const primer = (name: string, start: number, end: number, strand: "forward" | "reverse"): Primer => ({
  name,
  sequence: strand === "forward" ? SEQUENCE.slice(start, end) : reverseComplement(SEQUENCE.slice(start, end)),
  start,
  end,
  strand,
});

const forward = primer("fwd", 150, 172, "forward");
const reverse = primer("rev", 400, 422, "reverse");
/** Far enough along that its product takes the BamHI site with it. */
const farReverse = primer("rev-far", 600, 622, "reverse");
const stub = record("stub", bases(50), "linear");
const stranger = { ...primer("stranger", 0, 22, "forward"), sequence: "ACGTACGTACGTACGTACGTAC" };

const catalogue = (over: Partial<Catalogue> = {}): Catalogue => ({
  sequences: [
    { id: "doc-1", name: "pTest", record: plasmid },
    { id: "doc-2", name: "stub", record: stub },
  ],
  primers: [forward, reverse, farReverse, stranger],
  enzymeSet: "commercial",
  ...over,
});

/** Builds a protocol out of steps, hooking each to the one before it. */
function chain(...steps: Step[]): Protocol {
  let protocol: Protocol = { steps: [] };
  let previous: string | null = null;
  for (const step of steps) {
    protocol = addStep(protocol, previous ? { ...step, inputs: [previous] } : step);
    previous = step.id;
  }
  return protocol;
}

const source = (over: Partial<Step> = {}) => ({ ...newStep("source"), source: "doc-1", ...over });
const pcr = (over: Partial<Step> = {}) => ({ ...newStep("pcr"), forward: "fwd", reverse: "rev", ...over });
const cut = (over: Partial<Step> = {}) => ({ ...newStep("digest"), enzymes: ["EcoRI", "BamHI"], pick: 1, ...over });

describe("a protocol that works", () => {
  it("stands a sequence of the window at the start of a design", () => {
    const first = source();
    const run = runProtocol(chain(first), catalogue());
    expect(run.results[first.id].record?.name).toBe("pTest");
    expect(run.results[first.id].detail).toBe("662 bp · circular");
    expect(run.failed).toEqual([]);
    expect(run.products).toEqual([first.id]);
  });

  it("runs a PCR off the step feeding it", () => {
    const [a, b] = [source(), pcr()];
    const run = runProtocol(chain(a, b), catalogue());
    expect(run.results[b.id].error).toBeNull();
    expect(run.results[b.id].record?.name).toBe("PCR_pTest");
    expect(run.results[b.id].record?.sequence).toHaveLength(272);
    expect(run.results[b.id].detail).toBe("272 bp from pTest");
  });

  it("numbers the fragments of a digest by size, biggest first", () => {
    const [a, b] = [source(), cut({ pick: 1 })];
    const run = runProtocol(chain(a, b), catalogue());
    const biggest = run.results[b.id];
    expect(biggest.record?.sequence).toHaveLength(406);
    expect(biggest.detail).toBe("fragment 1 of 2 · 406 bp");
    expect(biggest.choices.map((c) => c.length)).toEqual([406, 256]);

    const second = runProtocol(chain(source(), cut({ pick: 2 })), catalogue());
    const [, step] = Object.values(second.results);
    expect(step.record?.sequence).toHaveLength(256);
    expect(step.detail).toBe("fragment 2 of 2 · 256 bp");
  });

  it("joins fragments back together, and says what came out", () => {
    const start = source();
    const left = { ...cut({ pick: 1 }), inputs: [start.id] };
    const right = { ...cut({ pick: 2 }), inputs: [start.id] };
    const join = { ...newStep("ligate"), inputs: [left.id, right.id] };
    const protocol = { steps: [start, left, right, join] };
    const run = runProtocol(protocol, catalogue());
    expect(run.failed).toEqual([]);
    expect(run.results[join.id].record?.topology).toBe("circular");
    expect(run.results[join.id].record?.sequence).toHaveLength(662);
    expect(run.products).toEqual([join.id]);
    expect(runSummary(protocol, run)).toContain("Runs through:");
  });

  it("does not fuss about a circle that could also be left open", () => {
    const start = source();
    const left = { ...cut({ pick: 1 }), inputs: [start.id] };
    const right = { ...cut({ pick: 2 }), inputs: [start.id] };
    const join = { ...newStep("ligate"), inputs: [left.id, right.id] };
    const run = runProtocol({ steps: [start, left, right, join] }, catalogue());
    // Two fragments with two different sticky ends go together one way round.
    expect(run.results[join.id].warning).toBeNull();
    // One circle, and the two open molecules made by joining at one end only.
    expect(run.results[join.id].choices.map((c) => c.label)).toEqual([
      "circular · 662 bp",
      "linear · 662 bp",
      "linear · 662 bp",
    ]);
  });

  it("carries a PCR product on into a digest", () => {
    // This product reaches past the BamHI site, so cutting it gives two pieces.
    const steps = [source(), pcr({ reverse: "rev-far" }), cut({ enzymes: ["BamHI"], pick: 1 })];
    const protocol = chain(...steps);
    const run = runProtocol(protocol, catalogue());
    expect(run.failed).toEqual([]);
    const last = run.results[steps[2].id];
    expect(last.record?.name).toMatch(/^PCR_pTest/);
    expect(last.choices).toHaveLength(2);
  });
});

describe("the mistakes a design can hold", () => {
  it("says when a step has nothing feeding it", () => {
    const alone = pcr();
    const run = runProtocol({ steps: [alone] }, catalogue());
    expect(run.results[alone.id].error).toBe("Nothing feeds this step.");
    expect(run.failed).toEqual([alone.id]);
  });

  it("says when the primers make no product", () => {
    const [a, b] = [source(), pcr({ reverse: "stranger" })];
    const run = runProtocol(chain(a, b), catalogue());
    expect(run.results[b.id].error).toBe("fwd and stranger do not make a product on pTest.");
  });

  it("says when the enzymes do not cut", () => {
    const [a, b] = [source(), cut({ enzymes: ["SbfI"] })];
    const run = runProtocol(chain(a, b), catalogue());
    expect(run.results[b.id].error).toBe("SbfI does not cut pTest.");
  });

  it("says when a plasmid is cut only once, so nothing comes apart", () => {
    const [a, b] = [source(), cut({ enzymes: ["EcoRI"] })];
    const run = runProtocol(chain(a, b), catalogue());
    expect(run.results[b.id].error).toBe("EcoRI cuts pTest only once, so nothing comes apart.");
  });

  it("says when the fragment asked for does not exist", () => {
    const [a, b] = [source(), cut({ pick: 5 })];
    const run = runProtocol(chain(a, b), catalogue());
    expect(run.results[b.id].error).toBe("There are only 2 fragments; this step wants number 5.");
    // The fragments there are still listed, so the number can be put right.
    expect(run.results[b.id].choices).toHaveLength(2);
  });

  it("says when fragments will not go together", () => {
    // A blunt-ended piece has nothing to anneal to on a sticky fragment.
    const start = source();
    const piece = { ...cut({ pick: 1 }), inputs: [start.id] };
    const blunt = source({ source: "doc-2" });
    const join = { ...newStep("ligate"), inputs: [piece.id, blunt.id] };
    const run = runProtocol({ steps: [start, blunt, piece, join] }, catalogue());
    expect(run.results[join.id].error).toBe("These ends do not go together: nothing here anneals to anything else.");
  });

  it("does not blame a step whose input failed", () => {
    const steps = [source(), cut({ enzymes: ["SbfI"] }), { ...newStep("ligate") }];
    const run = runProtocol(chain(...steps), catalogue());
    expect(run.results[steps[2].id].skipped).toBe(true);
    expect(run.results[steps[2].id].error).toBeNull();
    expect(run.results[steps[2].id].detail).toBe("waiting on digest");
    expect(run.failed).toEqual([steps[1].id]);
  });

  it("will not run steps that feed one another in a loop", () => {
    const a = newStep("digest");
    const b = newStep("digest");
    const protocol = { steps: [{ ...a, inputs: [b.id] }, { ...b, inputs: [a.id] }] };
    const run = runProtocol(protocol, catalogue());
    expect(run.cyclic).toBe(true);
    expect(run.results[a.id].error).toBe("These steps feed one another in a loop.");
    expect(runSummary(protocol, run)).toBe("These steps feed one another in a loop.");
  });

  it("says when a step is given more sequences than it can take", () => {
    const one = source();
    const two = source();
    const both = { ...cut(), inputs: [one.id, two.id] };
    const run = runProtocol({ steps: [one, two, both] }, catalogue());
    expect(run.results[both.id].error).toBe("Digest takes one sequence; this one has 2.");
  });

  it("asks for the choices a step is missing", () => {
    const bare = source({ source: undefined });
    const run = runProtocol({ steps: [bare] }, catalogue());
    expect(run.results[bare.id].error).toBe("Choose a sequence.");

    const [a, b] = [source(), pcr({ forward: undefined })];
    const second = runProtocol(chain(a, b), catalogue());
    expect(second.results[b.id].error).toBe("Choose a forward and a reverse primer.");

    const [c, d] = [source(), cut({ enzymes: [] })];
    const third = runProtocol(chain(c, d), catalogue());
    expect(third.results[d.id].error).toBe("Choose at least one enzyme.");
  });

  it("notices a sequence that has been closed since", () => {
    const gone = source({ source: "doc-9" });
    const run = runProtocol({ steps: [gone] }, catalogue());
    expect(run.results[gone.id].error).toBe("That sequence is no longer open in this window.");
  });

  it("counts the broken steps and the ones held up behind them", () => {
    const steps = [source(), cut({ enzymes: ["SbfI"] }), { ...newStep("ligate") }];
    const protocol = chain(...steps);
    expect(runSummary(protocol, runProtocol(protocol, catalogue()))).toBe("1 step cannot run, and 1 waiting on it.");
  });
});

describe("laying the chart out top to bottom", () => {
  it("puts a chain in one column, a row per step", () => {
    const [a, b, c] = [source(), pcr(), cut()];
    const at = chartLayout(chain(a, b, c));
    expect([a, b, c].map((s) => at.get(s.id))).toEqual([
      { row: 0, col: 0 },
      { row: 1, col: 0 },
      { row: 2, col: 0 },
    ]);
  });

  it("centres a ligation under its parts and keeps each part's chain straight", () => {
    const [a, b] = [source(), source()];
    const pa = { ...pcr(), inputs: [a.id] };
    const join = { ...newStep("ligate"), inputs: [pa.id, b.id] };
    const at = chartLayout({ steps: [a, b, pa, join] });
    expect(at.get(pa.id)).toEqual({ row: 1, col: at.get(a.id)!.col });
    // Every sequence starts on the first row, however late it is used.
    expect(at.get(b.id)!.row).toBe(0);
    expect(at.get(join.id)).toEqual({ row: 2, col: 0.5 });
  });

  it("never stacks two steps in the same spot", () => {
    const a = source();
    const [x, y] = [{ ...cut(), inputs: [a.id] }, { ...pcr(), inputs: [a.id] }];
    const at = chartLayout({ steps: [a, x, y] });
    expect(at.get(x.id)!.row).toBe(at.get(y.id)!.row);
    expect(Math.abs(at.get(x.id)!.col - at.get(y.id)!.col)).toBeGreaterThanOrEqual(1);
  });
});

describe("keeping each sequence's branch to its own columns", () => {
  it("moves the next branch over when a sequence gains more steps", () => {
    const [a, b] = [source(), source()];
    const kids = [1, 2, 3].map(() => ({ ...cut(), inputs: [a.id] }));
    const pb = { ...pcr(), inputs: [b.id] };
    const at = chartLayout({ steps: [a, b, ...kids, pb] });
    const cols = kids.map((k) => at.get(k.id)!.col);
    // The three cuts sit side by side, with their sequence centred over them.
    expect(cols).toEqual([0, 1, 2]);
    expect(at.get(a.id)!.col).toBe(1);
    // The other sequence and its PCR start beyond them, in a column of their own.
    expect(at.get(b.id)!.col).toBe(3);
    expect(at.get(pb.id)!.col).toBe(3);
  });

  it("still centres a ligation under its inputs when a branch is wide", () => {
    const [a, b] = [source(), source()];
    const kids = [1, 2].map(() => ({ ...cut(), inputs: [a.id] }));
    const pb = { ...pcr(), inputs: [b.id] };
    const join = { ...newStep("ligate"), inputs: [kids[0].id, pb.id] };
    const at = chartLayout({ steps: [a, b, ...kids, pb, join] });
    expect(at.get(join.id)!.col).toBe((at.get(kids[0].id)!.col + at.get(pb.id)!.col) / 2);
  });
});

describe("colouring the branches", () => {
  it("gives each sequence a colour, carried down its steps and mixed where they join", () => {
    const [a, b] = [source(), source()];
    const pa = { ...pcr(), inputs: [a.id] };
    const join = { ...newStep("ligate"), inputs: [pa.id, b.id] };
    const colours = stepColors({ steps: [a, b, pa, join] });
    expect(colours.get(a.id)).toBe(SOURCE_COLORS[0]);
    expect(colours.get(b.id)).toBe(SOURCE_COLORS[1]);
    expect(colours.get(pa.id)).toBe(colours.get(a.id));
    const mixed = colours.get(join.id)!;
    expect(mixed).not.toBe(colours.get(a.id));
    expect(mixed).not.toBe(colours.get(b.id));
    // Each red, green and blue is the average of the two.
    const channel = (c: string, i: number) => parseInt(c.slice(1 + i * 2, 3 + i * 2), 16);
    for (let i = 0; i < 3; i++) {
      const want = (channel(SOURCE_COLORS[0], i) + channel(SOURCE_COLORS[1], i)) / 2;
      expect(Math.abs(channel(mixed, i) - want)).toBeLessThanOrEqual(1);
    }
  });
});

describe("editing the chart", () => {
  it("puts a step in on the line out of another, rewiring what it fed", () => {
    const base: Protocol = {
      steps: [
        { id: "a", kind: "source", inputs: [] },
        { id: "b", kind: "source", inputs: [] },
        { id: "pcr", kind: "pcr", inputs: ["a"] },
        { id: "lig", kind: "ligate", inputs: ["a", "b"] },
      ],
    };
    const cut: Step = { id: "cut", kind: "digest", inputs: [] };
    const out = insertAfter(base, "a", cut);
    expect(out.steps.find((s) => s.id === "cut")?.inputs).toEqual(["a"]);
    expect(out.steps.find((s) => s.id === "pcr")?.inputs).toEqual(["cut"]);
    expect(out.steps.find((s) => s.id === "lig")?.inputs).toEqual(["cut", "b"]);
    // With nothing fed yet it just hangs under the step.
    const end = insertAfter(base, "pcr", cut);
    expect(end.steps.find((s) => s.id === "cut")?.inputs).toEqual(["pcr"]);
  });

  it("gives a new step an id no loaded step already has", () => {
    const loaded: Protocol = { steps: [{ id: "step-9000", kind: "source", inputs: [] }] };
    reserveStepIds(loaded);
    const added = newStep("pcr", ["step-9000"]);
    expect(added.id).not.toBe("step-9000");
    expect(runOrder(addStep(loaded, added))).toEqual(["step-9000", added.id]);
  });

  it("runs the steps in the order they feed one another", () => {
    const [a, b, c] = [source(), pcr(), cut()];
    const protocol = { steps: [c, b, a].map((s, i) => ({ ...s, inputs: i === 2 ? [] : [[c, b, a][i + 1].id] })) };
    expect(runOrder(protocol)).toEqual([a.id, b.id, c.id]);
  });

  it("has nothing to run when the steps make a loop", () => {
    const a = newStep("digest");
    const b = newStep("digest");
    expect(runOrder({ steps: [{ ...a, inputs: [b.id] }, { ...b, inputs: [a.id] }] })).toBeNull();
  });

  it("puts each step one column on from the one feeding it", () => {
    const [a, b, c] = [source(), pcr(), cut()];
    const depth = levels(chain(a, b, c));
    expect([depth.get(a.id), depth.get(b.id), depth.get(c.id)]).toEqual([0, 1, 2]);
  });

  it("will not let a step feed something that already feeds it", () => {
    const [a, b] = [source(), pcr()];
    const protocol = chain(a, b);
    expect(wouldCycle(protocol, b.id, a.id)).toBe(true);
    expect(wouldCycle(protocol, a.id, a.id)).toBe(true);
    expect(connect(protocol, b.id, a.id)).toBe(protocol); // nothing changed
  });

  it("hooks steps up and unhooks them again", () => {
    const [a, b] = [source(), newStep("ligate")];
    let protocol = { steps: [a, b] };
    protocol = connect(protocol, a.id, b.id);
    expect(protocol.steps[1].inputs).toEqual([a.id]);
    protocol = connect(protocol, a.id, b.id); // the same one twice does nothing
    expect(protocol.steps[1].inputs).toEqual([a.id]);
    protocol = disconnect(protocol, a.id, b.id);
    expect(protocol.steps[1].inputs).toEqual([]);
  });

  it("unhooks a step from everything when it is taken out", () => {
    const [a, b, c] = [source(), pcr(), cut()];
    const protocol = removeStep(chain(a, b, c), b.id);
    expect(protocol.steps.map((s) => s.id)).toEqual([a.id, c.id]);
    expect(protocol.steps[1].inputs).toEqual([]);
  });

  it("changes one step and leaves the others alone", () => {
    const [a, b] = [source(), cut()];
    const protocol = setStep(chain(a, b), b.id, { pick: 3 });
    expect(protocol.steps[1].pick).toBe(3);
    expect(protocol.steps[0]).toEqual(a);
  });
});
