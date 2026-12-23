import { useEffect, useMemo, useState, type FormEvent } from "react";
import { useShallow } from "zustand/react/shallow";
import { openInNewWindow, saveStep, windowKind } from "../api";
import { appSettings } from "../appSettings";
import { ligationStep } from "../lib/steps";
import { StepToggle } from "./StepToggle";
import { useWorkspace } from "../store";
import { formatBp } from "../lib/seq";
import { endDetail, endText } from "../lib/digest";
import { ligateProblem, ligations, MAX_PARTS, partOf, type Product } from "../lib/ligate";
import type { OpenedFile, SeqRecord } from "../types";

/**
 * Ligate: add the fragments to join, and every way they go together is
 * worked out — circles first, since that is usually the point. The one you
 * pick opens in a new window.
 */
export function LigateDialog() {
  const open = useWorkspace((s) => s.ligateDialog);
  const openLigateDialog = useWorkspace((s) => s.openLigateDialog);
  const docs = useWorkspace(useShallow((s) => s.docs.map((d) => d.store.getState().doc)));
  const ids = useWorkspace(useShallow((s) => s.docs.map((d) => d.id)));
  const activeId = useWorkspace((s) => s.panes[s.activePane]);
  if (!open) return null;
  return <LigateForm key={activeId ?? "none"} docs={docs} ids={ids} close={() => openLigateDialog(false)} />;
}

function LigateForm({ docs, ids, close }: { docs: OpenedFile[]; ids: number[]; close: () => void }) {
  /** Which sequences have been added, by their place in the window's list. */
  const [added, setAdded] = useState<number[]>([]);
  const [toAdd, setToAdd] = useState(0);
  const [pick, setPick] = useState(0);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        close();
      }
    };
    document.addEventListener("keydown", onKey, true);
    return () => document.removeEventListener("keydown", onKey, true);
  }, [close]);

  const records = useMemo(
    () => added.map((i) => docs[i]?.record).filter((r): r is SeqRecord => !!r),
    [added, docs],
  );
  const problem = added.length ? ligateProblem(records) : "Add the fragments to ligate.";
  const products: Product[] = useMemo(() => (problem ? [] : ligations(records)), [records, problem]);
  useEffect(() => setPick(0), [added]);
  const product = products[pick] ?? products[0] ?? null;

  const add = () => {
    if (docs[toAdd] && added.length < MAX_PARTS) setAdded((was) => [...was, toAdd]);
  };

  const run = async (e: FormEvent) => {
    e.preventDefault();
    if (!product) return;
    close();
    const file = { path: "", fileName: `${product.record.name}.gb`, record: product.record, recordCount: 1 };
    // What a ligation makes is usually the point of the whole thing, so in a
    // project space it stays as an output rather than going off to its own window.
    if (windowKind === "workspace") {
      const { addDocument, showNotice, recordManual } = useWorkspace.getState();
      const made = addDocument(file, "final");
      showNotice(`${product.record.name} added to the project space`);
      const parts = added.map((i) => ids[i]);
      if (parts.every((id) => id !== undefined)) {
        recordManual({ kind: "ligate", inputs: parts, output: made, pick: products.indexOf(product) + 1 });
      }
    } else {
      await openInNewWindow(file);
    }
    if (appSettings().saveSteps) await saveStep(ligationStep(records, product));
  };

  return (
    <div className="modal-backdrop" onPointerDown={(e) => e.target === e.currentTarget && close()}>
      <form className="modal ligate-dialog" onSubmit={run} aria-label="Ligate">
        <h2>Ligate</h2>

        <div className="field">
          <span>Fragments</span>
          <div className="ligate-parts">
            {added.map((docIndex, row) => {
              const record = docs[docIndex]?.record;
              if (!record) return null;
              const part = partOf(record);
              return (
                <div className="ligate-part" key={`${docIndex}-${row}`}>
                  <span className="part-name">{record.name}</span>
                  <span className="part-size">{formatBp(record.sequence.length)} bp</span>
                  <span className="part-ends" title={`${endDetail(part.left)}\n${endDetail(part.right)}`}>
                    {endText(part.left)} / {endText(part.right)}
                  </span>
                  <button
                    type="button"
                    className="link-button"
                    aria-label={`Remove ${record.name}`}
                    onClick={() => setAdded((was) => was.filter((_, k) => k !== row))}
                  >
                    Remove
                  </button>
                </div>
              );
            })}
            {!added.length && <p className="empty-note">Nothing added yet.</p>}
          </div>
          <div className="ligate-add">
            <select aria-label="Sequence to add" value={toAdd} onChange={(e) => setToAdd(Number(e.target.value))}>
              {docs.map((doc, i) => (
                <option key={i} value={i}>
                  {doc.fileName || doc.record.name} ({formatBp(doc.record.sequence.length)} bp
                  {doc.record.topology === "circular" ? ", circular" : ""})
                </option>
              ))}
            </select>
            <button type="button" className="button" onClick={add} disabled={!docs.length || added.length >= MAX_PARTS}>
              Add fragment
            </button>
          </div>
        </div>

        {products.length > 0 && (
          <div className="field">
            <span>
              {products.length} way{products.length === 1 ? "" : "s"} to join them
            </span>
            <div className="radio-list product-list" role="radiogroup" aria-label="Product">
              {products.map((p, i) => (
                <label key={`${p.circular}-${p.order.map((o) => `${o.index}${o.flipped}`).join()}`}>
                  <input type="radio" name="ligation" checked={product === p} onChange={() => setPick(i)} />
                  <span className="product-shape">{p.circular ? "circular" : "linear"}</span>
                  <span className="product-size">{formatBp(p.sequence.length)} bp</span>
                  <span className="product-order">
                    {p.order
                      .map((o) => `${docs[added[o.index]]?.record.name ?? "?"}${o.flipped ? " (flipped)" : ""}`)
                      .join(" → ")}
                  </span>
                </label>
              ))}
            </div>
          </div>
        )}

        <dl className="primer-stats pcr-stats">
          <div>
            <dt>Product</dt>
            <dd>{product ? `${formatBp(product.sequence.length)} bp` : "—"}</dd>
          </div>
          <div>
            <dt>Shape</dt>
            <dd>{product ? (product.circular ? "circular" : "linear") : "—"}</dd>
          </div>
          <div>
            <dt>Joins</dt>
            <dd>{product ? product.joins.map((j) => endText(j)).join(", ") : "—"}</dd>
          </div>
          <div>
            <dt>Features kept</dt>
            <dd>{product ? String(product.record.features.length) : "—"}</dd>
          </div>
        </dl>

        {problem && <p className="field-error">{problem}</p>}
        {!problem && !products.length && (
          <p className="field-error">
            These ends do not go together: nothing here anneals to anything else. Check they were cut with enzymes that
            leave matching overhangs.
          </p>
        )}

        <div className="modal-buttons">
          <StepToggle />
          <span className="spacer" />
          <button type="button" className="button" onClick={close}>
            Cancel
          </button>
          <button type="submit" className="button primary" disabled={!product}>
            Ligate
          </button>
        </div>
      </form>
    </div>
  );
}
