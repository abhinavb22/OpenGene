import { useEffect, useState, type FormEvent } from "react";
import { chooseDownloadFolder, downloadFolder, downloadSequences, lookUp, openFiles } from "../api";
import {
  DATABASES,
  DEFAULT_KINDS,
  KINDS,
  kindInfo,
  placeText,
  sizeText,
  type DatabaseId,
  type Found,
  type SeqKind,
} from "../lib/sgd";
import { useWorkspace } from "../store";

/**
 * Import: fetch a gene from a sequence database.
 *
 * It is two steps on purpose. Looking up shows what was found — the names,
 * what kind of gene it is, what it does, and how long each sequence is — so
 * that a wrong hit is obvious before anything is written. Only then does
 * Download put the ticked sequences in the folder set in Settings.
 */
export function ImportDialog() {
  const open = useWorkspace((s) => s.importDialog);
  const openImportDialog = useWorkspace((s) => s.openImportDialog);
  if (!open) return null;
  return <ImportForm close={() => openImportDialog(false)} />;
}

function ImportForm({ close }: { close: () => void }) {
  const [database, setDatabase] = useState<DatabaseId>(DATABASES[0].id);
  const [query, setQuery] = useState("");
  const [found, setFound] = useState<Found | null>(null);
  const [kinds, setKinds] = useState<SeqKind[]>(DEFAULT_KINDS);
  const [looking, setLooking] = useState(false);
  const [saving, setSaving] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [folder, setFolder] = useState("");

  useEffect(() => {
    void downloadFolder().then(setFolder);
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        close();
      }
    };
    document.addEventListener("keydown", onKey, true);
    return () => document.removeEventListener("keydown", onKey, true);
  }, [close]);

  const look = async (e: FormEvent) => {
    e.preventDefault();
    if (!query.trim() || looking) return;
    setLooking(true);
    setProblem(null);
    setFound(null);
    try {
      const hit = await lookUp(database, query);
      setFound(hit);
      // Keep only what this gene actually has, and never nothing.
      const has = hit.entries.map((entry) => entry.kind);
      setKinds((was) => {
        const kept = was.filter((k) => has.includes(k));
        return kept.length ? kept : has.slice(0, 1);
      });
    } catch (err) {
      setProblem(String(err).replace(/^Error:\s*/, ""));
    } finally {
      setLooking(false);
    }
  };

  const download = async () => {
    if (!found || !kinds.length || saving) return;
    setSaving(true);
    setProblem(null);
    try {
      const written = await downloadSequences(found, kinds);
      const names = written.map((w) => w.path.split("/").pop());
      useWorkspace.getState().showNotice(`Saved ${names.join(", ")} to ${folderName(folder)}`);
      // Open what the app can show: DNA, not protein.
      const dna = written.filter((w) => !kindInfo(w.kind).protein).map((w) => w.path);
      close();
      if (dna.length) await openFiles(dna);
    } catch (err) {
      setProblem(String(err).replace(/^Error:\s*/, ""));
      setSaving(false);
    }
  };

  const locus = found?.locus ?? null;
  const has = (kind: SeqKind) => found?.entries.find((e) => e.kind === kind) ?? null;

  return (
    <div className="modal-backdrop" onPointerDown={(e) => e.target === e.currentTarget && close()}>
      <form className="modal import-dialog" onSubmit={look} aria-label="Import a sequence">
        <h2>Import</h2>

        <div className="import-search">
          <div className="field">
            <label htmlFor="import-db">Database</label>
            <select id="import-db" value={database} onChange={(e) => setDatabase(e.target.value as DatabaseId)}>
              {DATABASES.map((d) => (
                <option key={d.id} value={d.id} title={d.about}>
                  {d.name}
                </option>
              ))}
            </select>
          </div>
          <div className="field">
            <label htmlFor="import-query">Gene</label>
            <input
              id="import-query"
              value={query}
              autoFocus
              placeholder="ACT1, YFL039C or S000001855"
              onChange={(e) => setQuery(e.target.value)}
            />
          </div>
          <button type="submit" className="button" disabled={!query.trim() || looking}>
            {looking ? "Looking…" : "Look up"}
          </button>
        </div>

        {problem && <p className="import-problem">{problem}</p>}

        {locus && found && (
          <>
            <dl className="primer-stats import-found">
              <div>
                <dt>Gene</dt>
                <dd>
                  {locus.name}
                  {locus.systematic && locus.systematic !== locus.name ? ` · ${locus.systematic}` : ""}
                </dd>
              </div>
              <div>
                <dt>SGDID</dt>
                <dd>{locus.id}</dd>
              </div>
              <div>
                <dt>Kind</dt>
                <dd>{[locus.kind, locus.qualifier].filter(Boolean).join(" · ")}</dd>
              </div>
              {locus.aliases.length > 0 && (
                <div>
                  <dt>Also called</dt>
                  <dd>{locus.aliases.join(", ")}</dd>
                </div>
              )}
            </dl>
            {locus.description && <p className="import-about">{locus.description}</p>}

            <fieldset className="import-kinds">
              <legend>What to download</legend>
              {KINDS.map((kind) => {
                const entry = has(kind.id);
                return (
                  <label key={kind.id} className={entry ? "import-kind" : "import-kind missing"} title={kind.note}>
                    <input
                      type="checkbox"
                      checked={kinds.includes(kind.id)}
                      disabled={!entry}
                      onChange={() =>
                        setKinds((was) =>
                          was.includes(kind.id) ? was.filter((k) => k !== kind.id) : [...was, kind.id],
                        )
                      }
                    />
                    <span className="import-kind-label">{kind.label}</span>
                    <span className="import-kind-size">
                      {entry ? sizeText(entry) : "not held"}
                      {entry && placeText(entry) ? ` · ${placeText(entry)}` : ""}
                    </span>
                  </label>
                );
              })}
            </fieldset>
          </>
        )}

        <p className="import-folder">
          Saved to <code>{folderName(folder) || "…"}</code>{" "}
          <button
            type="button"
            className="link-button"
            onClick={() => void chooseDownloadFolder().then((picked) => picked && setFolder(picked))}
          >
            Change…
          </button>
        </p>

        <div className="modal-buttons">
          <button type="button" className="button" onClick={close}>
            Cancel
          </button>
          <button
            type="button"
            className="button primary"
            onClick={() => void download()}
            disabled={!found || !kinds.length || saving}
          >
            {saving ? "Downloading…" : `Download${kinds.length > 1 ? ` ${kinds.length} files` : ""}`}
          </button>
        </div>
      </form>
    </div>
  );
}

/** The last two parts of a path, which is enough to recognise it by. */
function folderName(path: string): string {
  const parts = path.split("/").filter(Boolean);
  return parts.slice(-2).join("/");
}
