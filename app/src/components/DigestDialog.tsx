import { useEffect, useMemo, useState, type FormEvent } from "react";
import { useShallow } from "zustand/react/shallow";
import { openInNewWindow, saveStep, windowKind } from "../api";
import { appSettings } from "../appSettings";
import { digestStep } from "../lib/steps";
import { StepToggle } from "./StepToggle";
import { useWorkspace } from "../store";
import { formatBp } from "../lib/seq";
import { cutsOf, digest, digestProblem, endDetail, endText, enzymeChoices, type Fragment } from "../lib/digest";
import { bySize } from "../lib/protocol";
import type { EnzymeGroup } from "../lib/enzymes";
import type { OpenedFile } from "../types";

/**
 * Digest: one sequence, one or more enzymes, and the fragments they cut it
 * into. Tick the fragments you want and they join this project space, ready to
 * ligate — each remembers the ends it was cut with. In a plain sequence
 * window, with no project space to put them in, they open in windows of their own.
 */
export function DigestDialog() {
  const open = useWorkspace((s) => s.digestDialog);
  const openDigestDialog = useWorkspace((s) => s.openDigestDialog);
  const docs = useWorkspace(useShallow((s) => s.docs.map((d) => d.store.getState().doc)));
  const ids = useWorkspace(useShallow((s) => s.docs.map((d) => d.id)));
  const activeId = useWorkspace((s) => s.panes[s.activePane]);
  const activeIndex = useWorkspace((s) => {
    const id = s.panes[s.activePane];
    return Math.max(0, s.docs.findIndex((d) => d.id === id));
  });
  if (!open) return null;
  return <DigestForm key={activeId ?? "none"} docs={docs} ids={ids} startAt={activeIndex} close={() => openDigestDialog(false)} />;
}

function DigestForm({ docs, ids, startAt, close }: { docs: OpenedFile[]; ids: number[]; startAt: number; close: () => void }) {
  const [sourceIndex, setSourceIndex] = useState(startAt);
  const source = docs[sourceIndex]?.record ?? null;
  const [chosen, setChosen] = useState<string[]>([]);
  const [search, setSearch] = useState("");
  const [picked, setPicked] = useState<number[]>([0]);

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

  // Every enzyme that cuts this sequence, rarest cutters first.
  const choices = useMemo(() => (source ? enzymeChoices(source, "commercial") : []), [source]);
  useEffect(() => {
    setChosen([]);
    setPicked([0]);
  }, [sourceIndex]);

  const enzymes = useMemo(
    () => chosen.map((name) => choices.find((c) => c.name === name)?.group).filter((g): g is EnzymeGroup => !!g),
    [chosen, choices],
  );
  const cuts = useMemo(() => (source && enzymes.length ? cutsOf(source, enzymes) : []), [source, enzymes]);
  const problem = digestProblem(source, enzymes, cuts);
  const fragments: Fragment[] = useMemo(
    () => (source && enzymes.length && !problem ? digest(source, enzymes) : []),
    [source, enzymes, problem],
  );
  useEffect(() => setPicked(fragments.length ? [0] : []), [fragments]);

  const shown = useMemo(() => {
    const term = search.trim().toLowerCase();
    const list = term ? choices.filter((c) => c.group.names.some((n) => n.toLowerCase().includes(term))) : choices;
    return list.slice(0, 120);
  }, [choices, search]);

  const toggle = (name: string) =>
    setChosen((was) => (was.includes(name) ? was.filter((n) => n !== name) : [...was, name]));
  const togglePick = (i: number) =>
    setPicked((was) => (was.includes(i) ? was.filter((k) => k !== i) : [...was, i].sort((a, b) => a - b)));

  const run = async (e: FormEvent) => {
    e.preventDefault();
    const wanted = picked.map((i) => fragments[i]).filter(Boolean);
    if (!wanted.length) return;
    close();
    const { addDocument, showNotice, recordManual } = useWorkspace.getState();
    const made: number[] = [];
    for (const fragment of wanted) {
      const file = { path: "", fileName: `${fragment.record.name}.gb`, record: fragment.record, recordCount: 1 };
      if (windowKind === "workspace") made.push(addDocument(file, "generated"));
      else await openInNewWindow(file);
    }
    if (windowKind === "workspace") {
      showNotice(`${wanted.length} fragment${wanted.length === 1 ? "" : "s"} added to the project space`);
      // One step a fragment kept, each numbered as a workflow numbers them: biggest first.
      const order = bySize(fragments);
      const names = enzymes.map((e) => e.names[0]);
      if (ids[sourceIndex] !== undefined) {
        wanted.forEach((fragment, i) =>
          recordManual({
            kind: "digest",
            inputs: [ids[sourceIndex]],
            output: made[i],
            enzymes: names,
            pick: order.indexOf(fragment) + 1,
          }),
        );
      }
    }
    if (appSettings().saveSteps) {
      await saveStep(digestStep(source!, enzymes.map((e) => e.names[0]), wanted, fragments));
    }
  };

  return (
    <div className="modal-backdrop" onPointerDown={(e) => e.target === e.currentTarget && close()}>
      <form className="modal digest-dialog" onSubmit={run} aria-label="Digest">
        <h2>Digest</h2>

        <label className="field">
          <span>Sequence</span>
          <select value={sourceIndex} onChange={(e) => setSourceIndex(Number(e.target.value))}>
            {docs.map((doc, i) => (
              <option key={i} value={i}>
                {doc.fileName || doc.record.name} ({formatBp(doc.record.sequence.length)} bp
                {doc.record.topology === "circular" ? ", circular" : ""})
              </option>
            ))}
          </select>
        </label>

        <div className="field">
          <span>Enzymes</span>
          <input
            className="enzyme-search"
            type="search"
            placeholder="Search enzymes"
            aria-label="Search enzymes"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
          <div className="enzyme-list" role="group" aria-label="Enzymes">
            {shown.map((c) => (
              <label key={c.name} className={chosen.includes(c.name) ? "chosen" : ""}>
                <input type="checkbox" checked={chosen.includes(c.name)} onChange={() => toggle(c.name)} />
                <span className="enzyme-name">{c.name}</span>
                <span className="enzyme-site">{c.group.site}</span>
                <span className="enzyme-cuts">{c.cuts === 1 ? "1 cut" : `${c.cuts} cuts`}</span>
              </label>
            ))}
            {!shown.length && <p className="empty-note">No enzyme here cuts this sequence.</p>}
          </div>
        </div>

        {fragments.length > 0 && (
          <div className="field">
            <span>
              {fragments.length} fragment{fragments.length === 1 ? "" : "s"}
            </span>
            <div className="fragment-list" role="group" aria-label="Fragments">
              {fragments.map((f, i) => (
                <label key={`${f.start}-${f.sequence.length}`} className={picked.includes(i) ? "chosen" : ""}>
                  <input type="checkbox" checked={picked.includes(i)} onChange={() => togglePick(i)} />
                  <span className="fragment-size">{formatBp(f.sequence.length)} bp</span>
                  <span className="fragment-ends" title={`${endDetail(f.left)}\n${endDetail(f.right)}`}>
                    {endText(f.left)} / {endText(f.right)}
                  </span>
                  <span className="fragment-where">
                    {formatBp(f.start + 1)}..{formatBp(((f.start + f.sequence.length - 1) % source!.sequence.length) + 1)}
                  </span>
                  <span className="fragment-features">
                    {f.record.features.length} feature{f.record.features.length === 1 ? "" : "s"}
                  </span>
                </label>
              ))}
            </div>
          </div>
        )}

        {problem && <p className="field-error">{problem}</p>}

        <div className="modal-buttons">
          <StepToggle />
          <span className="spacer" />
          <button type="button" className="button" onClick={close}>
            Cancel
          </button>
          <button type="submit" className="button primary" disabled={!picked.length || !fragments.length}>
            {picked.length > 1 ? `Keep ${picked.length} fragments` : "Keep fragment"}
          </button>
        </div>
      </form>
    </div>
  );
}
