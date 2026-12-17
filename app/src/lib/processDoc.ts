// A whole cloning process in one Markdown file: every step of the scheme,
// in order, each written out in full — primers, enzymes, the fragments
// chosen between, the features carried through, the sequences.
//
// It is written two ways, and they come out the same shape:
//
//   - all at once, from a workflow, which knows the whole design;
//   - a step at a time, as PCRs, digests and ligations are run, each one
//     added to the end of the file that is already there.
//
// So the second half of this file is about adding to a document rather than
// making one: finding how many steps are in it already, and writing the next
// heading with the right number on it.

import { dateText, document, joinBlocks, table, thousands } from "./markdown";
import { tidyName } from "./seq";
import { KIND_TITLE, stepDetail, stepFacts, stepSentence, type Printed } from "./stepDoc";
import type { Step } from "./steps";

/** What a step made, for the table of the whole process. */
function madeBy(step: Step): { name: string; size: string } {
  const made = step.product ?? step.products?.[0];
  return made ? { name: made.name, size: `${thousands(made.length)} bp` } : { name: "—", size: "—" };
}

/** The heading of one step within a process: "## 2. PCR — PCR_pUC19". */
export function stepHeading(step: Step, number: number): string {
  const made = step.product ?? step.products?.[0];
  return `## ${number}. ${KIND_TITLE[step.kind]}${made ? ` — ${made.name}` : ""}`;
}

/** One step of a process: its heading, what it did, and all of its detail. */
export function processStep(step: Step, number: number, printed?: Printed): string {
  return joinBlocks([
    stepHeading(step, number),
    stepSentence(step),
    stepFacts(step, { made: false }),
    stepDetail(step, 3, printed ? { ...printed, step: number } : undefined),
  ]);
}

/**
 * The sequences a process file has already written out, and the step each
 * one is under — read back from the file, since a file grown a step at a
 * time is all the app has to go on when adding the next one.
 */
export function printedIn(existing: string): Map<string, number> {
  const names = new Map<string, number>();
  let step = 0;
  for (const line of existing.split("\n")) {
    const heading = /^## (\d+)\. /.exec(line);
    if (heading) {
      step = Number(heading[1]);
      continue;
    }
    const product = /^- \*\*Name\*\* (.+)$/.exec(line);
    const fold = /^<summary>(?:Template|Sequence cut|Fragment) — (.+?), [\d,]+ bp/.exec(line);
    const name = product?.[1] ?? fold?.[1];
    if (name && !names.has(name)) names.set(name, step);
  }
  return names;
}

/** The top of a process file: its title, and what it is. */
export function processHeader(title: string, created: string, steps: Step[] = []): string {
  const facts = [`- **Started** ${dateText(created)}`];
  if (steps.length) {
    const last = madeBy(steps[steps.length - 1]);
    facts.push(`- **Steps** ${steps.length}`);
    if (last.name !== "—") facts.push(`- **Ends with** ${last.name} — ${last.size}`);
  }
  return joinBlocks([
    `# ${title}`,
    steps.length
      ? `${steps.length} step${steps.length === 1 ? "" : "s"}, in the order they were run.`
      : "Each PCR, digest and ligation is added here as it is run.",
    facts.join("\n"),
    steps.length
      ? table(
          ["#", "Step", "Made", "Size"],
          steps.map((step, i) => {
            const made = madeBy(step);
            return [i + 1, KIND_TITLE[step.kind], made.name, made.size];
          }),
        )
      : null,
  ]);
}

/** The whole process as one page: a header, then every step in full. */
export function processMarkdown(
  steps: Step[],
  { title = "Cloning process", created = new Date().toISOString(), diagram = null as string | null } = {},
): string {
  const printed: Printed = { names: new Map(), step: 0 };
  return document([
    processHeader(title, created, steps),
    diagram,
    ...steps.map((step, i) => processStep(step, i + 1, printed)),
    "---",
    "Written by OpenGene.",
  ]);
}

/** How many steps a process file holds already. */
export function stepsIn(existing: string): number {
  return (existing.match(/^## \d+\. /gm) ?? []).length;
}

/**
 * What to add to the end of a process file for one more step. Given a file
 * that is not there yet (empty text), it writes the header first, so the
 * first step run makes the file and the rest grow it.
 */
export function processAddition(existing: string, step: Step, title = "Cloning process"): string {
  const next = stepsIn(existing) + 1;
  const printed: Printed = { names: printedIn(existing), step: next };
  if (!existing.trim()) return `${processHeader(title, step.created)}\n\n${processStep(step, next, printed)}\n`;
  // One blank line below whatever the file ends with, however it ends.
  const gap = existing.endsWith("\n\n") ? "" : existing.endsWith("\n") ? "\n" : "\n\n";
  return `${gap}${processStep(step, next, printed)}\n`;
}

export function processDocName(title = "Cloning process"): string {
  return `${tidyName(title) || "cloning-process"}.md`;
}
