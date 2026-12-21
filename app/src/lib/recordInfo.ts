import type { SeqRecord } from "../types";

/** The basic facts about a sequence that the info dialog lets you edit. */
export interface RecordInfo {
  name: string;
  definition: string;
  accession: string;
  molecule: string;
}

export function infoOf(record: SeqRecord): RecordInfo {
  return {
    name: record.name,
    definition: record.definition ?? "",
    accession: record.accession ?? "",
    molecule: record.molecule ?? "DNA",
  };
}

/** Wrap text to GenBank's 80 columns under a 12-character keyword margin. */
function wrapped(keyword: string, text: string): string[] {
  const words = text.split(/\s+/).filter(Boolean);
  const lines: string[] = [];
  let line = keyword.padEnd(12);
  let empty = true;
  for (const w of words) {
    if (!empty && line.length + 1 + w.length > 79) {
      lines.push(line);
      line = " ".repeat(12);
      empty = true;
    }
    line += (empty ? "" : " ") + w;
    empty = false;
  }
  lines.push(line);
  return lines;
}

/** Replace (or insert) the header section that starts with `keyword`, with its continuation lines. */
function setSection(header: string[], keyword: string, lines: string[]): string[] {
  const at = header.findIndex((l) => l.startsWith(keyword));
  if (at < 0) return [...lines, ...header];
  let end = at + 1;
  while (end < header.length && /^\s/.test(header[end])) end++;
  return [...header.slice(0, at), ...lines, ...header.slice(end)];
}

/**
 * The record with its basic info changed. A record read from GenBank keeps its
 * header lines verbatim for saving, so DEFINITION and ACCESSION are rewritten
 * there too, or the edit would not survive a save.
 */
export function withInfo(record: SeqRecord, info: RecordInfo): SeqRecord {
  const name = info.name.trim().replace(/\s+/g, "_") || record.name;
  const definition = info.definition.trim().replace(/\s+/g, " ") || null;
  const accession = info.accession.trim().split(/\s+/)[0] || null;
  const molecule = info.molecule.trim() || null;
  let header = record.header;
  if (header != null) {
    let lines = header.split("\n");
    lines = setSection(lines, "DEFINITION", wrapped("DEFINITION", definition ?? "."));
    lines = setSection(lines, "ACCESSION", [`ACCESSION   ${accession ?? "."}`]);
    header = lines.join("\n");
  }
  return { ...record, name, definition, accession, molecule, header };
}
