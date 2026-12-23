import { useLayoutEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import { useDoc, useDocStore } from "../store";
import { assignLanes, mapThickness, niceTickStep } from "../lib/circularLayout";
import { featureArcs, featureColor, featureGaps, formatBp, isDirectional, textColorOn } from "../lib/seq";
import { LINEAR, bandPath, packLabelRows, posAtX, xOfPos, type LabelWant } from "../lib/linearLayout";
import { useElementSize, usePinchZoom, useTextWidth } from "../lib/hooks";
import { FeatureTooltip } from "./FeatureTooltip";
import { SiteTooltip } from "./SiteTooltip";
import { useSites } from "./useSites";
import { cutPosition } from "../lib/enzymes";
import { PRIMER_COLOR, primerStats, primerTail } from "../lib/primers";

/** Label ids at or above this are restriction sites (id − SITE_ID is the site's index). */
const SITE_ID = 1_000_000;
/** Label ids at or above this are primers (id − PRIMER_ID is the primer's index). */
const PRIMER_ID = 2_000_000;

const INSIDE_FONT = '600 11px -apple-system, BlinkMacSystemFont, "Segoe UI", Ubuntu, sans-serif';
const LABEL_FONT = '12px -apple-system, BlinkMacSystemFont, "Segoe UI", Ubuntu, sans-serif';
const SITE_FONT = '700 11px -apple-system, BlinkMacSystemFont, "Segoe UI", Ubuntu, sans-serif';
/** Lanes never use more padding than this between features, in px. */
const LANE_PAD_PX = 4;

/** A map of a linear sequence: one straight line, features above, primers and sites below. */
export function LinearMap() {
  const store = useDocStore();
  const doc = useDoc((s) => s.doc)!;
  const selection = useDoc((s) => s.selection);
  const selectedFeature = useDoc((s) => s.selectedFeature);
  const hoveredFeature = useDoc((s) => s.hoveredFeature);
  const showPrimers = useDoc((s) => s.showPrimers);
  const selectedPrimer = useDoc((s) => s.selectedPrimer);
  const hoveredPrimer = useDoc((s) => s.hoveredPrimer);
  const { select, selectFeature, hover, selectPrimer, hoverPrimer, openPrimerDialog } = store.getState();

  const [containerRef, size] = useElementSize<HTMLDivElement>();
  const measureInside = useTextWidth(INSIDE_FONT);
  const measureLabel = useTextWidth(LABEL_FONT);
  const measureSite = useTextWidth(SITE_FONT);
  const [pointer, setPointer] = useState<{ x: number; y: number } | null>(null);
  const [hoveredSite, setHoveredSite] = useState<number | null>(null);
  const lastPrimerClick = useRef<{ index: number; at: number } | null>(null);
  const lastFeatureClick = useRef<{ index: number; at: number } | null>(null);

  const record = doc.record;
  const seqLen = record.sequence.length;
  const sites = useSites();
  const primers = useMemo(() => (showPrimers ? record.primers : []), [record.primers, showPrimers]);
  // Zooming stretches the line sideways; the pane scrolls over it.
  const zoom = useDoc((s) => s.mapZoom);
  const width = size.width * zoom;
  const { height } = size;

  // Pinching keeps the bases under the pointer where they are: `along` is how
  // far down the line they sit (0–1), `x` how far across the pane.
  const scrollRef = useRef<HTMLDivElement>(null);
  const pinned = useRef<{ along: number; x: number } | null>(null);
  usePinchZoom(containerRef, seqLen > 0, () => store.getState().mapZoom, (z, clientX) => {
    const scroller = scrollRef.current;
    if (!scroller) return;
    const x = clientX - scroller.getBoundingClientRect().left;
    pinned.current = { along: (scroller.scrollLeft + x - LINEAR.padX) / (width - 2 * LINEAR.padX), x };
    store.getState().setMapZoom(z);
    // Already at a limit: nothing will be redrawn, so there is nothing to hold.
    if (store.getState().mapZoom === zoom) pinned.current = null;
  });
  useLayoutEffect(() => {
    const pin = pinned.current;
    pinned.current = null;
    if (pin && scrollRef.current) scrollRef.current.scrollLeft = LINEAR.padX + pin.along * (width - 2 * LINEAR.padX) - pin.x;
  }, [width]);

  const layout = useMemo(() => {
    if (!width || !height || seqLen === 0) return null;
    const x = (pos: number) => xOfPos(width, seqLen, pos);
    const bpPerPx = seqLen / Math.max(1, width - 2 * LINEAR.padX);
    // Bars and backbone thicken with zoom; `clear` is the room kept either side of the backbone.
    const thick = mapThickness(zoom);
    const band = LINEAR.band * thick;
    const clear = 6 * thick;
    const laneSpace = Number.MAX_SAFE_INTEGER / 4;

    // Features, stacked above the line.
    const shown = record.features
      .map((feature, index) => ({ feature, index, arcs: featureArcs(feature, seqLen) }))
      .filter((f) => f.feature.kind !== "source" && f.arcs.length > 0);
    const lanes = assignLanes(
      shown.map((f) => ({ start: f.arcs[0].start, end: f.arcs[f.arcs.length - 1].end })),
      laneSpace,
      LANE_PAD_PX * bpPerPx,
    );
    const laneCount = shown.length ? Math.max(...lanes) + 1 : 0;
    const drawn = shown.map((f, k) => {
      const directional = isDirectional(f.feature);
      const blocks = f.arcs.map((arc) => ({
        x0: x(arc.start),
        x1: x(Math.min(arc.end, seqLen)),
        head: (directional && arc.head ? (f.feature.strand === "forward" ? "end" : "start") : "none") as "none" | "start" | "end",
      }));
      const x0 = blocks[0].x0;
      const x1 = blocks[blocks.length - 1].x1;
      const room = Math.max(...blocks.map((b) => b.x1 - b.x0)) - (directional ? LINEAR.head * thick + 4 : 6);
      const insideLabel = blocks.length === 1 && measureInside(f.feature.label) * thick + 6 < room;
      return {
        index: f.index,
        feature: f.feature,
        lane: lanes[k],
        blocks,
        gaps: featureGaps(f.feature, seqLen).map((g) => ({ x0: x(g.start), x1: x(Math.min(g.end, seqLen)) })),
        midX: (x0 + x1) / 2,
        insideLabel,
      };
    });

    const minX = 8;
    const maxX = width - 8;
    const above = packLabelRows(
      drawn
        .filter((d) => !d.insideLabel)
        .map((d): LabelWant => ({ id: d.index, x: d.midX, width: measureLabel(d.feature.label) })),
      minX,
      maxX,
    );

    // Primers, in lanes under the numbers.
    const primerLanes = assignLanes(
      primers.map((p) => ({ start: p.start, end: p.end })),
      laneSpace,
      LANE_PAD_PX * bpPerPx,
    );
    const primerLaneCount = primers.length ? Math.max(...primerLanes) + 1 : 0;

    // Sites and primer names share the rows below.
    const belowWants: LabelWant[] = [];
    sites.forEach((site, k) => {
      const text = `${site.group.names[0]} (${formatBp(cutPosition(site) || seqLen)})`;
      belowWants.push({ id: SITE_ID + k, x: x(cutPosition(site)), width: measureSite(text) });
    });
    primers.forEach((p, k) => {
      belowWants.push({ id: PRIMER_ID + k, x: (x(p.start) + x(Math.min(p.end, seqLen))) / 2, width: measureLabel(p.name) });
    });
    const below = packLabelRows(belowWants, minX, maxX);

    // Heights, from the top down.
    const aboveRows = above.length ? Math.max(...above.map((l) => l.row)) + 1 : 0;
    const belowRows = below.length ? Math.max(...below.map((l) => l.row)) + 1 : 0;
    const titleH = 56;
    const labelsAboveH = aboveRows * LINEAR.rowHeight + (aboveRows ? 10 : 0);
    const lanesH = laneCount * (band + LINEAR.laneGap);
    const axisH = 24 + clear;
    const primersH = primerLaneCount * (LINEAR.primerBand + LINEAR.primerGap) + (primerLaneCount ? 6 : 0);
    const belowH = belowRows * LINEAR.rowHeight + (belowRows ? 12 : 0);
    const content = titleH + labelsAboveH + lanesH + clear + axisH + primersH + belowH + 16;
    const top = Math.max(0, (height - content) / 2);

    const titleY = top + 24;
    const backboneY = top + titleH + labelsAboveH + lanesH + clear;
    const laneTop = (lane: number) => backboneY - clear - band - lane * (band + LINEAR.laneGap);
    const aboveRowY = (row: number) => backboneY - clear - lanesH - 10 - row * LINEAR.rowHeight - LINEAR.rowHeight / 2;
    const primerTop = (lane: number) => backboneY + axisH + lane * (LINEAR.primerBand + LINEAR.primerGap);
    const belowTop = backboneY + axisH + primersH + 12;
    const belowRowY = (row: number) => belowTop + row * LINEAR.rowHeight + LINEAR.rowHeight / 2;

    const step = niceTickStep(seqLen);
    const ticks: number[] = [];
    for (let p = step; p < seqLen; p += step) ticks.push(p);
    if (ticks.length && seqLen - ticks[ticks.length - 1] < step * 0.4) ticks.pop();

    return {
      x,
      drawn,
      above,
      below,
      primerLanes,
      ticks,
      titleY,
      backboneY,
      thick,
      band,
      clear,
      laneTop,
      aboveRowY,
      primerTop,
      belowRowY,
      selTop: laneCount ? laneTop(laneCount - 1) - 4 : backboneY - 8 - clear,
      selBottom: backboneY + axisH - 4,
      svgHeight: Math.max(height, content),
    };
  }, [record, seqLen, width, height, zoom, measureInside, measureLabel, measureSite, sites, primers]);

  // ------------------------------------------------------------ dragging
  const drag = useRef<{
    anchor: number;
    startX: number;
    moved: boolean;
    feature: number | null;
    site: number | null;
    primer: number | null;
  } | null>(null);

  const localX = (e: ReactPointerEvent) => e.clientX - (e.currentTarget as SVGSVGElement).getBoundingClientRect().left;

  const onPointerDown = (e: ReactPointerEvent<SVGSVGElement>) => {
    if (e.button !== 0) return;
    const px = localX(e);
    const attr = (name: string) => (e.target as Element).closest(`[data-${name}]`)?.getAttribute(`data-${name}`);
    const featureAttr = attr("feature");
    const siteAttr = attr("site");
    const primerAttr = attr("primer");
    drag.current = {
      anchor: posAtX(width, seqLen, px),
      startX: px,
      moved: false,
      feature: featureAttr != null ? Number(featureAttr) : null,
      site: siteAttr != null ? Number(siteAttr) : null,
      primer: primerAttr != null ? Number(primerAttr) : null,
    };
    e.currentTarget.setPointerCapture(e.pointerId);
  };

  const onPointerMove = (e: ReactPointerEvent<SVGSVGElement>) => {
    const box = e.currentTarget.getBoundingClientRect();
    setPointer({ x: e.clientX - box.left, y: e.clientY - box.top });
    const d = drag.current;
    if (!d) return;
    const px = localX(e);
    if (!d.moved && Math.abs(px - d.startX) < 4) return;
    d.moved = true;
    hover(null);
    const here = posAtX(width, seqLen, px);
    select({ start: Math.min(d.anchor, here), end: Math.max(d.anchor, here) });
  };

  const onPointerUp = () => {
    const d = drag.current;
    drag.current = null;
    if (!d || d.moved) return;
    if (d.primer != null) {
      const now = Date.now();
      const again = lastPrimerClick.current;
      lastPrimerClick.current = { index: d.primer, at: now };
      if (again && again.index === d.primer && now - again.at < 500) {
        lastPrimerClick.current = null;
        return openPrimerDialog({ mode: "edit", index: d.primer });
      }
      return selectPrimer(d.primer);
    }
    if (d.site != null) {
      const site = sites[d.site];
      select({ start: site.start, end: Math.min(site.end, seqLen) });
    } else if (d.feature != null) {
      const now = Date.now();
      const again = lastFeatureClick.current;
      lastFeatureClick.current = { index: d.feature, at: now };
      if (again && again.index === d.feature && now - again.at < 500) {
        lastFeatureClick.current = null;
        store.getState().openFeatureDialog({ mode: "edit", index: d.feature });
      } else selectFeature(d.feature);
    } else select({ start: d.anchor, end: d.anchor });
  };

  if (seqLen === 0) return <div className="empty-note">This record has no sequence to draw.</div>;

  const hovered = hoveredFeature != null ? record.features[hoveredFeature] : null;

  return (
    <div className="map-container linear-map-container" ref={containerRef}>
      <div className="map-scroll linear" ref={scrollRef}>
      {layout && (
        <svg
          className="plasmid-map linear-map"
          width={width}
          height={layout.svgHeight}
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          onPointerOver={(e) => {
            const primer = (e.target as Element).closest("[data-primer]")?.getAttribute("data-primer");
            if (!drag.current) hoverPrimer(primer != null ? Number(primer) : null);
          }}
          onPointerLeave={() => {
            setPointer(null);
            if (!drag.current) {
              hover(null);
              hoverPrimer(null);
            }
          }}
          role="img"
          aria-label={`Linear map of ${record.name}, ${seqLen} base pairs`}
        >
          {/* Selection, drawn first so everything sits on top of it. */}
          {selection &&
            (selection.start === selection.end ? (
              <line
                className="map-caret"
                x1={layout.x(selection.start)}
                x2={layout.x(selection.start)}
                y1={layout.selTop}
                y2={layout.selBottom}
              />
            ) : (
              <rect
                className="map-selection"
                x={layout.x(Math.min(selection.start, selection.end))}
                width={Math.abs(layout.x(selection.end) - layout.x(selection.start))}
                y={layout.selTop}
                height={layout.selBottom - layout.selTop}
              />
            ))}

          {/* Name and size */}
          <text className="map-title" x={width / 2} y={layout.titleY} textAnchor="middle">
            {record.name}
          </text>
          <text className="map-subtitle" x={width / 2} y={layout.titleY + 20} textAnchor="middle">
            {formatBp(seqLen)} bp · linear
          </text>

          {/* Restriction sites: a cut mark on the line and a leader down to the name. */}
          <g className="map-sites">
            {layout.below
              .filter((l) => l.id >= SITE_ID && l.id < PRIMER_ID)
              .map((l) => {
                const k = l.id - SITE_ID;
                const site = sites[k];
                const several = sites.filter((s) => s.group === site.group).length > 1;
                const y = layout.belowRowY(l.row);
                return (
                  <g
                    key={l.id}
                    data-site={k}
                    className={`site-label${several ? "" : " unique"}`}
                    onPointerEnter={() => !drag.current && setHoveredSite(k)}
                    onPointerLeave={() => setHoveredSite(null)}
                  >
                    <line className="site-cut" x1={l.anchorX} x2={l.anchorX} y1={layout.backboneY - layout.clear} y2={layout.backboneY + layout.clear} />
                    <polyline points={leader(l.anchorX, layout.backboneY + layout.clear, l.left, l.width, y - 7)} />
                    <text className="linear-label" x={l.left} y={y} dy="0.35em">
                      <tspan className="site-name">{site.group.names[0]}</tspan>
                      <tspan className="site-position"> ({formatBp(cutPosition(site) || seqLen)})</tspan>
                    </text>
                  </g>
                );
              })}
          </g>

          {/* Backbone: both strands, with the ends marked. */}
          <g className="linear-backbone">
            <line className="backbone" style={{ strokeWidth: 1.2 * layout.thick }} x1={layout.x(0)} x2={layout.x(seqLen)} y1={layout.backboneY - 2 * layout.thick} y2={layout.backboneY - 2 * layout.thick} />
            <line className="backbone" style={{ strokeWidth: 1.2 * layout.thick }} x1={layout.x(0)} x2={layout.x(seqLen)} y1={layout.backboneY + 2 * layout.thick} y2={layout.backboneY + 2 * layout.thick} />
            <line className="backbone" style={{ strokeWidth: 1.2 * layout.thick }} x1={layout.x(0)} x2={layout.x(0)} y1={layout.backboneY - 5 * layout.thick} y2={layout.backboneY + 5 * layout.thick} />
            <line className="backbone" style={{ strokeWidth: 1.2 * layout.thick }} x1={layout.x(seqLen)} x2={layout.x(seqLen)} y1={layout.backboneY - 5 * layout.thick} y2={layout.backboneY + 5 * layout.thick} />
          </g>

          {/* Ticks and position numbers under the line */}
          <g className="ticks">
            {[1, ...layout.ticks, seqLen].map((p, i) => {
              const tx = layout.x(i === 0 ? 0 : p);
              return (
                <g key={`${i}-${p}`}>
                  <line x1={tx} x2={tx} y1={layout.backboneY + layout.clear} y2={layout.backboneY + layout.clear + 5} />
                  <text x={tx} y={layout.backboneY + layout.clear + 14} dy="0.35em" textAnchor="middle">
                    {formatBp(p)}
                  </text>
                </g>
              );
            })}
          </g>

          {/* Primers: thin arrows under the numbers. */}
          <g className="map-primers">
            {primers.map((primer, k) => {
              const label = layout.below.find((l) => l.id === PRIMER_ID + k);
              const forward = primer.strand === "forward";
              const tail = primerTail(primer);
              const y = layout.primerTop(layout.primerLanes[k]);
              const x0 = layout.x(primer.start);
              const x1 = layout.x(Math.min(primer.end, seqLen));
              const tailW = (tail.length / seqLen) * (width - 2 * LINEAR.padX);
              const stats = primerStats(primer.sequence, primer.end - primer.start);
              const active = selectedPrimer === k || hoveredPrimer === k;
              return (
                <g key={k} data-primer={k} className={`map-primer${active ? " active" : ""}`}>
                  <title>
                    {`${primer.name} · ${primer.sequence.length} nt${tail ? `, ${tail.length} nt 5′ tail` : ""} · ${forward ? "forward" : "reverse"}${stats.tm != null ? ` · Tm ${stats.tm} °C` : ""}`}
                  </title>
                  <path
                    className="map-primer-arc"
                    stroke={PRIMER_COLOR}
                    d={bandPath(x0, x1, y, LINEAR.primerBand, forward ? "end" : "start", 6)}
                  />
                  {tail.length > 0 && (
                    <path
                      className="map-primer-tail"
                      stroke={PRIMER_COLOR}
                      fill={PRIMER_COLOR}
                      opacity={0.6}
                      d={bandPath(forward ? x0 - tailW : x1, forward ? x0 : x1 + tailW, y + LINEAR.primerBand / 2 - 1, 2, "none")}
                    />
                  )}
                  {label && (
                    <>
                      <polyline
                        className="linear-primer-leader"
                        stroke={PRIMER_COLOR}
                        points={leader(label.anchorX, y + LINEAR.primerBand, label.left, label.width, layout.belowRowY(label.row) - 7)}
                      />
                      <text className="linear-label linear-primer-name" x={label.left} y={layout.belowRowY(label.row)} dy="0.35em">
                        {primer.name}
                      </text>
                    </>
                  )}
                </g>
              );
            })}
          </g>

          {/* Features */}
          {layout.drawn.map((d) => {
            const fill = featureColor(d.feature);
            const active = d.index === selectedFeature || d.index === hoveredFeature;
            const y = layout.laneTop(d.lane);
            return (
              <g
                key={d.index}
                data-feature={d.index}
                className={`map-feature${active ? " active" : ""}`}
                onPointerEnter={() => !drag.current && hover(d.index)}
                onPointerLeave={() => !drag.current && hover(null)}
              >
                {d.gaps.map((gap, i) => (
                  <line
                    key={`gap-${i}`}
                    className="map-feature-gap"
                    x1={Math.min(gap.x0, gap.x1)}
                    x2={Math.max(gap.x0, gap.x1)}
                    y1={y + layout.band / 2}
                    y2={y + layout.band / 2}
                    stroke={fill}
                    strokeWidth={1.5 * layout.thick}
                  />
                ))}
                {d.blocks.map((b, i) => (
                  <path
                    key={i}
                    d={bandPath(b.x0, b.x1, y, layout.band, b.head, LINEAR.head * layout.thick)}
                    fill={fill}
                    stroke={active ? "var(--accent)" : "rgba(0,0,0,0.35)"}
                    strokeWidth={active ? 2 : 0.75}
                  />
                ))}
                {d.insideLabel && (
                  <text
                    className="inside-label"
                    style={{ fontSize: 11 * layout.thick }}
                    fill={textColorOn(fill)}
                    x={(d.blocks[0].x0 + d.blocks[0].x1) / 2 + (d.blocks[0].head === "end" ? -3 : d.blocks[0].head === "start" ? 3 : 0)}
                    y={y + layout.band / 2}
                    dy="0.35em"
                    textAnchor="middle"
                  >
                    {d.feature.label}
                  </text>
                )}
              </g>
            );
          })}

          {/* Feature labels above, with leaders down to the feature */}
          {layout.above.map((l) => {
            const active = l.id === selectedFeature || l.id === hoveredFeature;
            const d = layout.drawn.find((f) => f.index === l.id)!;
            const y = layout.aboveRowY(l.row);
            return (
              <g
                key={l.id}
                data-feature={l.id}
                className={`outside-label${active ? " active" : ""}`}
                onPointerEnter={() => !drag.current && hover(l.id)}
                onPointerLeave={() => !drag.current && hover(null)}
              >
                <polyline points={leader(l.anchorX, layout.laneTop(d.lane), l.left, l.width, y + 7)} />
                <text className="linear-label" x={l.left} y={y} dy="0.35em">
                  {d.feature.label}
                </text>
              </g>
            );
          })}
        </svg>
      )}
      {hovered && pointer && <FeatureTooltip feature={hovered} seqLen={seqLen} x={pointer.x} y={pointer.y} />}
      {hoveredSite != null && sites[hoveredSite] && pointer && (
        <SiteTooltip site={sites[hoveredSite]} seqLen={seqLen} x={pointer.x} y={pointer.y} />
      )}
      </div>
    </div>
  );
}

/**
 * A leader from (ax, ay) straight up or down to the label's edge at y, bending
 * along to the label only when the label could not sit over its point.
 */
function leader(ax: number, ay: number, left: number, width: number, y: number): string {
  const tx = Math.max(left + 2, Math.min(left + width - 2, ax));
  return tx === ax ? `${ax},${ay} ${ax},${y}` : `${ax},${ay} ${ax},${(ay + y) / 2} ${tx},${y}`;
}
