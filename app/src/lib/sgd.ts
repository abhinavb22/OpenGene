// Reading what a sequence database sends back.
//
// The app asks SGD (the Saccharomyces Genome Database) for a locus by gene
// name, systematic name or SGDID, and then for its sequences. SGD answers
// with a lot of JSON — references, phenotypes, every strain it holds — and
// this picks out the few things worth showing and keeping: what the gene is,
// and the four sequences a person usually wants.
//
// Nothing here touches the network. The desktop shell fetches the text (so
// that only the databases it knows can be reached at all) and hands it over.

import { tidyName } from "./seq";

/** The databases the Import dialog offers. One, for now. */
export const DATABASES = [{ id: "sgd", name: "SGD", about: "Saccharomyces Genome Database — budding yeast" }] as const;

export type DatabaseId = (typeof DATABASES)[number]["id"];

/** What can be fetched for a gene, and what SGD calls each one. */
export type SeqKind = "flank" | "genomic" | "cds" | "protein";

export interface KindInfo {
  id: SeqKind;
  label: string;
  /** What SGD calls it in its answer. */
  key: string;
  note: string;
  protein: boolean;
  /** What goes on the end of the file's name. */
  suffix: string;
}

export const KINDS: KindInfo[] = [
  {
    id: "flank",
    label: "Genomic DNA ± 1 kb",
    key: "1kb",
    note: "The gene with a kilobase either side: promoter, terminator, and room for primers.",
    protein: false,
    suffix: "1kb",
  },
  {
    id: "genomic",
    label: "Genomic DNA",
    key: "genomic_dna",
    note: "The gene as it sits on the chromosome, introns and all, and nothing more.",
    protein: false,
    suffix: "genomic",
  },
  {
    id: "cds",
    label: "Coding sequence",
    key: "coding_dna",
    note: "What is translated: the exons, spliced together.",
    protein: false,
    suffix: "cds",
  },
  {
    id: "protein",
    label: "Protein",
    key: "protein",
    note: "The amino acids the gene codes for.",
    protein: true,
    suffix: "protein",
  },
];

/** What the dialog starts with ticked. */
export const DEFAULT_KINDS: SeqKind[] = ["flank"];

export const kindInfo = (id: SeqKind): KindInfo => KINDS.find((k) => k.id === id)!;

export interface Locus {
  /** The gene name, where it has one: ACT1. */
  name: string;
  /** The systematic name: YFL039C. */
  systematic: string;
  /** The database's own id: S000001855. */
  id: string;
  /** ORF, tRNA gene, and so on. */
  kind: string;
  /** Verified, Uncharacterized, Dubious. */
  qualifier: string | null;
  description: string | null;
  aliases: string[];
}

export interface Entry {
  kind: SeqKind;
  residues: string;
  length: number;
  /** Where it sits, for DNA that came off a chromosome. */
  chromosome: string | null;
  start: number | null;
  end: number | null;
  strand: "forward" | "reverse" | null;
  strain: string;
}

export interface Found {
  database: DatabaseId;
  locus: Locus;
  entries: Entry[];
}

type Json = Record<string, unknown>;

const text = (value: unknown): string | null => (typeof value === "string" && value.trim() ? value.trim() : null);
const obj = (value: unknown): Json => (value && typeof value === "object" ? (value as Json) : {});
const list = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);

/** What SGD says about the gene itself. */
export function parseLocus(json: unknown): Locus {
  const data = obj(json);
  const systematic = text(data.format_name) ?? "";
  const name = text(data.gene_name) ?? text(data.display_name) ?? systematic;
  const id = text(data.sgdid) ?? "";
  if (!systematic && !id) throw new Error("That answer does not look like a gene.");
  return {
    name,
    systematic,
    id,
    kind: text(data.locus_type) ?? "gene",
    qualifier: text(data.qualifier),
    description: text(data.description) ?? text(data.headline),
    aliases: list(data.aliases)
      .map((a) => text(obj(a).display_name))
      .filter((a): a is string => !!a && a !== name),
  };
}

/**
 * The reference strain's copy of each sequence. SGD holds dozens of strains;
 * the one marked Reference is what a person means by "the" sequence, and
 * S288C is that strain for yeast.
 */
function reference(entries: unknown[]): Json | null {
  const strain = (entry: unknown) => obj(obj(entry).strain);
  const marked = entries.find((e) => text(strain(e).status) === "Reference");
  const named = entries.find((e) => text(strain(e).display_name) === "S288C");
  const first = entries[0];
  const found = marked ?? named ?? first;
  return found ? obj(found) : null;
}

/** The sequences themselves, one of each kind the gene has. */
export function parseSequences(json: unknown): Entry[] {
  const data = obj(json);
  const out: Entry[] = [];
  for (const kind of KINDS) {
    const entry = reference(list(data[kind.key]));
    if (!entry) continue;
    const residues = (text(entry.residues) ?? "").replace(/\s+/g, "");
    if (!residues) continue;
    const strand = text(entry.strand);
    out.push({
      kind: kind.id,
      residues,
      length: residues.length,
      chromosome: text(obj(entry.contig).display_name),
      start: typeof entry.start === "number" ? entry.start : null,
      end: typeof entry.end === "number" ? entry.end : null,
      strand: strand === "-" ? "reverse" : strand === "+" ? "forward" : null,
      strain: text(obj(entry.strain).display_name) ?? "reference strain",
    });
  }
  return out;
}

/** Where a piece of DNA came from, in words: "Chromosome VI 53,260–54,696, reverse". */
export function placeText(entry: Entry): string | null {
  if (!entry.chromosome || entry.start === null || entry.end === null) return null;
  const where = `${entry.chromosome} ${entry.start.toLocaleString("en-US")}–${entry.end.toLocaleString("en-US")}`;
  return entry.strand ? `${where}, ${entry.strand}` : where;
}

/** How much of what: "3,437 bp" or "375 aa". */
export function sizeText(entry: Entry): string {
  return `${entry.length.toLocaleString("en-US")} ${kindInfo(entry.kind).protein ? "aa" : "bp"}`;
}

/** The day it was fetched, as 2026-12-16. */
export function dayText(when = new Date()): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${when.getFullYear()}-${pad(when.getMonth() + 1)}-${pad(when.getDate())}`;
}

/**
 * The one line that opens a FASTA file: what the sequence is, in the order a
 * person reads it, each part divided by a bar. The first word is the name the
 * app will give the sequence, so the systematic name goes first, and the day
 * it was fetched goes last — the database changes, the file does not.
 */
export function fastaHeader(locus: Locus, entry: Entry, when = new Date()): string {
  return `>${[
    locus.systematic || locus.name,
    locus.name && locus.name !== locus.systematic ? locus.name : null,
    `SGDID:${locus.id}`,
    kindInfo(entry.kind).label,
    placeText(entry),
    sizeText(entry),
    entry.strain,
    dayText(when),
  ]
    .filter(Boolean)
    .join(" | ")}`;
}

/** The sequence as a FASTA file, sixty letters to a line. */
export function fastaText(locus: Locus, entry: Entry, when = new Date()): string {
  const lines = [fastaHeader(locus, entry, when)];
  for (let at = 0; at < entry.residues.length; at += 60) lines.push(entry.residues.slice(at, at + 60));
  return `${lines.join("\n")}\n`;
}

/** What to call the file: ACT1_YFL039C_1kb.fasta. */
export function downloadName(locus: Locus, entry: Entry): string {
  const stem = [locus.name, locus.systematic]
    .filter((p, i, all) => p && all.indexOf(p) === i)
    .map(tidyName)
    .join("_");
  return `${stem || tidyName(locus.id) || "sequence"}_${kindInfo(entry.kind).suffix}.fasta`;
}
