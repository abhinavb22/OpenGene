import { useMemo } from "react";
import { useDoc } from "../store";
import { sitesToShow, type CutSite } from "../lib/enzymes";

/** The restriction sites the enclosing pane's sequence shows now (none when hidden). */
export function useSites(): CutSite[] {
  const doc = useDoc((s) => s.doc);
  const show = useDoc((s) => s.showEnzymes);
  const maxCuts = useDoc((s) => s.enzymeMaxCuts);
  const set = useDoc((s) => s.enzymeSet);
  const { sequence, topology } = doc.record;
  return useMemo(
    () => (show && sequence.length ? sitesToShow(sequence, topology, { set, maxCuts }) : []),
    [show, sequence, topology, set, maxCuts],
  );
}
