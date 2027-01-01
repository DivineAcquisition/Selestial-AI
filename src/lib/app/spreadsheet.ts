/**
 * The spreadsheets people have, made into what the imports read. An Excel workbook becomes one CSV for each sheet, and a list
 * longer than one file may hold becomes several, each with the column names. It happens in the browser, before anything is
 * uploaded; every import then checks and reviews the rows as it always has.
 */
import { parseCsv } from "../../../convex/lib/csv";
import { isXlsx, OTHER_SPREADSHEET, OTHER_SPREADSHEET_WORDS, readWorkbook, toCsv, WorkbookError, type Sheet } from "../../../convex/lib/files/xlsx";
import { InputNotice } from "./request-error";

/** For a file input that takes a list of records. */
export const SPREADSHEET_ACCEPT = ".csv,.tsv,.txt,.xlsx,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

const filled = (rows: string[][]) => rows.filter((row) => row.some((cell) => cell.trim() !== ""));

async function sheetsOf(file: File): Promise<Sheet[]> {
  try {
    const sheets = readWorkbook(new Uint8Array(await file.arrayBuffer())).sheets.map((sheet) => ({ ...sheet, rows: filled(sheet.rows) })).filter((sheet) => sheet.rows.length > 0);
    if (!sheets.length) throw new InputNotice(`${file.name} has no filled-in cells.`);
    return sheets;
  } catch (error) {
    if (error instanceof WorkbookError) throw new InputNotice(`${file.name}: ${error.message}`);
    throw error;
  }
}

const refuseOther = (file: File) => {
  if (OTHER_SPREADSHEET.test(file.name)) throw new InputNotice(`${file.name}: ${OTHER_SPREADSHEET_WORDS}`);
};

/** One list as CSV text: the file itself, or a workbook's longest sheet (the others are usually notes and totals). */
export async function listText(file: File): Promise<string> {
  refuseOther(file);
  if (!isXlsx(file.name, file.type)) return file.text();
  const sheets = await sheetsOf(file);
  return toCsv(sheets.reduce((longest, sheet) => (sheet.rows.length > longest.rows.length ? sheet : longest)).rows);
}

/** The CSV files to upload for one chosen file, none with more than `rowsPerFile` rows under its column names. */
export async function importFiles(file: File, rowsPerFile: number): Promise<File[]> {
  refuseOther(file);
  const excel = isXlsx(file.name, file.type);
  const base = file.name.replace(/\.[^.]+$/, "");
  let tables: Sheet[];
  if (excel) {
    // A sheet with only a title or column names holds no records.
    const sheets = await sheetsOf(file);
    const records = sheets.filter((sheet) => sheet.rows.length > 1);
    tables = records.length ? records : sheets.slice(0, 1);
  } else tables = [{ name: base, rows: filled(parseCsv(await file.text())) }];
  // A file that already fits goes up exactly as it is.
  if (!excel && tables[0].rows.length - 1 <= rowsPerFile) return [file];
  return tables.flatMap(({ name, rows: [header, ...rows] }) => {
    const named = excel && tables.length > 1 ? `${base} - ${name}` : base;
    const parts = Math.max(1, Math.ceil(rows.length / rowsPerFile));
    return Array.from({ length: parts }, (_, i) => new File([toCsv([header, ...rows.slice(i * rowsPerFile, (i + 1) * rowsPerFile)])], `${named}${parts > 1 ? ` (${i + 1} of ${parts})` : ""}.csv`, { type: "text/csv" }));
  });
}

/** More than a chat reads from one file; the rest would only make the upload be refused. */
const CHAT_CHARS = 400_000;

/** A file for a message. A workbook goes as the words in its cells, each sheet under its name, and keeps its own name. */
export async function readableFile(file: File): Promise<File> {
  refuseOther(file);
  if (!isXlsx(file.name, file.type)) return file;
  const sheets = await sheetsOf(file);
  const words = sheets.map((sheet) => (sheets.length > 1 ? `Sheet: ${sheet.name}\n${toCsv(sheet.rows)}` : toCsv(sheet.rows))).join("\n\n");
  return new File([words.slice(0, CHAT_CHARS)], file.name, { type: "text/csv" });
}
