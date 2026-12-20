import { useEffect, useMemo, useRef, useState } from "react";
import { useWorkspace } from "../store";
import { primerLibrary, primerKey } from "../lib/workspaceFile";
import { primerStats } from "../lib/primers";

/** The workspace's primers, one box each: the sequence and what is worth knowing about it. */
export function PrimerBoxes() {
  const docs = useWorkspace((s) => s.docs);
  const selected = useWorkspace((s) => s.selectedPrimer);
  const [tick, setTick] = useState(0);
  const stores = useMemo(() => docs.map((d) => d.store), [docs]);
  useEffect(() => {
    const offs = stores.map((st) => st.subscribe((s, prev) => s.doc.record.primers !== prev.doc.record.primers && setTick((t) => t + 1)));
    return () => offs.forEach((off) => off());
  }, [stores]);
  const primers = useMemo(
    () => primerLibrary(stores.map((st) => ({ record: st.getState().doc.record }))),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [stores, tick],
  );
  const chosen = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    chosen.current?.scrollIntoView?.({ block: "nearest" });
  }, [selected]);

  if (primers.length === 0) return <div className="primer-boxes empty">No primers in this workspace yet.</div>;
  return (
    <div className="primer-boxes">
      {primers.map((p) => {
        const key = primerKey(p);
        const st = primerStats(p.sequence, Math.min(p.sequence.length, Math.max(0, p.end - p.start)));
        return (
          <div key={key} ref={key === selected ? chosen : undefined} className={`primer-box${key === selected ? " selected" : ""}`}>
            <div className="primer-box-name">{p.name}</div>
            <code className="primer-box-seq">{p.sequence}</code>
            <dl>
              <dt>Length</dt>
              <dd>
                {st.length} nt{st.tailLength > 0 ? ` (${st.tailLength} nt tail)` : ""}
              </dd>
              <dt>GC</dt>
              <dd>{st.gc.toFixed(0)}%</dd>
              <dt>Tm</dt>
              <dd>
                {st.tm != null ? `${st.tm} °C` : "n/a"}
                {st.tailLength > 0 && st.tmWhole != null ? ` (${st.tmWhole} °C whole)` : ""}
              </dd>
              <dt>Cognate template</dt>
              <dd>{p.on.length ? p.on.join(", ") : "—"}</dd>
            </dl>
          </div>
        );
      })}
    </div>
  );
}
