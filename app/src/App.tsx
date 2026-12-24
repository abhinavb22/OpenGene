import { useEffect } from "react";
import { connectDesktop, inDesktopApp, setWindowTitle, windowKind, windowLabel } from "./api";
import { receive, send } from "./bus";
import { connectTmSettings } from "./tmSettings";
import { connectAppSettings } from "./appSettings";
import { checkForUpdateAtLaunch } from "./updates";
import { UpdateButton } from "./components/UpdateButton";
import { DocContext, activeDocStore, useActiveDocStore, useWorkspace, type DocStore } from "./store";
import { copyContent, runCopy } from "./copyCommands";
import { Notice } from "./components/Notice";
import { deleteKeyPressed, pasteText, typeKey } from "./editCommands";
import { Toolbar, toggleWorkflows } from "./components/Toolbar";
import { Welcome } from "./components/Welcome";
import { StatusBar } from "./components/StatusBar";
import { Panes } from "./components/Panes";
import { DocTabs } from "./components/DocTabs";
import { WorkspacePanel } from "./components/WorkspacePanel";
import { PcrDialog } from "./components/PcrDialog";
import { DigestDialog } from "./components/DigestDialog";
import { TraceDialog } from "./components/TraceDialog";
import { ImportDialog } from "./components/ImportDialog";
import { ProtocolView } from "./components/ProtocolView";
import { PrimerBoxes } from "./components/PrimerBoxes";
import { LigateDialog } from "./components/LigateDialog";
import { chooseAndOpen, openWorkspace, saveDoc, saveWorkspace } from "./api";
import { addSequencingResult } from "./alignResult";
import { SequencingDialog } from "./components/SequencingDialog";
import { originProblem } from "./lib/transform";
import { formatBp } from "./lib/seq";

function isTyping(): boolean {
  const el = document.activeElement;
  return el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement || el instanceof HTMLSelectElement;
}

let lastStep = { id: "", at: 0 };

/** One step per key press, even if both the page and the menu see it. */
function stepTextSize(direction: 1 | -1) {
  const id = String(direction);
  const now = Date.now();
  if (lastStep.id === id && now - lastStep.at < 150) return;
  lastStep = { id, at: now };
  // The Reads tab has a text size of its own.
  const doc = activeDocStore()?.getState();
  if (doc?.view === "sequencing") doc.stepReadsTextSize(direction);
  else if (doc?.view === "map") doc.stepMapZoom(direction);
  else doc?.stepTextSize(direction);
}

function runCommand(id: string) {
  // Commands about a sequence act on the active pane.
  const app = activeDocStore()?.getState();
  switch (id) {
    case "open":
      void chooseAndOpen();
      break;
    case "view-map":
      app?.setView("map");
      break;
    case "view-sequence":
      app?.setView("sequence");
      break;
    case "view-trace":
      if (app?.doc.record.trace || app?.doc.record.traces?.length) app.setView("trace");
      else useWorkspace.getState().showNotice("No trace on this sequence. Features → Add Trace… puts one on it.");
      break;
    case "add-feature":
      if (app && !app.featureDialog) app.openFeatureDialog({ mode: "add" });
      break;
    case "add-primer":
      if (app && !app.primerDialog) app.openPrimerDialog({ mode: "add" });
      break;
    case "save":
    case "save-as": {
      const store = activeDocStore();
      if (store) void saveDoc(store, { saveAs: id === "save-as" });
      break;
    }
    case "text-larger":
    case "text-smaller":
      stepTextSize(id === "text-larger" ? 1 : -1);
      break;
    case "copy-bottom":
      runCopy("bottom");
      break;
    case "copy-protein":
      runCopy("protein");
      break;
    case "show-features":
      // The desktop menu opens the window from Rust; this is the browser stand-in.
      if (!inDesktopApp) window.open(`${location.pathname}#features`, "opengene-features", "width=720,height=520");
      break;
    case "show-primers":
      // A project space lists the primers of all its sequences, not just the one in front.
      if (windowKind === "workspace") useWorkspace.getState().openPrimers(null);
      else if (!inDesktopApp) window.open(`${location.pathname}#primers`, "opengene-primers", "width=720,height=520");
      break;
    case "simulate-pcr":
      useWorkspace.getState().openPcrDialog(true);
      break;
    case "digest":
      useWorkspace.getState().openDigestDialog(true);
      break;
    case "ligate":
      useWorkspace.getState().openLigateDialog(true);
      break;
    case "import-sequence":
      useWorkspace.getState().openImportDialog(true);
      break;
    case "save-workspace":
      void saveWorkspace();
      break;
    case "open-workspace":
      void openWorkspace();
      break;
    case "workflow":
      if (windowKind !== "workspace") {
        useWorkspace.getState().showNotice("Workflows live in a project space window (File → New Project Space).");
      } else {
        toggleWorkflows();
      }
      break;
    case "add-trace":
      if (!app) break;
      if (!inDesktopApp) useWorkspace.getState().showNotice("Reading trace files needs the desktop app.");
      else useWorkspace.getState().openTraceDialog(true);
      break;
    case "align-result":
      if (!app?.doc.record.sequence.length) break;
      if (!inDesktopApp) useWorkspace.getState().showNotice("Adding sequencing results needs the desktop app.");
      else void addSequencingResult(app.doc.record);
      break;
    case "reverse-complement":
      if (app?.doc.record.sequence.length) {
        app.reverseComplementDoc();
        useWorkspace.getState().showNotice(`${app.doc.record.name} reversed and complemented`);
      }
      break;
    case "set-origin": {
      if (!app) break;
      const at = app.selection?.start ?? null;
      const problem = originProblem(app.doc.record, at);
      if (problem) useWorkspace.getState().showNotice(problem);
      else {
        app.setOriginAt(at!);
        useWorkspace.getState().showNotice(`${app.doc.record.name} now starts at ${formatBp(at! + 1)}`);
      }
      break;
    }
    case "undo":
    case "redo": {
      if (isTyping()) {
        document.execCommand(id);
        break;
      }
      const state = app;
      if (!state) break;
      const done = id === "undo" ? state.undo() : state.redo();
      if (!done) useWorkspace.getState().showNotice(id === "undo" ? "Nothing to undo." : "Nothing to redo.");
      break;
    }
    case "select-all":
      if (isTyping()) document.execCommand("selectAll");
      else app?.selectAll();
      break;
  }
}

export default function App() {
  const hasDocs = useWorkspace((s) => s.docs.length > 0);
  const error = useWorkspace((s) => s.error);
  const workspaceView = useWorkspace((s) => s.workspaceView);
  const activeStore = useActiveDocStore();

  useEffect(() => {
    let disconnect = () => {};
    void connectDesktop(runCommand).then((d) => (disconnect = d));
    return () => disconnect();
  }, []);

  // The first window asks once for the whole app. The timer keeps
  // StrictMode's double mount in development from asking twice.
  useEffect(() => {
    if (!inDesktopApp || windowLabel !== "main") return;
    const timer = setTimeout(() => void checkForUpdateAtLaunch(), 1500);
    return () => clearTimeout(timer);
  }, []);

  // The Tm calculator and the plasmid layout rules are one choice for the
  // whole app: follow changes made in the Settings or Primers window.
  useEffect(() => {
    let stop = () => {};
    let stopApp = () => {};
    void connectTmSettings().then((unlisten) => (stop = unlisten));
    void connectAppSettings().then((unlisten) => (stopApp = unlisten));
    return () => {
      stop();
      stopApp();
    };
  }, []);

  // The window title follows the active pane's sequence. So does the
  // Features window, when this is the sequence or project space window used last.
  useEffect(() => {
    let watched: DocStore | null = null;
    let stopWatching = () => {};
    let lastActive: string | null = null;
    const isActiveWindow = () => lastActive === windowLabel || (lastActive === null && document.hasFocus());
    const publish = () => {
      const s = watched?.getState();
      setWindowTitle(s?.doc.fileName ?? null, useWorkspace.getState().docs.length);
      if (!isActiveWindow()) return;
      void send("features-state", {
        fileName: s?.doc.fileName ?? null,
        seqLen: s?.doc.record.sequence.length ?? 0,
        features: s?.doc.record.features ?? [],
        selectedFeature: s?.selectedFeature ?? null,
      });
      void send("primers-state", {
        fileName: s?.doc.fileName ?? null,
        seqLen: s?.doc.record.sequence.length ?? 0,
        sequence: s?.doc.record.sequence ?? "",
        primers: s?.doc.record.primers ?? [],
        selectedPrimer: s?.selectedPrimer ?? null,
      });
    };
    let lastCount = -1;
    const follow = () => {
      const store = activeDocStore();
      const count = useWorkspace.getState().docs.length;
      if (store === watched && count === lastCount) return;
      lastCount = count;
      stopWatching();
      watched = store;
      stopWatching = store
        ? store.subscribe((s, prev) => {
            if (s.doc !== prev.doc || s.selectedFeature !== prev.selectedFeature || s.selectedPrimer !== prev.selectedPrimer) publish();
          })
        : () => {};
      publish();
    };
    follow();
    const unsubscribe = useWorkspace.subscribe(follow);
    const onFocus = () => {
      lastActive = windowLabel;
      void send("active-window", windowLabel);
      publish();
    };
    window.addEventListener("focus", onFocus);
    if (document.hasFocus()) onFocus();
    const stops = Promise.all([
      receive("features-window-ready", publish),
      receive("active-window", (label) => (lastActive = label)),
      receive("feature-clicked", (index) => {
        if (isActiveWindow()) activeDocStore()?.getState().selectFeature(index, { reveal: true });
      }),
      receive("feature-edit", (index) => {
        if (!isActiveWindow()) return;
        const app = activeDocStore()?.getState();
        if (!app) return;
        // Show the feature in the view, then open it for editing.
        if (index >= 0) app.selectFeature(index, { reveal: true });
        app.openFeatureDialog(index < 0 ? { mode: "add" } : { mode: "edit", index });
      }),
      receive("feature-duplicate", (index) => {
        if (!isActiveWindow()) return;
        const app = activeDocStore()?.getState();
        const feature = app?.doc.record.features[index];
        if (!app || !feature) return;
        // The copy sits on the same bases, named so the two can be told
        // apart; the label qualifier goes with it, so saving writes the name.
        const label = `${feature.label} copy`;
        const qualifiers = feature.qualifiers.filter((q) => q.key !== "label");
        qualifiers.unshift({ key: "label", value: label });
        app.addFeature({ ...feature, label, qualifiers });
      }),
      receive("feature-delete", (index) => {
        if (!isActiveWindow()) return;
        activeDocStore()?.getState().deleteFeature(index);
      }),
      receive("primers-window-ready", publish),
      receive("primer-clicked", (index) => {
        if (isActiveWindow()) activeDocStore()?.getState().selectPrimer(index, { reveal: true });
      }),
      receive("primer-edit", (index) => {
        if (!isActiveWindow()) return;
        const app = activeDocStore()?.getState();
        if (!app) return;
        // Show the primer in the view, then open it for editing.
        if (index >= 0) app.selectPrimer(index, { reveal: true });
        app.openPrimerDialog(index < 0 ? { mode: "add" } : { mode: "edit", index });
      }),
    ]);
    return () => {
      window.removeEventListener("focus", onFocus);
      unsubscribe();
      stopWatching();
      void stops.then((fns) => fns.forEach((f) => f()));
    };
  }, []);

  useEffect(() => {
    // ⌘C / Ctrl+C (Edit → Copy Top Strand) copies the selected top-strand
    // bases. The menu item is the system Copy, so it still works in text fields.
    const onCopy = (e: ClipboardEvent) => {
      // Text picked in an alignment is copied as it is, not the sequence's selection.
      const picked = window.getSelection();
      if (picked && !picked.isCollapsed && picked.anchorNode?.parentElement?.closest(".alignment-text")) return;
      const store = activeDocStore();
      if (!store || isTyping() || store.getState().featureDialog) return;
      const result = copyContent("top");
      const { showNotice } = useWorkspace.getState();
      if ("error" in result) return showNotice(result.error);
      e.clipboardData?.setData("text/plain", result.text);
      e.preventDefault();
      showNotice(result.message);
    };
    // Keyboard shortcuts also work in a plain browser, where there is no menu bar.
    const onKey = (e: KeyboardEvent) => {
      const docState = activeDocStore()?.getState();
      if (docState?.featureDialog) return; // the dialog handles its own keys
      const mod = e.metaKey || e.ctrlKey;
      // An unlocked sequence takes bases, Backspace and Delete at the caret.
      const canEdit = !mod && !e.altKey && !isTyping() && !docState?.primerDialog && !docState?.bottomStrandDialog;
      if (e.key === "Escape") activeDocStore()?.getState().select(null);
      else if (canEdit && (e.key === "Backspace" || e.key === "Delete") && deleteKeyPressed(e.key === "Delete")) {
        /* handled */
      } else if (canEdit && typeKey(e.key)) {
        /* handled */
      }
      else if (mod && !e.shiftKey && !e.altKey && e.key.toLowerCase() === "f" && docState?.view === "sequence") docState.openFind();
      else if (mod && e.key === "1") runCommand("view-map");
      else if (mod && e.key === "2") runCommand("view-sequence");
      else if (mod && e.key === "3") runCommand("view-trace");
      else if (mod && e.key === "4" && activeDocStore()?.getState().doc.record.reads?.length) activeDocStore()?.getState().setView("sequencing");
      else if (mod && e.key === "o") runCommand("open");
      else if (mod && (e.key === "=" || e.key === "+")) runCommand("text-larger");
      else if (mod && e.key === "-") runCommand("text-smaller");
      else if (mod && !e.shiftKey && e.key.toLowerCase() === "t") runCommand("add-feature");
      else if (mod && e.shiftKey && e.key.toLowerCase() === "f") runCommand("show-features");
      else if (mod && e.shiftKey && e.key.toLowerCase() === "p") runCommand("add-primer");
      else if (mod && e.shiftKey && e.key.toLowerCase() === "r") runCommand("show-primers");
      else if (mod && e.shiftKey && e.key.toLowerCase() === "m") runCommand("simulate-pcr");
      else if (mod && e.shiftKey && e.key.toLowerCase() === "d") runCommand("digest");
      else if (mod && e.shiftKey && e.key.toLowerCase() === "l") runCommand("ligate");
      else if (mod && e.shiftKey && e.key.toLowerCase() === "t") runCommand("add-trace");
      else if (mod && e.shiftKey && e.key.toLowerCase() === "a") runCommand("align-result");
      else if (mod && e.shiftKey && e.key.toLowerCase() === "e") runCommand("workflow");
      else if (mod && e.shiftKey && e.key.toLowerCase() === "i") runCommand("import-sequence");
      else if (mod && e.shiftKey && e.key.toLowerCase() === "s") runCommand("save-as");
      else if (mod && !e.shiftKey && e.key.toLowerCase() === "s") runCommand("save");
      else if (mod && e.key === "a" && !isTyping()) {
        // In the Sequencing tab, ⌘A takes the whole alignment, to copy out.
        const text = docState?.view === "sequencing" ? document.querySelector(".alignment-text") : null;
        if (text) {
          const range = document.createRange();
          range.selectNodeContents(text);
          window.getSelection()?.removeAllRanges();
          window.getSelection()?.addRange(range);
        } else runCommand("select-all");
      }
      // In the desktop app ⌘Z reaches the Edit menu; a plain browser has none.
      else if (mod && e.key.toLowerCase() === "z" && !isTyping() && !inDesktopApp) runCommand(e.shiftKey ? "redo" : "undo");
      // e.code, because Option changes the character (⌥C types "ç" on a Mac).
      else if (mod && e.shiftKey && !e.altKey && e.code === "KeyC" && !isTyping()) runCopy("bottom");
      else if (mod && e.altKey && !e.shiftKey && e.code === "KeyC" && !isTyping()) runCopy("protein");
      else return;
      e.preventDefault();
    };
    // ⌘V into an unlocked sequence adds the bases to the top strand.
    const onPaste = (e: ClipboardEvent) => {
      const state = activeDocStore()?.getState();
      if (!state || isTyping() || state.featureDialog || state.primerDialog || state.bottomStrandDialog) return;
      if (pasteText(e.clipboardData?.getData("text/plain") ?? "")) e.preventDefault();
    };
    document.addEventListener("copy", onCopy);
    document.addEventListener("paste", onPaste);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("copy", onCopy);
      document.removeEventListener("paste", onPaste);
      document.removeEventListener("keydown", onKey);
    };
  }, []);

  return (
    <div className="app">
      {(windowKind === "workspace" || !hasDocs) && <Toolbar />}
      {error && (
        <div className="error-banner" role="alert">
          {error}
          <button onClick={() => useWorkspace.getState().setError(null)} aria-label="Dismiss">
            ×
          </button>
        </div>
      )}
      {windowKind === "workspace" ? (
        <main className="workspace">
          {workspaceView === "flow" ? <ProtocolView /> : workspaceView === "primers" ? <PrimerBoxes /> : <Panes />}
          <WorkspacePanel />
        </main>
      ) : hasDocs ? (
        <>
          <DocTabs />
          <main className="workspace">
            <Panes />
          </main>
        </>
      ) : (
        <Welcome />
      )}
      {activeStore ? (
        <DocContext.Provider value={activeStore}>
          <StatusBar />
        </DocContext.Provider>
      ) : (
        <footer className="statusbar">
          <UpdateButton />
        </footer>
      )}
      <PcrDialog />
      <DigestDialog />
      <LigateDialog />
      <TraceDialog />
      <SequencingDialog />
      <ImportDialog />
      <Notice />
    </div>
  );
}
