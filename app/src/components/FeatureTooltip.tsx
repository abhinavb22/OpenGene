import type { Feature } from "../types";
import { featureArcs, featureColor, formatBp } from "../lib/seq";

/** Details shown next to the pointer when hovering a feature. */
export function FeatureTooltip({ feature, seqLen, x, y }: { feature: Feature; seqLen: number; x: number; y: number }) {
  const length = featureArcs(feature, seqLen).reduce((sum, a) => sum + (a.end - a.start), 0);
  const ranges = feature.location.spans.map((s) => `${formatBp(s.start + 1)}..${formatBp(s.end)}`).join(", ");
  const detail = ["description", "product", "function", "note"]
    .map((key) => feature.qualifiers.find((q) => q.key === key)?.value)
    .find((value) => value && value !== feature.label);
  return (
    <div className="tooltip" style={{ left: x + 14, top: y + 14 }}>
      <div className="tooltip-title">
        <span className="swatch" style={{ background: featureColor(feature) }} />
        {feature.label}
      </div>
      <div className="tooltip-meta">
        {feature.kind} · {ranges} · {formatBp(length)} bp · {feature.strand === "forward" ? "→ forward" : "← reverse"}
      </div>
      {detail && <div className="tooltip-detail">{detail}</div>}
    </div>
  );
}
