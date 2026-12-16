/**
 * Spreadsheets as data agents can look up (docs/knowledge/00-architecture.md › Sheets as data).
 *
 * A sheet is read as one line per row, each cell named by its column (`rowsToText` in ./extract.ts):
 *
 *   ## Sheet: Prices
 *   Columns: Service | Bedrooms | Price
 *   - Row 2: Service: Deep clean; Bedrooms: 3; Price: $240
 *
 * Plain text is cut into passages at blank lines, which would cut a sheet in the middle of a row and lose which
 * sheet it came from. Here a sheet is cut between rows only, and every passage repeats the entry's title, the
 * sheet's name and its columns, so a passage found by "deep clean 3 bedroom" reads complete on its own. A sheet
 * too long for one entry is split into numbered parts, each with its own columns line.
 */

const ROW = /^- Row \d+: /;
const COLUMNS = /^Columns: /;
const SHEET = /^#{1,3} /;

/** How long one passage may be: the same size as other passages, so a lookup costs no more to read. */
export const TABLE_PASSAGE = 1200;
/** How long one part of a sheet may be as an entry, well under the entry body limit so a person can still edit it. */
export const TABLE_PART = 40_000;
/** The most passages kept for one entry, as for any other entry. */
const MAX_PASSAGES = 200;

/** Whether text is rows read from a spreadsheet: a columns line and at least one row line. */
export function isTable(text: string): boolean {
  const lines = text.split("\n");
  return lines.some((line) => COLUMNS.test(line)) && lines.some((line) => ROW.test(line));
}

/**
 * Passages of a table entry: whole rows only, each passage headed by the title, the sheet it is from and its
 * columns. Lines that are not rows (a note above the table) become passages of their own, as plain text would.
 */
export function tableChunks(title: string, body: string, size = TABLE_PASSAGE): string[] {
  const out: string[] = [];
  let sheet = "";
  let columns = "";
  let rows: string[] = [];
  let loose: string[] = [];
  const head = () => [title.trim(), sheet && sheet.replace(SHEET, "") !== title.trim() ? sheet.replace(SHEET, "") : "", columns].filter(Boolean).join("\n");
  const flushRows = () => {
    if (rows.length) out.push(`${head()}\n${rows.join("\n")}`);
    rows = [];
  };
  const flushLoose = () => {
    const text = loose.join("\n").trim();
    if (text) for (let i = 0; i < text.length; i += size) out.push(`${title.trim()}\n\n${text.slice(i, i + size)}`);
    loose = [];
  };
  for (const raw of body.split("\n")) {
    const line = raw.trimEnd();
    if (!line.trim()) continue;
    if (SHEET.test(line)) {
      flushRows();
      flushLoose();
      sheet = line;
      columns = "";
      continue;
    }
    if (COLUMNS.test(line)) {
      flushRows();
      flushLoose();
      columns = line;
      continue;
    }
    if (ROW.test(line)) {
      flushLoose();
      const row = line.length > size ? `${line.slice(0, size - 1)}…` : line;
      if (rows.length && head().length + rows.join("\n").length + row.length + 2 > size) flushRows();
      rows.push(row);
      continue;
    }
    flushRows();
    loose.push(line);
  }
  flushRows();
  flushLoose();
  return out.slice(0, MAX_PASSAGES);
}

/**
 * A sheet too long for one entry, split between rows into parts of at most `max` characters. Each part keeps the
 * columns line. Parts are named "(part 2)", without the count, so the same part of the same sheet updates its own
 * entry when the sheet grows or shrinks. A sheet that fits is returned as it is.
 */
export function splitTable(section: { title: string; body: string }, max = TABLE_PART): { title: string; body: string }[] {
  if (section.body.length <= max || !isTable(section.body)) return [section];
  const lines = section.body.split("\n");
  const columns = lines.find((line) => COLUMNS.test(line)) ?? "";
  const lead = lines.slice(0, Math.max(0, lines.findIndex((line) => ROW.test(line)))).join("\n").trim();
  const parts: string[][] = [];
  let current: string[] = [];
  let length = 0;
  for (const line of lines) {
    if (!ROW.test(line)) continue;
    if (current.length && length + line.length + 1 > max - columns.length - 1) {
      parts.push(current);
      current = [];
      length = 0;
    }
    current.push(line);
    length += line.length + 1;
  }
  if (current.length) parts.push(current);
  if (parts.length <= 1) return [section];
  return parts.map((rows, i) => ({
    title: `${section.title} (part ${i + 1})`,
    body: [i === 0 ? lead || columns : columns, ...rows].join("\n"),
  }));
}
