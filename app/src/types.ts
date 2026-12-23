// Mirrors the Rust types in crates/opengene-core/src/model.rs (serialised as
// camelCase). Coordinates are 0-based and end-exclusive.

import type { LinkedRead } from "./lib/reads";

export type Topology = "linear" | "circular";
export type Strand = "forward" | "reverse";

export interface Span {
  start: number;
  end: number;
  strand: Strand;
  partialStart: boolean;
  partialEnd: boolean;
}

export interface Location {
  spans: Span[];
  raw: string;
}

export interface Qualifier {
  key: string;
  value: string | null;
}

export interface Feature {
  kind: string;
  location: Location;
  qualifiers: Qualifier[];
  label: string;
  strand: Strand;
  /** Display colour chosen by the user (interface only, not read from files yet). */
  color?: string;
  /** For a CDS: show its translation even when "all CDS translations" is off. */
  showTranslation?: boolean;
}

/**
 * An oligo that anneals to the sequence. Bases at its 5′ end need not be in
 * the sequence (a tail: a restriction site, an overlap, a tag…); only its 3′
 * end anneals, and that is what `start`/`end` cover.
 */
export interface Primer {
  name: string;
  /** The whole primer, 5′→3′, upper case. */
  sequence: string;
  /** Where it anneals on the top strand; `end` may run past the length on a circular sequence. */
  start: number;
  end: number;
  strand: Strand;
  /** Other qualifiers read from the file, kept when saving. */
  qualifiers?: Qualifier[];
}

export interface SeqRecord {
  name: string;
  definition: string | null;
  accession: string | null;
  molecule: string | null;
  topology: Topology;
  sequence: string;
  features: Feature[];
  primers: Primer[];
  /** The file's header lines (DEFINITION, COMMENT, …), kept so saving preserves them. */
  header?: string | null;
  warnings?: string[];
  /**
   * The ends of a fragment cut out of something else, which a ligation uses.
   * Only in the app: GenBank has nowhere to write them, so saving drops them.
   */
  ends?: { left: FragmentEnd; right: FragmentEnd };
  /**
   * The chromatogram this record came from, when it was read from a Sanger
   * trace file (.ab1).
   */
  trace?: Trace | null;
  /**
   * Traces put on this sequence, each with where it was found to sit. Only
   * in the app: a GenBank file has nowhere to keep a chromatogram, so saving
   * writes the feature that marks the read and drops the trace itself.
   */
  traces?: AlignedTrace[];
  /**
   * Sequencing reads linked to this sequence. In a GenBank file each is a
   * `misc_feature` marked `/opengene_type="seqres"`; the app takes them out
   * of `features` when a file is opened and puts them back when it is saved.
   */
  reads?: LinkedRead[];
}

/** One reading per sample point for each of the four dyes. */
export interface Channels {
  a: number[];
  c: number[];
  g: number[];
  t: number[];
}

/** One Sanger read: the bases the machine called, and the peaks behind them. */
export interface Trace {
  name: string;
  /** The called bases, upper case; `N` where the machine could not tell. */
  sequence: string;
  /** A phred score per base: 20 means a 1-in-100 chance of being wrong. */
  quality: number[];
  /** Where each base sits in the channel data. */
  peaks: number[];
  channels: Channels;
  machine?: string | null;
  run?: string | null;
}

export type OpKind = "match" | "insert" | "delete";

/** A run of the alignment: bases against bases, or a gap on one side. */
export interface Op {
  kind: OpKind;
  len: number;
}

/** Where a read was found to sit on a sequence. See crates/opengene-core/src/align.rs. */
export interface Alignment {
  start: number;
  /** May run past the length on a circular sequence: the read crosses the origin. */
  end: number;
  /** `reverse` means the read came off the bottom strand and is used reverse complemented. */
  strand: Strand;
  /** The part of the read that aligned, in the direction it aligned. */
  readStart: number;
  readEnd: number;
  matches: number;
  mismatches: number;
  gaps: number;
  score: number;
  ops: Op[];
}

/** A trace placed on a sequence. */
export interface AlignedTrace {
  /** Stable key for lists and selections. */
  id: string;
  trace: Trace;
  alignment: Alignment;
  /** The file it was read from, where it came from one. */
  path?: string | null;
}

/** One end of a cut fragment. See lib/digest.ts. */
export interface FragmentEnd {
  kind: "blunt" | "5" | "3";
  /** The overhang, 5′→3′ along the top strand; empty for a blunt end. */
  top: string;
  enzyme: string | null;
}

/**
 * Where a sequence in a project space came from. A source was brought in (opened,
 * fetched, pasted); a generated one was made here by a step or a dialog; a
 * final one is what a workflow ends in. Only sources start a workflow.
 */
export type SeqRole = "source" | "generated" | "final";

export interface OpenedFile {
  path: string;
  fileName: string;
  record: SeqRecord;
  recordCount: number;
}

/**
 * A selection between base boundaries 0…length. `start === end` is a caret.
 * On a circular sequence `start > end` means the selection wraps past the
 * origin: start…length, then 0…end.
 */
export interface Selection {
  start: number;
  end: number;
}
