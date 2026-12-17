// Restriction enzymes (REBASE data, see scripts/build_enzymes.py) and
// where they cut a sequence.

import rebase from "../data/rebase.json";
import type { Topology } from "../types";
import { reverseComplement } from "./seq";

type Row = [string, string, number | null, number | null, number | null, number | null, string];

export const SUPPLIERS: Record<string, string> = rebase.suppliers;
export const REBASE_SOURCE: string = rebase.source;

/**
 * Enzymes that recognise the same site and cut it the same way, shown under
 * one name. `names` is in order of preference (most suppliers first).
 */
export interface EnzymeGroup {
  names: string[];
  site: string;
  size: number;
  fst5: number | null;
  fst3: number | null;
  scd5: number | null;
  scd3: number | null;
  /** Supplier codes of any member. */
  suppliers: string;
  palindromic: boolean;
}

export type EnzymeSet = "commercial" | "all";

const IUPAC: Record<string, string> = {
  A: "A", C: "C", G: "G", T: "T",
  R: "[AGR]", Y: "[CTY]", S: "[GCS]", W: "[ATW]", K: "[GTK]", M: "[ACM]",
  B: "[CGTB]", D: "[AGTD]", H: "[ACTH]", V: "[ACGV]", N: ".",
};

function pattern(site: string): string {
  return site.split("").map((c) => IUPAC[c] ?? c).join("");
}

const rows = rebase.enzymes as Row[];

function buildGroups(set: EnzymeSet): EnzymeGroup[] {
  const byKey = new Map<string, { group: EnzymeGroup; members: { name: string; suppliers: string }[] }>();
  for (const [name, site, fst5, fst3, scd5, scd3, suppliers] of rows) {
    if (set === "commercial" && !suppliers) continue;
    const key = [site, fst5, fst3, scd5, scd3].join("|");
    let entry = byKey.get(key);
    if (!entry) {
      entry = {
        group: { names: [], site, size: site.length, fst5, fst3, scd5, scd3, suppliers: "", palindromic: reverseComplement(site) === site },
        members: [],
      };
      byKey.set(key, entry);
    }
    entry.members.push({ name, suppliers });
  }
  return [...byKey.values()].map(({ group, members }) => {
    members.sort((a, b) => b.suppliers.length - a.suppliers.length || a.name.localeCompare(b.name));
    group.names = members.map((m) => m.name);
    group.suppliers = [...new Set(members.flatMap((m) => m.suppliers.split("")))].sort().join("");
    return group;
  });
}

const groupCache = new Map<EnzymeSet, EnzymeGroup[]>();
export function enzymeGroups(set: EnzymeSet): EnzymeGroup[] {
  let groups = groupCache.get(set);
  if (!groups) groupCache.set(set, (groups = buildGroups(set)));
  return groups;
}

/** How many enzymes each set holds (not merged). */
export const ENZYME_COUNTS = {
  commercial: rows.filter((r) => r[6]).length,
  all: rows.length,
};

/** One place an enzyme recognises. Positions are 0-based on the top strand. */
export interface CutSite {
  group: EnzymeGroup;
  /** 1: site read on the top strand; -1: on the bottom strand. */
  strand: 1 | -1;
  /** First base of the recognition site (on the top strand). */
  start: number;
  /** End of the site, exclusive; may exceed the length for a site across the origin. */
  end: number;
  /**
   * Where it cuts, as boundaries between bases (0…length-1; a cut after the
   * last base of a circular sequence is 0). One entry per cut; enzymes that
   * cut on both sides of their site have two. Empty when not known.
   */
  cuts: { top: number; bottom: number }[];
}

function wrap(boundary: number, seqLen: number): number {
  return ((boundary % seqLen) + seqLen) % seqLen;
}

/** Cut boundaries for a site at `start`, before wrapping. */
function cutsAt(g: EnzymeGroup, start: number, strand: 1 | -1): { top: number; bottom: number }[] {
  const pairs: [number | null, number | null][] = [
    [g.fst5, g.fst3],
    [g.scd5, g.scd3],
  ];
  const cuts: { top: number; bottom: number }[] = [];
  for (const [c5, c3] of pairs) {
    if (c5 == null || c3 == null) continue;
    if (strand === 1) cuts.push({ top: start + c5, bottom: start + g.size + c3 });
    // Read on the bottom strand: the same cuts, mirrored.
    else cuts.push({ top: start - c3, bottom: start + g.size - c5 });
  }
  return cuts;
}

/** Every site of every enzyme in `groups`. */
export function findSites(sequence: string, topology: Topology, groups: EnzymeGroup[]): Map<EnzymeGroup, CutSite[]> {
  const seq = sequence.toUpperCase();
  const seqLen = seq.length;
  const result = new Map<EnzymeGroup, CutSite[]>();
  const circular = topology === "circular";
  for (const g of groups) {
    if (g.size > seqLen) continue;
    // For a circular sequence, also look across the origin.
    const text = circular ? seq + seq.slice(0, g.size - 1) : seq;
    const sites: CutSite[] = [];
    const scan = (site: string, strand: 1 | -1) => {
      const re = new RegExp(`(?=${pattern(site)})`, "g");
      for (let m = re.exec(text); m; m = re.exec(text)) {
        const start = m.index;
        re.lastIndex = start + 1;
        if (start >= seqLen) break;
        const raw = cutsAt(g, start, strand);
        // On a linear sequence a cut beyond either end does not happen.
        if (!circular && raw.some((c) => c.top <= 0 || c.top >= seqLen || c.bottom <= 0 || c.bottom >= seqLen)) continue;
        sites.push({
          group: g,
          strand,
          start,
          end: start + g.size,
          cuts: raw.map((c) => ({ top: wrap(c.top, seqLen), bottom: wrap(c.bottom, seqLen) })),
        });
      }
    };
    scan(g.site, 1);
    if (!g.palindromic) scan(reverseComplement(g.site), -1);
    if (sites.length) result.set(g, sites.sort((a, b) => a.start - b.start));
  }
  return result;
}

export interface EnzymeOptions {
  set: EnzymeSet;
  /** Show enzymes that cut at most this many times (1: unique sites). */
  maxCuts: number;
}

let cache: { sequence: string; topology: Topology; set: EnzymeSet; sites: Map<EnzymeGroup, CutSite[]> } | null = null;

/** Sites of the enzymes that cut between 1 and maxCuts times, in sequence order. */
export function sitesToShow(sequence: string, topology: Topology, opts: EnzymeOptions): CutSite[] {
  if (!cache || cache.sequence !== sequence || cache.topology !== topology || cache.set !== opts.set) {
    cache = { sequence, topology, set: opts.set, sites: findSites(sequence, topology, enzymeGroups(opts.set)) };
  }
  const shown: CutSite[] = [];
  for (const sites of cache.sites.values()) if (sites.length <= opts.maxCuts) shown.push(...sites);
  return shown.sort((a, b) => cutPosition(a) - cutPosition(b) || a.group.names[0].localeCompare(b.group.names[0]));
}

/** Where to draw a site: its top-strand cut, or the site's start when the cut is unknown. */
export function cutPosition(site: CutSite): number {
  return site.cuts.length ? site.cuts[0].top : site.start;
}

/** The enzyme's name as shown, and how many sites it has here (for tooltips). */
export function siteDescription(site: CutSite, seqLen: number): string {
  const g = site.group;
  const lines = [`${g.names[0]} · ${g.site}`];
  if (site.cuts.length) lines.push(`Cuts after ${site.cuts.map((c) => (c.top === 0 ? seqLen : c.top)).join(" and ")}`);
  else lines.push("Cut position not known");
  if (g.names.length > 1) lines.push(`Same site and cut: ${g.names.slice(1, 8).join(", ")}${g.names.length > 8 ? "…" : ""}`);
  const sellers = g.suppliers.split("").filter(Boolean).map((c) => SUPPLIERS[c] ?? c);
  lines.push(sellers.length ? `Sold by ${sellers.slice(0, 4).join(", ")}${sellers.length > 4 ? ` and ${sellers.length - 4} more` : ""}` : "Not sold commercially");
  return lines.join("\n");
}
