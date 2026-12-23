// A workflow: cloning steps that feed into one another, run
// together so the whole design can be checked at once.
//
// Each step takes the sequences its inputs made and makes one of its own —
// a PCR product, one fragment of a digest, one molecule from a ligation. The
// steps themselves hold only choices (which primers, which enzymes, which
// fragment); nothing is worked out until the protocol is run, so editing a
// step early on simply changes everything downstream of it the next time.
//
// Running never throws: every step comes back with either a sequence or the
// reason it has none, and a step whose input failed is marked skipped rather
// than blamed. That is the point of the view — to see all the problems in a
// design in one go, not the first one.

import { digest, findEnzyme, type Fragment } from "./digest";
import { ligations, MAX_PARTS, type Product } from "./ligate";
import { pcrProducts } from "./pcr";
import { digestStep, ligationStep, pcrStep, type Step as StepRecord } from "./steps";
import { formatBp } from "./seq";
import type { EnzymeSet } from "./enzymes";
import type { Primer, SeqRecord, SeqRole } from "../types";

export type StepKind = "source" | "pcr" | "digest" | "ligate";

export interface Step {
  id: string;
  kind: StepKind;
  /** The steps feeding this one, in the order they were added. */
  inputs: string[];
  /** source: which sequence of the project space it stands for. */
  source?: string;
  /** pcr: the primers, by name. */
  forward?: string;
  reverse?: string;
  /** digest: the enzymes to cut with, by name. */
  enzymes?: string[];
  /**
   * Which product to carry on with, counting from 1. A digest's fragments are
   * numbered by size, biggest first, so 1 is the biggest however the sequence
   * happens to be numbered; a ligation's are numbered as they are listed,
   * circles first.
   */
  pick?: number;
}

export interface Protocol {
  steps: Step[];
}

export const EMPTY_PROTOCOL: Protocol = { steps: [] };

/** What each kind of step is called, and what it needs feeding it. */
export const STEP_KINDS: { kind: StepKind; label: string; takes: string }[] = [
  { kind: "source", label: "Input Sequence", takes: "nothing: it is where a design starts" },
  { kind: "pcr", label: "PCR", takes: "one sequence, the template" },
  { kind: "digest", label: "Digest", takes: "one sequence to cut" },
  { kind: "ligate", label: "Ligate", takes: "two or more fragments (one on its own to close a circle)" },
];

/**
 * How many sequences a step of this kind takes in. A PCR has one template and
 * a digest one sequence to cut, so neither is offered a second; a ligation
 * joins as many fragments as it is given.
 */
export function maxInputs(kind: StepKind): number {
  if (kind === "source") return 0;
  if (kind === "ligate") return Infinity;
  return 1;
}

export function stepLabel(kind: StepKind): string {
  return STEP_KINDS.find((k) => k.kind === kind)?.label ?? kind;
}

// ------------------------------------------------------------ editing

let counter = 0;

export function newStep(kind: StepKind, inputs: string[] = []): Step {
  counter += 1;
  const step: Step = { id: `step-${counter}`, kind, inputs };
  if (kind === "digest" || kind === "ligate") step.pick = 1;
  if (kind === "digest") step.enzymes = [];
  return step;
}

/** Makes sure new steps never take an id a loaded protocol already uses. */
export function reserveStepIds(protocol: Protocol): void {
  for (const s of protocol.steps) {
    const n = /^step-(\d+)$/.exec(s.id);
    if (n) counter = Math.max(counter, Number(n[1]));
  }
}

export function addStep(protocol: Protocol, step: Step): Protocol {
  return { steps: [...protocol.steps, step] };
}

/**
 * Puts a step in after `from`, on the line out of it: whatever `from` fed now
 * takes the new step instead, and the new step takes `from`. With nothing fed
 * yet it simply hangs the step under `from`.
 */
export function insertAfter(protocol: Protocol, from: string, step: Step): Protocol {
  const rewired = protocol.steps.map((s) =>
    s.inputs.includes(from) ? { ...s, inputs: s.inputs.map((i) => (i === from ? step.id : i)) } : s,
  );
  return { steps: [...rewired, { ...step, inputs: [from] }] };
}

/** Takes a step out, and unhooks it from everything it fed. */
export function removeStep(protocol: Protocol, id: string): Protocol {
  return {
    steps: protocol.steps
      .filter((s) => s.id !== id)
      .map((s) => (s.inputs.includes(id) ? { ...s, inputs: s.inputs.filter((i) => i !== id) } : s)),
  };
}

export function setStep(protocol: Protocol, id: string, patch: Partial<Step>): Protocol {
  return { steps: protocol.steps.map((s) => (s.id === id ? { ...s, ...patch } : s)) };
}

export function stepOf(protocol: Protocol, id: string | null): Step | null {
  return protocol.steps.find((s) => s.id === id) ?? null;
}

/** True if feeding `from` into `to` would make the protocol run in a circle. */
export function wouldCycle(protocol: Protocol, from: string, to: string): boolean {
  if (from === to) return true;
  const seen = new Set<string>();
  const walk = (id: string): boolean => {
    if (id === to) return true;
    if (seen.has(id)) return false;
    seen.add(id);
    return (stepOf(protocol, id)?.inputs ?? []).some(walk);
  };
  return walk(from);
}

export function connect(protocol: Protocol, from: string, to: string): Protocol {
  const target = stepOf(protocol, to);
  if (!target || target.inputs.includes(from) || wouldCycle(protocol, from, to)) return protocol;
  return setStep(protocol, to, { inputs: [...target.inputs, from] });
}

export function disconnect(protocol: Protocol, from: string, to: string): Protocol {
  const target = stepOf(protocol, to);
  if (!target) return protocol;
  return setStep(protocol, to, { inputs: target.inputs.filter((i) => i !== from) });
}

/**
 * The steps in the order they must run. Null when they cannot be ordered at
 * all, which means something feeds itself round a loop.
 */
export function runOrder(protocol: Protocol): string[] | null {
  const left = new Map(protocol.steps.map((s) => [s.id, s.inputs.filter((i) => stepOf(protocol, i))]));
  const done = new Set<string>();
  const order: string[] = [];
  while (done.size < protocol.steps.length) {
    const ready = protocol.steps.find((s) => !done.has(s.id) && left.get(s.id)!.every((i) => done.has(i)));
    if (!ready) return null;
    done.add(ready.id);
    order.push(ready.id);
  }
  return order;
}

/** How deep each step is: a step sits one column right of its deepest input. */
export function levels(protocol: Protocol): Map<string, number> {
  const depth = new Map<string, number>();
  const order = runOrder(protocol) ?? protocol.steps.map((s) => s.id);
  for (const id of order) {
    const step = stepOf(protocol, id);
    const inputs = (step?.inputs ?? []).map((i) => depth.get(i) ?? 0);
    depth.set(id, inputs.length ? Math.max(...inputs) + 1 : 0);
  }
  return depth;
}

/** Where a step sits on the chart: its row, top to bottom, and its column. */
export interface Placement {
  row: number;
  /** May fall between whole columns: a ligation sits centred under its parts. */
  col: number;
}

/**
 * Lays the chart out top to bottom. Each sequence a design starts from, with
 * everything that comes of it, gets a run of columns of its own: a step that
 * feeds several others sits centred over them, and the next sequence's branch
 * starts beyond the last column of this one, so branches never meet. A step
 * that joins several inputs (a ligation) sits centred under them, with
 * anything it goes on to hanging below it. A step sits one row below the
 * deepest step feeding it, so the sequences a design starts from all share the
 * first row. Steps that would still land on one another in a row are pushed apart.
 */
export function chartLayout(protocol: Protocol): Map<string, Placement> {
  const known = new Set(protocol.steps.map((s) => s.id));
  const inputsOf = (id: string) => [...new Set((stepOf(protocol, id)?.inputs ?? []).filter((i) => known.has(i) && i !== id))];

  const depth = levels(protocol);
  const row = new Map<string, number>(protocol.steps.map((s) => [s.id, depth.get(s.id) ?? 0]));

  // A step with one input hangs under it in that input's branch. One with none
  // starts a branch; one with several starts a branch of its own, below them.
  const kids = new Map<string, string[]>(protocol.steps.map((s) => [s.id, []]));
  const starts: string[] = [];
  const joins: string[] = [];
  for (const s of protocol.steps) {
    const ins = inputsOf(s.id);
    if (ins.length === 1) kids.get(ins[0])!.push(s.id);
    else if (ins.length === 0) starts.push(s.id);
    else joins.push(s.id);
  }

  const col = new Map<string, number>();
  const seen = new Set<string>();
  /** Gives the branch under `id` consecutive columns from `left`; returns its column and width. */
  const lay = (id: string, left: number, out: Map<string, number>): { col: number; width: number } => {
    seen.add(id);
    let at = left;
    const cols: number[] = [];
    for (const kid of kids.get(id)!) {
      if (seen.has(kid)) continue;
      const placed = lay(kid, at, out);
      cols.push(placed.col);
      at += placed.width;
    }
    const mid = cols.length ? (Math.min(...cols) + Math.max(...cols)) / 2 : left;
    out.set(id, mid);
    return { col: mid, width: Math.max(1, at - left) };
  };

  let next = 0;
  for (const id of starts) next += lay(id, next, col).width;

  // Joins in the order they can run: each under the middle of its inputs, its own branch centred there.
  for (const id of [...joins].sort((x, y) => (depth.get(x) ?? 0) - (depth.get(y) ?? 0))) {
    if (seen.has(id)) continue;
    const have = inputsOf(id)
      .map((i) => col.get(i))
      .filter((c): c is number => c !== undefined);
    const own = new Map<string, number>();
    const placed = lay(id, 0, own);
    if (!have.length) {
      for (const [k, v] of own) col.set(k, v + next);
      next += placed.width;
      continue;
    }
    const shift = (Math.min(...have) + Math.max(...have)) / 2 - placed.col;
    for (const [k, v] of own) col.set(k, v + shift);
  }
  // Anything left is caught in a loop: give it somewhere to sit.
  for (const s of protocol.steps) if (!seen.has(s.id)) next += lay(s.id, next, col).width;

  // No two steps on top of one another: within a row, push right.
  const rows = new Map<number, string[]>();
  for (const s of protocol.steps) {
    const r = row.get(s.id)!;
    rows.set(r, [...(rows.get(r) ?? []), s.id]);
  }
  for (const ids of rows.values()) {
    ids.sort((a, b) => col.get(a)! - col.get(b)!);
    for (let i = 1; i < ids.length; i++) {
      const least = col.get(ids[i - 1])! + 1;
      if (col.get(ids[i])! < least) col.set(ids[i], least);
    }
  }

  const left = Math.min(...col.values());
  return new Map(protocol.steps.map((s) => [s.id, { row: row.get(s.id)!, col: col.get(s.id)! - left }]));
}

// ------------------------------------------------------------ colours

/** One colour for each sequence a design starts from; they repeat past the last. */
export const SOURCE_COLORS = [
  "#4d9de0", // blue
  "#e56b8f", // pink
  "#5aa469", // green
  "#f4a259", // orange
  "#e6c84f", // yellow
  "#9d7cf0", // purple
  "#35c2c2", // teal
  "#d65db1", // magenta
  "#a3d95b", // lime
  "#6c7ae0", // indigo
];
const NO_COLOUR = "#8b929c";

function mixColours(colours: string[]): string {
  if (!colours.length) return NO_COLOUR;
  const sum = [0, 0, 0];
  for (const c of colours) for (let i = 0; i < 3; i++) sum[i] += parseInt(c.slice(1 + i * 2, 3 + i * 2), 16);
  return "#" + sum.map((v) => Math.round(v / colours.length).toString(16).padStart(2, "0")).join("");
}

/**
 * A colour for every step: each starting sequence has its own, whatever is made
 * from it carries that colour on, and a step that joins branches takes the mix
 * of the sequences that went into it, each counted once.
 */
export function stepColors(protocol: Protocol): Map<string, string> {
  const own = new Map<string, string>();
  let n = 0;
  for (const s of protocol.steps) if (s.kind === "source") own.set(s.id, SOURCE_COLORS[n++ % SOURCE_COLORS.length]);
  const memo = new Map<string, Set<string>>();
  const walking = new Set<string>();
  const upstream = (id: string): Set<string> => {
    const have = memo.get(id);
    if (have) return have;
    const out = new Set<string>();
    const step = stepOf(protocol, id);
    if (!step || walking.has(id)) return out;
    walking.add(id);
    if (own.has(id)) out.add(id);
    for (const input of step.inputs) for (const src of upstream(input)) out.add(src);
    walking.delete(id);
    memo.set(id, out);
    return out;
  };
  return new Map(protocol.steps.map((s) => [s.id, mixColours([...upstream(s.id)].map((id) => own.get(id)!))]));
}

// ------------------------------------------------------------ running

/** What the protocol has to work with: the sequences and primers in the window. */
export interface Catalogue {
  /** `role` missing reads as a source. */
  sequences: { id: string; name: string; record: SeqRecord; role?: SeqRole }[];
  primers: Primer[];
  enzymeSet: EnzymeSet;
}

/** One of the products a step could have carried on with. */
export interface Choice {
  /** "2,345 bp · EcoRI / BamHI", say. */
  label: string;
  length: number;
}

export interface StepResult {
  id: string;
  /** What the step made, or null when it made nothing. */
  record: SeqRecord | null;
  /** Why it made nothing. */
  error: string | null;
  /** Something worth knowing that did not stop it: an ambiguous PCR, say. */
  warning: string | null;
  /** One line on what happened, for the card to show. */
  detail: string;
  /** The products it chose between, so the picker can list them. */
  choices: Choice[];
  /** True when an earlier step failed, so this one never ran. */
  skipped: boolean;
  /**
   * The step written out in full — template, primers, ends, the product's
   * features — the same record the PCR, Digest and Ligate dialogs save. It
   * is what a process document is made of; a source step has none, since it
   * only stands for a sequence that is already open.
   */
  done?: StepRecord;
}

export interface ProtocolRun {
  results: Record<string, StepResult>;
  /** Steps that failed, in run order. */
  failed: string[];
  /** Steps nothing else uses: what the design makes. */
  products: string[];
  /** A loop in the steps stops the whole thing before anything runs. */
  cyclic: boolean;
}

const nothing = (id: string, error: string | null, detail = ""): StepResult => ({
  id,
  record: null,
  error,
  warning: null,
  detail,
  choices: [],
  skipped: false,
});

/** Fragments numbered by size, biggest first, which is how a step picks one. */
export function bySize(fragments: Fragment[]): Fragment[] {
  return [...fragments].sort((a, b) => b.sequence.length - a.sequence.length);
}

function pickOf(step: Step): number {
  return Math.max(1, Math.round(step.pick ?? 1));
}

function runPcr(step: Step, inputs: SeqRecord[], catalogue: Catalogue): StepResult {
  const template = inputs[0];
  if (!template) return nothing(step.id, "Feed a template into this step.");
  const find = (name?: string) => catalogue.primers.find((p) => p.name === name) ?? null;
  const forward = find(step.forward);
  const reverse = find(step.reverse);
  if (!forward || !reverse) return nothing(step.id, "Choose a forward and a reverse primer.");
  if (forward.name === reverse.name) return nothing(step.id, "Both primers are the same one.");
  const products = pcrProducts(template, forward, reverse);
  if (!products.length) {
    return nothing(step.id, `${forward.name} and ${reverse.name} do not make a product on ${template.name}.`);
  }
  const product = products[0];
  return {
    id: step.id,
    record: product.record,
    done: pcrStep(template, forward, reverse, product),
    error: null,
    warning:
      products.length > 1
        ? `${products.length} products are possible; the shortest was taken. Check the primers anneal where you meant.`
        : null,
    detail: `${formatBp(product.sequence.length)} bp from ${template.name}`,
    choices: products.map((p) => ({ label: `${formatBp(p.sequence.length)} bp`, length: p.sequence.length })),
    skipped: false,
  };
}

function runDigest(step: Step, inputs: SeqRecord[], catalogue: Catalogue): StepResult {
  const source = inputs[0];
  if (!source) return nothing(step.id, "Feed a sequence into this step.");
  const names = step.enzymes ?? [];
  if (!names.length) return nothing(step.id, "Choose at least one enzyme.");
  const enzymes = names.map((name) => findEnzyme(name, catalogue.enzymeSet));
  const missing = names.filter((_, i) => !enzymes[i]);
  if (missing.length) return nothing(step.id, `${missing.join(", ")} is not in the enzyme list.`);
  const fragments = bySize(digest(source, enzymes.filter((e) => e !== null)));
  if (fragments.length < 2) {
    const cut = fragments.length === 1 && source.topology === "circular";
    return nothing(
      step.id,
      cut ? `${names.join(" + ")} cuts ${source.name} only once, so nothing comes apart.` : `${names.join(" + ")} does not cut ${source.name}.`,
    );
  }
  const choices = fragments.map((f) => ({
    label: `${formatBp(f.sequence.length)} bp · ${f.left.enzyme ?? "end"} / ${f.right.enzyme ?? "end"}`,
    length: f.sequence.length,
  }));
  const pick = pickOf(step);
  if (pick > fragments.length) {
    return {
      ...nothing(step.id, `There are only ${fragments.length} fragments; this step wants number ${pick}.`),
      choices,
    };
  }
  const fragment = fragments[pick - 1];
  return {
    id: step.id,
    record: fragment.record,
    done: digestStep(source, names, [fragment], fragments),
    error: null,
    warning: null,
    detail: `fragment ${pick} of ${fragments.length} · ${formatBp(fragment.sequence.length)} bp`,
    choices,
    skipped: false,
  };
}

function runLigate(step: Step, inputs: SeqRecord[]): StepResult {
  if (!inputs.length) return nothing(step.id, "Feed the fragments to join into this step.");
  if (inputs.length > MAX_PARTS) return nothing(step.id, `Ligating more than ${MAX_PARTS} fragments at once is not supported.`);
  const products: Product[] = ligations(inputs);
  if (!products.length) {
    return nothing(step.id, "These ends do not go together: nothing here anneals to anything else.");
  }
  const choices = products.map((p) => ({
    label: `${p.circular ? "circular" : "linear"} · ${formatBp(p.sequence.length)} bp`,
    length: p.sequence.length,
  }));
  const pick = pickOf(step);
  if (pick > products.length) {
    return { ...nothing(step.id, `There are only ${products.length} ways to join these; this step wants number ${pick}.`), choices };
  }
  const product = products[pick - 1];
  // A circle can almost always also be left open, which is not worth saying.
  // Two ways of making the *same* shape is: the fragments go together more
  // than one way round, and only one of them is the one that was meant.
  const alike = products.filter((other) => other.circular === product.circular).length;
  const shape = product.circular ? "circles" : "molecules";
  return {
    id: step.id,
    record: product.record,
    done: ligationStep(inputs, product),
    error: null,
    warning:
      alike > 1 ? `These fragments make ${alike} different ${shape}; number ${pick} was taken. Check it is the one you meant.` : null,
    detail: `${product.circular ? "circular" : "linear"} · ${formatBp(product.sequence.length)} bp`,
    choices,
    skipped: false,
  };
}

function runSource(step: Step, catalogue: Catalogue): StepResult {
  const found = catalogue.sequences.find((s) => s.id === step.source);
  if (!found) {
    return nothing(step.id, step.source ? "That sequence is no longer open in this window." : "Choose a sequence.");
  }
  return {
    id: step.id,
    record: found.record,
    error: null,
    warning: null,
    detail: `${formatBp(found.record.sequence.length)} bp · ${found.record.topology}`,
    choices: [],
    skipped: false,
  };
}

/** Runs the whole protocol. Nothing throws: every step ends in a result. */
export function runProtocol(protocol: Protocol, catalogue: Catalogue): ProtocolRun {
  const order = runOrder(protocol);
  const results: Record<string, StepResult> = {};
  if (!order) {
    for (const step of protocol.steps) {
      results[step.id] = nothing(step.id, "These steps feed one another in a loop.");
    }
    return { results, failed: protocol.steps.map((s) => s.id), products: [], cyclic: true };
  }

  for (const id of order) {
    const step = stepOf(protocol, id)!;
    const feeding = step.inputs.map((i) => results[i]).filter((r) => r !== undefined);
    const broken = feeding.find((r) => !r.record);
    if (broken) {
      const name = stepLabel(stepOf(protocol, broken.id)?.kind ?? "source");
      results[id] = { ...nothing(id, null, `waiting on ${name.toLowerCase()}`), skipped: true };
      continue;
    }
    const inputs = feeding.map((r) => r.record!);
    if (step.kind !== "source" && step.inputs.length === 0) {
      results[id] = nothing(id, "Nothing feeds this step.");
      continue;
    }
    if (step.kind !== "ligate" && inputs.length > 1) {
      results[id] = nothing(id, `${stepLabel(step.kind)} takes one sequence; this one has ${inputs.length}.`);
      continue;
    }
    switch (step.kind) {
      case "source":
        results[id] = runSource(step, catalogue);
        break;
      case "pcr":
        results[id] = runPcr(step, inputs, catalogue);
        break;
      case "digest":
        results[id] = runDigest(step, inputs, catalogue);
        break;
      case "ligate":
        results[id] = runLigate(step, inputs);
        break;
    }
  }

  const used = new Set(protocol.steps.flatMap((s) => s.inputs));
  return {
    results,
    failed: order.filter((id) => results[id]?.error),
    products: order.filter((id) => !used.has(id) && results[id]?.record),
    cyclic: false,
  };
}

/** What the whole design makes, in a sentence for the toolbar. */
export function runSummary(protocol: Protocol, run: ProtocolRun): string {
  if (!protocol.steps.length) return "Add a step to start.";
  if (run.cyclic) return "These steps feed one another in a loop.";
  const broken = run.failed.length;
  const waiting = Object.values(run.results).filter((r) => r.skipped).length;
  if (broken) {
    return `${broken} step${broken === 1 ? "" : "s"} cannot run${waiting ? `, and ${waiting} waiting on ${waiting === 1 ? "it" : "them"}` : ""}.`;
  }
  const products = run.products.map((id) => run.results[id].record!);
  if (!products.length) return "Nothing to make yet.";
  return `Runs through: ${products.map((p) => `${p.name} (${formatBp(p.sequence.length)} bp)`).join(", ")}.`;
}
