import { useLayoutEffect, useRef, useState } from "react";
import { complement } from "../lib/seq";
import { cutsAfter, siteDiagram, type CutSite } from "../lib/enzymes";

const CELL = 13;
/** Room for "5′ …" and "… 3′" on either side of the bases. */
const SIDE = 40;
const TOP_Y = 20;
const BOTTOM_Y = 40;

/**
 * Both strands of the hovered enzyme's site, with a triangle at each cut. The
 * box sits to the right of the pointer, and clear of `avoid` (the x range of
 * the highlighted DNA); where there is no room it goes to the left of both.
 */
export function SiteTooltip(props: {
  site: CutSite;
  seqLen: number;
  x: number;
  y: number;
  avoid?: { left: number; right: number } | null;
}) {
  const { site, seqLen, x, y } = props;
  const rightOf = Math.max(x + 14, (props.avoid?.right ?? x) + 8);
  const leftOf = Math.min(x - 14, (props.avoid?.left ?? x) - 8);
  const ref = useRef<HTMLDivElement>(null);
  const [at, setAt] = useState({ left: rightOf, top: y });

  useLayoutEffect(() => {
    const box = ref.current;
    const parent = box?.offsetParent;
    if (!box || !parent) return;
    const { offsetWidth: w, offsetHeight: h } = box;
    const minX = parent.scrollLeft + 4;
    const maxX = parent.scrollLeft + parent.clientWidth - w - 4;
    const minY = parent.scrollTop + 4;
    const maxY = parent.scrollTop + parent.clientHeight - h - 4;
    const left = rightOf <= maxX ? rightOf : leftOf - w >= minX ? leftOf - w : Math.max(minX, maxX);
    setAt({ left, top: Math.max(minY, Math.min(y - h / 2, maxY)) });
  }, [site, rightOf, leftOf, y]);

  const { bases, cuts } = siteDiagram(site);
  const end = SIDE + bases.length * CELL;
  const width = end + SIDE;
  const strand = (text: string, rowY: number, from: string, to: string) => (
    <>
      <text className="site-diagram-end" x={0} y={rowY} dy="0.35em">{`${from}′ …`}</text>
      {text.split("").map((base, i) => (
        <text key={i} x={SIDE + (i + 0.5) * CELL} y={rowY} dy="0.35em" textAnchor="middle">
          {base}
        </text>
      ))}
      <text className="site-diagram-end" x={width} y={rowY} dy="0.35em" textAnchor="end">{`… ${to}′`}</text>
    </>
  );

  return (
    <div ref={ref} className="tooltip site-tooltip" style={at}>
      <svg className="site-diagram" width={width} height={60}>
        {strand(bases, TOP_Y, "5", "3")}
        {strand(complement(bases), BOTTOM_Y, "3", "5")}
        {cuts.map((cut, i) => {
          const top = SIDE + cut.top * CELL;
          const bottom = SIDE + cut.bottom * CELL;
          return (
            <g key={i} className="site-diagram-cut">
              <path d={`M ${top - 5} 2 h 10 l -5 9 Z`} />
              <path d={`M ${bottom - 5} 58 h 10 l -5 -9 Z`} />
            </g>
          );
        })}
      </svg>
      <div className="tooltip-meta">{cutsAfter(site, seqLen)}</div>
    </div>
  );
}
