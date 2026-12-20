import { useEffect, useMemo, useRef, useState } from "react";
import {
  CHROMATOGRAM,
  TRACE_ROW,
  chromatogram,
  oriented,
  traceBasesPerRow,
  traceRowHeight,
  visibleRows,
  type Oriented,
} from "../lib/chromatogram";
import { BASE_COLOURS, POOR_QUALITY, alignmentSummary, featureRuns, mapAlignment, placeText } from "../lib/trace";
import { featureColor, textColorOn } from "../lib/seq";
import { SELF_TRACE, TRACE_ZOOMS, useDoc, useDocStore } from "../store";
import type { AlignedTrace, SeqRecord, Trace } from "../types";

interface Showing {
  trace: Trace;
  reverse: boolean;
  /** Null for a trace file's own chromatogram, which sits on nothing. */
  aligned: AlignedTrace | null;
}

/**
 * The chromatogram: the four dye lines with the called bases over them,
 * wrapped into rows down the pane. A trace file shows its own; a sequence
 * shows a trace added to it, with the sequence's own bases and its features
 * over the stretch each row covers.
 */
export function TraceView() {
  const store = useDocStore();
  const record = useDoc((s) => s.doc.record);
  const selected = useDoc((s) => s.selectedTrace);
  const zoom = useDoc((s) => s.traceZoom);
  const { selectTrace, setTraceZoom, removeTrace, select } = store.getState();

  const placed = useMemo(() => record.traces ?? [], [record.traces]);
  const showing: Showing | null = useMemo(() => {
    if (selected === SELF_TRACE && record.trace) return { trace: record.trace, reverse: false, aligned: null };
    const found = placed.find((t) => t.id === selected) ?? placed[0];
    if (found) return { trace: found.trace, reverse: found.alignment.strand === "reverse", aligned: found };
    if (record.trace) return { trace: record.trace, reverse: false, aligned: null };
    return null;
  }, [record.trace, placed, selected]);

  const scroller = useRef<HTMLDivElement>(null);
  const [scrollTop, setScrollTop] = useState(0);
  const [size, setSize] = useState({ width: 900, height: 600 });
  useEffect(() => {
    const element = scroller.current;
    if (!element) return;
    const watch = new ResizeObserver(() => setSize({ width: element.clientWidth, height: element.clientHeight }));
    watch.observe(element);
    setSize({ width: element.clientWidth || 900, height: element.clientHeight || 600 });
    return () => watch.disconnect();
  }, [showing]);

  const trace = showing?.trace ?? null;
  const aligned = showing?.aligned ?? null;
  const o = useMemo(() => (trace ? oriented(trace, showing!.reverse) : null), [trace, showing]);

  // Where each base of the read sits on the sequence, once and for all rows.
  const positions = useMemo(() => {
    if (!aligned || !o) return null;
    const map = mapAlignment(aligned.alignment);
    const out = new Array<number | null>(o.length).fill(null);
    for (let i = 0; i < map.refAtRead.length; i++) {
      const at = map.refAtRead[i];
      if (at >= 0) out[map.readStart + i] = at;
    }
    return out;
  }, [aligned, o]);

  const perRow = traceBasesPerRow(size.width, zoom);
  const rowCount = o ? Math.max(1, Math.ceil(o.length / perRow)) : 0;

  // The features each row runs through. Every row is drawn the same height,
  // so the deepest stack of features in the read sets it for all of them.
  const rowFeatures = useMemo(() => {
    if (!positions) return [];
    const rows: ReturnType<typeof featureRuns>[] = [];
    for (let row = 0; row < rowCount; row++) {
      rows.push(featureRuns(record.features, positions.slice(row * perRow, (row + 1) * perRow), record.sequence.length));
    }
    return rows;
  }, [positions, record.features, record.sequence.length, rowCount, perRow]);
  const featureLanes = Math.min(3, Math.max(...rowFeatures.map((runs) => Math.max(0, ...runs.map((r) => r.lane + 1))), 0));

  const rowHeight = traceRowHeight(featureLanes, !!aligned);
  const [firstRow, lastRow] = visibleRows(scrollTop, size.height, rowHeight, rowCount);

  if (!showing || !o || !trace) return <TraceEmpty />;

  return (
    <div className="trace-view">
      <div className="trace-bar">
        {placed.length + (record.trace ? 1 : 0) > 1 ? (
          <label>
            Trace
            <select value={selected ?? ""} onChange={(e) => selectTrace(e.target.value)}>
              {record.trace && <option value={SELF_TRACE}>{record.trace.name}</option>}
              {placed.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.trace.name}
                </option>
              ))}
            </select>
          </label>
        ) : (
          <strong className="trace-name">{trace.name}</strong>
        )}
        <span className="trace-facts">
          {aligned ? (
            <>
              {placeText(aligned.alignment, record.sequence.length)} · {alignmentSummary(aligned.alignment)}
            </>
          ) : (
            <>
              {trace.sequence.length} bases{trace.machine ? ` · ${trace.machine}` : ""}
              {trace.run ? ` · ${trace.run}` : ""}
            </>
          )}
        </span>
        <span className="spacer" />
        <label className="trace-zoom">
          Zoom
          <input
            type="range"
            min={0}
            max={TRACE_ZOOMS.length - 1}
            step={1}
            value={Math.max(0, TRACE_ZOOMS.indexOf(zoom))}
            onChange={(e) => setTraceZoom(TRACE_ZOOMS[Number(e.target.value)])}
            aria-label="Trace zoom"
            aria-valuetext={`${zoom} px per base, ${perRow} bases a row`}
          />
        </label>
        {aligned && (
          <button className="link-button" onClick={() => removeTrace(aligned.id)}>
            Remove
          </button>
        )}
      </div>

      <div className="trace-scroll" ref={scroller} onScroll={(e) => setScrollTop(e.currentTarget.scrollTop)}>
        <div className="trace-rows" style={{ height: rowCount * rowHeight }}>
          {Array.from({ length: lastRow - firstRow }, (_, k) => firstRow + k).map((row) => (
            <TraceRowView
              key={row}
              row={row}
              o={o}
              record={record}
              aligned={aligned}
              positions={positions}
              runs={rowFeatures[row] ?? []}
              perRow={perRow}
              zoom={zoom}
              width={size.width}
              featureLanes={featureLanes}
              rowHeight={rowHeight}
              onPick={(at) => select({ start: at, end: at + 1 }, { reveal: true })}
            />
          ))}
        </div>
      </div>
    </div>
  );
}

interface RowProps {
  row: number;
  o: Oriented;
  record: SeqRecord;
  aligned: AlignedTrace | null;
  positions: (number | null)[] | null;
  runs: ReturnType<typeof featureRuns>;
  perRow: number;
  zoom: number;
  width: number;
  featureLanes: number;
  rowHeight: number;
  onPick: (at: number) => void;
}

/** One row: the features over it, the sequence, the calls, and the lines. */
function TraceRowView(p: RowProps) {
  const { o, record, aligned, positions, zoom, perRow } = p;
  const from = p.row * perRow;
  const to = Math.min(o.length, from + perRow);
  const layout = chromatogram(o, from, to, zoom, TRACE_ROW.trace);
  const featureBand = aligned ? p.featureLanes * TRACE_ROW.featureLane : 0;
  const referenceY = featureBand + 12;
  const headerTop = featureBand + (aligned ? TRACE_ROW.reference : 0);
  const linesTop = headerTop + TRACE_ROW.header;
  const bottom = linesTop + TRACE_ROW.trace;
  const seqLen = record.sequence.length;
  const at = (index: number): number | null => positions?.[index] ?? null;
  const refBase = (index: number): string | null => {
    const position = at(index);
    return position == null ? null : (record.sequence[((position % seqLen) + seqLen) % seqLen] ?? null);
  };

  // The number at the left: where this row starts on the sequence, or in the
  // read when it is sitting on nothing.
  const firstPlaced = layout.bases.map((b) => at(b.index)).find((position) => position != null);
  const label = aligned ? (firstPlaced == null ? "" : `${(firstPlaced % seqLen) + 1}`) : `${from + 1}`;

  return (
    <svg
      className="trace-row"
      style={{ top: p.row * p.rowHeight }}
      width={p.width}
      height={p.rowHeight}
      role="img"
      aria-label={`Bases ${from + 1} to ${to} of ${o.trace.name}`}
    >
      <text className="trace-rownum" x={TRACE_ROW.gutter - 10} y={headerTop + 14} textAnchor="end">
        {label}
      </text>
      <g transform={`translate(${TRACE_ROW.gutter} 0)`}>
        {/* The features this stretch runs through, from the sequence file. */}
        {p.runs.map((run, i) => {
          const feature = record.features[run.index];
          if (!feature || run.lane >= p.featureLanes) return null;
          const x = (run.from - 0) * zoom;
          const width = Math.max(2, (run.to - run.from) * zoom);
          const fill = featureColor(feature);
          const name = feature.label || feature.kind;
          return (
            <g key={`${run.index}-${i}`} className="trace-feature">
              <title>{name}</title>
              <rect x={x} y={run.lane * TRACE_ROW.featureLane + 1} width={width} height={TRACE_ROW.featureLane - 3} rx={3} fill={fill} />
              {width > 28 && (
                <text
                  x={x + width / 2}
                  y={run.lane * TRACE_ROW.featureLane + 1 + (TRACE_ROW.featureLane - 3) / 2}
                  dy="0.35em"
                  textAnchor="middle"
                  className="trace-feature-label"
                  fill={textColorOn(fill)}
                >
                  {name}
                </text>
              )}
            </g>
          );
        })}

        {layout.bases.map((b) => {
          const reference = refBase(b.index);
          const wrong = reference != null && reference !== b.base;
          const position = at(b.index);
          return (
            <g key={b.index} className="trace-base">
              {wrong && (
                <rect x={b.x - zoom / 2} y={featureBand} width={zoom} height={bottom - featureBand} className="trace-mismatch" />
              )}
              {aligned && (
                <text x={b.x} y={referenceY} textAnchor="middle" className="trace-reference">
                  {reference ?? "·"}
                </text>
              )}
              <rect
                x={b.x - Math.min(zoom, 9) / 2}
                y={linesTop - 4 - qualityBarHeight(b.quality)}
                width={Math.min(zoom, 9)}
                height={qualityBarHeight(b.quality)}
                className="trace-quality"
              />
              <text
                x={b.x}
                y={headerTop + 13}
                textAnchor="middle"
                className={b.quality < POOR_QUALITY ? "trace-call poor" : "trace-call"}
                fill={BASE_COLOURS[b.base] ?? BASE_COLOURS.N}
              >
                {b.base}
              </text>
              <rect
                x={b.x - zoom / 2}
                y={featureBand}
                width={zoom}
                height={bottom - featureBand}
                className="trace-hit"
                onClick={() => position != null && p.onPick(((position % seqLen) + seqLen) % seqLen)}
              >
                <title>
                  {`${b.base} · quality ${b.quality}${position == null ? "" : ` · base ${(position % seqLen) + 1}`}`}
                </title>
              </rect>
            </g>
          );
        })}

        <g transform={`translate(0 ${linesTop})`}>
          {layout.paths.map((path) => (
            <path key={path.channel} d={path.d} className="trace-line" stroke={BASE_COLOURS[path.channel]} fill="none" />
          ))}
        </g>

        {/* A number every ten bases, counted on whichever the row is showing. */}
        {layout.bases
          .filter((b) => {
            const position = at(b.index);
            return position == null ? (b.index + 1) % 10 === 0 : (position + 1) % 10 === 0;
          })
          .map((b) => {
            const position = at(b.index);
            return (
              <text key={b.index} x={b.x} y={bottom + 10} textAnchor="middle" className="trace-tick">
                {position == null ? b.index + 1 : (position % seqLen) + 1}
              </text>
            );
          })}
      </g>
    </svg>
  );
}

function qualityBarHeight(quality: number): number {
  return Math.max(0, Math.min(1, quality / 50)) * CHROMATOGRAM.qualityHeight;
}

function TraceEmpty() {
  return (
    <div className="trace-empty">
      <p>No trace on this sequence yet.</p>
      <p className="hint">Features → Add Trace… puts a .ab1 read on it.</p>
    </div>
  );
}
