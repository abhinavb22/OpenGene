import { useEffect, useState, type FormEvent } from "react";
import { useStore } from "zustand";
import type { DocStore } from "../store";
import { infoOf, type RecordInfo } from "../lib/recordInfo";
import { formatBp } from "../lib/seq";

/** An ⓘ button that opens the sequence's basic info for reading and editing. */
export function InfoButton({ store }: { store: DocStore }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button
        type="button"
        className="info-button"
        aria-label="Sequence info"
        title="Sequence info"
        onPointerDown={(e) => e.stopPropagation()}
        onClick={() => setOpen(true)}
      >
        i
      </button>
      {open && (
        // Stop pointer events here so a click in the dialog is not taken for a drag of the list item.
        <div onPointerDown={(e) => e.stopPropagation()}>
          <InfoDialog store={store} onClose={() => setOpen(false)} />
        </div>
      )}
    </>
  );
}

function InfoDialog({ store, onClose }: { store: DocStore; onClose: () => void }) {
  const record = useStore(store, (s) => s.doc.record);
  const [info, setInfo] = useState<RecordInfo>(() => infoOf(record));
  const set = (k: keyof RecordInfo) => (e: { target: { value: string } }) => setInfo({ ...info, [k]: e.target.value });

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  });

  const submit = (e: FormEvent) => {
    e.preventDefault();
    store.getState().setInfo(info);
    onClose();
  };

  return (
    <div className="modal-backdrop" onPointerDown={(e) => e.target === e.currentTarget && onClose()}>
      <form className="modal" onSubmit={submit} aria-label="Sequence info">
        <h2>Sequence Info</h2>
        <label className="field">
          <span>Locus name</span>
          <input autoFocus value={info.name} onChange={set("name")} />
        </label>
        <label className="field">
          <span>Definition</span>
          <textarea rows={2} value={info.definition} onChange={set("definition")} />
        </label>
        <label className="field">
          <span>Accession</span>
          <input value={info.accession} onChange={set("accession")} />
        </label>
        <label className="field">
          <span>Molecule type</span>
          <input value={info.molecule} onChange={set("molecule")} />
        </label>
        <p className="muted" style={{ margin: 0 }}>
          {formatBp(record.sequence.length)} bp · {record.topology} · {record.features.length} features · {record.primers.length} primers
        </p>
        <div className="modal-buttons">
          <button type="button" className="button" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" className="button primary">
            Save
          </button>
        </div>
      </form>
    </div>
  );
}
