import { useMemo, useRef, type PointerEvent as ReactPointerEvent } from "react";
import { useDoc, useDocStore } from "../store";
import { useElementSize } from "../lib/hooks";
import { OVERVIEW, baseAtX, blockFor, blockPath, laneY, overviewLayout, xOfBase } from "../lib/overview";
import { featureArcs, formatBp, rangeText, selectionRanges } from "../lib/seq";
import { PRIMER_COLOR } from "../lib/primers";

/**
 * The whole sequence on one line under the bases: the map's features and the
 * primers laid out flat, with a box around the part on screen. Click or drag
 * it to go somewhere; click a feature to select it. Cut sites are left off —
 * this is for moving about quickly, and the bases themselves name the enzymes.
 */
export function OverviewStrip({
  viewport,
  onGoTo,
}: {
  /** The bases on screen now, as [start, end), or null before the first layout. */
  viewport: [number, number] | null;
  onGoTo: (base: number) => void;
}) {
  const store = useDocStore();
  const doc = useDoc((s) => s.doc)!;
  const selection = useDoc((s) => s.selection);
  const selectedFeature = useDoc((s) => s.selectedFeature);
  const hoveredFeature = useDoc((s) => s.hoveredFeature);
  const showPrimers = useDoc((s) => s.showPrimers);
  const selectedPrimer = useDoc((s) => s.selectedPrimer);
  const { selectFeature, selectPrimer, hover } = store.getState();

  const [ref, size] = useElementSize<HTMLDivElement>();
  const record = doc.record;
  const seqLen = record.sequence.length;
  const primers = showPrimers ? record.primers : [];
  const width = size.width;

  const layout = useMemo(() => overviewLayout(width, seqLen, record.features), [width, seqLen, record.features]);
  const dragging = useRef(false);

  const goToEvent = (e: ReactPointerEvent<SVGSVGElement>) => {
    const box = e.currentTarget.getBoundingClientRect();
    onGoTo(baseAtX(width, seqLen, e.clientX - box.left));
  };

  const onPointerDown = (e: ReactPointerEvent<SVGSVGElement>) => {
    if (e.button !== 0 || !width) return;
    dragging.current = true;
    e.currentTarget.setPointerCapture?.(e.pointerId);
    goToEvent(e);
  };

  const onPointerUp = (e: ReactPointerEvent<SVGSVGElement>) => {
    dragging.current = false;
    e.currentTarget.releasePointerCapture?.(e.pointerId);
    const el = (e.target as Element).closest("[data-overview]");
    const what = el?.getAttribute("data-overview");
    const index = Number(el?.getAttribute("data-index"));
    if (what === "feature") selectFeature(index);
    else if (what === "primer") selectPrimer(index);
  };

  const x = (pos: number) => xOfBase(width, seqLen, pos);
  const bottom = layout.primersY + OVERVIEW.primerHeight;

  return (
    <div className="overview-strip" ref={ref} style={{ height: layout.height }}>
      {width > 0 && seqLen > 0 && (
        <svg
          width={width}
          height={layout.height}
          role="img"
          aria-label={`Whole sequence, ${formatBp(seqLen)} bp`}
          onPointerDown={onPointerDown}
          onPointerMove={(e) => dragging.current && goToEvent(e)}
          onPointerUp={onPointerUp}
          onPointerLeave={() => hover(null)}
        >
          {/* The part on screen, so the strip says where you are. */}
          {viewport && (
            <rect
              className="overview-viewport"
              x={x(viewport[0])}
              y={0}
              width={Math.max(2, x(viewport[1]) - x(viewport[0]))}
              height={bottom}
            />
          )}

          {/* The selection, drawn through every lane. */}
          {selection &&
            selectionRanges(selection, seqLen).map(([a, b], i) => (
              <rect
                key={i}
                className="overview-selection"
                x={x(a)}
                y={layout.lanesTop}
                width={Math.max(1, x(b) - x(a))}
                height={bottom - layout.lanesTop}
              />
            ))}

          {/* The sequence itself. */}
          <rect
            className="overview-backbone"
            x={OVERVIEW.padX}
            y={layout.backboneY}
            width={Math.max(1, width - 2 * OVERVIEW.padX)}
            height={OVERVIEW.backboneHeight}
            rx={1.5}
          />

          {layout.features.map((f) => {
            const feature = record.features[f.index];
            const state = f.index === selectedFeature ? " selected" : f.index === hoveredFeature ? " hovered" : "";
            return (
              <g
                key={`f-${f.index}`}
                className={`overview-feature${state}`}
                data-overview="feature"
                data-index={f.index}
                onPointerEnter={() => hover(f.index)}
              >
                <title>{`${feature.label || feature.kind} · ${spanText(feature, seqLen)}`}</title>
                {f.gaps.map((g, i) => {
                  const y = laneY(layout, f.lane) + OVERVIEW.laneHeight / 2;
                  return <line key={`gap-${i}`} x1={g.x0} x2={g.x1} y1={y} y2={y} stroke={f.color} strokeWidth={1.5} />;
                })}
                {f.blocks.map((b, i) => (
                  <path key={i} d={blockPath(b, laneY(layout, f.lane), OVERVIEW.laneHeight)} fill={f.color} />
                ))}
              </g>
            );
          })}

          {primers.map((p, i) => {
            const block = blockFor(width, seqLen, p.start, p.end, p.strand === "forward" ? "end" : "start");
            return (
              <path
                key={`p-${i}`}
                className={`overview-primer${i === selectedPrimer ? " selected" : ""}`}
                data-overview="primer"
                data-index={i}
                d={blockPath(block, layout.primersY, OVERVIEW.primerHeight)}
                fill={PRIMER_COLOR}
              >
                <title>{`${p.name} · ${p.strand === "forward" ? "forward" : "reverse"} primer`}</title>
              </path>
            );
          })}

          {/* Position numbers along the bottom. */}
          {layout.ticks.map((t) => (
            <g key={`t-${t.pos}`} className="overview-tick">
              <line x1={t.x} x2={t.x} y1={bottom} y2={bottom + 3} />
              <text x={t.x} y={layout.axisBaseline} textAnchor="middle">
                {t.label}
              </text>
            </g>
          ))}
          <text className="overview-length" x={width - 4} y={layout.axisBaseline} textAnchor="end">
            {formatBp(seqLen)} bp
          </text>
        </svg>
      )}
    </div>
  );
}

/** "1,801..2,076" for a feature, joined when it is in pieces. */
function spanText(feature: Parameters<typeof featureArcs>[0], seqLen: number): string {
  return featureArcs(feature, seqLen)
    .map((arc) => rangeText({ start: arc.start, end: Math.min(arc.end, seqLen) }))
    .join(", ");
}
