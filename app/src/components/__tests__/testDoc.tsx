// Helpers for component tests: open a sequence in a fresh workspace and
// render components inside its pane context.
import type { ReactNode } from "react";
import { render } from "@testing-library/react";
import { DocContext, activeDocStore, useWorkspace, type DocState } from "../../store";
import type { SeqRecord } from "../../types";

/** Empty the workspace, then open `record` in pane 1. */
export function openTestDoc(record: SeqRecord, path = "s.gbk") {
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
