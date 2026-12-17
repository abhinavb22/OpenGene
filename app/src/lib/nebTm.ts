// Melting temperatures from NEB's Tm Calculator (https://tmapi.neb.com/).
//
// NEB's numbers are per product: each polymerase and buffer has its own salt
// conditions and its own rule for the annealing temperature, so the same
// primer has a different Tm for Q5 than for Taq. OpenGene's own nearest
// neighbour calculation in primers.ts stays as the offline answer.
//
// Primer sequences are sent to NEB's public service when a product is chosen.
// Nothing else goes with them: no name, no file, no e-mail address.

import nebProducts from "../data/nebProducts.json";

export const NEB_API = "https://tmapi.neb.com";
export const NEB_TM_CALCULATOR = "https://tmcalculator.neb.com/";

export interface NebProduct {
  /** The API's `prodcode`, e.g. "q5-0". */
  code: string;
  name: string;
  /** NEB catalog number, or "na" for the buffer-only entries. */
  catalog: string;
}

export const NEB_PRODUCTS: NebProduct[] = nebProducts.products;
export const NEB_PRODUCTS_SOURCE: string = nebProducts.source;

/** Q5 High-Fidelity: NEB's own default, and the usual choice for cloning. */
export const DEFAULT_PRODUCT = "q5-0";
/** Primer concentration in µM (0.5 µM = 500 nM), NEB's default. */
export const DEFAULT_CONC = 0.5;
/** Total monovalent Na⁺ in mM, used only by the "custom" product. */
export const DEFAULT_MONOSALT = 50;

/** How Tm is worked out: here, or by NEB for a given product. */
export interface TmSettings {
  method: "builtin" | "neb";
  product: string;
  conc: number;
  monosalt: number;
}

export const DEFAULT_TM_SETTINGS: TmSettings = {
  method: "neb",
  product: DEFAULT_PRODUCT,
  conc: DEFAULT_CONC,
  monosalt: DEFAULT_MONOSALT,
};

/** A product's name as it should read in a menu. */
export function productLabel(code: string): string {
  if (code === "custom") return "Custom buffer (set Na⁺)";
  if (code === "default") return "Plain 50 mM Na⁺ buffer";
  return NEB_PRODUCTS.find((p) => p.code === code)?.name ?? code;
}

// ------------------------------------------------------------- what it takes

const NEB_BASES = /^[ACGTURYSWMKBDHVN]+$/;
const AMBIGUOUS = /[RYSWMKBDHVN]/g;
export const NEB_MIN_LENGTH = 8;
export const NEB_MAX_LENGTH = 100;
const NEB_MAX_AMBIGUOUS = 3;

/**
 * Why NEB would refuse this sequence, or null when it will take it. Checking
 * here keeps hopeless requests off their service.
 */
export function nebSequenceProblem(sequence: string): string | null {
  const seq = sequence.toUpperCase();
  if (!NEB_BASES.test(seq)) return "NEB's calculator takes DNA bases only.";
  if (seq.length < NEB_MIN_LENGTH) return `NEB's calculator needs at least ${NEB_MIN_LENGTH} bases.`;
  if (seq.length > NEB_MAX_LENGTH) return `NEB's calculator takes at most ${NEB_MAX_LENGTH} bases.`;
  if ((seq.match(AMBIGUOUS) ?? []).length > NEB_MAX_AMBIGUOUS) {
    return `NEB's calculator takes at most ${NEB_MAX_AMBIGUOUS} ambiguous bases.`;
  }
  return null;
}

// ---------------------------------------------------------------- the call

/** One primer, or a pair, to ask about. */
export interface NebPair {
  seq1: string;
  /** The other primer of a PCR, which is what makes NEB return `ta`. */
  seq2?: string;
}

/** What NEB sends back for one primer or pair. Temperatures are °C. */
export interface NebTm {
  tm1: number;
  /** Lowest and highest Tm, which differ only for an ambiguous primer. */
  tm1min: number;
  tm1max: number;
  tm2?: number;
  tm2min?: number;
  tm2max?: number;
  /** Recommended annealing temperature; only for a pair. */
  ta?: number;
}

/** The key a pair's answer is cached and looked up under. */
export function nebKey(pair: NebPair, settings: TmSettings): string {
  const salt = settings.product === "custom" ? settings.monosalt : "";
  return [settings.product, settings.conc, salt, pair.seq1.toUpperCase(), (pair.seq2 ?? "").toUpperCase()].join("|");
}

export class NebTmError extends Error {}

/** NEB asks for at most 5,000 pairs a request; stay well under it. */
const CHUNK = 500;

type Fetcher = typeof fetch;

/**
 * Tm for every pair, in the order given, from NEB's batch endpoint. Throws a
 * NebTmError with something worth showing when the service says no.
 */
export async function nebTmBatch(pairs: NebPair[], settings: TmSettings, fetcher: Fetcher = fetch): Promise<NebTm[]> {
  const results: NebTm[] = [];
  for (let i = 0; i < pairs.length; i += CHUNK) {
    const chunk = pairs.slice(i, i + CHUNK);
    const body: Record<string, unknown> = {
      prodcode: settings.product,
      conc: settings.conc,
      seqpairs: chunk.map((p) => (p.seq2 ? [p.seq1, p.seq2] : [p.seq1])),
    };
    if (settings.product === "custom") body.monosalt = settings.monosalt;

    let response: Response;
    try {
      response = await fetcher(`${NEB_API}/tm/batch`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      });
    } catch {
      throw new NebTmError("Could not reach NEB's Tm calculator. Check the network, or switch Tm back to OpenGene's own.");
    }
    if (response.status === 429) throw new NebTmError("NEB's Tm calculator is busy right now. It will try again in a moment.");
    let json: { success?: boolean; data?: NebTm[]; error?: string };
    try {
      json = await response.json();
    } catch {
      throw new NebTmError(`NEB's Tm calculator answered with something unexpected (HTTP ${response.status}).`);
    }
    if (!response.ok || json.success === false || !Array.isArray(json.data)) {
      throw new NebTmError(json.error || `NEB's Tm calculator refused the request (HTTP ${response.status}).`);
    }
    results.push(...json.data);
  }
  if (results.length !== pairs.length) throw new NebTmError("NEB's Tm calculator answered for the wrong number of primers.");
  return results;
}

// -------------------------------------------------------------- the cache

const cache = new Map<string, NebTm>();
const inFlight = new Map<string, Promise<void>>();

/** Forget everything asked so far. For tests, and when settings change wholesale. */
export function clearNebCache(): void {
  cache.clear();
  inFlight.clear();
}

export function cachedNebTm(pair: NebPair, settings: TmSettings): NebTm | undefined {
  return cache.get(nebKey(pair, settings));
}

/**
 * Fetch whatever is not cached yet, once: two views asking for the same
 * primer at the same moment share one request.
 */
export async function loadNebTm(pairs: NebPair[], settings: TmSettings, fetcher: Fetcher = fetch): Promise<void> {
  const wanted = new Map<string, NebPair>();
  const waits: Promise<void>[] = [];
  for (const pair of pairs) {
    const key = nebKey(pair, settings);
    if (cache.has(key)) continue;
    const running = inFlight.get(key);
    if (running) waits.push(running);
    else wanted.set(key, pair);
  }
  if (wanted.size) {
    const keys = [...wanted.keys()];
    const request = nebTmBatch([...wanted.values()], settings, fetcher)
      .then((answers) => {
        answers.forEach((answer, i) => cache.set(keys[i], answer));
      })
      .finally(() => keys.forEach((key) => inFlight.delete(key)));
    keys.forEach((key) => inFlight.set(key, request));
    waits.push(request);
  }
  await Promise.all(waits);
}
