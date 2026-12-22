// The primer library as a tab-separated table, for ordering or sharing.

import { primerStats, primerTail } from "./primers";
import type { LibraryPrimer } from "./workspaceFile";

export const PRIMER_TSV_HEADER = [
  "Group name",
  "Primer name",
  "5' overhang",
  "Complementary seq",
  "Full seq",
  "Full Tm",
  "Partial Tm",
  "Created",
  "Target DNA",
];

/** "2026-12-21 21:15:03" in local time. */
function localTime(iso: string): string {
  const d = new Date(iso);
  if (isNaN(d.getTime())) return "";
  const two = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())} ${two(d.getHours())}:${two(d.getMinutes())}:${two(d.getSeconds())}`;
}

const clean = (text: string) => text.replace(/[\t\r\n]+/g, " ");

/** One row per primer: the group, name, overhang, annealing part, whole primer, Tms. */
/** With `groupOf` null, the table has no Group column. */
export function primersTsv(
  primers: LibraryPrimer[],
  groupOf: ((p: LibraryPrimer) => string | null) | null,
  made: (p: LibraryPrimer) => { created: string; target: string } | null = () => null,
): string {
  const rows = primers.map((p) => {
    const tail = primerTail(p);
    const st = primerStats(p.sequence, p.sequence.length - tail.length);
    const m = made(p);
    return [
      ...(groupOf ? [groupOf(p) ?? ""] : []),
      p.name,
      tail,
      p.sequence.slice(tail.length),
      p.sequence,
      st.tmWhole != null ? String(st.tmWhole) : "",
      st.tm != null ? String(st.tm) : "",
      m ? localTime(m.created) : "",
      m?.target ?? "",
    ].map(clean);
  });
  return [groupOf ? PRIMER_TSV_HEADER : PRIMER_TSV_HEADER.slice(1), ...rows].map((r) => r.join("\t")).join("\n") + "\n";
}
