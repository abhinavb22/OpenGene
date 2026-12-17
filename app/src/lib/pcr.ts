// Simulating a PCR: two primers against a template, giving the fragment they
// amplify. The product carries the primers' 5′ overhangs, which is the whole
// point of them — a restriction site or an overlap only exists in the product.

import type { Feature, Primer, SeqRecord, Span, Strand } from "../types";
import { reverseComplement, tidyName } from "./seq";
import { cleanBases, findBindingSites, type BindingSite } from "./primers";

/** One fragment two primers would amplify from a template. */
export interface PcrProduct {
  /** Where each primer anneals on the template. */
  forward: BindingSite;
  reverse: BindingSite;
  /** The first template base of the product (0-based, on the top strand). */
  start: number;
  /** How much template the product covers, from `start` rightwards. */
  templateLength: number;
  /** The whole product, overhangs included. */
  sequence: string;
  /** The fragment, ready to open in a window. */
  record: SeqRecord;
}

/** Template bases from `start`, running past the end of a circular sequence. */
function wrapped(sequence: string, start: number, length: number): string {
  const len = sequence.length;
  let out = "";
  for (let i = 0; i < length; i++) out += sequence[(start + i) % len];
  return out;
}

/**
 * The stretch of template a product covers, as one or two ranges — two when
 * it runs across the origin of a circular sequence.
 */
function windowRanges(start: number, length: number, seqLen: number): [number, number][] {
  if (start + length <= seqLen) return [[start, start + length]];
  return [
    [start, seqLen],
    [0, start + length - seqLen],
  ];
}

/**
 * Every fragment these two primers would amplify. A forward primer extends
 * rightwards from where it anneals and a reverse primer leftwards, so a
 * product runs from the forward primer's 5′ end rightwards to the reverse
 * primer's — on a circular template, round the origin if it has to.
 *
 * More than one product means at least one primer anneals in more than one
 * place; none means they do not face each other on this template.
 */
export function pcrProducts(template: SeqRecord, forward: Primer, reverse: Primer): PcrProduct[] {
  const seq = template.sequence.toUpperCase();
  const len = seq.length;
  if (!len) return [];
  const circular = template.topology === "circular";
  const sites = (primer: Primer, strand: Strand) =>
    findBindingSites(seq, template.topology, primer.sequence).filter((s) => s.strand === strand);

  const products: PcrProduct[] = [];
  for (const f of sites(forward, "forward")) {
    for (const r of sites(reverse, "reverse")) {
      let span = r.end - f.start;
      if (circular) {
        span = ((span % len) + len) % len;
        // Primers back to back, or overlapping: the product is the whole
        // circle, which is how a plasmid is amplified in one piece.
        if (span === 0) span = len;
      }
      // The product has to hold both primers, and cannot be longer than the
      // template it came from.
      if (span < Math.max(f.end - f.start, r.end - r.start) || span > len) continue;
      products.push(buildProduct(template, forward, reverse, f, r, span));
    }
  }
  return products.sort((a, b) => a.sequence.length - b.sequence.length || a.start - b.start);
}

/** The product of one pair of sites. */
function buildProduct(
  template: SeqRecord,
  forward: Primer,
  reverse: Primer,
  f: BindingSite,
  r: BindingSite,
  span: number,
): PcrProduct {
  const len = template.sequence.length;
  // How much of each primer anneals here decides what hangs off the end — the
  // primer's own stored range belongs to the file it came from, not to this
  // template.
  const forwardSequence = cleanBases(forward.sequence);
  const reverseSequence = cleanBases(reverse.sequence);
  const forwardLength = f.end - f.start;
  const reverseLength = r.end - r.start;
  const head = forwardSequence.slice(0, forwardSequence.length - forwardLength);
  const foot = reverseSequence.slice(0, reverseSequence.length - reverseLength);
  const sequence = head + wrapped(template.sequence, f.start, span) + reverseComplement(foot);

  const annealed = { start: f.start, length: span, offset: head.length, seqLen: len };
  const features = template.features
    .map((feature) => carryFeature(feature, annealed))
    .filter((feature): feature is Feature => feature !== null);

  const primers: Primer[] = [
    { ...forward, sequence: forwardSequence, start: head.length, end: head.length + forwardLength, strand: "forward" },
    {
      ...reverse,
      sequence: reverseSequence,
      start: head.length + span - reverseLength,
      end: head.length + span,
      strand: "reverse",
    },
  ];

  return {
    forward: f,
    reverse: r,
    start: f.start,
    templateLength: span,
    sequence,
    record: {
      name: productName(template),
      definition: `PCR product of ${template.name || "template"} with ${forward.name} and ${reverse.name}`,
      accession: null,
      molecule: template.molecule,
      topology: "linear",
      sequence,
      features,
      primers,
      header: null,
      warnings: [],
    },
  };
}

interface Amplified {
  /** First template base of the product. */
  start: number;
  /** How many template bases it covers. */
  length: number;
  /** Where that stretch begins in the product (past the forward primer's tail). */
  offset: number;
  seqLen: number;
}

/**
 * A template feature moved into the product's coordinates, or null when none
 * of it was amplified. A feature the primers cut through is marked partial at
 * the end that was lost, the way GenBank writes `<1..200`.
 */
function carryFeature(feature: Feature, window: Amplified): Feature | null {
  const ranges = windowRanges(window.start, window.length, window.seqLen);
  const spans: Span[] = [];
  for (const span of feature.location.spans) {
    for (const [from, to] of ranges) {
      const start = Math.max(span.start, from);
      const end = Math.min(span.end, to);
      if (start >= end) continue;
      const shift = (base: number) => window.offset + ((base - window.start + window.seqLen) % window.seqLen);
      spans.push({
        start: shift(start),
        end: shift(start) + (end - start),
        strand: span.strand,
        partialStart: span.partialStart || start > span.start,
        partialEnd: span.partialEnd || end < span.end,
      });
    }
  }
  if (!spans.length) return null;
  spans.sort((a, b) => a.start - b.start);
  // The raw location text is the template's; let saving write a new one.
  return { ...feature, location: { spans, raw: "" } };
}

/**
 * What a product is called: `PCR_` and the template it came off. Cutting it
 * later adds the enzymes (see lib/digest.ts), so a name says what was done
 * to make the thing, in order.
 */
export function productName(template: SeqRecord): string {
  return `PCR_${tidyName(template.name) || "product"}`.slice(0, 40);
}


/** What to call the window the product opens in. */
export function productFileName(product: PcrProduct): string {
  return `${product.record.name}.gb`;
}

/** Why a PCR cannot be run, in a sentence, or null when it can. */
export function pcrProblem(template: SeqRecord | null, forward: Primer | null, reverse: Primer | null): string | null {
  if (!template) return "Choose a template.";
  if (!forward || !reverse) return "Choose a forward and a reverse primer.";
  if (forward.sequence === reverse.sequence) return "Both primers are the same oligo.";
  const seq = template.sequence;
  const binds = (primer: Primer, strand: Strand) =>
    findBindingSites(seq, template.topology, primer.sequence).some((s) => s.strand === strand);
  if (!binds(forward, "forward")) return `${forward.name} does not anneal to the top strand of ${template.name}.`;
  if (!binds(reverse, "reverse")) return `${reverse.name} does not anneal to the bottom strand of ${template.name}.`;
  return null;
}
