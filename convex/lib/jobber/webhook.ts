/**
 * Jobber's webhooks. Each delivery is signed with the app's client secret: `X-Jobber-Hmac-SHA256` is the
 * base64 HMAC-SHA256 of the raw body. A delivery names the topic, the account and the changed record's id,
 * not the record itself, so the record is read from Jobber afterwards (convex/jobberSync.ts).
 */
import type { RecordKind } from "./schema";

const encoder = new TextEncoder();

function toBase64(bytes: Uint8Array): string {
  let text = "";
  for (const byte of bytes) text += String.fromCharCode(byte);
  return btoa(text);
}

/** Compares in time that doesn't depend on where the strings differ. */
function sameText(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

export async function signatureOf(secret: string, body: string): Promise<string> {
  const key = await crypto.subtle.importKey("raw", encoder.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return toBase64(new Uint8Array(await crypto.subtle.sign("HMAC", key, encoder.encode(body))));
}

export async function verifySignature(secret: string, body: string, header: string | null): Promise<boolean> {
  if (!header || !secret) return false;
  return sameText(await signatureOf(secret, body), header.trim());
}

export type Delivery = { topic: string; accountId: string; itemId: string; occurredAt: string };

/** Jobber's delivery: `{ data: { webHookEvent: { topic, accountId, itemId, occurredAt } } }`. Null if it isn't one. */
export function parseDelivery(body: string): Delivery | null {
  let json: unknown;
  try {
    json = JSON.parse(body);
  } catch {
    return null;
  }
  const event = (json as { data?: { webHookEvent?: Record<string, unknown> } } | null)?.data?.webHookEvent;
  if (!event) return null;
  const text = (value: unknown, max: number) => (typeof value === "string" && value.trim() && value.length <= max ? value.trim() : null);
  const topic = text(event.topic, 80);
  const accountId = text(event.accountId, 200);
  const itemId = text(event.itemId, 200) ?? "";
  const occurredAt = text(event.occurredAt, 60) ?? "";
  if (!topic || !accountId || !/^[A-Z_]+$/.test(topic)) return null;
  return { topic, accountId, itemId, occurredAt };
}

export type TopicMeaning = { kind: "disconnect" } | { kind: "record"; record: RecordKind; removed: boolean } | { kind: "ignored" };

const PREFIXES: [string, RecordKind][] = [
  ["CLIENT_", "client"],
  ["PROPERTY_", "property"],
  ["REQUEST_", "request"],
  ["QUOTE_", "quote"],
  ["JOB_", "job"],
  ["VISIT_", "visit"],
  ["INVOICE_", "invoice"],
  ["USER_", "user"],
];

/** What a topic means for the sync. Jobber's topics are OBJECT_ACTION; a DESTROY means the record is gone. */
export function meaningOf(topic: string): TopicMeaning {
  if (topic === "APP_DISCONNECT") return { kind: "disconnect" };
  const match = PREFIXES.find(([prefix]) => topic.startsWith(prefix));
  if (!match) return { kind: "ignored" };
  return { kind: "record", record: match[1], removed: topic.endsWith("_DESTROY") };
}

/** The key one delivery is kept under: the same delivery twice is the same key. */
export function deliveryKey(d: Delivery): string {
  return `${d.accountId}|${d.topic}|${d.itemId}|${d.occurredAt}`;
}
