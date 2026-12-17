import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { useDoc, useDocStore, type FeatureDialog as FeatureDialogState } from "../store";
import { featureArcs, featureColor, featureSelection, formatBp, kindColor } from "../lib/seq";
import { FEATURE_TYPES, buildFeature, rangeError, rangeLength, type FeatureDraft } from "../lib/featureEdit";
import type { OpenedFile, Strand } from "../types";

const SWATCHES = ["#e8a33d", "#f2d14b", "#5aa469", "#2bb3a3", "#4a90d9", "#9b5de5", "#e56b9f", "#d1495b", "#e07a3f", "#9aa6b2"];

/**
 * Add a feature (from the selection, or a range typed here) or edit one.
 * Opened from Features → Add Feature… (⌘T) or by double-clicking a feature.
 */
export function FeatureDialog() {
  const dialog = useDoc((s) => s.featureDialog);
  const doc = useDoc((s) => s.doc);
  // Closed, or nothing open: render nothing (and keep hooks out of it).
  if (!dialog || !doc) return null;
  return <FeatureDialogForm dialog={dialog} doc={doc} />;
}

function FeatureDialogForm({ dialog, doc }: { dialog: NonNullable<FeatureDialogState>; doc: OpenedFile }) {
  const store = useDocStore();
  const selection = useDoc((s) => s.selection);
  const { openFeatureDialog, addFeature, updateFeature, deleteFeature } = store.getState();

  const record = doc.record;
  const seqLen = record.sequence.length;
  const original = dialog.mode === "edit" ? record.features[dialog.index] : undefined;

  // Starting values: the feature being edited, or the current selection.
  const initial = useMemo(() => {
    let start = "";
    let end = "";
    const range = original ? featureSelection(original, seqLen) : selection;
    if (range && range.start !== range.end) {
      start = String(range.start + 1);
      end = String(range.end === 0 ? seqLen : range.end);
    }
    return {
      name: original?.label ?? "",
      kind: original?.kind ?? "misc_feature",
      start,
      end,
      strand: (original?.strand ?? "forward") as Strand,
      color: original ? featureColor(original) : kindColor("misc_feature"),
      showTranslation: original ? !!original.showTranslation : true,
    };
    // Only when the dialog opens.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dialog]);

  const [name, setName] = useState(initial.name);
  const [kind, setKind] = useState(initial.kind);
  const [startText, setStartText] = useState(initial.start);
  const [endText, setEndText] = useState(initial.end);
  const [strand, setStrand] = useState<Strand>(initial.strand);
  const [color, setColor] = useState(initial.color);
  const [colorChosen, setColorChosen] = useState(!!original?.color);
  const [showTranslation, setShowTranslation] = useState(initial.showTranslation);
  const nameRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    nameRef.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        openFeatureDialog(null);
      }
    };
    document.addEventListener("keydown", onKey, true);
    return () => document.removeEventListener("keydown", onKey, true);
  }, [openFeatureDialog]);

  const onKind = (k: string) => {
    setKind(k);
    if (!colorChosen) setColor(kindColor(k)); // follow the type until a colour is picked
  };

  const start = Number(startText);
  const end = Number(endText);
  const rangeMissing = startText.trim() === "" || endText.trim() === "";
  const problem = !name.trim()
    ? "Give the feature a name."
    : rangeMissing
      ? "Enter a start and end position."
      : rangeError(start, end, seqLen, record.topology);
  const length = !rangeMissing && !rangeError(start, end, seqLen, record.topology) ? rangeLength(start, end, seqLen) : null;
  // Features in several pieces (e.g. exons) become one range when saved.
  // A feature that only wraps the origin counts as one piece.
  const multiPart = !!original && featureArcs(original, seqLen).length > 1;

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (problem) return;
    const draft: FeatureDraft = { name, kind, start, end, strand, color, showTranslation };
    const feature = buildFeature(draft, seqLen, original);
    if (dialog.mode === "edit") updateFeature(dialog.index, feature);
    else addFeature(feature);
  };

  return (
    <div className="modal-backdrop" onPointerDown={(e) => e.target === e.currentTarget && openFeatureDialog(null)}>
      <form className="modal feature-dialog" onSubmit={submit} aria-label={original ? "Edit feature" : "Add feature"}>
        <h2>{original ? "Edit Feature" : "Add Feature"}</h2>

        <label className="field">
          <span>Name</span>
          <input ref={nameRef} value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. GFP" />
        </label>

        <div className="field-row">
          <label className="field">
            <span>Type</span>
            <select value={kind} onChange={(e) => onKind(e.target.value)}>
              {(FEATURE_TYPES.includes(kind) ? FEATURE_TYPES : [kind, ...FEATURE_TYPES]).map((t) => (
                <option key={t} value={t}>
                  {t}
                </option>
              ))}
            </select>
          </label>
          <div className="field">
            <span>Direction</span>
            <div className="segmented" role="radiogroup" aria-label="Direction">
              {(["forward", "reverse"] as const).map((s) => (
                <button
                  key={s}
                  type="button"
                  role="radio"
                  aria-checked={strand === s}
                  className={strand === s ? "on" : ""}
                  onClick={() => setStrand(s)}
                >
                  {s === "forward" ? "→ Forward" : "← Reverse"}
                </button>
              ))}
            </div>
          </div>
        </div>

        <div className="field-row">
          <label className="field">
            <span>Start</span>
            <input inputMode="numeric" value={startText} onChange={(e) => setStartText(e.target.value)} placeholder="1" />
          </label>
          <label className="field">
            <span>End</span>
            <input inputMode="numeric" value={endText} onChange={(e) => setEndText(e.target.value)} placeholder={String(seqLen)} />
          </label>
          <div className="field length">
            <span>Length</span>
            <output>{length != null ? `${formatBp(length)} bp` : "—"}</output>
          </div>
        </div>
        {record.topology === "circular" && (
          <p className="field-hint">Positions 1–{formatBp(seqLen)}. A start after the end runs across the origin.</p>
        )}
        {multiPart && <p className="field-hint warn">This feature has several parts; saving replaces them with this one range.</p>}

        <div className="field">
          <span>Colour</span>
          <div className="swatches">
            {SWATCHES.map((c) => (
              <button
                key={c}
                type="button"
                className={`swatch-button${c.toLowerCase() === color.toLowerCase() ? " on" : ""}`}
                style={{ background: c }}
                aria-label={`Colour ${c}`}
                onClick={() => {
                  setColor(c);
                  setColorChosen(true);
                }}
              />
            ))}
            <label className="custom-color" title="Choose any colour">
              <input
                type="color"
                value={color}
                onChange={(e) => {
                  setColor(e.target.value);
                  setColorChosen(true);
                }}
              />
            </label>
          </div>
        </div>

        {kind === "CDS" && (
          <label className="check-field">
            <input type="checkbox" checked={showTranslation} onChange={(e) => setShowTranslation(e.target.checked)} />
            Show translation
            {length != null && length % 3 !== 0 && <span className="warn"> · {formatBp(length)} bp is not a whole number of codons</span>}
          </label>
        )}

        {problem && (startText || endText || name) && <p className="field-error">{problem}</p>}

        <div className="modal-buttons">
          {original && (
            <button type="button" className="button danger" onClick={() => deleteFeature(dialog.mode === "edit" ? dialog.index : -1)}>
              Delete
            </button>
          )}
          <span className="spacer" />
          <button type="button" className="button" onClick={() => openFeatureDialog(null)}>
            Cancel
          </button>
          <button type="submit" className="button primary" disabled={!!problem}>
            {original ? "Save" : "Add Feature"}
          </button>
        </div>
      </form>
    </div>
  );
}
