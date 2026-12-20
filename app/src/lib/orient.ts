// Laying a plasmid out the way people draw it: numbered from the origin of
// replication, with the ori reading forwards. Pure functions; what is on by
// default lives in appSettings.ts.

import type { AppSettings } from "../appSettings";
import type { Feature, SeqRecord } from "../types";
import { featureArcs } from "./seq";
import { reverseComplementRecord, setOrigin } from "./transform";

/** Features called `ori`, however the file spells it. */
const ORI_LABEL = /^(ori|ori[-_ ]?v|oriv|ori[-_ ]?c|col e1|cole1|ori[-_ ]?1|origin.*)$/i;

/**
 * The plasmid's origin of replication, if it has one that is labelled. A
 * `rep_origin` feature counts whatever it is called; anything else has to be
 * called "ori" or "origin of replication".
 */
export function findOri(record: SeqRecord): { feature: Feature; index: number } | null {
  const candidates = record.features
    .map((feature, index) => ({ feature, index }))
    .filter(({ feature }) => {
      const label = (feature.label ?? "").trim();
      if (feature.kind === "rep_origin") return true;
      return ORI_LABEL.test(label) || /origin of replication/i.test(label);
    })
    .filter(({ feature }) => featureArcs(feature, record.sequence.length).length > 0);
  if (!candidates.length) return null;
  // A file can name more than one (a shuttle vector carries a yeast and a
  // bacterial ori). Pick by name, which re-orienting cannot change, so the
  // same ori wins every time the file is opened; position only breaks ties.
  const name = (f: Feature) => (f.label ?? "").trim().toLowerCase();
  return candidates.sort(
    (a, b) => name(a.feature).localeCompare(name(b.feature)) || start(a.feature) - start(b.feature),
  )[0];
}

function start(feature: Feature): number {
  return Math.min(...feature.location.spans.map((s) => s.start));
}

/** What orienting a record would do, for a message or a test. */
export interface Orientation {
  /** The plasmid was turned over so its ori reads forwards. */
  flipped: boolean;
  /** The base that became position 1, counted on the record as it came in. */
  movedTo: number | null;
  record: SeqRecord;
}

/**
 * A plasmid laid out from its ori. Anything without a circular topology, or
 * without an ori, comes back untouched — as does everything when both
 * settings are off.
 */
export function orientToOri(record: SeqRecord, settings: AppSettings): Orientation {
  const none: Orientation = { flipped: false, movedTo: null, record };
  if (record.topology !== "circular" || !record.sequence.length) return none;
  if (!settings.startAtOri && !settings.orientToOri) return none;
  const found = findOri(record);
  if (!found) return none;

  let out = record;
  let flipped = false;
  if (settings.orientToOri && found.feature.strand === "reverse") {
    out = reverseComplementRecord(out);
    flipped = true;
  }
  if (!settings.startAtOri) return { flipped, movedTo: null, record: out };

  // After a flip the ori has moved, so find it again on the record in hand.
  const ori = findOri(out);
  if (!ori) return { flipped, movedTo: null, record: out };
  const at = start(ori.feature);
  if (at === 0) return { flipped, movedTo: null, record: out };
  return { flipped, movedTo: at, record: setOrigin(out, at) };
}

/** A line for the status bar when a plasmid was moved about, or null. */
export function orientationNotice(name: string, result: Orientation): string | null {
  if (result.flipped && result.movedTo != null) return `${name} turned over and numbered from its ori`;
  if (result.flipped) return `${name} turned over so its ori reads forwards`;
  if (result.movedTo != null) return `${name} numbered from its ori`;
  return null;
}
