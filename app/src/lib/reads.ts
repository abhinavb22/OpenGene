// Sequencing reads linked to a sequence, and how they are kept in a GenBank
// file: one `misc_feature` per read, marked `/opengene_type="seqres"` so the
// app can take it out of the ordinary features and show it only as a read.
//
//   /opengene_name    what the read is called
//   /opengene_date    the source file's date (ISO, UTC); the latest read is shown
//   /opengene_strand  forward | reverse: which strand the read came off
//   /opengene_cigar   how it lines up: M match, X mismatch, I extra bases in the
//                     read, D bases the read lacks; written in the direction the
//                     read aligned (reverse complemented for a reverse read)
//
// and then one of two forms:
//
//   full     /opengene_read holds the read exactly as it came, and the CIGAR is
//            plain (`2500M1X2M5D`); unaligned ends are `S`.
//   compact  no /opengene_read. The sequence already holds every matching base,
//            so only what differs is written, in braces after its run:
//            `5I{ACGTA}2500M1X{A>T}2M5D8M9I{GGATCCAAT}` (X is reference>read; an
//            I at either end is an unaligned end). The read is walked back out of
//            the sequence on load. /opengene_refcheck is a checksum of the part
//            of the sequence the read covers, to notice it was changed since.
//
// The feature's location is where the read sits on the sequence. Pure functions.

import type { AlignmentView } from "../api";
import type { Alignment, Feature, Op, SeqRecord, Strand } from "../types";
import { locationSegments, makeLocation, segmentsLocation, type Segment } from "./featureEdit";
import { reverseComplement } from "./seq";

export type CigarCode = "M" | "X" | "I" | "D" | "S";

export interface CigarOp {
  op: CigarCode;
  len: number;
}

/** What a linked sequence is: where it came from. */
export type ReadKind = "read" | "addgene" | "other";
export const READ_KINDS: { id: ReadKind; label: string }[] = [
  { id: "read", label: "Sequencing read" },
  { id: "addgene", label: "Addgene" },
  { id: "other", label: "Other" },
];
export const kindLabel = (kind: ReadKind | undefined) => READ_KINDS.find((k) => k.id === (kind ?? "read"))?.label ?? "Sequencing read";

/** The /opengene_type of the feature that marks where the sequence differs from the reference. */
export const DIFFER_TYPE = "sequence differ from reference";

/** A sequencing read (or other sequence) linked to the sequence it was aligned to. */
export interface LinkedRead {
  /** Where it came from; a sequencing read when not set. */
  kind?: ReadKind;
  /** The one linked sequence the others are compared with: differences from it are marked on the sequence. */
  reference?: boolean;
  /** Stable key for lists and selections; not saved. */
  id: string;
  name: string;
  /** ISO date and time (UTC) of the file the read came from. */
  date: string;
  strand: Strand;
  /** How the read is written in the file. */
  stored: "compact" | "full";
  /**
   * Set when a compact read was read against a sequence that no longer matches
   * what it was linked to: its bases may be wrong. Holds the checksum to keep
   * writing, so saving does not make it look sound.
   */
  staleCheck?: string;
  /** The read as it came (not reverse complemented), upper case. */
  read: string;
  /** Where the aligned stretch starts on the top strand, 0-based. */
  start: number;
  cigar: CigarOp[];
}

export const READ_FEATURE_TYPE = "seqres";

let counter = 0;
export function newReadId(): string {
  counter += 1;
  return `read-${counter}`;
}

// ------------------------------------------------------------------ CIGAR

const consumesRef = (op: CigarCode) => op === "M" || op === "X" || op === "D";
const consumesRead = (op: CigarCode) => op === "M" || op === "X" || op === "I" || op === "S";

/** Neighbouring runs of the same kind joined, empty runs dropped. */
function merge(ops: CigarOp[]): CigarOp[] {
  const out: CigarOp[] = [];
  for (const o of ops) {
    if (o.len <= 0) continue;
    const last = out[out.length - 1];
    if (last && last.op === o.op) last.len += o.len;
    else out.push({ op: o.op, len: o.len });
  }
  return out;
}

/** One entry of a CIGAR string: a run, and the bases in braces after it, if any. */
interface Token {
  op: CigarCode;
  len: number;
  payload?: string;
}

function parseTokens(text: string): Token[] | null {
  const re = /(\d+)([=MXIDS])(?:\{([^}]*)\})?/y;
  const tokens: Token[] = [];
  let pos = 0;
  while (pos < text.length) {
    re.lastIndex = pos;
    const m = re.exec(text);
    if (!m) return null;
    const op = (m[2] === "=" ? "M" : m[2]) as CigarCode;
    tokens.push({ op, len: Number(m[1]), ...(m[3] !== undefined ? { payload: m[3].toUpperCase() } : {}) });
    pos = re.lastIndex;
  }
  return tokens.length ? tokens : null;
}

/** A plain CIGAR (`=` is read as `M`, so files written before the letters changed still load). */
export function parseCigar(text: string): CigarOp[] | null {
  const tokens = parseTokens(text);
  return tokens ? merge(tokens.map((t) => ({ op: t.op, len: t.len }))) : null;
}

export function formatCigar(ops: CigarOp[]): string {
  return ops.map((o) => `${o.len}${o.op}`).join("");
}

/** Bases of the sequence the read spans. */
export function refLength(ops: CigarOp[]): number {
  return ops.reduce((n, o) => (consumesRef(o.op) ? n + o.len : n), 0);
}

/** Bases of the read the CIGAR accounts for; equals the read's length when it is sound. */
export function readLength(ops: CigarOp[]): number {
  return ops.reduce((n, o) => (consumesRead(o.op) ? n + o.len : n), 0);
}

/** The read in the direction it aligned. */
export function aligned(read: LinkedRead): string {
  return read.strand === "reverse" ? reverseComplement(read.read) : read.read;
}

/** The CIGAR of an alignment the aligner made, with matches told from mismatches. */
export function cigarFromAlignment(a: Alignment, alignedRead: string, reference: string): CigarOp[] {
  const len = reference.length;
  const ops: CigarOp[] = [];
  if (a.readStart > 0) ops.push({ op: "S", len: a.readStart });
  let r = a.readStart;
  let p = a.start;
  for (const o of a.ops) {
    if (o.kind === "match") {
      for (let i = 0; i < o.len; i++) {
        const same = alignedRead[r + i]?.toUpperCase() === reference[(p + i) % len]?.toUpperCase();
        ops.push({ op: same ? "M" : "X", len: 1 });
      }
      r += o.len;
      p += o.len;
    } else if (o.kind === "insert") {
      ops.push({ op: "I", len: o.len });
      r += o.len;
    } else {
      ops.push({ op: "D", len: o.len });
      p += o.len;
    }
  }
  const tail = alignedRead.length - a.readEnd;
  if (tail > 0) ops.push({ op: "S", len: tail });
  return merge(ops);
}

/** Matches and mismatches told apart again, against the sequence as it is now. */
export function refine(read: LinkedRead, reference: string): CigarOp[] {
  const len = reference.length;
  if (!len) return read.cigar;
  const seq = aligned(read);
  const ops: CigarOp[] = [];
  let r = 0;
  let p = read.start;
  for (const o of read.cigar) {
    if (o.op === "M" || o.op === "X") {
      for (let i = 0; i < o.len; i++) {
        const same = seq[r + i]?.toUpperCase() === reference[(p + i) % len]?.toUpperCase();
        ops.push({ op: same ? "M" : "X", len: 1 });
      }
    } else ops.push(o);
    if (consumesRead(o.op)) r += o.len;
    if (consumesRef(o.op)) p += o.len;
  }
  return merge(ops);
}

/** How much of the sequence the read confirms, 0…1. */
export function coverage(read: LinkedRead, seqLen: number): number {
  if (!seqLen) return 0;
  const n = read.cigar.reduce((s, o) => (o.op === "M" ? s + o.len : s), 0);
  return Math.min(1, n / seqLen);
}

/** The alignment the Sequencing tab draws. */
export function toAlignment(read: LinkedRead): Alignment {
  const ops: Op[] = [];
  let matches = 0;
  let mismatches = 0;
  let gaps = 0;
  let readStart = 0;
  let trailing = 0;
  const cigar = read.cigar;
  cigar.forEach((o, i) => {
    if (o.op === "S") {
      if (i === 0) readStart = o.len;
      else trailing = o.len;
      return;
    }
    const kind = o.op === "I" ? "insert" : o.op === "D" ? "delete" : "match";
    if (o.op === "M") matches += o.len;
    else if (o.op === "X") mismatches += o.len;
    else gaps += o.len;
    const last = ops[ops.length - 1];
    if (last && last.kind === kind) last.len += o.len;
    else ops.push({ kind, len: o.len });
  });
  const readEnd = readLength(cigar) - trailing;
  return {
    start: read.start,
    end: read.start + refLength(cigar),
    strand: read.strand,
    readStart,
    readEnd,
    matches,
    mismatches,
    gaps,
    score: matches - mismatches - gaps,
    ops,
  };
}

export function readView(record: SeqRecord, read: LinkedRead): AlignmentView {
  return {
    referenceName: record.name,
    reference: record.sequence,
    readName: read.name,
    read: read.read,
    alignment: toAlignment(read),
    features: record.features,
    aligner: "stored in the file",
  };
}

// ------------------------------------------------------------------ choosing

/** Newest first; when dates tie, the one that confirms most of the sequence. */
export function sortedReads(reads: LinkedRead[], seqLen: number): LinkedRead[] {
  return [...reads].sort((a, b) => {
    if (a.date !== b.date) return a.date < b.date ? 1 : -1;
    return coverage(b, seqLen) - coverage(a, seqLen);
  });
}

export function latestRead(reads: LinkedRead[], seqLen: number): LinkedRead | null {
  return sortedReads(reads, seqLen)[0] ?? null;
}

/** A read with the same bases is already linked: adding it again does nothing. */
export function isLinked(reads: LinkedRead[], bases: string): LinkedRead | null {
  const up = bases.toUpperCase();
  return reads.find((r) => r.read === up) ?? null;
}

// ------------------------------------------------------------------ editing

/** Splits a CIGAR so a boundary falls `rel` bases into the sequence; returns where. */
function boundaryAt(ops: CigarOp[], rel: number): { ops: CigarOp[]; index: number } {
  const out: CigarOp[] = [];
  let pos = 0;
  for (let i = 0; i < ops.length; i++) {
    const o = ops[i];
    if (pos === rel) return { ops: [...out, ...ops.slice(i)], index: out.length };
    if (consumesRef(o.op) && pos < rel && rel < pos + o.len) {
      out.push({ op: o.op, len: rel - pos }, { op: o.op, len: pos + o.len - rel });
      return { ops: [...out, ...ops.slice(i + 1)], index: out.length - 1 };
    }
    out.push(o);
    if (consumesRef(o.op)) pos += o.len;
  }
  return { ops: out, index: out.length };
}

/** `n` bases put into the sequence `rel` bases into the read's stretch: a gap in the read. */
function gapIn(ops: CigarOp[], rel: number, n: number): CigarOp[] {
  const { ops: split, index } = boundaryAt(ops, rel);
  split.splice(index, 0, { op: "D", len: n });
  return merge(split);
}

/** The sequence's bases [a, b) (counted from the read's start) taken out. */
function cutOut(ops: CigarOp[], a: number, b: number): CigarOp[] {
  const out: CigarOp[] = [];
  let pos = 0;
  for (const o of ops) {
    if (!consumesRef(o.op)) {
      out.push(o);
      continue;
    }
    const from = Math.max(a, pos);
    const to = Math.min(b, pos + o.len);
    if (from >= to) {
      out.push(o);
    } else {
      out.push({ op: o.op, len: from - pos });
      // Read bases whose place in the sequence is gone are extra bases now.
      if (o.op !== "D") out.push({ op: "I", len: to - from });
      out.push({ op: o.op, len: pos + o.len - to });
    }
    pos += o.len;
  }
  return merge(out);
}

/** Extra bases at the ends are unaligned ones; the read's stretch starts and ends on a base. */
function tidy(read: LinkedRead, seqLen: number): LinkedRead {
  let ops = merge(read.cigar);
  let start = read.start;
  const isEnd = (o: CigarOp) => o.op === "I" || o.op === "D" || o.op === "S";
  const first = ops.findIndex((o) => !isEnd(o));
  if (first >= 0) {
    const last = ops.length - 1 - [...ops].reverse().findIndex((o) => !isEnd(o));
    const head = ops.slice(0, first);
    const tail = ops.slice(last + 1);
    const asClip = (xs: CigarOp[]): CigarOp[] => {
      const bases = xs.reduce((n, o) => (consumesRead(o.op) ? n + o.len : n), 0);
      return bases > 0 ? [{ op: "S", len: bases }] : [];
    };
    start += head.reduce((n, o) => (o.op === "D" ? n + o.len : n), 0);
    ops = [...asClip(head), ...ops.slice(first, last + 1), ...asClip(tail)];
  }
  if (seqLen > 0) start = start >= seqLen ? start % seqLen : start;
  return { ...read, start, cigar: merge(ops) };
}

/** The read after `n` bases were put into a sequence of length `len` at boundary `at`. */
export function readAfterInsert(read: LinkedRead, at: number, n: number, len: number, circular: boolean): LinkedRead {
  const span = refLength(read.cigar);
  let rel = at - read.start;
  if (circular && rel < 0) rel += len;
  const cigar = rel > 0 && rel < span ? gapIn(read.cigar, rel, n) : read.cigar;
  const start = at <= read.start ? read.start + n : read.start;
  return { ...read, start, cigar };
}

/** The read after bases [ds, de) were taken out of a sequence of length `len` (one piece, not wrapping). */
export function readAfterDelete(read: LinkedRead, ds: number, de: number, len: number): LinkedRead {
  const span = refLength(read.cigar);
  const pieces =
    read.start + span <= len
      ? [{ from: read.start, to: read.start + span, rel: 0 }]
      : [
          { from: read.start, to: len, rel: 0 },
          { from: 0, to: read.start + span - len, rel: len - read.start },
        ];
  const cuts: [number, number][] = [];
  for (const p of pieces) {
    const from = Math.max(ds, p.from);
    const to = Math.min(de, p.to);
    if (from < to) cuts.push([p.rel + from - p.from, p.rel + to - p.from]);
  }
  let cigar = read.cigar;
  for (const [a, b] of cuts.sort((x, y) => y[0] - x[0])) cigar = cutOut(cigar, a, b);
  const start = read.start - Math.max(0, Math.min(de, read.start) - ds);
  return tidy({ ...read, start, cigar }, len - (de - ds));
}

/** The read after the sequence is reversed (its other strand becomes the top one). */
export function readAfterFlip(read: LinkedRead, len: number): LinkedRead {
  const span = refLength(read.cigar);
  const start = (((len - read.start - span) % len) + len) % len;
  return {
    ...read,
    start,
    strand: read.strand === "forward" ? "reverse" : "forward",
    cigar: [...read.cigar].reverse(),
  };
}

/** The read after position 1 moves to base `at` of a circular sequence. */
export function readAfterOrigin(read: LinkedRead, at: number, len: number): LinkedRead {
  return { ...read, start: (((read.start - at) % len) + len) % len };
}

// ------------------------------------------------------------------ compact form

/** A short checksum (FNV-1a, as 8 hex digits) of the part of the sequence the read covers. */
export function referenceCheck(read: LinkedRead, reference: string): string {
  const len = reference.length;
  let hash = 0x811c9dc5;
  if (len) {
    const span = Math.min(refLength(read.cigar), len);
    for (let i = 0; i < span; i++) {
      hash ^= reference.charCodeAt((read.start + i) % len) & 0xdf; // upper case
      hash = Math.imul(hash, 0x01000193) >>> 0;
    }
  }
  return hash.toString(16).padStart(8, "0");
}

/** The CIGAR with only what differs from the sequence spelled out. */
export function encodeCompact(read: LinkedRead, reference: string): string {
  const len = reference.length;
  const seq = aligned(read);
  const pieces: { op: "M" | "X" | "I" | "D"; n: number; payload?: string }[] = [];
  let r = 0;
  let p = read.start;
  for (const o of refine(read, reference)) {
    if (o.op === "S" || o.op === "I") {
      const bases = seq.slice(r, r + o.len);
      const last = pieces[pieces.length - 1];
      // An unaligned end is written as an insertion, and runs of them are one.
      if (last && last.op === "I") {
        last.n += o.len;
        last.payload += bases;
      } else pieces.push({ op: "I", n: o.len, payload: bases });
    } else if (o.op === "X") {
      let refBases = "";
      for (let i = 0; i < o.len; i++) refBases += reference[(p + i) % len];
      pieces.push({ op: "X", n: o.len, payload: `${refBases}>${seq.slice(r, r + o.len)}` });
    } else pieces.push({ op: o.op, n: o.len });
    if (consumesRead(o.op)) r += o.len;
    if (consumesRef(o.op)) p += o.len;
  }
  return pieces.map((x) => `${x.n}${x.op}${x.payload !== undefined ? `{${x.payload}}` : ""}`).join("");
}

/** An insertion at either end of the read is bases that did not align. */
function endClips(ops: CigarOp[]): CigarOp[] {
  const out = ops.map((o) => ({ ...o }));
  if (out.length && out[0].op === "I") out[0].op = "S";
  if (out.length > 1 && out[out.length - 1].op === "I") out[out.length - 1].op = "S";
  return merge(out);
}

/** The read walked back out of the sequence and a compact CIGAR. */
export function decodeCompact(
  text: string,
  start: number,
  strand: Strand,
  reference: string,
): { read: string; cigar: CigarOp[]; unverified: boolean } | { problem: string } {
  const tokens = parseTokens(text);
  if (!tokens) return { problem: "its alignment could not be read" };
  const len = reference.length;
  let bases = "";
  let p = start;
  let unverified = false;
  const ops: CigarOp[] = [];
  for (const t of tokens) {
    if (t.op === "M" || t.op === "D") {
      if (!len) return { problem: "the sequence it was linked to is empty" };
      if (t.op === "M") for (let i = 0; i < t.len; i++) bases += reference[(p + i) % len];
      p += t.len;
    } else if (t.op === "X") {
      const m = /^([A-Z]+)>([A-Z]+)$/.exec(t.payload ?? "");
      if (!m || m[1].length !== t.len || m[2].length !== t.len || !len) return { problem: "a mismatch in its alignment is malformed" };
      for (let i = 0; i < t.len; i++) if (m[1][i] !== reference[(p + i) % len]?.toUpperCase()) unverified = true;
      bases += m[2];
      p += t.len;
    } else {
      if (t.payload === undefined || t.payload.length !== t.len) return { problem: "an insertion in its alignment is malformed" };
      bases += t.payload;
    }
    ops.push({ op: t.op, len: t.len });
  }
  const cigar = endClips(merge(ops));
  return { read: strand === "reverse" ? reverseComplement(bases) : bases, cigar, unverified };
}

// ------------------------------------------------------------------ the file

function readLocation(read: LinkedRead, len: number) {
  const span = refLength(read.cigar);
  if (span === 0) {
    const at = Math.min(read.start, len - 1) + 1;
    return makeLocation(at, at, "forward", len);
  }
  const covered = Math.min(span, len);
  return makeLocation(read.start + 1, ((read.start + covered - 1) % len) + 1, "forward", len);
}

/** The feature a read is saved as, in the form the read is stored in (or `form`). */
export function readToFeature(read: LinkedRead, reference: string, form: "compact" | "full" = read.stored): Feature {
  const len = reference.length;
  const qualifiers = [
    { key: "label", value: `Seq: ${read.name}` },
    { key: "note", value: "Sequencing read linked by OpenGene" },
    { key: "opengene_type", value: READ_FEATURE_TYPE },
    { key: "opengene_name", value: read.name },
    { key: "opengene_date", value: read.date },
    { key: "opengene_strand", value: read.strand },
    ...(read.kind && read.kind !== "read" ? [{ key: "opengene_kind", value: read.kind }] : []),
    ...(read.reference ? [{ key: "opengene_reference", value: "true" }] : []),
    ...(form === "full"
      ? [
          { key: "opengene_read", value: read.read },
          { key: "opengene_cigar", value: formatCigar(refine(read, reference)) },
        ]
      : [
          { key: "opengene_cigar", value: encodeCompact(read, reference) },
          { key: "opengene_refcheck", value: read.staleCheck ?? referenceCheck(read, reference) },
        ]),
  ];
  return { kind: "misc_feature", location: readLocation(read, len), qualifiers, label: `Seq: ${read.name}`, strand: "forward" };
}

export function isReadFeature(f: Feature): boolean {
  return f.qualifiers.some((q) => q.key === "opengene_type" && q.value === READ_FEATURE_TYPE);
}

/** The read a feature holds, or null (with why) when it can't be used. */
function featureToRead(f: Feature, len: number, reference: string): { read: LinkedRead } | { problem: string } {
  const q = (key: string) => f.qualifiers.find((x) => x.key === key)?.value ?? "";
  const name = q("opengene_name") || f.label;
  const left = (why: string) => ({ problem: `Linked read "${name}" was left out: ${why}.` });
  const strand: Strand = q("opengene_strand") === "reverse" ? "reverse" : "forward";
  const segments = locationSegments(f.location, f.strand, len);
  const start = Math.max(0, Math.min(segments.length ? segments[0].start - 1 : 0, Math.max(len - 1, 0)));
  const cigarText = q("opengene_cigar").replace(/\s+/g, "");
  const bases = q("opengene_read").replace(/\s+/g, "").toUpperCase();
  const kind = READ_KINDS.find((k) => k.id === q("opengene_kind"))?.id;
  const base = {
    id: newReadId(),
    name,
    date: q("opengene_date"),
    strand,
    start,
    ...(kind && kind !== "read" ? { kind } : {}),
    ...(q("opengene_reference") === "true" ? { reference: true } : {}),
  };

  if (bases) {
    const cigar = parseCigar(cigarText);
    if (!cigar) return left("its alignment could not be read");
    if (readLength(cigar) !== bases.length) return left("its alignment does not match its bases");
    const read: LinkedRead = { ...base, stored: "full", read: bases, cigar };
    return { read: { ...read, cigar: refine(read, reference) } };
  }

  const got = decodeCompact(cigarText, start, strand, reference);
  if ("problem" in got) return left(got.problem);
  const read: LinkedRead = { ...base, stored: "compact", read: got.read, cigar: got.cigar };
  const saved = q("opengene_refcheck");
  const stale = got.unverified || (saved !== "" && saved !== referenceCheck(read, reference));
  return { read: stale ? { ...read, staleCheck: saved || "unverified" } : read };
}

/** A record read from a file, its linked reads taken out of the features and put on `reads`. */
export function splitReads(record: SeqRecord): SeqRecord {
  if (!record.features.some((f) => isReadFeature(f) || isDifferenceFeature(f))) return record;
  const len = record.sequence.length;
  const reads: LinkedRead[] = [];
  const warnings = [...(record.warnings ?? [])];
  for (const f of record.features.filter(isReadFeature)) {
    const got = featureToRead(f, len, record.sequence);
    if ("read" in got) reads.push(got.read);
    else warnings.push(got.problem);
  }
  return { ...record, features: record.features.filter((f) => !isReadFeature(f) && !isDifferenceFeature(f)), reads, warnings };
}

/** The record as it is saved: each linked read written back as its feature. */
export function mergeReads(record: SeqRecord): SeqRecord {
  const { reads, ...rest } = record;
  if (!reads?.length) return rest;
  const differ = differenceFeature(reads.find((r) => r.reference) ?? reads[0], record.sequence);
  const marked = reads.some((r) => r.reference) && differ ? [differ] : [];
  return { ...rest, features: [...record.features, ...reads.map((r) => readToFeature(r, record.sequence)), ...marked] };
}

// ------------------------------------------------------------------ the reference

/** The feature that marks every place the reference differs from the sequence, or null. */
export function differenceFeature(read: LinkedRead, reference: string): Feature | null {
  const len = reference.length;
  const segs: Segment[] = [];
  for (const d of readDifferences(read, reference)) {
    // An insertion is marked on the base after it.
    let from = d.start;
    let to = d.start + Math.max(d.length, 1);
    while (from < to) {
      const end = Math.min(to, len);
      segs.push({ start: from + 1, end });
      from = 0;
      to -= end;
      if (to <= 0) break;
    }
  }
  segs.sort((a, b) => a.start - b.start);
  const joined: Segment[] = [];
  for (const s of segs) {
    const last = joined[joined.length - 1];
    if (last && s.start <= last.end + 1) last.end = Math.max(last.end, s.end);
    else joined.push({ ...s });
  }
  if (!joined.length) return null;
  return {
    kind: "misc_feature",
    location: segmentsLocation(joined, "forward", len),
    qualifiers: [
      { key: "label", value: DIFFER_TYPE },
      { key: "opengene_type", value: DIFFER_TYPE },
      { key: "note", value: `Where the sequence differs from ${read.name}` },
    ],
    label: DIFFER_TYPE,
    strand: "forward",
  };
}

export function isDifferenceFeature(f: Feature): boolean {
  return f.qualifiers.some((q) => q.key === "opengene_type" && q.value === DIFFER_TYPE);
}

/** The stretches of the sequence that differ from the reference, 0-based and end-exclusive; none without one. */
export function differenceRanges(reads: LinkedRead[] | undefined, reference: string): { start: number; end: number }[] {
  const ref = reads?.find((r) => r.reference);
  const f = ref ? differenceFeature(ref, reference) : null;
  return f ? f.location.spans.map((s) => ({ start: s.start, end: s.end })) : [];
}

/** Roughly how many bytes the read adds to a saved GenBank file. */
export function savedSize(read: LinkedRead, reference: string, form: "compact" | "full" = read.stored): number {
  const feature = readToFeature(read, reference, form);
  const width = 58; // characters of a qualifier per line, after the 21 of indent
  let bytes = 21 + 15 + 1; // the key and location line
  for (const q of feature.qualifiers) {
    const text = `/${q.key}="${q.value ?? ""}"`;
    bytes += text.length + Math.ceil(text.length / width) * 22;
  }
  return bytes;
}

/** Whether writing the read compactly would take less room than in full. */
export function compactIsSmaller(read: LinkedRead, reference: string): boolean {
  return savedSize(read, reference, "compact") < savedSize(read, reference, "full");
}

/** The form a newly linked read is stored in: the user's choice, except that compact is skipped where it would be larger. */
export function chooseStored(read: LinkedRead, reference: string, setting: "compact" | "full"): "compact" | "full" {
  return setting === "compact" && compactIsSmaller(read, reference) ? "compact" : "full";
}

// ------------------------------------------------------------------ differences

/** One place the read differs from the sequence. */
export interface Difference {
  kind: "X" | "I" | "D";
  /** 0-based position on the sequence (an insertion sits just before it). */
  start: number;
  /** Bases of the sequence it covers (0 for an insertion). */
  length: number;
  /** For X and D: the sequence's bases there. */
  ref: string;
  /** For X and I: the read's bases there. */
  bases: string;
}

/** Every mismatch, insertion and deletion, in order along the sequence. */
export function readDifferences(read: LinkedRead, reference: string): Difference[] {
  const len = reference.length;
  if (!len) return [];
  const seq = aligned(read);
  const out: Difference[] = [];
  let r = 0;
  let p = read.start;
  for (const o of refine(read, reference)) {
    const at = p % len;
    if (o.op === "X") {
      let ref = "";
      for (let i = 0; i < o.len; i++) ref += reference[(p + i) % len];
      out.push({ kind: "X", start: at, length: o.len, ref, bases: seq.slice(r, r + o.len) });
    } else if (o.op === "I") out.push({ kind: "I", start: at, length: 0, ref: "", bases: seq.slice(r, r + o.len) });
    else if (o.op === "D") {
      let ref = "";
      for (let i = 0; i < o.len; i++) ref += reference[(p + i) % len];
      out.push({ kind: "D", start: at, length: o.len, ref, bases: "" });
    }
    if (consumesRead(o.op)) r += o.len;
    if (consumesRef(o.op)) p += o.len;
  }
  return out;
}
