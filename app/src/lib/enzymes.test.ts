import { describe, expect, it } from "vitest";
import sample from "../../dev-fixtures/sample_1.json";
import reference from "./__fixtures__/biopython_cuts.json";
import { ENZYME_COUNTS, enzymeGroups, findSites, siteDiagram, sitesToShow, type CutSite } from "./enzymes";
import type { SeqRecord, Topology } from "../types";

const record = sample as unknown as SeqRecord;
const seq = record.sequence;

/**
 * Biopython reports each cut as the 1-based position of the base after it.
 * Its search also reports only one strand where a site matches both strands
 * at the same place (possible for a few degenerate, non-palindromic sites,
 * e.g. CCGG for CCDG); OpenGene keeps both, so they are left out here.
 */
function cutsByEnzyme(topology: Topology): Record<string, number[]> {
  const out: Record<string, number[]> = {};
  for (const [group, all] of findSites(seq, topology, enzymeGroups("all"))) {
    if (group.fst5 == null) continue;
    const forward = new Set(all.filter((s) => s.strand === 1).map((s) => s.start));
    const sites = all.filter((s) => s.strand === 1 || !forward.has(s.start));
    const positions = [...new Set(sites.flatMap((s: CutSite) => s.cuts.map((c) => c.top + 1)))].sort((a, b) => a - b);
    for (const name of group.names) out[name] = positions;
  }
  return out;
}

describe("restriction sites", () => {
  it("has every REBASE enzyme Biopython ships, and the commercial ones", () => {
    expect(ENZYME_COUNTS).toEqual({ commercial: 623, all: 1088 });
  });

  for (const topology of ["circular", "linear"] as const) {
    it(`cuts exactly where Biopython does (${topology}, all 1,088 enzymes)`, () => {
      const ours = cutsByEnzyme(topology);
      const theirs = (reference as Record<string, Record<string, number[]>>)[topology];
      // Biopython wraps a cut after the last base to the first position.
      const norm = (ps: number[]) => [...new Set(ps.map((p) => ((p - 1) % seq.length) + 1))].sort((a, b) => a - b);
      const mismatches = Object.keys({ ...ours, ...theirs }).filter(
        (name) => JSON.stringify(norm(ours[name] ?? [])) !== JSON.stringify(norm(theirs[name] ?? [])),
      );
      expect(mismatches).toEqual([]);
      expect(Object.keys(theirs).length).toBeGreaterThan(500);
    });
  }

  it("finds both strands where a degenerate site matches both at one place (MspJI)", () => {
    const msp = enzymeGroups("all").filter((g) => g.names.includes("MspJI"));
    const sites = findSites("TTTTTTTTTTTTTTTTTTCGCGTTTTTTTTTTTTTTTTTT", "linear", msp).get(msp[0])!;
    expect(sites.filter((s) => s.start === 18).map((s) => s.strand).sort()).toEqual([-1, 1]);
  });

  it("draws the cuts on the site as it lies on the top strand", () => {
    const only = (name: string, text: string) => {
      const group = enzymeGroups("all").filter((g) => g.names.includes(name));
      return siteDiagram(findSites(text, "linear", group).get(group[0])![0]);
    };
    expect(only("SpeI", "TTTTTACTAGTTTTTT")).toEqual({ bases: "ACTAGT", cuts: [{ top: 1, bottom: 5 }] });
    // BsaI, GGTCTC(1/5), read on each strand.
    expect(only("BsaI", "TTTTTTTTGGTCTCTTTTTTTT")).toEqual({ bases: "GGTCTCNNNNN", cuts: [{ top: 7, bottom: 11 }] });
    expect(only("BsaI", "TTTTTTTTGAGACCTTTTTTTT")).toEqual({ bases: "NNNNNGAGACC", cuts: [{ top: 0, bottom: 4 }] });
  });

  it("shows 45 unique commercial sites on the sample, merging same-site, same-cut enzymes", () => {
    // 42 cut once; AloI, BcgI and FalI have one site but cut on both sides of it.
    const unique = sitesToShow(seq, "circular", { set: "commercial", maxCuts: 1 });
    expect(unique).toHaveLength(45);
    expect(unique.filter((s) => s.cuts.length === 2).map((s) => s.group.names[0]).sort()).toEqual(["AloI", "BcgI", "FalI"]);
    const ecoRV = unique.find((s) => s.group.names.includes("EcoRV"))!;
    expect(ecoRV.group.names[0]).toBe("EcoRV"); // the better-known name first
    expect(ecoRV.group.names).toContain("Eco32I");
    // KpnI and Acc65I share a site but cut differently: kept apart.
    const kpn = enzymeGroups("commercial").find((g) => g.names.includes("KpnI"))!;
    expect(kpn.names).not.toContain("Acc65I");
  });

  it("allowing more cuts shows more enzymes", () => {
    const one = sitesToShow(seq, "circular", { set: "commercial", maxCuts: 1 }).length;
    const two = sitesToShow(seq, "circular", { set: "commercial", maxCuts: 2 });
    expect(two.length).toBeGreaterThan(one);
    const all = sitesToShow(seq, "circular", { set: "all", maxCuts: 1 }).length;
    expect(all).toBeGreaterThan(one);
  });

  it("finds a site across the origin of a circular sequence only", () => {
    const s = "AATTCAAAAAAAAAAAAAAAAAAAAAAAAG"; // GAATTC split over the origin
    const eco = enzymeGroups("commercial").filter((g) => g.names.includes("EcoRI"));
    const circular = findSites(s, "circular", eco).get(eco[0])!;
    expect(circular).toHaveLength(1);
    expect(circular[0]).toMatchObject({ start: s.length - 1, end: s.length + 5, cuts: [{ top: 0, bottom: 4 }] });
    expect(findSites(s, "linear", eco).size).toBe(0);
  });

  it("mirrors the cuts of a site read on the bottom strand (BsaI)", () => {
    const bsa = enzymeGroups("commercial").filter((g) => g.names.includes("BsaI"));
    const s = "TTTTTTTTTT" + "GAGACC" + "TTTTTTTTTT"; // GGTCTC on the bottom strand
    const [site] = findSites(s, "linear", bsa).get(bsa[0])!;
    expect(site.strand).toBe(-1);
    // GGTCTC(1/5): read right to left, it cuts 1 and 5 bases before the site.
    expect(site.cuts).toEqual([{ top: 5, bottom: 9 }]);
  });
});
