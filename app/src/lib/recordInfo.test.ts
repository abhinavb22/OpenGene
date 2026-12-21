import { describe, expect, it } from "vitest";
import { withInfo, infoOf } from "./recordInfo";
import type { SeqRecord } from "../types";

const rec = (header: string | null): SeqRecord => ({
  name: "p1",
  definition: "old def",
  accession: "A1",
  molecule: "DNA",
  topology: "circular",
  sequence: "ACGT",
  features: [],
  primers: [],
  header,
});

describe("withInfo", () => {
  it("rewrites DEFINITION and ACCESSION in the kept header", () => {
    const r = withInfo(rec("DEFINITION  old def\n            more.\nACCESSION   A1\nKEYWORDS    ."), {
      ...infoOf(rec(null)),
      name: "my plasmid",
      definition: "new def",
      accession: "B2",
    });
    expect(r.name).toBe("my_plasmid");
    expect(r.header).toBe("DEFINITION  new def\nACCESSION   B2\nKEYWORDS    .");
  });
  it("leaves a missing header alone", () => {
    expect(withInfo(rec(null), { ...infoOf(rec(null)), definition: "" }).header).toBeNull();
  });
});
