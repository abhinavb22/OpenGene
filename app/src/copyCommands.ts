// Edit → Copy Top Strand (⌘C), Copy Bottom Strand (⌘⇧C), Copy Protein (⌘⌥C).

import { writeText } from "@tauri-apps/plugin-clipboard-manager";
import { inDesktopApp } from "./api";
import { activeDocStore, useWorkspace } from "./store";
import { bottomStrandText, proteinText, topStrandText } from "./lib/copy";
import { formatBp } from "./lib/seq";

export type CopyKind = "top" | "bottom" | "protein";

/** What a copy command would copy now, with a message describing it. */
export function copyContent(kind: CopyKind): { text: string; message: string } | { error: string } {
  const store = activeDocStore();
  if (!store) return { error: "Open a sequence first." };
  const { doc, selection, selectedCodons, selectedFeature } = store.getState();
  const sequence = doc.record.sequence;
  const hasRange = !!selection && selection.start !== selection.end;

  if (kind === "protein") {
    const text = proteinText({
      sequence,
      selection: hasRange ? selection : null,
      selectedCodons,
      selectedFeature: selectedFeature != null ? doc.record.features[selectedFeature] : null,
    });
    if (!text) return { error: "Select amino acids, a CDS, or at least 3 bp to copy a protein." };
    return { text, message: `Copied ${formatBp(text.length)} aa` };
  }
  if (!hasRange) return { error: "Select some DNA to copy." };
  const text = kind === "top" ? topStrandText(selection!, sequence) : bottomStrandText(selection!, sequence);
  const strand = kind === "top" ? "top strand" : "bottom strand, 5′→3′";
  return { text, message: `Copied ${formatBp(text.length)} bp (${strand})` };
}

export async function writeClipboard(text: string): Promise<void> {
  // A menu click is not a page gesture, so the browser clipboard API can refuse it in the app.
  if (inDesktopApp) await writeText(text);
  else await navigator.clipboard.writeText(text);
}

let last = { kind: "", at: 0 };

/** Copy for the menu items and shortcuts that are not the system Copy. */
export function runCopy(kind: CopyKind): void {
  // A shortcut can reach both the page and the menu; copy once.
  const now = Date.now();
  if (last.kind === kind && now - last.at < 400) return;
  last = { kind, at: now };

  const result = copyContent(kind);
  const { showNotice } = useWorkspace.getState();
  if ("error" in result) return showNotice(result.error);
  writeClipboard(result.text).then(
    () => showNotice(result.message),
    () => showNotice("Couldn't copy to the clipboard."),
  );
}
