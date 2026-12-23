import { useEffect, useMemo, useRef, useState } from "react";
import { useWorkspace } from "../store";
import { primerLibrary, primerKey } from "../lib/workspaceFile";
import { primerStats } from "../lib/primers";
import { writeClipboard } from "../copyCommands";
import { exportPrimersTsv } from "../api";
import { PrimerRepositoryDialog } from "./PrimerRepositoryDialog";
import type { LibraryPrimer } from "../lib/workspaceFile";

/** The project space's primers, one box each: the sequence and what is worth knowing about it. */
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

  const groups = useWorkspace((s) => s.primerGroups);
  const groupOf = useWorkspace((s) => s.primerGroupOf);
  const [repoOpen, setRepoOpen] = useState(false);
  const { removePrimerGroup, setPrimerGroup } = useWorkspace.getState();

  const repoButton = (
    <button type="button" onClick={() => setRepoOpen(true)} title="Every primer made in the app">
      Repository
    </button>
  );
  if (primers.length === 0)
    return (
      <div className="primer-boxes empty">
        <div className="primer-bar">{repoButton}</div>
        No primers in this project space yet.
        {repoOpen && <PrimerRepositoryDialog onClose={() => setRepoOpen(false)} />}
      </div>
    );
  const sections: { name: string | null; items: LibraryPrimer[] }[] = [
    ...groups.map((name) => ({ name, items: primers.filter((p) => groupOf[primerKey(p)] === name) })),
    { name: null, items: primers.filter((p) => !groups.includes(groupOf[primerKey(p)])) },
  ];
  return (
    <div className="primer-boxes">
      <div className="primer-bar">
        <span className="primer-bar-gap" />
        {repoButton}
        <button type="button" onClick={() => void exportPrimersTsv()} title="Save every primer as a .tsv table">
          Export TSV
        </button>
      </div>
      {repoOpen && <PrimerRepositoryDialog onClose={() => setRepoOpen(false)} />}
      {sections.map((sec) =>
        sec.name === null && sec.items.length === 0 ? null : (
          <section key={sec.name ?? "\u0000none"} className="primer-section">
            {(sec.name !== null || groups.length > 0) && (
              <h3 className="primer-section-head">
                {sec.name ?? "No group"} <span className="primer-section-count">{sec.items.length}</span>
                {sec.name !== null && (
                  <button type="button" className="primer-section-remove" title="Remove this group (its primers stay)" onClick={() => removePrimerGroup(sec.name!)}>
                    ×
                  </button>
                )}
              </h3>
            )}
            <div className="primer-grid">{sec.items.map(renderBox)}</div>
          </section>
        ),
      )}
    </div>
  );

  function renderBox(p: LibraryPrimer) {
        const key = primerKey(p);
        const st = primerStats(p.sequence, Math.min(p.sequence.length, Math.max(0, p.end - p.start)));
        return (
          <div key={key} ref={key === selected ? chosen : undefined} className={`primer-box${key === selected ? " selected" : ""}`}>
            <button
              type="button"
              className="primer-box-copy"
              title="Copy sequence, 5′→3′"
              aria-label={`Copy ${p.name} sequence`}
              onClick={() => {
                const { showNotice } = useWorkspace.getState();
                writeClipboard(p.sequence).then(
                  () => showNotice(`Copied ${p.name} (${p.sequence.length} nt, 5′→3′)`),
                  () => showNotice("Couldn't copy to the clipboard."),
                );
              }}
            >
              Copy
            </button>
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
            <GroupPicker value={groups.includes(groupOf[key]) ? groupOf[key] : ""} groups={groups} onPick={(g) => setPrimerGroup(key, g)} />
          </div>
        );
  }
}

const NEW_GROUP = "\u0000new";

/** A card's group: pick one, or choose "+ New group…" and type its name. */
function GroupPicker({ value, groups, onPick }: { value: string; groups: string[]; onPick: (group: string | null) => void }) {
  const [creating, setCreating] = useState(false);
  const [name, setName] = useState("");
  const done = (accept: boolean) => {
    if (accept && name.trim()) onPick(name.trim());
    setCreating(false);
    setName("");
  };
  return (
    <label className="primer-box-group">
      Group
      {creating ? (
        <input
          autoFocus
          value={name}
          placeholder="New group name"
          aria-label="New group name"
          onChange={(e) => setName(e.target.value)}
          onBlur={() => done(true)}
          onKeyDown={(e) => {
            if (e.key === "Enter") done(true);
            if (e.key === "Escape") done(false);
          }}
        />
      ) : (
        <select
          value={value}
          onChange={(e) => (e.target.value === NEW_GROUP ? setCreating(true) : onPick(e.target.value || null))}
        >
          <option value="">None</option>
          {groups.map((g) => (
            <option key={g} value={g}>
              {g}
            </option>
          ))}
          <option value={NEW_GROUP}>+ New group…</option>
        </select>
      )}
    </label>
  );
}
