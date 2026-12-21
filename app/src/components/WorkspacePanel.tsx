import { useEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import { useStore } from "zustand";
import { chooseAndAdd, confirmDiscard, defaultWorkspaceName, renameWorkspace } from "../api";
import { useWorkspace, type Workflow, type WorkspaceDoc } from "../store";
import { InfoButton } from "./InfoDialog";
import { EditableName } from "./EditableName";
import { primerLibrary } from "../lib/workspaceFile";
import { formatBp, visibleFeatures } from "../lib/seq";

/**
 * The workspace on the right: the workflows being designed, every open
 * sequence, and a tab to fold it away. Click a sequence to show it in the
 * active pane; drag it onto any pane to put it there.
 */
export function WorkspacePanel() {
  const open = useWorkspace((s) => s.sidebarOpen);
  const count = useWorkspace((s) => s.docs.length);
  const { toggleSidebar } = useWorkspace.getState();

  return (
    <aside className={`workspace-panel${open ? " open" : ""}`}>
      <button
        className="workspace-tab"
        onClick={toggleSidebar}
        aria-expanded={open}
        title={open ? "Hide the workspace list" : "Show the workspace list"}
      >
        <span>Workspace</span>
        <span className="workspace-tab-count">{count}</span>
      </button>
      {open && <PanelBody />}
    </aside>
  );
}

function PanelBody() {
  const docs = useWorkspace((s) => s.docs);
  const workflows = useWorkspace((s) => s.workflows);
  const name = useWorkspace((s) => s.windowName) ?? defaultWorkspaceName;
  return (
    <div className="workspace-body">
      <EditableName className="workspace-name-row" name={name} onRename={renameWorkspace} />
      <div className="workspace-section">
        <span className="workspace-heading">
          Workflows <span className="muted">({workflows.length})</span>
        </span>
        {workflows.length > 0 && (
          <ul className="workspace-list" aria-label="Workflows in this workspace">
            {workflows.map((w) => (
              <WorkflowItem key={w.id} workflow={w} />
            ))}
          </ul>
        )}
      </div>
      <div className="workspace-section grow">
        <span className="workspace-heading">
          Sequences <span className="muted">({docs.length})</span>
        </span>
        <ul className="workspace-list" aria-label="Sequences in this workspace">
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
    </div>
  );
}

/** One workflow in the list: click to show it, × to drop it. */
function WorkflowItem({ workflow }: { workflow: Workflow }) {
  const shown = useWorkspace((s) => s.activeWorkflow === workflow.id && s.workspaceView === "flow");
  const { openWorkflow, removeWorkflow, renameWorkflow } = useWorkspace.getState();
  const steps = workflow.protocol.steps.length;
  return (
    <li className={`workspace-item workflow-item${shown ? " active" : ""}`} onPointerDown={() => openWorkflow(workflow.id)}>
      <WorkflowIcon />
      <div className="workspace-item-text">
        <div className="workspace-item-name">
          <EditableName name={workflow.name} onRename={(name) => renameWorkflow(workflow.id, name)} />
        </div>
        <div className="workspace-item-meta">
          {steps === 0 ? "empty" : `${steps} step${steps === 1 ? "" : "s"}`}
        </div>
      </div>
      <button
        className="workspace-remove"
        onClick={() => removeWorkflow(workflow.id)}
        aria-label={`Remove ${workflow.name}`}
        title="Remove this workflow"
      >
        ×
      </button>
    </li>
  );
}

/** Steps feeding one another, as a mark. */
function WorkflowIcon() {
  return (
    <svg className="topology-icon" width="18" height="18" viewBox="0 0 18 18" aria-hidden>
      <circle cx="4" cy="5" r="2" />
      <circle cx="4" cy="13" r="2" />
      <circle cx="14" cy="9" r="2" />
      <path d="M6 5.6 L12 8.4 M6 12.4 L12 9.6" />
    </svg>
  );
}

function SequenceItem({ entry }: { entry: WorkspaceDoc }) {
  const doc = useStore(entry.store, (s) => s.doc);
  const edited = useStore(entry.store, (s) => s.edited);
  const pane = useWorkspace((s) => s.panes.slice(0, s.paneCount).indexOf(entry.id));
  const isActive = useWorkspace((s) => s.panes[s.activePane] === entry.id);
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
      <button className="workspace-remove" onClick={() => void remove()} aria-label={`Remove ${record.name} from the workspace`} title="Remove from workspace">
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
