import { useEffect, useMemo, useState } from "react";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { receive, send, type PrimersState } from "../bus";
import { formatBp } from "../lib/seq";
import { meltingTemp, primerMismatches, primerStats, primerTail } from "../lib/primers";
import type { NebPair } from "../lib/nebTm";
import { useNebTm } from "../lib/useNebTm";
import { connectTmSettings } from "../tmSettings";
import { TmSettingsFields, tmSource, useTmOptions } from "./TmSettings";

const inDesktopApp = "__TAURI_INTERNALS__" in window;

/** The separate window listing every primer in the open file. */
export function PrimersWindow() {
  const [state, setState] = useState<PrimersState | null>(null);

  useEffect(() => {
    let stop = () => {};
    void receive("primers-state", setState).then((unlisten) => {
      stop = unlisten;
      void send("primers-window-ready", null);
    });
    return () => stop();
  }, []);

  // The Tm calculator is one choice for the whole app.
  useEffect(() => {
    let stop = () => {};
    void connectTmSettings().then((unlisten) => (stop = unlisten));
    return () => stop();
  }, []);

  useEffect(() => {
    const title = state?.fileName ? `Primers — ${state.fileName}` : "Primers";
    if (inDesktopApp) void getCurrentWindow().setTitle(title);
    else document.title = title;
  }, [state?.fileName]);

  useEffect(() => {
    document.querySelector(".features-table tr.selected")?.scrollIntoView({ block: "nearest" });
  }, [state?.selectedPrimer]);

  const rows = useMemo(() => {
    if (!state) return [];
    return state.primers
      .map((primer, index) => {
        const tail = primerTail(primer);
        return {
          primer,
          index,
          tail,
          /** The part that anneals: the Tm that matters in the first cycles. */
          anneals: primer.sequence.slice(tail.length),
          mismatched: primerMismatches(primer, state.sequence).length,
        };
      })
      .sort((a, b) => a.primer.start - b.primer.start);
  }, [state]);
  const anyTail = rows.some((r) => r.tail);

  // A forward and a reverse primer make a PCR, which is what NEB needs to
  // recommend an annealing temperature.
  const [forwardPick, setForwardPick] = useState<number | null>(null);
  const [reversePick, setReversePick] = useState<number | null>(null);
  const forwards = rows.filter((r) => r.primer.strand === "forward");
  const reverses = rows.filter((r) => r.primer.strand === "reverse");
  const forward = forwards.find((r) => r.index === forwardPick) ?? forwards[0];
  const reverse = reverses.find((r) => r.index === reversePick) ?? reverses[0];
  const pair: NebPair | null = forward && reverse ? { seq1: forward.anneals, seq2: reverse.anneals } : null;
  // Once the overhangs have been copied into the product, the whole primers anneal.
  const wholePair: NebPair | null =
    pair && (forward.tail || reverse.tail) ? { seq1: forward.primer.sequence, seq2: reverse.primer.sequence } : null;

  const tmOptions = useTmOptions();
  const asked = useMemo<NebPair[]>(() => {
    const pairs: NebPair[] = [];
    for (const row of rows) {
      if (row.anneals) pairs.push({ seq1: row.anneals });
      if (row.tail) pairs.push({ seq1: row.primer.sequence });
    }
    if (pair) pairs.push(pair);
    if (wholePair) pairs.push(wholePair);
    return pairs;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rows, pair?.seq1, pair?.seq2, wholePair?.seq1, wholePair?.seq2]);
  const neb = useNebTm(asked, tmOptions);

  /** NEB's number when it is in; otherwise OpenGene's own, rather than a gap. */
  const tmText = (sequence: string) => {
    if (!sequence) return "—";
    const answer = neb.tm({ seq1: sequence })?.tm1;
    if (answer != null) return `${answer} °C`;
    if (tmOptions.method === "neb" && neb.loading) return "…";
    const own = meltingTemp(sequence);
    return own != null ? `${own} °C` : "—";
  };
  const taText = (of: NebPair | null) => {
    const ta = of ? neb.tm(of)?.ta : undefined;
    if (ta != null) return `${ta} °C`;
    return of && neb.loading ? "…" : "—";
  };
  const firstTa = pair ? neb.tm(pair)?.ta : undefined;
  const laterTa = wholePair ? neb.tm(wholePair)?.ta : undefined;

  if (!state || !state.fileName) {
    return <div className="features-window empty-note">Open a file in a sequence window to see its primers.</div>;
  }

  return (
    <div className="features-window">
      <header className="features-header">
        <strong>
          {rows.length} {rows.length === 1 ? "primer" : "primers"}
        </strong>
        <span className="muted">{state.fileName}</span>
        <span className="spacer" />
        <button className="button" onClick={() => void send("primer-edit", -1)}>
          Add Primer…
        </button>
      </header>
      {rows.length === 0 ? (
        <div className="empty-note">
          No primers yet. Select the bases a primer should anneal to in the sequence window, then press ⌘⇧P.
        </div>
      ) : (
        <div className="features-scroll">
          <table className="features-table primers-table">
            <thead>
              <tr>
                <th>Name</th>
                <th>Sequence, 5′→3′</th>
                <th className="num">Length</th>
                <th className="num">{anyTail ? "Tm (anneals)" : "Tm"}</th>
                {anyTail && <th className="num">Tm (whole)</th>}
                <th className="num">GC</th>
                <th>Strand</th>
                <th className="num">Anneals</th>
              </tr>
            </thead>
            <tbody>
              {rows.map(({ primer, index, tail, anneals, mismatched }) => (
                <tr
                  key={index}
                  className={index === state.selectedPrimer ? "selected" : ""}
                  onClick={() => void send("primer-clicked", index)}
                  onDoubleClick={() => void send("primer-edit", index)}
                  title="Click to select it in the sequence; double-click to edit it"
                >
                  <td className="name">
                    <span className="swatch primer-swatch" />
                    {primer.name}
                    {mismatched > 0 && (
                      <span
                        className="warn"
                        title={`${mismatched} ${mismatched === 1 ? "base does" : "bases do"} not match the sequence under this primer`}
                      >
                        {" "}
                        ⚠ {mismatched}
                      </span>
                    )}
                  </td>
                  <td className="mono primer-sequence">
                    {tail && <span className="primer-tail">{tail}</span>}
                    <span>{primer.sequence.slice(tail.length)}</span>
                  </td>
                  <td className="num">
                    {primer.sequence.length} nt{tail ? ` (+${tail.length})` : ""}
                  </td>
                  <td className="num">{tmText(anneals)}</td>
                  {anyTail && <td className="num muted">{tail ? tmText(primer.sequence) : "—"}</td>}
                  <td className="num">{Math.round(primerStats(primer.sequence, primer.end - primer.start).gc)}%</td>
                  <td>{primer.strand === "forward" ? "→" : "←"}</td>
                  <td className="num">
                    {formatBp(primer.start + 1)}..
                    {formatBp(primer.end > state.seqLen ? primer.end - state.seqLen : primer.end)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <footer className="primers-footer">
        <TmSettingsFields />
        {tmOptions.method === "neb" && (
          <div className="ta-pair">
            <label className="field">
              <span>Anneal</span>
              <select
                value={forward ? forward.index : ""}
                disabled={!forwards.length}
                onChange={(e) => setForwardPick(Number(e.target.value))}
              >
                {forwards.length ? (
                  forwards.map((r) => (
                    <option key={r.index} value={r.index}>
                      {r.primer.name}
                    </option>
                  ))
                ) : (
                  <option value="">no forward primer</option>
                )}
              </select>
            </label>
            <label className="field">
              <span>with</span>
              <select
                value={reverse ? reverse.index : ""}
                disabled={!reverses.length}
                onChange={(e) => setReversePick(Number(e.target.value))}
              >
                {reverses.length ? (
                  reverses.map((r) => (
                    <option key={r.index} value={r.index}>
                      {r.primer.name}
                    </option>
                  ))
                ) : (
                  <option value="">no reverse primer</option>
                )}
              </select>
            </label>
            <div className="field length">
              <span>{wholePair ? "Anneal at, first" : "Annealing temp"}</span>
              <output>{taText(pair)}</output>
            </div>
            {wholePair && (
              <div className="field length">
                <span>then</span>
                <output>{taText(wholePair)}</output>
              </div>
            )}
          </div>
        )}
        <span className="tm-source">{tmSource(tmOptions)}</span>
        {wholePair && firstTa != null && laterTa != null && firstTa !== laterTa && (
          <span className="tm-source tm-hint">
            The overhangs do not anneal yet, so run the first few cycles at {firstTa} °C and the rest at {laterTa} °C.
            NEB's own page gives {laterTa} °C for these two, because what you paste there is the whole primer.
          </span>
        )}
        {neb.error && <span className="warn tm-error">{neb.error}</span>}
      </footer>
    </div>
  );
}
