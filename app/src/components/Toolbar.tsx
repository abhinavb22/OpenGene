import type React from "react";
import { useEffect, useRef, useState } from "react";
import { chooseAndOpen, loadProtocol, saveWorkspace, windowKind } from "../api";
import { AddToWorkspace } from "./AddToWorkspace";
import { MAX_PANES, READS_FONT_SIZES, nextWorkflowName, useActiveDoc, useActiveDocStore, useWorkspace } from "../store";
import { FONT_SIZES } from "../lib/sequenceLayout";

/** The window's top bar: things that apply to the whole workspace. */
export function Toolbar() {
  const hasDocs = useWorkspace((s) => s.docs.length > 0);
  return (
    <header className="toolbar">
      <button
        className="button"
        onClick={() => void chooseAndOpen()}
        title="Open sequences, a workflow (.json) or a saved workspace (.json)"
      >
        Open…
      </button>
      {windowKind === "workspace" && (
        <button
          className="button"
          onClick={() => void saveWorkspace()}
          title="Save every sequence, primer and workflow as one .json"
        >
          Save…
        </button>
      )}
      {windowKind === "sequence" && hasDocs && <AddToWorkspace />}
      {windowKind === "workspace" && <WorkspaceActions />}
      <span className="toolbar-spacer" />
      {windowKind === "workspace" && <PaneLayout />}
      {hasDocs && <TextSize />}
    </header>
  );
}


/** Toolbar icons: a thermocycler profile, a cut line, two jigsaw pieces, a flowchart. */
const ICONS: Record<string, React.ReactElement> = {
  pcr: (
    <>
      <path className="icon-axis" d="M4 4v20h21" />
      <path d="M6 9H9L11.5 20H14L16.5 14H19L21.5 20H24" strokeWidth="2.2" />
    </>
  ),
  digest: (
    <>
      <path d="M8 14h4M16 14h4" />
      <path d="M3.5 10.5l4 7m0-7l-4 7M20.5 10.5l4 7m0-7l-4 7" />
      <path d="M14 8v12" strokeDasharray="2 2.5" opacity=".6" />
    </>
  ),
  ligate: (
    <>
      <path d="M3 9h8v3a2 2 0 1 1 0 4v3H3z" />
      <path d="M13 9h12v10H13v-3a2 2 0 1 0 0-4z" />
    </>
  ),
  workflow: (
    <>
      <rect x="9" y="3" width="10" height="6" rx="1.5" />
      <rect x="2" y="19" width="10" height="6" rx="1.5" />
      <rect x="16" y="19" width="10" height="6" rx="1.5" />
      <path d="M14 9v4M7 19v-6h14v6" />
    </>
  ),
};

function ToolIcon({ id }: { id: string }) {
  return (
    <svg className="tool-icon" viewBox="0 0 28 28" aria-hidden="true">
      {ICONS[id]}
    </svg>
  );
}

/** What a workspace can be told to do. Each opens the dialog that does it. */
const ACTIONS: { id: string; label: string; about: string; open: (open: boolean) => void }[] = [
  {
    id: "pcr",
    label: "Run PCR",
    about: "Amplify a template with a forward and a reverse primer (⌘⇧P)",
    open: (o) => useWorkspace.getState().openPcrDialog(o),
  },
  {
    id: "digest",
    label: "Digest",
    about: "Cut a sequence with one or more enzymes (⌘⇧D)",
    open: (o) => useWorkspace.getState().openDigestDialog(o),
  },
  {
    id: "ligate",
    label: "Ligate",
    about: "Join fragments, closing a circle if their ends allow it (⌘⇧L)",
    open: (o) => useWorkspace.getState().openLigateDialog(o),
  },
];

/** The workspace's actions, each opening its dialog. */
function WorkspaceActions() {
  return (
    <div className="workspace-actions" role="group" aria-label="Cloning actions">
      {ACTIONS.map(({ id, label, about, open }) => (
        <button key={id} className="button icon-button" title={`${label}: ${about}`} aria-label={label} onClick={() => open(true)}>
          <ToolIcon id={id} />
        </button>
      ))}
      <WorkflowMenu />
    </div>
  );
}

/**
 * The Workflow button: a small box to name a new empty workflow (or take the
 * next "Workflow-n"), and an Open… to load a premade one.
 */
function WorkflowMenu() {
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

  const suggestion = nextWorkflowName(workflows);
  const create = () => {
    useWorkspace.getState().newWorkflow(name.trim());
    setOpen(false);
  };
  return (
    <div className="add-to-workspace" ref={box}>
      <button
        className="button icon-button"
        aria-label="Workflow"
        title="Workflow: design one, or open a premade one"
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => {
          setName("");
          setOpen((was) => !was);
        }}
      >
        <ToolIcon id="workflow" />
      </button>
      {open && (
        <div className="popover workspace-choices" role="menu" aria-label="Workflow">
          <input
            className="workspace-name"
            type="text"
            autoFocus
            aria-label="Name for a new workflow"
            placeholder={suggestion}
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

/**
 * How many panes the workspace shows: one button drawn as the layout it is
 * on, which drops down the others.
 */
export function PaneLayout() {
  const paneCount = useWorkspace((s) => s.paneCount);
  const { setPaneCount } = useWorkspace.getState();
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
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

  const says = (n: number) => `${n} ${n === 1 ? "pane" : "panes"}`;
  return (
    <div className="pane-layout" ref={box}>
      <button
        className="button pane-layout-button"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={`Panes: ${says(paneCount)}`}
        title={`${says(paneCount)} — choose a layout`}
        onClick={() => setOpen((was) => !was)}
      >
        <LayoutIcon count={paneCount} />
        <span className="pane-layout-caret" aria-hidden>
          ▾
        </span>
      </button>
      {open && (
        <div className="popover pane-layout-menu" role="menu" aria-label="Number of panes">
          {Array.from({ length: MAX_PANES }, (_, i) => i + 1).map((n) => (
            <button
              key={n}
              role="menuitemradio"
              aria-checked={paneCount === n}
              aria-label={says(n)}
              title={says(n)}
              className={paneCount === n ? "on" : ""}
              onClick={() => {
                setPaneCount(n);
                setOpen(false);
              }}
            >
              <LayoutIcon count={n} />
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

/** A layout drawn as the panes it stands for. */
export function LayoutIcon({ count }: { count: number }) {
  const boxes: [number, number, number, number][] =
    count === 1
      ? [[1, 1, 22, 14]]
      : count === 2
        ? [[1, 1, 10.5, 14], [12.5, 1, 10.5, 14]]
        : count === 3
          ? [[1, 1, 10.5, 14], [12.5, 1, 10.5, 6], [12.5, 9, 10.5, 6]]
          : [[1, 1, 10.5, 6], [12.5, 1, 10.5, 6], [1, 9, 10.5, 6], [12.5, 9, 10.5, 6]];
  return (
    <svg width="24" height="16" viewBox="0 0 24 16" aria-hidden>
      {boxes.map(([x, y, w, h], i) => (
        <rect key={i} x={x} y={y} width={w} height={h} rx={1.5} />
      ))}
    </svg>
  );
}

/**
 * Sequence text size: five steps, each a size in px. The rows always run to
 * the width of the pane, so bigger text means fewer bases on a row and a
 * narrower window means shorter rows, not smaller letters. Also View →
 * Larger / Smaller Text (⌘+ / ⌘−).
 */
export function TextSize() {
  // The Reads tab keeps a text size of its own.
  const reads = useActiveDoc((s) => s.view === "sequencing", false);
  const seqSize = useActiveDoc((s) => s.seqFontSize, 0);
  const readsSize = useActiveDoc((s) => s.readsFontSize, 0);
  // How many bases that size reaches across the active pane.
  const layout = useActiveDoc((s) => (s.view === "sequence" ? s.seqLayout : null), null);
  const store = useActiveDocStore();
  if (!store) return null;
  const { setSeqFontSize, setReadsFontSize } = store.getState();
  const sizes: readonly number[] = reads ? READS_FONT_SIZES : FONT_SIZES;
  const fontSize = reads ? readsSize : seqSize;
  const setSize = reads ? setReadsFontSize : setSeqFontSize;
  const index = Math.max(0, sizes.indexOf(fontSize));
  const perRow = reads ? undefined : layout?.basesPerRow;
  const what = reads ? "Reads text size" : "Sequence text size";

  return (
    <div className="text-size" title={`${what} (⌘+ / ⌘−)`}>
      <span className="text-size-small" aria-hidden>A</span>
      <input
        type="range"
        aria-label={what}
        aria-valuetext={perRow ? `${fontSize} px, ${perRow} bases per row` : `${fontSize} px`}
        min={0}
        max={sizes.length - 1}
        step={1}
        value={index}
        onChange={(e) => setSize(sizes[Number(e.target.value)])}
      />
      <span className="text-size-large" aria-hidden>A</span>
      <span className="text-size-info">
        {fontSize} px
      </span>
    </div>
  );
}
