import { useEffect, useRef, useState } from "react";
import { listWorkspaces, newWorkspaceWith, sendToWorkspace, type WorkspaceInfo } from "../api";
import { activeDocStore, useWorkspace } from "../store";

/**
 * What to call the next new workspace: the first "New Workspace n" that is
 * not already the name of one that is open.
 */
export function nextWorkspaceName(open: WorkspaceInfo[]): string {
  // Titles carry what the window holds after an em dash: "My cloning — 2 sequences".
  const taken = new Set(open.map((w) => w.title.split(" — ")[0].trim()));
  for (let n = 1; ; n++) {
    const name = `New Workspace ${n}`;
    if (!taken.has(name)) return name;
  }
}

/**
 * A sequence window's "Add to Workspace": always asks where, listing the open
 * workspaces, and holding a box to name a new one however many are already
 * open.
 */
export function AddToWorkspace() {
  const [choices, setChoices] = useState<WorkspaceInfo[] | null>(null);
  const [name, setName] = useState("");
  const box = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!choices) return;
    const close = (e: Event) => {
      if (e instanceof KeyboardEvent ? e.key === "Escape" : !box.current?.contains(e.target as Node)) setChoices(null);
    };
    document.addEventListener("pointerdown", close);
    document.addEventListener("keydown", close);
    return () => {
      document.removeEventListener("pointerdown", close);
      document.removeEventListener("keydown", close);
    };
  }, [choices]);

  const doc = () => activeDocStore()?.getState().doc;
  const notice = (text: string) => useWorkspace.getState().showNotice(text);

  const addTo = async (workspace: WorkspaceInfo) => {
    setChoices(null);
    const d = doc();
    if (!d) return;
    try {
      await sendToWorkspace(workspace.label, d);
      notice(`Added ${d.record.name} to ${workspace.title.split(" — ")[0]}`);
    } catch (err) {
      notice(String(err));
    }
  };
  const addToNew = async (title: string) => {
    setChoices(null);
    const d = doc();
    if (!d) return;
    await newWorkspaceWith(d, title);
    notice(`Added ${d.record.name} to ${title}`);
  };

  const onClick = async () => {
    if (choices) return setChoices(null);
    setName("");
    setChoices(await listWorkspaces());
  };

  // What a new workspace is called unless the user types something else.
  const suggestion = nextWorkspaceName(choices ?? []);
  const wanted = () => name.trim() || suggestion;

  return (
    <div className="add-to-workspace" ref={box}>
      <button className="button" onClick={() => void onClick()} aria-haspopup="menu" aria-expanded={!!choices}>
        Add to Workspace
      </button>
      {choices && (
        <div className="popover workspace-choices" role="menu" aria-label="Choose a workspace">
          {choices.map((w) => (
            <button key={w.label} role="menuitem" className="menu-item" onClick={() => void addTo(w)}>
              {w.title}
            </button>
          ))}
          {choices.length > 0 && <div className="menu-separator" />}
          <input
            className="workspace-name"
            type="text"
            autoFocus
            aria-label="Name for a new workspace"
            placeholder={suggestion}
            value={name}
            onChange={(e) => setName(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") void addToNew(wanted());
            }}
          />
          <button role="menuitem" className="menu-item" onClick={() => void addToNew(wanted())}>
            + New Workspace
          </button>
        </div>
      )}
    </div>
  );
}
