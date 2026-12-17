import { useWorkspace } from "../store";
import { Pane } from "./Pane";

/**
 * The visible panes: 1 (whole area), 2 (side by side), 3 (one tall on the
 * left, two stacked on the right) or 4 (two by two). Never more than two
 * side by side, so each stays wide enough to read.
 */
export function Panes() {
  const paneCount = useWorkspace((s) => s.paneCount);
  return (
    <div className={`panes layout-${paneCount}`}>
      {Array.from({ length: paneCount }, (_, i) => (
        <Pane key={i} index={i} />
      ))}
    </div>
  );
}
