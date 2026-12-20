import { alignTrace, chooseReadRecords, readFileDate } from "./api";
import { appSettings } from "./appSettings";
import { chooseStored, cigarFromAlignment, isLinked, newReadId, type LinkedRead } from "./lib/reads";
import { reverseComplement } from "./lib/seq";
import { activeDocId, useWorkspace } from "./store";
import type { SeqRecord } from "./types";

/** Reads over this many bases are Nanopore and go to minimap2 (see crates/opengene-core/src/align_long.rs). */
export const LONG_READ = 1000;
/** More reads than this from one file would bury the tab. */
const MAX_READS = 20;

/**
 * File → Add Sequencing Result: asks for a result file, aligns each record in
 * it to `record`, then asks the user to confirm its name and date before the
 * reads are linked to the sequence (and so saved in its GenBank file). Reads
 * whose bases are already linked are left out; if that is all of them, the
 * dialog says so and nothing is added.
 */
export async function addSequencingResult(record: SeqRecord): Promise<void> {
  const docId = activeDocId();
  if (docId === null) return;
  const chosen = await chooseReadRecords();
  if (!chosen) return;
  const { showNotice, setSequencingImport } = useWorkspace.getState();
  const linked = record.reads ?? [];
  const reads: LinkedRead[] = [];
  const already: LinkedRead[] = [];
  const missed: string[] = [];
  const date = await readFileDate(chosen.path);
  for (const rec of chosen.records.slice(0, MAX_READS)) {
    const bases = (rec.trace?.sequence ?? rec.sequence).toUpperCase();
    const same = isLinked(linked, bases);
    if (same) {
      already.push(same);
      continue;
    }
    const alignment = await alignTrace(record, bases);
    if (!alignment) {
      missed.push(rec.name);
      continue;
    }
    const alignedRead = alignment.strand === "reverse" ? reverseComplement(bases) : bases;
    const draft: LinkedRead = {
      id: newReadId(),
      name: rec.name,
      date: date.date,
      strand: alignment.strand,
      stored: "full",
      read: bases,
      start: alignment.start % Math.max(record.sequence.length, 1),
      cigar: cigarFromAlignment(alignment, alignedRead, record.sequence),
    };
    reads.push({ ...draft, stored: chooseStored(draft, record.sequence, appSettings().readStorage) });
  }
  const notes: string[] = [];
  if (missed.length) notes.push(`${missed.join(", ")} did not match ${record.name} anywhere.`);
  if (chosen.records.length > MAX_READS) notes.push(`Only the first ${MAX_READS} of ${chosen.records.length} reads were aligned.`);
  if (notes.length) showNotice(notes.join(" "));
  if (!reads.length && !already.length) return;
  const file = chosen.path.split(/[\\/]/).pop() ?? chosen.path;
  setSequencingImport({
    docId,
    defaultName: file.replace(/\.[^.]+$/, "") || file,
    date: date.date,
    dateKind: date.kind,
    reads,
    already,
  });
}
