/**
 * Reading one Google spreadsheet the Owner picked, for a one-time, reviewed import (convex/googleSheets.ts).
 *
 * Access is per file: with the drive.file scope Google lets Selestial open only spreadsheets picked in Google's
 * chooser. A spreadsheet holds several worksheets (tabs); the Owner grants the file and then chooses which
 * worksheet to import. Only GET requests are made here: nothing is ever written to the spreadsheet.
 *
 * Sheets API v4: spreadsheets.get with a `fields` mask for the worksheet list, and spreadsheets.values.get with
 * FORMATTED_VALUE, so dates, money and phone numbers arrive as the person sees them in the sheet and are read
 * by the same rules as a CSV export.
 */
import { GoogleError, googleCall, type Fetch } from "./http";

const SHEETS = "https://sheets.googleapis.com/v4/spreadsheets";

/** Columns and rows Selestial reads from one worksheet, the same ceilings as an uploaded CSV (convex/migration.ts LIMITS). */
export const SHEET_LIMITS = { columns: 120, rows: 2000, previewRows: 8 } as const;

/** How many non-empty rows at the top are looked at for the column names. */
const HEADER_SEARCH_ROWS = 6;

export type Worksheet = { sheetId: number; title: string; rows: number; columns: number };
export type SpreadsheetMeta = { spreadsheetId: string; title: string; worksheets: Worksheet[] };

type SheetsMeta = {
  spreadsheetId?: string;
  properties?: { title?: string };
  sheets?: { properties?: { sheetId?: number; title?: string; index?: number; sheetType?: string; hidden?: boolean; gridProperties?: { rowCount?: number; columnCount?: number } } }[];
};

/** A spreadsheet id as Google writes it in a link. */
export function isSpreadsheetId(value: string): boolean {
  return /^[\w-]{20,200}$/.test(value);
}

/** The worksheets of a spreadsheet, in tab order. Chart sheets and hidden tabs aren't offered: they hold no rows to import. */
export async function spreadsheetMeta(token: string, spreadsheetId: string, fetcher?: Fetch): Promise<SpreadsheetMeta> {
  const fields = "spreadsheetId,properties.title,sheets.properties(sheetId,title,index,sheetType,hidden,gridProperties(rowCount,columnCount))";
  const body = await googleCall<SheetsMeta>(`${SHEETS}/${encodeURIComponent(spreadsheetId)}?fields=${encodeURIComponent(fields)}`, token, { fetcher });
  const worksheets = (body.sheets ?? [])
    .map((sheet) => sheet.properties ?? {})
    .filter((p) => (p.sheetType ?? "GRID") === "GRID" && !p.hidden && typeof p.sheetId === "number" && p.title)
    .sort((a, b) => (a.index ?? 0) - (b.index ?? 0))
    .map((p) => ({ sheetId: p.sheetId!, title: p.title!.slice(0, 120), rows: p.gridProperties?.rowCount ?? 0, columns: p.gridProperties?.columnCount ?? 0 }));
  return { spreadsheetId: body.spreadsheetId ?? spreadsheetId, title: (body.properties?.title ?? "Untitled spreadsheet").slice(0, 200), worksheets };
}

/** An A1 range for a whole worksheet by its title. A title is quoted, with any apostrophe doubled, as Google requires. */
export function worksheetRange(title: string, rows: number, columns: number = SHEET_LIMITS.columns): string {
  return `'${title.replace(/'/g, "''")}'!A1:${columnLetter(columns)}${rows}`;
}

/** 1 → A, 26 → Z, 27 → AA. */
export function columnLetter(n: number): string {
  let out = "";
  let left = Math.max(1, Math.floor(n));
  while (left > 0) {
    const rem = (left - 1) % 26;
    out = String.fromCharCode(65 + rem) + out;
    left = Math.floor((left - 1) / 26);
  }
  return out;
}

/**
 * The cells of a worksheet, as text, from the first row. `rows` caps how many rows are asked for (header
 * included), so a huge sheet is never pulled whole. Google leaves out trailing empty cells and rows.
 */
export async function worksheetValues(token: string, spreadsheetId: string, title: string, rows: number, fetcher?: Fetch): Promise<string[][]> {
  const range = worksheetRange(title, rows);
  const body = await googleCall<{ values?: unknown[][] }>(`${SHEETS}/${encodeURIComponent(spreadsheetId)}/values/${encodeURIComponent(range)}?majorDimension=ROWS&valueRenderOption=FORMATTED_VALUE&dateTimeRenderOption=FORMATTED_STRING`, token, { fetcher });
  return (body.values ?? []).map((row) => (Array.isArray(row) ? row.map((cell) => (cell === null || cell === undefined ? "" : String(cell))) : []));
}

/**
 * A worksheet's cells as a table the importer can read. The header is the first row as wide as the widest of the
 * first few rows, so a title or a note above the column names is skipped; every row is as wide as the header, and
 * empty rows are dropped. Null when there is no header row at all.
 */
export function toTable(values: string[][]): { header: string[]; rows: string[][] } | null {
  const trimmed = values.map((row) => row.map((cell) => cell.replace(/\u0000/g, "")));
  const filled = (row: string[]) => row.filter((cell) => cell.trim() !== "").length;
  const candidates = trimmed.map((row, index) => ({ index, filled: filled(row) })).filter((row) => row.filled > 0).slice(0, HEADER_SEARCH_ROWS);
  if (!candidates.length) return null;
  const widest = Math.max(...candidates.map((row) => row.filled));
  const start = candidates.find((row) => row.filled === widest)!.index;
  const headerRow = trimmed[start];
  let width = headerRow.length;
  while (width > 0 && headerRow[width - 1].trim() === "") width -= 1;
  if (width === 0) return null;
  const header = headerRow.slice(0, width).map((cell) => cell.trim());
  const rows = trimmed
    .slice(start + 1)
    .filter((row) => row.some((cell) => cell.trim() !== ""))
    .map((row) => header.map((_, i) => row[i] ?? ""));
  return { header, rows };
}

/** RFC 4180 CSV, so a worksheet goes through exactly the same reader, checks and limits as an uploaded export. */
export function tableToCsv(table: { header: string[]; rows: string[][] }): string {
  const cell = (value: string) => (/[",\r\n]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value);
  return [table.header, ...table.rows].map((row) => row.map(cell).join(",")).join("\r\n") + "\r\n";
}

/** What went wrong reading a spreadsheet, as the state the page shows and the step that fixes it. */
export function sheetProblem(error: unknown): { state: "access_removed" | "reconnect_required" | "failed"; words: string } {
  if (error instanceof GoogleError) {
    // Selestial's own Google project, not the Owner's file: the Sheets API has to be switched on there.
    if (error.kind === "forbidden" && /has not been used in project|is disabled|SERVICE_DISABLED|accessNotConfigured/i.test(error.message)) return { state: "failed", words: "Reading Google Sheets isn't switched on for Selestial yet. Selestial's team has been told; your spreadsheet and its access are fine." };
    if (error.kind === "auth") return { state: "reconnect_required", words: "Google authorization for Sheets has ended. Reconnect Google Sheets to continue." };
    if (error.kind === "not_found") return { state: "access_removed", words: "Selestial can't find this spreadsheet any more. It may have been deleted, moved to the trash, or unshared. Choose it again in Google's chooser, or choose another spreadsheet." };
    if (error.kind === "forbidden") return { state: "access_removed", words: "Selestial no longer has access to this spreadsheet. Choose it again in Google's chooser to give access back, or choose another spreadsheet." };
    if (error.kind === "invalid" && /range|parse/i.test(error.message)) return { state: "failed", words: "That worksheet couldn't be read. It may have been renamed or removed; refresh the list of worksheets and choose again." };
    if (error.kind === "rate_limited") return { state: "failed", words: "Google asked Selestial to slow down. Try again in a minute." };
  }
  return { state: "failed", words: "Google didn't answer. Try again in a moment." };
}
