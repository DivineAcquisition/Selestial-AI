/**
 * Results files a person downloads from Meta Ads Manager or Google Ads and uploads to Selestial, read as data: a
 * day, spend, impressions, clicks and the platform's own lead or conversion count per row. A file is untrusted:
 * nothing in it is followed or shown as an instruction, only numbers and dates are kept, and anything that isn't
 * one is reported as a problem instead of guessed.
 */

export type ResultCsvRow = { day: string; spendCents: number; impressions: number; clicks: number; platformLeads: number };
export type ResultCsv = { rows: ResultCsvRow[]; problems: string[]; read: number; campaigns: string[] };

export const CSV_LIMITS = { bytes: 512 * 1024, rows: 1000 } as const;

/** One CSV line into cells, with quotes and doubled quotes handled. */
export function csvCells(line: string): string[] {
  const out: string[] = [];
  let cell = "";
  let quoted = false;
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (quoted) {
      if (ch === '"' && line[i + 1] === '"') {
        cell += '"';
        i += 1;
      } else if (ch === '"') quoted = false;
      else cell += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === "," || ch === "\t") {
      out.push(cell.trim());
      cell = "";
    } else cell += ch;
  }
  out.push(cell.trim());
  return out;
}

/** Splits a file into lines, keeping line breaks inside quoted cells. */
export function csvLines(text: string): string[] {
  const lines: string[] = [];
  let line = "";
  let quoted = false;
  for (const ch of text.replace(/^﻿/, "")) {
    if (ch === '"') quoted = !quoted;
    if ((ch === "\n" || ch === "\r") && !quoted) {
      if (line.trim()) lines.push(line);
      line = "";
    } else line += ch;
  }
  if (line.trim()) lines.push(line);
  return lines;
}

const norm = (header: string) => header.toLowerCase().replace(/\(.*?\)/g, "").replace(/[^a-z]+/g, " ").trim();

/** Header names as Meta Ads Manager, Google Ads and plain spreadsheets write them. */
const COLUMNS: Record<keyof ResultCsvRow | "campaign", string[]> = {
  day: ["day", "date", "reporting starts", "reporting start", "start date"],
  spendCents: ["amount spent", "spend", "cost", "amount spent usd", "spent"],
  impressions: ["impressions", "impr", "impr."],
  clicks: ["link clicks", "clicks", "clicks all"],
  platformLeads: ["leads", "results", "conversions", "lead", "on facebook leads", "website leads", "all conv", "conv"],
  campaign: ["campaign", "campaign name", "campaign id"],
};

function columnIndex(headers: string[], names: string[]): number {
  for (const name of names) {
    const at = headers.indexOf(name);
    if (at >= 0) return at;
  }
  return -1;
}

/** YYYY-MM-DD from 2026-11-03, 11/3/2026 or 3.11.2026 is not guessed (ambiguous), only the first two forms. */
export function csvDay(value: string): string | null {
  const v = value.trim();
  let m = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(v);
  if (m) return valid(Number(m[1]), Number(m[2]), Number(m[3]));
  m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(v);
  if (m) return valid(Number(m[3]), Number(m[1]), Number(m[2]));
  return null;
}

function valid(y: number, mo: number, d: number): string | null {
  if (y < 2000 || y > 2100 || mo < 1 || mo > 12 || d < 1 || d > 31) return null;
  const date = new Date(Date.UTC(y, mo - 1, d));
  if (date.getUTCMonth() !== mo - 1) return null;
  return `${y}-${String(mo).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
}

/** A number as a platform writes it: "$1,234.50", "1 234", "--" (nothing) or "12.5%" (not a count, refused). */
export function csvNumber(value: string): number | null {
  const v = value.trim();
  if (v === "" || v === "--" || v === "-" || v === "—") return 0;
  if (v.includes("%")) return null;
  const cleaned = v.replace(/[$€£\s,]/g, "").replace(/^[A-Z]{3}/, "");
  if (!/^-?\d+(\.\d+)?$/.test(cleaned)) return null;
  const n = Number(cleaned);
  return Number.isFinite(n) && n >= 0 ? n : null;
}

/**
 * Reads a results file. The header row is the first line that names a day column (Google Ads exports put a title
 * and a date range above it). Totals rows are skipped. Rows for the same day are added up, which is how a file split
 * by ad or ad set becomes one campaign-day.
 */
export function parseResultsCsv(text: string): ResultCsv {
  const problems: string[] = [];
  if (text.length > CSV_LIMITS.bytes) return { rows: [], problems: [`The file is larger than ${CSV_LIMITS.bytes / 1024} KB. Export fewer days or columns.`], read: 0, campaigns: [] };
  const lines = csvLines(text);
  let headerAt = -1;
  let headers: string[] = [];
  for (let i = 0; i < Math.min(lines.length, 10); i += 1) {
    const cells = csvCells(lines[i]).map(norm);
    if (columnIndex(cells, COLUMNS.day) >= 0) {
      headerAt = i;
      headers = cells;
      break;
    }
  }
  if (headerAt < 0) return { rows: [], problems: ["No column for the day was found. The file needs a Day or Date column, one row per day."], read: 0, campaigns: [] };
  const at = {
    day: columnIndex(headers, COLUMNS.day),
    spend: columnIndex(headers, COLUMNS.spendCents),
    impressions: columnIndex(headers, COLUMNS.impressions),
    clicks: columnIndex(headers, COLUMNS.clicks),
    leads: columnIndex(headers, COLUMNS.platformLeads),
    campaign: columnIndex(headers, COLUMNS.campaign),
  };
  if (at.spend < 0) problems.push("No spend column was found (Amount spent or Cost), so spend is read as $0.");
  const byDay = new Map<string, ResultCsvRow>();
  const campaigns = new Set<string>();
  let read = 0;
  const body = lines.slice(headerAt + 1);
  if (body.length > CSV_LIMITS.rows) problems.push(`Only the first ${CSV_LIMITS.rows} rows were read.`);
  for (const [index, line] of body.slice(0, CSV_LIMITS.rows).entries()) {
    const cells = csvCells(line);
    const first = (cells[0] ?? "").toLowerCase();
    if (first.startsWith("total") || (cells[at.day] ?? "").toLowerCase().startsWith("total")) continue;
    const day = csvDay(cells[at.day] ?? "");
    if (!day) {
      if (problems.length < 20) problems.push(`Row ${index + headerAt + 2}: "${(cells[at.day] ?? "").slice(0, 20)}" isn't a date like 2026-11-03 or 11/3/2026. Skipped.`);
      continue;
    }
    const get = (column: number) => (column < 0 ? 0 : csvNumber(cells[column] ?? ""));
    const spend = get(at.spend);
    const impressions = get(at.impressions);
    const clicks = get(at.clicks);
    const leads = get(at.leads);
    if (spend === null || impressions === null || clicks === null || leads === null) {
      if (problems.length < 20) problems.push(`Row ${index + headerAt + 2}: a number couldn't be read. Skipped.`);
      continue;
    }
    if (at.campaign >= 0 && cells[at.campaign]) campaigns.add(cells[at.campaign].slice(0, 120));
    const held = byDay.get(day) ?? { day, spendCents: 0, impressions: 0, clicks: 0, platformLeads: 0 };
    held.spendCents += Math.round(spend * 100);
    held.impressions += Math.round(impressions);
    held.clicks += Math.round(clicks);
    held.platformLeads += Math.round(leads);
    byDay.set(day, held);
    read += 1;
  }
  return { rows: [...byDay.values()].sort((a, b) => a.day.localeCompare(b.day)), problems, read, campaigns: [...campaigns].slice(0, 20) };
}
