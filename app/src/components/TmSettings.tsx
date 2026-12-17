// Picking the Tm calculator: OpenGene's own, or NEB's, for a given product.

import { useEffect, useState } from "react";
import { useShallow } from "zustand/react/shallow";
import { useTmSettings } from "../tmSettings";
import { NEB_PRODUCTS, productLabel, type TmSettings as Settings } from "../lib/nebTm";

/** The settings as a plain object, for the hooks that take them. */
export function useTmOptions(): Settings {
  return useTmSettings(
    useShallow((s) => ({ method: s.method, product: s.product, conc: s.conc, monosalt: s.monosalt })),
  );
}

/** How a Tm shown next to these settings was worked out. */
export function tmSource(settings: Settings): string {
  if (settings.method === "builtin") return "OpenGene, nearest neighbour, 50 mM Na⁺";
  const salt = settings.product === "custom" ? `, ${settings.monosalt} mM Na⁺` : "";
  return `NEB, ${productLabel(settings.product)}, ${settings.conc} µM primer${salt}`;
}

/** A number the user types, which only reaches the settings when it is usable. */
function NumberField({
  label,
  unit,
  value,
  onChange,
}: {
  label: string;
  unit: string;
  value: number;
  onChange: (value: number) => void;
}) {
  const [text, setText] = useState(String(value));
  useEffect(() => setText(String(value)), [value]);
  return (
    <label className="field narrow">
      <span>{label}</span>
      <span className="with-unit">
        <input
          aria-label={label}
          inputMode="decimal"
          value={text}
          onChange={(e) => {
            setText(e.target.value);
            const next = Number(e.target.value);
            if (next > 0) onChange(next);
          }}
          onBlur={() => setText(String(value))}
        />
        {unit}
      </span>
    </label>
  );
}

/**
 * The calculator chooser, with the numbers NEB needs. Shown in the primer
 * dialog and under the primer list; both windows share the one setting.
 */
export function TmSettingsFields({ selectLabel = "Tm calculator" }: { selectLabel?: string } = {}) {
  const { method, product, conc, monosalt, setTm } = useTmSettings();
  return (
    <div className="tm-settings">
      <label className="field">
        <span>{selectLabel}</span>
        <select
          value={method === "builtin" ? "builtin" : product}
          onChange={(e) =>
            e.target.value === "builtin"
              ? setTm({ method: "builtin" })
              : setTm({ method: "neb", product: e.target.value })
          }
        >
          <option value="builtin">OpenGene (nearest neighbour, offline)</option>
          <optgroup label="NEB Tm Calculator">
            {NEB_PRODUCTS.map((p) => (
              <option key={p.code} value={p.code}>
                {productLabel(p.code)}
                {p.catalog !== "na" ? ` (${p.catalog})` : ""}
              </option>
            ))}
          </optgroup>
        </select>
      </label>
      {method === "neb" && <NumberField label="Primer" unit="µM" value={conc} onChange={(v) => setTm({ conc: v })} />}
      {method === "neb" && product === "custom" && (
        <NumberField label="Na⁺" unit="mM" value={monosalt} onChange={(v) => setTm({ monosalt: v })} />
      )}
    </div>
  );
}
