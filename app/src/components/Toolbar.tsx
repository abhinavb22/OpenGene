import { useEffect, useRef, useState } from "react";
import { chooseAndOpen, windowKind } from "../api";
import { AddToWorkspace } from "./AddToWorkspace";
import { MAX_PANES, useActiveDoc, useWorkspace } from "../store";
import { FONT_SIZES } from "../lib/sequenceLayout";

/** The window's top bar: things that apply to the whole workspace. */
export function Toolbar() {
  const hasDocs = useWorkspace((s) => s.docs.length > 0);
  return (
    <header className="toolbar">
      <button className="button" onClick={() => void chooseAndOpen()}>
        Open…
      </button>
      {windowKind === "sequence" && hasDocs && <AddToWorkspace />}
      {windowKind === "workspace" && <WorkspaceActions />}
      <span className="toolbar-spacer" />
      {windowKind === "workspace" && <PaneLayout />}
      {hasDocs && <TextSize />}
    </header>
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
        <button key={id} className="button" title={about} onClick={() => open(true)}>
          {label}
        </button>
      ))}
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
  const fontSize = useWorkspace((s) => s.seqFontSize);
  // How many bases that size reaches across the active pane.
  const layout = useActiveDoc((s) => (s.view === "sequence" ? s.seqLayout : null), null);
  const { setSeqFontSize } = useWorkspace.getState();
  const index = Math.max(0, (FONT_SIZES as readonly number[]).indexOf(fontSize));
  const perRow = layout?.basesPerRow;

  return (
    <div className="text-size" title="Sequence text size (⌘+ / ⌘−)">
      <span className="text-size-small" aria-hidden>A</span>
      <input
        type="range"
        aria-label="Sequence text size"
        aria-valuetext={perRow ? `${fontSize} px, ${perRow} bases per row` : `${fontSize} px`}
        min={0}
        max={FONT_SIZES.length - 1}
        step={1}
        value={index}
        onChange={(e) => setSeqFontSize(FONT_SIZES[Number(e.target.value)])}
      />
      <span className="text-size-large" aria-hidden>A</span>
      <span className="text-size-info">
        {fontSize} px{perRow ? ` · ${perRow} bp/row` : ""}
      </span>
    </div>
  );
}
