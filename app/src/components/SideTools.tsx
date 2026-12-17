import { useEffect, useRef, useState } from "react";
import { ALL_FRAMES, useDoc, useDocStore } from "../store";
import { PROTEIN_COLORS } from "../lib/seq";
import { ENZYME_COUNTS, REBASE_SOURCE } from "../lib/enzymes";
import { useSites } from "./useSites";

/** Vertical tool strip beside the map and sequence. Some tools are for the sequence only. */
export function SideTools() {
  const store = useDocStore();
  const view = useDoc((s) => s.view);
  const showOrfs = useDoc((s) => s.showOrfs);
  const showTranslations = useDoc((s) => s.showTranslations);
  const orfMinLength = useDoc((s) => s.orfMinLength);
  const { toggleOrfs, toggleTranslations } = store.getState();
  const [optionsOpen, setOptionsOpen] = useState(false);

  return (
    <nav className="side-tools" aria-label="Sequence tools">
      <EnzymeTool />
      <PrimerTool />
      {view === "sequence" && (
        <>
      <div className="tool-with-options">
        <button
          className={showOrfs ? "active" : ""}
          aria-pressed={showOrfs}
          onClick={toggleOrfs}
          title={showOrfs ? "Hide open reading frames" : `Translate: show open reading frames longer than ${orfMinLength} amino acids`}
        >
          <OrfIcon />
        </button>
        <button
          className={`options-toggle${optionsOpen ? " open" : ""}`}
          aria-label="Open reading frame options"
          aria-expanded={optionsOpen}
          onClick={() => setOptionsOpen((o) => !o)}
          title="Open reading frame options"
        >
          <svg width="8" height="8" viewBox="0 0 8 8" aria-hidden="true">
            <path d="M1 2.5 L4 5.5 L7 2.5" fill="none" stroke="currentColor" strokeWidth="1.5" />
          </svg>
        </button>
        {optionsOpen && <OrfOptions onClose={() => setOptionsOpen(false)} />}
      </div>
      <button
        className={showTranslations ? "active" : ""}
        aria-pressed={showTranslations}
        onClick={toggleTranslations}
        title={showTranslations ? "Hide translations of all CDS features" : "Show translations of all CDS features"}
      >
        <FeatureTranslationIcon />
      </button>
        </>
      )}
    </nav>
  );
}

/**
 * Primers on/off, plus adding one over the selection. The second button
 * stays enabled with nothing selected: the dialog then asks for the range.
 */
function PrimerTool() {
  const store = useDocStore();
  const show = useDoc((s) => s.showPrimers);
  const count = useDoc((s) => s.doc.record.primers.length);
  const hasSelection = useDoc((s) => !!s.selection && s.selection.start !== s.selection.end);
  const { togglePrimers, openPrimerDialog } = store.getState();
  return (
    <div className="tool-with-options">
      <button
        className={show ? "active" : ""}
        aria-pressed={show}
        onClick={togglePrimers}
        title={show ? `Hide primers (${count})` : `Show primers (${count})`}
      >
        <PrimerIcon />
      </button>
      <button
        className="options-toggle"
        aria-label="Add primer"
        onClick={() => openPrimerDialog({ mode: "add" })}
        title={hasSelection ? "Add a primer over the selection (⌘⇧P)" : "Add a primer (⌘⇧P)"}
      >
        <svg width="8" height="8" viewBox="0 0 8 8" aria-hidden="true">
          <path d="M4 1 V7 M1 4 H7" fill="none" stroke="currentColor" strokeWidth="1.5" />
        </svg>
      </button>
    </div>
  );
}

function PrimerIcon() {
  return (
    <svg width="18" height="18" viewBox="0 0 18 18" aria-hidden="true">
      <path d="M2 6.5 H15" stroke="currentColor" strokeWidth="1.3" fill="none" opacity="0.45" />
      <path d="M2 11.5 H15" stroke="currentColor" strokeWidth="1.3" fill="none" opacity="0.45" />
      <path d="M3 9 H12" stroke="currentColor" strokeWidth="1.8" fill="none" />
      <path d="M11 6.9 L14 9 L11 11.1 Z" fill="currentColor" />
    </svg>
  );
}

/** Restriction sites on/off, with options for which enzymes. */
function EnzymeTool() {
  const store = useDocStore();
  const show = useDoc((s) => s.showEnzymes);
  const [open, setOpen] = useState(false);
  return (
    <div className="tool-with-options">
      <button
        className={show ? "active" : ""}
        aria-pressed={show}
        onClick={store.getState().toggleEnzymes}
        title={show ? "Hide restriction sites" : "Show restriction sites"}
      >
        <ScissorsIcon />
      </button>
      <button
        className={`options-toggle${open ? " open" : ""}`}
        aria-label="Restriction site options"
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
        title="Restriction site options"
      >
        <svg width="8" height="8" viewBox="0 0 8 8" aria-hidden="true">
          <path d="M1 2.5 L4 5.5 L7 2.5" fill="none" stroke="currentColor" strokeWidth="1.5" />
        </svg>
      </button>
      {open && <EnzymeOptions onClose={() => setOpen(false)} />}
    </div>
  );
}

const CUT_CHOICES = [
  { cuts: 1, label: "Once (unique sites)" },
  { cuts: 2, label: "Up to twice" },
  { cuts: 3, label: "Up to 3 times" },
];

export function EnzymeOptions({ onClose }: { onClose: () => void }) {
  const store = useDocStore();
  const show = useDoc((s) => s.showEnzymes);
  const maxCuts = useDoc((s) => s.enzymeMaxCuts);
  const set = useDoc((s) => s.enzymeSet);
  const sites = useSites();
  const { toggleEnzymes, setEnzymeMaxCuts, setEnzymeSet } = store.getState();
  const panel = useClickOutside(onClose);
  const enzymeCount = new Set(sites.map((s) => s.group)).size;

  return (
    <div className="popover enzyme-options" ref={panel} role="dialog" aria-label="Restriction site options">
      <label className="popover-row">
        <input type="checkbox" checked={show} onChange={toggleEnzymes} />
        <strong>Show restriction sites</strong>
      </label>
      <p className="popover-section">Enzymes that cut</p>
      <div className="radio-list" role="radiogroup" aria-label="Enzymes that cut">
        {CUT_CHOICES.map((c) => (
          <label key={c.cuts}>
            <input type="radio" name="enzyme-cuts" checked={maxCuts === c.cuts} onChange={() => setEnzymeMaxCuts(c.cuts)} />
            {c.label}
          </label>
        ))}
      </div>
      <p className="popover-section">From</p>
      <div className="radio-list" role="radiogroup" aria-label="Which enzymes">
        <label>
          <input type="radio" name="enzyme-set" checked={set === "commercial"} onChange={() => setEnzymeSet("commercial")} />
          Commercially available ({ENZYME_COUNTS.commercial})
        </label>
        <label>
          <input type="radio" name="enzyme-set" checked={set === "all"} onChange={() => setEnzymeSet("all")} />
          Everything in REBASE ({ENZYME_COUNTS.all.toLocaleString()})
        </label>
      </div>
      <p className="popover-hint">
        {show ? `${enzymeCount} ${enzymeCount === 1 ? "enzyme" : "enzymes"} shown. ` : ""}
        Enzymes with the same site and cut are shown under one name. Data: {REBASE_SOURCE.split(",")[0]}.
      </p>
    </div>
  );
}

/** A ref for a popover that closes on a click outside it (or on its toggle) and on Escape. */
function useClickOutside(onClose: () => void) {
  const panel = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const onPointer = (e: PointerEvent) => {
      const target = e.target as Node;
      if (panel.current && !panel.current.contains(target) && !(target as Element).closest?.(".options-toggle")) onClose();
    };
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    document.addEventListener("pointerdown", onPointer);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", onPointer);
      document.removeEventListener("keydown", onKey);
    };
  }, [onClose]);
  return panel;
}

const FORWARD = [1, 2, 3];
const REVERSE = [-1, -2, -3];
const frameName = (f: number) => (f > 0 ? `+${f}` : `−${-f}`);

/** Dropdown with the ORF criteria: which frames, and the minimum length. */
export function OrfOptions({ onClose }: { onClose: () => void }) {
  const store = useDocStore();
  const showOrfs = useDoc((s) => s.showOrfs);
  const frames = useDoc((s) => s.orfFrames);
  const minLength = useDoc((s) => s.orfMinLength);
  const { toggleOrfs, setOrfFrames, setOrfMinLength } = store.getState();
  const [lengthText, setLengthText] = useState(String(minLength));
  const panel = useRef<HTMLDivElement>(null);

  // Close on a click outside the panel or on Escape.
  useEffect(() => {
    const onPointer = (e: PointerEvent) => {
      const target = e.target as Node;
      if (panel.current && !panel.current.contains(target) && !(target as Element).closest?.(".options-toggle")) onClose();
    };
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    document.addEventListener("pointerdown", onPointer);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", onPointer);
      document.removeEventListener("keydown", onKey);
    };
  }, [onClose]);

  const toggleFrame = (f: number) =>
    setOrfFrames(frames.includes(f) ? frames.filter((x) => x !== f) : ALL_FRAMES.filter((x) => x === f || frames.includes(x)));
  const setGroup = (group: number[], on: boolean) =>
    setOrfFrames(ALL_FRAMES.filter((x) => (group.includes(x) ? on : frames.includes(x))));

  const onLength = (text: string) => {
    setLengthText(text);
    const n = Number(text);
    if (Number.isInteger(n) && n >= 1 && n <= 100000) setOrfMinLength(n);
  };
  const lengthInvalid = !(Number.isInteger(Number(lengthText)) && Number(lengthText) >= 1);

  const group = (label: string, list: number[], color: string) => {
    const on = list.filter((f) => frames.includes(f)).length;
    return (
      <fieldset className="frame-group" disabled={!showOrfs}>
        <label className="group-label">
          <input
            type="checkbox"
            checked={on === list.length}
            ref={(el) => {
              if (el) el.indeterminate = on > 0 && on < list.length;
            }}
            onChange={(e) => setGroup(list, e.target.checked)}
          />
          <span className="swatch" style={{ background: color }} />
          {label}
        </label>
        <div className="frames">
          {list.map((f) => (
            <label key={f}>
              <input type="checkbox" checked={frames.includes(f)} onChange={() => toggleFrame(f)} />
              {frameName(f)}
            </label>
          ))}
        </div>
      </fieldset>
    );
  };

  return (
    <div className="popover orf-options" ref={panel} role="dialog" aria-label="Open reading frame options">
      <label className="popover-row">
        <input type="checkbox" checked={showOrfs} onChange={toggleOrfs} />
        <strong>Show open reading frames</strong>
      </label>
      <p className="popover-hint">
        Every ATG to the next in-frame stop codon (TAA, TAG, TGA), on both strands, longer than the length below.
      </p>
      <p className="popover-section">Only show these frames (optional)</p>
      {group("Forward frames", FORWARD, PROTEIN_COLORS.forward)}
      {group("Reverse frames", REVERSE, PROTEIN_COLORS.reverse)}
      <label className="popover-row length-row">
        Longer than
        <input
          type="number"
          min={1}
          max={100000}
          value={lengthText}
          aria-invalid={lengthInvalid}
          onChange={(e) => onLength(e.target.value)}
        />
        amino acids
      </label>
    </div>
  );
}

function ScissorsIcon() {
  return (
    <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true">
      <circle cx="6" cy="6.5" r="3" />
      <circle cx="6" cy="17.5" r="3" />
      <path d="M8.6 8 L20.5 17.5 M8.6 16 L20.5 6.5" strokeLinecap="round" />
    </svg>
  );
}

/** Three bases (a codon) bracketed into one amino acid. */
function OrfIcon() {
  return (
    <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true">
      <rect x="2.5" y="2.5" width="5" height="5" rx="1" />
      <rect x="9.5" y="2.5" width="5" height="5" rx="1" />
      <rect x="16.5" y="2.5" width="5" height="5" rx="1" />
      <path d="M5 9.5 V11 H19 V9.5 M12 11 V12.5" strokeLinecap="round" />
      <text x="12" y="21.5" textAnchor="middle" fontSize="9" fontWeight="700" fill="currentColor" stroke="none" fontFamily="var(--font)">
        M
      </text>
    </svg>
  );
}

/** A feature arrow with an amino-acid strip under it. */
function FeatureTranslationIcon() {
  return (
    <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true">
      <path d="M2.5 4 H17 L21.5 8 L17 12 H2.5 Z" strokeLinejoin="round" />
      <rect x="2.5" y="15" width="19" height="6.5" rx="1.5" />
      <text x="12" y="20.6" textAnchor="middle" fontSize="6" fontWeight="700" fill="currentColor" stroke="none" fontFamily="var(--font)">
        M K V
      </text>
    </svg>
  );
}
