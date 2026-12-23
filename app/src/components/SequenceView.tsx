import { differenceRanges } from "../lib/reads";
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
  type ReactElement,
} from "react";
import { useDoc, useDocStore } from "../store";
import {
  FONT_SIZE,
  baseX,
  boundaryAtX,
  boundaryX,
  buildRows,
  sequenceMetrics,
  rowAtY,
  rowGeometry,
  rowSizes,
  type Metrics,
  type Row,
  type RowGeometry,
} from "../lib/sequenceLayout";
import { complement, featureColor, formatBp, isDirectional, selectionRanges, textColorOn } from "../lib/seq";
import { aminoAcidName, codonBases, isTranslatable, onwardFeature, translateFeature, translateOnward, type Codon } from "../lib/translate";
import { orfColor, orfsFor, type Orf } from "../lib/orfs";
import { traceLetters, type TraceRow } from "../lib/trace";
import { useElementSize, useTextWidth } from "../lib/hooks";
import type { Feature, Primer, Selection } from "../types";
import type { Range } from "../lib/edit";
import { FeatureTooltip } from "./FeatureTooltip";
import { SiteTooltip } from "./SiteTooltip";
import { useSites } from "./useSites";
import { primerPlacement, primerStats, type PrimerPlacement } from "../lib/primers";
import { cutPosition, cutsAt, type CutSite } from "../lib/enzymes";
import { OverviewStrip } from "./OverviewStrip";
import { strandEnds, type StrandEnds } from "../lib/digest";
import { findHits, type SearchHit } from "../lib/search";

const MONO = `${FONT_SIZE.default}px ui-monospace, "SF Mono", Menlo, Consolas, "DejaVu Sans Mono", monospace`;
const LABEL_FONT = '600 14px -apple-system, BlinkMacSystemFont, "Segoe UI", Ubuntu, sans-serif';
const NO_HITS: SearchHit[] = [];
const OVERSCAN = 600; // px drawn above and below the visible area

export function SequenceView() {
  const store = useDocStore();
  const doc = useDoc((s) => s.doc)!;
  const selection = useDoc((s) => s.selection);
  const selectedFeature = useDoc((s) => s.selectedFeature);
  const hoveredFeature = useDoc((s) => s.hoveredFeature);
  const showComplement = useDoc((s) => s.showComplement);
  const showTranslations = useDoc((s) => s.showTranslations);
  const showOrfs = useDoc((s) => s.showOrfs);
  const orfFrames = useDoc((s) => s.orfFrames);
  const orfMinLength = useDoc((s) => s.orfMinLength);
  const revealToken = useDoc((s) => s.revealToken);
  const selectedCodons = useDoc((s) => s.selectedCodons);
  const seqFontSize = useDoc((s) => s.seqFontSize);
  const showTraces = useDoc((s) => s.showTraces);
  const editedRanges = useDoc((s) => s.editedRanges);
  const linkedReads = useDoc((s) => s.doc.record.reads);
  const bases = useDoc((s) => s.doc.record.sequence);
  // Where the sequence differs from the reference: drawn in red.
  const differRanges = useMemo(() => differenceRanges(linkedReads, bases), [linkedReads, bases]);
  const { select, selectFeature, selectCodons, hover } = store.getState();

  const [scrollRef, size] = useElementSize<HTMLDivElement>();
  const [scrollTop, setScrollTop] = useState(0);
  /** The right-click menu: where it opened, and the base boundary it acts on. */
  const [menu, setMenu] = useState<{ x: number; y: number; at: number } | null>(null);
  const locked = useDoc((s) => s.locked);
  useEffect(() => {
    if (!menu) return;
    const shut = () => setMenu(null);
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && shut();
    window.addEventListener("pointerdown", shut);
    window.addEventListener("blur", shut);
    document.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("pointerdown", shut);
      window.removeEventListener("blur", shut);
      document.removeEventListener("keydown", onKey);
    };
  }, [menu]);
  /** Moves the hover layer; the pointer lives there so the rows are not redrawn as it moves. */
  const moveHover = useRef<(pointer: Point | null) => void>(() => {});
  /** The amino acid under the pointer, whose codon is highlighted in the DNA. */
  const [hoverCodon, setHoverCodon] = useState<HoveredCodon | null>(null);
  const measureMono = useTextWidth(MONO);
  const measureLabel = useTextWidth(LABEL_FONT);

  const record = doc.record;
  const sequence = record.sequence;
  const seqLen = sequence.length;

  // ------------------------------------------------------------ search
  const findToken = useDoc((s) => s.findToken);
  const [find, setFind] = useState<{ query: string; perfect: boolean; current: number } | null>(null);
  const findInput = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (!findToken) return;
    setFind((f) => f ?? { query: "", perfect: false, current: 0 });
    setTimeout(() => findInput.current?.select(), 0);
  }, [findToken]);
  const hits = useMemo(
    () => (find && find.query.trim() ? findHits(sequence, find.query, record.topology === "circular", find.perfect) : []),
    [find?.query, find?.perfect, sequence, record.topology],
  );
  const hitIndex = hits.length ? Math.min(find?.current ?? 0, hits.length - 1) : -1;
  const goToHit = (k: number) => {
    if (!hits.length) return;
    const i = (k + hits.length) % hits.length;
    setFind((f) => f && { ...f, current: i });
    const h = hits[i];
    select({ start: h.start % seqLen, end: h.end % seqLen === 0 ? seqLen : h.end % seqLen }, { reveal: true });
  };
  // A new query takes you to its first hit.
  useEffect(() => {
    if (find && hits.length) goToHit(0);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hits]);
  // Width of one character per px of font size.
  const charPerPx = useMemo(() => measureMono("ACGTACGTAC".repeat(10)) / 100 / FONT_SIZE.default, [measureMono]);
  // The text keeps the chosen size; the rows run to the width of the pane.
  // A cut fragment's sticky ends: where its bottom strand stops short of the top or runs past it.
  const overhangs = useMemo(
    () => strandEnds({ ends: record.ends, topology: record.topology, sequence }),
    [record.ends, record.topology, sequence],
  );
  const { fontSize, metrics } = useMemo(
    () =>
      sequenceMetrics(size.width, seqLen, charPerPx, seqFontSize, overhangs.rightExtra.length),
    [size.width, seqLen, charPerPx, seqFontSize, overhangs],
  );
  useEffect(() => {
    if (size.width)
      store.getState().setSeqLayout({ fontSize: Math.round(fontSize * 10) / 10, basesPerRow: metrics.basesPerRow });
  }, [fontSize, metrics.basesPerRow, size.width]);

  // Codons for every coding feature, worked out once per file.
  const translations = useMemo(() => {
    const map = new Map<number, Codon[]>();
    record.features.forEach((f, i) => { if (isTranslatable(f)) map.set(i, translateFeature(f, sequence)); });
    return map;
  }, [record, sequence]);

  // A shown CDS translation reads on past the feature's end, in frame, to the
  // next stop codon. Each onward reading is laid out as a stand-in feature
  // after the real ones, sharing its CDS's lane where it fits.
  const continuations = useMemo(() => {
    const list: Continuation[] = [];
    translations.forEach((codons, of) => {
      if (!showTranslations && !record.features[of].showTranslation) return;
      const onward = translateOnward(codons, sequence, record.topology === "circular");
      if (onward.length) list.push({ of, codons: onward, firstNumber: codons.length + 1, feature: onwardFeature(onward, record.features[of]) });
    });
    return list;
  }, [translations, showTranslations, record, sequence]);

  const sites = useSites();
  const [hoveredSite, setHoveredSite] = useState<number | null>(null);
  const lastPrimerClick = useRef<{ index: number; at: number } | null>(null);
  const lastFeatureClick = useRef<{ index: number; at: number } | null>(null);
  const lastAaClick = useRef<{ codons: Codon[]; at: number } | null>(null);
  const showPrimers = useDoc((s) => s.showPrimers);
  const selectedPrimer = useDoc((s) => s.selectedPrimer);
  const hoveredPrimer = useDoc((s) => s.hoveredPrimer);
  const { selectPrimer, hoverPrimer, openPrimerDialog } = store.getState();
  const primers = useMemo(() => (showPrimers ? record.primers : []), [record.primers, showPrimers]);
  // Where every base of every primer sits, worked out by aligning it to the
  // sequence: what pairs, what is raised clear of it, what template it skips.
  const primerPlacements = useMemo(
    () => primers.map((primer) => primerPlacement(primer, sequence, record.topology)),
    [primers, sequence, record.topology],
  );

  // Each trace written out base by base, so every row can slice its own part.
  const traces = useMemo(
    () => (showTraces ? (record.traces ?? []).map((t) => traceLetters(record, t)) : []),
    [record, showTraces],
  );

  const orfs = useMemo(
    () => (showOrfs ? orfsFor(record, orfFrames, orfMinLength) : []),
    [record, showOrfs, orfFrames, orfMinLength],
  );

  // Feature, enzyme and primer names grow with the bases, so a name measured
  // at the reference size has to be scaled to the size it is drawn at.
  const labelScale = rowSizes(fontSize).scale;
  const rows = useMemo(
    () =>
      size.width
        ? buildRows([...record.features, ...continuations.map((c) => c.feature)], seqLen, record.topology, metrics.basesPerRow, {
            showComplement,
            directional: isDirectional,
            translated: (i) =>
              i >= record.features.length || (translations.has(i) && (showTranslations || !!record.features[i].showTranslation)),
            follows: (i) => continuations[i - record.features.length]?.of,
            strips: orfs,
            fontSize,
            sites: sites.map((site) => ({
              pos: cutPosition(site),
              width: measureLabel(site.group.names[0]) * labelScale,
            })),
            charWidth: metrics.charWidth,
            primers: primers.map((pr, i) => ({
              start: pr.start,
              end: pr.end,
              tail: pr.sequence.length - primerPlacements[i].annealBases,
              strand: pr.strand,
            })),
            traceCount: traces.length,
            lead: showComplement ? overhangs.leftExtra.length : 0,
          })
        : [],
    [
      record,
      seqLen,
      metrics,
      showComplement,
      showTranslations,
      translations,
      continuations,
      orfs,
      size.width,
      fontSize,
      sites,
      measureLabel,
      labelScale,
      primers,
      traces.length,
    ],
  );
  const geometry = useMemo(
    () => rowGeometry(showComplement, fontSize, traces.length),
    [showComplement, fontSize, traces.length],
  );
  const totalHeight = rows.length ? rows[rows.length - 1].top + rows[rows.length - 1].height : 0;
  const complementSeq = useMemo(() => complement(sequence), [sequence]);
  // Where a sticky end leaves the top strand single: no bottom-strand base there.
  const missingRanges = useMemo<Range[]>(() => {
    const { leftMissing: a, rightMissing: b } = overhangs;
    const out: Range[] = [];
    if (a) out.push({ start: 0, end: a });
    if (b) out.push({ start: Math.max(0, seqLen - b), end: seqLen });
    return out;
  }, [overhangs, seqLen]);

  // What the overview strip underlines: the bases on screen now.
  const viewport = useMemo<[number, number] | null>(() => {
    if (!rows.length || !size.height) return null;
    const first = rows[rowAtY(rows, scrollTop)];
    const last = rows[rowAtY(rows, scrollTop + size.height - 1)];
    return [first.start, last.end];
  }, [rows, scrollTop, size.height]);

  /** Scroll so that base sits in the middle of the view, for the strip. */
  const goTo = useCallback(
    (base: number) => {
      const el = scrollRef.current;
      if (!el || !rows.length) return;
      const row = rows[rowOfBase(rows, base)];
      el.scrollTo({ top: Math.max(0, row.top - (el.clientHeight - row.height) / 2) });
    },
    [rows],
  );

  // Scroll the selection into view when another view or window asks.
  useEffect(() => {
    const el = scrollRef.current;
    if (!el || !selection || !rows.length) return;
    const row = rows[rowOfBase(rows, selection.start)];
    if (row.top < el.scrollTop || row.top + row.height > el.scrollTop + el.clientHeight) {
      el.scrollTo({ top: Math.max(0, row.top - 40) });
    }
    // Only when explicitly asked, not on every selection change.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [revealToken, rows.length]);

  // ------------------------------------------------------------ selecting
  const drag = useRef<{
    anchor: number;
    moved: boolean;
    feature: number | null;
    orf: number | null;
    /** Pressed on a restriction-site label. */
    site: number | null;
    /** Pressed on a primer. */
    primer: number | null;
    /** Pressed on an amino acid: its strip's codons and the one pressed. */
    aa: { codons: Codon[]; index: number } | null;
    x: number;
    y: number;
  } | null>(null);

  /** Codons of a strip, from its data-aa-source: "f3" (feature 3), "c1" (onward reading 1) or "o12" (ORF 12). */
  const stripCodons = (source: string): Codon[] | undefined => {
    const n = Number(source.slice(1));
    return source[0] === "f" ? translations.get(n) : source[0] === "c" ? continuations[n]?.codons : orfs[n]?.codons;
  };

  /** Index of the codon in `codons` nearest to the base just right of a boundary. */
  const codonNear = (codons: Codon[], boundary: number, fallback: number): number => {
    const base = Math.min(boundary, seqLen - 1);
    let best = fallback;
    let bestDistance = Infinity;
    codons.forEach((c, k) => {
      for (const p of c.positions) {
        const raw = Math.abs(p - base);
        const distance = record.topology === "circular" ? Math.min(raw, seqLen - raw) : raw;
        if (distance < bestDistance) { bestDistance = distance; best = k; }
      }
    });
    return bestDistance <= 3 ? best : fallback;
  };

  const positionAt = (e: { clientX: number; clientY: number }): number => {
    const box = scrollRef.current!.getBoundingClientRect();
    const y = e.clientY - box.top + scrollRef.current!.scrollTop;
    const row = rows[rowAtY(rows, Math.max(0, y))];
    return row.start + boundaryAtX(rowMetrics(metrics, row), e.clientX - box.left, row.end - row.start);
  };

  const onPointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (e.button !== 0 || !rows.length) return;
    const target = e.target as Element;
    const featureAttr = target.closest("[data-feature]")?.getAttribute("data-feature");
    const orfAttr = target.closest("[data-orf]")?.getAttribute("data-orf");
    const aaHit = target.closest("[data-aa-source]");
    const siteAttr = target.closest("[data-site]")?.getAttribute("data-site");
    const primerAttr = target.closest("[data-primer]")?.getAttribute("data-primer");
    const aaCodons = aaHit ? stripCodons(aaHit.getAttribute("data-aa-source")!) : undefined;
    const anchor = positionAt(e);
    drag.current = {
      anchor,
      moved: false,
      feature: featureAttr != null ? Number(featureAttr) : null,
      orf: orfAttr != null ? Number(orfAttr) : null,
      site: siteAttr != null ? Number(siteAttr) : null,
      primer: primerAttr != null ? Number(primerAttr) : null,
      aa:
        aaHit && aaCodons
          ? {
              codons: aaCodons,
              index: Number(aaHit.getAttribute("data-aa-index")),
            }
          : null,
      x: e.clientX,
      y: e.clientY,
    };
    e.currentTarget.setPointerCapture(e.pointerId);
    if (e.shiftKey && selection && !drag.current.aa) {
      // Extend the current selection to here.
      const start = Math.min(selection.start, selection.end, anchor);
      const end = Math.max(selection.start, selection.end, anchor);
      select({ start, end });
      drag.current.anchor = anchor <= selection.start ? selection.end : selection.start;
      drag.current.moved = true;
    }
  };

  const onPointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    const box = e.currentTarget.getBoundingClientRect();
    const d = drag.current;
    if (!d) {
      moveHover.current({ x: e.clientX - box.left, y: e.clientY - box.top });
      return;
    }
    if (!d.moved && Math.hypot(e.clientX - d.x, e.clientY - d.y) < 3) return;
    d.moved = true;
    hover(null);
    setHoverCodon(null);
    moveHover.current(null);
    const here = positionAt(e);
    if (d.aa) {
      // Dragging along a protein selects whole codons, in reading order.
      const k = codonNear(d.aa.codons, here, d.aa.index);
      selectCodons(d.aa.codons.slice(Math.min(k, d.aa.index), Math.max(k, d.aa.index) + 1));
      return;
    }
    select({ start: Math.min(d.anchor, here), end: Math.max(d.anchor, here) });
  };

  const onPointerUp = () => {
    const d = drag.current;
    drag.current = null;
    if (!d || d.moved) return;
    if (d.primer != null) {
      // A double-click opens the primer. The browser's own dblclick can land
      // on the scroll box rather than the primer (the pointer is captured
      // while dragging), so count the clicks here.
      const now = Date.now();
      const again = lastPrimerClick.current;
      lastPrimerClick.current = { index: d.primer, at: now };
      if (again && again.index === d.primer && now - again.at < 500) {
        lastPrimerClick.current = null;
        openPrimerDialog({ mode: "edit", index: d.primer });
      } else selectPrimer(d.primer);
      return;
    }
    if (d.site != null) {
      // Clicking an enzyme selects its recognition site.
      const site = sites[d.site];
      select({ start: site.start, end: site.end > seqLen ? site.end - seqLen : site.end });
    } else if (d.aa) {
      // A click picks one amino acid; a second on the same translation takes
      // all of it (clicks counted here, see the primer note above).
      const now = Date.now();
      const again = lastAaClick.current;
      const twice = again != null && again.codons === d.aa.codons && now - again.at < 500;
      lastAaClick.current = twice ? null : { codons: d.aa.codons, at: now };
      selectCodons(twice ? d.aa.codons : [d.aa.codons[d.aa.index]]);
    } else if (d.feature != null) {
      // A second click on the same feature opens it for editing (see the primer note above).
      const now = Date.now();
      const again = lastFeatureClick.current;
      lastFeatureClick.current = { index: d.feature, at: now };
      if (again && again.index === d.feature && now - again.at < 500) {
        lastFeatureClick.current = null;
        store.getState().openFeatureDialog({ mode: "edit", index: d.feature });
      } else selectFeature(d.feature);
    } else if (d.orf != null) {
      const orf = orfs[d.orf];
      select({ start: orf.start, end: orf.end > seqLen ? orf.end - seqLen : orf.end });
    } else select({ start: d.anchor, end: d.anchor });
  };

  // Only rows near the visible area are drawn, so long sequences stay fast.
  const visible = rows.filter((r) => r.top + r.height >= scrollTop - OVERSCAN && r.top <= scrollTop + size.height + OVERSCAN);
  const hovered = hoveredFeature != null ? record.features[hoveredFeature] : null;

  return (
    <div className="sequence-view">
      {find && (
        <div className="find-bar" onPointerDown={(e) => e.stopPropagation()}>
          <input
            ref={findInput}
            autoFocus
            spellCheck={false}
            placeholder="Find bases…"
            value={find.query}
            onChange={(e) => setFind({ ...find, query: e.target.value, current: 0 })}
            onKeyDown={(e) => {
              if (e.key === "Enter") { e.preventDefault(); goToHit(hitIndex + (e.shiftKey ? -1 : 1)); }
              else if (e.key === "Escape") { e.stopPropagation(); setFind(null); }
            }}
          />
          <label title="Only hits that cover the whole query with no mismatches or gaps">
            <input type="checkbox" checked={find.perfect} onChange={(e) => setFind({ ...find, perfect: e.target.checked, current: 0 })} />
            restrict to perfect match
          </label>
          <span className="find-count">
            {!find.query.trim() ? "" : hits.length ? `${hitIndex + 1} of ${hits.length}` : "no hits"}
          </span>
          {hitIndex >= 0 && (
            <span className="find-count">
              {hits[hitIndex].strand === 1 ? "top" : "bottom"} strand · {Math.round(hits[hitIndex].identity * 100)}% identity
              {hits[hitIndex].mismatches.length ? ` · ${hits[hitIndex].mismatches.length} differ` : ""}
              {hits[hitIndex].insertions ? ` · ${hits[hitIndex].insertions} extra` : ""}
            </span>
          )}
          <button type="button" onClick={() => goToHit(hitIndex - 1)} disabled={hits.length < 2} title="Previous (⇧↵)">↑</button>
          <button type="button" onClick={() => goToHit(hitIndex + 1)} disabled={hits.length < 2} title="Next (↵)">↓</button>
          <button type="button" onClick={() => setFind(null)} title="Close (Esc)">✕</button>
        </div>
      )}
      <div
        className="sequence-scroll"
        ref={scrollRef}
        onScroll={(e) => {
          setScrollTop(e.currentTarget.scrollTop);
          setMenu(null);
        }}
        onContextMenu={(e) => {
          e.preventDefault();
          if (!rows.length) return;
          const at = positionAt(e);
          select({ start: at, end: at });
          setMenu({ x: e.clientX, y: e.clientY, at });
        }}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onDoubleClick={(e) => {
          // Amino acids: the second click has already selected the whole translation.
          if ((e.target as Element).closest("[data-aa-source]")) return;
          const primer = (e.target as Element).closest("[data-primer]")?.getAttribute("data-primer");
          if (primer != null) return openPrimerDialog({ mode: "edit", index: Number(primer) });
          const index = (e.target as Element).closest("[data-feature]")?.getAttribute("data-feature");
          if (index != null) return store.getState().openFeatureDialog({ mode: "edit", index: Number(index) });
          // An ORF strip, between its amino acids.
          const orfAttr = (e.target as Element).closest("[data-orf]")?.getAttribute("data-orf");
          if (orfAttr != null) {
            const orf = orfs[Number(orfAttr)];
            if (orf) select({ start: orf.start, end: orf.end > seqLen ? orf.end - seqLen : orf.end });
          }
        }}
        onPointerLeave={() => {
          moveHover.current(null);
          setHoverCodon(null);
          if (!drag.current) { hover(null); hoverPrimer(null); }
        }}
      >
        <div className="sequence-canvas" style={{ height: totalHeight }}>
          {visible.map((row) => (
            <SequenceRow
              key={row.index}
              row={row}
              metrics={metrics}
              geometry={geometry}
              width={size.width}
              sequence={sequence}
              complementSeq={complementSeq}
              overhangs={overhangs}
              missingRanges={missingRanges}
              showComplement={showComplement}
              selection={selection}
              hits={find ? hits : NO_HITS}
              seqLen={seqLen}
              isLastRow={row.index === rows.length - 1}
              features={record.features}
              translations={translations}
              continuations={continuations}
              showAllTranslations={showTranslations}
              orfs={orfs}
              selectedFeature={selectedFeature}
              hoveredFeature={hoveredFeature}
              measureLabel={measureLabel}
              onHover={(i) => !drag.current && hover(i)}
              hoverCodon={hoverCodon}
              onCodonHover={(c) => !drag.current && setHoverCodon(c)}
              selectedCodons={selectedCodons}
              fontSize={fontSize}
              sites={sites}
              hoveredSite={hoveredSite}
              onSiteHover={(k) => !drag.current && setHoveredSite(k)}
              primers={primers}
              primerPlacements={primerPlacements}
              selectedPrimer={selectedPrimer}
              hoveredPrimer={hoveredPrimer}
              onPrimerHover={(k) => !drag.current && hoverPrimer(k)}
              traces={traces}
              editedRanges={editedRanges}
              differRanges={differRanges}
            />
          ))}
        </div>
        <HoverLayer
          moveRef={moveHover}
          rows={rows}
          metrics={metrics}
          geometry={geometry}
          scrollTop={scrollTop}
          sequence={sequence}
          codon={hoverCodon}
          feature={hovered}
          site={hoveredSite != null ? (sites[hoveredSite] ?? null) : null}
          siteExtent={hoveredSite != null && sites[hoveredSite] ? siteExtent(sites[hoveredSite], hoveredSite, rows, metrics) : null}
        />
      </div>
      <OverviewStrip viewport={viewport} onGoTo={goTo} />
      {menu && (
        <div
          className="popover context-menu"
          role="menu"
          style={{ position: "fixed", left: menu.x, top: menu.y, width: "auto", padding: 4, zIndex: 50 }}
          onPointerDown={(e) => e.stopPropagation()}
        >
          <button
            role="menuitem"
            className="menu-item"
            disabled={locked}
            title={locked ? "Untick Locked to edit the sequence" : undefined}
            onClick={() => {
              setMenu(null);
              store.getState().openBottomStrandDialog({ at: menu.at });
            }}
          >
            Add to bottom strand…{locked && " (locked)"}
          </button>
        </div>
      )}
    </div>
  );
}

interface HoveredCodon {
  codon: Codon;
  /** Residue number within its protein, from 1. */
  number: number;
}

interface Point {
  x: number;
  y: number;
}

/**
 * Everything that follows the pointer: the base pair under it, its position,
 * and the codon, feature and enzyme tooltips. It keeps the pointer to itself, so moving
 * the mouse redraws this and not the rows.
 */
function HoverLayer(props: {
  /** Filled in here; call it with the pointer relative to the scroll box, or null when it leaves. */
  moveRef: { current: (pointer: Point | null) => void };
  rows: Row[];
  metrics: Metrics;
  geometry: RowGeometry;
  scrollTop: number;
  sequence: string;
  codon: HoveredCodon | null;
  feature: Feature | null;
  site: CutSite | null;
  /** The x range of the hovered site, which its tooltip keeps clear of. */
  siteExtent: { left: number; right: number } | null;
}) {
  const { moveRef, rows, geometry, sequence, codon, feature, site } = props;
  const [pointer, setPointer] = useState<Point | null>(null);
  useEffect(() => {
    moveRef.current = setPointer;
    return () => { moveRef.current = () => {}; };
  }, [moveRef]);

  if (!pointer || !rows.length) return null;
  const { x } = pointer;
  const y = pointer.y + props.scrollTop;
  if (site) return <SiteTooltip site={site} seqLen={sequence.length} x={x} y={y} avoid={props.siteExtent} />;
  if (codon) return <CodonTooltip hovered={codon} sequence={sequence} x={x} y={y} />;
  if (feature) return <FeatureTooltip feature={feature} seqLen={sequence.length} x={x} y={y} />;

  const row = rows[rowAtY(rows, Math.max(0, y))];
  const m = rowMetrics(props.metrics, row);
  const offset = Math.floor((x - m.left) / m.charWidth);
  if (offset < 0 || offset >= row.end - row.start) return null; // past either end of the row
  const top = row.sizes.padTop;
  return (
    <>
      <div
        className="seq-hover-base"
        style={{
          left: baseX(m, offset),
          top: row.top + row.aboveHeight + top,
          width: m.charWidth,
          height: geometry.strandsBottom - top,
        }}
      />
      <div className="tooltip position-tooltip" style={{ left: x + 14, top: y + 14 }}>
        {formatBp(row.start + offset + 1)}
      </div>
    </>
  );
}

function CodonTooltip({ hovered, sequence, x, y }: { hovered: HoveredCodon; sequence: string; x: number; y: number }) {
  const { codon, number } = hovered;
  const lo = Math.min(...codon.positions) + 1;
  const hi = Math.max(...codon.positions) + 1;
  const range = hi - lo === 2 ? `${formatBp(lo)}..${formatBp(hi)}` : codon.positions.map((p) => formatBp(p + 1)).join(", ");
  return (
    <div className="tooltip codon-tooltip" style={{ left: x + 14, top: y + 14 }}>
      <div className="tooltip-title">
        {aminoAcidName(codon.aa)} <span className="muted">({codon.aa})</span> · residue {number}
      </div>
      <div className="tooltip-meta">
        <span className="codon-bases">{codonBases(codon, sequence)}</span> · {range} ·{" "}
        {codon.reverse ? "bottom strand" : "top strand"}
      </div>
    </div>
  );
}

interface RowProps {
  row: Row;
  metrics: Metrics;
  geometry: RowGeometry;
  width: number;
  sequence: string;
  complementSeq: string;
  /** A cut fragment's sticky ends, drawn sticking out of the bottom strand. */
  overhangs: StrandEnds;
  /** Bottom-strand positions a sticky end leaves empty. */
  missingRanges: Range[];
  showComplement: boolean;
  selection: Selection | null;
  /** Search hits, with their differences drawn in red. */
  hits: SearchHit[];
  seqLen: number;
  isLastRow: boolean;
  features: Feature[];
  translations: Map<number, Codon[]>;
  continuations: Continuation[];
  showAllTranslations: boolean;
  orfs: Orf[];
  selectedFeature: number | null;
  hoveredFeature: number | null;
  measureLabel: (s: string) => number;
  onHover: (index: number | null) => void;
  hoverCodon: HoveredCodon | null;
  onCodonHover: (codon: HoveredCodon | null) => void;
  selectedCodons: Codon[] | null;
  fontSize: number;
  sites: CutSite[];
  hoveredSite: number | null;
  onSiteHover: (index: number | null) => void;
  primers: Primer[];
  /** Per primer, where each of its bases sits over the sequence. */
  primerPlacements: PrimerPlacement[];
  selectedPrimer: number | null;
  hoveredPrimer: number | null;
  onPrimerHover: (index: number | null) => void;
  /** Traces on this sequence, each written out base by base. */
  traces: TraceRow[];
  /** Bases typed in since opening, drawn in their own colour. */
  editedRanges: Range[];
  /** Bases that differ from the reference sequence, drawn in red. */
  differRanges: Range[];
}

/** Ruler ticks under each base: small every base, taller every 5 and 10. */
function rulerPath(m: Metrics, row: Row, y: number): string {
  const n = row.end - row.start;
  if (n === 0) return "";
  let d = `M ${baseX(m, 0)} ${y} H ${baseX(m, n - 1) + m.charWidth}`;
  for (let i = 0; i < n; i++) {
    const position = row.start + i + 1;
    const h = position % 10 === 0 ? 4.5 : position % 5 === 0 ? 3 : 1.5;
    const x = (baseX(m, i) + m.charWidth / 2).toFixed(1);
    d += ` M ${x} ${y - h} V ${y + h}`;
  }
  return d;
}

/**
 * Ten bases of one strand, as one text. Where some of them were typed in
 * since opening, each base is drawn on its own so those can take the edit colour.
 */
function BaseGroup(p: {
  className: string;
  bases: string;
  rowStart: number;
  i: number;
  n: number;
  y: number;
  m: Metrics;
  fontSize: number;
  edited: Range[];
  differ?: Range[];
  /** Positions with no base to draw (the empty side of a sticky end). */
  hidden?: Range[];
}) {
  const from = p.rowStart + p.i;
  const to = from + p.n;
  const touched = [...p.edited, ...(p.differ ?? []), ...(p.hidden ?? [])].some((r) => r.start < to && from < r.end);
  if (!touched)
    return (
      <text
        className={p.className}
        style={{ fontSize: p.fontSize }}
        x={baseX(p.m, p.i)}
        y={p.y}
        textLength={p.n * p.m.charWidth}
        lengthAdjust="spacing"
      >
        {p.bases.slice(from, to)}
      </text>
    );
  return (
    <>
      {Array.from({ length: p.n }, (_, k) => {
        const at = from + k;
        if (p.hidden?.some((r) => r.start <= at && at < r.end)) return null;
        const edited = p.edited.some((r) => r.start <= at && at < r.end);
        const differs = !edited && !!p.differ?.some((r) => r.start <= at && at < r.end);
        return (
          <text
            key={k}
            className={`${p.className}${edited ? " edited" : differs ? " differs" : ""}`}
            style={{ fontSize: p.fontSize }}
            x={baseX(p.m, p.i + k)}
            y={p.y}
          >
            {p.bases[at]}
          </text>
        );
      })}
    </>
  );
}

/** The row that holds this base (the last one for a base past the end). */
function rowOfBase(rows: Row[], base: number): number {
  const i = rows.findIndex((r) => base < r.end);
  return i < 0 ? rows.length - 1 : i;
}

/** A row's metrics: the first row starts further right where a sticky end leaves room for the bottom strand. */
function rowMetrics(m: Metrics, row: Row): Metrics {
  return row.lead ? { ...m, left: m.left + row.lead * m.charWidth } : m;
}

function SequenceRow(p: RowProps) {
  const { row, geometry: g } = p;
  const sz = row.sizes;
  const m = rowMetrics(p.metrics, row);
  const rowLength = row.end - row.start;

  const groups: number[] = [];
  for (let i = 0; i < rowLength; i += 10) groups.push(i);

  // Selection highlight, clipped to this row.
  const highlights: [number, number][] = [];
  let caret: number | null = null;
  if (p.selection) {
    if (p.selection.start === p.selection.end) {
      const pos = p.selection.start;
      if ((pos >= row.start && pos < row.end) || (p.isLastRow && pos === row.end)) caret = pos - row.start;
    } else {
      for (const [s, e] of selectionRanges(p.selection, p.seqLen)) {
        const a = Math.max(s, row.start);
        const b = Math.min(e, row.end);
        if (b > a) highlights.push([a - row.start, b - row.start]);
      }
    }
  }

  // Search hits and their mismatches, clipped to this row (a hit may wrap the origin).
  const hitBoxes: { a: number; b: number }[] = [];
  const badBoxes: number[] = [];
  for (const h of p.hits) {
    for (const [s0, e0] of h.end > p.seqLen ? [[h.start, p.seqLen], [0, h.end - p.seqLen]] : [[h.start, h.end]]) {
      const a = Math.max(s0, row.start);
      const b = Math.min(e0, row.end);
      if (b > a) hitBoxes.push({ a: a - row.start, b: b - row.start });
    }
    for (const x of h.mismatches) if (x >= row.start && x < row.end) badBoxes.push(x - row.start);
  }

  const endX = rowLength ? baseX(m, rowLength - 1) + m.charWidth + m.charWidth * 0.7 : m.left;

  return (
    <svg className="sequence-row" style={{ top: row.top }} width={p.width} height={row.height}>
      <SiteMarks row={row} m={m} g={g} sites={p.sites} seqLen={p.seqLen} onHover={p.onSiteHover} />

      {/* Forward primers sit above the top strand, reading left to right. */}
      {row.topPrimerPieces.map((piece, i) => (
        <PrimerMark
          key={`fp${i}`}
          piece={piece}
          primer={p.primers[piece.index]}
          placement={p.primerPlacements[piece.index]}
          row={row}
          m={m}
          seqLen={p.seqLen}
          fontSize={p.fontSize}
          y={row.aboveHeight - piece.lane * row.primerLaneHeight - 3}
          active={p.selectedPrimer === piece.index || p.hoveredPrimer === piece.index}
          onHover={p.onPrimerHover}
        />
      ))}

      <g transform={`translate(0 ${row.aboveHeight})`}>
        {p.hoveredSite != null && <SiteHighlight site={p.sites[p.hoveredSite]} row={row} m={m} g={g} seqLen={p.seqLen} />}
        {highlights.map(([a, b], i) => (
          <rect
            key={i}
            className="seq-selection"
            x={baseX(m, a)}
            y={sz.padTop}
            width={baseX(m, b - 1) + m.charWidth - baseX(m, a)}
            height={g.strandsBottom - sz.padTop}
          />
        ))}

        {hitBoxes.map(({ a, b }, i) => (
          <rect
            key={`h${i}`}
            className="seq-hit"
            x={baseX(m, a)}
            y={sz.padTop}
            width={baseX(m, b - 1) + m.charWidth - baseX(m, a)}
            height={g.strandsBottom - sz.padTop}
          />
        ))}
        {badBoxes.map((a) => (
          <rect
            key={`m${a}`}
            className="seq-hit-mismatch"
            x={baseX(m, a)}
            y={sz.padTop}
            width={m.charWidth}
            height={g.strandsBottom - sz.padTop}
          />
        ))}

        {p.hoverCodon && <CodonHighlight codon={p.hoverCodon.codon} row={row} m={m} g={g} showComplement={p.showComplement} />}

        <text
          className="seq-position"
          style={{ fontSize: Math.max(8, p.fontSize * 0.85) }}
          x={m.numberRight}
          y={g.topBaseline}
          textAnchor="end"
        >
          {row.start + 1}
        </text>

        {/* 5′ and 3′ ends of each strand, at the start and end of the sequence. */}
        {row.index === 0 && (
          <>
            {/* Each label sits against the end of its own strand, which a sticky end staggers. */}
            <text
              className="seq-prime"
              style={{ fontSize: p.fontSize * 0.92 }}
              x={m.left - 2.6 * m.charWidth}
              y={g.topBaseline}
            >
              5′
            </text>
            {p.showComplement && (
              <text
                className="seq-prime"
                style={{ fontSize: p.fontSize * 0.92 }}
                x={m.left - (2.6 - p.overhangs.leftMissing + p.overhangs.leftExtra.length) * m.charWidth}
                y={g.bottomBaseline}
              >
                3′
              </text>
            )}
          </>
        )}
        {p.isLastRow && rowLength > 0 && (
          <>
            <text className="seq-prime" style={{ fontSize: p.fontSize * 0.92 }} x={endX} y={g.topBaseline}>
              3′
            </text>
            {p.showComplement && (
              <text
                className="seq-prime"
                style={{ fontSize: p.fontSize * 0.92 }}
                x={endX + (p.overhangs.rightExtra.length - p.overhangs.rightMissing) * m.charWidth}
                y={g.bottomBaseline}
              >
                5′
              </text>
            )}
          </>
        )}

        {groups.map((i) => (
          <BaseGroup
            key={i}
            className="seq-bases"
            bases={p.sequence}
            rowStart={row.start}
            i={i}
            n={Math.min(10, rowLength - i)}
            y={g.topBaseline}
            m={m}
            fontSize={p.fontSize}
            edited={p.editedRanges}
            differ={p.differRanges}
          />
        ))}

        <path className="seq-ruler" d={rulerPath(m, row, g.rulerY)} />

        {p.showComplement &&
          groups.map((i) => (
            <BaseGroup
              key={`c${i}`}
              className="seq-bases complement"
              bases={p.complementSeq}
              rowStart={row.start}
              i={i}
              n={Math.min(10, rowLength - i)}
              y={g.bottomBaseline}
              m={m}
              fontSize={p.fontSize}
              edited={p.editedRanges}
              differ={p.differRanges}
              hidden={p.missingRanges}
            />
          ))}

        {/* Bottom-strand bases that run on past the top strand at a sticky end,
            each on its own column so they line up with the bases beside them. */}
        {p.showComplement && row.index === 0 &&
          Array.from(p.overhangs.leftExtra, (base, k) => (
            <text
              key={`lx${k}`}
              className="seq-bases complement"
              style={{ fontSize: p.fontSize }}
              x={baseX(m, k - row.lead)}
              y={g.bottomBaseline}
            >
              {base}
            </text>
          ))}
        {p.showComplement && p.isLastRow && rowLength > 0 &&
          Array.from(p.overhangs.rightExtra, (base, k) => (
            <text
              key={`rx${k}`}
              className="seq-bases complement"
              style={{ fontSize: p.fontSize }}
              x={baseX(m, rowLength + k)}
              y={g.bottomBaseline}
            >
              {base}
            </text>
          ))}

        {/* Traces, one line each under the strands: the read's own bases,
            with the ones that disagree marked. */}
        {p.traces.map((trace, t) => (
          <g key={trace.name + t} className="seq-trace">
            <title>{trace.name}</title>
            {groups.map((i) => {
              const n = Math.min(10, rowLength - i);
              const letters = trace.letters.slice(row.start + i, row.start + i + n);
              if (!letters.trim()) return null;
              return (
                <text
                  key={`t${t}-${i}`}
                  className="seq-bases trace"
                  style={{ fontSize: p.fontSize }}
                  x={baseX(m, i)}
                  y={g.tracesTop + (t + 1) * g.strandHeight - Math.round(p.fontSize * 0.38)}
                  textLength={n * m.charWidth}
                  lengthAdjust="spacing"
                  xmlSpace="preserve"
                >
                  {letters}
                </text>
              );
            })}
            {Array.from({ length: rowLength }, (_, i) => i)
              .filter((i) => trace.wrong[row.start + i])
              .map((i) => (
                <rect
                  key={`w${t}-${i}`}
                  className="seq-trace-wrong"
                  x={baseX(m, i)}
                  y={g.tracesTop + t * g.strandHeight}
                  width={m.charWidth}
                  height={g.strandHeight}
                />
              ))}
          </g>
        ))}

        {caret != null && (
          <line
            className="seq-caret"
            x1={boundaryX(m, caret)}
            x2={boundaryX(m, caret)}
            y1={sz.padTop - 2}
            y2={g.strandsBottom + 2}
          />
        )}

        {row.gaps.map((gap, i) => {
          const x0 = baseX(m, gap.start - row.start);
          const x1 = baseX(m, gap.end - 1 - row.start) + m.charWidth;
          const y = g.lanesTop + row.lanesShift + row.laneTops[gap.lane];
          const mid = y + (row.laneTranslated[gap.lane] ? sz.aminoAcidHeight : 0) + (sz.laneHeight - 3) / 2;
          const feature = p.features[gap.featureIndex];
          if (!feature) return null;
          return (
            <line
              key={`gap-${i}`}
              className="seq-feature-gap"
              x1={x0}
              x2={x1}
              y1={mid}
              y2={mid}
              stroke={featureColor(feature)}
              strokeWidth={1.5}
            />
          );
        })}

        {row.pieces.map((piece, i) => {
          const x0 = baseX(m, piece.start - row.start);
          const x1 = baseX(m, piece.end - 1 - row.start) + m.charWidth;
          // A lane with a protein in it keeps the protein above and the bars under it.
          const y = g.lanesTop + row.lanesShift + row.laneTops[piece.lane];
          const barY = y + (row.laneTranslated[piece.lane] ? sz.aminoAcidHeight : 0);
          const h = sz.laneHeight - 3;
          const onward = p.continuations[piece.featureIndex - p.features.length];
          if (onward) {
            const forward = onward.feature.strand === "forward";
            const label = onward.feature.label;
            const labelWidth = p.measureLabel(label) * sz.scale;
            const mid = barY + h / 2;
            const cx = (x0 + x1) / 2;
            const withLabel = labelWidth + 40 < x1 - x0;
            const tip = forward ? x1 : x0;
            const back = forward ? -5 : 5;
            return (
              <g key={i} className="seq-onward">
                <ProteinTrack
                  codons={onward.codons}
                  from={piece.start}
                  to={piece.end}
                  row={row}
                  m={m}
                  y={y}
                  firstNumber={onward.firstNumber}
                  ruler
                  hoverCodon={p.hoverCodon}
                  onCodonHover={p.onCodonHover}
                  selectedCodons={p.selectedCodons}
                  source={`c${piece.featureIndex - p.features.length}`}
                />
                {withLabel ? (
                  <>
                    <line className="seq-onward-line" x1={x0} x2={cx - labelWidth / 2 - 6} y1={mid} y2={mid} />
                    <line className="seq-onward-line" x1={cx + labelWidth / 2 + 6} x2={x1} y1={mid} y2={mid} />
                    <text className="seq-onward-label" style={{ fontSize: sz.smallFont }} x={cx} y={mid} textAnchor="middle" dy="0.35em">
                      {label}
                    </text>
                  </>
                ) : (
                  <line className="seq-onward-line" x1={x0} x2={x1} y1={mid} y2={mid} />
                )}
                <path className="seq-onward-head" d={`M ${tip + back} ${mid - 3.5} L ${tip} ${mid} L ${tip + back} ${mid + 3.5} Z`} />
              </g>
            );
          }
          const feature = p.features[piece.featureIndex];
          const fill = featureColor(feature);
          const tip = Math.min(7, (x1 - x0) / 2);
          let points: string;
          if (piece.head === "end") {
            points = `${x0},${barY} ${x1 - tip},${barY} ${x1},${barY + h / 2} ${x1 - tip},${barY + h} ${x0},${barY + h}`;
          } else if (piece.head === "start") {
            points = `${x0 + tip},${barY} ${x1},${barY} ${x1},${barY + h} ${x0 + tip},${barY + h} ${x0},${barY + h / 2}`;
          } else {
            points = `${x0},${barY} ${x1},${barY} ${x1},${barY + h} ${x0},${barY + h}`;
          }
          const active = piece.featureIndex === p.selectedFeature || piece.featureIndex === p.hoveredFeature;
          const labelFits = p.measureLabel(feature.label) * sz.scale + 14 < x1 - x0;
          const codons = p.showAllTranslations || feature.showTranslation ? p.translations.get(piece.featureIndex) : undefined;
          return (
            <g
              key={i}
              data-feature={piece.featureIndex}
              className="seq-feature"
              onPointerEnter={() => p.onHover(piece.featureIndex)}
              onPointerLeave={() => p.onHover(null)}
            >
              <polygon
                points={points}
                fill={fill}
                stroke={active ? "var(--accent)" : "rgba(0,0,0,0.3)"}
                strokeWidth={active ? 2 : 0.75}
              />
              {labelFits && (
                <text
                  className="seq-feature-label"
                  style={{ fontSize: sz.labelFont }}
                  x={(x0 + x1) / 2}
                  y={barY + h / 2}
                  fill={textColorOn(fill)}
                  textAnchor="middle"
                  dy="0.35em"
                >
                  {feature.label}
                </text>
              )}
              {codons && (
                <ProteinTrack
                  codons={codons}
                  from={piece.start}
                  to={piece.end}
                  row={row}
                  m={m}
                  y={y}
                  firstNumber={1}
                  ruler
                  hoverCodon={p.hoverCodon}
                  onCodonHover={p.onCodonHover}
                  selectedCodons={p.selectedCodons}
                  source={`f${piece.featureIndex}`}
                />
              )}
            </g>
          );
        })}

        {/* Reverse primers below everything, reading right to left. */}
        {row.primerPieces.map((piece, i) => (
          <PrimerMark
            key={`rp${i}`}
            piece={piece}
            primer={p.primers[piece.index]}
            placement={p.primerPlacements[piece.index]}
            row={row}
            m={m}
            seqLen={p.seqLen}
            fontSize={p.fontSize}
            y={row.primersTop + piece.lane * row.primerLaneHeight + p.fontSize}
            active={p.selectedPrimer === piece.index || p.hoveredPrimer === piece.index}
            onHover={p.onPrimerHover}
          />
        ))}

        {row.strips.map((strip, i) => {
          const orf = p.orfs[strip.index];
          const end = orf.end > p.seqLen ? orf.end - p.seqLen : orf.end;
          return (
            <g key={`orf${i}`} data-orf={strip.index} className="seq-orf">
              <title>
                {`ORF, frame ${orf.frame > 0 ? "+" : ""}${orf.frame} · ${formatBp(orf.start + 1)}..${formatBp(end)} · ${orf.length} aa`}
              </title>
              <AminoAcidStrip
                codons={orf.codons}
                from={strip.start}
                to={strip.end}
                row={row}
                m={m}
                y={row.stripsTop + strip.lane * sz.stripHeight}
                height={sz.stripHeight - 3}
                color={orfColor(orf)}
                hoverCodon={p.hoverCodon}
                onCodonHover={p.onCodonHover}
                selectedCodons={p.selectedCodons}
                source={`o${strip.index}`}
              />
            </g>
          );
        })}

        {/* Last, so the cut runs over the letters and the ruler. */}
        {p.hoveredSite != null && p.sites[p.hoveredSite] && (
          <SiteCutLine site={p.sites[p.hoveredSite]} row={row} m={m} g={g} seqLen={p.seqLen} fontSize={p.fontSize} />
        )}
      </g>
    </svg>
  );
}

/** A CDS translation's onward reading, past the feature, to the next stop codon. */
interface Continuation {
  /** The CDS it carries on from. */
  of: number;
  codons: Codon[];
  /** Number of its first codon, counting on from the CDS's own. */
  firstNumber: number;
  /** Stand-in feature over its bases, for the lane layout only. */
  feature: Feature;
}

/** The codons of `codons` whose middle base lies in from…to and in this row, numbered from `firstNumber`. */
function codonsInRow(codons: Codon[], from: number, to: number, row: Row, firstNumber: number) {
  const lo = Math.max(from, row.start);
  const hi = Math.min(to, row.end);
  const shown: { codon: Codon; number: number }[] = [];
  codons.forEach((codon, k) => {
    if (codon.positions[1] >= lo && codon.positions[1] < hi) shown.push({ codon, number: firstNumber + k });
  });
  return shown;
}

/**
 * A CDS protein drawn above its bar: amino-acid letters under the middle base
 * of each codon, with (for the CDS itself) a ruler ticked at every codon and
 * numbered at the first and every fifth. Stop codons get a red box.
 */
function ProteinTrack(props: {
  codons: Codon[];
  from: number;
  to: number;
  row: Row;
  m: Metrics;
  /** Top of the lane; the track fills the row's aminoAcidHeight from here. */
  y: number;
  firstNumber: number;
  ruler: boolean;
  hoverCodon: HoveredCodon | null;
  onCodonHover: (codon: HoveredCodon | null) => void;
  selectedCodons: Codon[] | null;
  source: string;
}) {
  const { codons, row, m, y, hoverCodon, onCodonHover, source } = props;
  const shown = codonsInRow(codons, props.from, props.to, row, props.firstNumber);
  if (shown.length === 0) return null;
  const picked =
    props.selectedCodons && props.selectedCodons[0] && codons.includes(props.selectedCodons[0])
      ? new Set(props.selectedCodons)
      : null;
  const k = row.sizes.scale;
  const numberY = y + 5 * k;
  const rulerY = y + 12 * k;
  const letterY = y + 19.5 * k;
  const letterTop = y + 13 * k;
  const letterHeight = row.sizes.aminoAcidHeight - 14 * row.sizes.scale;
  const aaFont = Math.min(12 * k, Math.max(7, m.charWidth * 1.8));
  const stopWidth = Math.min(12 * k, 3 * m.charWidth - 1);
  const centre = (c: Codon) => baseX(m, c.positions[1] - row.start) + m.charWidth / 2;
  const centres = shown.map(({ codon }) => centre(codon));
  // The ruler runs across the codons shown here, a tick at each.
  const rulerPathD = props.ruler
    ? `M ${Math.min(...centres) - 1.5 * m.charWidth} ${rulerY} H ${Math.max(...centres) + 1.5 * m.charWidth}` +
      centres.map((x) => ` M ${x.toFixed(1)} ${rulerY - 3 * k} V ${rulerY}`).join("")
    : "";

  return (
    <>
      {props.ruler && <path className="seq-protein-ruler" d={rulerPathD} />}
      {shown.map(({ codon: c, number }, k) => {
        const cx = centres[k];
        const inRow = c.positions.filter((q) => q >= row.start && q < row.end);
        const hx0 = baseX(m, Math.min(...inRow) - row.start);
        const hx1 = baseX(m, Math.max(...inRow) - row.start) + m.charWidth;
        const isHovered = hoverCodon?.codon === c;
        const isPicked = picked?.has(c);
        return (
          <g key={k}>
            <rect
              className={`seq-aa-hit${isHovered ? " hovered" : ""}${isPicked ? " picked" : ""}`}
              data-aa-source={source}
              data-aa-index={number - props.firstNumber}
              x={hx0 + 0.5}
              y={letterTop}
              width={hx1 - hx0 - 1}
              height={letterHeight}
              rx={2}
              onPointerEnter={() => onCodonHover({ codon: c, number })}
              onPointerLeave={() => onCodonHover(null)}
            />
            {props.ruler && (number === 1 || number % 5 === 0) && (
              <text className="seq-protein-number" style={{ fontSize: row.sizes.tinyFont }} x={cx} y={numberY} textAnchor="middle" dy="0.35em">
                {number}
              </text>
            )}
            {c.aa === "*" && (
              <rect
                x={cx - stopWidth / 2}
                y={letterTop + 0.5}
                width={stopWidth}
                height={letterHeight - 1}
                rx={2}
                fill="#e5383b"
                pointerEvents="none"
              />
            )}
            <text
              className="seq-protein-aa"
              style={{ fontSize: aaFont }}
              x={cx}
              y={letterY + (c.aa === "*" ? 1 : 0)}
              fill={c.aa === "*" ? "#fff" : undefined}
              textAnchor="middle"
              dy="0.35em"
            >
              {c.aa}
            </text>
          </g>
        );
      })}
    </>
  );
}

/**
 * A translation drawn as one solid strip with an amino-acid letter centred
 * under the middle base of each codon. Stop codons get a red box.
 * Only codons whose middle base lies in from…to (within this row) are drawn.
 */
function AminoAcidStrip(props: {
  codons: Codon[];
  from: number;
  to: number;
  row: Row;
  m: Metrics;
  y: number;
  height: number;
  color: string;
  hoverCodon: HoveredCodon | null;
  onCodonHover: (codon: HoveredCodon | null) => void;
  selectedCodons: Codon[] | null;
  /** Identifies the strip for selecting: "f<feature>" or "o<orf>". */
  source: string;
}) {
  const { codons, from, to, row, m, y, height: h, color, hoverCodon, onCodonHover, source } = props;
  const picked =
    props.selectedCodons && props.selectedCodons[0] && codons.includes(props.selectedCodons[0])
      ? new Set(props.selectedCodons)
      : null;
  const lo = Math.max(from, row.start);
  const hi = Math.min(to, row.end);
  const shown: { codon: Codon; number: number }[] = [];
  // number - 1 is the codon's index in the strip.
  codons.forEach((codon, k) => {
    if (codon.positions[1] >= lo && codon.positions[1] < hi) shown.push({ codon, number: k + 1 });
  });
  if (shown.length === 0) return null;

  // The strip runs from the first to the last base of the codons shown here.
  let first = Infinity;
  let last = -Infinity;
  for (const { codon: c } of shown) {
    for (const p of c.positions) {
      if (p >= lo && p < hi) { first = Math.min(first, p); last = Math.max(last, p); }
    }
  }
  const x0 = baseX(m, first - row.start);
  const x1 = baseX(m, last - row.start) + m.charWidth;
  const textColor = textColorOn(color);
  // Letters and stop boxes shrink when a codon (three characters) gets narrow.
  const aaFont = Math.min(11 * row.sizes.scale, Math.max(6, m.charWidth * 2));
  const stopWidth = Math.min(12 * row.sizes.scale, 3 * m.charWidth - 1);

  return (
    <>
      <rect x={x0} y={y} width={x1 - x0} height={h} rx={2} fill={color} />
      {shown.map(({ codon: c, number }, k) => {
        const cx = baseX(m, c.positions[1] - row.start) + m.charWidth / 2;
        // Hover area: the codon's three bases (within this row), full strip height.
        const inRow = c.positions.filter((p) => p >= row.start && p < row.end);
        const hx0 = baseX(m, Math.min(...inRow) - row.start);
        const hx1 = baseX(m, Math.max(...inRow) - row.start) + m.charWidth;
        const isHovered = hoverCodon?.codon === c;
        const isPicked = picked?.has(c);
        return (
          <g key={k}>
            <rect
              className={`seq-aa-hit${isHovered ? " hovered" : ""}${isPicked ? " picked" : ""}`}
              data-aa-source={source}
              data-aa-index={number - 1}
              x={hx0 + 0.5}
              y={y + 0.5}
              width={hx1 - hx0 - 1}
              height={h - 1}
              rx={2}
              onPointerEnter={() => onCodonHover({ codon: c, number })}
              onPointerLeave={() => onCodonHover(null)}
            />
            {c.aa === "*" && (
              <rect
                x={cx - stopWidth / 2}
                y={y + 1.5}
                width={stopWidth}
                height={h - 3}
                rx={2}
                fill="#e5383b"
                pointerEvents="none"
              />
            )}
            <text
              className="seq-aa"
              style={{ fontSize: aaFont }}
              x={cx}
              y={y + h / 2 + (c.aa === "*" ? 1 : 0)}
              fill={c.aa === "*" ? "#fff" : textColor}
              textAnchor="middle"
              dy="0.35em"
            >
              {c.aa}
            </text>
          </g>
        );
      })}
    </>
  );
}

/**
 * Highlights the bases of the hovered codon on the strand it is read from:
 * the top strand for forward reading, the bottom strand for reverse (or the
 * top strand when the bottom one is hidden).
 */
function CodonHighlight({
  codon,
  row,
  m,
  g,
  showComplement,
}: {
  codon: Codon;
  row: Row;
  m: Metrics;
  g: RowGeometry;
  showComplement: boolean;
}) {
  const inRow = codon.positions.filter((p) => p >= row.start && p < row.end).sort((a, b) => a - b);
  if (inRow.length === 0) return null;
  const onBottom = codon.reverse && showComplement;
  const y = onBottom ? g.bottomTop : row.sizes.padTop;
  // Contiguous runs of bases (a codon split by an intron or the origin may have two).
  const runs: [number, number][] = [];
  for (const pos of inRow) {
    const last = runs[runs.length - 1];
    if (last && pos === last[1] + 1) last[1] = pos;
    else runs.push([pos, pos]);
  }
  return (
    <>
      {runs.map(([a, b]) => (
        <rect
          key={a}
          className="seq-codon-highlight"
          x={baseX(m, a - row.start) - 1}
          y={y + 1}
          width={baseX(m, b - row.start) + m.charWidth - baseX(m, a - row.start) + 2}
          height={g.strandHeight - 2}
          rx={3}
        />
      ))}
    </>
  );
}

/**
 * Restriction sites in a row: the enzyme's name above the strands, and a tick
 * through the top strand where it cuts it. Only the top-strand cut is drawn —
 * that is the position everyone counts from; the stagger of a sticky end is
 * in the tooltip, not on the sequence.
 */
function SiteMarks(props: {
  row: Row;
  m: Metrics;
  g: RowGeometry;
  sites: CutSite[];
  seqLen: number;
  onHover: (index: number | null) => void;
}) {
  const { row, m, g, sites, seqLen, onHover } = props;
  // Labels sit at the very top of the row; everything else is below whatever
  // is drawn above the strands (the labels themselves, and forward primers).
  const off = row.aboveHeight;
  const inRow = (b: number) => b >= row.start && b <= row.end;
  const x = (b: number) => boundaryX(m, b - row.start);
  const cutLines: ReactElement[] = [];
  // Every cut that falls in this row, labelled here or not.
  sites.forEach((site, k) => {
    site.cuts.forEach((cut, c) => {
      // A cut after the last base of a circular sequence is drawn at the end of the last row.
      const top = cut.top === 0 && row.end === seqLen && row.start > 0 ? seqLen : cut.top;
      if (!inRow(top)) return;
      cutLines.push(
        <path key={`${k}-${c}`} className="seq-site-cut" d={`M ${x(top)} ${off + row.sizes.padTop} V ${off + g.rulerY}`} />,
      );
    });
  });

  return (
    <>
      {cutLines}
      {row.siteMarks.map(({ index, lane }) => {
        const site = sites[index];
        const pos = cutPosition(site);
        const lx = x(pos);
        const y = (lane + 1) * row.sizes.siteLane - 2;
        const several = sites.filter((s) => s.group === site.group).length > 1;
        return (
          <g
            key={index}
            data-site={index}
            className={`seq-site${several ? "" : " unique"}`}
            onPointerEnter={() => onHover(index)}
            onPointerLeave={() => onHover(null)}
          >
            <line x1={lx} x2={lx} y1={y + 2} y2={row.aboveHeight + row.sizes.padTop} />
            <text x={lx + 2} y={y} style={{ fontSize: row.sizes.labelFont }}>
              {site.group.names[0]}
            </text>
          </g>
        );
      })}
    </>
  );
}

/** The recognition site of the hovered enzyme, shaded on both strands. */
function SiteHighlight({ site, row, m, g, seqLen }: { site: CutSite; row: Row; m: Metrics; g: RowGeometry; seqLen: number }) {
  const ranges =
    site.end > seqLen
      ? [
          [site.start, seqLen],
          [0, site.end - seqLen],
        ]
      : [[site.start, site.end]];
  return (
    <>
      {ranges.map(([s, e]) => {
        const a = Math.max(s, row.start);
        const b = Math.min(e, row.end);
        if (b <= a) return null;
        return (
          <rect
            key={s}
            className="seq-site-highlight"
            x={baseX(m, a - row.start)}
            y={row.sizes.padTop}
            width={baseX(m, b - 1 - row.start) + m.charWidth - baseX(m, a - row.start)}
            height={g.strandsBottom - row.sizes.padTop}
          />
        );
      })}
    </>
  );
}

/** The x range of a site and its cuts, in the row that carries its name. */
function siteExtent(site: CutSite, index: number, rows: Row[], metrics: Metrics): { left: number; right: number } | null {
  const row = rows.find((r) => r.siteMarks.some((mark) => mark.index === index));
  if (!row) return null;
  const edges = [site.start, site.end, ...cutsAt(site.group, site.start, site.strand).flatMap((c) => [c.top, c.bottom])];
  const m = rowMetrics(metrics, row);
  const x = (b: number) => boundaryX(m, Math.max(row.start, Math.min(b, row.end)) - row.start);
  return { left: x(Math.min(...edges)), right: x(Math.max(...edges)) };
}

/**
 * How the hovered enzyme cuts: down through the top strand, along between the
 * strands, and down through the bottom one. A cut that runs over the end of a
 * row, or across the origin, carries on in the row where it continues.
 */
function SiteCutLine(props: { site: CutSite; row: Row; m: Metrics; g: RowGeometry; seqLen: number; fontSize: number }) {
  const { site, row, m, g, seqLen, fontSize } = props;
  // From the top of the upper letters to the foot of the lower ones; the
  // line's square ends carry it just past them.
  const from = g.topBaseline - 0.72 * fontSize;
  const to = g.tracesTop > g.bottomTop ? g.bottomBaseline : g.rulerY;
  const inRow = (b: number) => b >= row.start && b <= row.end;
  const x = (b: number) => boundaryX(m, b - row.start);
  const parts: string[] = [];
  for (const cut of cutsAt(site.group, site.start, site.strand)) {
    for (const shift of [-seqLen, 0, seqLen]) {
      const top = cut.top + shift;
      const bottom = cut.bottom + shift;
      const a = Math.max(Math.min(top, bottom), row.start);
      const b = Math.min(Math.max(top, bottom), row.end);
      if (inRow(top)) parts.push(`M ${x(top)} ${from} V ${g.rulerY}`);
      if (b > a) parts.push(`M ${x(a)} ${g.rulerY} H ${x(b)}`);
      if (inRow(bottom)) parts.push(`M ${x(bottom)} ${g.rulerY} V ${to}`);
    }
  }
  return parts.length ? <path className="seq-site-cut-line" d={parts.join(" ")} /> : null;
}

/**
 * A primer drawn over the bases it covers: a coloured strip, pointed at the
 * 3′ end, carrying its own sequence letter by letter. The 5′ tail does not
 * anneal, so it steps away from the DNA and is drawn in grey, joined to the
 * rest by a slanted band. `y` is the baseline of the annealing letters.
 */
function PrimerMark(props: {
  piece: { index: number; start: number; end: number; lane: number };
  primer: Primer;
  /** Every base of the primer, placed over the sequence by the aligner. */
  placement: PrimerPlacement;
  row: Row;
  m: Metrics;
  seqLen: number;
  fontSize: number;
  y: number;
  active: boolean;
  onHover: (index: number | null) => void;
}) {
  const { piece, primer, placement, row, m, seqLen, fontSize, y, active, onHover } = props;
  const forward = primer.strand === "forward";
  const tailLength = primer.sequence.length - placement.annealBases;
  const stats = primerStats(primer.sequence, placement.annealBases);
  const mismatches = placement.bases.filter((b) => b.raised && !b.tail && !b.insert).length;

  /** This row's share of a stretch the primer covers, or null when it falls outside. */
  const inRow = (from: number, to: number): [number, number] | null => {
    for (const shift of [0, -seqLen, seqLen]) {
      const a = Math.max(from + shift, piece.start);
      const b = Math.min(to + shift, piece.end);
      if (a < b) return [a, b];
    }
    return null;
  };

  // The letters this row shows, in runs that share a level and run on along
  // the DNA. Insertions have no bases of their own to sit over, so each lot
  // keeps to itself and is drawn over the join it hangs from.
  const runs: { pos: number; text: string; raised: boolean; insert: boolean; next: number }[] = [];
  for (const base of placement.bases) {
    const here = inRow(base.pos, base.pos + 1);
    if (!here) continue;
    const pos = here[0];
    const last = runs[runs.length - 1];
    const joins = last && last.raised === base.raised && !last.insert && !base.insert && last.next === pos;
    if (joins) {
      last.text += base.base;
      last.next = pos + 1;
    } else if (last && base.insert && last.insert && last.pos === pos) {
      last.text += base.base;
    } else {
      runs.push({ pos, text: base.base, raised: base.raised, insert: base.insert, next: pos + 1 });
    }
  }
  if (!runs.length) return null;

  // Anything that does not pair sits one step further from the DNA than the rest.
  const step = forward ? -row.primerTailOffset : row.primerTailOffset;
  const top = (baseline: number) => baseline - fontSize * 0.92;
  const bottom = (baseline: number) => baseline + fontSize * 0.26;
  const boxes = runs.map((run) => {
    const width = run.text.length * m.charWidth;
    // An insertion is centred on the join; everything else starts at its base.
    const x = baseX(m, run.pos - row.start) - (run.insert ? width / 2 : 0);
    return { ...run, x, x1: x + width, baseline: run.raised ? y + step : y };
  });

  // The 3′ end gets the point, in the row that holds it.
  const threePrime = forward ? primer.end : primer.start;
  const pointHere = forward ? piece.end === threePrime || piece.end === threePrime - seqLen : piece.start === threePrime;
  const point = Math.min(m.charWidth * 0.9, fontSize * 0.55);

  const strip = (box: (typeof boxes)[number], last: boolean) => {
    const t = top(box.baseline);
    const b = bottom(box.baseline);
    const mid = (t + b) / 2;
    if (!last || !pointHere) return `M ${box.x} ${t} H ${box.x1} V ${b} H ${box.x} Z`;
    return forward
      ? `M ${box.x} ${t} H ${box.x1} L ${box.x1 + point} ${mid} L ${box.x1} ${b} H ${box.x} Z`
      : `M ${box.x1} ${t} H ${box.x} L ${box.x - point} ${mid} L ${box.x} ${b} H ${box.x1} Z`;
  };
  // The run that carries the point: the last one for a forward primer, the
  // first for a reverse one. The 3′ end always pairs, so it is never a raised run.
  const pointedIndex = forward ? boxes.length - 1 : 0;

  const left = boxes[0].x;
  const right = boxes[boxes.length - 1].x1;
  const nameBaseline = forward ? top(y + step) - 4 : bottom(y + step) + 11;
  const label = `${primer.name}${tailLength ? ` (+${tailLength} nt 5′)` : ""}`;

  return (
    <g
      data-primer={piece.index}
      className={`seq-primer${active ? " active" : ""}`}
      onPointerEnter={() => onHover(piece.index)}
      onPointerLeave={() => onHover(null)}
    >
      <title>
        {`${primer.name} · ${primer.sequence.length} nt${tailLength ? `, ${tailLength} nt 5′ tail` : ""} · ${forward ? "forward" : "reverse"}` +
          `${stats.tm != null ? ` · Tm ${stats.tm} °C` : ""} · ${formatBp(primer.start + 1)}..${formatBp(primer.end > seqLen ? primer.end - seqLen : primer.end)}` +
          `${mismatches ? ` · ${mismatches} mismatch${mismatches > 1 ? "es" : ""}` : ""}` +
          `${placement.gaps.length ? ` · ${placement.gaps.map((g) => formatBp(g.end - g.start)).join(", ")} bp skipped` : ""}`}
      </title>
      <rect
        className="seq-primer-hit"
        x={left - point - 2}
        y={Math.min(top(y), top(y + step)) - 12}
        width={right - left + 2 * point + 4}
        height={Math.abs(step) + fontSize + 24}
      />
      {/* The line across template the primer skips, joining the parts that anneal. */}
      {placement.gaps.map((gap, i) => {
        const here = inRow(gap.start, gap.end);
        if (!here) return null;
        const x0 = baseX(m, here[0] - row.start);
        const x1 = baseX(m, here[1] - row.start);
        const mid = (top(y) + bottom(y)) / 2;
        return <line key={`gap${i}`} className="seq-primer-gap" x1={x0} x2={x1} y1={mid} y2={mid} />;
      })}
      {/* The bend where a run steps away from the DNA, drawn under the strips. */}
      {boxes.map((box, i) => {
        const next = boxes[i + 1];
        if (!next || next.raised === box.raised || box.insert || next.insert) return null;
        const a = box.raised ? box : next;
        const t0 = top(box.baseline);
        const b0 = bottom(box.baseline);
        const t1 = top(next.baseline);
        const b1 = bottom(next.baseline);
        const x = box.x1;
        return (
          <path
            key={`bend${i}`}
            className="seq-primer-bend"
            d={`M ${x - m.charWidth * 0.6} ${t0} L ${x + m.charWidth * 0.6} ${t1} L ${x + m.charWidth * 0.6} ${b1} L ${x - m.charWidth * 0.6} ${b0} Z`}
            data-tail={a.raised}
          />
        );
      })}
      {boxes.map((box, i) => (
        <path
          key={`strip${i}`}
          className={`seq-primer-strip${box.raised ? " raised" : ""}`}
          d={strip(box, i === pointedIndex)}
        />
      ))}
      {boxes.map((box, i) => (
        <text
          key={`text${i}`}
          className={`seq-primer-bases${box.raised ? " raised" : ""}`}
          style={{ fontSize }}
          x={box.x}
          y={box.baseline}
          textLength={box.text.length * m.charWidth}
          lengthAdjust="spacing"
        >
          {box.text}
        </text>
      ))}
      <text
        className="seq-primer-label"
        style={{ fontSize: row.sizes.labelFont }}
        x={forward ? left : right}
        y={nameBaseline}
        textAnchor={forward ? "start" : "end"}
      >
        {label}
      </text>
    </g>
  );
}
