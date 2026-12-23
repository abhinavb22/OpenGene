import { useEffect, useMemo, useState } from "react";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { receive, send, type FeaturesState } from "../bus";
import { featureArcs, featureColor, formatBp, visibleFeatures } from "../lib/seq";
import type { Feature } from "../types";

const inDesktopApp = "__TAURI_INTERNALS__" in window;

function describe(feature: Feature): string {
  for (const key of ["description", "product", "function", "note"]) {
    const value = feature.qualifiers.find((q) => q.key === key)?.value;
    if (value && value !== feature.label) return value;
  }
  return "";
}

/** The separate window listing every feature of the open file. */
export function FeaturesWindow() {
  const [state, setState] = useState<FeaturesState | null>(null);

  useEffect(() => {
    let stop = () => {};
    void receive("features-state", setState).then((unlisten) => {
      stop = unlisten;
      void send("features-window-ready", null);
    });
    return () => stop();
  }, []);

  useEffect(() => {
    const title = state?.fileName ? `Features — ${state.fileName}` : "Features";
    if (inDesktopApp) void getCurrentWindow().setTitle(title);
    else document.title = title;
  }, [state?.fileName]);

  useEffect(() => {
    document.querySelector(".features-table tr.selected")?.scrollIntoView({ block: "nearest" });
  }, [state?.selectedFeature]);

  const rows = useMemo(() => {
    if (!state) return [];
    const all = state.features;
    return visibleFeatures(all)
      .map((feature) => {
        const arcs = featureArcs(feature, state.seqLen);
        return {
          feature,
          index: all.indexOf(feature),
          start: arcs[0]?.start ?? 0,
          length: arcs.reduce((sum, a) => sum + (a.end - a.start), 0),
        };
      })
      .sort((a, b) => a.start - b.start);
  }, [state]);

  if (!state || !state.fileName) {
    return <div className="features-window empty-note">Open a file in the main window to see its features.</div>;
  }

  return (
    <div className="features-window">
      <header className="features-header">
        <strong>{rows.length} features</strong>
        <span className="muted">{state.fileName}</span>
        <span className="spacer" />
        <button type="button" className="button" onClick={() => void send("feature-edit", -1)}>
          Add Feature…
        </button>
      </header>
      <div className="features-scroll">
        <table className="features-table">
          <thead>
            <tr>
              <th>Name</th>
              <th>Type</th>
              <th className="num">Location</th>
              <th className="num">Length</th>
              <th>Strand</th>
              <th>Description</th>
              <th className="actions-head">Actions</th>
            </tr>
          </thead>
          <tbody>
            {rows.map(({ feature, index, length }) => {
              const spans = feature.location.spans;
              return (
                <tr
                  key={index}
                  className={index === state.selectedFeature ? "selected" : ""}
                  onClick={() => void send("feature-clicked", index)}
                  onDoubleClick={() => void send("feature-edit", index)}
                  title="Click to select it in the sequence; double-click to edit it"
                >
                  <td className="name">
                    <span className="swatch" style={{ background: featureColor(feature) }} />
                    {feature.label}
                  </td>
                  <td>{feature.kind}</td>
                  <td className="num" title={feature.location.raw}>
                    {spans.map((s) => `${formatBp(s.start + 1)}..${formatBp(s.end)}`).join(", ")}
                  </td>
                  <td className="num">{formatBp(length)} bp</td>
                  <td>{feature.strand === "forward" ? "→" : "←"}</td>
                  <td className="description" title={describe(feature)}>
                    {describe(feature)}
                  </td>
                  {/* The same three actions a double-click in the sequence view offers, in plain sight. */}
                  <td className="row-actions" onClick={(e) => e.stopPropagation()}>
                    <button type="button" className="link-button" title="Edit this feature" onClick={() => void send("feature-edit", index)}>
                      Edit
                    </button>
                    <button
                      type="button"
                      className="link-button"
                      title="Make a copy of this feature"
                      onClick={() => void send("feature-duplicate", index)}
                    >
                      Duplicate
                    </button>
                    <button
                      type="button"
                      className="link-button danger"
                      title="Delete this feature"
                      onClick={() => {
                        if (confirm(`Delete the feature “${feature.label}”?`)) void send("feature-delete", index);
                      }}
                    >
                      Delete
                    </button>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}
