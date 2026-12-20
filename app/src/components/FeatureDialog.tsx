import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { useDoc, useDocStore, type FeatureDialog as FeatureDialogState } from "../store";
import { featureColor, formatBp, kindColor } from "../lib/seq";
import {
  FEATURE_TYPES,
  buildFeature,
  locationSegments,
  orderSegments,
  rangeLength,
  segmentsError,
  segmentsLength,
  type FeatureDraft,
  type Segment,
} from "../lib/featureEdit";
import type { OpenedFile, Strand } from "../types";

/** A segment row as typed: text, so a half-typed number is kept. */
interface SegmentRow {
  start: string;
  end: string;
}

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
    let segments: SegmentRow[] = [{ start: "", end: "" }];
    if (original) {
      const found = locationSegments(original.location, original.strand, seqLen);
      if (found.length) segments = found.map((g) => ({ start: String(g.start), end: String(g.end) }));
    } else if (selection && selection.start !== selection.end) {
      segments = [{ start: String(selection.start + 1), end: String(selection.end === 0 ? seqLen : selection.end) }];
    }
    return {
      name: original?.label ?? "",
      kind: original?.kind ?? "misc_feature",
      segments,
      strand: (original?.strand ?? "forward") as Strand,
      color: original ? featureColor(original) : kindColor("misc_feature"),
      showTranslation: original ? !!original.showTranslation : true,
    };
    // Only when the dialog opens.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dialog]);

  const [name, setName] = useState(initial.name);
  const [kind, setKind] = useState(initial.kind);
  const [rows, setRows] = useState<SegmentRow[]>(initial.segments);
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

  const segments: Segment[] = rows.map((r) => ({ start: Number(r.start), end: Number(r.end) }));
  const rangeMissing = rows.some((r) => r.start.trim() === "" || r.end.trim() === "");
  const rangeProblem = rangeMissing
    ? rows.length > 1
      ? "Enter a start and end for every segment."
      : "Enter a start and end position."
    : segmentsError(segments, seqLen, record.topology);
  const problem = !name.trim() ? "Give the feature a name." : rangeProblem;
  const length = rangeProblem ? null : segmentsLength(segments, seqLen);
  const touched = name || rows.some((r) => r.start || r.end);

  const setRow = (i: number, patch: Partial<SegmentRow>) => setRows((rs) => rs.map((r, k) => (k === i ? { ...r, ...patch } : r)));
  const removeRow = (i: number) => setRows((rs) => rs.filter((_, k) => k !== i));
  const addRow = () => setRows((rs) => [...rs, { start: "", end: "" }]);
  // One segment from the start of the first to the end of the last.
  const mergeRows = () => {
    const ordered = orderSegments(segments, record.topology);
    const first = ordered[0];
    const last = ordered[ordered.length - 1];
    setRows([{ start: String(first.start), end: String(last.end) }]);
  };

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (problem) return;
    const draft: FeatureDraft = { name, kind, segments, strand, color, showTranslation };
    const feature = buildFeature(draft, seqLen, original, record.topology);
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

        <div className="field">
          <span>
            Segments
            <span className="segment-summary">
              {length != null ? <output>{formatBp(length)} bp</output> : "—"} · {rows.length} segment{rows.length === 1 ? "" : "s"}
            </span>
          </span>
          {length != null && (
            <SegmentPreview segments={orderSegments(segments, record.topology)} strand={strand} seqLen={seqLen} color={color} />
          )}
          <table className="segment-table">
            <thead>
              <tr>
                <th>#</th>
                <th>Start</th>
                <th>End</th>
                <th>Size</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {rows.map((r, i) => {
                const a = Number(r.start);
                const b = Number(r.end);
                const ok = r.start.trim() && r.end.trim() && Number.isInteger(a) && Number.isInteger(b) && a >= 1 && b >= 1 && a <= seqLen && b <= seqLen;
                return (
                  <tr key={i}>
                    <td>{i + 1}</td>
                    <td>
                      <input
                        inputMode="numeric"
                        aria-label={`Segment ${i + 1} start`}
                        value={r.start}
                        onChange={(e) => setRow(i, { start: e.target.value })}
                        placeholder="1"
                      />
                    </td>
                    <td>
                      <input
                        inputMode="numeric"
                        aria-label={`Segment ${i + 1} end`}
                        value={r.end}
                        onChange={(e) => setRow(i, { end: e.target.value })}
                        placeholder={String(seqLen)}
                      />
                    </td>
                    <td className="segment-size">{ok ? formatBp(rangeLength(a, b, seqLen)) : "—"}</td>
                    <td>
                      <button
                        type="button"
                        className="segment-remove"
                        aria-label={`Remove segment ${i + 1}`}
                        title="Remove segment"
                        disabled={rows.length === 1}
                        onClick={() => removeRow(i)}
                      >
                        ×
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          <div className="segment-buttons">
            <button type="button" className="button" onClick={addRow}>
              + Add Segment
            </button>
            <button type="button" className="button" onClick={mergeRows} disabled={rows.length < 2 || !!rangeProblem}>
              Merge Segments
            </button>
          </div>
        </div>
        <p className="field-hint">
          Positions 1–{formatBp(seqLen)}, inclusive. Use several segments for a feature in pieces, such as exons around
          an intron{record.topology === "circular" ? "; a start after the end runs across the origin" : ""}.
        </p>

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

        {problem && touched && <p className="field-error">{problem}</p>}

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

/** The segments drawn to scale, joined by a thin line across the gaps. */
function SegmentPreview({ segments, strand, seqLen, color }: { segments: Segment[]; strand: Strand; seqLen: number; color: string }) {
  // Unwrap along the top strand so pieces after the origin follow on.
  let cursor = 0;
  const pieces = segments.map((g, i) => {
    let from = g.start - 1;
    while (i > 0 && from < cursor) from += seqLen;
    const to = from + rangeLength(g.start, g.end, seqLen);
    cursor = to;
    return { from, to, g };
  });
  const lo = pieces[0].from;
  const hi = pieces[pieces.length - 1].to;
  const W = 400;
  const pad = 14;
  const x = (p: number) => pad + ((p - lo) / Math.max(1, hi - lo)) * (W - 2 * pad);
  const y = 26;
  const h = 10;
  const tip = 6;
  return (
    <svg className="segment-preview" viewBox={`0 0 ${W} 46`} role="img" aria-label="Segment preview">
      {pieces.slice(1).map((p, i) => (
        <line key={`gap-${i}`} x1={x(pieces[i].to)} x2={x(p.from)} y1={y} y2={y} stroke={color} strokeWidth={1.5} />
      ))}
      {pieces.map((p, i) => {
        const x0 = x(p.from);
        const x1 = Math.max(x(p.to), x0 + 2);
        const head = strand === "forward" ? i === pieces.length - 1 : i === 0;
        const t = head ? Math.min(tip, x1 - x0) : 0;
        const d =
          strand === "forward"
            ? `M${x0},${y - h / 2} H${x1 - t} L${x1},${y} L${x1 - t},${y + h / 2} H${x0} Z`
            : `M${x1},${y - h / 2} H${x0 + t} L${x0},${y} L${x0 + t},${y + h / 2} H${x1} Z`;
        return (
          <g key={i}>
            <path d={d} fill={color} stroke="rgba(0,0,0,0.35)" strokeWidth={0.75} />
            {(i === 0 || pieces.length <= 4) && (
              <text x={x0} y={y - h / 2 - 4} textAnchor={i === 0 ? "start" : "middle"} className="segment-tick">
                {formatBp(p.g.start)}
              </text>
            )}
            {(i === pieces.length - 1 || pieces.length <= 4) && (
              <text x={x1} y={y + h / 2 + 12} textAnchor={i === pieces.length - 1 ? "end" : "middle"} className="segment-tick">
                {formatBp(p.g.end)}
              </text>
            )}
          </g>
        );
      })}
    </svg>
  );
}
