// A record of one cloning step, written out as JSON beside the sequences it
// made: what went in, what came out, and the product's features. Enough to
// read back what was done, or to redo it, without the app.

import type { Feature, Primer, SeqRecord } from "../types";
import type { Fragment } from "./digest";
import type { PcrProduct } from "./pcr";
import type { Product } from "./ligate";
import { endText } from "./digest";
import { tidyName } from "./seq";

export const STEP_FORMAT = "opengene.step";
export const STEP_VERSION = 1;

/** A sequence as a step file records it. */
export interface StepSequence {
  name: string;
  length: number;
  topology: "linear" | "circular";
  sequence: string;
}

/** The product of a step, with the features it ended up carrying. */
export interface StepProduct extends StepSequence {
  features: StepFeature[];
  /** The ends of a cut or ligated fragment, when it has any. */
  ends?: { left: string; right: string };
}

export interface StepFeature {
  label: string;
  kind: string;
  strand: "forward" | "reverse";
  /** 1-based inclusive ranges, as a GenBank reader would write them. */
  spans: { start: number; end: number; partial: boolean }[];
}

export interface StepPrimer {
  name: string;
  sequence: string;
  strand: "forward" | "reverse";
  /** Where it anneals on the template, 1-based inclusive. */
  bindsAt: { start: number; end: number } | null;
}

export interface Step {
  format: typeof STEP_FORMAT;
  version: number;
  kind: "pcr" | "digest" | "ligation";
  /** What the step is called, which is also the file's name. */
  name: string;
  /** What was done, in a sentence. */
  summary: string;
  created: string;
  template?: StepSequence;
  primers?: StepPrimer[];
  enzymes?: string[];
  parts?: StepSequence[];
  product?: StepProduct;
  products?: StepProduct[];
}

function sequenceOf(record: SeqRecord): StepSequence {
  return {
    name: record.name,
    length: record.sequence.length,
    topology: record.topology === "circular" ? "circular" : "linear",
    sequence: record.sequence,
  };
}

function featureOf(feature: Feature): StepFeature {
  return {
    label: feature.label,
    kind: feature.kind,
    strand: feature.strand === "reverse" ? "reverse" : "forward",
    spans: feature.location.spans.map((s) => ({
      start: s.start + 1,
      end: s.end,
      partial: s.partialStart || s.partialEnd,
    })),
  };
}

/** The product, with its features — the part of a step worth keeping. */
export function productOf(record: SeqRecord): StepProduct {
  return {
    ...sequenceOf(record),
    features: record.features.map(featureOf),
    ...(record.ends ? { ends: { left: endText(record.ends.left), right: endText(record.ends.right) } } : {}),
  };
}

function primerOf(primer: Primer, site: { start: number; end: number } | null): StepPrimer {
  return {
    name: primer.name,
    sequence: primer.sequence,
    strand: primer.strand === "reverse" ? "reverse" : "forward",
    bindsAt: site ? { start: site.start + 1, end: site.end } : null,
  };
}

function now(): string {
  return new Date().toISOString();
}

/** The step a PCR run makes: its template, its primers and its product. */
export function pcrStep(template: SeqRecord, forward: Primer, reverse: Primer, product: PcrProduct): Step {
  return {
    format: STEP_FORMAT,
    version: STEP_VERSION,
    kind: "pcr",
    name: product.record.name,
    summary: `PCR on ${template.name} with ${forward.name} and ${reverse.name}`,
    created: now(),
    template: sequenceOf(template),
    primers: [primerOf(forward, product.forward), primerOf(reverse, product.reverse)],
    product: productOf(product.record),
  };
}

/** The step a digest makes: what was cut, with what, and the fragments kept. */
export function digestStep(source: SeqRecord, enzymes: string[], kept: Fragment[], all: Fragment[]): Step {
  return {
    format: STEP_FORMAT,
    version: STEP_VERSION,
    kind: "digest",
    name: `${tidyName(source.name) || "digest"}_${enzymes.map(tidyName).join("_")}_digest`.slice(0, 60),
    summary: `${source.name} cut with ${enzymes.join(" and ")}: ${all.length} fragment${
      all.length === 1 ? "" : "s"
    }, ${kept.length} kept`,
    created: now(),
    template: sequenceOf(source),
    enzymes,
    products: kept.map((f) => productOf(f.record)),
  };
}

/** The step a ligation makes: the fragments put in, and what came out. */
export function ligationStep(parts: SeqRecord[], product: Product): Step {
  return {
    format: STEP_FORMAT,
    version: STEP_VERSION,
    kind: "ligation",
    name: product.record.name,
    summary: `${parts.map((p) => p.name).join(" + ")} ligated into a ${
      product.circular ? "circular" : "linear"
    } ${product.sequence.length} bp molecule`,
    created: now(),
    parts: parts.map(sequenceOf),
    product: productOf(product.record),
  };
}

/** The step as a file: pretty JSON, so it can be read as it is. */
export function stepText(step: Step): string {
  return `${JSON.stringify(step, null, 2)}\n`;
}

/** What to call the file. */
export function stepFileName(step: Step): string {
  return `${tidyName(step.name) || step.kind}.json`;
}
