import type React from "react";
import { chooseAndOpen, saveWorkspace, windowKind } from "../api";
import { AddToWorkspace } from "./AddToWorkspace";
import { READS_FONT_SIZES, useActiveDoc, useActiveDocStore, useWorkspace } from "../store";
import { FONT_SIZES } from "../lib/sequenceLayout";

/** The window's top bar: things that apply to the whole workspace. */
export function Toolbar() {
  const hasDocs = useWorkspace((s) => s.docs.length > 0);
  return (
    <header className="toolbar">
      <div className="toolbar-file">
        <button
          className="button icon-button"
          aria-label="Open"
          onClick={() => void chooseAndOpen()}
          title="Open sequences, a workflow (.json) or a saved workspace (.ogspace)"
        >
          <FileIcon>
            <path d="M3 7a1 1 0 0 1 1-1h5l2 2h8a1 1 0 0 1 1 1v9a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1z" />
          </FileIcon>
        </button>
        {windowKind === "workspace" && (
          <button
            className="button icon-button"
            aria-label="Save"
            onClick={() => void saveWorkspace()}
            title="Save every sequence, primer and workflow as one .ogspace file"
          >
            <FileIcon>
              <path d="M5 4h11l3 3v12a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1z" />
              <path d="M8 4v5h7V4M8 20v-6h8v6" />
            </FileIcon>
          </button>
        )}
      </div>
      {windowKind === "sequence" && hasDocs && <AddToWorkspace />}
      {windowKind === "workspace" && <WorkspaceActions />}
      <span className="toolbar-spacer" />
      {windowKind === "workspace" && <WorkflowMenu />}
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

function FileIcon({ children }: { children: React.ReactNode }) {
  return (
    <svg className="tool-icon file-icon" viewBox="0 0 24 24" aria-hidden="true">
      {children}
    </svg>
  );
}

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
    </div>
  );
}

/** Turns workflow mode on or off: on, the right pane lists the workflows; off, the sequences. */
export function toggleWorkflows() {
  const { workspaceView, workflows, activeWorkflow, setWorkspaceView, openWorkflow } = useWorkspace.getState();
  if (workspaceView === "flow") return setWorkspaceView("panes");
  // The list is where workflows are picked and made, so it is unfolded.
  useWorkspace.setState({ sidebarOpen: true });
  const id = activeWorkflow ?? workflows[workflows.length - 1]?.id;
  if (id !== undefined) openWorkflow(id);
  else setWorkspaceView("flow");
}

function WorkflowMenu() {
  const shown = useWorkspace((s) => s.workspaceView === "flow");
  return (
    <button
      className="button icon-button"
      aria-label="Workflow"
      title={shown ? "Back to sequences (⌘⇧E)" : "Workflows (⌘⇧E)"}
      aria-pressed={shown}
      onClick={toggleWorkflows}
    >
      <ToolIcon id="workflow" />
    </button>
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
