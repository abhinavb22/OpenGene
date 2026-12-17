import { beforeEach, describe, expect, it } from "vitest";
import {
  cachedNebTm,
  clearNebCache,
  DEFAULT_TM_SETTINGS,
  loadNebTm,
  NEB_PRODUCTS,
  nebKey,
  nebSequenceProblem,
  nebTmBatch,
  NebTmError,
  productLabel,
  type NebPair,
  type NebTm,
  type TmSettings,
} from "./nebTm";

const settings: TmSettings = { ...DEFAULT_TM_SETTINGS };

/** A stand-in for NEB: records the requests and answers in order. */
function fakeNeb(answer: (pair: (string | undefined)[], index: number) => NebTm) {
  const requests: { url: string; body: Record<string, unknown> }[] = [];
  const fetcher = async (url: string | URL | Request, init?: RequestInit) => {
    const body = JSON.parse(String(init?.body)) as { seqpairs: string[][] };
    requests.push({ url: String(url), body: body as unknown as Record<string, unknown> });
    return new Response(JSON.stringify({ success: true, data: body.seqpairs.map(answer) }), {
      status: 200,
      headers: { "content-type": "application/json" },
    });
  };
  return { requests, fetcher: fetcher as unknown as typeof fetch };
}

const tm = (value: number): NebTm => ({ tm1: value, tm1min: value, tm1max: value });

beforeEach(() => clearNebCache());

describe("what NEB will take", () => {
  it("accepts a normal primer", () => {
    expect(nebSequenceProblem("ATGTCTACCTCTGTTCCACAAGGTC")).toBeNull();
  });

  it("refuses sequences that are too short or too long", () => {
    expect(nebSequenceProblem("ACGTACG")).toMatch(/at least 8/);
    expect(nebSequenceProblem("AC".repeat(51))).toMatch(/at most 100/);
  });

  it("refuses letters that are not bases, and too much ambiguity", () => {
    expect(nebSequenceProblem("ACGTACGT?!")).toMatch(/DNA bases only/);
    expect(nebSequenceProblem("ACGTACGTNNNN")).toMatch(/ambiguous/);
    expect(nebSequenceProblem("ACGTACGTNNN")).toBeNull();
  });
});

describe("the product list", () => {
  it("holds NEB's codes, Q5 among them", () => {
    expect(NEB_PRODUCTS.length).toBeGreaterThan(40);
    expect(NEB_PRODUCTS.find((p) => p.code === "q5-0")?.name).toMatch(/Q5 High-Fidelity/);
    expect(productLabel("q5-0")).toMatch(/Q5 High-Fidelity/);
    expect(productLabel("custom")).toMatch(/Custom buffer/);
  });
});

describe("asking NEB", () => {
  it("sends the product, the concentration and the pairs", async () => {
    const neb = fakeNeb(() => tm(66));
    const answers = await nebTmBatch([{ seq1: "ACGTACGTACGT" }, { seq1: "ACGTACGTACGT", seq2: "TTTTGGGGAAAA" }], settings, neb.fetcher);
    expect(answers).toHaveLength(2);
    expect(neb.requests).toHaveLength(1);
    expect(neb.requests[0].url).toBe("https://tmapi.neb.com/tm/batch");
    expect(neb.requests[0].body).toMatchObject({ prodcode: "q5-0", conc: 0.5 });
    // A lone primer goes as a one-element pair; two go as a PCR.
    expect(neb.requests[0].body.seqpairs).toEqual([["ACGTACGTACGT"], ["ACGTACGTACGT", "TTTTGGGGAAAA"]]);
    // Nothing identifying goes with them.
    expect(JSON.stringify(neb.requests[0].body)).not.toMatch(/email/);
  });

  it("sends the salt only for a custom buffer", async () => {
    const plain = fakeNeb(() => tm(60));
    await nebTmBatch([{ seq1: "ACGTACGTACGT" }], settings, plain.fetcher);
    expect(plain.requests[0].body).not.toHaveProperty("monosalt");

    const custom = fakeNeb(() => tm(60));
    await nebTmBatch([{ seq1: "ACGTACGTACGT" }], { ...settings, product: "custom", monosalt: 200 }, custom.fetcher);
    expect(custom.requests[0].body).toMatchObject({ prodcode: "custom", monosalt: 200 });
  });

  it("explains itself when NEB refuses the request", async () => {
    const fetcher = (async () =>
      new Response(JSON.stringify({ success: false, data: {}, error: "Invalid request - seq1 shorter than 8 nt [ACGT]." }), {
        status: 400,
      })) as unknown as typeof fetch;
    await expect(nebTmBatch([{ seq1: "ACGT" }], settings, fetcher)).rejects.toThrow(NebTmError);
    await expect(nebTmBatch([{ seq1: "ACGT" }], settings, fetcher)).rejects.toThrow(/shorter than 8 nt/);
  });

  it("says so when it is rate limited, or cannot get there at all", async () => {
    const busy = (async () => new Response("", { status: 429 })) as unknown as typeof fetch;
    await expect(nebTmBatch([{ seq1: "ACGTACGTACGT" }], settings, busy)).rejects.toThrow(/busy/);

    const offline = (async () => {
      throw new TypeError("Failed to fetch");
    }) as unknown as typeof fetch;
    await expect(nebTmBatch([{ seq1: "ACGTACGTACGT" }], settings, offline)).rejects.toThrow(/Could not reach/);
  });
});

describe("the cache", () => {
  const pair: NebPair = { seq1: "ACGTACGTACGT" };

  it("asks once, then answers from memory", async () => {
    const neb = fakeNeb(() => tm(64));
    await loadNebTm([pair], settings, neb.fetcher);
    expect(cachedNebTm(pair, settings)).toEqual(tm(64));
    await loadNebTm([pair], settings, neb.fetcher);
    expect(neb.requests).toHaveLength(1);
  });

  it("asks again when the product or the concentration changes", async () => {
    const neb = fakeNeb(() => tm(64));
    await loadNebTm([pair], settings, neb.fetcher);
    await loadNebTm([pair], { ...settings, product: "taq-0" }, neb.fetcher);
    await loadNebTm([pair], { ...settings, conc: 0.25 }, neb.fetcher);
    expect(neb.requests).toHaveLength(3);
    expect(nebKey(pair, settings)).not.toBe(nebKey(pair, { ...settings, conc: 0.25 }));
  });

  it("only asks for what it does not have, and shares one request between callers", async () => {
    const neb = fakeNeb((p) => tm(p[0]!.length));
    await loadNebTm([pair], settings, neb.fetcher);
    const second: NebPair = { seq1: "TTTTGGGGAAAACCCC" };
    await Promise.all([loadNebTm([pair, second], settings, neb.fetcher), loadNebTm([second], settings, neb.fetcher)]);
    expect(neb.requests).toHaveLength(2);
    expect(neb.requests[1].body.seqpairs).toEqual([[second.seq1]]);
    expect(cachedNebTm(second, settings)).toEqual(tm(16));
  });

  it("keeps nothing when the request fails", async () => {
    const fetcher = (async () => new Response(JSON.stringify({ success: false, error: "no" }), { status: 400 })) as unknown as typeof fetch;
    await expect(loadNebTm([pair], settings, fetcher)).rejects.toThrow(NebTmError);
    expect(cachedNebTm(pair, settings)).toBeUndefined();
  });
});
