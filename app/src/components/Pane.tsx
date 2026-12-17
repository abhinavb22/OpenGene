import { useShallow } from "zustand/react/shallow";
import { chooseAndAdd } from "../api";
import { DocContext, useDoc, useDocStore, useWorkspace, type View } from "../store";
import { PlasmidMap } from "./PlasmidMap";
import { SequenceView } from "./SequenceView";
import { TraceView } from "./TraceView";
import { SideTools } from "./SideTools";
import { FeatureDialog } from "./FeatureDialog";
import { PrimerDialog } from "./PrimerDialog";

const TABS: { id: View; label: string; shortcut: string }[] = [
  { id: "map", label: "Map", shortcut: "⌘1" },
  { id: "sequence", label: "Sequence", shortcut: "⌘2" },
  { id: "trace", label: "Trace", shortcut: "⌘3" },
];

/**
 * One of up to four panes. Each shows one sequence with its own view,
 * selection and settings. Clicking anywhere in a pane makes it the active
 * one, which menus and shortcuts act on.
 */
export function Pane({ index }: { index: number }) {
  const store = useWorkspace((s) => s.docs.find((d) => d.id === s.panes[index])?.store ?? null);
  const active = useWorkspace((s) => s.activePane === index);
  const several = useWorkspace((s) => s.paneCount > 1);
  return (
    <section
      className={`pane${several ? " framed" : ""}${several && active ? " active" : ""}`}
      data-pane={index}
      aria-label={`Pane ${index + 1}`}
      onPointerDownCapture={() => useWorkspace.getState().setActivePane(index)}
      onFocusCapture={() => useWorkspace.getState().setActivePane(index)}
    >
      {store ? (
        <DocContext.Provider value={store}>
          <PaneContent number={several ? index + 1 : null} />
        </DocContext.Provider>
      ) : (
        <EmptyPane index={index} />
      )}
    </section>
  );
}

function PaneContent({ number }: { number: number | null }) {
  const store = useDocStore();
  const doc = useDoc((s) => s.doc);
  const view = useDoc((s) => s.view);
  const edited = useDoc((s) => s.edited);
  const showComplement = useDoc((s) => s.showComplement);
  const featureDialog = useDoc((s) => s.featureDialog);
  const primerDialog = useDoc((s) => s.primerDialog);
  const { setView, toggleComplement } = store.getState();
  const { name, definition } = doc.record;
  const hasTrace = !!doc.record.trace || !!doc.record.traces?.length;

  return (
    <>
      <div className="pane-header">
        {/* Three parts, so the tabs sit in the middle whatever the title's length. */}
        <div className="pane-header-side">
          {number != null && <span className="pane-number">{number}</span>}
          <div className="doc-title" title={doc.path}>
            <strong>{name}</strong>
            {edited && <span className="edited-dot" title="Features changed since opening (not saved)" />}
            {definition && definition.replace(/\.$/, "") !== name && <span className="definition">{definition}</span>}
          </div>
        </div>
        <nav className="tabs" role="tablist">
          {/* The Trace tab is only there when there is a trace to show. */}
          {TABS.filter((t) => t.id !== "trace" || hasTrace).map((t) => (
            <button
              key={t.id}
              role="tab"
              aria-selected={view === t.id}
              className={view === t.id ? "active" : ""}
              onClick={() => setView(t.id)}
              title={`${t.label} (${t.shortcut})`}
            >
              {t.label}
            </button>
          ))}
        </nav>
        <div className="pane-header-side right">
          {view === "sequence" && (
            <label className="toggle">
              <input type="checkbox" checked={showComplement} onChange={toggleComplement} />
              Both strands
            </label>
          )}
        </div>
      </div>
      <div className="pane-body">
        <SideTools />
        <div className="viewer">
          {view === "trace" && hasTrace ? (
            <TraceView />
          ) : view === "map" ? (
            doc.record.topology === "circular" ? (
              <PlasmidMap />
            ) : (
              <div className="empty-note">The linear map is not built yet. Use the Sequence tab for linear sequences.</div>
            )
          ) : (
            <SequenceView />
          )}
        </div>
      </div>
      {featureDialog && <FeatureDialog key={JSON.stringify(featureDialog)} />}
      {primerDialog && <PrimerDialog key={JSON.stringify(primerDialog)} />}
    </>
  );
}

/** A pane with nothing in it: offer the sequences that are not on screen. */
function EmptyPane({ index }: { index: number }) {
  const hidden = useWorkspace(useShallow((s) => s.docs.filter((d) => !s.panes.slice(0, s.paneCount).includes(d.id))));
  const { showInPane } = useWorkspace.getState();
  return (
    <div className="empty-pane">
      <p>Nothing in this pane.</p>
      {hidden.length > 0 && (
        <div className="empty-pane-choices">
          {hidden.slice(0, 6).map((d) => (
            <button key={d.id} className="button" onClick={() => showInPane(d.id, index)}>
              {d.store.getState().doc.record.name}
            </button>
          ))}
        </div>
      )}
      <p className="muted">
        {hidden.length > 0 ? "Or drag" : "Drag"} a sequence here from the workspace list, or{" "}
        <button className="link-button" onClick={() => void chooseAndAdd()}>
          add a file
        </button>
        .
      </p>
    </div>
  );
}
