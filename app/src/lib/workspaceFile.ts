// A workspace as one self-contained JSON file: every sequence (with its
// features, primers and linked reads), the primer library, and every workflow.
// Pure logic; api.ts does the dialogs and the disk.

import type { Primer, SeqRecord, SeqRole } from "../types";
import type { Protocol } from "./protocol";
import { mergeReads } from "./reads";

export const WORKSPACE_FORMAT = "opengene-workspace";
export const WORKSPACE_VERSION = 1;

export interface WorkspaceFileDoc {
  /** The id it had when saved; workflows refer to sequences by it. */
  id: number;
  fileName: string;
  edited: boolean;
  record: SeqRecord;
  /** Missing in files saved before roles existed: read as a source. */
  role?: SeqRole;
}

export interface WorkspaceFileWorkflow {
  id: number;
  name: string;
  protocol: Protocol;
  /** step id → the id of the sequence its last run made. */
  outputs?: Record<string, number>;
}

/** A primer of the library, and the sequences it sits on. */
export interface LibraryPrimer extends Primer {
  on: string[];
}

export interface WorkspaceFile {
  format: typeof WORKSPACE_FORMAT;
  version: number;
  name: string | null;
  savedAt: string;
  sequences: WorkspaceFileDoc[];
  primers: LibraryPrimer[];
  workflows: WorkspaceFileWorkflow[];
}

/** Every primer of the sequences, once each (same name and bases), with where it sits. */
/** Identity of a library primer. */
export function primerKey(p: { name: string; sequence: string }): string {
  return `${p.name}\u0000${p.sequence}`;
}

export function primerLibrary(sequences: { id?: number; record: SeqRecord }[]): LibraryPrimer[] {
  const out = new Map<string, LibraryPrimer>();
  for (const { record } of sequences) {
    for (const p of record.primers ?? []) {
      const key = `${p.name}\u0000${p.sequence}`;
      const found = out.get(key);
      if (found) {
        if (!found.on.includes(record.name)) found.on.push(record.name);
      } else out.set(key, { ...p, on: [record.name] });
    }
  }
  return [...out.values()];
}

export function buildWorkspaceFile(input: {
  name: string | null;
  docs: { id: number; fileName: string; edited: boolean; record: SeqRecord; role?: SeqRole }[];
  workflows: WorkspaceFileWorkflow[];
}): WorkspaceFile {
  const sequences = input.docs.map((d) => ({
    id: d.id,
    fileName: d.fileName,
    edited: d.edited,
    record: mergeReads(d.record),
    role: d.role ?? ("source" as SeqRole),
  }));
  return {
    format: WORKSPACE_FORMAT,
    version: WORKSPACE_VERSION,
    name: input.name,
    savedAt: new Date().toISOString(),
    sequences,
    primers: primerLibrary(input.docs),
    workflows: input.workflows.map((w) => ({ id: w.id, name: w.name, protocol: w.protocol, outputs: w.outputs })),
  };
}

/** Reads a workspace file, or throws a sentence saying what is wrong with it. */
export function parseWorkspaceFile(text: string): WorkspaceFile {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new Error("That file is not valid JSON.");
  }
  const f = raw as Partial<WorkspaceFile> | null;
  if (!f || f.format !== WORKSPACE_FORMAT) throw new Error("That is not an OpenGene workspace file.");
  if (typeof f.version === "number" && f.version > WORKSPACE_VERSION)
    throw new Error("That workspace was saved by a newer OpenGene.");
  const sequences = (f.sequences ?? []).filter(
    (s) => s && typeof s.id === "number" && s.record && typeof s.record.sequence === "string",
  );
  return {
    format: WORKSPACE_FORMAT,
    version: f.version ?? WORKSPACE_VERSION,
    name: typeof f.name === "string" ? f.name : null,
    savedAt: f.savedAt ?? "",
    // Files saved before roles existed read as sources; before the library, its primers come from the sequences.
    sequences: sequences.map((s) => ({ ...s, role: s.role ?? "source" })),
    primers: f.primers?.length ? f.primers : primerLibrary(sequences),
    workflows: (f.workflows ?? []).filter((w) => w && w.protocol && Array.isArray(w.protocol.steps)),
  };
}

/** A workflow's references to sequences, moved from the ids in the file to the ids they got here. */
export function remapWorkflow(w: WorkspaceFileWorkflow, ids: Map<number, number>): WorkspaceFileWorkflow {
  const steps = w.protocol.steps.map((s) => {
    if (s.source === undefined) return s;
    const now = ids.get(Number(s.source));
    return now === undefined ? s : { ...s, source: String(now) };
  });
  const outputs: Record<string, number> = {};
  for (const [step, old] of Object.entries(w.outputs ?? {})) {
    const now = ids.get(old);
    if (now !== undefined) outputs[step] = now;
  }
  return { ...w, protocol: { ...w.protocol, steps }, outputs: Object.keys(outputs).length ? outputs : undefined };
}
