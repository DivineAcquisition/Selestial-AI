/**
 * What an applicant file is, from its own bytes, and the text of the formats Selestial reads without a
 * model (plain text and Word .docx). Nothing here runs or renders a file: bytes are inspected and text is
 * copied out. The browser's word for a file's type is never trusted.
 */
import type { Format } from "./briefSchema";

export const MAX_FILE_BYTES = 10 * 1024 * 1024;
/** The largest photo the model takes. */
export const MAX_IMAGE_BYTES = 5 * 1024 * 1024;
/** Text kept from one file. Longer files are read up to here, and the brief says so. */
export const MAX_TEXT_CHARS = 120_000;
/** A .docx's document part may not inflate past this (a zip bomb is refused, not read). */
const MAX_DOCX_XML_BYTES = 8 * 1024 * 1024;

/** A Word .docx file's type. */
export const WORD_TYPE = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";

export const SUPPORTED_WORDS = "PDF, Word (.docx), plain text (.txt), JPG and PNG, up to 10 MB each";

export type Sniffed = { format: Format; mimeType: string } | { format: null; why: string };

const starts = (bytes: Uint8Array, ...head: number[]) => head.every((b, i) => bytes[i] === b);

function ascii(bytes: Uint8Array, from: number, to: number): string {
  let out = "";
  for (let i = from; i < Math.min(to, bytes.length); i += 1) out += String.fromCharCode(bytes[i]);
  return out;
}

/** True when the bytes decode as UTF-8 text with no NUL and few control characters. */
export function looksLikeText(bytes: Uint8Array): boolean {
  if (bytes.length === 0) return false;
  let text: string;
  try {
    text = new TextDecoder("utf-8", { fatal: true }).decode(bytes.subarray(0, Math.min(bytes.length, 64 * 1024)));
  } catch {
    // A cut in the middle of a multi-byte character at the sample's end is fine; a real decoding error isn't.
    try {
      text = new TextDecoder("utf-8", { fatal: true }).decode(bytes.subarray(0, Math.min(bytes.length, 64 * 1024) - 3));
    } catch {
      return false;
    }
  }
  let control = 0;
  for (const char of text) {
    const code = char.charCodeAt(0);
    if (code === 0) return false;
    if (code < 32 && code !== 9 && code !== 10 && code !== 13 && code !== 12) control += 1;
  }
  return control <= text.length / 100;
}

/**
 * The file's format from its bytes. A ZIP is only Word when it holds a Word main document; an OLE container
 * is an encrypted Office file or a legacy .doc, neither of which is read.
 */
export function sniff(bytes: Uint8Array, fileName: string): Sniffed {
  if (bytes.length === 0) return { format: null, why: "This file is empty." };
  if (starts(bytes, 0x25, 0x50, 0x44, 0x46)) return { format: "pdf", mimeType: "application/pdf" };
  if (starts(bytes, 0xff, 0xd8, 0xff)) return { format: "jpg", mimeType: "image/jpeg" };
  if (starts(bytes, 0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a)) return { format: "png", mimeType: "image/png" };
  if (starts(bytes, 0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1)) return { format: null, why: "This is a password-protected Office file or an older Word (.doc) file. Save it as an unlocked .docx or PDF and add it again." };
  if (starts(bytes, 0x50, 0x4b, 0x03, 0x04)) {
    const entries = zipEntries(bytes);
    if (entries && entries.some((entry) => entry.name === "word/document.xml")) return { format: "docx", mimeType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document" };
    return { format: null, why: "This is a compressed file that isn't a Word document. Add the files inside it one by one." };
  }
  if (/\.(txt|text|md|csv)$/i.test(fileName) || !/\.[a-z0-9]{2,5}$/i.test(fileName)) {
    if (looksLikeText(bytes)) return { format: "txt", mimeType: "text/plain" };
  }
  if (/\.(heic|heif)$/i.test(fileName)) return { format: null, why: "HEIC photos aren't read yet. Save the photo as JPG or PNG and add it again." };
  if (/\.(doc|rtf|pages|odt)$/i.test(fileName)) return { format: null, why: "This word-processor format isn't read yet. Save it as .docx or PDF and add it again." };
  return { format: null, why: `This isn't a file Selestial reads. Use ${SUPPORTED_WORDS}.` };
}

/** True when a PDF carries an encryption dictionary: a password-protected or locked file, not sent anywhere. */
export function pdfEncrypted(bytes: Uint8Array): boolean {
  // The trailer (and a cross-reference stream's dictionary) is near the end; search the whole file in chunks.
  const needle = "/Encrypt";
  const window = 1 << 20;
  for (let from = 0; from < bytes.length; from += window - needle.length) {
    if (ascii(bytes, from, from + window).includes(needle)) return true;
  }
  return false;
}

/** A PDF with no %%EOF marker was cut off in transfer or is damaged. */
export function pdfTruncated(bytes: Uint8Array): boolean {
  return !ascii(bytes, Math.max(0, bytes.length - 2048), bytes.length).includes("%%EOF");
}

// ── Word (.docx) ─────────────────────────────────────────────────────────────────────────────────

type ZipEntry = { name: string; method: number; compressedSize: number; size: number; offset: number };

const u16 = (b: Uint8Array, at: number) => b[at] | (b[at + 1] << 8);
const u32 = (b: Uint8Array, at: number) => (b[at] | (b[at + 1] << 8) | (b[at + 2] << 16) | (b[at + 3] << 24)) >>> 0;

/** The central directory of a ZIP, or null when it can't be found. */
export function zipEntries(bytes: Uint8Array): ZipEntry[] | null {
  let end = -1;
  for (let i = bytes.length - 22; i >= Math.max(0, bytes.length - 22 - 65_535); i -= 1) {
    if (u32(bytes, i) === 0x06054b50) {
      end = i;
      break;
    }
  }
  if (end < 0) return null;
  const count = u16(bytes, end + 10);
  let at = u32(bytes, end + 16);
  const out: ZipEntry[] = [];
  for (let n = 0; n < count && n < 2000; n += 1) {
    if (at + 46 > bytes.length || u32(bytes, at) !== 0x02014b50) return null;
    const method = u16(bytes, at + 10);
    const compressedSize = u32(bytes, at + 20);
    const size = u32(bytes, at + 24);
    const nameLength = u16(bytes, at + 28);
    const extra = u16(bytes, at + 30);
    const comment = u16(bytes, at + 32);
    const offset = u32(bytes, at + 42);
    const name = new TextDecoder().decode(bytes.subarray(at + 46, at + 46 + nameLength));
    out.push({ name, method, compressedSize, size, offset });
    at += 46 + nameLength + extra + comment;
  }
  return out;
}

export type Inflate = (data: Uint8Array, maxBytes: number) => Uint8Array;

/** The bytes of one ZIP entry, inflated by the caller's raw-deflate function (lib/recruiter/inflate.ts). */
function entryBytes(bytes: Uint8Array, entry: ZipEntry, inflate: Inflate): Uint8Array {
  const at = entry.offset;
  if (u32(bytes, at) !== 0x04034b50) throw new Error("bad local header");
  const start = at + 30 + u16(bytes, at + 26) + u16(bytes, at + 28);
  const data = bytes.subarray(start, start + entry.compressedSize);
  if (entry.method === 0) return data;
  if (entry.method === 8) return inflate(data, MAX_DOCX_XML_BYTES);
  throw new Error("unsupported compression");
}

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };
function decodeEntities(text: string): string {
  return text.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (whole, name: string) => {
    if (name[0] === "#") {
      const code = name[1] === "x" || name[1] === "X" ? parseInt(name.slice(2), 16) : parseInt(name.slice(1), 10);
      return Number.isFinite(code) && code > 0 && code < 0x110000 ? String.fromCodePoint(code) : "";
    }
    return ENTITIES[name.toLowerCase()] ?? whole;
  });
}

/** The visible text of a Word document's XML: runs of text, tabs, breaks, one line per paragraph and table cell. */
export function wordXmlText(xml: string): string {
  const out: string[] = [];
  // Text in these elements never holds a raw "<", so no pattern crosses a tag: each stays linear in the size
  // of the file, even one crafted with thousands of opening tags and no closing ones.
  const body = xml.replace(/<w:(?:instrText|delText)(?:\s[^<>]*)?>[^<]*<\/w:(?:instrText|delText)>/g, "");
  const token = /<w:t(?:\s[^<>]*)?>([^<]*)<\/w:t>|<w:tab\/>|<w:br(?:\s[^<>]*)?\/>|<w:cr\/>|<\/w:p>|<\/w:tc>/g;
  let line = "";
  for (let match = token.exec(body); match; match = token.exec(body)) {
    const tag = match[0];
    if (match[1] !== undefined) line += decodeEntities(match[1]);
    else if (tag.startsWith("<w:tab")) line += "\t";
    else if (tag.startsWith("<w:br") || tag.startsWith("<w:cr")) line += "\n";
    else if (tag === "</w:tc>") line += "\t";
    else {
      out.push(line.trimEnd());
      line = "";
    }
  }
  if (line.trim()) out.push(line.trimEnd());
  return out.join("\n").replace(/\n{3,}/g, "\n\n").trim();
}

export type DocxText = { ok: true; text: string } | { ok: false; why: string };

export function docxText(bytes: Uint8Array, inflate: Inflate): DocxText {
  const entries = zipEntries(bytes);
  const main = entries?.find((entry) => entry.name === "word/document.xml");
  if (!entries || !main) return { ok: false, why: "This Word file is damaged. Open it in Word, save it again, and add it again." };
  if (entries.some((entry) => entry.name === "EncryptedPackage" || entry.name === "EncryptionInfo")) return { ok: false, why: "This Word file is password-protected. Save an unlocked copy and add it again." };
  try {
    const xml = new TextDecoder().decode(entryBytes(bytes, main, inflate));
    return { ok: true, text: wordXmlText(xml) };
  } catch {
    return { ok: false, why: "This Word file couldn't be opened. Save it again as .docx or PDF and add it again." };
  }
}

/** Plain text, with line endings made uniform and control characters (other than tab and newline) removed. */
export function cleanText(text: string): string {
  return text
    .replace(/\r\n?/g, "\n")
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, "")
    .replace(/[​-‏‪-‮⁦-⁩]/g, "")
    .trim();
}

/** A file name safe to show and store. */
export function safeFileName(name: string): string {
  return name.replace(/[^\w .()@+-]+/g, "_").replace(/_{2,}/g, "_").trim().slice(0, 120) || "file";
}

const GOOGLE_DOC_TYPE = "application/vnd.google-apps.document";
/** What Google Drive says a picked file is, for the formats Selestial reads. The bytes are still checked once downloaded. */
const DRIVE_TYPES: Record<string, string> = {
  "application/pdf": ".pdf",
  [WORD_TYPE]: ".docx",
  "text/plain": ".txt",
  "image/jpeg": ".jpg",
  "image/png": ".png",
  [GOOGLE_DOC_TYPE]: ".docx",
};

/** A picked Drive file Selestial can read, with the name it is kept under (a Google Doc is exported as Word), or why not. */
export function driveFileKind(mimeType: string, name: string): { ok: true; fileName: string; googleDoc: boolean } | { ok: false; why: string } {
  const ext = DRIVE_TYPES[mimeType];
  if (!ext) return { ok: false, why: mimeType.startsWith("application/vnd.google-apps.") ? "Only Google Docs are read from Google's own formats. Download a Sheet or Slides file as PDF first." : `Not a file Selestial reads. It reads ${SUPPORTED_WORDS}, and Google Docs.` };
  const safe = safeFileName(name);
  const googleDoc = mimeType === GOOGLE_DOC_TYPE;
  return { ok: true, googleDoc, fileName: googleDoc && !/\.docx$/i.test(safe) ? `${safe.slice(0, 115)}.docx` : safe };
}
