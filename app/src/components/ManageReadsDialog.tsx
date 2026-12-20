import { useEffect, useState } from "react";
import { compactIsSmaller, coverage, savedSize, sortedReads } from "../lib/reads";
import { useDoc, useDocStore } from "../store";
import { showDate } from "./SequencingDialog";

function kb(bytes: number): string {
  return bytes < 1024 ? `${bytes} B` : `${(bytes / 1024).toFixed(bytes < 10240 ? 1 : 0)} KB`;
}

/** The details behind "Compact reads info": what compacting does and what it costs. */
function CompactInfo({ onClose }: { onClose: () => void }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        onClose();
      }
    };
    document.addEventListener("keydown", onKey, true);
    return () => document.removeEventListener("keydown", onKey, true);
  }, [onClose]);
  return (
    <div className="modal-backdrop" onPointerDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="modal" role="dialog" aria-label="Compact reads info">
        <h2>Compact reads info</h2>
        <p>
          A read is normally saved in the GenBank file as every one of its bases. A read that matches the sequence almost
          everywhere repeats what the file already says, so a compact read keeps only where it differs.
        </p>
        <p>
          It is written as a CIGAR, for example <code>5I{"{TTTTT}"}2500M1X{"{A>T}"}2M5D8M</code>: <b>M</b> bases match,{" "}
          <b>X</b> is a mismatch (sequence base &gt; read base), <b>I</b> is extra bases in the read, <b>D</b> is bases of the
          sequence the read lacks. Only I and X carry bases, so a read identical to a 6.5 kb plasmid takes about 150 bytes
          instead of about 9 KB.
        </p>
        <p>
          <b>What it costs.</b> The read's bases are worked out from the sequence when the file is opened, so another program
          cannot read them directly, and a sequence edited in another program no longer matches. OpenGene saves a checksum and
          marks such a read as possibly wrong when it opens. Edits made in OpenGene are fine.
        </p>
        <p>
          <b>When it does not help.</b> Every difference costs about 10 bytes, so a read that differs from the sequence in more
          than about one base in ten is smaller in full, and cannot be compacted.
        </p>
        <p>
          Compacting happens when you save and can be undone before then. Reads linked from now on follow Settings → Sequencing
          reads. This changes how the file is written, not the read.
        </p>
        <div className="modal-buttons">
          <span className="spacer" />
          <button type="button" className="button primary" onClick={onClose} autoFocus>
            Close
          </button>
        </div>
      </div>
    </div>
  );
}

/**
 * Every read linked to the sequence, newest first, with how much of the
 * sequence it confirms, how it is stored and roughly what it adds to the saved
 * file, so the ones not worth keeping can be unlinked, or compacted.
 */
export function ManageReadsDialog({ onClose }: { onClose: () => void }) {
  const store = useDocStore();
  const record = useDoc((s) => s.doc.record);
  const [asking, setAsking] = useState<string | null>(null);
  const [info, setInfo] = useState(false);
  const len = record.sequence.length;
  const ref = record.sequence;
  const reads = sortedReads(record.reads ?? [], len);
  const total = reads.reduce((n, r) => n + savedSize(r, ref), 0);
  const convertible = reads.filter((r) => r.stored === "full" && compactIsSmaller(r, ref));
  const saving = convertible.reduce((n, r) => n + savedSize(r, ref, "full") - savedSize(r, ref, "compact"), 0);
  // The file without the reads: the bases at about 1.17 bytes each, plus a line or two per feature.
  const fileSize = 500 + Math.round(len * 1.17) + record.features.length * 150 + record.primers.length * 150 + total;

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !info) {
        e.stopPropagation();
        onClose();
      }
    };
    document.addEventListener("keydown", onKey, true);
    return () => document.removeEventListener("keydown", onKey, true);
  }, [onClose, info]);

  useEffect(() => {
    if (!reads.length) onClose();
  }, [reads.length, onClose]);

  return (
    <div className="modal-backdrop" onPointerDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="modal manage-reads" role="dialog" aria-label="Manage Alignments">
        <h2>Manage Alignments</h2>
        <table>
          <thead>
            <tr>
              <th>Read</th>
              <th>Date</th>
              <th>Confirms</th>
              <th>Stored</th>
              <th>Adds to file</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {reads.map((r) => {
              const size = savedSize(r, ref);
              const canCompact = r.stored === "full" && compactIsSmaller(r, ref);
              return (
                <tr key={r.id}>
                  <td>
                    {r.name}
                    {r.staleCheck && (
                      <span className="muted" title="The sequence changed since this read was linked, so its bases may be wrong">
                        {" "}
                        ⚠
                      </span>
                    )}
                  </td>
                  <td>{showDate(r.date)}</td>
                  <td>{(coverage(r, len) * 100).toFixed(1)}%</td>
                  <td>{r.stored === "compact" ? "Compact" : "Full"}</td>
                  <td>
                    {kb(size)} <span className="muted">({((size / fileSize) * 100).toFixed(0)}%)</span>
                  </td>
                  <td>
                    {asking === r.id ? (
                      <>
                        <span className="muted">Delete? </span>
                        <button
                          type="button"
                          className="button"
                          onClick={() => {
                            store.getState().removeReads([r.id]);
                            setAsking(null);
                          }}
                        >
                          Delete
                        </button>{" "}
                        <button type="button" className="button" onClick={() => setAsking(null)}>
                          Keep
                        </button>
                      </>
                    ) : (
                      <>
                        {r.stored === "full" && (
                          <button
                            type="button"
                            className="button"
                            disabled={!canCompact}
                            title={canCompact ? "Save only what differs from the sequence" : "Compact would be larger for this read"}
                            onClick={() => store.getState().compactReads([r.id])}
                          >
                            Compact
                          </button>
                        )}{" "}
                        <button type="button" className="button" onClick={() => setAsking(r.id)}>
                          Delete…
                        </button>
                      </>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
        <div className="compact-info">
          <strong>Compact reads info</strong>
          <button type="button" className="button info-button" aria-label="About compact reads" onClick={() => setInfo(true)}>
            ⓘ
          </button>
          <button
            type="button"
            className="button"
            disabled={!convertible.length}
            onClick={() => store.getState().compactReads(convertible.map((r) => r.id))}
          >
            {convertible.length
              ? `Compact ${convertible.length} full ${convertible.length === 1 ? "read" : "reads"} (saves about ${kb(saving)})`
              : "No full reads to compact"}
          </button>
        </div>
        <p className="muted">
          Together about {kb(total)}, roughly {((total / fileSize) * 100).toFixed(0)}% of the saved file (an estimate). Deleting
          and compacting take effect when you save.
        </p>
        <div className="modal-buttons">
          <span className="spacer" />
          <button type="button" className="button primary" onClick={onClose}>
            Done
          </button>
        </div>
      </div>
      {info && <CompactInfo onClose={() => setInfo(false)} />}
    </div>
  );
}
