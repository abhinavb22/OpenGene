import { useDoc } from "../store";
import { formatBp, gcPercent, selectedBases, selectionLength } from "../lib/seq";
import { orfsFor } from "../lib/orfs";
import { UpdateButton } from "./UpdateButton";

export function StatusBar() {
  const doc = useDoc((s) => s.doc);
  const selection = useDoc((s) => s.selection);
  const selectedFeature = useDoc((s) => s.selectedFeature);
  const selectedCodons = useDoc((s) => s.selectedCodons);
  const showOrfs = useDoc((s) => s.showOrfs);
  const orfFrames = useDoc((s) => s.orfFrames);
  const orfMinLength = useDoc((s) => s.orfMinLength);
  const view = useDoc((s) => s.view);
  const locked = useDoc((s) => s.locked);
  const showComplement = useDoc((s) => s.showComplement);
  const toggleLocked = useDoc((s) => s.toggleLocked);
  const toggleComplement = useDoc((s) => s.toggleComplement);
  if (!doc) return <footer className="statusbar"><UpdateButton /></footer>;

  const { record } = doc;
  const seqLen = record.sequence.length;
  const warnings = record.warnings ?? [];

  let selectionText = "";
  if (selection && selection.start === selection.end) {
    selectionText = `Position ${formatBp(selection.start)}`;
  } else if (selection) {
    const len = selectionLength(selection, seqLen);
    const gc = gcPercent(selectedBases(selection, record.sequence));
    const name = selectedFeature != null ? `${record.features[selectedFeature].label} · ` : "";
    const aa = selectedCodons ? `${formatBp(selectedCodons.length)} aa · ` : "";
    selectionText = `${name}${aa}${formatBp(selection.start + 1)}..${formatBp(selection.end)} · ${formatBp(len)} bp · GC ${gc.toFixed(1)}%`;
  }

  return (
    <footer className="statusbar">
      <UpdateButton />
      <span>
        {formatBp(seqLen)} bp · {record.topology} · {record.features.filter((f) => f.kind !== "source").length} features ·
        GC {gcPercent(record.sequence).toFixed(1)}%
        {doc.recordCount > 1 && ` · showing record 1 of ${doc.recordCount}`}
        {showOrfs && view === "sequence" && ` · ${orfsFor(record, orfFrames, orfMinLength).length} ORFs of at least ${orfMinLength} aa`}
      </span>
      {warnings.length > 0 && (
        <span className="warning" title={warnings.join("\n")}>
          ⚠ {warnings.length} {warnings.length === 1 ? "warning" : "warnings"}
        </span>
      )}
      <span className="spacer" />
      <span className="selection-info">{selectionText}</span>
      {view === "sequence" && (
        <>
          <label
            className="toggle"
            title={
              locked
                ? "Untick to type, paste or delete bases in the sequence"
                : "Type, paste or delete bases at the cursor; right-click to add to the bottom strand"
            }
          >
            <input type="checkbox" checked={locked} onChange={toggleLocked} />
            Locked
          </label>
          <label className="toggle">
            <input type="checkbox" checked={showComplement} onChange={toggleComplement} />
            Both strands
          </label>
        </>
      )}
    </footer>
  );
}
