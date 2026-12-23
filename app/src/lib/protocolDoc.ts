// A whole cloning design written as Markdown: the chart as a diagram, then
// every step with the choices made in it and what came of them, then the
// sequences it ends with.
//
// The diagram is a Mermaid block, which GitHub, Obsidian and most Markdown
// editors draw as the chart it is; anywhere else it still reads as a
// list of arrows. Nothing here is needed to run the design again — the step
// cards hold that — but it is what you would paste into a lab notebook or a
// message to the person doing the bench work.

import { dateText, document, joinBlocks, table, thousands } from "./markdown";
import { stepDetail, type Printed } from "./stepDoc";
import { runOrder, runSummary, stepLabel, type Catalogue, type Protocol, type ProtocolRun, type Step } from "./protocol";
import { tidyName } from "./seq";
import type { SeqRecord } from "../types";

/** How a step is referred to elsewhere in the document: "step 2 (PCR)". */
function refOf(numbers: Map<string, number>, protocol: Protocol, id: string): string {
  const step = protocol.steps.find((s) => s.id === id);
  const number = numbers.get(id);
  if (!step || !number) return "a step that is no longer there";
  return `step ${number} (${stepLabel(step.kind)})`;
}

function sizeText(record: SeqRecord): string {
  return `${thousands(record.sequence.length)} bp, ${record.topology}`;
}

/** The chart itself, as a diagram that most Markdown editors will draw. */
function diagram(protocol: Protocol, run: ProtocolRun, numbers: Map<string, number>, catalogue: Catalogue): string {
  const node = (step: Step): string => {
    const result = run.results[step.id];
    const lines: string[] = [`${numbers.get(step.id)}. ${stepLabel(step.kind)}`];
    if (step.kind === "source") {
      lines.push(catalogue.sequences.find((s) => s.id === step.source)?.name ?? "not chosen");
    } else if (step.kind === "digest" && step.enzymes?.length) {
      lines.push(step.enzymes.join(" + "));
    } else if (step.kind === "pcr" && step.forward && step.reverse) {
      lines.push(`${step.forward} / ${step.reverse}`);
    }
    if (result?.record) lines.push(`${thousands(result.record.sequence.length)} bp`);
    else if (result?.error) lines.push("cannot run");
    else if (result?.skipped) lines.push("waiting");
    return `  s${numbers.get(step.id)}["${lines.join("<br>")}"]`;
  };

  const edges = protocol.steps.flatMap((step) =>
    step.inputs
      .filter((input) => numbers.has(input))
      .map((input) => `  s${numbers.get(input)} --> s${numbers.get(step.id)}`),
  );
  const broken = protocol.steps.filter((s) => run.results[s.id]?.error).map((s) => `s${numbers.get(s.id)}`);
  const waiting = protocol.steps.filter((s) => run.results[s.id]?.skipped).map((s) => `s${numbers.get(s.id)}`);

  return [
    "```mermaid",
    "flowchart LR",
    ...protocol.steps.map(node),
    ...edges,
    broken.length ? "  classDef broken fill:#fde8e8,stroke:#b91c1c,color:#7f1d1d" : "",
    broken.length ? `  class ${broken.join(",")} broken` : "",
    waiting.length ? "  classDef waiting fill:#f3f4f6,stroke:#9ca3af,color:#4b5563,stroke-dasharray:4 3" : "",
    waiting.length ? `  class ${waiting.join(",")} waiting` : "",
    "```",
  ]
    .filter(Boolean)
    .join("\n");
}

function stepSection(
  step: Step,
  protocol: Protocol,
  run: ProtocolRun,
  numbers: Map<string, number>,
  catalogue: Catalogue,
  printed: Printed,
): string {
  const result = run.results[step.id];
  const number = numbers.get(step.id);
  const made = result?.record;
  const lines: string[] = [];

  lines.push(
    step.inputs.length
      ? `- **Takes** ${step.inputs.map((id) => refOf(numbers, protocol, id)).join(", ")}`
      : "- **Takes** nothing: this is where the design starts",
  );
  if (step.kind === "source") {
    const found = catalogue.sequences.find((s) => s.id === step.source);
    lines.push(`- **Sequence** ${found ? found.name : "not chosen"}`);
  }
  if (step.kind === "pcr") {
    lines.push(`- **Primers** ${step.forward ?? "not chosen"} (forward), ${step.reverse ?? "not chosen"} (reverse)`);
  }
  if (step.kind === "digest") {
    lines.push(`- **Enzymes** ${step.enzymes?.length ? step.enzymes.join(" + ") : "none chosen"}`);
    lines.push(`- **Takes fragment** ${step.pick ?? 1}, counting from the biggest`);
  }
  if (step.kind === "ligate") lines.push(`- **Takes molecule** ${step.pick ?? 1}, circles first`);
  if (made) lines.push(`- **Gives** ${made.name} — ${sizeText(made)}`);
  if (result?.error) lines.push(`- **Cannot run** ${result.error}`);
  if (result?.skipped) lines.push(`- **Waiting** on the step before it`);
  if (result?.warning) lines.push(`- **Worth checking** ${result.warning}`);

  const choices =
    result && result.choices.length > 1 && (step.kind === "digest" || step.kind === "ligate")
      ? joinBlocks([
          table(
            ["#", step.kind === "digest" ? "Fragment" : "Molecule", "Taken"],
            result.choices.map((choice, i) => [i + 1, choice.label, i + 1 === (step.pick ?? 1) ? "yes" : ""]),
          ),
        ])
      : null;

  const title = `## ${number}. ${stepLabel(step.kind)}${made ? ` — ${made.name}` : ""}`;
  // A source step only stands for a sequence that is already open, so there
  // is nothing more to write about it; the rest are written out in full.
  const detail = result?.done ? stepDetail(result.done, 3, { ...printed, step: number! }) : null;
  return joinBlocks([title, lines.join("\n"), choices, detail]);
}

/** The design as a page of Markdown. */
export function protocolMarkdown(
  protocol: Protocol,
  run: ProtocolRun,
  catalogue: Catalogue,
  { title = "Cloning plan", created = new Date().toISOString() } = {},
): string {
  const order = runOrder(protocol) ?? protocol.steps.map((s) => s.id);
  const numbers = new Map(order.map((id, i) => [id, i + 1]));
  const products = run.products.map((id) => run.results[id].record!).filter(Boolean);
  // One plasmid written out once: later steps that take it in point back at
  // the step that holds it.
  const printed: Printed = { names: new Map(), step: 0 };

  const facts = [
    `- **Written** ${dateText(created)}`,
    `- **Steps** ${protocol.steps.length}`,
    products.length ? `- **Makes** ${products.map((p) => `${p.name} (${sizeText(p)})`).join(", ")}` : null,
    run.failed.length ? `- **Cannot run** ${run.failed.length} step${run.failed.length === 1 ? "" : "s"}` : null,
  ].filter(Boolean) as string[];

  const overview = protocol.steps.length
    ? table(
        ["#", "Step", "Made", "Size"],
        order.map((id) => {
          const step = protocol.steps.find((s) => s.id === id)!;
          const made = run.results[id]?.record;
          return [
            numbers.get(id)!,
            stepLabel(step.kind),
            made ? made.name : run.results[id]?.error ? "cannot run" : "waiting",
            made ? `${thousands(made.sequence.length)} bp` : "—",
          ];
        }),
      )
    : null;

  const problems = run.failed.length
    ? joinBlocks([
        "## What is stopping it",
        table(
          ["Step", "Problem"],
          run.failed.map((id) => [`${numbers.get(id)}. ${stepLabel(protocol.steps.find((s) => s.id === id)?.kind ?? "source")}`, run.results[id].error ?? ""]),
        ),
      ])
    : null;


  return document([
    `# ${title}`,
    runSummary(protocol, run),
    facts.join("\n"),
    overview,
    protocol.steps.length ? diagram(protocol, run, numbers, catalogue) : null,
    problems,
    ...order.map((id) => {
      const step = protocol.steps.find((s) => s.id === id);
      return step ? stepSection(step, protocol, run, numbers, catalogue, printed) : null;
    }),
    "---",
    "Written by OpenGene from a workflow in a project space window (Cloning → Workflow).",
  ]);
}

export function protocolDocName(title = "Cloning plan"): string {
  return `${tidyName(title) || "cloning-plan"}.md`;
}
