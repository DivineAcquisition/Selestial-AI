/**
 * Turning a file into text Selestial can organize. Pure functions, so every format is tested without a
 * provider. Formats Selestial reads itself are free; PDFs and images are read by a model (lib/knowledge/model.ts)
 * and only after the person confirms the credits. Anything else is refused with the reason, never half-read.
 *
 * What each format keeps:
 *  - Text and Markdown: as written.
 *  - CSV and Excel (.xlsx): every row with its column names, and the sheet's name, so "48" is never read
 *    without knowing it was "Price" on the "Deep clean" sheet. Formulas give the value last saved in the file.
 *  - Word (.docx): headings, lists, paragraphs and tables. Comments, tracked deletions, headers, footers and
 *    pictures are not read, and the result says so.
 *  - Web pages: headings, paragraphs and lists; scripts, styles and navigation are dropped.
 */
import { Inflate, strFromU8, Unzlib, unzipSync } from "fflate";

import { parseCsv } from "../csv";
import type { ExtractionMethod } from "./schema";

/** The largest file anyone can add. */
export const MAX_SOURCE_BYTES = 15 * 1024 * 1024;
/** The largest image a model reads. */
export const MAX_IMAGE_BYTES = 5 * 1024 * 1024;
/** The most PDF pages read in one go. A longer file is split by the person. */
export const MAX_PDF_PAGES = 100;
/** The most text kept from one source. Longer text is cut, and the result says where. */
export const MAX_TEXT_CHARS = 400_000;
/** The most files read from one chosen Drive folder. */
export const MAX_FOLDER_FILES = 50;
/** The most rows read from one sheet or CSV. */
export const MAX_ROWS = 3_000;
/** The most a .docx or .xlsx may unpack to: a guard against files built to expand without end. */
const MAX_UNPACKED_BYTES = 60 * 1024 * 1024;

export type Detected =
  | { ok: true; method: ExtractionMethod; mimeType: string; byModel: boolean }
  | { ok: false; reason: string };

export type Extracted = {
  text: string;
  /** How many headed sections, sheets or pages the text has. */
  sections: number;
  pages?: number;
  warnings: string[];
};

const lower = (value: string) => value.trim().toLowerCase();
const extensionOf = (name: string) => {
  const match = /\.([a-z0-9]{1,8})$/i.exec(name.trim());
  return match ? match[1].toLowerCase() : "";
};

const UNSUPPORTED: Record<string, string> = {
  doc: "Older Word files (.doc) can't be read. Save it as .docx or PDF and add it again.",
  xls: "Older Excel files (.xls) can't be read. Save it as .xlsx or CSV and add it again.",
  ppt: "PowerPoint files can't be read yet. Save it as PDF and add it again.",
  pptx: "PowerPoint files can't be read yet. Save it as PDF and add it again.",
  key: "Keynote files can't be read. Export it as PDF and add it again.",
  pages: "Pages files can't be read. Export it as .docx or PDF and add it again.",
  numbers: "Numbers files can't be read. Export it as .xlsx or CSV and add it again.",
  rtf: "Rich text files (.rtf) can't be read. Save it as .docx or .txt and add it again.",
  odt: "OpenDocument files can't be read. Save it as .docx or PDF and add it again.",
  zip: "Zip files can't be read. Add the files inside it one at a time.",
  heic: "HEIC photos can't be read. Save it as JPEG or PNG and add it again.",
};

export const AUDIO_VIDEO = "Recordings are transcribed when they are uploaded under Teach Selestial › Voice notes and recordings. Download this one and upload it there.";

// ── Recordings (voice notes, training videos): transcribed by ElevenLabs after a go-ahead ──────────

const RECORDING_TYPES: Record<string, string> = { mp3: "audio/mpeg", m4a: "audio/mp4", wav: "audio/wav", aac: "audio/aac", ogg: "audio/ogg", oga: "audio/ogg", opus: "audio/ogg", flac: "audio/flac", webm: "video/webm", mp4: "video/mp4", m4v: "video/mp4", mov: "video/quicktime", avi: "video/x-msvideo", mkv: "video/x-matroska", "3gp": "video/3gpp", amr: "audio/amr" };
/** The largest recording anyone can add: a long training video. */
export const MAX_RECORDING_BYTES = 500 * 1024 * 1024;
/** The longest recording transcribed in one go: 3 hours. */
export const MAX_RECORDING_SECONDS = 3 * 60 * 60;
/** Charged per started 10 minutes of the recording (rate card 2026-12k, knowledge_transcription). */
export const minuteBlocks = (seconds: number) => Math.max(1, Math.ceil(Math.max(0, seconds) / 600));

/** The media type of an audio or video file, from its name or the type the browser gave. Null for anything else. */
export function recordingType(name: string, contentType: string | undefined): string | null {
  const type = lower(contentType ?? "");
  if (type.startsWith("audio/") || type.startsWith("video/")) return type.split(";")[0];
  return RECORDING_TYPES[extensionOf(name)] ?? null;
}

/** The magic bytes at the start of a file. */
function magic(head: Uint8Array): "pdf" | "jpeg" | "png" | "gif" | "webp" | "zip" | "ole" | "rtf" | null {
  const starts = (...bytes: number[]) => bytes.every((b, i) => head[i] === b);
  if (starts(0x25, 0x50, 0x44, 0x46)) return "pdf";
  if (starts(0xff, 0xd8, 0xff)) return "jpeg";
  if (starts(0x89, 0x50, 0x4e, 0x47)) return "png";
  if (starts(0x47, 0x49, 0x46, 0x38)) return "gif";
  if (starts(0x52, 0x49, 0x46, 0x46) && head[8] === 0x57 && head[9] === 0x45 && head[10] === 0x42 && head[11] === 0x50) return "webp";
  if (starts(0x50, 0x4b, 0x03, 0x04)) return "zip";
  if (starts(0xd0, 0xcf, 0x11, 0xe0)) return "ole";
  if (starts(0x7b, 0x5c, 0x72, 0x74, 0x66)) return "rtf";
  return null;
}

/** Whether bytes look like text: no NUL bytes in the first few kilobytes. */
function looksLikeText(head: Uint8Array): boolean {
  const n = Math.min(head.length, 8192);
  for (let i = 0; i < n; i += 1) if (head[i] === 0) return false;
  return true;
}

/**
 * What a file is, decided from its bytes first and its name second; the type a browser claims is only a hint.
 * `head` must be the whole file for .docx/.xlsx/.pptx to be told apart.
 */
export function detectFormat(name: string, contentType: string | undefined, bytes: Uint8Array): Detected {
  const ext = extensionOf(name);
  const type = lower(contentType ?? "");
  if (bytes.length === 0) return { ok: false, reason: "This file is empty." };
  if (recordingType(name, contentType) !== null) return { ok: false, reason: AUDIO_VIDEO };
  if (bytes.length > MAX_SOURCE_BYTES) return { ok: false, reason: "Files can be up to 15 MB. Split it into smaller files and add them separately." };
  const kind = magic(bytes);
  switch (kind) {
    case "pdf":
      return { ok: true, method: "pdf_model", mimeType: "application/pdf", byModel: true };
    case "jpeg":
    case "png":
    case "gif":
    case "webp":
      if (bytes.length > MAX_IMAGE_BYTES) return { ok: false, reason: "Images can be up to 5 MB. Save a smaller copy and add it again." };
      return { ok: true, method: "image_model", mimeType: `image/${kind}`, byModel: true };
    case "ole":
      return { ok: false, reason: UNSUPPORTED[ext] ?? "Older Office files can't be read. Save it as .docx, .xlsx or PDF and add it again." };
    case "rtf":
      return { ok: false, reason: UNSUPPORTED.rtf };
    case "zip": {
      const names = zipNames(bytes);
      if (names.has("word/document.xml")) return { ok: true, method: "docx", mimeType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document", byModel: false };
      if (names.has("xl/workbook.xml")) return { ok: true, method: "xlsx", mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", byModel: false };
      if ([...names].some((n) => n.startsWith("ppt/"))) return { ok: false, reason: UNSUPPORTED.pptx };
      return { ok: false, reason: UNSUPPORTED[ext] ?? UNSUPPORTED.zip };
    }
    default:
      break;
  }
  if (UNSUPPORTED[ext]) return { ok: false, reason: UNSUPPORTED[ext] };
  if (!looksLikeText(bytes)) return { ok: false, reason: "This kind of file can't be read. Supported files: PDF, Word (.docx), Excel (.xlsx), CSV, text, Markdown and images." };
  if (ext === "csv" || ext === "tsv" || type === "text/csv" || type === "text/tab-separated-values") return { ok: true, method: "csv", mimeType: "text/csv", byModel: false };
  if (ext === "md" || ext === "markdown" || type === "text/markdown") return { ok: true, method: "markdown", mimeType: "text/markdown", byModel: false };
  if (ext === "html" || ext === "htm" || type === "text/html") return { ok: true, method: "html", mimeType: "text/html", byModel: false };
  if (ext === "txt" || ext === "" || type.startsWith("text/")) return { ok: true, method: "text", mimeType: "text/plain", byModel: false };
  return { ok: false, reason: "This kind of file can't be read. Supported files: PDF, Word (.docx), Excel (.xlsx), CSV, text, Markdown and images." };
}

function zipNames(bytes: Uint8Array): Set<string> {
  const names = new Set<string>();
  try {
    unzipSync(bytes, {
      filter: (file) => {
        names.add(file.name);
        return false;
      },
    });
  } catch {
    // Not a readable zip; the caller treats it as unsupported.
  }
  return names;
}

/** Unpacks only the named files, refusing anything that would expand past the limit. */
function unpack(bytes: Uint8Array, wanted: (name: string) => boolean): Record<string, string> {
  let total = 0;
  let tooBig = false;
  const files = unzipSync(bytes, {
    filter: (file) => {
      if (!wanted(file.name)) return false;
      total += file.originalSize;
      if (total > MAX_UNPACKED_BYTES) {
        tooBig = true;
        return false;
      }
      return true;
    },
  });
  if (tooBig) throw new ExtractError("This file unpacks to more than Selestial reads at once. Split it into smaller files.");
  const out: Record<string, string> = {};
  for (const [name, data] of Object.entries(files)) out[name] = strFromU8(data);
  return out;
}

export class ExtractError extends Error {}

// ── Text helpers ───────────────────────────────────────────────────────────────────────────────

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", ndash: "–", mdash: "—", rsquo: "’", lsquo: "‘", rdquo: "”", ldquo: "“", hellip: "…", bull: "•", copy: "©", reg: "®", trade: "™" };

export function decodeEntities(text: string): string {
  return text.replace(/&(#x[0-9a-f]+|#[0-9]+|[a-z]+);/gi, (whole, code: string) => {
    if (code[0] === "#") {
      const n = code[1] === "x" || code[1] === "X" ? parseInt(code.slice(2), 16) : parseInt(code.slice(1), 10);
      return Number.isFinite(n) && n > 0 && n < 0x110000 ? String.fromCodePoint(n) : "";
    }
    return ENTITIES[code.toLowerCase()] ?? whole;
  });
}

function decodeUtf8(bytes: Uint8Array, warnings: string[]): string {
  const text = new TextDecoder("utf-8").decode(bytes).replace(/^﻿/, "");
  const bad = (text.match(/�/g) ?? []).length;
  if (bad > 0) warnings.push(`${bad} character${bad === 1 ? "" : "s"} couldn't be read and were replaced. Check accented letters and symbols.`);
  return text;
}

function tidy(text: string): string {
  return text
    .replace(/\r\n?/g, "\n")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

function cap(text: string, warnings: string[]): string {
  if (text.length <= MAX_TEXT_CHARS) return text;
  warnings.push(`Only the first ${MAX_TEXT_CHARS.toLocaleString("en-US")} characters were read. Split the file to read the rest.`);
  return text.slice(0, MAX_TEXT_CHARS);
}

const headingCount = (text: string) => (text.match(/^#{1,6} /gm) ?? []).length;

// ── Tables: rows with their column names ──────────────────────────────────────────────────────

/** Writes a table as one line per row, each value with its column's name. */
export function rowsToText(rows: string[][], options: { title?: string; firstRow?: number } = {}): { text: string; rows: number; truncated: boolean } {
  const filled = rows.filter((row) => row.some((cell) => cell.trim() !== ""));
  if (!filled.length) return { text: "", rows: 0, truncated: false };
  const header = filled[0].map((cell, i) => cell.trim() || `Column ${i + 1}`);
  const body = filled.slice(1);
  const lines: string[] = [];
  if (options.title) lines.push(`## ${options.title}`);
  lines.push(`Columns: ${header.join(" | ")}`);
  const shown = body.slice(0, MAX_ROWS);
  shown.forEach((row, index) => {
    const parts = row.map((cell, i) => (cell.trim() ? `${header[i] ?? `Column ${i + 1}`}: ${cell.trim()}` : "")).filter(Boolean);
    if (parts.length) lines.push(`- Row ${index + (options.firstRow ?? 2)}: ${parts.join("; ")}`);
  });
  return { text: lines.join("\n"), rows: shown.length, truncated: body.length > MAX_ROWS };
}

// ── Word (.docx) ───────────────────────────────────────────────────────────────────────────────

function runText(xml: string): string {
  let out = "";
  // Deleted text in tracked changes is skipped; inserted text is kept.
  const cleaned = xml.replace(/<w:del\b[\s\S]*?<\/w:del>/g, "").replace(/<w:instrText\b[\s\S]*?<\/w:instrText>/g, "");
  const re = /<w:t(?:\s[^>]*)?>([\s\S]*?)<\/w:t>|<w:tab\/>|<w:br(?:\s[^>]*)?\/>|<w:cr\/>/g;
  for (let m = re.exec(cleaned); m; m = re.exec(cleaned)) {
    if (m[1] !== undefined) out += decodeEntities(m[1]);
    else if (m[0].startsWith("<w:tab")) out += "\t";
    else out += "\n";
  }
  return out;
}

function paragraph(xml: string): string {
  const text = runText(xml).trim();
  if (!text) return "";
  const style = /<w:pStyle\s+w:val="([^"]+)"/.exec(xml)?.[1] ?? "";
  const heading = /^(?:Heading|heading)\s*([1-6])$/.exec(style) ?? /^Heading([1-6])$/.exec(style);
  if (style === "Title") return `# ${text}`;
  if (heading) return `${"#".repeat(Math.min(6, Number(heading[1]) + 1))} ${text}`;
  if (/<w:numPr>/.test(xml) || /^List/.test(style)) {
    const level = Number(/<w:ilvl\s+w:val="(\d+)"/.exec(xml)?.[1] ?? 0);
    return `${"  ".repeat(Math.min(level, 4))}- ${text}`;
  }
  return text;
}

function table(xml: string): string {
  const rows: string[][] = [];
  const rowRe = /<w:tr\b[\s\S]*?<\/w:tr>/g;
  for (let r = rowRe.exec(xml); r; r = rowRe.exec(xml)) {
    const cells: string[] = [];
    const cellRe = /<w:tc\b[\s\S]*?<\/w:tc>/g;
    for (let c = cellRe.exec(r[0]); c; c = cellRe.exec(r[0])) {
      const paras = c[0].match(/<w:p\b[\s\S]*?<\/w:p>/g) ?? [];
      cells.push(paras.map((p) => runText(p).trim()).filter(Boolean).join(" ").replace(/\s+/g, " "));
    }
    rows.push(cells);
  }
  return rowsToText(rows).text;
}

export function extractDocx(bytes: Uint8Array): Extracted {
  const warnings: string[] = [];
  const names = zipNames(bytes);
  const files = unpack(bytes, (name) => name === "word/document.xml");
  const xml = files["word/document.xml"];
  if (!xml) throw new ExtractError("This Word file has no text Selestial can read.");
  const body = /<w:body>([\s\S]*)<\/w:body>/.exec(xml)?.[1] ?? xml;
  const blocks: string[] = [];
  const re = /<w:tbl>[\s\S]*?<\/w:tbl>|<w:p\b[^>]*\/>|<w:p\b[\s\S]*?<\/w:p>/g;
  let nested = false;
  for (let m = re.exec(body); m; m = re.exec(body)) {
    if (m[0].startsWith("<w:tbl>")) {
      if ((m[0].match(/<w:tbl>/g) ?? []).length > 1) nested = true;
      const text = table(m[0]);
      if (text) blocks.push(text);
    } else {
      const text = paragraph(m[0]);
      if (text) blocks.push(text);
    }
  }
  if (nested) warnings.push("A table inside another table may not read in order. Check the tables in the draft.");
  if (names.has("word/comments.xml")) warnings.push("Comments in the file were not read.");
  if ([...names].some((n) => /^word\/(header|footer)\d*\.xml$/.test(n))) warnings.push("Page headers and footers were not read.");
  if ([...names].some((n) => n.startsWith("word/media/"))) warnings.push("Pictures in the file were not read. If a picture holds instructions, type them in.");
  if (/<w:ins\b/.test(xml) || /<w:del\b/.test(xml)) warnings.push("The file has tracked changes. Selestial read it as if they were accepted.");
  const text = cap(tidy(blocks.join("\n\n")), warnings);
  if (!text) throw new ExtractError("This Word file has no text Selestial can read. If it's scanned, save it as PDF and add it again.");
  return { text, sections: Math.max(1, headingCount(text)), warnings };
}

// ── Excel (.xlsx) ──────────────────────────────────────────────────────────────────────────────

function columnIndex(ref: string): number {
  const letters = /^[A-Z]+/.exec(ref)?.[0] ?? "A";
  let n = 0;
  for (const ch of letters) n = n * 26 + (ch.charCodeAt(0) - 64);
  return n - 1;
}

function sharedStrings(xml: string | undefined): string[] {
  if (!xml) return [];
  const out: string[] = [];
  const re = /<si\b[\s\S]*?<\/si>/g;
  for (let m = re.exec(xml); m; m = re.exec(xml)) {
    const parts = m[0].replace(/<rPh\b[\s\S]*?<\/rPh>/g, "").match(/<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/g) ?? [];
    out.push(parts.map((t) => decodeEntities(t.replace(/^<t(?:\s[^>]*)?>/, "").replace(/<\/t>$/, ""))).join(""));
  }
  return out;
}

export function extractXlsx(bytes: Uint8Array): Extracted {
  const warnings: string[] = [];
  const files = unpack(bytes, (name) => name === "xl/workbook.xml" || name === "xl/_rels/workbook.xml.rels" || name === "xl/sharedStrings.xml" || /^xl\/worksheets\/[^/]+\.xml$/.test(name));
  const workbook = files["xl/workbook.xml"];
  if (!workbook) throw new ExtractError("This Excel file has no sheets Selestial can read.");
  const rels = new Map<string, string>();
  const relRe = /<Relationship\b[^>]*>/g;
  const relsXml = files["xl/_rels/workbook.xml.rels"] ?? "";
  for (let m = relRe.exec(relsXml); m; m = relRe.exec(relsXml)) {
    const id = /\bId="([^"]+)"/.exec(m[0])?.[1];
    const target = /\bTarget="([^"]+)"/.exec(m[0])?.[1];
    if (id && target) rels.set(id, target.replace(/^\/?xl\//, "").replace(/^\//, ""));
  }
  const strings = sharedStrings(files["xl/sharedStrings.xml"]);
  const sections: string[] = [];
  let sheets = 0;
  let hidden = 0;
  let formulas = false;
  const sheetRe = /<sheet\b[^>]*>/g;
  for (let m = sheetRe.exec(workbook); m; m = sheetRe.exec(workbook)) {
    const name = decodeEntities(/\bname="([^"]*)"/.exec(m[0])?.[1] ?? `Sheet ${sheets + 1}`);
    if (/\bstate="(hidden|veryHidden)"/.test(m[0])) {
      hidden += 1;
      continue;
    }
    const rid = /\br:id="([^"]+)"/.exec(m[0])?.[1] ?? "";
    const target = rels.get(rid);
    const xml = target ? files[`xl/${target}`] : undefined;
    if (!xml) continue;
    if (/<f\b/.test(xml)) formulas = true;
    const rows: string[][] = [];
    const rowRe = /<row\b[^>]*>([\s\S]*?)<\/row>|<row\b[^>]*\/>/g;
    for (let r = rowRe.exec(xml); r; r = rowRe.exec(xml)) {
      const cells: string[] = [];
      const cellRe = /<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g;
      const inner = r[1] ?? "";
      for (let c = cellRe.exec(inner); c; c = cellRe.exec(inner)) {
        const attrs = c[1];
        const ref = /\br="([A-Z]+\d+)"/.exec(attrs)?.[1];
        const type = /\bt="([^"]+)"/.exec(attrs)?.[1] ?? "n";
        const content = c[2] ?? "";
        const raw = /<v>([\s\S]*?)<\/v>/.exec(content)?.[1];
        let value = "";
        if (type === "s" && raw !== undefined) value = strings[Number(raw)] ?? "";
        else if (type === "inlineStr") value = decodeEntities((content.match(/<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/g) ?? []).map((t) => t.replace(/<[^>]+>/g, "")).join(""));
        else if (type === "b") value = raw === "1" ? "Yes" : raw === "0" ? "No" : "";
        else if (type === "e") value = "";
        else if (raw !== undefined) value = decodeEntities(raw);
        const index = ref ? columnIndex(ref) : cells.length;
        if (index > 200) continue;
        while (cells.length < index) cells.push("");
        cells[index] = value;
      }
      rows.push(cells);
    }
    const table = rowsToText(rows, { title: `Sheet: ${name}` });
    if (table.truncated) warnings.push(`Only the first ${MAX_ROWS.toLocaleString("en-US")} rows of "${name}" were read.`);
    if (table.text) {
      sections.push(table.text);
      sheets += 1;
    }
  }
  if (hidden) warnings.push(`${hidden} hidden sheet${hidden === 1 ? " was" : "s were"} not read.`);
  if (formulas) warnings.push("Formulas were read as the values last saved in the file.");
  if (/\bs="\d+"/.test(Object.values(files).join("")) && sections.some((s) => /date/i.test(s))) warnings.push("Dates may appear as numbers. Check any dates in the draft.");
  const text = cap(tidy(sections.join("\n\n")), warnings);
  if (!text) throw new ExtractError("This Excel file has no filled-in cells Selestial can read.");
  return { text, sections: Math.max(1, sheets), warnings };
}

// ── CSV, text, Markdown, HTML ──────────────────────────────────────────────────────────────────

export function extractCsv(bytes: Uint8Array, title?: string): Extracted {
  const warnings: string[] = [];
  const rows = parseCsv(decodeUtf8(bytes, warnings));
  const table = rowsToText(rows, { title });
  if (table.truncated) warnings.push(`Only the first ${MAX_ROWS.toLocaleString("en-US")} rows were read.`);
  if (!table.text) throw new ExtractError("This CSV has no rows Selestial can read.");
  return { text: cap(table.text, warnings), sections: 1, warnings };
}

export function extractPlain(bytes: Uint8Array): Extracted {
  const warnings: string[] = [];
  const text = cap(tidy(decodeUtf8(bytes, warnings)), warnings);
  if (!text) throw new ExtractError("This file has no text.");
  return { text, sections: Math.max(1, headingCount(text)), warnings };
}

/** Headings, paragraphs and lists from a page; everything that runs or decorates is dropped. */
export function htmlToText(html: string): { text: string; title: string | null } {
  const title = /<title\b[^>]*>([\s\S]*?)<\/title>/i.exec(html)?.[1];
  const main = /<main\b[^>]*>([\s\S]*?)<\/main>/i.exec(html)?.[1] ?? /<article\b[^>]*>([\s\S]*?)<\/article>/i.exec(html)?.[1] ?? /<body\b[^>]*>([\s\S]*?)<\/body>/i.exec(html)?.[1] ?? html;
  const text = main
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(/<(script|style|noscript|template|svg|iframe|form|nav|header|footer|aside|button|select)\b[\s\S]*?<\/\1>/gi, "")
    .replace(/<h([1-6])\b[^>]*>([\s\S]*?)<\/h\1>/gi, (_w, level: string, inner: string) => `\n\n${"#".repeat(Number(level))} ${inner.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim()}\n\n`)
    .replace(/<li\b[^>]*>/gi, "\n- ")
    .replace(/<(br|hr)\b[^>]*>/gi, "\n")
    .replace(/<\/(p|div|section|li|ul|ol|tr|table|blockquote|dd|dt)>/gi, "\n")
    .replace(/<\/(td|th)>/gi, " | ")
    .replace(/<[^>]+>/g, " ");
  const lines = decodeEntities(text)
    .split("\n")
    .map((line) => line.replace(/[ \t ]+/g, " ").trim())
    .filter((line, i, all) => line !== "" || (all[i - 1] ?? "") !== "");
  return { text: tidy(lines.join("\n")), title: title ? decodeEntities(title.replace(/\s+/g, " ").trim()) || null : null };
}

export function extractHtml(bytes: Uint8Array): Extracted {
  const warnings: string[] = [];
  const { text } = htmlToText(decodeUtf8(bytes, warnings));
  const capped = cap(text, warnings);
  if (!capped) throw new ExtractError("This page has no readable text.");
  return { text: capped, sections: Math.max(1, headingCount(capped)), warnings };
}

/** Reads a file Selestial can read itself. PDFs and images go to the model instead. */
export function extractLocal(method: ExtractionMethod, bytes: Uint8Array, title?: string): Extracted {
  switch (method) {
    case "docx":
      return extractDocx(bytes);
    case "xlsx":
    case "google_sheet":
      return extractXlsx(bytes);
    case "csv":
      return extractCsv(bytes, title);
    case "html":
      return extractHtml(bytes);
    case "text":
    case "markdown":
    case "google_doc":
    case "google_slides":
      return extractPlain(bytes);
    default:
      throw new ExtractError("This file is read by Selestial's document reader, not here.");
  }
}

// ── PDF pages ──────────────────────────────────────────────────────────────────────────────────

/**
 * How much compressed object data is unpacked to count pages, in all. Each stream is counted and let go before the
 * next, so this plus the file itself stays well inside an action's memory. A larger PDF is held at the maximum.
 */
const OBJECT_STREAM_BUDGET = 6 * 1024 * 1024;

function latin1(bytes: Uint8Array): string {
  // Latin-1 keeps one character per byte, so the structure can be searched as text.
  let text = "";
  const step = 1 << 15;
  for (let i = 0; i < bytes.length; i += step) text += String.fromCharCode(...bytes.subarray(i, Math.min(bytes.length, i + step)));
  return text;
}

/** Unpacks one zlib or raw deflate stream, giving up as soon as it would pass `limit` bytes (a zip bomb). */
function boundedInflate(data: Uint8Array, limit: number): Uint8Array | null {
  const attempt = (zlib: boolean): Uint8Array | null => {
    const chunks: Uint8Array[] = [];
    let size = 0;
    let over = false;
    const ondata = (chunk: Uint8Array) => {
      size += chunk.length;
      if (size > limit) over = true;
      else chunks.push(chunk);
    };
    const stream = zlib ? new Unzlib(ondata) : new Inflate(ondata);
    try {
      for (let i = 0; i < data.length && !over; i += 65_536) stream.push(data.subarray(i, Math.min(data.length, i + 65_536)), i + 65_536 >= data.length);
    } catch {
      return null;
    }
    if (over) return null;
    const out = new Uint8Array(size);
    let at = 0;
    for (const chunk of chunks) {
      out.set(chunk, at);
      at += chunk.length;
    }
    return out;
  };
  return attempt(true) ?? attempt(false);
}

/** A name spelled with # escapes (/P#61ge is /Page) could hide pages from the count. */
const ESCAPED_NAME = /\/[A-Za-z]*#[0-9A-Fa-f]{2}/;

/** The page tree's largest /Count and the page objects in one piece of PDF structure. */
function tally(text: string): { count: number; objects: number } {
  let count = 0;
  const countRe = /\/Type\s*\/Pages\b[^>]*?\/Count\s+(\d+)|\/Count\s+(\d+)[^>]*?\/Type\s*\/Pages\b/g;
  for (let m = countRe.exec(text); m; m = countRe.exec(text)) count = Math.max(count, Number(m[1] ?? m[2]));
  return { count, objects: (text.match(/\/Type\s*\/Page(?![s\w])/g) ?? []).length };
}

/**
 * The page counts inside a PDF's compressed object streams (PDF 1.5+ keeps page objects there), each stream
 * unpacked, counted and let go. Null when one can't be unpacked (another filter, damaged, or too large) or uses
 * escaped names: the pages could be hidden there, so the count can't be trusted.
 */
function objectStreams(text: string, bytes: Uint8Array): { count: number; objects: number } | null {
  const total = { count: 0, objects: 0 };
  let budget = OBJECT_STREAM_BUDGET;
  let unpacked = 0;
  const re = /<<((?:(?!>>)[\s\S])*?\/Type\s*\/ObjStm(?:(?!>>)[\s\S])*?)>>\s*stream\r?\n/g;
  for (let m = re.exec(text); m; m = re.exec(text)) {
    const dict = m[1];
    const start = m.index + m[0].length;
    const marked = text.indexOf("endstream", start);
    if (marked < 0) return null;
    // The stream's own /Length when it is a plain number (not "12 0 R", a reference); otherwise up to
    // "endstream", less the line break.
    const length = /\/Length\s+(\d+)\b(?!\s+\d+\s+R)/.exec(dict);
    let end = length ? Math.min(marked, start + Number(length[1])) : marked;
    while (!length && end > start && (bytes[end - 1] === 10 || bytes[end - 1] === 13)) end -= 1;
    if (!/\/Filter\s*\/FlateDecode\b/.test(dict) || /\/DecodeParms/.test(dict)) return null;
    unpacked += 1;
    const inflated = boundedInflate(bytes.subarray(start, end), budget);
    if (!inflated) return null;
    budget -= inflated.length;
    const inner = latin1(inflated);
    if (ESCAPED_NAME.test(inner)) return null;
    const found = tally(inner);
    total.count = Math.max(total.count, found.count);
    total.objects += found.objects;
  }
  // Every object stream must have been unpacked, or pages could hide in one this didn't recognise.
  return unpacked === (text.match(/\/Type\s*\/ObjStm\b/g) ?? []).length ? total : null;
}

/**
 * How many pages a PDF has, from its page tree, without rendering it: the larger of the page tree's own count
 * and the page objects found, including those in compressed object streams. Null when it can't be told (names
 * written with # escapes, or an object stream that can't be unpacked): the go-ahead then holds the maximum,
 * and the reader charges for the pages it reads.
 */
export function pdfPageCount(bytes: Uint8Array): number | null {
  const text = latin1(bytes);
  if (ESCAPED_NAME.test(text)) return null;
  const packed = /\/Type\s*\/ObjStm\b/.test(text) ? objectStreams(text, bytes) : { count: 0, objects: 0 };
  if (packed === null) return null;
  const plain = tally(text);
  const pages = Math.max(plain.count, packed.count, plain.objects + packed.objects);
  return pages > 0 ? pages : null;
}

/** Credits for model reading: 1 for each started block of 10 pages; an image counts as one page. */
export function pageBlocks(pages: number): number {
  return Math.max(1, Math.ceil(pages / 10));
}

// ── Splitting text into sections, for drafting without a model ─────────────────────────────────

export type Section = { title: string; body: string };

/**
 * Splits text at its headings. Used when the person drafts without Selestial: each section becomes a draft
 * they finish themselves. Text before the first heading becomes its own section.
 */
export function splitSections(text: string, fallbackTitle: string, maxSections = 40): Section[] {
  const lines = text.split("\n");
  const sections: Section[] = [];
  let current: Section = { title: fallbackTitle, body: "" };
  const level = (line: string) => /^(#{1,3}) /.exec(line)?.[1].length ?? 0;
  const top = Math.min(...lines.map(level).filter((n) => n > 0), 9);
  for (const line of lines) {
    if (top < 9 && level(line) === top) {
      if (current.body.trim()) sections.push({ title: current.title, body: current.body.trim() });
      current = { title: line.replace(/^#+ /, "").trim().slice(0, 160) || fallbackTitle, body: "" };
    } else current.body += `${line}\n`;
  }
  if (current.body.trim()) sections.push({ title: current.title, body: current.body.trim() });
  if (sections.length <= maxSections) return sections;
  const kept = sections.slice(0, maxSections - 1);
  const rest = sections.slice(maxSections - 1);
  kept.push({ title: `${fallbackTitle} (continued)`, body: rest.map((s) => `## ${s.title}\n${s.body}`).join("\n\n") });
  return kept;
}

// ── Drive files ──────────────────────────────────────────────────────────────────────────────────

export type DriveReading =
  | { kind: "text"; method: ExtractionMethod; text: string; warnings: string[] }
  | { kind: "model"; method: ExtractionMethod; mimeType: string; pages: number | null }
  | { kind: "refused"; reason: string };

/**
 * What to do with a file downloaded from Drive: Google Docs (Markdown or plain text), Sheets (.xlsx) and Slides
 * (plain text) are read here; any other file goes through the same checks as an upload, so a Drive PDF waits
 * for the same go-ahead as an uploaded one.
 */
export function readDriveFile(as: "google_doc" | "google_sheet" | "google_slides" | "file", name: string, mimeType: string, bytes: Uint8Array): DriveReading {
  try {
    if (as !== "file") {
      const read = extractLocal(as, bytes, name);
      const warnings = as === "google_slides" ? ["Slides are read as text only: pictures, diagrams and speaker notes are not included.", ...read.warnings] : read.warnings;
      return { kind: "text", method: as, text: read.text, warnings };
    }
    const detected = detectFormat(name, mimeType, bytes);
    if (!detected.ok) return { kind: "refused", reason: detected.reason };
    if (detected.byModel) {
      const pages = detected.method === "pdf_model" ? pdfPageCount(bytes) : 1;
      if (pages !== null && pages > MAX_PDF_PAGES) return { kind: "refused", reason: `This PDF has ${pages} pages. Selestial reads up to ${MAX_PDF_PAGES} at a time: split it into smaller files.` };
      return { kind: "model", method: detected.method, mimeType: detected.mimeType, pages };
    }
    const read = extractLocal(detected.method, bytes, name);
    return { kind: "text", method: detected.method, text: read.text, warnings: read.warnings };
  } catch (error) {
    return { kind: "refused", reason: error instanceof ExtractError ? error.message : "This file couldn't be read. Check it opens in Google Drive." };
  }
}
