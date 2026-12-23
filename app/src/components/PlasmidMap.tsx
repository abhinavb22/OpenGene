import { useEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import { useDoc, useDocStore } from "../store";
import type { Feature } from "../types";
import {
  angleAt,
  angleOf as baseAngleOf,
  arcBandPath,
  assignLanes,
  niceTickStep,
  placeLabels,
  placeLabelsAlongArc,
  polar,
  positionAtAngle,
  textArcPath,
  visibleHalfAngle,
  visiblePart,
  type LabelRequest,
  mapThickness,
} from "../lib/circularLayout";
import {
  featureArcs,
  featureGaps,
  featureColor,
  formatBp,
  isDirectional,
  selectionRanges,
  textColorOn,
} from "../lib/seq";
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
/** How far inside the backbone the primer ring sits. */
const PRIMER_INSET = 16;

const OUTSIDE_FONT = '600 12px -apple-system, BlinkMacSystemFont, "Segoe UI", Ubuntu, sans-serif';
const INSIDE_FONT = '600 11px -apple-system, BlinkMacSystemFont, "Segoe UI", Ubuntu, sans-serif';
const BAND = 16.1;
/**
 * Shift from the middle of a label to its baseline: about half the height of
 * a capital letter (0.36em of the 11px inside-label font).
 */
const INSIDE_BASELINE_SHIFT = 11 * 0.36;
const LANE_GAP = 20.1;
/** Length of a feature's arrowhead. */
const ARROW_HEAD = 9;
const LINE_HEIGHT = 16;
const TAU = Math.PI * 2;

interface DrawnFeature {
  index: number;
  feature: Feature;
  lane: number;
  radius: number;
  arcs: { a0: number; a1: number; head: "none" | "start" | "end" }[];
  /** Gaps between the pieces, drawn as a thin line along the ring. */
  gaps: { a0: number; a1: number }[];
  /** The part of the feature its label is centred on: what is in view of it. */
  labelArc: { a0: number; a1: number };
  insideLabel: boolean;
}

export function PlasmidMap() {
  const store = useDocStore();
  const doc = useDoc((s) => s.doc)!;
  const selection = useDoc((s) => s.selection);
  const selectedFeature = useDoc((s) => s.selectedFeature);
  const hoveredFeature = useDoc((s) => s.hoveredFeature);
  const { select, selectFeature, hover } = store.getState();

  const [containerRef, size] = useElementSize<HTMLDivElement>();
  const measureInside = useTextWidth(INSIDE_FONT);
  const measureOutside = useTextWidth(OUTSIDE_FONT);
  const [pointer, setPointer] = useState<{ x: number; y: number } | null>(null);
  const [hoveredSite, setHoveredSite] = useState<number | null>(null);
  const lastPrimerClick = useRef<{ index: number; at: number } | null>(null);
  const lastFeatureClick = useRef<{ index: number; at: number } | null>(null);

  const record = doc.record;
  const seqLen = record.sequence.length;
  const sites = useSites();
  const showPrimers = useDoc((s) => s.showPrimers);
  const selectedPrimer = useDoc((s) => s.selectedPrimer);
  const hoveredPrimer = useDoc((s) => s.hoveredPrimer);
  const { selectPrimer, hoverPrimer, openPrimerDialog } = store.getState();
  const primers = useMemo(() => (showPrimers ? record.primers : []), [record.primers, showPrimers]);
  // Zooming grows the circle but keeps its top in view, so the map opens up
  // around whatever is at 12 o'clock: base 1, until the map is scrolled round.
  const zoom = useDoc((s) => s.mapZoom);
  const { width, height } = size;
  const cx = width / 2;
  // The map can be turned for viewing; the sequence itself is not touched.
  const rot = useDoc((s) => s.mapTurn);
  const angleOf = (position: number, len: number) => baseAngleOf(position, len) + rot;

  const layout = useMemo(() => {
    if (!width || !height || seqLen === 0) return null;

    const shown = record.features
      .map((feature, index) => ({ feature, index, arcs: featureArcs(feature, seqLen) }))
      .filter((f) => f.feature.kind !== "source" && f.arcs.length > 0);
    const lanes = assignLanes(
      shown.map((f) => ({ start: f.arcs[0].start, end: f.arcs[f.arcs.length - 1].end })),
      seqLen,
    );
    const laneCount = Math.max(1, ...lanes.map((l) => l + 1));

    // Leave room around the circle for the outer rings and the label columns.
    const restRadius = Math.max(
      70,
      // The circle has a resting size; zooming in is what grows it past that.
      Math.min(height / 2 - 40 - (laneCount - 1) * LANE_GAP, width / 2 - 190 - (laneCount - 1) * LANE_GAP, 300),
    );
    const radius = restRadius * zoom;
    // Bars and backbone thicken with zoom; the gap between lanes stays, and what
    // sits inside the backbone moves in by as much as the bars grew that way.
    const thick = mapThickness(zoom);
    const band = BAND * thick;
    const laneGap = LANE_GAP + band - BAND;
    const inset = (band - BAND) / 2;
    // The top of the circle eases down as the map grows, making room for labels above it.
    const restTop = height / 2 - restRadius;
    const top = restTop + (Math.max(restTop, height * 0.42) - restTop) * (1 - 1 / zoom);
    const cy = top + radius;
    const zoomed = zoom > 1;

    const drawn: DrawnFeature[] = shown.map((f, k) => {
      const lane = lanes[k];
      const r = radius + lane * laneGap;
      const directional = isDirectional(f.feature);
      const arcs = f.arcs.map((arc) => ({
        a0: angleOf(arc.start, seqLen),
        a1: angleOf(arc.end, seqLen),
        head: (directional && arc.head ? (f.feature.strand === "forward" ? "end" : "start") : "none") as
          | "none"
          | "start"
          | "end",
      }));
      const a0 = arcs[0].a0;
      const a1 = arcs[arcs.length - 1].a1;
      const whole = { a0, a1 };
      const labelArc = (zoomed && visiblePart(a0, a1, visibleHalfAngle(r, cy, width, height))) || whole;
      const room = (labelArc.a1 - labelArc.a0) * r - (directional ? 3 + ARROW_HEAD * thick : 4);
      return {
        index: f.index,
        feature: f.feature,
        lane,
        radius: r,
        arcs,
        gaps: featureGaps(f.feature, seqLen).map((g) => ({ a0: angleOf(g.start, seqLen), a1: angleOf(g.end, seqLen) })),
        labelArc,
        insideLabel: arcs.length === 1 && measureInside(f.feature.label) * thick + 10 < room,
      };
    });

    const outerRadius = radius + (laneCount - 1) * laneGap + band / 2;
    const labelRadius = outerRadius + 26;
    const requests: LabelRequest[] = drawn
      .filter((d) => !d.insideLabel)
      .map((d) => ({ id: d.index, angle: ((d.labelArc.a0 + d.labelArc.a1) / 2) % TAU, anchorRadius: d.radius + band / 2 }));
    // Restriction sites share the label columns, their leaders starting at the backbone.
    sites.forEach((site, k) =>
      requests.push({ id: SITE_ID + k, angle: angleOf(cutPosition(site), seqLen) % TAU, anchorRadius: radius }),
    );
    // Primers get a label too, anchored on their own ring inside the backbone.
    primers.forEach((primer, k) => {
      const mid = (angleOf(primer.start, seqLen) + angleOf(primer.end, seqLen)) / 2;
      requests.push({ id: PRIMER_ID + k, angle: mid % TAU, anchorRadius: radius - PRIMER_INSET - inset });
    });
    const labelText = (id: number) => {
      if (id >= PRIMER_ID) return primers[id - PRIMER_ID].name;
      if (id < SITE_ID) return record.features[id].label;
      const site = sites[id - SITE_ID];
      return `${site.group.names[0]} (${formatBp(cutPosition(site) || seqLen)})`;
    };
    // Tighter lines when a side is crowded.
    const perSide = Math.max(...[true, false].map((right) => requests.filter((r) => (Math.sin(r.angle) >= 0) === right).length), 1);
    const lineHeight = Math.max(11, Math.min(LINE_HEIGHT, (height - 24) / perSide));
    const labels = zoomed
      ? placeLabelsAlongArc(requests, (id) => measureOutside(labelText(id)), cx, cy, labelRadius, LINE_HEIGHT, width, height)
      : placeLabels(requests, cx, cy, labelRadius, lineHeight, 12, height - 12);

    // More numbers as the map grows, and base 1 marked once there is room for it.
    const step = Math.ceil(niceTickStep(seqLen / zoom));
    const ticks: number[] = zoomed ? [0] : [];
    for (let p = step; p < seqLen; p += step) ticks.push(p);
    if (seqLen - ticks[ticks.length - 1] < step * 0.4) ticks.pop();

    return { cy, radius, thick, band, inset, outerRadius, drawn, labels, ticks };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [record, seqLen, width, height, cx, zoom, measureInside, measureOutside, sites, primers, rot]);
  const cy = layout?.cy ?? height / 2;

  // Scrolling over the map turns it. The listener is added by hand because
  // React's own wheel handler is passive and cannot stop the page scrolling.
  const radius = layout?.radius ?? 0;
  useEffect(() => {
    const el = containerRef.current;
    if (!el || !radius) return;
    const onWheel = (e: WheelEvent) => {
      if (e.ctrlKey || e.metaKey) return;
      e.preventDefault();
      const delta = Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY;
      const pixels = e.deltaMode === 1 ? delta * 16 : e.deltaMode === 2 ? delta * 400 : delta;
      // The top of the circle moves as far as the scroll did, at any zoom.
      const { mapTurn, setMapTurn } = store.getState();
      setMapTurn((((mapTurn - pixels / radius) % TAU) + TAU) % TAU);
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, [containerRef, radius, store]);
  usePinchZoom(containerRef, seqLen > 0, () => store.getState().mapZoom, (z) => store.getState().setMapZoom(z));

  // ------------------------------------------------------------ dragging
  const drag = useRef<{
    anchor: number;
    lastAngle: number;
    turned: number;
    moved: boolean;
    feature: number | null;
    site: number | null;
    primer: number | null;
  } | null>(null);

  const pointAngle = (e: ReactPointerEvent) => {
    const box = (e.currentTarget as SVGSVGElement).getBoundingClientRect();
    return (angleAt(cx, cy, { x: e.clientX - box.left, y: e.clientY - box.top }) - rot + 2 * TAU) % TAU;
  };

  const onPointerDown = (e: ReactPointerEvent<SVGSVGElement>) => {
    if (e.button !== 0) return;
    const angle = pointAngle(e);
    const featureAttr = (e.target as Element).closest("[data-feature]")?.getAttribute("data-feature");
    const siteAttr = (e.target as Element).closest("[data-site]")?.getAttribute("data-site");
    const primerAttr = (e.target as Element).closest("[data-primer]")?.getAttribute("data-primer");
    drag.current = {
      anchor: positionAtAngle(angle, seqLen),
      lastAngle: angle,
      turned: 0,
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
    const angle = pointAngle(e);
    let delta = angle - d.lastAngle;
    if (delta > Math.PI) delta -= TAU;
    if (delta < -Math.PI) delta += TAU;
    d.turned += delta;
    d.lastAngle = angle;
    if (!d.moved && Math.abs(d.turned) * (layout?.radius ?? 100) < 4) return;
    d.moved = true;
    hover(null);
    const here = positionAtAngle(angle, seqLen);
    if (Math.abs(d.turned) >= TAU) select({ start: 0, end: seqLen });
    else if (d.turned >= 0) select({ start: d.anchor, end: here === d.anchor ? d.anchor : here });
    else select({ start: here, end: d.anchor });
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
      // Clicking an enzyme selects its recognition site.
      const site = sites[d.site];
      select({ start: site.start, end: site.end > seqLen ? site.end - seqLen : site.end });
    } else if (d.feature != null) {
      // A second click on the same feature opens it for editing (see the primer note above).
      const now = Date.now();
      const again = lastFeatureClick.current;
      lastFeatureClick.current = { index: d.feature, at: now };
      if (again && again.index === d.feature && now - again.at < 500) {
        lastFeatureClick.current = null;
        store.getState().openFeatureDialog({ mode: "edit", index: d.feature });
      } else selectFeature(d.feature);
    } else select(null);
  };

  if (seqLen === 0) return <div className="empty-note">This record has no sequence to draw.</div>;

  const titleY = Math.min(cy, Math.max(height / 2, height - 60));
  const hovered = hoveredFeature != null ? record.features[hoveredFeature] : null;

  return (
    <div className="map-container" ref={containerRef}>
      <div className="map-scroll">
      {layout && (
        <svg
          className="plasmid-map"
          width={width}
          height={height}
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          onDoubleClick={(e) => {
            const primer = (e.target as Element).closest("[data-primer]")?.getAttribute("data-primer");
            if (primer != null) return openPrimerDialog({ mode: "edit", index: Number(primer) });
            const index = (e.target as Element).closest("[data-feature]")?.getAttribute("data-feature");
            if (index != null) store.getState().openFeatureDialog({ mode: "edit", index: Number(index) });
          }}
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
          aria-label={`Plasmid map of ${record.name}, ${seqLen} base pairs`}
        >
          {/* Selection wedge, drawn first so features sit on top of it. */}
          {selection &&
            (selection.start === selection.end ? (
              <Caret cx={cx} cy={cy} r0={layout.radius - layout.inset - 46} r1={layout.outerRadius + 6} angle={angleOf(selection.start, seqLen)} />
            ) : (
              selectionRanges(selection, seqLen).map(([s, e], i) => (
                <path
                  key={i}
                  className="map-selection"
                  d={arcBandPath(
                    cx,
                    cy,
                    (layout.radius - layout.inset - 46 + layout.outerRadius + 6) / 2,
                    layout.outerRadius + 6 - (layout.radius - layout.inset - 46),
                    angleOf(s, seqLen),
                    angleOf(e, seqLen),
                    "none",
                  )}
                />
              ))
            ))}

          {/* Primers: thin arrows on a ring inside the backbone. */}
          <g className="map-primers">
            {primers.map((primer, k) => {
              const label = layout.labels.find((l) => l.id === PRIMER_ID + k);
              const forward = primer.strand === "forward";
              const tail = primerTail(primer);
              const r = layout.radius - PRIMER_INSET - layout.inset;
              const a0 = angleOf(primer.start, seqLen);
              const a1 = angleOf(primer.end, seqLen);
              const tailAngle = (tail.length / seqLen) * TAU;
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
                    d={arcBandPath(cx, cy, r, 5, a0, a1, forward ? "end" : "start", 8)}
                    fill={PRIMER_COLOR}
                  />
                  {tail.length > 0 && (
                    <path
                      className="map-primer-tail"
                      stroke={PRIMER_COLOR}
                      d={arcBandPath(cx, cy, r, 2, forward ? a0 - tailAngle : a1, forward ? a0 : a1 + tailAngle, "none")}
                      fill={PRIMER_COLOR}
                      opacity={0.6}
                    />
                  )}
                  {label && (
                    <>
                      <polyline
                        points={`${label.anchor.x},${label.anchor.y} ${label.elbow.x},${label.elbow.y} ${label.x - (label.side === "right" ? 3 : -3)},${label.y}`}
                      />
                      <text x={label.x} y={label.y} dy="0.35em" textAnchor={label.side === "right" ? "start" : "end"}>
                        {primer.name}
                      </text>
                    </>
                  )}
                </g>
              );
            })}
          </g>

          {/* Restriction sites: a cut mark on the backbone and a leader to the name, under the features. */}
          <g className="map-sites">
            {sites.map((site, k) => {
              // Zoomed in, a name that is out of view or has no room is left out; its mark stays.
              const l = layout.labels.find((label) => label.id === SITE_ID + k);
              const a = angleOf(cutPosition(site), seqLen);
              const m0 = polar(cx, cy, layout.radius - 6 * layout.thick, a);
              const m1 = polar(cx, cy, layout.radius + 6 * layout.thick, a);
              const position = cutPosition(site) || seqLen;
              const several = sites.filter((s) => s.group === site.group).length > 1;
              return (
                <g
                  key={k}
                  data-site={k}
                  className={`site-label${several ? "" : " unique"}`}
                  onPointerEnter={() => !drag.current && setHoveredSite(k)}
                  onPointerLeave={() => setHoveredSite(null)}
                >
                  <line className="site-cut" x1={m0.x} y1={m0.y} x2={m1.x} y2={m1.y} />
                  {l && (
                    <>
                      <polyline
                        points={`${l.anchor.x},${l.anchor.y} ${l.elbow.x},${l.elbow.y} ${l.x - (l.side === "right" ? 3 : -3)},${l.y}`}
                      />
                      <text x={l.x} y={l.y} dy="0.35em" textAnchor={l.side === "right" ? "start" : "end"}>
                        <tspan className="site-name">{site.group.names[0]}</tspan>
                        <tspan className="site-position"> ({formatBp(position)})</tspan>
                      </text>
                    </>
                  )}
                </g>
              );
            })}
          </g>

          {/* Backbone */}
          <circle className="backbone" cx={cx} cy={cy} r={layout.radius - 2 * layout.thick} style={{ strokeWidth: 1.2 * layout.thick }} />
          <circle className="backbone" cx={cx} cy={cy} r={layout.radius + 2 * layout.thick} style={{ strokeWidth: 1.2 * layout.thick }} />

          {/* Ticks and position numbers inside the circle */}
          <g className="ticks">
            {layout.ticks.map((p) => {
              const a = angleOf(p, seqLen);
              const t0 = polar(cx, cy, layout.radius - layout.inset - 10, a);
              const t1 = polar(cx, cy, layout.radius - layout.inset - 16, a);
              const t = polar(cx, cy, layout.radius - layout.inset - 30, a);
              return (
                <g key={p}>
                  <line x1={t0.x} y1={t0.y} x2={t1.x} y2={t1.y} />
                  <text x={t.x} y={t.y} dy="0.35em" textAnchor="middle">
                    {formatBp(p || 1)}
                  </text>
                </g>
              );
            })}
          </g>

          {/* Features */}
          {layout.drawn.map((d) => {
            const fill = featureColor(d.feature);
            const active = d.index === selectedFeature || d.index === hoveredFeature;
            return (
              <g
                key={d.index}
                data-feature={d.index}
                className={`map-feature${active ? " active" : ""}`}
                onPointerEnter={() => !drag.current && hover(d.index)}
                onPointerLeave={() => !drag.current && hover(null)}
              >
                {d.gaps.map((gap, i) => {
                  const p0 = polar(cx, cy, d.radius, gap.a0);
                  const p1 = polar(cx, cy, d.radius, gap.a1);
                  const large = gap.a1 - gap.a0 > Math.PI ? 1 : 0;
                  return (
                    <path
                      key={`gap-${i}`}
                      className="map-feature-gap"
                      d={`M ${p0.x} ${p0.y} A ${d.radius} ${d.radius} 0 ${large} 1 ${p1.x} ${p1.y}`}
                      fill="none"
                      stroke={fill}
                      strokeWidth={1.5 * layout.thick}
                    />
                  );
                })}
                {d.arcs.map((arc, i) => (
                  <path
                    key={i}
                    d={arcBandPath(cx, cy, d.radius, layout.band, arc.a0, arc.a1, arc.head, ARROW_HEAD * layout.thick)}
                    fill={fill}
                    stroke={active ? "var(--accent)" : "rgba(0,0,0,0.35)"}
                    strokeWidth={active ? 2 : 0.75}
                  />
                ))}
                {d.insideLabel && (
                  <>
                    <path id={`arc-label-${d.index}`} d={textArcPath(cx, cy, d.radius, d.labelArc.a0, d.labelArc.a1, INSIDE_BASELINE_SHIFT * layout.thick)} fill="none" />
                    <text className="inside-label" style={{ fontSize: 11 * layout.thick }} fill={textColorOn(fill)}>
                      <textPath href={`#arc-label-${d.index}`} startOffset="50%" textAnchor="middle">
                        {d.feature.label}
                      </textPath>
                    </text>
                  </>
                )}
              </g>
            );
          })}

          {/* Outside labels with leader lines */}
          {layout.labels.filter((l) => l.id < SITE_ID).map((l) => {
            const active = l.id === selectedFeature || l.id === hoveredFeature;
            const label = record.features[l.id].label;
            return (
              <g
                key={l.id}
                data-feature={l.id}
                className={`outside-label${active ? " active" : ""}`}
                onPointerEnter={() => !drag.current && hover(l.id)}
                onPointerLeave={() => !drag.current && hover(null)}
              >
                <polyline
                  points={`${l.anchor.x},${l.anchor.y} ${l.elbow.x},${l.elbow.y} ${l.x - (l.side === "right" ? 3 : -3)},${l.y}`}
                />
                <text x={l.x} y={l.y} dy="0.35em" textAnchor={l.side === "right" ? "start" : "end"}>
                  {label}
                </text>
              </g>
            );
          })}

          {/* Name and size in the middle, or as near it as is in view */}
          <text className="map-title" x={cx} y={titleY - 8} textAnchor="middle">
            {record.name}
          </text>
          <text className="map-subtitle" x={cx} y={titleY + 14} textAnchor="middle">
            {formatBp(seqLen)} bp
          </text>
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

function Caret({ cx, cy, r0, r1, angle }: { cx: number; cy: number; r0: number; r1: number; angle: number }) {
  const a = polar(cx, cy, r0, angle);
  const b = polar(cx, cy, r1, angle);
  return <line className="map-caret" x1={a.x} y1={a.y} x2={b.x} y2={b.y} />;
}
