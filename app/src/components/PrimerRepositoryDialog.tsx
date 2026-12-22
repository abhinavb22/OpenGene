import { useEffect, useMemo, useState } from "react";
import { exportRepositoryTsv } from "../api";
import { loadRepository } from "../lib/primerRepository";

const when = (iso: string) => {
  const d = new Date(iso);
  return isNaN(d.getTime()) ? "" : d.toLocaleString();
};

/** Every primer made in the app, newest first, with the sequence each was made against. */
export function PrimerRepositoryDialog({ onClose }: { onClose: () => void }) {
  const [filter, setFilter] = useState("");
  // Read when opened: other windows may have added primers since this one last looked.
  const all = useMemo(() => loadRepository().sort((a, b) => b.created.localeCompare(a.created)), []);
  const shown = useMemo(() => {
    const q = filter.trim().toLowerCase();
    return q ? all.filter((e) => `${e.name} ${e.sequence} ${e.target}`.toLowerCase().includes(q)) : all;
  }, [all, filter]);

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
      <div className="modal primer-repo" role="dialog" aria-label="Primer repository">
        <h2>Primer Repository</h2>
        <div className="primer-repo-bar">
          <input value={filter} onChange={(e) => setFilter(e.target.value)} placeholder="Search name, sequence or target" aria-label="Search the repository" />
          <span className="primer-repo-count">
            {shown.length === all.length ? `${all.length}` : `${shown.length} of ${all.length}`}
          </span>
        </div>
        {all.length === 0 ? (
          <p className="primer-repo-empty">No primers yet. Primers you add in the app are kept here.</p>
        ) : (
          <div className="primer-repo-list">
            <table>
              <thead>
                <tr>
                  <th>Name</th>
                  <th>Sequence (5′→3′)</th>
                  <th>Target DNA</th>
                  <th>Created</th>
                </tr>
              </thead>
              <tbody>
                {shown.map((e) => (
                  <tr key={`${e.name}\u0000${e.sequence}`}>
                    <td>{e.name}</td>
                    <td>
                      <code>{e.sequence}</code>
                    </td>
                    <td>{e.target}</td>
                    <td>{when(e.created)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <div className="primer-repo-actions">
          <button type="button" onClick={() => void exportRepositoryTsv()} disabled={all.length === 0}>
            Export TSV
          </button>
          <button type="button" onClick={onClose}>
            Close
          </button>
        </div>
      </div>
    </div>
  );
}
