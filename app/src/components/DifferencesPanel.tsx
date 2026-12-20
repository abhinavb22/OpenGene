import { useMemo } from "react";
import { readDifferences, type Difference, type LinkedRead } from "../lib/reads";
import { useDoc, useDocStore } from "../store";

/** Most rows drawn; a noisy read can have thousands of differences. */
const MAX_ROWS = 500;

const shorten = (bases: string, n = 30) => (bases.length > n ? `${bases.slice(0, n)}… (${bases.length} bases)` : bases);

/** What a difference says, in words. */
export function describeDifference(d: Difference): string {
  if (d.kind === "X") return d.ref.length === 1 ? `${d.ref} → ${d.bases}` : `${shorten(d.ref)} → ${shorten(d.bases)}`;
  if (d.kind === "I") return `${d.bases.length} inserted base${d.bases.length === 1 ? "" : "s"}: ${shorten(d.bases)}`;
  return `${d.length} reference base${d.length === 1 ? "" : "s"} skipped: ${shorten(d.ref)}`;
}

const KIND = { X: "Mismatch", I: "Insertion", D: "Deletion" } as const;

/**
 * Under the alignment: each place the read differs from the sequence (the
 * mismatches, insertions and deletions the compact CIGAR spells out), with
 * what is there. Clicking one selects it on the sequence.
 */
export function DifferencesPanel({ read }: { read: LinkedRead }) {
  const store = useDocStore();
  const reference = useDoc((s) => s.doc.record.sequence);
  const diffs = useMemo(() => readDifferences(read, reference), [read, reference]);
  const len = reference.length;

  const show = (d: Difference) => {
    const end = d.length ? (d.start + d.length) % len : d.start;
    const { select, setView } = store.getState();
    select({ start: d.start, end }, { reveal: true });
    setView("sequence");
  };

  return (
    <details className="differences">
      <summary>Differences ({diffs.length})</summary>
      {diffs.length === 0 ? (
        <p className="muted">The read matches the sequence exactly over the part it covers.</p>
      ) : (
        <table>
          <thead>
            <tr>
              <th>Position</th>
              <th>Kind</th>
              <th>What</th>
            </tr>
          </thead>
          <tbody>
            {diffs.slice(0, MAX_ROWS).map((d, i) => (
              <tr key={i} onClick={() => show(d)} title="Show on the sequence">
                <td>{(d.start + 1).toLocaleString("en-US")}</td>
                <td>{KIND[d.kind]}</td>
                <td className="mono">{describeDifference(d)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {diffs.length > MAX_ROWS && <p className="muted">Showing the first {MAX_ROWS} of {diffs.length}.</p>}
    </details>
  );
}
