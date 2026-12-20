import { useEffect, useRef, useState, type FormEvent } from "react";
import { useDocStore } from "../store";
import { addBottomStrand } from "../editCommands";
import { cleanBases } from "../lib/edit";
import { formatBp, reverseComplement } from "../lib/seq";

/**
 * Bases typed as the bottom strand reads them, 5′→3′, put in at a position.
 * The top strand gets their reverse complement, since the strands are
 * antiparallel.
 */
export function BottomStrandDialog({ at }: { at: number }) {
  const store = useDocStore();
  const close = () => store.getState().openBottomStrandDialog(null);
  const [text, setText] = useState("");
  const [error, setError] = useState<string | null>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => inputRef.current?.focus(), []);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") close();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  });

  const cleaned = text.trim() ? cleanBases(text) : null;
  const bases = cleaned && "bases" in cleaned ? cleaned.bases : "";

  const submit = (e?: FormEvent) => {
    e?.preventDefault();
    const problem = addBottomStrand(text, at);
    if (problem) setError(problem);
  };

  return (
    <div className="modal-backdrop" onPointerDown={(e) => e.target === e.currentTarget && close()}>
      <form className="modal" onSubmit={submit} aria-label="Add to bottom strand">
        <h2>Add to Bottom Strand</h2>
        <p className="muted" style={{ margin: 0 }}>
          Type the bases 5′→3′ as the bottom strand reads them (antiparallel to the top). They go in between bases{" "}
          {formatBp(at)} and {formatBp(at + 1)}; the top strand gets their reverse complement.
        </p>
        <label className="field">
          <span>Bottom strand, 5′→3′</span>
          <textarea
            ref={inputRef}
            rows={3}
            value={text}
            spellCheck={false}
            style={{ fontFamily: "ui-monospace, Menlo, monospace" }}
            onChange={(e) => {
              setText(e.target.value);
              setError(null);
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey) {
                e.preventDefault();
                submit();
              }
            }}
            placeholder="e.g. GAATTC"
          />
        </label>
        {bases && (
          <p className="muted" style={{ margin: 0, wordBreak: "break-all", fontFamily: "ui-monospace, Menlo, monospace" }}>
            Top strand gets 5′-{reverseComplement(bases)}-3′ ({formatBp(bases.length)} bp)
          </p>
        )}
        {(error || (cleaned && "error" in cleaned)) && (
          <p className="error" style={{ margin: 0, color: "#e5383b" }}>
            {error ?? (cleaned && "error" in cleaned ? cleaned.error : "")}
          </p>
        )}
        <div className="modal-buttons">
          <span className="spacer" />
          <button type="button" className="button" onClick={close}>
            Cancel
          </button>
          <button type="submit" className="button primary" disabled={!bases}>
            Add
          </button>
        </div>
      </form>
    </div>
  );
}
