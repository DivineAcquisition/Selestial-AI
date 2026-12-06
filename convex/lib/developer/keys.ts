/**
 * Making and checking credentials. A key's secret and a webhook signing secret come from the platform's
 * cryptographic random source; only the key secret's SHA-256 hash is stored, and the webhook secret is sealed.
 */
import { sha256 } from "../agreements/hash";
import { KEY_ID_LENGTH, KEY_SECRET_LENGTH, WEBHOOK_SECRET_PREFIX, type KeyMode } from "./contract";

const LOWER = "abcdefghijklmnopqrstuvwxyz0123456789";
const MIXED = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";

/** Random characters from `alphabet`, without the bias a plain modulo would add. */
export function randomFrom(alphabet: string, length: number): string {
  const out: string[] = [];
  const limit = 256 - (256 % alphabet.length);
  while (out.length < length) {
    const bytes = new Uint8Array(length * 2);
    crypto.getRandomValues(bytes);
    for (const byte of bytes) {
      if (byte >= limit) continue;
      out.push(alphabet[byte % alphabet.length]);
      if (out.length === length) break;
    }
  }
  return out.join("");
}

export function newKey(mode: KeyMode): { key: string; keyId: string; secretHash: string; last4: string } {
  const keyId = randomFrom(LOWER, KEY_ID_LENGTH);
  const secret = randomFrom(MIXED, KEY_SECRET_LENGTH);
  return { key: `sel_${mode}_${keyId}_${secret}`, keyId, secretHash: hashSecret(secret), last4: secret.slice(-4) };
}

export function hashSecret(secret: string): string {
  return sha256(`selestial-api-key:${secret}`);
}

/** Compares two hashes in time that does not depend on where they differ. */
export function sameHash(given: string, expected: string): boolean {
  if (given.length !== expected.length) return false;
  let diff = 0;
  for (let i = 0; i < given.length; i += 1) diff |= given.charCodeAt(i) ^ expected.charCodeAt(i);
  return diff === 0;
}

export function newWebhookSecret(): string {
  return `${WEBHOOK_SECRET_PREFIX}${randomFrom(MIXED, 40)}`;
}

/** The API's own ids: a prefix and 20 lower-case letters and digits (inq_…, app_…, evt_…, req_…). */
export function publicId(prefix: "inq" | "app" | "evt" | "req" | "dlv"): string {
  return `${prefix}_${randomFrom(LOWER, 20)}`;
}

/** P- and six characters that are hard to confuse when read aloud. */
export function partnerCode(): string {
  return `P-${randomFrom("ABCDEFGHJKLMNPQRSTUVWXYZ23456789", 6)}`;
}
