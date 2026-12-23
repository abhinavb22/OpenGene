// The central primer repository: every primer made in the app, kept across
// sessions and project spaces. Pure logic here; the storage is below.

import type { Primer } from "../types";

export interface RepositoryPrimer {
  name: string;
  /** The whole primer, 5′→3′. */
  sequence: string;
  strand: Primer["strand"];
  start: number;
  end: number;
  /** The name of the sequence it was made against ("Target DNA"). */
  target: string;
  /** ISO time it was made. */
  created: string;
}

const key = (p: { name: string; sequence: string }) => `${p.name}\u0000${p.sequence}`;

/** Adds a primer, or leaves the entry already there (with its original time) untouched. */
export function addToRepository(
  entries: RepositoryPrimer[],
  primer: Primer,
  target: string,
  now = new Date(),
): RepositoryPrimer[] {
  if (entries.some((e) => key(e) === key(primer))) return entries;
  const { name, sequence, strand, start, end } = primer;
  return [...entries, { name, sequence, strand, start, end, target, created: now.toISOString() }];
}

/** Reads the saved list, dropping anything malformed. */
export function parseRepository(text: string | null): RepositoryPrimer[] {
  try {
    const raw = JSON.parse(text ?? "[]");
    if (!Array.isArray(raw)) return [];
    return raw.filter(
      (e): e is RepositoryPrimer =>
        e && typeof e.name === "string" && typeof e.sequence === "string" && typeof e.target === "string" && typeof e.created === "string",
    );
  } catch {
    return [];
  }
}

export function repositoryEntry(entries: RepositoryPrimer[], p: { name: string; sequence: string }): RepositoryPrimer | undefined {
  return entries.find((e) => key(e) === key(p));
}

const KEY = "opengene.primerRepository";

/** The repository as saved in the app (shared by every window). */
export function loadRepository(): RepositoryPrimer[] {
  try {
    return parseRepository(localStorage.getItem(KEY));
  } catch {
    return [];
  }
}

/** Records a primer made against `target` in the app's repository. */
export function recordPrimer(primer: Primer, target: string): void {
  try {
    const before = loadRepository();
    const after = addToRepository(before, primer, target);
    if (after !== before) localStorage.setItem(KEY, JSON.stringify(after));
  } catch {
    // Storage unavailable: the primer still exists in its sequence.
  }
}
