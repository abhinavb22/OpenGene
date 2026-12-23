import { useEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import { useStore } from "zustand";
import { chooseAndAdd, confirmDiscard, defaultWorkspaceName, loadProtocol, renameWorkspace } from "../api";
import { useWorkspace, type Workflow, type WorkspaceDoc } from "../store";
import { InfoButton } from "./InfoDialog";
import { EditableName } from "./EditableName";
import { primerLibrary } from "../lib/workspaceFile";
import { formatBp, visibleFeatures } from "../lib/seq";

/**
 * The project space on the right, and a tab to fold it away. It lists the open
 * sequences, or in workflow mode the workflows instead. Click a sequence to
 * show it in the active pane; drag it onto any pane to put it there.
 */
export function WorkspacePanel() {
  const open = useWorkspace((s) => s.sidebarOpen);
  const flowMode = useWorkspace((s) => s.workspaceView === "flow");
  const count = useWorkspace((s) => (s.workspaceView === "flow" ? s.workflows.length : s.docs.length));
  const { toggleSidebar } = useWorkspace.getState();

  return (
    <aside className={`workspace-panel${open ? " open" : ""}`}>
      <button
        className="workspace-tab"
        onClick={toggleSidebar}
        aria-expanded={open}
        title={open ? "Hide the project space list" : "Show the project space list"}
      >
        <span>{flowMode ? "Workflows" : "Project Space"}</span>
        <span className="workspace-tab-count">{count}</span>
      </button>
      {open && <PanelBody />}
    </aside>
  );
}

function PanelBody() {
  const flowMode = useWorkspace((s) => s.workspaceView === "flow");
  const name = useWorkspace((s) => s.windowName) ?? defaultWorkspaceName;
  return (
    <div className="workspace-body">
      <EditableName className="workspace-name-row" name={name} onRename={renameWorkspace} />
      {flowMode ? <WorkflowList /> : <SequenceList />}
    </div>
  );
}

/** Workflow mode: every workflow in the project space, and the ways to add one. */
function WorkflowList() {
  const workflows = useWorkspace((s) => s.workflows);
  return (
    <>
      <div className="workspace-section grow">
        <span className="workspace-heading">
          Workflows <span className="muted">({workflows.length})</span>
        </span>
        <ul className="workspace-list" aria-label="Workflows in this project space">
          {workflows.map((w) => (
            <WorkflowItem key={w.id} workflow={w} />
          ))}
        </ul>
        <p className="workspace-hint">
          {workflows.length
            ? "Click to show. Double-click a name to rename it."
            : "No workflows yet. Anything run from the toolbar is recorded in Manual."}
        </p>
      </div>
      <button className="button workspace-new" onClick={() => useWorkspace.getState().newWorkflow()}>
        + New workflow
      </button>
      <button className="button workspace-add" onClick={() => void loadProtocol()}>
        Open workflow…
      </button>
    </>
  );
}

function WorkflowItem({ workflow }: { workflow: Workflow }) {
  const isActive = useWorkspace((s) => s.activeWorkflow === workflow.id);
  const { openWorkflow, renameWorkflow, removeWorkflow } = useWorkspace.getState();
  const steps = workflow.protocol.steps.length;
  return (
    <li
      className={`workspace-item workflow-item${workflow.manual ? " manual" : ""}${isActive ? " active" : ""}`}
      onClick={() => openWorkflow(workflow.id)}
      title={workflow.manual ? "Every PCR, digest and ligation run by hand, as it ran" : undefined}
    >
      <WorkflowIcon />
      <div className="workspace-item-text">
        <div className="workspace-item-name">
          {/* The Manual record is not renamed: its name says what it is. */}
          {workflow.manual ? (
            workflow.name
          ) : (
            <EditableName name={workflow.name} onRename={(name) => renameWorkflow(workflow.id, name)} />
          )}
        </div>
        <div className="workspace-item-meta">
          {steps} {steps === 1 ? "step" : "steps"}
          {workflow.manual && " · recorded"}
        </div>
      </div>
      <button
        className="workspace-remove"
        onClick={(e) => {
          e.stopPropagation();
          removeWorkflow(workflow.id);
        }}
        aria-label={`Remove ${workflow.name} from the project space`}
        title="Remove from project space"
      >
        ×
      </button>
    </li>
  );
}

function SequenceList() {
  const docs = useWorkspace((s) => s.docs);
  return (
    <>
      <div className="workspace-section grow">
        <span className="workspace-heading">
          Sequences <span className="muted">({docs.length})</span>
        </span>
        <ul className="workspace-list" aria-label="Sequences in this project space">
          {docs.map((d) => (
            <SequenceItem key={d.id} entry={d} />
          ))}
          <PrimersItem />
        </ul>
        <RoleKey />
        <p className="workspace-hint">Click to show in the active pane. Drag onto a pane to put it there.</p>
      </div>
      <button className="button workspace-add" onClick={() => void chooseAndAdd()}>
        + Add sequences…
      </button>
    </>
  );
}

function SequenceItem({ entry }: { entry: WorkspaceDoc }) {
  const doc = useStore(entry.store, (s) => s.doc);
  const edited = useStore(entry.store, (s) => s.edited);
  // Nothing is marked while the primers are up: the panes are not on screen then.
  const pane = useWorkspace((s) => (s.workspaceView === "panes" ? s.panes.slice(0, s.paneCount).indexOf(entry.id) : -1));
  const isActive = useWorkspace((s) => s.workspaceView === "panes" && s.panes[s.activePane] === entry.id);
  const several = useWorkspace((s) => s.paneCount > 1);
  const { showInPane, removeDocument } = useWorkspace.getState();
  const { record } = doc;

  // Pointer drag onto a pane (works the same in every webview, unlike HTML drag and drop).
  const drag = useRef<{ x: number; y: number; moved: boolean } | null>(null);
  const [ghost, setGhost] = useState<{ x: number; y: number } | null>(null);
  const paneAt = (x: number, y: number): number | null => {
    const el = document.elementFromPoint?.(x, y)?.closest("[data-pane]");
    return el ? Number(el.getAttribute("data-pane")) : null;
  };
  const markTarget = (pane: number | null) => {
    document.querySelectorAll(".pane.drop-target").forEach((el) => el.classList.remove("drop-target"));
    if (pane != null) document.querySelector(`[data-pane="${pane}"]`)?.classList.add("drop-target");
  };

  const onPointerDown = (e: ReactPointerEvent<HTMLLIElement>) => {
    if (e.button !== 0 || (e.target as Element).closest("button")) return;
    drag.current = { x: e.clientX, y: e.clientY, moved: false };
    e.currentTarget.setPointerCapture?.(e.pointerId);
  };
  const onPointerMove = (e: ReactPointerEvent<HTMLLIElement>) => {
    const d = drag.current;
    if (!d) return;
    if (!d.moved && Math.hypot(e.clientX - d.x, e.clientY - d.y) < 5) return;
    d.moved = true;
    setGhost({ x: e.clientX, y: e.clientY });
    markTarget(paneAt(e.clientX, e.clientY));
  };
  const onPointerUp = (e: ReactPointerEvent<HTMLLIElement>) => {
    const d = drag.current;
    drag.current = null;
    setGhost(null);
    markTarget(null);
    if (!d) return;
    if (!d.moved) return showInPane(entry.id);
    const target = paneAt(e.clientX, e.clientY);
    if (target != null) showInPane(entry.id, target);
  };

  const remove = async () => {
    if (edited && !(await confirmDiscard(record.name))) return;
    removeDocument(entry.id);
  };

  const featureCount = visibleFeatures(record.features).length;
  return (
    <li
      className={`workspace-item role-${entry.role}${isActive ? " active" : ""}${pane >= 0 ? " shown" : ""}`}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={() => {
        drag.current = null;
        setGhost(null);
        markTarget(null);
      }}
      title={`${ROLE_LABEL[entry.role]}${doc.path ? ` · ${doc.path}` : ""}`}
    >
      <TopologyIcon circular={record.topology === "circular"} />
      <div className="workspace-item-text">
        <div className="workspace-item-name">
          {record.name}
          {edited && <span className="edited-dot" title="Features changed since opening (not saved)" />}
        </div>
        {doc.fileName && <div className="workspace-item-file">{doc.fileName}</div>}
        <div className="workspace-item-meta">
          {formatBp(record.sequence.length)} bp · {featureCount} {featureCount === 1 ? "feature" : "features"}
        </div>
      </div>
      {several && pane >= 0 && (
        <span className="pane-number" title={`Shown in pane ${pane + 1}`}>
          {pane + 1}
        </span>
      )}
      <InfoButton store={entry.store} />
      <button className="workspace-remove" onClick={() => void remove()} aria-label={`Remove ${record.name} from the project space`} title="Remove from project space">
        ×
      </button>
      {ghost && (
        <div className="drag-ghost" style={{ left: ghost.x + 12, top: ghost.y + 8 }}>
          {record.name}
        </div>
      )}
    </li>
  );
}

const ROLE_LABEL = { source: "Source", generated: "Generated", final: "Output" } as const;

/** What the colour strips mean, for the foot of the list. */
function RoleKey() {
  return (
    <div className="role-key" aria-label="Colour key">
      {(["source", "primers", "generated", "final"] as const).map((r) => (
        <span key={r}>
          <i className={`role-swatch role-${r}`} />
          {r === "primers" ? "Primers" : ROLE_LABEL[r]}
        </span>
      ))}
    </div>
  );
}

function WorkflowIcon() {
  return (
    <svg className="topology-icon" width="18" height="18" viewBox="0 0 18 18" aria-hidden>
      <path d="M9 6 V9 M4.5 12 V9 H13.5 V12" fill="none" />
      <rect x="6" y="2" width="6" height="4" rx="1" />
      <rect x="1.5" y="12" width="6" height="4" rx="1" />
      <rect x="10.5" y="12" width="6" height="4" rx="1" />
    </svg>
  );
}

function PrimerIcon() {
  return (
    <svg className="topology-icon" width="18" height="18" viewBox="0 0 18 18" aria-hidden>
      <path d="M2 11 H14 M10.5 7.5 L14 11 L10.5 14.5" />
    </svg>
  );
}

function TopologyIcon({ circular }: { circular: boolean }) {
  return (
    <svg className="topology-icon" width="18" height="18" viewBox="0 0 18 18" aria-label={circular ? "circular" : "linear"}>
      {circular ? <circle cx="9" cy="9" r="6" /> : <path d="M2 9 H16 M2 6 V12 M16 6 V12" />}
    </svg>
  );
}

/** One entry among the sequences that stands for all the primers; click it to see them in the window. */
function PrimersItem() {
  const docs = useWorkspace((s) => s.docs);
  const shown = useWorkspace((s) => s.workspaceView === "primers");
  const [tick, setTick] = useState(0);
  const stores = useMemo(() => docs.map((d) => d.store), [docs]);
  useEffect(() => {
    const offs = stores.map((st) => st.subscribe((s, prev) => s.doc.record.primers !== prev.doc.record.primers && setTick((t) => t + 1)));
    return () => offs.forEach((off) => off());
  }, [stores]);
  const count = useMemo(
    () => primerLibrary(stores.map((st) => ({ record: st.getState().doc.record }))).length,
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [stores, tick],
  );
  if (count === 0) return null;
  return (
    <li className={`workspace-item role-primers${shown ? " active" : ""}`} onPointerDown={() => useWorkspace.getState().openPrimers(null)}>
      <PrimerIcon />
      <div className="workspace-item-text">
        <div className="workspace-item-name">Primers</div>
        <div className="workspace-item-meta">
          {count} {count === 1 ? "primer" : "primers"}
        </div>
      </div>
    </li>
  );
}
