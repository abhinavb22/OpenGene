// A project space as one self-contained .ogp file, JSON inside: every sequence (with its
// features, primers and linked reads), the primer library, and every workflow.
// Pure logic; api.ts does the dialogs and the disk.

import type { Primer, SeqRecord, SeqRole } from "../types";
import type { Protocol } from "./protocol";
import { mergeReads } from "./reads";

export const WORKSPACE_FORMAT = "opengene-workspace";
export const WORKSPACE_EXTENSION = "ogp";
/** What the extension was before; these files still open. */
export const OLD_WORKSPACE_EXTENSION = "ogspace";
/** A path with a project space extension, current or old. */
export const isWorkspacePath = (path: string) => /\.(ogp|ogspace)$/i.test(path);
/** The layout this app writes. Raise it, with a step in MIGRATIONS, when the layout changes. */
export const FILE_PROTOCOL_VERSION = 2;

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
  /** True for the record of hand-run steps, which opens locked as it was saved. */
  manual?: boolean;
  /** step id → the id of the sequence its last run made. */
  outputs?: Record<string, number>;
}

/** A primer of the library, and the sequences it sits on. */
export interface LibraryPrimer extends Primer {
  on: string[];
}

export interface WorkspaceFile {
  format: typeof WORKSPACE_FORMAT;
  file_protocol_version: number;
  name: string | null;
  savedAt: string;
  sequences: WorkspaceFileDoc[];
  primers: LibraryPrimer[];
  workflows: WorkspaceFileWorkflow[];
  /** Primer groups and which group each primer (by `primerKey`) is in; missing in older files. */
  primerGroups?: { groups: string[]; of: Record<string, string> };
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
  primerGroups?: { groups: string[]; of: Record<string, string> };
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
    file_protocol_version: FILE_PROTOCOL_VERSION,
    name: input.name,
    savedAt: new Date().toISOString(),
    sequences,
    primers: primerLibrary(input.docs),
    workflows: input.workflows.map((w) => ({ id: w.id, name: w.name, protocol: w.protocol, outputs: w.outputs, manual: w.manual })),
    primerGroups: input.primerGroups?.groups.length ? input.primerGroups : undefined,
  };
}

type RawFile = Record<string, unknown>;

/**
 * The legacy readers: `MIGRATIONS[n]` turns a version n file into version
 * n + 1. An old file is taken up one version at a time until it is current,
 * so the rest of the app only ever sees the current layout.
 *
 * To change the format: raise FILE_PROTOCOL_VERSION, add the step from the
 * version before it here, and leave the older steps as they are.
 */
const MIGRATIONS: Record<number, (file: RawFile) => RawFile> = {
  // 1 → 2: the first files (.json) called the number `version`, and early ones
  // had no sequence roles and no primer library.
  1: ({ version: _version, ...file }) => {
    const sequences = readableSequences(file.sequences).map((s) => ({ ...s, role: s.role ?? "source" }));
    const primers = file.primers as LibraryPrimer[] | undefined;
    return { ...file, sequences, primers: primers?.length ? primers : primerLibrary(sequences) };
  },
};

/** The entries of a file's sequence list that really hold a sequence. */
function readableSequences(list: unknown): WorkspaceFileDoc[] {
  if (!Array.isArray(list)) return [];
  return list.filter((s) => s && typeof s.id === "number" && s.record && typeof s.record.sequence === "string");
}

/** The version a file says it is; the first files said it in `version`. */
function protocolVersion(file: RawFile): number {
  const v = file.file_protocol_version ?? file.version ?? 1;
  if (typeof v !== "number" || !Number.isInteger(v) || v < 1)
    throw new Error("That project space file has an unreadable file_protocol_version.");
  return v;
}

/** Reads a project space file of any version, or throws a sentence saying what is wrong with it. */
export function parseWorkspaceFile(text: string): WorkspaceFile {
  let raw: RawFile | null;
  try {
    raw = JSON.parse(text) as RawFile | null;
  } catch {
    throw new Error("That project space file is damaged: it is not valid JSON.");
  }
  if (!raw || raw.format !== WORKSPACE_FORMAT) throw new Error("That is not an OpenGene project space file.");
  const saved = protocolVersion(raw);
  if (saved > FILE_PROTOCOL_VERSION)
    throw new Error(
      `That project space was saved by a newer OpenGene (file version ${saved}; this one reads up to ${FILE_PROTOCOL_VERSION}). Update OpenGene to open it.`,
    );
  for (let v = saved; v < FILE_PROTOCOL_VERSION; v++) raw = MIGRATIONS[v](raw);
  const f = raw as Partial<WorkspaceFile>;
  return {
    format: WORKSPACE_FORMAT,
    file_protocol_version: FILE_PROTOCOL_VERSION,
    name: typeof f.name === "string" ? f.name : null,
    savedAt: f.savedAt ?? "",
    sequences: readableSequences(f.sequences),
    primers: f.primers ?? [],
    workflows: (f.workflows ?? []).filter((w) => w && w.protocol && Array.isArray(w.protocol.steps)),
    primerGroups:
      f.primerGroups && Array.isArray(f.primerGroups.groups)
        ? { groups: f.primerGroups.groups.filter((g) => typeof g === "string"), of: f.primerGroups.of ?? {} }
        : undefined,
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
