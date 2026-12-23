import { useState } from "react";
import { useShallow } from "zustand/react/shallow";
import { chooseAndAdd, windowKind } from "../api";
import { AddToWorkspace } from "./AddToWorkspace";
import { TextSize } from "./Toolbar";
import { MapZoom } from "./MapZoom";
import { DocContext, useDoc, useDocStore, useWorkspace, type View } from "../store";
import { PlasmidMap } from "./PlasmidMap";
import { LinearMap } from "./LinearMap";
import { SequenceView } from "./SequenceView";
import { TraceView } from "./TraceView";
import { SequencingView } from "./SequencingView";
import { SideTools } from "./SideTools";
import { FeatureDialog } from "./FeatureDialog";
import { PrimerDialog } from "./PrimerDialog";
import { BottomStrandDialog } from "./BottomStrandDialog";
import { InfoButton } from "./InfoDialog";
import { ManageReadsDialog } from "./ManageReadsDialog";
import { ReadsWarningDialog } from "./ReadsWarningDialog";

const TABS: { id: View; label: string; shortcut: string }[] = [
  { id: "map", label: "Map", shortcut: "⌘1" },
  { id: "sequence", label: "Sequence", shortcut: "⌘2" },
  { id: "trace", label: "Trace", shortcut: "⌘3" },
  { id: "sequencing", label: "Alignments", shortcut: "⌘4" },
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
  const hasSequencing = useDoc((s) => !!s.doc.record.reads?.length);
  const bottomStrandDialog = useDoc((s) => s.bottomStrandDialog);
  const featureDialog = useDoc((s) => s.featureDialog);
  const primerDialog = useDoc((s) => s.primerDialog);
  const { setView } = store.getState();
  const { name, definition } = doc.record;
  const [managing, setManaging] = useState(false);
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
            <InfoButton store={store} />
            {definition && definition.replace(/\.$/, "") !== name && <span className="definition">{definition}</span>}
          </div>
        </div>
        <nav className="tabs" role="tablist">
          {/* The Trace and Sequencing tabs are only there when there is something to show. */}
          {TABS.filter((t) => (t.id !== "trace" || hasTrace) && (t.id !== "sequencing" || hasSequencing)).map((t) => (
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
          {view === "sequencing" ? (
            <button type="button" className="button" onClick={() => setManaging(true)}>
              Manage Alignments…
            </button>
          ) : (
            windowKind === "sequence" && (view === "map" || view === "sequence") && <AddToWorkspace />
          )}
          {/* Each view gets the control that changes what it shows; the trace has its own. */}
          {view === "map" ? <MapZoom /> : !(view === "trace" && hasTrace) && <TextSize />}
        </div>
      </div>
      <div className="pane-body">
        <SideTools />
        <div className="viewer">
          {view === "sequencing" && hasSequencing ? (
            <SequencingView />
          ) : view === "trace" && hasTrace ? (
            <TraceView />
          ) : view === "map" ? (
            doc.record.topology === "circular" ? <PlasmidMap /> : <LinearMap />
          ) : (
            <SequenceView />
          )}
        </div>
      </div>
      {featureDialog && <FeatureDialog key={JSON.stringify(featureDialog)} />}
      {primerDialog && <PrimerDialog key={JSON.stringify(primerDialog)} />}
      {bottomStrandDialog && <BottomStrandDialog at={bottomStrandDialog.at} />}
      {managing && <ManageReadsDialog onClose={() => setManaging(false)} />}
      <ReadsWarningDialog />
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
        {hidden.length > 0 ? "Or drag" : "Drag"} a sequence here from the project space list, or{" "}
        <button className="link-button" onClick={() => void chooseAndAdd()}>
          add a file
        </button>
        .
      </p>
    </div>
  );
}
