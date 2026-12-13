/**
 * One intake for every uploaded file (docs/operations/09-file-intake.md).
 *
 * An upload is a stored blob whose type was declared by whoever uploaded it. Every path that keeps an
 * upload calls `admitFile` once it has decided to keep it:
 *
 *  1. Now, in the same transaction: the stored size and declared type are checked against the path's
 *     policy. Types a browser would run (HTML, SVG, XML, scripts, programs) are refused on every path.
 *  2. A `fileChecks` row is written with status "checking", and `fileChecks.inspect` is scheduled.
 *  3. The inspection reads the file's first bytes and compares its real signature with the declared type.
 *     A file that is not what it says is quarantined ("rejected"). Then the configured scanner runs:
 *     - with no scanner (`FILE_SCAN_URL`/`FILE_SCAN_TOKEN` unset), the file is recorded as "not_scanned";
 *     - with the scanner set, it is "clean", "infected" (quarantined) or "scan_failed".
 *
 * Nothing calls a file safe. "clean" means a configured scanner said so; "not_scanned" is said plainly.
 *
 * What is handed out (the owner's "strict, staged" policy of December 12, 2026; `gateOf`):
 *  - "clean" and "not_scanned" (no scanner configured) are served;
 *  - "checking" is held until the check finishes. A reader that needs the bytes brings the check forward
 *    (convex/lib/files/read.ts) instead of reading an unchecked file;
 *  - a scan that fails is tried again up to SCAN_RETRIES times, held meanwhile, then "scan_failed": held, with
 *    Retry and Replace for the person (`fileChecks.retry`);
 *  - quarantined files ("rejected", "infected", "missing") are never served, and their blobs are deleted after
 *    QUARANTINE_DAYS;
 *  - a file stored before intake existed has no record and is served. A background type check
 *    (`fileChecks.checkLegacy`) holds one only if its bytes aren't what its type says, and never deletes it.
 */
import { internal } from "../../_generated/api";
import type { Id } from "../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../_generated/server";
import { userError } from "../errors";

export type FilePolicy = "photo" | "web_image" | "marketing_media" | "document" | "case_file" | "data_import" | "any_attachment" | "knowledge";

/**
 * Policies recorded without the declared-type rules of `admitFile`:
 *  - "knowledge": admitted by `admitFile` with its own type rules; a Knowledge recording is never admitted, and one
 *    too large to scan is recorded "not_scanned" (convex/lib/files/inspect.ts);
 *  - "legacy": a file stored before intake checks existed, given a type check only.
 */
export type RecordedPolicy = FilePolicy | "knowledge" | "legacy";

const RASTER = ["image/jpeg", "image/png", "image/webp", "image/gif", "image/heic", "image/heif"];
const PDF = ["application/pdf"];
const OFFICE = [
  "application/msword",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  "application/vnd.ms-excel",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
];
const TEXT = ["text/plain", "text/csv", "text/tab-separated-values"];
const VIDEO = ["video/mp4", "video/quicktime", "video/webm"];
const MB = 1024 * 1024;

/** What each kind of upload may be. A path keeps its own, stricter rules on top. */
export const POLICIES: Record<FilePolicy, { types: string[]; maxBytes: number; words: string }> = {
  photo: { types: RASTER, maxBytes: 15 * MB, words: "a photo (JPEG, PNG, WebP, GIF or HEIC) up to 15 MB" },
  web_image: { types: ["image/jpeg", "image/png", "image/webp"], maxBytes: 5 * MB, words: "a PNG, JPEG or WebP image up to 5 MB" },
  marketing_media: { types: ["image/jpeg", "image/png", "image/webp", ...VIDEO], maxBytes: 200 * MB, words: "a JPEG, PNG or WebP image, or an MP4, MOV or WebM video" },
  document: { types: [...PDF, ...OFFICE, ...TEXT, ...RASTER], maxBytes: 25 * MB, words: "a PDF, Word, Excel, text file or photo up to 25 MB" },
  case_file: { types: [...RASTER, ...PDF, ...VIDEO], maxBytes: 25 * MB, words: "a photo, a PDF or a short video up to 25 MB" },
  data_import: { types: [...TEXT, "application/vnd.ms-excel", "application/octet-stream", ""], maxBytes: 5 * MB, words: "a CSV file up to 5 MB" },
  // Browsers label some Office files "application/octet-stream"; such a file is admitted only if its own bytes
  // are a kind this list takes (signatureMatches), and it is always downloaded, never shown in place.
  any_attachment: { types: [...RASTER, ...PDF, ...OFFICE, ...TEXT, ...VIDEO, "application/zip", "application/octet-stream"], maxBytes: 25 * MB, words: "a photo, PDF, Office document, text file, short video or zip up to 25 MB" },
  // Company Knowledge files Selestial reads itself or hands to a model (recordings go their own way). A web page
  // is refused like on every other path: saved as PDF or text it reads the same.
  knowledge: { types: [...PDF, ...OFFICE, ...TEXT, "text/markdown", "image/jpeg", "image/png", "image/webp", "image/gif", "application/octet-stream", ""], maxBytes: 15 * MB, words: "a PDF, Word (.docx), Excel (.xlsx), CSV, text or Markdown file, or an image, up to 15 MB" },
};

/** Types a browser can run or render as a page. Refused on every path, whatever the policy says. */
const ACTIVE = /^(text\/html|application\/xhtml\+xml|image\/svg\+xml|text\/xml|application\/xml|text\/javascript|application\/javascript|application\/x-javascript|application\/ecmascript|application\/x-msdownload|application\/x-sh|application\/x-msdos-program|application\/java-archive|application\/vnd\.microsoft\.portable-executable)\b/i;

export type FileStatus = "checking" | "not_scanned" | "clean" | "scan_failed" | "rejected" | "infected" | "missing";

/** Quarantined: never served, deleted after QUARANTINE_DAYS. */
export const QUARANTINED: readonly FileStatus[] = ["rejected", "infected", "missing"];
export const QUARANTINE_DAYS = 30;

/** A failed scan is tried again this many times, after these waits, before the file is held as "scan_failed". */
export const SCAN_RETRIES = 3;
export const SCAN_RETRY_DELAYS_MS = [60_000, 4 * 60_000, 10 * 60_000] as const;
/** Knowledge recordings above this are not loaded to be scanned (the reader never loads them either). */
export const SCAN_MAX_BYTES = 25 * 1024 * 1024;

/** The words a person sees. None of them says "safe". */
export const STATUS_WORDS: Record<FileStatus, string> = {
  checking: "Checking file",
  not_scanned: "Ready",
  clean: "Ready",
  scan_failed: "Held: the virus check didn't finish",
  rejected: "Not accepted: the file isn't the type it says",
  infected: "Not accepted: the virus check flagged it",
  missing: "Not accepted: the file didn't arrive",
};

/** Whether a declared type and size meet a policy. Null when they do; otherwise the words to show. */
export function declaredProblem(policy: FilePolicy, contentType: string | undefined, size: number): string | null {
  const rule = POLICIES[policy];
  const type = (contentType ?? "").split(";")[0].trim().toLowerCase();
  if (size <= 0) return "That file is empty.";
  if (ACTIVE.test(type)) return `That kind of file can't be uploaded here. Use ${rule.words}.`;
  if (!rule.types.includes(type)) return `Use ${rule.words}.`;
  if (size > rule.maxBytes) return `That file is ${(size / MB).toFixed(1)} MB. Use ${rule.words}.`;
  return null;
}

export type Admitted = { checkId: Id<"fileChecks">; status: FileStatus };

/**
 * Records a kept upload and schedules its inspection. Throws nothing: a declared-type problem is returned so
 * each path can answer in its own words and discard the upload as it already does.
 */
export async function admitFile(
  ctx: MutationCtx,
  args: { storageId: Id<"_storage">; policy: FilePolicy; source: string; companyId?: Id<"companies">; fromLink: boolean },
): Promise<Admitted | { refused: string }> {
  const meta = await ctx.db.system.get(args.storageId);
  if (!meta) return { refused: "That upload was not found. Try again." };
  const problem = declaredProblem(args.policy, meta.contentType, meta.size);
  if (problem) return { refused: problem };
  const existing = await ctx.db
    .query("fileChecks")
    .withIndex("by_storage", (q) => q.eq("storageId", args.storageId))
    .first();
  if (existing) return { checkId: existing._id, status: existing.status };
  const now = Date.now();
  const checkId = await ctx.db.insert("fileChecks", {
    storageId: args.storageId,
    companyId: args.companyId,
    source: args.source.slice(0, 60),
    policy: args.policy,
    fromLink: args.fromLink,
    declaredType: (meta.contentType ?? "").slice(0, 120),
    size: meta.size,
    sha256: meta.sha256,
    status: "checking",
    createdAt: now,
    updatedAt: now,
  });
  await ctx.scheduler.runAfter(0, internal.fileChecks.inspect, { checkId });
  return { checkId, status: "checking" };
}

/** Types a legacy file is type-checked for: what uploads may be. A generic or missing type can't be checked. */
export const LEGACY_CHECKED: ReadonlySet<string> = new Set(
  Object.values(POLICIES)
    .flatMap((rule) => rule.types)
    .filter((type) => type !== "" && type !== "application/octet-stream"),
);

/** Like admitFile, but throws the refusal as an error a person reads. */
export async function requireAdmitted(ctx: MutationCtx, args: Parameters<typeof admitFile>[1]): Promise<Admitted> {
  const result = await admitFile(ctx, args);
  if ("refused" in result) throw userError(result.refused);
  return result;
}

/** The recorded status, or null for a file stored before intake checks existed. */
export async function fileStatus(ctx: QueryCtx | MutationCtx, storageId: Id<"_storage">): Promise<FileStatus | null> {
  const row = await ctx.db
    .query("fileChecks")
    .withIndex("by_storage", (q) => q.eq("storageId", storageId))
    .first();
  return row?.status ?? null;
}

/** Whether a file is handed out: "ready", held while "checking", held after an "unfinished" check, or "refused". */
export type FileGate = "ready" | "checking" | "unfinished" | "refused";

export function gateOf(status: FileStatus | null): FileGate {
  if (status === null || status === "clean" || status === "not_scanned") return "ready";
  if (status === "checking") return "checking";
  if (status === "scan_failed") return "unfinished";
  return "refused";
}

/**
 * Whether a file may be read, sent to a model or handed back, beyond merely not being quarantined. Freshness proves
 * nothing about a file, so only a settled check counts:
 *  - "cleared": the configured scanner said clean, or no scanner is configured, the file's own bytes matched its
 *    type ("not_scanned", said plainly) and the deployment does not require a scan (FILE_SCAN_REQUIRED unset);
 *  - "waiting": the check hasn't finished;
 *  - "blocked": quarantined, the scan didn't finish, or a scan is required and none ran.
 * A file stored before intake checks existed has no check at all: "unchecked", for each path to decide.
 */
export type Clearance = { state: "cleared" } | { state: "waiting" } | { state: "blocked"; words: string } | { state: "unchecked" };

export const SCAN_REQUIRED_WORDS = "Files can't be read here until virus checking is set up";

export function clearanceOf(status: FileStatus | null, scanRequired: boolean): Clearance {
  if (status === null) return { state: "unchecked" };
  if (status === "checking") return { state: "waiting" };
  if (status === "clean") return { state: "cleared" };
  if (status === "not_scanned") return scanRequired ? { state: "blocked", words: SCAN_REQUIRED_WORDS } : { state: "cleared" };
  return { state: "blocked", words: STATUS_WORDS[status] };
}

export async function clearance(ctx: QueryCtx | MutationCtx, storageId: Id<"_storage">, scanRequired: boolean): Promise<Clearance> {
  return clearanceOf(await fileStatus(ctx, storageId), scanRequired);
}

/** What a person is told about a held file. Calm, and never "safe". */
export const GATE_WORDS: Record<Exclude<FileGate, "ready">, { title: string; detail: string }> = {
  checking: { title: "We're checking your document", detail: "It opens here as soon as the check finishes, usually within a minute." },
  unfinished: { title: "We couldn't finish checking this document", detail: "It's kept, but it won't open until a check finishes. Try the check again, or upload the file again." },
  refused: { title: "This file wasn't accepted", detail: "The file check didn't accept it, so it can't be opened. Upload a different copy." },
};

export async function fileGate(ctx: QueryCtx | MutationCtx, storageId: Id<"_storage">): Promise<FileGate> {
  return gateOf(await fileStatus(ctx, storageId));
}

/** Whether a file may be handed out now. Only a ready file is. */
export async function servable(ctx: QueryCtx | MutationCtx, storageId: Id<"_storage">): Promise<boolean> {
  return (await fileGate(ctx, storageId)) === "ready";
}

/** A file's address, or null while it is held or when it is quarantined. Use instead of ctx.storage.getUrl in reads. */
export async function fileUrl(ctx: QueryCtx | MutationCtx, storageId: Id<"_storage">): Promise<string | null> {
  if (!(await servable(ctx, storageId))) return null;
  return ctx.storage.getUrl(storageId);
}

/** A file for a screen: its address when ready, otherwise why it is held, so the screen can say so. */
export type FileView = { url: string | null; gate: FileGate; words: string | null };

export async function fileView(ctx: QueryCtx | MutationCtx, storageId: Id<"_storage">): Promise<FileView> {
  const status = await fileStatus(ctx, storageId);
  const gate = gateOf(status);
  if (gate !== "ready") return { url: null, gate, words: gate === "refused" && status ? STATUS_WORDS[status] : GATE_WORDS[gate].title };
  return { url: await ctx.storage.getUrl(storageId), gate, words: null };
}

// ── Signatures ─────────────────────────────────────────────────────────────────────────────────────

export type Sniffed = "image/jpeg" | "image/png" | "image/gif" | "image/webp" | "image/heic" | "application/pdf" | "zip" | "ole" | "video/mp4" | "video/webm" | "markup" | "text" | "unknown";

const starts = (bytes: Uint8Array, sig: number[], at = 0) => sig.every((b, i) => bytes[at + i] === b);
const ascii = (bytes: Uint8Array, from: number, to: number) => String.fromCharCode(...bytes.slice(from, to));

/** What the first bytes of a file say it is. Reads at most the first 512 bytes. */
export function sniff(bytes: Uint8Array): Sniffed {
  if (starts(bytes, [0xff, 0xd8, 0xff])) return "image/jpeg";
  if (starts(bytes, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return "image/png";
  if (ascii(bytes, 0, 4) === "GIF8") return "image/gif";
  if (ascii(bytes, 0, 4) === "RIFF" && ascii(bytes, 8, 12) === "WEBP") return "image/webp";
  if (ascii(bytes, 0, 5) === "%PDF-") return "application/pdf";
  if (starts(bytes, [0x50, 0x4b, 0x03, 0x04]) || starts(bytes, [0x50, 0x4b, 0x05, 0x06])) return "zip";
  if (starts(bytes, [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1])) return "ole";
  if (starts(bytes, [0x1a, 0x45, 0xdf, 0xa3])) return "video/webm";
  if (ascii(bytes, 4, 8) === "ftyp") {
    const brand = ascii(bytes, 8, 12).toLowerCase();
    if (["heic", "heix", "hevc", "heim", "heis", "mif1", "msf1", "avif"].includes(brand)) return "image/heic";
    return "video/mp4";
  }
  const head = bytes.slice(0, 512);
  if (head.includes(0)) return "unknown";
  let text: string;
  try {
    text = new TextDecoder("utf-8", { fatal: true }).decode(head.length === 512 ? head.slice(0, 508) : head);
  } catch {
    return "unknown";
  }
  if (/^\s*(﻿)?\s*<(\?xml|!doctype|html|svg|script|head|body|iframe)/i.test(text) || /<script[\s>]/i.test(text)) return "markup";
  return "text";
}

/** Whether the bytes match the declared type. Markup never matches anything. */
export function signatureMatches(declared: string, sniffed: Sniffed): boolean {
  const type = declared.split(";")[0].trim().toLowerCase();
  if (sniffed === "markup") return false;
  if (type === "image/jpeg") return sniffed === "image/jpeg";
  if (type === "image/png") return sniffed === "image/png";
  if (type === "image/gif") return sniffed === "image/gif";
  if (type === "image/webp") return sniffed === "image/webp";
  if (type === "image/heic" || type === "image/heif") return sniffed === "image/heic";
  if (type === "application/pdf") return sniffed === "application/pdf";
  if (type.startsWith("video/")) return sniffed === "video/mp4" || sniffed === "video/webm";
  if (type.includes("openxmlformats") || type === "application/zip") return sniffed === "zip";
  if (type === "application/msword") return sniffed === "ole";
  if (type === "application/vnd.ms-excel") return sniffed === "ole" || sniffed === "text";
  if (type === "application/octet-stream") return ["text", "zip", "ole", "application/pdf", "image/jpeg", "image/png", "image/gif", "image/webp", "image/heic", "video/mp4", "video/webm"].includes(sniffed);
  if (type.startsWith("text/") || type === "") return sniffed === "text";
  return false;
}

// ── Serving ────────────────────────────────────────────────────────────────────────────────────────

/** Types a browser may show in place. Anything else is downloaded, never rendered. */
const INLINE = /^(image\/(jpeg|png|webp|gif|heic|heif)|application\/pdf|video\/(mp4|quicktime|webm))$/;

/**
 * The response for a signed file address. The type is the stored one, an active type is never sent as
 * itself, and every answer is sandboxed, not sniffed, not cached past its expiry and sends no referrer.
 */
export function fileResponse(file: Blob, opts: { contentType?: string; name?: string; maxAgeSeconds: number }): Response {
  const type = (opts.contentType ?? file.type ?? "").split(";")[0].trim().toLowerCase();
  const inline = INLINE.test(type);
  const name = (opts.name ?? "file").replace(/[^A-Za-z0-9._ -]/g, "_").slice(0, 120) || "file";
  return new Response(file, {
    status: 200,
    headers: {
      "content-type": inline ? type : "application/octet-stream",
      "content-disposition": inline ? "inline" : `attachment; filename="${name}"`,
      "cache-control": `private, max-age=${Math.max(0, Math.floor(opts.maxAgeSeconds))}`,
      "referrer-policy": "no-referrer",
      "x-content-type-options": "nosniff",
      "content-security-policy": "default-src 'none'; img-src 'self'; media-src 'self'; style-src 'unsafe-inline'; sandbox",
    },
  });
}
