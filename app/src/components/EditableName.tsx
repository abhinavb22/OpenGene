import { useState } from "react";

/**
 * A name that can be changed where it stands: double-click it, type, then
 * Return to keep it or Escape to leave it as it was. Clicking away keeps it
 * too, which is what people expect of a name they have just typed.
 */
export function EditableName({
  name,
  onRename,
  className,
}: {
  name: string;
  onRename: (name: string) => void;
  className?: string;
}) {
  const [draft, setDraft] = useState<string | null>(null);

  if (draft === null) {
    return (
      <span className={className} title="Double-click to rename" onDoubleClick={() => setDraft(name)}>
        {name}
      </span>
    );
  }

  const keep = () => {
    const next = draft.trim();
    setDraft(null);
    if (next && next !== name) onRename(next);
  };
  return (
    <input
      className={`editable-name${className ? ` ${className}` : ""}`}
      autoFocus
      value={draft}
      aria-label={`Rename ${name}`}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={keep}
      // The row underneath listens for clicks and keys of its own.
      onPointerDown={(e) => e.stopPropagation()}
      onDoubleClick={(e) => e.stopPropagation()}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === "Enter") keep();
        else if (e.key === "Escape") setDraft(null);
      }}
    />
  );
}
