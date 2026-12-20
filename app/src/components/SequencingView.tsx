import { useMemo, useState } from "react";
import { coverage, kindLabel, readView, sortedReads } from "../lib/reads";
import { useDoc, useDocStore } from "../store";
import { AlignmentBody } from "./AlignmentWindow";
import { DifferencesPanel } from "./DifferencesPanel";
import { showDate } from "./SequencingDialog";

const percent = (x: number) => `${(x * 100).toFixed(1)}%`;

/**
 * The Sequencing tab: the latest linked read aligned to the sequence (of
 * several with the same date, the one covering most). A dropdown picks an
 * older read; "Manage Alignments" lists them all with what each adds to the file.
 */
export function SequencingView() {
  const store = useDocStore();
  const record = useDoc((s) => s.doc.record);
  const fontSize = useDoc((s) => s.readsFontSize);
  const [picked, setPicked] = useState<string | null>(null);
  const len = record.sequence.length;
  const sorted = useMemo(() => sortedReads(record.reads ?? [], len), [record.reads, len]);
  const shown = sorted.find((r) => r.id === picked) ?? sorted[0];
  const view = useMemo(() => (shown ? readView(record, shown) : null), [record, shown]);

  return (
    <div className="sequencing-view">
      <div className="sequencing-bar">
        {shown && (
          <select
            aria-label="Aligned sequence"
            value={shown.id}
            onChange={(e) => setPicked(e.target.value)}
          >
            {sorted.map((r, i) => (
              <option key={r.id} value={r.id}>
                {r.name} · {showDate(r.date)} · {percent(coverage(r, len))}
                {i === 0 ? " (latest)" : ""}
              </option>
            ))}
          </select>
        )}
      </div>
      {!view && <div className="empty-note">No aligned sequences linked yet. File → Add Sequencing Result… links one.</div>}
      {view && shown && (
        <section className="sequencing-result">
          {shown.staleCheck && (
            <p className="read-warning">
              The sequence has changed since this read was linked, so its bases may be wrong. Delete it, or link it again.
            </p>
          )}
          <AlignmentBody
            view={view}
            fontSize={fontSize}
            type={kindLabel(shown.kind)}
            extra={
              <label className="alignment-reference" title="Mark where the sequence differs from this one (only one can be the reference)">
                <input
                  type="checkbox"
                  checked={!!shown.reference}
                  onChange={(e) => store.getState().setReference(e.target.checked ? shown.id : null)}
                />{" "}
                Reference
              </label>
            }
          />
          <DifferencesPanel read={shown} />
        </section>
      )}
    </div>
  );
}
