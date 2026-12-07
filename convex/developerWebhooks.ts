/**
 * Sending a connection's webhook events (convex/lib/developer/webhooks.ts), and keeping API records' statuses
 * current. Every function here is internal: nothing outside the deployment can call one.
 *
 * A delivery is attempted by `deliver`, which first asks `prepare` whether it may still go out: the endpoint is
 * enabled and still takes the event's type, the connection active, its partner not suspended, the company's developer
 * access granted and its plan covering the event. If any of that changed since the event was written, the delivery
 * is cancelled and nothing is sent. A failed attempt is tried again on the schedule in contract.ts; the receiver's
 * answer body is never read.
 */
import { v } from "convex/values";

import type { Doc } from "./_generated/dataModel";
import { internal } from "./_generated/api";
import { internalAction, internalMutation, internalQuery } from "./_generated/server";
import { recordEvent } from "./lib/events";
import { connectionCovers, connectionProblem } from "./lib/developer/access";
import { DAY } from "./lib/developer/limits";
import { DELIVERY_TIMEOUT_SECONDS, DISABLE_AFTER_FAILED_DELIVERIES, EVENT_INFO, isEventType, REQUEST_LOG_DAYS, TEST_EVENT_TYPE } from "./lib/developer/contract";
import { syncRecord as syncOne } from "./lib/developer/records";
import { destinationProblem, nextAttemptAt, resultOk, signatureHeader } from "./lib/developer/webhooks";
import { unseal } from "./lib/recruiter/secrets";
import { isPrivateAddress } from "./lib/setup/website";

type Fetcher = (url: string, init: RequestInit) => Promise<Response>;
let fetcher: Fetcher | null = null;

/** Tests only: every request delivery makes (the DNS check and the delivery itself) goes here instead of the network. */
export function setWebhookFetchForTests(next: Fetcher | null) {
  fetcher = next;
}
const go: Fetcher = (url, init) => (fetcher ?? fetch)(url, init);

const MINUTE = 60_000;
const LOG_KEPT = 10;

export const syncRecord = internalMutation({
  args: { recordId: v.id("apiRecords") },
  handler: async (ctx, args) => {
    const record = await ctx.db.get(args.recordId);
    if (record && record.open) await syncOne(ctx, record);
    return null;
  },
});

/** Whether a delivery may go out now, and what to send. Reads only. */
export const prepare = internalQuery({
  args: { deliveryId: v.id("webhookDeliveries") },
  handler: async (ctx, args): Promise<{ ok: true; url: string; endpointId: string; sealed: string[]; payload: string; eventId: string } | { ok: false; reason: string } | null> => {
    const delivery = await ctx.db.get(args.deliveryId);
    if (!delivery || delivery.status !== "pending") return null;
    const endpoint = await ctx.db.get(delivery.endpointId);
    const event = await ctx.db.get(delivery.eventId);
    if (!endpoint || endpoint.deletedAt !== undefined || !event) return { ok: false, reason: "endpoint_deleted" };
    // A test event may go to a turned-off endpoint: it is how an owner checks it before turning it back on.
    if (endpoint.status !== "enabled" && delivery.manual !== "test") return { ok: false, reason: "endpoint_disabled" };
    // The Owner took this event type off the endpoint after the delivery was queued: it is no longer wanted there.
    // (A test event's type is never on the list; it always goes.)
    if (event.type !== TEST_EVENT_TYPE && !(endpoint.events as readonly string[]).includes(event.type)) return { ok: false, reason: "event_type_removed" };
    const connection = await ctx.db.get(endpoint.connectionId);
    const problem = await connectionProblem(ctx, connection);
    if (problem) return { ok: false, reason: problem };
    if (event.type !== TEST_EVENT_TYPE) {
      const company = (await ctx.db.get(endpoint.companyId))!;
      if (!isEventType(event.type) || !connectionCovers(company, connection!, EVENT_INFO[event.type].scope)) return { ok: false, reason: "scope_or_plan" };
    }
    if (destinationProblem(endpoint.url)) return { ok: false, reason: "unsafe_destination" };
    const sealed = [endpoint.sealedSecret, ...(endpoint.previousSealedSecret && (endpoint.previousSecretUntil ?? 0) > Date.now() ? [endpoint.previousSealedSecret] : [])];
    return { ok: true, url: endpoint.url, endpointId: endpoint._id, sealed, payload: event.payload, eventId: event.publicId };
  },
});

/** The host's addresses, through DNS over HTTPS. Null when it has none; "private" when any is not public. */
async function hostCheck(host: string): Promise<"ok" | "private" | null> {
  const answers: string[] = [];
  for (const type of ["A", "AAAA"]) {
    try {
      const response = await go(`https://cloudflare-dns.com/dns-query?name=${encodeURIComponent(host)}&type=${type}`, { headers: { accept: "application/dns-json" }, signal: AbortSignal.timeout(5000) });
      if (!response.ok) continue;
      const body = (await response.json()) as { Answer?: { type: number; data: string }[] };
      for (const answer of body.Answer ?? []) if (answer.type === 1 || answer.type === 28) answers.push(answer.data);
    } catch {
      // No answer from this lookup.
    }
  }
  if (answers.length === 0) return null;
  return answers.some(isPrivateAddress) ? "private" : "ok";
}

export const deliver = internalAction({
  args: { deliveryId: v.id("webhookDeliveries") },
  handler: async (ctx, args) => {
    const plan = await ctx.runQuery(internal.developerWebhooks.prepare, args);
    if (!plan) return null;
    if (!plan.ok) {
      await ctx.runMutation(internal.developerWebhooks.cancel, { deliveryId: args.deliveryId, reason: plan.reason });
      return null;
    }
    const started = Date.now();
    const secrets: string[] = [];
    for (const sealed of plan.sealed) {
      const secret = await unseal(sealed, plan.endpointId);
      if (secret) secrets.push(secret);
    }
    let result: string;
    if (secrets.length === 0) result = "no_secret";
    else {
      const host = new URL(plan.url).hostname;
      const checked = await hostCheck(host);
      if (checked === null) result = "dns";
      else if (checked === "private") result = "unsafe_destination";
      else {
        const timestamp = Math.floor(Date.now() / 1000);
        try {
          const response = await go(plan.url, {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              "User-Agent": "Selestial-Webhooks/1",
              "Selestial-Event-Id": plan.eventId,
              "Selestial-Delivery-Id": args.deliveryId,
              "Selestial-Signature": await signatureHeader(secrets, timestamp, plan.payload),
            },
            body: plan.payload,
            // A redirect is never followed: it could lead anywhere, including inside a private network.
            redirect: "manual",
            signal: AbortSignal.timeout(DELIVERY_TIMEOUT_SECONDS * 1000),
          });
          // The receiver's answer is never read or kept: only its status.
          await response.body?.cancel().catch(() => undefined);
          result = response.status >= 300 && response.status < 400 ? "redirect" : String(response.status);
        } catch (error) {
          result = error instanceof Error && (error.name === "TimeoutError" || error.name === "AbortError") ? "timeout" : "network";
        }
      }
    }
    await ctx.runMutation(internal.developerWebhooks.recordAttempt, { deliveryId: args.deliveryId, result, ms: Date.now() - started });
    return null;
  },
});

export const cancel = internalMutation({
  args: { deliveryId: v.id("webhookDeliveries"), reason: v.string() },
  handler: async (ctx, args) => {
    const delivery = await ctx.db.get(args.deliveryId);
    if (!delivery || delivery.status !== "pending") return null;
    await ctx.db.patch(delivery._id, { status: "cancelled", cancelledReason: args.reason, nextAttemptAt: undefined });
    return null;
  },
});

export const recordAttempt = internalMutation({
  args: { deliveryId: v.id("webhookDeliveries"), result: v.string(), ms: v.number() },
  handler: async (ctx, args) => {
    const delivery = await ctx.db.get(args.deliveryId);
    if (!delivery || delivery.status !== "pending") return null;
    const now = Date.now();
    const attempts = delivery.attempts + 1;
    const log = [...delivery.log, { at: now, result: args.result.slice(0, 40), ms: Math.round(args.ms) }].slice(-LOG_KEPT);
    const endpoint = await ctx.db.get(delivery.endpointId);
    if (resultOk(args.result)) {
      await ctx.db.patch(delivery._id, { status: "delivered", attempts, log, lastAttemptAt: now, lastResult: args.result, deliveredAt: now, nextAttemptAt: undefined });
      if (endpoint) await ctx.db.patch(endpoint._id, { lastSuccessAt: now, failedInRow: 0 });
      return null;
    }
    if (endpoint) await ctx.db.patch(endpoint._id, { lastFailureAt: now });
    // A test event is tried once: the owner is watching for the answer.
    const next = delivery.manual === "test" ? null : nextAttemptAt(attempts, now);
    if (next !== null) {
      await ctx.db.patch(delivery._id, { attempts, log, lastAttemptAt: now, lastResult: args.result, nextAttemptAt: next });
      await ctx.scheduler.runAt(next, internal.developerWebhooks.deliver, { deliveryId: delivery._id });
      return null;
    }
    await ctx.db.patch(delivery._id, { status: "failed", attempts, log, lastAttemptAt: now, lastResult: args.result, nextAttemptAt: undefined });
    if (endpoint && delivery.manual !== "test") {
      const failedInRow = endpoint.failedInRow + 1;
      await ctx.db.patch(endpoint._id, { failedInRow });
      if (failedInRow >= DISABLE_AFTER_FAILED_DELIVERIES && endpoint.status === "enabled") {
        await ctx.db.patch(endpoint._id, { status: "disabled", disabledReason: "failures", disabledAt: now });
        await recordEvent(ctx, { companyId: endpoint.companyId, type: "webhook_endpoint.disabled", actor: { kind: "system" }, subject: { table: "webhookEndpoints", id: endpoint._id }, data: { reason: "failures", failedInRow } });
        // Waiting deliveries to a turned-off endpoint stop with it.
        const waiting = await ctx.db
          .query("webhookDeliveries")
          .withIndex("by_endpoint_created", (q) => q.eq("endpointId", endpoint._id))
          .order("desc")
          .take(200);
        for (const row of waiting) if (row.status === "pending" && row._id !== delivery._id) await ctx.db.patch(row._id, { status: "cancelled", cancelledReason: "endpoint_disabled", nextAttemptAt: undefined });
      }
    }
    return null;
  },
});

/**
 * Every half hour: records whose status may have changed without an event are checked, and deliveries whose
 * scheduled attempt was lost (a deploy, a restart) are attempted again.
 */
export const sweep = internalMutation({
  args: {},
  handler: async (ctx) => {
    const now = Date.now();
    const open = await ctx.db
      .query("apiRecords")
      .withIndex("by_open_status", (q) => q.eq("open", true).lt("statusAt", now - 30 * MINUTE))
      .take(100);
    let changed = 0;
    for (const record of open) {
      if (await syncOne(ctx, record)) changed += 1;
      // Not changed: moved to the back of the line, so the next sweep checks others first. When the status last
      // changed stays as it was.
      else if (record.open) await ctx.db.patch(record._id, { statusAt: now, changedAt: record.changedAt ?? record.statusAt });
    }
    const stuck = await ctx.db
      .query("webhookDeliveries")
      .withIndex("by_status_next", (q) => q.eq("status", "pending").lt("nextAttemptAt", now - 15 * MINUTE))
      .take(50);
    for (const delivery of stuck) {
      await ctx.db.patch(delivery._id, { nextAttemptAt: now });
      await ctx.scheduler.runAfter(0, internal.developerWebhooks.deliver, { deliveryId: delivery._id });
    }
    return { checked: open.length, changed, retried: stuck.length };
  },
});

const CLEANUP_BATCH = { requests: 500, idempotency: 500, events: 100 } as const;

/**
 * Daily: the request log, kept answers and delivered events past their keeping time are deleted. One run
 * deletes a batch of each and runs again straight away while a batch came back full, so a busy connection
 * never outgrows the keeping time.
 */
export const cleanup = internalMutation({
  args: {},
  handler: async (ctx) => {
    const now = Date.now();
    const cutoff = now - REQUEST_LOG_DAYS * DAY;
    let removed = 0;
    const requests = await ctx.db
      .query("apiRequests")
      .withIndex("by_at", (q) => q.lt("at", cutoff))
      .take(CLEANUP_BATCH.requests);
    for (const row of requests) {
      await ctx.db.delete(row._id);
      removed += 1;
    }
    const kept = await ctx.db
      .query("apiIdempotency")
      .withIndex("by_expires", (q) => q.lt("expiresAt", now))
      .take(CLEANUP_BATCH.idempotency);
    for (const row of kept) {
      await ctx.db.delete(row._id);
      removed += 1;
    }
    const events: Doc<"webhookEvents">[] = await ctx.db
      .query("webhookEvents")
      .withIndex("by_occurred", (q) => q.lt("occurredAt", cutoff))
      .take(CLEANUP_BATCH.events);
    let eventsRemoved = 0;
    for (const event of events) {
      const deliveries = await ctx.db
        .query("webhookDeliveries")
        .withIndex("by_event", (q) => q.eq("eventId", event._id))
        .take(50);
      // An event still being delivered is kept until it settles.
      if (deliveries.some((row) => row.status === "pending")) continue;
      for (const row of deliveries) await ctx.db.delete(row._id);
      await ctx.db.delete(event._id);
      removed += 1;
      eventsRemoved += 1;
    }
    // More is waiting: run again now. Events still being delivered are skipped, so only progress on them counts.
    const more = requests.length === CLEANUP_BATCH.requests || kept.length === CLEANUP_BATCH.idempotency || (events.length === CLEANUP_BATCH.events && eventsRemoved > 0);
    if (more) await ctx.scheduler.runAfter(0, internal.developerWebhooks.cleanup, {});
    return removed;
  },
});
