import { useEffect, useMemo, useState, type FormEvent } from "react";
import { useShallow } from "zustand/react/shallow";
import { alignTrace, chooseTraceFile } from "../api";
import { formatBp } from "../lib/seq";
import { alignmentSummary, placeText, placeTrace, traceProblem } from "../lib/trace";
import { activeDocStore, useWorkspace } from "../store";
import type { Alignment, OpenedFile, Trace } from "../types";

/** A trace to choose from: one already open, or one read off disk here. */
interface Candidate {
  key: string;
  name: string;
  trace: Trace;
  path: string | null;
}

/**
 * Add Trace: put a Sanger read on the sequence. Where it sits is worked out
 * by the Rust core, which tries both strands, so a read taken off the bottom
 * strand lands the right way round without being asked.
 */
export function TraceDialog() {
  const open = useWorkspace((s) => s.traceDialog);
  const openTraceDialog = useWorkspace((s) => s.openTraceDialog);
  const docs = useWorkspace(useShallow((s) => s.docs.map((d) => d.store.getState().doc)));
  const activeId = useWorkspace((s) => s.panes[s.activePane]);
  if (!open) return null;
  return <TraceForm key={activeId ?? "none"} docs={docs} close={() => openTraceDialog(false)} />;
}

function TraceForm({ docs, close }: { docs: OpenedFile[]; close: () => void }) {
  const store = activeDocStore();
  const target = store?.getState().doc.record ?? null;
  const [picked, setPicked] = useState<string>("");
  const [opened, setOpened] = useState<Candidate[]>([]);
  const [alignment, setAlignment] = useState<Alignment | null>(null);
  const [looking, setLooking] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);
  const [mark, setMark] = useState(true);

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

  // Traces already open in this window, plus any opened from here.
  const candidates: Candidate[] = useMemo(() => {
    const fromDocs = docs
      .filter((d) => d.record.trace)
      .map((d) => ({ key: `doc:${d.path || d.record.name}`, name: d.record.name, trace: d.record.trace!, path: d.path || null }));
    return [...fromDocs, ...opened];
  }, [docs, opened]);

  const chosen = candidates.find((c) => c.key === picked) ?? candidates[0] ?? null;
  const problem = traceProblem(target, chosen?.trace ?? null);

  // Look for the read on the sequence whenever the choice changes.
  useEffect(() => {
    let dropped = false;
    setAlignment(null);
    setFailed(null);
    if (!target || !chosen || problem) return;
    setLooking(true);
    alignTrace(target, chosen.trace.sequence)
      .then((found) => {
        if (dropped) return;
        setAlignment(found);
        if (!found) setFailed(`${chosen.trace.name} does not match ${target.name} anywhere.`);
      })
      .catch((err) => !dropped && setFailed(String(err)))
      .finally(() => !dropped && setLooking(false));
    return () => {
      dropped = true;
    };
  }, [target, chosen, problem]);

  const browse = async () => {
    const file = await chooseTraceFile();
    if (!file?.record.trace) return;
    const candidate: Candidate = {
      key: `file:${file.path}`,
      name: file.record.name,
      trace: file.record.trace,
      path: file.path || null,
    };
    setOpened((was) => [...was.filter((c) => c.key !== candidate.key), candidate]);
    setPicked(candidate.key);
  };

  const add = (e: FormEvent) => {
    e.preventDefault();
    if (!store || !chosen || !alignment) return;
    store.getState().addTrace(placeTrace(chosen.trace, alignment, chosen.path), { mark });
    close();
  };

  return (
    <div className="modal-backdrop" onPointerDown={(e) => e.target === e.currentTarget && close()}>
      <form className="modal trace-dialog" onSubmit={add} aria-label="Add trace">
        <h2>Add Trace</h2>

        <div className="field">
          <label htmlFor="trace-choice">Trace</label>
          <div className="trace-choose">
            <select
              id="trace-choice"
              value={chosen?.key ?? ""}
              onChange={(e) => setPicked(e.target.value)}
              disabled={!candidates.length}
            >
              {!candidates.length && <option value="">No trace files open</option>}
              {candidates.map((c) => (
                <option key={c.key} value={c.key}>
                  {c.trace.name} ({c.trace.sequence.length} bases)
                </option>
              ))}
            </select>
            <button type="button" className="button" onClick={browse}>
              Open .ab1…
            </button>
          </div>
        </div>

        <dl className="primer-stats">
          <div>
            <dt>Sequence</dt>
            <dd>{target ? `${target.name} (${formatBp(target.sequence.length)} bp)` : "—"}</dd>
          </div>
          <div>
            <dt>Sits at</dt>
            <dd>{alignment && target ? placeText(alignment, target.sequence.length) : looking ? "looking…" : "—"}</dd>
          </div>
          <div>
            <dt>Strand</dt>
            <dd>{alignment ? (alignment.strand === "forward" ? "top" : "bottom (turned over)") : "—"}</dd>
          </div>
          <div>
            <dt>Fit</dt>
            <dd>{alignment ? alignmentSummary(alignment) : "—"}</dd>
          </div>
        </dl>

        {problem && <p className="field-error">{problem}</p>}
        {!problem && failed && <p className="field-error">{failed}</p>}

        <div className="modal-buttons">
          <label className="settings-toggle">
            <input type="checkbox" checked={mark} onChange={(e) => setMark(e.target.checked)} />
            Mark where it sits with a feature
          </label>
          <span className="spacer" />
          <button type="button" className="button" onClick={close}>
            Cancel
          </button>
          <button type="submit" className="button primary" disabled={!alignment}>
            Add
          </button>
        </div>
      </form>
    </div>
  );
}
