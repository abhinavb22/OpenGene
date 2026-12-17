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

import { runOrder, runSummary, stepLabel, type Catalogue, type Protocol, type ProtocolRun } from "./protocol";
import { tidyName } from "./seq";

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
        ? { sequence: catalogue.sequences.find((s) => s.id === step.source)?.name ?? "" }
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
