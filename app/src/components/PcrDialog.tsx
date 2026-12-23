import { useEffect, useMemo, useState, type FormEvent } from "react";
import { useShallow } from "zustand/react/shallow";
import { openInNewWindow, saveStep, windowKind } from "../api";
import { appSettings } from "../appSettings";
import { pcrStep } from "../lib/steps";
import { StepToggle } from "./StepToggle";
import { useWorkspace } from "../store";
import { formatBp } from "../lib/seq";
import { pcrProblem, pcrProducts, type PcrProduct } from "../lib/pcr";
import type { NebPair } from "../lib/nebTm";
import { useNebTm } from "../lib/useNebTm";
import { useTmOptions } from "./TmSettings";
import type { OpenedFile, Primer } from "../types";

/** A primer to choose from, and the sequence it was found in. */
interface Choice {
  key: string;
  primer: Primer;
  from: string;
}

/** Every primer in the window, whichever sequence holds it. */
function primerChoices(docs: OpenedFile[]): Choice[] {
  const seen = new Set<string>();
  const choices: Choice[] = [];
  docs.forEach((doc, docIndex) => {
    doc.record.primers.forEach((primer, index) => {
      const key = `${primer.name}|${primer.sequence}`;
      if (seen.has(key)) return;
      seen.add(key);
      choices.push({ key: `${docIndex}-${index}`, primer, from: doc.fileName || doc.record.name });
    });
  });
  return choices;
}

/**
 * Simulate PCR: a template and two primers from anywhere in this window, and
 * the fragment they amplify — overhangs, features and all — in a new window.
 */
export function PcrDialog() {
  const open = useWorkspace((s) => s.pcrDialog);
  const openPcrDialog = useWorkspace((s) => s.openPcrDialog);
  const docs = useWorkspace(useShallow((s) => s.docs.map((d) => d.store.getState().doc)));
  const ids = useWorkspace(useShallow((s) => s.docs.map((d) => d.id)));
  const activeId = useWorkspace((s) => s.panes[s.activePane]);
  const activeIndex = useWorkspace((s) => {
    const id = s.panes[s.activePane];
    return Math.max(0, s.docs.findIndex((d) => d.id === id));
  });
  if (!open) return null;
  return (
    <PcrDialogForm
      key={activeId ?? "none"}
      docs={docs}
      ids={ids}
      startAt={activeIndex}
      close={() => openPcrDialog(false)}
    />
  );
}

function PcrDialogForm({ docs, ids, startAt, close }: { docs: OpenedFile[]; ids: number[]; startAt: number; close: () => void }) {
  const choices = useMemo(() => primerChoices(docs), [docs]);
  const [templateIndex, setTemplateIndex] = useState(startAt);
  const template = docs[templateIndex]?.record ?? null;

  // Start from the first forward and first reverse primer, which is usually
  // the pair someone just made.
  const [forwardKey, setForwardKey] = useState(
    () => choices.find((c) => c.primer.strand === "forward")?.key ?? choices[0]?.key ?? "",
  );
  const [reverseKey, setReverseKey] = useState(
    () => choices.find((c) => c.primer.strand === "reverse")?.key ?? choices[1]?.key ?? "",
  );
  const forward = choices.find((c) => c.key === forwardKey)?.primer ?? null;
  const reverse = choices.find((c) => c.key === reverseKey)?.primer ?? null;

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

  const problem = pcrProblem(template, forward, reverse);
  const products: PcrProduct[] = useMemo(
    () => (template && forward && reverse && !problem ? pcrProducts(template, forward, reverse) : []),
    [template, forward, reverse, problem],
  );
  const [pick, setPick] = useState(0);
  useEffect(() => setPick(0), [templateIndex, forwardKey, reverseKey]);
  const product = products[pick] ?? products[0] ?? null;

  // The temperature to run it at, from whichever calculator is chosen.
  const tmOptions = useTmOptions();
  const pair = useMemo<NebPair[]>(() => {
    if (!product) return [];
    const anneal = (whole: string, length: number) => whole.slice(whole.length - length);
    return [
      {
        seq1: anneal(forward!.sequence, product.forward.end - product.forward.start),
        seq2: anneal(reverse!.sequence, product.reverse.end - product.reverse.start),
      },
    ];
  }, [product, forward, reverse]);
  const neb = useNebTm(pair, tmOptions);
  const ta = pair.length ? neb.tm(pair[0])?.ta : undefined;

  const run = async (e: FormEvent) => {
    e.preventDefault();
    if (!product) return;
    close();
    const file = { path: "", fileName: `${product.record.name}.gb`, record: product.record, recordCount: 1 };
    // In a project space the product stays here, ready for the next step; a plain
    // sequence window has nowhere to keep it, so it opens on its own.
    if (windowKind === "workspace") {
      const { addDocument, showNotice, recordManual } = useWorkspace.getState();
      const made = addDocument(file, "generated");
      showNotice(`${product.record.name} added to the project space`);
      // The Manual workflow keeps a record of what was run by hand.
      if (ids[templateIndex] !== undefined) {
        recordManual({
          kind: "pcr",
          inputs: [ids[templateIndex]],
          output: made,
          forward: forward!.name,
          reverse: reverse!.name,
        });
      }
    } else {
      await openInNewWindow(file);
    }
    if (appSettings().saveSteps) await saveStep(pcrStep(template!, forward!, reverse!, product));
  };

  const noProduct = !problem && products.length === 0;

  return (
    <div className="modal-backdrop" onPointerDown={(e) => e.target === e.currentTarget && close()}>
      <form className="modal pcr-dialog" onSubmit={run} aria-label="Simulate PCR">
        <h2>Simulate PCR</h2>

        <label className="field">
          <span>Template</span>
          <select value={templateIndex} onChange={(e) => setTemplateIndex(Number(e.target.value))}>
            {docs.map((doc, i) => (
              <option key={i} value={i}>
                {doc.fileName || doc.record.name} ({formatBp(doc.record.sequence.length)} bp
                {doc.record.topology === "circular" ? ", circular" : ""})
              </option>
            ))}
          </select>
        </label>

        <div className="field-row">
          <label className="field">
            <span>Forward primer</span>
            <select value={forwardKey} onChange={(e) => setForwardKey(e.target.value)}>
              {choices.length ? (
                choices.map((c) => (
                  <option key={c.key} value={c.key}>
                    {c.primer.name} — {c.primer.sequence.length} nt
                  </option>
                ))
              ) : (
                <option value="">no primers in this window</option>
              )}
            </select>
          </label>
          <label className="field">
            <span>Reverse primer</span>
            <select value={reverseKey} onChange={(e) => setReverseKey(e.target.value)}>
              {choices.length ? (
                choices.map((c) => (
                  <option key={c.key} value={c.key}>
                    {c.primer.name} — {c.primer.sequence.length} nt
                  </option>
                ))
              ) : (
                <option value="">no primers in this window</option>
              )}
            </select>
          </label>
        </div>

        {products.length > 1 && (
          <div className="field">
            <span>{products.length} products</span>
            <div className="radio-list site-choices" role="radiogroup" aria-label="Product">
              {products.map((p, i) => (
                <label key={`${p.start}-${p.reverse.start}`}>
                  <input type="radio" name="pcr-product" checked={product === p} onChange={() => setPick(i)} />
                  {formatBp(p.sequence.length)} bp, template {formatBp(p.start + 1)}..
                  {formatBp(((p.start + p.templateLength - 1) % template!.sequence.length) + 1)}
                </label>
              ))}
            </div>
            <p className="field-hint warn">A primer anneals in more than one place, so a PCR would give a mixture.</p>
          </div>
        )}

        <dl className="primer-stats pcr-stats">
          <div>
            <dt>Product</dt>
            <dd>{product ? `${formatBp(product.sequence.length)} bp` : "—"}</dd>
          </div>
          <div>
            <dt>From template</dt>
            <dd>{product ? `${formatBp(product.templateLength)} bp` : "—"}</dd>
          </div>
          <div>
            <dt>Added by primers</dt>
            <dd>{product ? `${product.sequence.length - product.templateLength} nt` : "—"}</dd>
          </div>
          <div>
            <dt>Features kept</dt>
            <dd>{product ? String(product.record.features.length) : "—"}</dd>
          </div>
          <div>
            <dt>Anneal at</dt>
            <dd>{ta != null ? `${ta} °C` : neb.loading ? "…" : "—"}</dd>
          </div>
        </dl>

        {noProduct && (
          <p className="field-error">
            These primers do not make a product on {template?.name}: they face away from each other.
          </p>
        )}
        {problem && <p className="field-error">{problem}</p>}

        <div className="modal-buttons">
          <StepToggle />
          <span className="spacer" />
          <button type="button" className="button" onClick={close}>
            Cancel
          </button>
          <button type="submit" className="button primary" disabled={!product}>
            Run PCR
          </button>
        </div>
      </form>
    </div>
  );
}
