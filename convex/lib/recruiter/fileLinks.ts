/**
 * Addresses for applicant files that stop working: the same signed, expiring scheme as crew photos and
 * Quality files (lib/quality/fileLinks.ts) under a label of its own, so one kind of address never opens
 * another. An address is minted only by a query that already checked the person may see the file
 * (Owners and Managers; a sensitive file, the Owner only). The file is never given a lasting public address.
 */
import type { Id } from "../../_generated/dataModel";
import { expiryFor } from "../dispatch/photoLinks";

const encoder = new TextEncoder();
const LIFETIME = 40 * 60_000;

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
async function signature(key: string, documentId: string, exp: number): Promise<string> {
  const imported = await crypto.subtle.importKey("raw", encoder.encode(key), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return base64url(new Uint8Array(await crypto.subtle.sign("HMAC", imported, encoder.encode(`selestial.applicantfile.v1:${documentId}:${exp}`))));
}

/** Null when this deployment cannot sign: the screen then says the original can't be opened here. */
export async function signedApplicantFileUrl(documentId: Id<"applicantDocuments">, at: number): Promise<string | null> {
  const key = secret();
  const base = site();
  if (!key || !base) return null;
  const exp = expiryFor(at);
  return `${base}/applicant-files/${documentId}?exp=${exp}&sig=${await signature(key, documentId, exp)}`;
}

export async function applicantFileRequestValid(documentId: string, exp: string | null, sig: string | null, now: number): Promise<boolean> {
  const key = secret();
  if (!key || !exp || !sig || !/^\d{10,15}$/.test(exp)) return false;
  const expiry = Number(exp);
  if (expiry <= now || expiry > now + LIFETIME) return false;
  const expected = await signature(key, documentId, expiry);
  if (expected.length !== sig.length) return false;
  let diff = 0;
  for (let i = 0; i < expected.length; i += 1) diff |= expected.charCodeAt(i) ^ sig.charCodeAt(i);
  return diff === 0;
}
