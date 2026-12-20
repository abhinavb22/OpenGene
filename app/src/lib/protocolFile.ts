// A workflow as data: the design itself, plus what came of running it.
//
// The Markdown page (protocolDoc.ts) is for reading; this is for a script,
// and for the app to read a design back one day. Every step is here exactly
// as the chart holds it — the enzymes, the primer names, the fragment number
// — so the design can be rebuilt; the results beside it are what that design
// produced when it was written out, which is a record, not an input.
//
// Sequences are kept only for the molecules the design ends with. The ones in
// between are named and measured, since re-running the steps makes them again
// and a plan carrying five copies of a plasmid is no use to anyone.

import { reserveStepIds, runOrder, runSummary, stepLabel, type Catalogue, type Protocol, type ProtocolRun, type Step, type StepKind } from "./protocol";
import { tidyName } from "./seq";
import type { SeqRecord } from "../types";

export const PROTOCOL_FORMAT = "opengene.protocol";
export const PROTOCOL_VERSION = 1;

export interface ProtocolFileStep {
  id: string;
  /** Where it falls when the design is run, counting from 1. */
  number: number;
  kind: string;
  label: string;
  inputs: string[];
  sequence?: string;
  /** source: the sequence itself, so the design can be loaded where it is not open. */
  record?: SeqRecord;
  primers?: { forward: string | null; reverse: string | null };
  enzymes?: string[];
  pick?: number;
  gives: { name: string; length: number; topology: string } | null;
  error: string | null;
  warning: string | null;
  /** What it chose between, biggest first, as the chart listed them. */
  choices?: string[];
}

export interface ProtocolFile {
  format: typeof PROTOCOL_FORMAT;
  version: number;
  title: string;
  created: string;
  summary: string;
  steps: ProtocolFileStep[];
  makes: { name: string; length: number; topology: string; sequence: string }[];
  failed: string[];
}

/** A sequence without the bulky app-only parts (traces, reads). */
function slim(record: SeqRecord): SeqRecord {
  const { trace: _trace, reads: _reads, ...rest } = record as SeqRecord & { reads?: unknown };
  return rest as SeqRecord;
}

export function protocolData(
  protocol: Protocol,
  run: ProtocolRun,
  catalogue: Catalogue,
  { title = "Cloning plan", created = new Date().toISOString() } = {},
): ProtocolFile {
  const order = runOrder(protocol) ?? protocol.steps.map((s) => s.id);
  const numbers = new Map(order.map((id, i) => [id, i + 1]));

  const steps: ProtocolFileStep[] = order.map((id) => {
    const step = protocol.steps.find((s) => s.id === id)!;
    const result = run.results[id];
    const made = result?.record ?? null;
    return {
      id,
      number: numbers.get(id)!,
      kind: step.kind,
      label: stepLabel(step.kind),
      inputs: step.inputs,
      ...(step.kind === "source"
        ? (() => {
            const found = catalogue.sequences.find((s) => s.id === step.source);
            return { sequence: found?.name ?? "", ...(found ? { record: slim(found.record) } : {}) };
          })()
        : {}),
      ...(step.kind === "pcr" ? { primers: { forward: step.forward ?? null, reverse: step.reverse ?? null } } : {}),
      ...(step.kind === "digest" ? { enzymes: step.enzymes ?? [] } : {}),
      ...(step.kind === "digest" || step.kind === "ligate" ? { pick: step.pick ?? 1 } : {}),
      gives: made
        ? { name: made.name, length: made.sequence.length, topology: made.topology === "circular" ? "circular" : "linear" }
        : null,
      error: result?.error ?? null,
      warning: result?.warning ?? null,
      ...(result && result.choices.length > 1 ? { choices: result.choices.map((c) => c.label) } : {}),
    };
  });

  return {
    format: PROTOCOL_FORMAT,
    version: PROTOCOL_VERSION,
    title,
    created,
    summary: runSummary(protocol, run),
    steps,
    makes: run.products.map((id) => {
      const record = run.results[id].record!;
      return {
        name: record.name,
        length: record.sequence.length,
        topology: record.topology === "circular" ? "circular" : "linear",
        sequence: record.sequence,
      };
    }),
    failed: run.failed.map((id) => `${numbers.get(id)}. ${stepLabel(protocol.steps.find((s) => s.id === id)!.kind)}: ${run.results[id].error}`),
  };
}

/** The design as a file: pretty JSON, so it can be read as it is. */
export function protocolJson(
  protocol: Protocol,
  run: ProtocolRun,
  catalogue: Catalogue,
  options?: { title?: string; created?: string },
): string {
  return `${JSON.stringify(protocolData(protocol, run, catalogue, options), null, 2)}\n`;
}

export function protocolFileName(title = "Cloning plan"): string {
  return `${tidyName(title) || "cloning-plan"}.json`;
}

// ------------------------------------------------------------ reading

export interface LoadedProtocol {
  title: string;
  protocol: Protocol;
  /** The sequences the design starts from, by step id, as the file carried them. */
  sources: Record<string, { name: string; record: SeqRecord | null }>;
}

const KINDS: StepKind[] = ["source", "pcr", "digest", "ligate"];

/** Reads a saved workflow back. Throws a plain message if it is not one. */
export function parseProtocolFile(text: string): LoadedProtocol {
  let data: Partial<ProtocolFile>;
  try {
    data = JSON.parse(text);
  } catch {
    throw new Error("That file is not valid JSON.");
  }
  if (!data || data.format !== PROTOCOL_FORMAT || !Array.isArray(data.steps)) {
    throw new Error("That is not an OpenGene workflow file.");
  }
  if (typeof data.version === "number" && data.version > PROTOCOL_VERSION) {
    throw new Error("That workflow was saved by a newer OpenGene.");
  }
  const sources: LoadedProtocol["sources"] = {};
  const steps: Step[] = data.steps.map((raw, i) => {
    if (!raw || typeof raw.id !== "string" || !KINDS.includes(raw.kind as StepKind)) {
      throw new Error(`Step ${i + 1} of the file is not understood.`);
    }
    const step: Step = {
      id: raw.id,
      kind: raw.kind as StepKind,
      inputs: Array.isArray(raw.inputs) ? raw.inputs.filter((x) => typeof x === "string") : [],
    };
    if (step.kind === "source") sources[step.id] = { name: raw.sequence ?? "", record: raw.record ?? null };
    if (step.kind === "pcr") {
      step.forward = raw.primers?.forward ?? undefined;
      step.reverse = raw.primers?.reverse ?? undefined;
    }
    if (step.kind === "digest") step.enzymes = Array.isArray(raw.enzymes) ? raw.enzymes : [];
    if (step.kind === "digest" || step.kind === "ligate") step.pick = typeof raw.pick === "number" ? raw.pick : 1;
    return step;
  });
  const ids = new Set(steps.map((s) => s.id));
  if (ids.size !== steps.length) throw new Error("The file has two steps with the same id.");
  const protocol: Protocol = { steps: steps.map((s) => ({ ...s, inputs: s.inputs.filter((i) => ids.has(i)) })) };
  reserveStepIds(protocol);
  return { title: typeof data.title === "string" ? data.title : "", protocol, sources };
}
