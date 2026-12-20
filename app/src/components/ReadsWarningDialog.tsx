import { useEffect } from "react";
import { saveDoc } from "../api";
import { useDoc, useDocStore } from "../store";

/**
 * Shown when the bases of a sequence with linked sequencing reads are about
 * to be edited: the reads describe the sequence as it is, so editing it
 * is usually better done on a copy. Holds the edit until the user chooses.
 */
export function ReadsWarningDialog() {
  const store = useDocStore();
  const warning = useDoc((s) => s.readsWarning);

  useEffect(() => {
    if (!warning) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        store.getState().answerReadsWarning("cancel");
      }
    };
    document.addEventListener("keydown", onKey, true);
    return () => document.removeEventListener("keydown", onKey, true);
  }, [warning, store]);

  if (!warning) return null;
  const answer = store.getState().answerReadsWarning;

  const saveAs = async () => {
    const before = store.getState().doc.path;
    store.setState({ readsWarning: null });
    await saveDoc(store, { saveAs: true });
    // Saved under a new name (not cancelled): carry on with the edit in the copy.
    if (store.getState().doc.path !== before || !store.getState().edited) {
      store.setState({ readsWarn: "skip" });
      warning.retry();
    }
  };

  return (
    <div className="modal-backdrop" onPointerDown={(e) => e.target === e.currentTarget && answer("cancel")}>
      <div className="modal" role="dialog" aria-label="Sequencing info linked">
        <h2>Sequencing info linked</h2>
        <p>There is sequencing info already linked to this file, maybe create a new file?</p>
        <div className="modal-buttons">
          <button type="button" className="button" onClick={() => answer("off")}>
            Do not show again
          </button>
          <span className="spacer" />
          <button type="button" className="button" onClick={() => answer("ignore")}>
            Ignore
          </button>
          <button type="button" className="button primary" onClick={() => void saveAs()} autoFocus>
            Save As
          </button>
        </div>
      </div>
    </div>
  );
}
