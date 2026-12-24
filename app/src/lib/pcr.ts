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
  // A primer is copied into the product as it was synthesised, not as the
  // template reads: its 5′ tail, and every mismatch or indel it carries, are
  // in the product. Only the stretch between the two annealing sites is read
  // off the template. This is what makes mutagenesis work.
  const forwardSequence = cleanBases(forward.sequence);
  const reverseSequence = cleanBases(reverse.sequence);
  const forwardTemplate = f.end - f.start;
  const reverseTemplate = r.end - r.start;
  // How many bases of each primer actually pair here; the rest is the 5′ tail.
  const forwardAnneal = annealedBases(f, forwardSequence.length);
  const reverseAnneal = annealedBases(r, reverseSequence.length);
  const head = forwardSequence.length - forwardAnneal;
  const foot = reverseSequence.length - reverseAnneal;

  // Template between the two sites. Negative when the primers' annealing
  // sites overlap: then the reverse primer's 3′ end is already covered by the
  // forward strand, so drop that much off it.
  const gap = span - forwardTemplate - reverseTemplate;
  const middle = Math.max(0, gap);
  const trim = Math.min(Math.max(0, -gap), reverseAnneal);
  const reverseKept = reverseSequence.length - trim;
  const sequence =
    forwardSequence + wrapped(template.sequence, f.end, middle) + reverseComplement(reverseSequence).slice(trim);

  // Where each stretch of the amplified template lands in the product.
  const rightTemplate = span - forwardTemplate - middle;
  const rightProduct = reverseKept - foot;
  const middleStart = forwardSequence.length;
  const rightStart = middleStart + middle;
  const shiftOffset = (d: number): number => {
    if (d <= forwardTemplate) return head + scaled(d, forwardTemplate, forwardAnneal);
    if (d <= forwardTemplate + middle) return middleStart + (d - forwardTemplate);
    return rightStart + scaled(d - forwardTemplate - middle, rightTemplate, rightProduct);
  };

  const annealed = { start: f.start, length: span, seqLen: len, shiftOffset };
  const features = template.features
    .map((feature) => carryFeature(feature, annealed))
    .filter((feature): feature is Feature => feature !== null);

  const primers: Primer[] = [
    { ...forward, sequence: forwardSequence, start: head, end: forwardSequence.length, strand: "forward" },
    {
      ...reverse,
      sequence: reverseSequence,
      start: rightStart,
      end: rightStart + rightProduct,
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

/**
 * How many of a primer's bases pair at this site. The aligner's blocks say so
 * exactly, indels included; without them the site's own width is the answer.
 */
function annealedBases(site: BindingSite, primerLength: number): number {
  const blocks = site.blocks;
  if (!blocks?.length) return Math.min(site.end - site.start, primerLength);
  // Blocks run in top-strand order; a forward primer's tail is before the
  // first block, a reverse primer's after the last.
  const tail = site.strand === "forward" ? blocks[0].primerStart : blocks[blocks.length - 1].primerStart;
  return primerLength - tail;
}

/** `d` of `from` bases, as the same fraction of `to`. */
function scaled(d: number, from: number, to: number): number {
  if (from <= 0) return 0;
  return Math.min(to, Math.round((d * to) / from));
}

interface Amplified {
  /** First template base of the product. */
  start: number;
  /** How many template bases it covers. */
  length: number;
  seqLen: number;
  /** A template offset from `start`, as a position in the product. */
  shiftOffset: (offset: number) => number;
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
      // How far a base sits along the amplified stretch: the second range, if
      // there is one, picks up where the first left off at the origin.
      const before = from === window.start ? 0 : window.seqLen - window.start;
      const shift = (base: number) => window.shiftOffset(before + base - from);
      spans.push({
        start: shift(start),
        end: shift(end),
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
