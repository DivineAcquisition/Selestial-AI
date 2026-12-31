/**
 * Reads an Excel workbook (.xlsx) the way a person sees it: each visible sheet as rows of text. One reader for Company
 * Knowledge, chat and every import, in the browser or on the server. Pure.
 *
 * Excel keeps a date as a count of days, a ZIP code as a number and 19.99 as 19.989999999999998: only the cell's format says
 * which is which. Read without it, "March 4, 2027" is 46450 and "02139" is 2139, so formats are read here.
 */
import { strFromU8, unzipSync } from "fflate";

export type Sheet = { name: string; rows: string[][] };
export type Workbook = { sheets: Sheet[]; /** Hidden sheets, which are not read. */ hidden: number; formulas: boolean };

export const XLSX_TYPE = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
export const isXlsx = (name: string, type = "") => type.split(";")[0].trim().toLowerCase() === XLSX_TYPE || /\.xlsx$/i.test(name);
/** Spreadsheets that can't be read here, and what to do instead. */
export const OTHER_SPREADSHEET = /\.(xls|xlsm|xlsb|numbers|ods)$/i;
export const OTHER_SPREADSHEET_WORDS = "That kind of spreadsheet can't be read. Save it as Excel (.xlsx) or CSV, then add it again.";

/** The most a workbook may unpack to: a guard against files built to expand without end. */
const MAX_UNPACKED_BYTES = 60 * 1024 * 1024;
const MAX_COLUMNS = 200;

export class WorkbookError extends Error {}

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };
const decode = (text: string) =>
  text.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (whole, code: string) => {
    if (code[0] !== "#") return ENTITIES[code.toLowerCase()] ?? whole;
    const n = /^#x/i.test(code) ? parseInt(code.slice(2), 16) : parseInt(code.slice(1), 10);
    return Number.isFinite(n) && n > 0 && n < 0x110000 ? String.fromCodePoint(n) : "";
  });

function unpack(bytes: Uint8Array): Record<string, string> {
  let total = 0;
  let tooBig = false;
  let files: Record<string, Uint8Array>;
  try {
    files = unzipSync(bytes, {
      filter: (file) => {
        if (!/^xl\/(workbook\.xml|_rels\/workbook\.xml\.rels|sharedStrings\.xml|styles\.xml|worksheets\/[^/]+\.xml)$/.test(file.name)) return false;
        total += file.originalSize;
        tooBig ||= total > MAX_UNPACKED_BYTES;
        return !tooBig;
      },
    });
  } catch {
    throw new WorkbookError("This Excel file couldn't be opened. It may be damaged or locked with a password. Save an unlocked copy and add it again.");
  }
  if (tooBig) throw new WorkbookError("This file unpacks to more than Selestial reads at once. Split it into smaller files.");
  // Some programs write every tag with a prefix (<x:row>). It means the same.
  return Object.fromEntries(Object.entries(files).map(([name, data]) => [name, strFromU8(data).replace(/<(\/?)x:/g, "<$1")]));
}

const attribute = (tag: string, name: string) => new RegExp(`\\b${name}="([^"]*)"`).exec(tag)?.[1];

function columnOf(ref: string): number {
  let n = 0;
  for (const letter of /^[A-Z]+/.exec(ref)?.[0] ?? "A") n = n * 26 + (letter.charCodeAt(0) - 64);
  return n - 1;
}

const textIn = (xml: string) => (xml.replace(/<rPh\b[\s\S]*?<\/rPh>/g, "").match(/<t(?:\s[^>]*)?>[\s\S]*?<\/t>/g) ?? []).map((tag) => decode(tag.replace(/<[^>]+>/g, ""))).join("");

/** What a number in this format is, when it isn't just a number. */
type Shown = "date" | { digits: number } | null;

/** Excel's own formats 14-22 and 45-47 are dates and times, and 27-36 and 50-58 are dates in East Asian versions. */
const builtInDate = (id: number) => (id >= 14 && id <= 22) || (id >= 27 && id <= 36) || (id >= 45 && id <= 47) || (id >= 50 && id <= 58);

function shownAs(code: string): Shown {
  // Words in quotes, escaped characters, and colors or languages in brackets say nothing about the kind of value. "[h]:mm" does.
  const bare = code.split(";")[0].replace(/"[^"]*"|\\.|_.|\*./g, "").replace(/\[(?!h+\]|m+\]|s+\])[^\]]*\]/gi, "");
  if (/^0{2,}$/.test(bare)) return { digits: bare.length };
  return /[ymdhs]/i.test(bare) && !/general/i.test(bare) ? "date" : null;
}

/** The format of each cell style, in the order cells name them. */
function formats(styles: string | undefined): Shown[] {
  if (!styles) return [];
  const own = new Map<number, Shown>();
  for (const tag of styles.match(/<numFmt\b[^>]*>/g) ?? []) own.set(Number(attribute(tag, "numFmtId")), shownAs(decode(attribute(tag, "formatCode") ?? "")));
  const cells = /<cellXfs\b[^>]*>([\s\S]*?)<\/cellXfs>/.exec(styles)?.[1] ?? "";
  return (cells.match(/<xf\b[^>]*>/g) ?? []).map((tag) => {
    const id = Number(attribute(tag, "numFmtId") ?? 0);
    return own.get(id) ?? (builtInDate(id) ? "date" : null);
  });
}

const two = (n: number) => String(n).padStart(2, "0");

/** A day count as "2027-03-04", with "14:30" when it has a time, or only the time when it has no day. */
export function excelDate(serial: number, from1904 = false): string {
  const at = new Date(Math.round(((from1904 ? serial + 1462 : serial) - 25569) * 86_400) * 1000);
  if (!Number.isFinite(serial) || serial < 0 || Number.isNaN(at.getTime()) || at.getUTCFullYear() > 9999) return String(serial);
  const time = `${two(at.getUTCHours())}:${two(at.getUTCMinutes())}`;
  if (serial < 1) return time;
  // The count has a February 29, 1900 that never was. Nothing a business keeps is that old.
  const day = `${at.getUTCFullYear()}-${two(at.getUTCMonth() + 1)}-${two(at.getUTCDate())}`;
  return time === "00:00" ? day : `${day} ${time}`;
}

function numberAs(raw: string, shown: Shown, from1904: boolean): string {
  const value = Number(raw);
  if (raw.trim() === "" || !Number.isFinite(value)) return decode(raw);
  if (shown === "date") return excelDate(value, from1904);
  // Fifteen digits are what Excel shows and keeps true; what follows is how computers store halves.
  const plain = Number.isInteger(value) && Math.abs(value) < 1e21 ? BigInt(value).toString() : String(Number(value.toPrecision(15)));
  return shown && Number.isInteger(value) && value >= 0 ? plain.padStart(shown.digits, "0") : plain;
}

export function readWorkbook(bytes: Uint8Array): Workbook {
  const files = unpack(bytes);
  const book = files["xl/workbook.xml"];
  if (!book) throw new WorkbookError("This isn't an Excel file Selestial can read. Save it as Excel (.xlsx) or CSV, then add it again.");
  const targets = new Map<string, string>();
  for (const tag of (files["xl/_rels/workbook.xml.rels"] ?? "").match(/<Relationship\b[^>]*>/g) ?? []) {
    const [id, target] = [attribute(tag, "Id"), attribute(tag, "Target")];
    if (id && target) targets.set(id, target.replace(/^\/?xl\//, "").replace(/^\//, ""));
  }
  const strings = (files["xl/sharedStrings.xml"] ?? "").match(/<si\b[^>]*\/>|<si\b[\s\S]*?<\/si>/g)?.map(textIn) ?? [];
  const styles = formats(files["xl/styles.xml"]);
  const from1904 = /<workbookPr\b[^>]*\bdate1904="(1|true)"/.test(book);
  const out: Workbook = { sheets: [], hidden: 0, formulas: false };
  for (const tag of book.match(/<sheet\b[^>]*>/g) ?? []) {
    if (/^(hidden|veryHidden)$/.test(attribute(tag, "state") ?? "")) {
      out.hidden += 1;
      continue;
    }
    const xml = files[`xl/${targets.get(attribute(tag, "r:id") ?? "") ?? ""}`];
    if (!xml) continue;
    out.formulas ||= /<f\b/.test(xml);
    const rows: string[][] = [];
    for (const row of xml.matchAll(/<row\b[^>]*\/>|<row\b[^>]*>([\s\S]*?)<\/row>/g)) {
      const cells: string[] = [];
      for (const cell of (row[1] ?? "").matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
        const ref = attribute(cell[1], "r");
        const index = ref ? columnOf(ref) : cells.length;
        if (index >= MAX_COLUMNS) continue;
        const kind = attribute(cell[1], "t") ?? "n";
        const content = cell[2] ?? "";
        const raw = /<v(?:\s[^>]*)?>([\s\S]*?)<\/v>/.exec(content)?.[1];
        let value = "";
        if (kind === "inlineStr") value = textIn(content);
        else if (raw === undefined || kind === "e") value = "";
        else if (kind === "s") value = strings[Number(raw)] ?? "";
        else if (kind === "b") value = raw === "1" ? "Yes" : raw === "0" ? "No" : "";
        else if (kind === "d") value = decode(raw).replace(/T00:00(:00(\.0+)?)?Z?$/, "").replace("T", " ");
        else if (kind === "str") value = decode(raw);
        else value = numberAs(raw, styles[Number(attribute(cell[1], "s") ?? -1)] ?? null, from1904);
        while (cells.length < index) cells.push("");
        cells[index] = value;
      }
      rows.push(cells);
    }
    out.sheets.push({ name: decode(attribute(tag, "name") ?? `Sheet ${out.sheets.length + 1}`), rows });
  }
  return out;
}

const cellText = (value: string) => (/[",;\n\r\t]|^\s|\s$/.test(value) ? `"${value.replace(/"/g, '""')}"` : value);

/** Rows as CSV, every row as wide as the widest, so a column is never lost to an empty cell. Blank rows are left out. */
export function toCsv(rows: readonly (readonly string[])[]): string {
  const filled = rows.filter((row) => row.some((cell) => cell.trim() !== ""));
  const width = filled.reduce((most, row) => Math.max(most, row.length), 0);
  return filled.map((row) => Array.from({ length: width }, (_, i) => cellText(row[i] ?? "")).join(",")).join("\n");
}
