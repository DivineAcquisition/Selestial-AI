/**
 * Outbound webhooks: telling a connection's own system that something it sent changed. Separate from every
 * provider receiver in convex/http.ts, which take notices in; these only send out.
 *
 *  - An event is written in the same transaction as the change it reports, with one delivery per endpoint that
 *    wants it. If the business change rolls back, so does the event; if delivery fails, the business change
 *    stands.
 *  - The payload holds ids and statuses only. Never a name, contact detail, message, note, price or document.
 *  - Each delivery is signed (HMAC-SHA256 of "<timestamp>.<body>") and sent at least once, possibly more than
 *    once and possibly out of order; receivers use the event id to drop repeats and `created_at` to order.
 *  - Before every attempt the delivery is checked again: connection, partner, company access, plan, endpoint.
 */
import type { Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx } from "../../_generated/server";
import { internal } from "../../_generated/api";
import { BLOCKED_SUFFIXES, isIpLiteral } from "../setup/website";
import { RETRY_SCHEDULE_MINUTES, WEBHOOK_SCHEMA_VERSION, type EventType, type KeyMode, type TEST_EVENT_TYPE, type WebhookPayload } from "./contract";
import { publicId } from "./keys";

const MINUTE = 60_000;

// ── Destinations ─────────────────────────────────────────────────────────────────────────────────

/**
 * Why Selestial will not send to this address, or null. Only https on the standard port, to a public name:
 * never a numeric address, a local or internal name, or an address with a user name or password in it.
 * The name's DNS answers are checked again before every delivery (convex/developerWebhooks.ts).
 */
export function destinationProblem(input: string): string | null {
  const raw = input.trim();
  if (!raw) return "Enter the endpoint's address.";
  if (raw.length > 500) return "That address is too long.";
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return "That isn't a valid address. It should start with https://.";
  }
  if (url.protocol !== "https:") return "Use an https:// address. Events are never sent unencrypted.";
  if (url.username || url.password) return "Leave any user name or password out of the address.";
  if (url.port && url.port !== "443") return "Use the standard https port (leave the port out).";
  if (url.hash) return "Leave the # part out of the address.";
  const host = url.hostname.toLowerCase().replace(/\.$/, "");
  if (isIpLiteral(host)) return "Use a host name, not a numeric address.";
  if (!host.includes(".") || host === "localhost" || BLOCKED_SUFFIXES.some((suffix) => host === suffix.slice(1) || host.endsWith(suffix))) return "That address isn't on the public internet.";
  if (!/^[a-z0-9.-]+$/.test(host) || host.split(".").some((label) => label === "" || label.length > 63 || label.startsWith("-") || label.endsWith("-"))) return "That isn't a valid host name.";
  // Selestial's own addresses never receive webhooks, so a delivery can never call back into Selestial.
  if (/(^|\.)selestial\.(io|com|ai)$/.test(host) || host.endsWith(".convex.cloud") || host.endsWith(".convex.site")) return "Events can't be sent to a Selestial address.";
  return null;
}

/** The address as it is stored and shown: normalized, without a trailing dot. */
export function normalDestination(input: string): string {
  const url = new URL(input.trim());
  url.hostname = url.hostname.toLowerCase().replace(/\.$/, "");
  return url.toString();
}

// ── Signatures ───────────────────────────────────────────────────────────────────────────────────

function hex(bytes: ArrayBuffer): string {
  return [...new Uint8Array(bytes)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

export async function hmacHex(secret: string, message: string): Promise<string> {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return hex(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(message)));
}

/**
 * The Selestial-Signature header: `t=<unix seconds>,v1=<hex>` with one v1 per signing secret in use (two for a
 * day after a rotation, so a receiver can switch secrets without missing anything).
 */
export async function signatureHeader(secrets: readonly string[], timestamp: number, body: string): Promise<string> {
  const parts = [`t=${timestamp}`];
  for (const secret of secrets) parts.push(`v1=${await hmacHex(secret, `${timestamp}.${body}`)}`);
  return parts.join(",");
}

/**
 * What a receiver does with a delivery (the same steps as the documented examples): the timestamp is recent,
 * and one of the v1 signatures matches. Used by the tests to check the documentation's promise.
 */
export async function verifySignature(header: string, body: string, secret: string, nowSeconds: number, toleranceSeconds = 300): Promise<boolean> {
  const parts = header.split(",").map((part) => part.trim().split("="));
  const timestamp = Number(parts.find(([name]) => name === "t")?.[1]);
  if (!Number.isFinite(timestamp) || Math.abs(nowSeconds - timestamp) > toleranceSeconds) return false;
  const expected = await hmacHex(secret, `${timestamp}.${body}`);
  return parts.some(([name, value]) => name === "v1" && value?.length === expected.length && value === expected);
}

// ── Retries ──────────────────────────────────────────────────────────────────────────────────────

/** When the next attempt is due after `attempts` failed ones, or null when none is left. */
export function nextAttemptAt(attempts: number, now: number): number | null {
  const minutes = RETRY_SCHEDULE_MINUTES[attempts - 1];
  return minutes === undefined ? null : now + minutes * MINUTE;
}

/** A receiver's answer as stored and shown: the HTTP status, or a short reason. Never its body. */
export function resultOk(result: string): boolean {
  return /^2\d\d$/.test(result);
}

export const RESULT_WORDS: Record<string, string> = {
  timeout: "No answer within 10 seconds",
  network: "Could not connect",
  redirect: "Answered with a redirect, which isn't followed",
  unsafe_destination: "The address doesn't lead to a public server",
  no_secret: "Signing isn't set up on Selestial's side",
  dns: "The host name could not be found",
};

/** Why a delivery was not sent, in the Owner's words. */
const CANCEL_WORDS: Record<string, string> = {
  endpoint_deleted: "Not sent: the endpoint was removed.",
  endpoint_disabled: "Not sent: the endpoint was turned off.",
  connection_revoked: "Not sent: the connection's access was revoked.",
  connection_inactive: "Not sent: the connection's access was revoked.",
  partner_suspended: "Not sent: Selestial paused this partner's access.",
  access_not_granted: "Not sent: developer access isn't active.",
  company_unavailable: "Not sent: the company's account isn't available.",
  plan_inactive: "Not sent: the Selestial plan isn't active.",
  plan_not_included: "Not sent: the plan doesn't include this.",
  scope_or_plan: "Not sent: the connection no longer has permission for this event, or the plan no longer includes it.",
  unsafe_destination: "Not sent: the address doesn't lead to a public server.",
  event_type_removed: "Not sent: the endpoint no longer takes this event.",
};

export function cancelWords(reason: string | undefined): string | null {
  if (!reason) return null;
  return CANCEL_WORDS[reason] ?? "Not sent: access changed before it could go.";
}

export function resultWords(result: string | undefined): string {
  if (!result) return "Not tried yet";
  if (resultOk(result)) return `Delivered (HTTP ${result})`;
  if (/^\d{3}$/.test(result)) return `Delivery failed (HTTP ${result})`;
  return `Delivery failed: ${RESULT_WORDS[result] ?? "unknown reason"}`;
}

// ── Writing events ───────────────────────────────────────────────────────────────────────────────

export function payloadOf(input: { id: string; type: EventType | typeof TEST_EVENT_TYPE; occurredAt: number; mode: KeyMode; data: WebhookPayload["data"] }): string {
  const payload: WebhookPayload = { id: input.id, type: input.type, schema_version: WEBHOOK_SCHEMA_VERSION, created_at: new Date(input.occurredAt).toISOString(), livemode: input.mode === "live", data: input.data };
  return JSON.stringify(payload);
}

/** Queues one delivery, to be attempted now. */
export async function queueDelivery(ctx: MutationCtx, input: { event: Doc<"webhookEvents">; endpoint: Doc<"webhookEndpoints">; manual?: "replay" | "test"; replayOf?: Id<"webhookDeliveries"> }): Promise<Id<"webhookDeliveries">> {
  const now = Date.now();
  const deliveryId = await ctx.db.insert("webhookDeliveries", {
    companyId: input.event.companyId,
    connectionId: input.event.connectionId,
    endpointId: input.endpoint._id,
    eventId: input.event._id,
    status: "pending",
    attempts: 0,
    nextAttemptAt: now,
    log: [],
    ...(input.manual ? { manual: input.manual } : {}),
    ...(input.replayOf ? { replayOf: input.replayOf } : {}),
    createdAt: now,
  });
  await ctx.scheduler.runAfter(0, internal.developerWebhooks.deliver, { deliveryId });
  return deliveryId;
}

/**
 * Writes an event about a record a connection sent, and queues it for each enabled endpoint of that
 * connection, in the same mode, that asked for this type. Endpoints of other connections never see it.
 */
export async function emitEvent(ctx: MutationCtx, record: Doc<"apiRecords">, type: EventType, data: WebhookPayload["data"]): Promise<Doc<"webhookEvents">> {
  const occurredAt = Date.now();
  const id = publicId("evt");
  const eventId = await ctx.db.insert("webhookEvents", { companyId: record.companyId, connectionId: record.connectionId, mode: record.mode, publicId: id, type, recordId: record._id, payload: payloadOf({ id, type, occurredAt, mode: record.mode, data }), occurredAt });
  const event = (await ctx.db.get(eventId))!;
  const endpoints = await ctx.db
    .query("webhookEndpoints")
    .withIndex("by_connection", (q) => q.eq("connectionId", record.connectionId))
    // Removed endpoints are kept for their history; they must not use up the rows read here.
    .filter((q) => q.eq(q.field("deletedAt"), undefined))
    .take(20);
  for (const endpoint of endpoints) {
    if (endpoint.deletedAt !== undefined || endpoint.status !== "enabled" || endpoint.mode !== record.mode || !endpoint.events.includes(type)) continue;
    await queueDelivery(ctx, { event, endpoint });
  }
  return event;
}
