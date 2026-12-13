/**
 * Addresses for a Company Knowledge original that stop working, the same scheme as Quality files
 * (convex/lib/quality/fileLinks.ts) under a label of its own, so one kind of address never opens another. An
 * address is minted only for a Manager the query already allowed to see the source, and the route checks the
 * source again on every request: a removed source or a quarantined file stops opening at once, and any address
 * stops within LIFETIME.
 */
import type { Id } from "../../_generated/dataModel";
import { expiryFor, signingTime } from "../dispatch/photoLinks";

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
async function signature(key: string, sourceId: string, exp: number): Promise<string> {
  const imported = await crypto.subtle.importKey("raw", encoder.encode(key), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return base64url(new Uint8Array(await crypto.subtle.sign("HMAC", imported, encoder.encode(`selestial.knowledgefile.v1:${sourceId}:${exp}`))));
}

/** Null when this deployment cannot sign: the screen then offers no link, rather than a lasting address. */
export async function signedKnowledgeFileUrl(sourceId: Id<"knowledgeSources">, asOf: number | undefined): Promise<string | null> {
  const key = secret();
  const base = site();
  if (!key || !base) return null;
  const exp = expiryFor(signingTime(asOf));
  return `${base}/knowledge-files/${sourceId}?exp=${exp}&sig=${await signature(key, sourceId, exp)}`;
}

export async function knowledgeFileRequestValid(sourceId: string, exp: string | null, sig: string | null, now: number): Promise<boolean> {
  const key = secret();
  if (!key || !exp || !sig || !/^\d{10,15}$/.test(exp)) return false;
  const expiry = Number(exp);
  if (expiry <= now || expiry > now + LIFETIME) return false;
  const expected = await signature(key, sourceId, expiry);
  if (expected.length !== sig.length) return false;
  let diff = 0;
  for (let i = 0; i < expected.length; i += 1) diff |= expected.charCodeAt(i) ^ sig.charCodeAt(i);
  return diff === 0;
}
