import { useEffect, useState } from "react";
import { useWorkspace } from "../store";

/** A short message near the bottom of the window that fades after a moment. */
export function Notice() {
  const notice = useWorkspace((s) => s.notice);
  const [visible, setVisible] = useState(false);
  useEffect(() => {
    if (!notice) return;
    setVisible(true);
    const t = setTimeout(() => setVisible(false), 1800);
    return () => clearTimeout(t);
  }, [notice]);
  if (!notice) return null;
  return (
    <div className={`notice${visible ? " visible" : ""}`} role="status" aria-live="polite">
      {notice.text}
    </div>
  );
}
