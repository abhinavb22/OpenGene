// Helpers for component tests: open a sequence in a fresh project space and
// render components inside its pane context.
import type { ReactNode } from "react";
import { render } from "@testing-library/react";
import { DocContext, activeDocStore, useWorkspace, type DocState } from "../../store";
import { useAppSettings } from "../../appSettings";
import type { SeqRecord } from "../../types";

/**
 * Empty the project space, then open `record` in pane 1, numbered as it is
 * written: renumbering a plasmid from its ori has tests of its own.
 */
export function openTestDoc(record: SeqRecord, path = "s.gbk") {
  useAppSettings.setState({ startAtOri: false, orientToOri: false });
  useWorkspace.setState({ docs: [], panes: [null, null, null, null], paneCount: 1, activePane: 0, notice: null, error: null });
  useWorkspace.getState().addDocument({ path, fileName: path, record, recordCount: 1 });
  return activeDocStore()!;
}

/** The active pane's sequence state, read and written like a store. */
export const doc = {
  getState: (): DocState => activeDocStore()!.getState(),
  setState: (partial: Partial<DocState>) => activeDocStore()!.setState(partial),
};

export function renderInDoc(ui: ReactNode) {
  return render(<DocContext.Provider value={activeDocStore()!}>{ui}</DocContext.Provider>);
}
