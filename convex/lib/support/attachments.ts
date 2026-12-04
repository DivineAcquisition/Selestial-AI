/**
 * Screenshots and files on a Help & Support request (docs/support/00-architecture.md §Attachments).
 *
 *  - A strict list of types, each checked by its own first bytes: PNG, JPEG, WebP, PDF, plain text and CSV.
 *    SVG, HTML and everything else are refused: they can carry script.
 *  - 10 MB a file, 5 on one message.
 *  - Kept in Convex storage, which is private. A file is opened only through an address this deployment signed
 *    for someone allowed to see the request, and the address stops working within 15 minutes.
 *  - Images open in the browser under a sandboxing policy; PDFs, text and CSV are downloaded, never rendered.
 *  - Selestial does not scan files for malware. Every file says "Not scanned", and none is read by the support
 *    assistant or put in any prompt.
 *  - Files are deleted 180 days after their request is resolved; the row keeps the name.
 */

export const ATTACHMENT_LIMITS = { maxBytes: 10 * 1024 * 1024, perMessage: 5, perMemberHour: 40, keepDays: 180, unattachedHours: 24 } as const;

type Spec = { label: string; extensions: readonly string[]; magic?: { at: number; bytes: number[] }[][]; text?: boolean; inline: boolean };

const TYPES: Record<string, Spec> = {
  "image/png": { label: "PNG", extensions: ["png"], magic: [[{ at: 0, bytes: [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a] }]], inline: true },
  "image/jpeg": { label: "JPEG", extensions: ["jpg", "jpeg"], magic: [[{ at: 0, bytes: [0xff, 0xd8, 0xff] }]], inline: true },
  "image/webp": {
    label: "WebP",
    extensions: ["webp"],
    magic: [
      [
        { at: 0, bytes: [0x52, 0x49, 0x46, 0x46] },
        { at: 8, bytes: [0x57, 0x45, 0x42, 0x50] },
      ],
    ],
    inline: true,
  },
  "application/pdf": { label: "PDF", extensions: ["pdf"], magic: [[{ at: 0, bytes: [0x25, 0x50, 0x44, 0x46, 0x2d] }]], inline: false },
  "text/plain": { label: "text", extensions: ["txt", "log"], text: true, inline: false },
  "text/csv": { label: "CSV", extensions: ["csv"], text: true, inline: false },
};

export const ACCEPTED_TYPES = Object.keys(TYPES);
export const ACCEPTED_WORDS = "PNG, JPEG or WebP screenshots, PDF, plain text or CSV, up to 10 MB each";
/** For the file picker's `accept`. The server checks again whatever the picker allowed. */
export const ACCEPT_ATTRIBUTE = ".png,.jpg,.jpeg,.webp,.pdf,.txt,.log,.csv,image/png,image/jpeg,image/webp,application/pdf,text/plain,text/csv";

function extensionOf(name: string): string {
  const dot = name.lastIndexOf(".");
  return dot === -1 ? "" : name.slice(dot + 1).toLowerCase();
}

function typeForExtension(extension: string): string | null {
  for (const [type, spec] of Object.entries(TYPES)) if (spec.extensions.includes(extension)) return type;
  return null;
}

/** A name safe to show and to put in a download header: no path, no control characters, a sane length. */
export function cleanFileName(name: string): string {
  const base = name.split(/[\\/]/).pop() ?? "";
  const cleaned = base
    .replace(/[\u0000-\u001f\u007f"<>|*?:]/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 120);
  return cleaned || "file";
}

/**
 * What a file must be before it is kept, from what the browser declared. The bytes are checked later
 * (`checkAttachmentBytes`), when the stored file can be read.
 */
export function checkDeclared(input: { name: string; contentType: string | undefined; size: number }): { ok: true; contentType: string } | { ok: false; why: string } {
  const extension = extensionOf(input.name);
  const byExtension = typeForExtension(extension);
  const declared = (input.contentType ?? "").split(";")[0].trim().toLowerCase();
  // Some systems label CSV as Excel's type or as octet-stream; the extension then decides, and the bytes are checked.
  const type = TYPES[declared] ? declared : byExtension && (declared === "" || declared === "application/octet-stream" || (byExtension === "text/csv" && declared === "application/vnd.ms-excel")) ? byExtension : null;
  if (!type) return { ok: false, why: `That file type isn't accepted. Accepted: ${ACCEPTED_WORDS}.` };
  if (byExtension !== type) return { ok: false, why: "The file's name and type don't match." };
  if (input.size <= 0) return { ok: false, why: "The file is empty." };
  if (input.size > ATTACHMENT_LIMITS.maxBytes) return { ok: false, why: "The file is larger than 10 MB." };
  return { ok: true, contentType: type };
}

/** Whether the stored file's first bytes are what its type says. Text must hold no binary data. */
export function checkAttachmentBytes(contentType: string, head: Uint8Array): { ok: true } | { ok: false; why: string } {
  const spec = TYPES[contentType];
  if (!spec) return { ok: false, why: "That file type isn't accepted." };
  if (spec.magic && !spec.magic.some((parts) => parts.every((part) => part.bytes.every((byte, index) => head[part.at + index] === byte)))) {
    return { ok: false, why: "The file's contents don't match its type, so it was removed." };
  }
  if (spec.text) {
    if (head.some((byte) => byte === 0)) return { ok: false, why: "The text file contains binary data, so it was removed." };
    // A text or CSV file that is really a web page is refused: it is never served as one, but it isn't text either.
    const start = new TextDecoder().decode(head).trimStart().toLowerCase();
    if (start.startsWith("<!doctype html") || start.startsWith("<html") || start.startsWith("<svg") || start.startsWith("<?xml")) return { ok: false, why: "That file is a web page or image markup, which isn't accepted." };
  }
  return { ok: true };
}

/** Whether the file opens in the browser (an image) or is downloaded (everything else). */
export function opensInline(contentType: string): boolean {
  return TYPES[contentType]?.inline ?? false;
}

// ── Signed addresses ─────────────────────────────────────────────────────────────────────────────

const MINUTE = 60_000;
const LIFETIME = 15 * MINUTE;
const BUCKET = 5 * MINUTE;
const encoder = new TextEncoder();
const LABEL = "selestial.support-file.v1";

function base64url(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function secret(): string | null {
  const value = process.env.ACTION_LINK_SECRET?.trim();
  return value && value.length >= 32 ? value : null;
}

function site(): string | null {
  const value = process.env.CONVEX_SITE_URL?.trim().replace(/\/+$/, "");
  return value && /^https?:\/\//.test(value) ? value : null;
}

async function signature(key: string, id: string, exp: number): Promise<string> {
  const k = await crypto.subtle.importKey("raw", encoder.encode(key), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return base64url(new Uint8Array(await crypto.subtle.sign("HMAC", k, encoder.encode(`${LABEL}:${id}:${exp}`))));
}

export function fileLinksReady(): boolean {
  return secret() !== null && site() !== null;
}

/**
 * A signed address for one attachment that stops working within 15 minutes, or null when this deployment
 * can't sign. Returned to the caller only: never written to a log, an email or the event log.
 */
export async function signedFileUrl(attachmentId: string, now: number): Promise<string | null> {
  const key = secret();
  const base = site();
  if (!key || !base) return null;
  const exp = Math.floor(now / BUCKET) * BUCKET + LIFETIME;
  return `${base}/support-files/${attachmentId}?exp=${exp}&sig=${await signature(key, attachmentId, exp)}`;
}

/** Whether a request carries a valid, unexpired signature. Every failure looks the same. */
export async function fileRequestValid(attachmentId: string, exp: string | null, sig: string | null, now: number): Promise<boolean> {
  const key = secret();
  if (!key || !exp || !sig || !/^\d{10,15}$/.test(exp)) return false;
  const expiry = Number(exp);
  if (expiry <= now || expiry > now + LIFETIME + BUCKET) return false;
  const expected = await signature(key, attachmentId, expiry);
  if (expected.length !== sig.length) return false;
  let diff = 0;
  for (let i = 0; i < expected.length; i += 1) diff |= expected.charCodeAt(i) ^ sig.charCodeAt(i);
  return diff === 0;
}
