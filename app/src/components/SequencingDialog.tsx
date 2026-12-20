import { useEffect, useRef, useState, type FormEvent } from "react";
import { useWorkspace, type PendingSequencing } from "../store";
import { READ_KINDS, type ReadKind } from "../lib/reads";

/** An ISO time as the text a datetime-local field holds (local time). */
function toInput(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/** What a datetime-local field holds, back to an ISO time; null when it is empty or not a date. */
function fromInput(text: string): string | null {
  const d = new Date(text);
  return text && !Number.isNaN(d.getTime()) ? d.toISOString() : null;
}

/** How a date is written in lists and notes. */
export function showDate(iso: string): string {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
}

/**
 * The prompt that follows File → Add Sequencing Result…: the file's name and
 * date (both editable) before its reads are linked, or a note that they
 * already are.
 */
export function SequencingDialog() {
  const pending = useWorkspace((s) => s.sequencingImport);
  if (!pending) return null;
  return <SequencingForm key={pending.defaultName + pending.date} pending={pending} />;
}

function SequencingForm({ pending }: { pending: PendingSequencing }) {
  const [name, setName] = useState(pending.defaultName);
  const [date, setDate] = useState(toInput(pending.date));
  const [kind, setKind] = useState<ReadKind>("read");
  const input = useRef<HTMLInputElement>(null);
  const close = () => useWorkspace.getState().setSequencingImport(null);
  const nothingNew = pending.reads.length === 0;
  const iso = fromInput(date);

  useEffect(() => {
    input.current?.select();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        useWorkspace.getState().setSequencingImport(null);
      }
    };
    document.addEventListener("keydown", onKey, true);
    return () => document.removeEventListener("keydown", onKey, true);
  }, []);

  const confirm = (e: FormEvent) => {
    e.preventDefault();
    if (nothingNew) return close();
    if (!iso) return;
    const { docs, setSequencingImport } = useWorkspace.getState();
    const doc = docs.find((d) => d.id === pending.docId);
    setSequencingImport(null);
    if (!doc) return;
    const base = name.trim() || pending.defaultName;
    const many = pending.reads.length > 1;
    doc.store.getState().addReads(
      pending.reads.map((r) => ({ ...r, kind, date: iso, name: many ? `${base} · ${r.name}` : base })),
    );
  };

  if (nothingNew) {
    return (
      <div className="modal-backdrop" onPointerDown={(e) => e.target === e.currentTarget && close()}>
        <form className="modal" onSubmit={confirm} aria-label="Already linked">
          <h2>Already linked</h2>
          <p>
            {pending.already.length === 1 ? "This read is" : "These reads are"} already linked to this sequence, so nothing
            was added.
          </p>
          <ul className="muted">
            {pending.already.map((r) => (
              <li key={r.id}>
                {r.name} · {showDate(r.date)}
              </li>
            ))}
          </ul>
          <div className="modal-buttons">
            <span className="spacer" />
            <button type="submit" className="button primary" autoFocus>
              OK
            </button>
          </div>
        </form>
      </div>
    );
  }

  return (
    <div className="modal-backdrop" onPointerDown={(e) => e.target === e.currentTarget && close()}>
      <form className="modal" onSubmit={confirm} aria-label="Add sequencing result">
        <h2>Link Sequencing Result</h2>
        <div className="field">
          <label htmlFor="sequencing-name">File name</label>
          <input id="sequencing-name" ref={input} value={name} onChange={(e) => setName(e.target.value)} autoFocus />
        </div>
        <div className="field">
          <label htmlFor="sequencing-kind">Type</label>
          <select id="sequencing-kind" value={kind} onChange={(e) => setKind(e.target.value as ReadKind)}>
            {READ_KINDS.map((k) => (
              <option key={k.id} value={k.id}>
                {k.label}
              </option>
            ))}
          </select>
        </div>
        <div className="field">
          <label htmlFor="sequencing-date">Date</label>
          <input id="sequencing-date" type="datetime-local" value={date} onChange={(e) => setDate(e.target.value)} />
        </div>
        <p className="muted">
          The file's {pending.dateKind === "created" ? "creation" : "last-modified"} date; change it if it is wrong. The latest
          read is the one shown.
        </p>
        <p className="muted">
          {pending.reads.length} {pending.reads.length === 1 ? "read" : "reads"} aligned and saved in the sequence's file.
          {pending.already.length > 0 && ` ${pending.already.length} already linked, skipped.`}
        </p>
        <div className="modal-buttons">
          <span className="spacer" />
          <button type="button" className="button" onClick={close}>
            Cancel
          </button>
          <button type="submit" className="button primary" disabled={!iso}>
            Link
          </button>
        </div>
      </form>
    </div>
  );
}
