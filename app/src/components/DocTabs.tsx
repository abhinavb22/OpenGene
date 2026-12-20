import { useStore } from "zustand";
import { chooseAndOpen, confirmDiscard } from "../api";
import { useWorkspace, type WorkspaceDoc } from "../store";

/** In a sequence window: one tab per open sequence, with the window's actions at the right. */
export function DocTabs() {
  const docs = useWorkspace((s) => s.docs);
  const shownId = useWorkspace((s) => s.panes[s.activePane]);
  return (
    <nav className="doc-tabs" role="tablist" aria-label="Open sequences">
      {docs.map((d) => (
        <DocTab key={d.id} entry={d} selected={d.id === shownId} />
      ))}
      <span className="toolbar-spacer" />
      <div className="doc-tabs-actions">
        <button className="button" onClick={() => void chooseAndOpen()}>
          Open…
        </button>
      </div>
    </nav>
  );
}

function DocTab({ entry, selected }: { entry: WorkspaceDoc; selected: boolean }) {
  const name = useStore(entry.store, (s) => s.doc.record.name);
  const edited = useStore(entry.store, (s) => s.edited);
  const close = async () => {
    if (edited && !(await confirmDiscard(name))) return;
    useWorkspace.getState().removeDocument(entry.id);
  };
  return (
    <div
      className={`doc-tab${selected ? " selected" : ""}`}
      role="tab"
      aria-selected={selected}
      title={entry.store.getState().doc.path || name}
      onClick={() => useWorkspace.getState().showInPane(entry.id)}
      onAuxClick={(e) => e.button === 1 && void close()}
    >
      <span className="doc-tab-name">{name}</span>
      {edited && <span className="edited-dot" />}
      <button
        className="doc-tab-close"
        aria-label={`Close ${name}`}
        onClick={(e) => {
          e.stopPropagation();
          void close();
        }}
      >
        ×
      </button>
    </div>
  );
}
