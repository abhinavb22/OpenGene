import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { useDoc, useDocStore, type PrimerDialog as PrimerDialogState } from "../store";
import { formatBp } from "../lib/seq";
import { rangeError, rangeLength } from "../lib/featureEdit";
import {
  cleanBases,
  findBindingSites,
  meltingTemp,
  MIN_ANNEAL,
  nextPrimerName,
  primerBinding,
  primerMismatches,
  primerStats,
  siteLabel,
  siteScore,
  type BindingSite,
} from "../lib/primers";
import type { NebPair } from "../lib/nebTm";
import { useNebTm } from "../lib/useNebTm";
import { TmSettingsFields, useTmOptions } from "./TmSettings";
import { recordPrimer } from "../lib/primerRepository";
import type { OpenedFile, Primer, Strand } from "../types";

/**
 * Add or edit a primer. The whole primer can be typed or pasted; OpenGene
 * finds the longest stretch at its 3′ end that matches the sequence, and
 * treats whatever comes before that as the 5′ overhang. Opening it with bases
 * selected starts from those bases.
 */
export function PrimerDialog() {
  const dialog = useDoc((s) => s.primerDialog);
  const doc = useDoc((s) => s.doc);
  if (!dialog || !doc) return null;
  return <PrimerDialogForm dialog={dialog} doc={doc} />;
}

function PrimerDialogForm({ dialog, doc }: { dialog: NonNullable<PrimerDialogState>; doc: OpenedFile }) {
  const store = useDocStore();
  const selection = useDoc((s) => s.selection);
  const { openPrimerDialog, addPrimer, updatePrimer, deletePrimer } = store.getState();

  const record = doc.record;
  const seqLen = record.sequence.length;
  const original = dialog.mode === "edit" ? record.primers[dialog.index] : undefined;

  const initial = useMemo(() => {
    if (original) {
      return {
        name: original.name,
        sequence: original.sequence,
        anchor: { start: original.start, end: original.end, strand: original.strand },
      };
    }
    // From a selection: start with the bases it covers, read along the top strand.
    const sel = selection && selection.start !== selection.end ? selection : null;
    const range = sel ? { start: sel.start, end: sel.end < sel.start ? seqLen + sel.end : sel.end } : null;
    return {
      name: nextPrimerName(record.primers),
      sequence: range ? primerBinding({ ...range, strand: "forward" }, record.sequence) : "",
      anchor: range ? { ...range, strand: "forward" as Strand } : null,
    };
    // Only when the dialog opens.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dialog]);

  const [name, setName] = useState(initial.name);
  const [sequence, setSequence] = useState(initial.sequence);
  /** The site the user settled on: from the selection, the range fields, or a choice. */
  const [anchor, setAnchor] = useState<BindingSite | null>(
    initial.anchor ? { ...initial.anchor, matchLength: initial.anchor.end - initial.anchor.start, mismatches: 0 } : null,
  );
  const nameRef = useRef<HTMLInputElement>(null);
  /** The sequence box is plain text while it is being typed in, marked up after. */
  const [typing, setTyping] = useState(dialog.mode === "add");
  const sequenceRef = useRef<HTMLTextAreaElement>(null);
  const opened = useRef(true);
  useEffect(() => {
    if (opened.current) {
      opened.current = false; // the name field keeps the focus it was given
      return;
    }
    const box = sequenceRef.current;
    if (!typing || !box) return;
    box.focus();
    box.setSelectionRange(box.value.length, box.value.length);
  }, [typing]);

  useEffect(() => {
    nameRef.current?.select();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        openPrimerDialog(null);
      }
    };
    document.addEventListener("keydown", onKey, true);
    return () => document.removeEventListener("keydown", onKey, true);
  }, [openPrimerDialog]);

  const clean = cleanBases(sequence);
  const sites = useMemo(
    () => findBindingSites(record.sequence, record.topology, clean),
    [record.sequence, record.topology, clean],
  );
  const site: BindingSite | null = useMemo(() => {
    // A site the user chose or typed wins, as long as the primer would still
    // prime there on the same terms the aligner uses — a mutagenic primer
    // keeps its site despite the base it means to change. Otherwise take the
    // best alignment, when there is only one.
    if (anchor) {
      const scored = siteScore(record.sequence, clean, anchor);
      if (scored) return { ...anchor, matchLength: anchor.end - anchor.start, mismatches: scored.mismatches, blocks: scored.blocks };
    }
    if (!sites.length) return null;
    const picked = anchor && sites.find((s) => s.start === anchor.start && s.strand === anchor.strand);
    return picked ?? (sites.length === 1 ? sites[0] : null);
  }, [sites, anchor, clean, record.sequence]);

  // The aligner already stretches the site over any mismatch it carries.
  const bound = site;
  const strand: Strand = site?.strand ?? anchor?.strand ?? "forward";
  const tail = bound ? clean.slice(0, clean.length - (bound.end - bound.start)) : "";
  const anneals = bound ? clean.slice(tail.length) : "";
  // Which of the annealing bases disagree with the template, in primer order.
  const mismatched = useMemo(() => {
    if (!bound) return new Set<number>();
    const wrong = primerMismatches({ sequence: clean, start: bound.start, end: bound.end, strand: bound.strand }, record.sequence);
    const len = record.sequence.length;
    const indexOf = (pos: number) => {
      const along = ((pos - bound.start) % len + len) % len;
      return bound.strand === "forward" ? along : bound.end - bound.start - 1 - along;
    };
    return new Set(wrong.map(indexOf));
  }, [bound, clean, record.sequence]);

  // Melting temperatures come from NEB for the chosen product, or from
  // OpenGene's own nearest-neighbour sum when NEB is off or unreachable.
  const tmOptions = useTmOptions();
  const asked = useMemo<NebPair[]>(() => {
    const pairs: NebPair[] = [];
    if (anneals) pairs.push({ seq1: anneals });
    if (tail && clean) pairs.push({ seq1: clean });
    return pairs;
  }, [anneals, tail, clean]);
  const neb = useNebTm(asked, tmOptions);
  const nebTmOf = (sequence: string) => (sequence ? neb.tm({ seq1: sequence })?.tm1 : undefined);
  const stats = primerStats(clean, bound ? bound.end - bound.start : 0, {
    tm: nebTmOf(anneals),
    tmWhole: nebTmOf(clean),
  });
  // NEB's number when it is in; otherwise OpenGene's own, rather than a gap.
  const tmText = (sequence: string) => {
    if (!sequence) return "—";
    const answer = nebTmOf(sequence);
    if (answer != null) return `${answer} °C`;
    if (tmOptions.method === "neb" && neb.loading) return "…";
    const own = meltingTemp(sequence);
    return own != null ? `${own} °C` : "—";
  };

  /** Replace the annealing part with the bases of `range`, keeping the tail. */
  const anneal = (range: { start: number; end: number }, onStrand: Strand, keepTail = tail) => {
    setSequence(keepTail + primerBinding({ ...range, strand: onStrand }, record.sequence));
    setAnchor({ ...range, strand: onStrand, matchLength: range.end - range.start, mismatches: 0 });
  };

  const flipStrand = (next: Strand) => {
    if (next === strand) return;
    // Keep the same window, read from the other strand.
    if (site) anneal({ start: site.start, end: site.end }, next);
    else if (anchor) setAnchor({ ...anchor, strand: next });
  };

  // The range inputs follow the site, and re-anchor the primer when edited.
  const [startText, setStartText] = useState("");
  const [endText, setEndText] = useState("");
  const [editingRange, setEditingRange] = useState(false);
  const shownStart = editingRange ? startText : bound ? String(bound.start + 1) : "";
  const shownEnd = editingRange ? endText : bound ? String(bound.end > seqLen ? bound.end - seqLen : bound.end) : "";

  const applyRange = (startValue: string, endValue: string) => {
    const start = Number(startValue);
    const end = Number(endValue);
    if (!startValue.trim() || !endValue.trim()) return;
    if (rangeError(start, end, seqLen, record.topology)) return;
    anneal({ start: start - 1, end: end >= start ? end : seqLen + end }, strand);
    setEditingRange(false);
  };

  const several = sites.length > 1;
  const problem = !name.trim()
    ? "Give the primer a name."
    : !clean
      ? "Type the primer's sequence, or select the bases it should anneal to."
      : !sites.length
        ? `This primer does not anneal anywhere: its 3′ end must match the sequence, over at least ${MIN_ANNEAL} bases.`
        : !site
          ? `This primer binds in ${sites.length} places. Choose the one you mean.`
          : null;

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (problem || !bound) return;
    const primer: Primer = {
      name: name.trim(),
      sequence: clean,
      start: bound.start,
      end: bound.end,
      strand: bound.strand,
      qualifiers: original?.qualifiers,
    };
    if (dialog.mode === "edit") updatePrimer(dialog.index, primer);
    else addPrimer(primer);
    // Every primer made here also goes to the app's central repository.
    recordPrimer(primer, record.name);
  };

  return (
    <div className="modal-backdrop" onPointerDown={(e) => e.target === e.currentTarget && openPrimerDialog(null)}>
      <form className="modal primer-dialog" onSubmit={submit} aria-label={original ? "Edit primer" : "Add primer"}>
        <h2>{original ? "Edit Primer" : "Add Primer"}</h2>

        <div className="field-row">
          <label className="field">
            <span>Name</span>
            <input ref={nameRef} value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. M13-fwd" />
          </label>
          <div className="field">
            <span>Direction</span>
            <div className="segmented" role="radiogroup" aria-label="Direction">
              {(["forward", "reverse"] as const).map((s) => (
                <button
                  key={s}
                  type="button"
                  role="radio"
                  aria-checked={strand === s}
                  className={strand === s ? "on" : ""}
                  onClick={() => flipStrand(s)}
                >
                  {s === "forward" ? "→ Forward" : "← Reverse"}
                </button>
              ))}
            </div>
          </div>
        </div>

        <div className="field">
          <span id="primer-sequence-label">Primer, 5′→3′</span>
          {typing ? (
            <textarea
              ref={sequenceRef}
              aria-labelledby="primer-sequence-label"
              className="mono primer-input"
              rows={2}
              value={sequence}
              onChange={(e) => {
                setSequence(e.target.value);
                setAnchor(null); // let the new sequence say where it binds
                setEditingRange(false);
              }}
              onBlur={() => setTyping(false)}
              placeholder="Type or paste the whole primer, overhang included"
              spellCheck={false}
            />
          ) : (
            <div
              role="textbox"
              tabIndex={0}
              aria-labelledby="primer-sequence-label"
              className="mono primer-input primer-shown"
              onFocus={() => setTyping(true)}
              onClick={() => setTyping(true)}
            >
              {clean ? (
                <>
                  {tail && <span className="primer-tail">{tail}</span>}
                  <span className="primer-binding">
                    {mismatched.size
                      ? [...anneals].map((base, i) => (
                          <span key={i} className={mismatched.has(i) ? "primer-mismatch" : undefined}>
                            {base}
                          </span>
                        ))
                      : clean.slice(tail.length)}
                  </span>
                </>
              ) : (
                <span className="placeholder">Type or paste the whole primer, overhang included</span>
              )}
            </div>
          )}
        </div>

        {several && (
          <div className="field">
            <span>This primer binds in {sites.length} places</span>
            <div className="radio-list site-choices" role="radiogroup" aria-label="Binding site">
              {sites.map((s) => (
                <label key={`${s.start}-${s.strand}`}>
                  <input
                    type="radio"
                    name="binding-site"
                    checked={site?.start === s.start && site?.strand === s.strand}
                    onChange={() => setAnchor(s)}
                  />
                  {siteLabel(s, seqLen)}
                </label>
              ))}
            </div>
            <p className="field-hint warn">
              The 3′ end matches more than one place, so PCR may give non-specific products. Lengthen the primer, or
              pick the site you mean.
            </p>
          </div>
        )}

        <div className="field-row">
          <label className="field">
            <span>Anneals from</span>
            <input
              inputMode="numeric"
              value={shownStart}
              onChange={(e) => {
                setEditingRange(true);
                setStartText(e.target.value);
              }}
              onBlur={(e) => applyRange(e.target.value, shownEnd)}
              onKeyDown={(e) => e.key === "Enter" && (e.preventDefault(), applyRange(shownStart, shownEnd))}
              placeholder="1"
            />
          </label>
          <label className="field">
            <span>to</span>
            <input
              inputMode="numeric"
              value={shownEnd}
              onChange={(e) => {
                setEditingRange(true);
                setEndText(e.target.value);
              }}
              onBlur={(e) => applyRange(shownStart, e.target.value)}
              onKeyDown={(e) => e.key === "Enter" && (e.preventDefault(), applyRange(shownStart, shownEnd))}
              placeholder={String(seqLen)}
            />
          </label>
          <div className="field length">
            <span>Anneals over</span>
            <output>{bound ? `${formatBp(rangeLength(bound.start + 1, bound.end, seqLen))} bp` : "—"}</output>
          </div>
        </div>

        <dl className="primer-stats">
          <div>
            <dt>Length</dt>
            <dd>{stats.length ? `${stats.length} nt` : "—"}</dd>
          </div>
          <div>
            <dt>Overhang</dt>
            <dd>{site ? `${tail.length} nt` : "—"}</dd>
          </div>
          <div>
            <dt>GC</dt>
            <dd>{stats.length ? `${Math.round(stats.gc)}%` : "—"}</dd>
          </div>
        </dl>

        <div className="tm-row">
          <TmSettingsFields />
          <dl className="primer-stats">
            <div>
              <dt>Tm (anneals)</dt>
              <dd>{tmText(anneals)}</dd>
            </div>
            {tail.length > 0 && (
              <div>
                <dt>Tm (whole)</dt>
                <dd>{tmText(clean)}</dd>
              </div>
            )}
          </dl>
        </div>
        {neb.error && <p className="field-hint warn">{neb.error}</p>}

        {bound && mismatched.size > 0 && (
          <p className="field-hint warn">
            {mismatched.size === 1 ? "1 base of this primer does not match" : `${mismatched.size} bases of this primer do not match`}{" "}
            the template under it (shown in red). That is what a mutagenic primer is for; check it is the change you meant.
          </p>
        )}
        {site && stats.warnings.map((w) => (
          <p className="field-hint warn" key={w}>
            {w}
          </p>
        ))}
        {problem && (clean || !name.trim()) && <p className="field-error">{problem}</p>}

        <div className="modal-buttons">
          {original && (
            <button type="button" className="button danger" onClick={() => deletePrimer(dialog.mode === "edit" ? dialog.index : -1)}>
              Delete
            </button>
          )}
          <span className="spacer" />
          <button type="button" className="button" onClick={() => openPrimerDialog(null)}>
            Cancel
          </button>
          <button type="submit" className="button primary" disabled={!!problem}>
            {original ? "Save" : "Add Primer"}
          </button>
        </div>
      </form>
    </div>
  );
}
