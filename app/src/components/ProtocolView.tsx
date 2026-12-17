import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useShallow } from "zustand/react/shallow";
import { saveProtocol } from "../api";
import { enzymeChoices } from "../lib/digest";
import { formatBp } from "../lib/seq";
import {
  addStep,
  connect,
  disconnect,
  levels,
  maxInputs,
  newStep,
  removeStep,
  runProtocol,
  runSummary,
  setStep,
  stepLabel,
  wouldCycle,
  type Catalogue,
  type Protocol,
  type ProtocolRun,
  type Step,
  type StepKind,
  type StepResult,
} from "../lib/protocol";
import { activeProtocol, useWorkspace } from "../store";
import type { Primer, SeqRecord } from "../types";

/** Where a card sits, measured after it is drawn, so the joins can be drawn between them. */
interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
}

/**
 * A workflow: a cloning design as steps that feed one another. Every change
 * runs the whole thing again, so the design is checked as it is built rather
 * than when it is finished.
 */
export function ProtocolView() {
  const protocol = useWorkspace(activeProtocol);
  const setProtocol = useWorkspace((s) => s.setProtocol);
  const title = useWorkspace((s) => s.workflows.find((w) => w.id === s.activeWorkflow)?.name ?? "Workflow");
  // Ids and records are read separately: each is a list of values that keep
  // their identity between renders, which a list of fresh wrappers would not.
  const ids = useWorkspace(useShallow((s) => s.docs.map((d) => d.id)));
  const records = useWorkspace(useShallow((s) => s.docs.map((d) => d.store.getState().doc.record)));
  const enzymeSet = useWorkspace((s) => s.docs[0]?.store.getState().enzymeSet ?? "commercial");
  const [selected, setSelected] = useState<string | null>(null);

  const catalogue: Catalogue = useMemo(() => {
    const primers: Primer[] = [];
    for (const record of records) {
      for (const primer of record.primers ?? []) {
        if (!primers.some((p) => p.name === primer.name)) primers.push(primer);
      }
    }
    return {
      sequences: records.map((record, i) => ({ id: String(ids[i]), name: record.name, record })),
      primers,
      enzymeSet,
    };
  }, [ids, records, enzymeSet]);

  const run: ProtocolRun = useMemo(() => runProtocol(protocol, catalogue), [protocol, catalogue]);

  // Steps sit in columns: a step one column right of whatever feeds it.
  const columns = useMemo(() => {
    const depth = levels(protocol);
    const out: Step[][] = [];
    for (const step of protocol.steps) {
      const column = depth.get(step.id) ?? 0;
      (out[column] ??= []).push(step);
    }
    return out.map((c) => c ?? []);
  }, [protocol]);

  // Cards and their + buttons are laid out by the browser; the joins are
  // drawn from where they land. Each is held under a key — "card:ID" or
  // "plus:ID" — and measured against the chart itself.
  const flow = useRef<HTMLDivElement>(null);
  const spots = useRef(new Map<string, HTMLElement>());
  const [boxes, setBoxes] = useState<Record<string, Box>>({});
  const hold = (key: string) => (element: HTMLElement | null) => {
    if (element) spots.current.set(key, element);
    else spots.current.delete(key);
  };
  useLayoutEffect(() => {
    const parent = flow.current;
    if (!parent) return;
    const measure = () => {
      const base = parent.getBoundingClientRect();
      const next: Record<string, Box> = {};
      for (const [key, element] of spots.current) {
        const box = element.getBoundingClientRect();
        next[key] = { x: box.left - base.left, y: box.top - base.top, width: box.width, height: box.height };
      }
      setBoxes((was) => (JSON.stringify(was) === JSON.stringify(next) ? was : next));
    };
    measure();
    const watch = new ResizeObserver(measure);
    watch.observe(parent);
    for (const element of spots.current.values()) watch.observe(element);
    return () => watch.disconnect();
  }, [protocol, run]);

  /** What to call a step elsewhere on the chart: its kind, and what it made. */
  const nameOf = (id: string): string => {
    const step = protocol.steps.find((s) => s.id === id);
    if (!step) return "gone";
    const label = stepLabel(step.kind);
    if (step.kind === "source") {
      const found = catalogue.sequences.find((seq) => seq.id === step.source);
      return found ? `${label}: ${found.name}` : label;
    }
    const made = run.results[id]?.record;
    return made ? `${label}: ${made.name}` : label;
  };

  const add = (kind: StepKind, from: string | null) => {
    const step = newStep(kind, from && kind !== "source" ? [from] : []);
    setProtocol(addStep(protocol, step));
    setSelected(step.id);
  };

  /** What the + on a card offers: the kinds that take a sequence in. A design
   *  starts from a sequence instead, which the + on the first level adds. */
  const AFTER: StepKind[] = ["pcr", "digest", "ligate"];

  const broken = run.failed.length > 0 || run.cyclic;

  return (
    <div className="protocol-view">
      <div className="protocol-bar">
        <span className="protocol-title">{title}</span>
        <span className="spacer" />
        <span className={broken ? "protocol-summary bad" : "protocol-summary"} role="status">
          {runSummary(protocol, run)}
        </span>
        {protocol.steps.length > 0 && (
          <>
            <button
              className="link-button"
              onClick={() => void saveProtocol(protocol, run, catalogue, title)}
              title="Write the workflow out as a Markdown page: every step, and what it makes"
            >
              Save…
            </button>
            <button className="link-button" onClick={() => setProtocol({ steps: [] })}>
              Clear
            </button>
          </>
        )}
      </div>

      {protocol.steps.length === 0 ? (
        <div className="protocol-empty">
          <p>Build a cloning design out of steps.</p>
          <p className="hint">
            Start with a <strong>Sequence</strong>, then add a PCR, a digest or a ligation. Each step takes what the one
            before it made, and the whole workflow is run as you build it.
          </p>
          <AddButton label="Add a sequence" kinds={["source"]} onPick={(kind) => add(kind, null)} />
        </div>
      ) : (
        <div className="protocol-canvas">
          <div className="protocol-flow" ref={flow}>
            <Joins protocol={protocol} boxes={boxes} />
            {columns.map((column, i) => (
              <div className="protocol-column" key={i}>
                {column.map((step) => (
                  <div className="protocol-node" key={step.id}>
                  <StepCard
                    step={step}
                    result={run.results[step.id]}
                    incoming={step.inputs.length === 1 ? (run.results[step.inputs[0]]?.record ?? null) : null}
                    protocol={protocol}
                    catalogue={catalogue}
                    selected={selected === step.id}
                    nameOf={nameOf}
                    onSelect={() => setSelected(step.id)}
                    onChange={(patch) => setProtocol(setStep(protocol, step.id, patch))}
                    onRemove={() => {
                      setProtocol(removeStep(protocol, step.id));
                      if (selected === step.id) setSelected(null);
                    }}
                    onConnect={(from) => setProtocol(connect(protocol, from, step.id))}
                    onDisconnect={(from) => setProtocol(disconnect(protocol, from, step.id))}
                    hold={hold(`card:${step.id}`)}
                  />
                    <div className="protocol-tail">
                      <AddButton
                        label={`Add a step after ${nameOf(step.id)}`}
                        kinds={AFTER}
                        onPick={(kind) => add(kind, step.id)}
                        hold={hold(`plus:${step.id}`)}
                      />
                    </div>
                  </div>
                ))}
                {i === 0 && (
                  <div className="protocol-start">
                    <AddButton label="Add a sequence" kinds={["source"]} onPick={(kind) => add(kind, null)} />
                  </div>
                )}
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

/**
 * The + that adds the next step: one on the right of every card, which hooks
 * what it makes onto that card, and one at the end of the chart, which starts
 * a chain of its own. It asks what kind of step first.
 */
function AddButton({
  label,
  kinds,
  onPick,
  hold,
}: {
  label: string;
  kinds: StepKind[];
  onPick: (kind: StepKind) => void;
  hold?: (element: HTMLElement | null) => void;
}) {
  const [open, setOpen] = useState(false);
  const wrap = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const away = (e: PointerEvent) => {
      if (!wrap.current?.contains(e.target as Node)) setOpen(false);
    };
    const key = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    document.addEventListener("pointerdown", away);
    document.addEventListener("keydown", key);
    return () => {
      document.removeEventListener("pointerdown", away);
      document.removeEventListener("keydown", key);
    };
  }, [open]);

  return (
    <div className="protocol-adder" ref={wrap}>
      <button
        className="protocol-plus"
        aria-label={label}
        aria-expanded={open}
        title={label}
        ref={hold}
        onClick={() => (kinds.length === 1 ? onPick(kinds[0]) : setOpen((was) => !was))}
      >
        +
      </button>
      {open && (
        <div className="protocol-menu" role="menu">
          {kinds.map((kind) => (
            <button
              key={kind}
              role="menuitem"
              className="protocol-menu-item"
              onClick={() => {
                setOpen(false);
                onPick(kind);
              }}
            >
              {stepLabel(kind)}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

/** The lines from each step to the ones it feeds. */
function Joins({ protocol, boxes }: { protocol: Protocol; boxes: Record<string, Box> }) {
  const paths: { key: string; d: string }[] = [];
  for (const step of protocol.steps) {
    const to = boxes[`card:${step.id}`];
    if (!to) continue;
    for (const input of step.inputs) {
      const from = boxes[`card:${input}`];
      if (!from) continue;
      const hub = boxes[`plus:${input}`];
      const x1 = hub ? hub.x + hub.width : from.x + from.width;
      const y1 = hub ? hub.y + hub.height / 2 : from.y + Math.min(28, from.height / 2);
      const x2 = to.x;
      const y2 = to.y + Math.min(28, to.height / 2);
      const bend = Math.max(18, (x2 - x1) / 2);
      paths.push({ key: `${input}->${step.id}`, d: `M${x1},${y1} C${x1 + bend},${y1} ${x2 - bend},${y2} ${x2},${y2}` });
    }
  }
  return (
    <svg className="protocol-joins" aria-hidden="true">
      {paths.map((p) => (
        <path key={p.key} d={p.d} />
      ))}
    </svg>
  );
}

interface CardProps {
  step: Step;
  result: StepResult | undefined;
  /** What the step before it made, once that is known. */
  incoming: SeqRecord | null;
  protocol: Protocol;
  catalogue: Catalogue;
  selected: boolean;
  nameOf: (id: string) => string;
  onSelect: () => void;
  onChange: (patch: Partial<Step>) => void;
  onRemove: () => void;
  onConnect: (from: string) => void;
  onDisconnect: (from: string) => void;
  hold: (element: HTMLDivElement | null) => void;
}

function StepCard(p: CardProps) {
  const { step, result, protocol, catalogue } = p;
  const openInPane = useWorkspace((s) => s.showInPane);
  const addDocument = useWorkspace((s) => s.addDocument);
  const setWorkspaceView = useWorkspace((s) => s.setWorkspaceView);
  const state = result?.error ? "bad" : result?.skipped ? "waiting" : result?.warning ? "warn" : result?.record ? "good" : "";

  // What this step could take as another input: anything that would not
  // make the steps run in a circle. A step that is already as full as its
  // kind allows — one sequence for a PCR or a digest — is offered nothing.
  const canFeed =
    step.inputs.length >= maxInputs(step.kind)
      ? []
      : protocol.steps.filter(
          (other) => other.id !== step.id && !step.inputs.includes(other.id) && !wouldCycle(protocol, other.id, step.id),
        );

  return (
    <div
      className={`protocol-card ${state}${p.selected ? " selected" : ""}`}
      ref={p.hold}
      onPointerDown={p.onSelect}
      data-step={step.id}
      data-kind={step.kind}
    >
      <header>
        <span className="protocol-kind">{stepLabel(step.kind)}</span>
        <button className="link-button" onClick={p.onRemove} aria-label={`Remove ${stepLabel(step.kind)} step`}>
          ×
        </button>
      </header>

      {step.kind !== "source" && (
        <div className="protocol-inputs">
          {step.inputs.map((id) => (
            <span className="protocol-chip" key={id}>
              {p.nameOf(id)}
              <button className="link-button" onClick={() => p.onDisconnect(id)} aria-label={`Unhook ${p.nameOf(id)}`}>
                ×
              </button>
            </span>
          ))}
          {canFeed.length > 0 && (
            <select
              className="protocol-feed"
              value=""
              aria-label="Add an input"
              onChange={(e) => e.target.value && p.onConnect(e.target.value)}
            >
              <option value="">Take from…</option>
              {canFeed.map((other) => (
                <option key={other.id} value={other.id}>
                  {p.nameOf(other.id)}
                </option>
              ))}
            </select>
          )}
        </div>
      )}

      <Settings step={step} result={result} incoming={p.incoming} catalogue={catalogue} onChange={p.onChange} />

      <footer>
        {result?.error ? (
          <span className="protocol-error">{result.error}</span>
        ) : result?.skipped ? (
          <span className="protocol-wait">{result.detail}</span>
        ) : (
          <>
            <span className="protocol-detail">{result?.detail}</span>
            {result?.warning && <span className="protocol-warning">{result.warning}</span>}
          </>
        )}
        {result?.record && step.kind !== "source" && (
          <button
            className="link-button"
            onClick={() => {
              const id = addDocument({
                path: "",
                fileName: `${result.record!.name}.gb`,
                record: result.record!,
                recordCount: 1,
              });
              openInPane(id, 0);
              // Show what was opened, rather than leaving it behind the chart.
              setWorkspaceView("panes");
            }}
          >
            Open {result.record.name}
          </button>
        )}
      </footer>
    </div>
  );
}

/** The choices a step of this kind needs making. */
function Settings({
  step,
  result,
  incoming,
  catalogue,
  onChange,
}: {
  step: Step;
  result: StepResult | undefined;
  incoming: SeqRecord | null;
  catalogue: Catalogue;
  onChange: (patch: Partial<Step>) => void;
}) {
  if (step.kind === "source") {
    return (
      <label className="protocol-field">
        Sequence
        <select value={step.source ?? ""} onChange={(e) => onChange({ source: e.target.value })}>
          <option value="">Choose…</option>
          {catalogue.sequences.map((s) => (
            <option key={s.id} value={s.id}>
              {s.name} ({formatBp(s.record.sequence.length)} bp)
            </option>
          ))}
        </select>
      </label>
    );
  }

  if (step.kind === "pcr") {
    const primers = catalogue.primers;
    return (
      <>
        <label className="protocol-field">
          Forward
          <select value={step.forward ?? ""} onChange={(e) => onChange({ forward: e.target.value })}>
            <option value="">Choose…</option>
            {primers.map((primer) => (
              <option key={primer.name} value={primer.name}>
                {primer.name}
              </option>
            ))}
          </select>
        </label>
        <label className="protocol-field">
          Reverse
          <select value={step.reverse ?? ""} onChange={(e) => onChange({ reverse: e.target.value })}>
            <option value="">Choose…</option>
            {primers.map((primer) => (
              <option key={primer.name} value={primer.name}>
                {primer.name}
              </option>
            ))}
          </select>
        </label>
        {!primers.length && <p className="protocol-note">No primers in this window yet.</p>}
      </>
    );
  }

  if (step.kind === "digest") {
    return (
      <>
        <div className="protocol-enzymes">
          {(step.enzymes ?? []).map((name) => (
            <span className="protocol-chip" key={name}>
              {name}
              <button
                className="link-button"
                aria-label={`Remove ${name}`}
                onClick={() => onChange({ enzymes: (step.enzymes ?? []).filter((e) => e !== name) })}
              >
                ×
              </button>
            </span>
          ))}
          <EnzymePicker step={step} incoming={incoming} catalogue={catalogue} onChange={onChange} />
        </div>
        <PickField step={step} result={result} label="Fragment" hint="1 is the biggest" onChange={onChange} />
      </>
    );
  }

  return <PickField step={step} result={result} label="Molecule" hint="circles first" onChange={onChange} />;
}

/** Enzymes to cut with: those that cut what is coming in, if that is known yet. */
function EnzymePicker({
  step,
  incoming,
  catalogue,
  onChange,
}: {
  step: Step;
  incoming: SeqRecord | null;
  catalogue: Catalogue;
  onChange: (patch: Partial<Step>) => void;
}) {
  const choices = useMemo(
    () => (incoming ? enzymeChoices(incoming, catalogue.enzymeSet).slice(0, 60) : []),
    [incoming, catalogue.enzymeSet],
  );
  const chosen = step.enzymes ?? [];
  if (!incoming) return <span className="protocol-note">Hook a sequence in to choose enzymes.</span>;
  return (
    <select
      className="protocol-feed"
      value=""
      aria-label="Add an enzyme"
      onChange={(e) => e.target.value && onChange({ enzymes: [...chosen, e.target.value] })}
    >
      <option value="">Add enzyme…</option>
      {choices
        .filter((choice) => !chosen.includes(choice.name))
        .map((choice) => (
          <option key={choice.name} value={choice.name}>
            {choice.name} · {choice.cuts} cut{choice.cuts === 1 ? "" : "s"}
          </option>
        ))}
    </select>
  );
}

/** Which of the step's products to carry on with. */
function PickField({
  step,
  result,
  label,
  hint,
  onChange,
}: {
  step: Step;
  result: StepResult | undefined;
  label: string;
  hint: string;
  onChange: (patch: Partial<Step>) => void;
}) {
  const choices = result?.choices ?? [];
  return (
    <label className="protocol-field">
      {label}
      {choices.length ? (
        <select value={String(step.pick ?? 1)} onChange={(e) => onChange({ pick: Number(e.target.value) })}>
          {choices.map((choice, i) => (
            <option key={i} value={i + 1}>
              {i + 1} · {choice.label}
            </option>
          ))}
        </select>
      ) : (
        <input
          type="number"
          min={1}
          value={step.pick ?? 1}
          onChange={(e) => onChange({ pick: Math.max(1, Number(e.target.value) || 1) })}
          title={hint}
        />
      )}
    </label>
  );
}
