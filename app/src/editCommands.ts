// Editing the bases when a sequence is unlocked: typing, pasting, deleting,
// and adding to the bottom strand. Each says what it did in a notice.

import { activeDocStore, useWorkspace } from "./store";
import { cleanBases, type EditResult } from "./lib/edit";
import { formatBp } from "./lib/seq";

const LOCKED = "The sequence is locked. Untick Locked to edit it.";

/** The active sequence's store when it can be edited here, else null (with a reason when `say`). */
function editable(say: boolean) {
  const store = activeDocStore();
  if (!store) return null;
  const { view, locked } = store.getState();
  if (view !== "sequence") return null;
  if (locked) {
    if (say) useWorkspace.getState().showNotice(LOCKED);
    return null;
  }
  return store;
}

/** What the edit took off with it, appended to a notice. */
function dropped(done: EditResult): string {
  const parts: string[] = [];
  const p = done.droppedPrimers;
  if (p.length) parts.push(`primer${p.length > 1 ? "s" : ""} ${p.join(", ")} no longer fit${p.length > 1 ? "" : "s"} and ${p.length > 1 ? "were" : "was"} removed`);
  if (done.droppedTraces) parts.push(`${done.droppedTraces} trace${done.droppedTraces > 1 ? "s" : ""} no longer line${done.droppedTraces > 1 ? "" : "s"} up and ${done.droppedTraces > 1 ? "were" : "was"} removed`);
  return parts.length ? ` — ${parts.join("; ")}` : "";
}

function say(text: string) {
  useWorkspace.getState().showNotice(text);
}

/** A letter typed at the caret. Returns true when it was taken as a base. */
export function typeKey(key: string): boolean {
  if (key.length !== 1 || !/[ACGTURYSWKMBDHVN]/i.test(key)) return false;
  const store = editable(false);
  if (!store || !store.getState().selection) return false;
  const done = store.getState().typeBases(key.toUpperCase().replace("U", "T"), { typed: true });
  const note = done ? dropped(done) : "";
  if (note) say(`Added to top strand${note}`);
  return true;
}

/** Pasted text, into the top strand. Returns true when it was handled here. */
export function pasteText(text: string): boolean {
  const store = editable(true);
  if (!store) return activeDocStore()?.getState().view === "sequence";
  if (!store.getState().selection) {
    say("Click in the sequence to place the cursor, then paste.");
    return true;
  }
  const cleaned = cleanBases(text);
  if ("error" in cleaned) {
    say(cleaned.error);
    return true;
  }
  const done = store.getState().typeBases(cleaned.bases);
  if (done) say(`Added ${formatBp(cleaned.bases.length)} bp to top strand${dropped(done)}`);
  return true;
}

/** Backspace or Delete. Returns true when it was handled here. */
export function deleteKeyPressed(forward: boolean): boolean {
  const store = editable(false);
  if (!store || !store.getState().selection) return false;
  const done = store.getState().deleteBases(forward);
  const note = done ? dropped(done) : "";
  if (note) say(`Deleted${note}`);
  return true;
}

/** The bottom-strand dialog's bases (5′→3′), put in at `at`. Returns an error, or null when done. */
export function addBottomStrand(text: string, at: number): string | null {
  const store = activeDocStore();
  if (!store) return "Open a sequence first.";
  const cleaned = cleanBases(text);
  if ("error" in cleaned) return cleaned.error;
  const done = store.getState().addToBottomStrand(at, cleaned.bases);
  if (!done) return null; // held back by the linked-reads warning; it applies the edit if the user goes on
  say(`Added ${formatBp(cleaned.bases.length)} bp to bottom strand, 5′→3′ (antiparallel)${dropped(done)}`);
  return null;
}
