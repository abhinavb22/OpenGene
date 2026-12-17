// A cloning step written as Markdown: a page a person can read, keep in a
// lab notebook or paste into a pull request, rather than a file only the
// app understands.
//
// It holds the same facts as the JSON (steps.ts) — what went in, what came
// out, where the primers annealed, the features the product carries — but
// laid out to be read: tables for the parts, the product's sequence in
// numbered blocks, and the longer sequences folded away at the end.

import { dateText, details, document, joinBlocks, sequenceBlock, table, thousands } from "./markdown";
import { tidyName } from "./seq";
import type { Step, StepFeature, StepProduct, StepSequence } from "./steps";

export const KIND_TITLE: Record<Step["kind"], string> = {
  pcr: "PCR",
  digest: "Restriction digest",
  ligation: "Ligation",
};

/**
 * How deep the headings sit. A step on its own is a page, so its parts are
 * `##`; the same step inside a process document is one of many, so its
 * parts move down to `###` and the document keeps `##` for the steps.
 */
const heading = (level: number, text: string) => `${"#".repeat(level)} ${text}`;

function sizeText(sequence: StepSequence): string {
  return `${thousands(sequence.length)} bp, ${sequence.topology}`;
}

function spanText(feature: StepFeature): string {
  return feature.spans.map((s) => (s.start === s.end ? `${s.start}` : `${s.start}–${s.end}`)).join(", ");
}

/** Features of a product, if it carries any. */
function featureTable(product: StepProduct, level: number): string | null {
  if (!product.features.length) return null;
  const inOrder = [...product.features].sort((a, b) => (a.spans[0]?.start ?? 0) - (b.spans[0]?.start ?? 0));
  return joinBlocks([
    heading(level + 1, "Features it carries"),
    table(
      ["Feature", "Type", "At", "Reads", "Whole"],
      inOrder.map((f) => [
        f.label,
        f.kind,
        spanText(f),
        f.strand,
        f.spans.some((s) => s.partial) ? "cut through" : "yes",
      ]),
    ),
  ]);
}

/** Long sequences are folded away; a short one is better read in place. */
const FOLD_OVER = 1000;

/**
 * The sequences a document has written out already, by the step that wrote
 * them. A process says a plasmid in full once: later steps that take it in
 * point back at that step instead of printing 6 kb again. `step` is the step
 * being written now, so anything it prints is recorded against it.
 */
export interface Printed {
  names: Map<string, number>;
  step: number;
}

function already(printed: Printed | undefined, name: string): string | null {
  const at = printed?.names.get(name);
  return at === undefined ? null : at === printed?.step ? "above" : `written out in step ${at}`;
}

function note(printed: Printed | undefined, name: string): void {
  if (printed && !printed.names.has(name)) printed.names.set(name, printed.step);
}

function sequenceSection(title: string, product: StepSequence, level: number): string {
  const bases = sequenceBlock(product.sequence);
  return product.sequence.length > FOLD_OVER
    ? details(`${title} — ${sizeText(product)}`, bases)
    : joinBlocks([heading(level + 1, title), bases]);
}

function productSection(product: StepProduct, title: string, level: number, printed?: Printed): string {
  const ends = product.ends ? `\n- **Ends** ${product.ends.left} / ${product.ends.right}` : "";
  note(printed, product.name);
  return joinBlocks([
    heading(level, title),
    `- **Name** ${product.name}\n- **Size** ${sizeText(product)}${ends}`,
    featureTable(product, level),
    sequenceSection("Sequence", product, level),
  ]);
}

function primerSection(step: Step, level: number): string | null {
  if (!step.primers?.length) return null;
  return joinBlocks([
    heading(level, "Primers"),
    table(
      ["Primer", "Reads", "Anneals at", "Length", "Sequence (5′→3′)"],
      step.primers.map((p) => [
        p.name,
        p.strand,
        p.bindsAt ? `${p.bindsAt.start}–${p.bindsAt.end}` : "—",
        `${p.sequence.length} nt`,
        `\`${p.sequence}\``,
      ]),
    ),
  ]);
}

function partsSection(step: Step, level: number): string | null {
  if (!step.parts?.length) return null;
  return joinBlocks([
    heading(level, "Fragments put in"),
    table(
      ["Fragment", "Size", "Shape"],
      step.parts.map((p) => [p.name, `${thousands(p.length)} bp`, p.topology]),
    ),
  ]);
}

/**
 * The long sequences, folded so they are there without being in the way —
 * unless the document has written one out already, in which case it says
 * where that was rather than repeating it.
 */
function appendix(step: Step, level: number, printed?: Printed): string | null {
  const blocks: string[] = [];
  const lines: string[] = [];
  const add = (label: string, part: StepSequence) => {
    const seen = already(printed, part.name);
    if (seen) {
      lines.push(`- **${label}** ${part.name} — ${sizeText(part)}, ${seen}`);
      return;
    }
    note(printed, part.name);
    blocks.push(details(`${label} — ${part.name}, ${sizeText(part)}`, sequenceBlock(part.sequence)));
  };
  if (step.template) add(step.kind === "pcr" ? "Template" : "Sequence cut", step.template);
  for (const part of step.parts ?? []) add("Fragment", part);
  if (!lines.length && !blocks.length) return null;
  return joinBlocks([heading(level, "What went in"), lines.join("\n"), ...blocks]);
}

/** The facts of a step as a list: what went in, what came out. */
export function stepFacts(step: Step, { made = true } = {}): string {
  const facts: string[] = made ? [`- **Made** ${dateText(step.created)}`] : [];
  if (step.template) {
    facts.push(`- **${step.kind === "pcr" ? "Template" : "Sequence"}** ${step.template.name} — ${sizeText(step.template)}`);
  }
  if (step.primers?.length) facts.push(`- **Primers** ${step.primers.map((p) => p.name).join(" and ")}`);
  if (step.enzymes?.length) facts.push(`- **Enzymes** ${step.enzymes.join(" + ")}`);
  if (step.parts?.length) facts.push(`- **Fragments in** ${step.parts.map((p) => p.name).join(" + ")}`);
  if (step.product) facts.push(`- **Product** ${step.product.name} — ${sizeText(step.product)}`);
  if (step.products?.length) {
    facts.push(`- **Kept** ${step.products.length} fragment${step.products.length === 1 ? "" : "s"}`);
  }
  return facts.join("\n");
}

/**
 * Everything below a step's heading: its primers or fragments, what it made,
 * the features that came with it, and the sequences. `level` is the heading
 * depth to use, so the same body reads right on a page of its own (2) or as
 * one step of a process (3).
 */
export function stepDetail(step: Step, level = 2, printed?: Printed): string {
  // What went in is written first, so a later step pointing back at it has
  // something to point at, and the step's own product is recorded as it goes.
  const went = appendix(step, level, printed);
  // One fragment kept is just "the product"; several are worth numbering.
  const kept = step.products ?? [];
  const products = kept.map((p, i) =>
    productSection(
      p,
      kept.length === 1 ? "The product" : `Fragment ${i + 1} of ${kept.length} — ${p.name}`,
      level,
      printed,
    ),
  );
  return joinBlocks([
    primerSection(step, level),
    partsSection(step, level),
    step.product ? productSection(step.product, "The product", level, printed) : null,
    ...products,
    went,
  ]);
}

/** One sentence saying what the step did. */
export function stepSentence(step: Step): string {
  return step.summary.endsWith(".") ? step.summary : `${step.summary}.`;
}

/** The step as a page of Markdown. */
export function stepMarkdown(step: Step): string {
  return document([
    `# ${KIND_TITLE[step.kind]}: ${step.name}`,
    stepSentence(step),
    stepFacts(step),
    stepDetail(step, 2),
    "---",
    `Written by OpenGene — ${KIND_TITLE[step.kind]}, ${dateText(step.created)}.`,
  ]);
}

/** What to call the file. */
export function stepDocName(step: Step): string {
  return `${tidyName(step.name) || step.kind}.md`;
}
