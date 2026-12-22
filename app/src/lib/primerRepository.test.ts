import { describe, expect, it } from "vitest";
import { addToRepository, parseRepository, repositoryEntry } from "./primerRepository";

const primer = { name: "F1", sequence: "ATGGCTAGCTAGGATCAGTC", start: 5, end: 25, strand: "forward" as const };

describe("primer repository", () => {
  it("records the target and time of a new primer", () => {
    const at = new Date("2026-01-02T03:04:05Z");
    const [e] = addToRepository([], primer, "pUC19", at);
    expect(e).toMatchObject({ name: "F1", target: "pUC19", created: at.toISOString() });
  });

  it("keeps the first record when the same primer is added again", () => {
    const first = addToRepository([], primer, "pUC19", new Date("2026-01-01T00:00:00Z"));
    expect(addToRepository(first, primer, "other", new Date())).toBe(first);
    expect(repositoryEntry(first, primer)?.target).toBe("pUC19");
  });

  it("reads a saved list and shrugs off garbage", () => {
    const saved = JSON.stringify(addToRepository([], primer, "pUC19"));
    expect(parseRepository(saved)).toHaveLength(1);
    expect(parseRepository("nonsense")).toEqual([]);
    expect(parseRepository(null)).toEqual([]);
  });
});
