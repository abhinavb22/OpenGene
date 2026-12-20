import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { takeAlignmentView, type AlignmentView } from "../api";
import { alignmentBlocks, alignmentColumns, differenceStops, featureLanes, type AlignmentBlock } from "../lib/alignmentText";
import type { Alignment } from "../types";
import { featureColor, textColorOn } from "../lib/seq";
import { identity } from "../lib/trace";

/**
 * One sequencing read aligned to a sequence, in its own window: the sequence
 * on top, the read below, `|` for a match and `#` for a mismatch, `-` where
 * one side has a gap.
 */
export function AlignmentWindow() {
  const [view, setView] = useState<AlignmentView | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    takeAlignmentView()
      .then((v) => (v ? setView(v) : setFailed(true)))
      .catch(() => setFailed(true));
  }, []);
  if (failed) return <div className="alignment-window"><p className="alignment-empty">Nothing to show.</p></div>;
  if (!view) return <div className="alignment-window" />;
  return <AlignmentBody view={view} />;
}

/** Splits one line into runs that share a highlight, so each run is one span. */
function runs(text: string, marks: string): { text: string; mark: string }[] {
  const out: { text: string; mark: string }[] = [];
  for (let i = 0; i < text.length; i++) {
    const last = out[out.length - 1];
    if (last && last.mark === marks[i]) last.text += text[i];
    else out.push({ text: text[i], mark: marks[i] });
  }
  return out;
}

function Line({ text, marks }: { text: string; marks: string }) {
  return (
    <>
      {runs(text, marks).map((r, i) =>
        r.mark === " " ? r.text : <span key={i} className={r.mark === "#" ? "aln-mismatch" : "aln-gap"}>{r.text}</span>,
      )}
    </>
  );
}

/** A percentage that only says 100.0% when it is exactly 100: 99.97% shows as 99.9%. */
function shownPercent(x: number): string {
  const pct = x * 100;
  return `${(pct < 100 ? Math.floor(pct * 10) / 10 : pct).toFixed(1)}%`;
}

/** The numbers shown above an alignment; positions are 1-based, as read:sequence. */
function alignmentStats(columns: ReturnType<typeof alignmentColumns>, a: Alignment, seqLen: number) {
  const first = (xs: number[]) => xs.find((p) => p > 0) ?? 0;
  const last = (xs: number[]) => [...xs].reverse().find((p) => p > 0) ?? 0;
  return {
    start: `${first(columns.bottomPos)}:${first(columns.topPos)}`,
    stop: `${last(columns.bottomPos)}:${last(columns.topPos)}`,
    cover: `${Math.min(100, ((a.end - a.start) / seqLen) * 100).toFixed(1)}%`,
    matches: shownPercent(identity(a)),
  };
}

/** Selects columns [k0, k1) of the read line in block `block` and brings them into view. */
function selectInBlock(area: HTMLElement, block: number, k0: number, k1: number, prefix: number) {
  const line = area.querySelector(`pre[data-block="${block}"][data-row="read"]`);
  if (!line) return;
  const at = (offset: number): { node: Node; offset: number } | null => {
    const walker = document.createTreeWalker(line, NodeFilter.SHOW_TEXT);
    let seen = 0;
    for (let n = walker.nextNode(); n; n = walker.nextNode()) {
      const len = n.textContent?.length ?? 0;
      if (offset <= seen + len) return { node: n, offset: offset - seen };
      seen += len;
    }
    return null;
  };
  const from = at(prefix + k0);
  const to = at(prefix + k1);
  if (!from || !to) return;
  const range = document.createRange();
  range.setStart(from.node, from.offset);
  range.setEnd(to.node, to.offset);
  const selection = window.getSelection();
  selection?.removeAllRanges();
  selection?.addRange(range);
  line.scrollIntoView({ block: "center", behavior: "smooth" });
}

export function AlignmentBody({
  view,
  fontSize,
  type,
  extra,
}: {
  view: AlignmentView;
  fontSize?: number;
  /** What the aligned sequence is (a sequencing read, Addgene...), shown after its name. */
  type?: string;
  /** Controls shown in the header after the type. */
  extra?: ReactNode;
}) {
  const { alignment, reference, read } = view;
  const columns = useMemo(() => alignmentColumns(reference, read, alignment), [reference, read, alignment]);
  const digits = Math.max(String(reference.length).length, String(read.length).length);
  const prefix = 5 + digits + 1; // "Seq  " / "Read " + position + space
  const suffix = 1 + digits;

  // As many bases per line as fit the window.
  const area = useRef<HTMLDivElement>(null);
  const probe = useRef<HTMLSpanElement>(null);
  const [width, setWidth] = useState(60);
  const [charPx, setCharPx] = useState(0);
  useLayoutEffect(() => {
    const el = area.current;
    if (!el) return;
    const fit = () => {
      const char = probe.current?.getBoundingClientRect().width ?? 0;
      if (!char) return;
      setCharPx(char / 10);
      const style = getComputedStyle(el);
      const inner = el.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
      const fits = Math.floor(inner / (char / 10)) - prefix - suffix;
      setWidth(Math.max(10, Math.floor(fits / 10) * 10));
    };
    fit();
    const observer = new ResizeObserver(fit);
    observer.observe(el);
    return () => observer.disconnect();
  }, [prefix, suffix, fontSize]);

  const blocks = useMemo(() => alignmentBlocks(columns, width), [columns, width]);
  const pos = (n: number | null) => (n === null ? "" : String(n)).padStart(digits);
  const features = view.features ?? [];
  const stats = useMemo(() => alignmentStats(columns, alignment, reference.length), [columns, alignment, reference.length]);

  // "Go to mismatch": each press selects the next place the read is not a match.
  const stops = useMemo(() => differenceStops(columns.middle), [columns.middle]);
  const [stop, setStop] = useState(-1);
  useEffect(() => setStop(-1), [columns]);
  const goToMismatch = () => {
    if (!stops.length || !area.current) return;
    const next = (stop + 1) % stops.length;
    const { from, to } = stops[next];
    const block = Math.floor(from / width);
    // A run that runs over the end of its line is selected to that line's end.
    selectInBlock(area.current, block, from - block * width, Math.min(to, (block + 1) * width) - block * width, prefix);
    setStop(next);
  };

  return (
    <div className="alignment-window">
      <header className="alignment-header">
        <h1>
          {view.readName} <span className="muted">aligned to</span> {view.referenceName}
          {type && <span className="alignment-type"> · <span className="muted">Type:</span> {type}</span>}
          {extra}
        </h1>
        <dl className="primer-stats">
          <div>
            <dt>Start (read:seq)</dt>
            <dd>{stats.start}</dd>
          </div>
          <div>
            <dt>Stop (read:seq)</dt>
            <dd>{stats.stop}</dd>
          </div>
          <div>
            <dt>Cover</dt>
            <dd>{stats.cover}</dd>
          </div>
          <div>
            <dt>Matches</dt>
            <dd>{stats.matches}</dd>
          </div>
          <div>
            <dt>Mismatches</dt>
            <dd>{alignment.mismatches}</dd>
          </div>
          <div className="alignment-goto">
            <dt aria-hidden>&nbsp;</dt>
            <dd>
              <button
                type="button"
                className="button"
                disabled={!stops.length}
                title={stops.length ? "Select the next mismatch, insertion or deletion" : "The read matches the sequence everywhere"}
                onClick={goToMismatch}
              >
                Go to mismatch
              </button>
              {stops.length > 0 && stop >= 0 && <span className="muted"> {stop + 1} of {stops.length}</span>}
            </dd>
          </div>
        </dl>
      </header>
      <div className="alignment-text" ref={area} style={fontSize ? { fontSize } : undefined}>
        <span className="alignment-probe" ref={probe} aria-hidden>
          MMMMMMMMMM
        </span>
        {blocks.map((b: AlignmentBlock, i) => {
          const sideMarks = (side: string) =>
            [...side].map((c, k) => (c === "-" ? "-" : b.middle[k] === "#" ? "#" : " ")).join("");
          const topMarks = sideMarks(b.top);
          const bottomMarks = sideMarks(b.bottom);
          const middleMarks = [...b.middle].map((c) => (c === "#" ? "#" : " ")).join("");
          return (
            <div key={i} className="alignment-block">
              <pre className="aln-line" data-block={i} data-row="read">
                <span className="aln-gutter">{"Read "}{pos(b.bottomFrom)}</span> <Line text={b.bottom} marks={bottomMarks} /> <span className="aln-gutter">{pos(b.bottomTo)}</span>
              </pre>
              <pre className="aln-line aln-middle">
                {" ".repeat(prefix)}
                <Line text={b.middle} marks={middleMarks} />
              </pre>
              <pre className="aln-line">
                <span className="aln-gutter">{"Seq  "}{pos(b.topFrom)}</span> <Line text={b.top} marks={topMarks} /> <span className="aln-gutter">{pos(b.topTo)}</span>
              </pre>
              {featureLanes(columns.topPos.slice(i * width, (i + 1) * width), features, reference.length).map((lane, r) => (
                <div key={r} className="aln-feature-lane" style={{ marginLeft: prefix * charPx }}>
                  {lane.map((bar, k) => {
                    const color = featureColor(bar.feature);
                    return (
                      <span
                        key={k}
                        className={`aln-feature${bar.head ? ` head-${bar.head}` : ""}`}
                        style={{ left: bar.from * charPx, width: (bar.to - bar.from) * charPx, background: color, color: textColorOn(color) }}
                        title={bar.feature.label}
                      >
                        {bar.feature.label || bar.feature.kind}
                      </span>
                    );
                  })}
                </div>
              ))}
            </div>
          );
        })}
      </div>
    </div>
  );
}
