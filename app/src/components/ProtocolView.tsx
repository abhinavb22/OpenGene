import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useShallow } from "zustand/react/shallow";
import { loadProtocol, runWorkflow, saveProtocol } from "../api";
import { enzymeChoices, findEnzyme } from "../lib/digest";
import { formatBp } from "../lib/seq";
import {
  addStep,
  chartLayout,
  connect,
  disconnect,
  maxInputs,
  newStep,
  reserveStepIds,
  removeStep,
  runProtocol,
  runSummary,
  setStep,
  stepColors,
  stepLabel,
  wouldCycle,
  type Catalogue,
  type Protocol,
  type ProtocolRun,
  type Placement,
  type Step,
  type StepKind,
  type StepResult,
} from "../lib/protocol";
import { activeProtocol, nextWorkflowName, useWorkspace } from "../store";
import { MiniMap } from "./MiniMap";
import type { Primer, SeqRecord } from "../types";

/** Where a card sits, measured after it is drawn, so the joins can be drawn between them. */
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
  const roles = useWorkspace(useShallow((s) => s.docs.map((d) => d.role)));
  const enzymeSet = useWorkspace((s) => s.docs[0]?.store.getState().enzymeSet ?? "commercial");
  const workflowId = useWorkspace((s) => s.activeWorkflow);
  const [selected, setSelected] = useState<string | null>(null);

  const catalogue: Catalogue = useMemo(() => {
    const primers: Primer[] = [];
    for (const record of records) {
      for (const primer of record.primers ?? []) {
        if (!primers.some((p) => p.name === primer.name)) primers.push(primer);
      }
    }
    return {
      sequences: records.map((record, i) => ({ id: String(ids[i]), name: record.name, record, role: roles[i] })),
      primers,
      enzymeSet,
    };
  }, [ids, records, roles, enzymeSet]);

  const run: ProtocolRun = useMemo(() => runProtocol(protocol, catalogue), [protocol, catalogue]);

  // Steps run top to bottom, each under whatever feeds it.
  const layout = useMemo(() => chartLayout(protocol), [protocol]);

  // Each step's card and the + under it are measured for their height, which
  // sets how tall its row is; where they go is worked out here, not by the
  // browser, so the joins can be drawn from the same numbers.
  const flow = useRef<HTMLDivElement>(null);
  const spots = useRef(new Map<string, HTMLElement>());
  const [heights, setHeights] = useState<Record<string, number>>({});
  const hold = (id: string) => (element: HTMLElement | null) => {
    if (element) spots.current.set(id, element);
    else spots.current.delete(id);
  };
  useLayoutEffect(() => {
    const measure = () => {
      const next: Record<string, number> = {};
      for (const [id, element] of spots.current) next[id] = element.offsetHeight;
      setHeights((was) => (JSON.stringify(was) === JSON.stringify(next) ? was : next));
    };
    measure();
    const watch = new ResizeObserver(measure);
    for (const element of spots.current.values()) watch.observe(element);
    return () => watch.disconnect();
  }, [protocol, run]);

  const chart = useMemo(() => placeChart(protocol, layout, heights), [protocol, layout, heights]);
  const colours = useMemo(() => stepColors(protocol), [protocol]);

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

  /** A new step: on its own, or as another branch off `from`. */
  const add = (kind: StepKind, from: string | null) => {
    // A workflow loaded with a workspace brings its own step ids; the counter
    // must clear them, or the new step shares an id and reads as a loop.
    reserveStepIds(protocol);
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
        <WorkflowTabs />
        <NewWorkflow />
        <span className="spacer" />
        {broken && (
          <span className={broken ? "protocol-summary bad" : "protocol-summary"} role="status">
            {runSummary(protocol, run)}
          </span>
        )}
        {protocol.steps.length > 0 && (
          <>
            <button
              className="button"
              disabled={workflowId === null || run.cyclic}
              onClick={() => workflowId !== null && runWorkflow(workflowId, protocol, run)}
              title="Run every step from start to end and add what each makes to the sequences list"
            >
              Run workflow
            </button>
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
          <div className="protocol-flow" ref={flow} style={{ width: chart.width, height: chart.height }}>
            <Joins paths={chart.joins} colours={colours} />
            {protocol.steps.map((step) => (
              <div
                className="protocol-node"
                key={step.id}
                ref={hold(step.id)}
                style={{ left: chart.at[step.id]?.x ?? 0, top: chart.at[step.id]?.y ?? 0 }}
              >
                <div className="protocol-cardwrap">
                  <StepCard
                    step={step}
                    colour={colours.get(step.id)}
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
                  />
                </div>
                <div className="protocol-tail">
                  <AddButton
                    label={`Add a step that takes ${nameOf(step.id)}`}
                    kinds={AFTER}
                    onPick={(kind) => add(kind, step.id)}
                  />
                </div>
              </div>
            ))}
            <div className="protocol-start" style={{ left: chart.start.x, top: chart.start.y }}>
              <AddButton label="Add a sequence" kinds={["source"]} onPick={(kind) => add(kind, null)} />
            </div>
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

// The chart's measurements, in pixels. A card is CARD wide; a column is a
// card and the gap beside it; rows are as tall as their tallest card and its
// +, with ROW_GAP between them for the joins to turn in.
const CARD = 236;
const SLOT = CARD + 44;
const ROW_GAP = 34;
const PAD = 24;
const GUESS = 160;

interface Chart {
  at: Record<string, { x: number; y: number }>;
  joins: { key: string; from: string; d: string }[];
  start: { x: number; y: number };
  width: number;
  height: number;
}

/** Turns rows and columns into pixels, and draws a join for every input. */
function placeChart(protocol: Protocol, layout: Map<string, Placement>, heights: Record<string, number>): Chart {
  const rowHeight: number[] = [];
  for (const step of protocol.steps) {
    const r = layout.get(step.id)?.row ?? 0;
    rowHeight[r] = Math.max(rowHeight[r] ?? 0, heights[step.id] ?? GUESS);
  }
  const rowTop: number[] = [];
  let y = PAD;
  for (let r = 0; r < rowHeight.length; r++) {
    rowTop[r] = y;
    y += (rowHeight[r] ?? 0) + ROW_GAP;
  }

  const at: Chart["at"] = {};
  let widest = 0;
  let firstRowEnd = -1;
  for (const step of protocol.steps) {
    const place = layout.get(step.id) ?? { row: 0, col: 0 };
    at[step.id] = { x: PAD + place.col * SLOT, y: rowTop[place.row] };
    widest = Math.max(widest, place.col);
    if (place.row === 0) firstRowEnd = Math.max(firstRowEnd, place.col);
  }

  // From the foot of a step's + straight down, across once just above the
  // step it feeds, and down into the middle of its top edge. A ligation's
  // inputs share the one crossing, so they read as joining.
  const joins: Chart["joins"] = [];
  for (const step of protocol.steps) {
    const to = at[step.id];
    if (!to) continue;
    for (const input of step.inputs) {
      const from = at[input];
      if (!from || input === step.id) continue;
      const x1 = from.x + CARD / 2;
      const y1 = from.y + (heights[input] ?? GUESS);
      const x2 = to.x + CARD / 2;
      const y2 = to.y;
      const turn = y2 - ROW_GAP / 2;
      let d: string;
      if (Math.abs(x2 - x1) < 1) d = `M${x1},${y1} V${y2}`;
      else {
        const r = Math.min(8, Math.abs(x2 - x1) / 2, ROW_GAP / 2);
        const sx = Math.sign(x2 - x1);
        d =
          `M${x1},${y1} V${turn - r} Q${x1},${turn} ${x1 + sx * r},${turn}` +
          ` H${x2 - sx * r} Q${x2},${turn} ${x2},${turn + r} V${y2}`;
      }
      joins.push({ key: `${input}->${step.id}`, from: input, d });
    }
  }

  const startCol = firstRowEnd + 1;
  const start = { x: PAD + startCol * SLOT, y: PAD };
  return {
    at,
    joins,
    start,
    // Sized to the cards alone, so the page centres on them; the start + to
    // their right hangs outside and only adds to the scroll width.
    width: PAD * 2 + widest * SLOT + CARD,
    height: y + PAD,
  };
}

/** The lines from each step to the ones it feeds. */
function Joins({ paths, colours }: { paths: { key: string; from: string; d: string }[]; colours: Map<string, string> }) {
  return (
    <svg className="protocol-joins" aria-hidden="true">
      {paths.map((p) => (
        <path key={p.key} d={p.d} style={{ stroke: colours.get(p.from) }} />
      ))}
    </svg>
  );
}

interface CardProps {
  step: Step;
  /** What the branch it sits on is coloured: its sequence's, or the mix at a join. */
  colour?: string;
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
  hold?: (element: HTMLDivElement | null) => void;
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
      style={p.colour ? ({ "--flow": p.colour } as React.CSSProperties) : undefined}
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

      {result?.record && <MiniMap record={result.record} />}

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
              // What nothing else takes in is where the design ends.
              const final = !protocol.steps.some((other) => other.inputs.includes(step.id));
              const id = addDocument(
                { path: "", fileName: `${result.record!.name}.gb`, record: result.record!, recordCount: 1 },
                final ? "final" : "generated",
              );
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
        Seq
        <select value={step.source ?? ""} onChange={(e) => onChange({ source: e.target.value })}>
          <option value="">Choose…</option>
          {/* Only sequences brought in start a workflow; one already chosen stays listed. */}
          {catalogue.sequences
            .filter((s) => (s.role ?? "source") === "source" || s.id === step.source)
            .map((s) => (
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

/**
 * Enzymes to cut with, found by typing, as in the Digest dialog: the box
 * narrows the enzymes that cut what is coming in as you type; click one, or
 * press Enter to take the top match (or the enzyme named exactly).
 */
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
  const choices = useMemo(() => (incoming ? enzymeChoices(incoming, catalogue.enzymeSet) : []), [incoming, catalogue.enzymeSet]);
  const [query, setQuery] = useState("");
  const [focused, setFocused] = useState(false);
  const chosen = step.enzymes ?? [];
  const matches = useMemo(() => {
    const q = query.trim().toLowerCase();
    return choices
      .filter((c) => !chosen.includes(c.name))
      .filter((c) => !q || c.name.toLowerCase().includes(q) || c.group.site.toLowerCase().includes(q))
      .slice(0, 40);
  }, [choices, chosen, query]);
  if (!incoming) return <span className="protocol-note">Hook a sequence in to choose enzymes.</span>;

  const take = (name: string) => {
    if (!chosen.includes(name)) onChange({ enzymes: [...chosen, name] });
    setQuery("");
  };
  const enter = () => {
    const typed = query.trim();
    if (!typed) return;
    // An enzyme named in full is taken even when it does not cut here: the step then says so.
    const named = findEnzyme(typed, catalogue.enzymeSet)?.names[0];
    const exact = choices.find((c) => c.name.toLowerCase() === typed.toLowerCase())?.name;
    const pick = exact ?? matches[0]?.name ?? named;
    if (pick) take(pick);
  };

  return (
    <div className="protocol-enzyme-box">
      <input
        type="search"
        placeholder="Search enzymes"
        aria-label="Search enzymes"
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        onFocus={() => setFocused(true)}
        onBlur={() => setFocused(false)}
        onKeyDown={(e) => {
          if (e.key === "Enter") {
            e.preventDefault();
            enter();
          } else if (e.key === "Escape") {
            setQuery("");
            e.currentTarget.blur();
          }
        }}
      />
      {(focused || query) && (
        <div className="protocol-enzyme-list" role="listbox" aria-label="Enzymes">
          {matches.map((c) => (
            <button
              key={c.name}
              role="option"
              aria-selected="false"
              className="protocol-enzyme-option"
              // Keeps the box focused, so the list stays open between picks.
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => take(c.name)}
            >
              <span className="enzyme-name">{c.name}</span>
              <span className="enzyme-site">{c.group.site}</span>
              <span className="enzyme-cuts">{c.cuts === 1 ? "1 cut" : `${c.cuts} cuts`}</span>
            </button>
          ))}
          {!matches.length && <p className="empty-note">No enzyme matching that cuts this sequence.</p>}
        </div>
      )}
    </div>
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

/** One tab per workflow in the workspace, in the bar's own row. */
function WorkflowTabs() {
  const workflows = useWorkspace((s) => s.workflows);
  const active = useWorkspace((s) => s.activeWorkflow);
  return (
    <nav className="workflow-tabs" role="tablist" aria-label="Workflows">
      {workflows.map((w) => (
        <div
          key={w.id}
          className={`doc-tab${w.id === active ? " selected" : ""}`}
          role="tab"
          aria-selected={w.id === active}
          onClick={() => useWorkspace.getState().openWorkflow(w.id)}
          onAuxClick={(e) => e.button === 1 && useWorkspace.getState().removeWorkflow(w.id)}
        >
          <span className="doc-tab-name">{w.name}</span>
          <button
            className="doc-tab-close"
            aria-label={`Close ${w.name}`}
            onClick={(e) => {
              e.stopPropagation();
              useWorkspace.getState().removeWorkflow(w.id);
            }}
          >
            ×
          </button>
        </div>
      ))}
    </nav>
  );
}

/** The + after the last tab: a small box to name a new empty workflow (or take the next "Workflow-n"), and an Open… for a premade one. */
function NewWorkflow() {
  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");
  const box = useRef<HTMLDivElement>(null);
  const workflows = useWorkspace((s) => s.workflows);
  useEffect(() => {
    if (!open) return;
    const close = (e: Event) => {
      if (e instanceof KeyboardEvent ? e.key === "Escape" : !box.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("pointerdown", close);
    document.addEventListener("keydown", close);
    return () => {
      document.removeEventListener("pointerdown", close);
      document.removeEventListener("keydown", close);
    };
  }, [open]);
  const create = () => {
    useWorkspace.getState().newWorkflow(name.trim());
    setOpen(false);
  };
  return (
    <div className="add-to-workspace new-workflow" ref={box}>
      <button
        className="new-workflow-button"
        aria-label="New workflow"
        title="New workflow"
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => {
          setName("");
          setOpen((was) => !was);
        }}
      >
        <svg width="14" height="14" viewBox="0 0 14 14" aria-hidden>
          <path d="M7 2v10M2 7h10" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
        </svg>
      </button>
      {open && (
        <div className="popover workspace-choices" role="menu" aria-label="New workflow">
          <input
            className="workspace-name"
            type="text"
            autoFocus
            aria-label="Name for a new workflow"
            placeholder={nextWorkflowName(workflows)}
            value={name}
            onChange={(e) => setName(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") create();
            }}
          />
          <button role="menuitem" className="menu-item" onClick={create}>
            + New Workflow
          </button>
          <div className="menu-separator" />
          <button
            role="menuitem"
            className="menu-item"
            onClick={() => {
              setOpen(false);
              void loadProtocol();
            }}
          >
            Open…
          </button>
        </div>
      )}
    </div>
  );
}
