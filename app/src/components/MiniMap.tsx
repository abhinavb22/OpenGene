import { useMemo } from "react";
import { featureArcs, featureColor, formatBp } from "../lib/seq";
import type { SeqRecord } from "../types";

// A thumbnail of a sequence for a workflow card: a ring for a circular one, a
// bar for a linear one, its features drawn in their colours. Not interactive
// beyond a tooltip naming each feature.

const W = 216;
const LANES = 3;

interface Piece {
  key: string;
  start: number;
  end: number;
  lane: number;
  color: string;
  title: string;
}

/** Features as pieces, each in the first lane where it overlaps nothing. */
function pieces(record: SeqRecord): Piece[] {
  const len = record.sequence.length;
  if (!len) return [];
  const laneEnds: number[][] = [];
  const out: Piece[] = [];
  const arcs = record.features
    .filter((f) => f.kind !== "source")
    .flatMap((f, i) => featureArcs(f, len).map((a, j) => ({ f, a, key: `${i}-${j}` })))
    .sort((x, y) => x.a.start - y.a.start || y.a.end - x.a.end);
  for (const { f, a, key } of arcs) {
    let lane = laneEnds.findIndex((ends) => ends.every((e) => e <= a.start));
    if (lane < 0) lane = laneEnds.length;
    if (lane >= LANES) continue;
    (laneEnds[lane] ??= []).push(a.end);
    out.push({ key, start: a.start, end: a.end, lane, color: featureColor(f), title: f.label || f.kind });
  }
  return out;
}

export function MiniMap({ record }: { record: SeqRecord }) {
  const drawn = useMemo(() => pieces(record), [record]);
  const len = record.sequence.length;
  if (!len) return null;
  return record.topology === "circular" ? <Ring len={len} drawn={drawn} name={record.name} /> : <Bar len={len} drawn={drawn} />;
}

function Ring({ len, drawn, name }: { len: number; drawn: Piece[]; name: string }) {
  const H = 132;
  const cx = W / 2;
  const cy = H / 2;
  const R = 50;
  const point = (pos: number, r: number) => {
    const angle = (pos / len) * 2 * Math.PI - Math.PI / 2;
    return [cx + r * Math.cos(angle), cy + r * Math.sin(angle)];
  };
  const arc = (p: Piece) => {
    const r = R + 6 + p.lane * 6;
    const span = Math.min(p.end - p.start, len - 0.001);
    const [x1, y1] = point(p.start, r);
    const [x2, y2] = point(p.start + span, r);
    return `M${x1},${y1} A${r},${r} 0 ${span > len / 2 ? 1 : 0} 1 ${x2},${y2}`;
  };
  return (
    <svg className="protocol-map" width={W} height={H} viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`Map of ${name}`}>
      <circle cx={cx} cy={cy} r={R} fill="none" stroke="var(--muted)" strokeWidth={1.5} />
      {drawn.map((p) => (
        <path key={p.key} d={arc(p)} fill="none" stroke={p.color} strokeWidth={5}>
          <title>{p.title}</title>
        </path>
      ))}
      <text x={cx} y={cy} dy="0.35em" textAnchor="middle" fontSize={11} fill="var(--muted)">
        {formatBp(len)} bp
      </text>
    </svg>
  );
}

function Bar({ len, drawn }: { len: number; drawn: Piece[] }) {
  const pad = 6;
  const span = W - pad * 2;
  const H = 18 + LANES * 8;
  const x = (pos: number) => pad + (Math.min(pos, len) / len) * span;
  return (
    <svg className="protocol-map" width={W} height={H} viewBox={`0 0 ${W} ${H}`} role="img" aria-label="Linear map">
      <line x1={pad} x2={W - pad} y1={8} y2={8} stroke="var(--muted)" strokeWidth={1.5} />
      {drawn.map((p) => (
        <rect
          key={p.key}
          x={x(p.start)}
          y={13 + p.lane * 8}
          width={Math.max(1.5, x(p.end) - x(p.start))}
          height={5}
          rx={1}
          fill={p.color}
        >
          <title>{p.title}</title>
        </rect>
      ))}
    </svg>
  );
}
