import { describe, expect, it } from "vitest";
import { primersTsv, PRIMER_TSV_HEADER } from "./primerExport";
import type { LibraryPrimer } from "./workspaceFile";

const p = (name: string, sequence: string, bind: number): LibraryPrimer => ({
  name,
  sequence,
  start: 100,
  end: 100 + bind,
  strand: "forward",
  on: ["x"],
});

describe("primer export", () => {
  const annealing = "ATGGCTAGCTAGGATCAGTC";
  const withSite = p("F1", "GGATCC" + annealing, annealing.length);
  const plain = p("R1", annealing, annealing.length);

  it("writes a header and one row per primer", () => {
    const lines = primersTsv([withSite, plain], (x) => (x.name === "F1" ? "Cloning" : null), (x) =>
      x.name === "F1" ? { created: new Date(2026, 0, 2, 3, 4, 5).toISOString(), target: "pUC19" } : null,
    ).trim().split("\n");
    expect(lines[0].split("\t")).toEqual(PRIMER_TSV_HEADER);
    const f = lines[1].split("\t");
    expect(f.slice(0, 2)).toEqual(["Cloning", "F1"]);
    expect(f.slice(2, 5)).toEqual(["GGATCC", annealing, "GGATCC" + annealing]);
    expect(Number(f[5])).toBeGreaterThan(0);
    expect(Number(f[6])).toBeGreaterThan(0);
    expect(f.slice(7)).toEqual(["2026-01-02 03:04:05", "pUC19"]);
    const r = lines[2].split("\t");
    expect(r.slice(0, 3)).toEqual(["", "R1", ""]);
  });
});
