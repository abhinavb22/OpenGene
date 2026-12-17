// Small pieces for writing Markdown: tables that stay aligned, sequences in
// numbered blocks, and dates written the way a person would.
//
// What these produce is meant to be read as it is, in a text editor, as well
// as rendered. That rules out anything clever: no HTML beyond a <details>
// fold for the long sequences, and tables padded so the columns line up in
// the raw file.

const MONTHS = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
];

/** "16 December 2026, 09:12" — a date to read, not to parse. */
export function dateText(iso: string): string {
  const when = new Date(iso);
  if (Number.isNaN(when.getTime())) return iso;
  const day = when.getDate();
  const clock = `${String(when.getHours()).padStart(2, "0")}:${String(when.getMinutes()).padStart(2, "0")}`;
  return `${day} ${MONTHS[when.getMonth()]} ${when.getFullYear()}, ${clock}`;
}

export function thousands(n: number): string {
  return n.toLocaleString("en-US");
}

/** A cell's text, with anything that would break the table taken care of. */
export function cell(text: string | number): string {
  return String(text).replace(/\|/g, "\\|").replace(/\n+/g, " ").trim();
}

/**
 * A table whose columns line up in the raw file as well as when rendered,
 * since these files are meant to be read either way.
 */
export function table(headers: string[], rows: (string | number)[][]): string {
  const body = rows.map((row) => row.map(cell));
  const widths = headers.map((head, i) => Math.max(head.length, ...body.map((row) => (row[i] ?? "").length), 3));
  const line = (cells: string[]) => `| ${cells.map((c, i) => c.padEnd(widths[i])).join(" | ")} |`;
  return [line(headers), `| ${widths.map((w) => "-".repeat(w)).join(" | ")} |`, ...body.map(line)].join("\n");
}

/**
 * A sequence in blocks of ten, sixty to a line, numbered down the left —
 * how GenBank writes one, which is what people are used to reading.
 */
export function sequenceBlock(sequence: string, { perLine = 60, group = 10 } = {}): string {
  if (!sequence) return "```text\n(no bases)\n```";
  // Wide enough for the number on the last line, so the bases stay in line.
  const width = String(Math.floor((sequence.length - 1) / perLine) * perLine + 1).length;
  const lines: string[] = [];
  for (let at = 0; at < sequence.length; at += perLine) {
    const chunk = sequence.slice(at, at + perLine);
    const groups: string[] = [];
    for (let i = 0; i < chunk.length; i += group) groups.push(chunk.slice(i, i + group));
    lines.push(`${String(at + 1).padStart(width)} ${groups.join(" ")}`);
  }
  return ["```text", ...lines, "```"].join("\n");
}

/** A fold: long sequences are kept but stay out of the way. */
export function details(summary: string, body: string): string {
  return `<details>\n<summary>${summary}</summary>\n\n${body}\n\n</details>`;
}

/**
 * Joins the parts of a document with exactly one blank line between them,
 * whatever the parts end in. Blocks are built out of other blocks, so this
 * is called at every level and has to leave no extra space behind.
 */
export function joinBlocks(blocks: (string | null | undefined | false)[]): string {
  return blocks
    .filter((b): b is string => !!b)
    .map((b) => b.replace(/\s+$/, ""))
    .join("\n\n");
}

/** A whole file: blocks, and the newline a text file ends with. */
export function document(blocks: (string | null | undefined | false)[]): string {
  return `${joinBlocks(blocks)}\n`;
}
