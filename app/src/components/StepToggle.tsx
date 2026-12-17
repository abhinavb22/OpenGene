import { useAppSettings } from "../appSettings";
import { processTitle } from "../api";

/**
 * "Save this step": writes a page beside the sequences saying what went in,
 * what came out and what the product carries — Markdown to read, or .json to
 * work with, whichever extension is chosen in the save dialog. With a process
 * file set up (Settings → Sequences → Cloning), the step is added to the end
 * of that one document instead, and the label says so. The choice sticks,
 * here and in Settings, so a whole cloning can be recorded without ticking it
 * each time.
 */
export function StepToggle() {
  const saveSteps = useAppSettings((s) => s.saveSteps);
  const processFile = useAppSettings((s) => s.processFile);
  const { setAppSettings } = useAppSettings.getState();
  const where = processFile ? processTitle(processFile) : null;
  return (
    <label
      className="toggle step-toggle"
      title={
        where
          ? `Add this step to ${where}, the process file this app is keeping`
          : "Write a record of this step when it runs, as Markdown or as data"
      }
    >
      <input type="checkbox" checked={saveSteps} onChange={() => setAppSettings({ saveSteps: !saveSteps })} />
      {where ? `Add to ${where}` : "Save this step"}
    </label>
  );
}
