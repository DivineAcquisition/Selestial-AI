/**
 * Delivery of Selestial's own conversion events to Meta's Conversions API, through an outbox (metaEvents).
 *
 *   Nothing here is on the customer's path. A row is written in the same transaction as the business fact
 *   (sign-up, checkout opened, first payment verified); the send runs afterwards in the background. A Meta
 *   outage, a refusal or a missing setting never fails, delays or repeats a checkout, a payment or access.
 *
 *   One row per business event. The event id is fixed when the row is made and reused by every retry and by the
 *   browser copy, so Meta keeps one. The event's own time is kept; a retry never makes it look new. Past
 *   Meta's 7-day window it is settled as failed and never sent.
 *
 *   Consent. A row is sent only when the company's journey says advertising was allowed (the visitor's choice
 *   on the public site, carried with the attribution record). Otherwise it is kept as suppressed_consent: the
 *   Conversions API is never a way around a "no".
 *
 *   What Meta receives: the event name and id, its time, the Selestial page it happened on (path only), the
 *   owner's email hashed (SHA-256, normalized as Meta requires), the company id hashed, Meta's own browser
 *   cookies (_fbp, _fbc) and the browser's user agent when they were collected under that choice, and for a
 *   purchase its product, value and currency. Never applicant, cleaner, customer or employee data, messages,
 *   documents, links with tokens, or anything typed into a form.
 */
import { v } from "convex/values";

import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import { internalAction, internalMutation, internalQuery, type MutationCtx } from "./_generated/server";
import type { MetaEventName } from "./lib/acquisition/schema";
import type { Product } from "./lib/acquisition/classify";
import { staffMutation, staffQuery } from "./lib/builders";
import { notAllowed, userError } from "./lib/errors";
import { appOrigin } from "./lib/invitations";
import { cleanUserAgent, deliveryState, eventSourceUrl, hashedEmail, hashedExternalId, metaConfig, RETRY_DELAYS_MS, sendEvents, SEND_WINDOW_MS, validFbc, validFbp, type ServerEvent } from "./lib/meta/capi";

const MINUTE = 60_000;
const STUCK_MS = 10 * MINUTE;

export type QueueInput = {
  eventName: MetaEventName;
  /** The business event's own opaque id, e.g. `purchase_<revenueEvents id>`. */
  eventId: string;
  /** A company event. Exactly one of companyId and prospectId is given. */
  companyId?: Id<"companies">;
  /** A prospect event (Schedule): consent is the prospect's own choice from our site. */
  prospectId?: Id<"prospects">;
  occurredAt: number;
  sourcePath: string;
  product?: Product;
  valueCents?: number;
  currency?: string;
  revenueEventId?: Id<"revenueEvents">;
};

/**
 * Adds one event to the outbox, once. Called inside the mutation that records the business fact, so the two
 * can't disagree. Returns the row's event id and whether this call made it.
 */
export async function queueMetaEvent(ctx: MutationCtx, input: QueueInput): Promise<{ eventId: string; created: boolean; status: Doc<"metaEvents">["status"] }> {
  const existing = await ctx.db
    .query("metaEvents")
    .withIndex("by_event_id", (q) => q.eq("eventId", input.eventId))
    .first();
  if (existing) return { eventId: existing.eventId, created: false, status: existing.status };
  const adsAllowed = input.companyId
    ? (
        await ctx.db
          .query("acquisitionJourneys")
          .withIndex("by_company", (q) => q.eq("companyId", input.companyId!))
          .first()
      )?.adsAllowed === true
    : input.prospectId
      ? (await ctx.db.get(input.prospectId))?.adsAllowed === true
      : false;
  const now = Date.now();
  const status: Doc<"metaEvents">["status"] = adsAllowed ? "pending" : "suppressed_consent";
  const id = await ctx.db.insert("metaEvents", {
    eventId: input.eventId,
    eventName: input.eventName,
    ...(input.companyId ? { companyId: input.companyId } : {}),
    ...(input.prospectId ? { prospectId: input.prospectId } : {}),
    ...(input.revenueEventId ? { revenueEventId: input.revenueEventId } : {}),
    ...(input.product ? { product: input.product } : {}),
    ...(input.valueCents !== undefined ? { valueCents: input.valueCents } : {}),
    ...(input.currency ? { currency: input.currency.toUpperCase() } : {}),
    occurredAt: input.occurredAt,
    sourcePath: input.sourcePath.slice(0, 120),
    status,
    attempts: 0,
    createdAt: now,
    updatedAt: now,
  });
  if (status === "pending") await ctx.scheduler.runAfter(0, internal.metaConversions.deliver, { id });
  return { eventId: input.eventId, created: true, status };
}

// ── Sending ───────────────────────────────────────────────────────────────────────────────────────

/** Takes a row for sending, if it is due. Only one send can hold it. */
export const claim = internalMutation({
  args: { id: v.id("metaEvents") },
  handler: async (ctx, args): Promise<"claimed" | "not_due" | "held" | "too_old"> => {
    const row = await ctx.db.get(args.id);
    if (!row) return "not_due";
    const now = Date.now();
    const due = row.status === "pending" || row.status === "held" || (row.status === "retry" && (row.nextAttemptAt ?? 0) <= now) || (row.status === "sending" && row.updatedAt < now - STUCK_MS);
    if (!due) return "not_due";
    if (now - row.occurredAt > SEND_WINDOW_MS) {
      await ctx.db.patch(row._id, { status: "failed", lastError: "Older than Meta's 7-day limit for events; not sent.", nextAttemptAt: undefined, updatedAt: now });
      return "too_old";
    }
    const state = deliveryState(metaConfig());
    if (!state.ok) {
      if (row.status !== "held") await ctx.db.patch(row._id, { status: "held", lastError: heldWords(state.reason), updatedAt: now });
      return "held";
    }
    await ctx.db.patch(row._id, { status: "sending", attempts: row.attempts + 1, updatedAt: now });
    return "claimed";
  },
});

function heldWords(reason: "not_configured" | "switched_off" | "needs_test_code"): string {
  if (reason === "not_configured") return "Held: META_PIXEL_ID or META_CONVERSIONS_API_ACCESS_TOKEN isn't set on this backend.";
  if (reason === "switched_off") return "Held: META_CONVERSIONS_API_ENABLED isn't 1 on this backend.";
  return "Held: this isn't the production backend, and META_TEST_EVENT_CODE isn't set.";
}

/** What the send needs, read in one place. The owner's email never leaves this function unhashed. */
type Material = { row: Doc<"metaEvents">; adsAllowed: boolean; email: string | null; fbp: string | null; fbc: string | null; userAgent: string | null };

export const material = internalQuery({
  args: { id: v.id("metaEvents") },
  handler: async (ctx, args): Promise<Material | null> => {
    const row = await ctx.db.get(args.id);
    if (!row) return null;
    if (!row.companyId) {
      // A prospect's Schedule: only the prospect's own choice and the ids collected under it.
      const prospect = row.prospectId ? await ctx.db.get(row.prospectId) : null;
      const allowed = prospect?.adsAllowed === true && prospect.unsubscribedAt === undefined;
      return { row, adsAllowed: allowed, email: allowed ? (prospect?.email ?? null) : null, fbp: allowed ? (prospect?.fbp ?? null) : null, fbc: allowed ? (prospect?.fbc ?? null) : null, userAgent: null };
    }
    const companyId = row.companyId;
    const journey = await ctx.db
      .query("acquisitionJourneys")
      .withIndex("by_company", (q) => q.eq("companyId", companyId))
      .first();
    const owner = journey?.ownerMemberId ? await ctx.db.get(journey.ownerMemberId) : null;
    return {
      row,
      adsAllowed: journey?.adsAllowed === true,
      email: owner && owner.companyId === companyId ? owner.email : null,
      fbp: journey?.fbp ?? null,
      fbc: journey?.fbc ?? null,
      userAgent: journey?.userAgent ?? null,
    };
  },
});

export const settle = internalMutation({
  args: {
    id: v.id("metaEvents"),
    outcome: v.union(
      v.object({ kind: v.literal("accepted"), traceId: v.union(v.string(), v.null()), test: v.boolean() }),
      v.object({ kind: v.literal("retry"), status: v.union(v.number(), v.null()), message: v.string() }),
      v.object({ kind: v.literal("rejected"), status: v.union(v.number(), v.null()), message: v.string() }),
      v.object({ kind: v.literal("suppressed_consent") }),
    ),
  },
  handler: async (ctx, args) => {
    const row = await ctx.db.get(args.id);
    if (!row || row.status !== "sending") return;
    const now = Date.now();
    const o = args.outcome;
    if (o.kind === "accepted") {
      await ctx.db.patch(row._id, { status: "accepted", acceptedAt: now, traceId: o.traceId ?? undefined, test: o.test, lastError: undefined, nextAttemptAt: undefined, httpStatus: 200, updatedAt: now });
    } else if (o.kind === "suppressed_consent") {
      await ctx.db.patch(row._id, { status: "suppressed_consent", nextAttemptAt: undefined, updatedAt: now });
    } else if (o.kind === "rejected") {
      await ctx.db.patch(row._id, { status: "failed", lastError: o.message, httpStatus: o.status ?? undefined, nextAttemptAt: undefined, updatedAt: now });
    } else {
      const delay = RETRY_DELAYS_MS[row.attempts - 1];
      const next = delay === undefined ? null : now + delay;
      if (next === null || next - row.occurredAt > SEND_WINDOW_MS) {
        await ctx.db.patch(row._id, { status: "failed", lastError: `Gave up after ${row.attempts} tries: ${o.message}`, httpStatus: o.status ?? undefined, nextAttemptAt: undefined, updatedAt: now });
      } else {
        await ctx.db.patch(row._id, { status: "retry", lastError: o.message, httpStatus: o.status ?? undefined, nextAttemptAt: next, updatedAt: now });
        await ctx.scheduler.runAt(next, internal.metaConversions.deliver, { id: row._id });
      }
    }
  },
});

/** Builds Meta's server event from a row. Exported for tests: it shows exactly what leaves Selestial. */
export async function buildServerEvent(input: { row: Doc<"metaEvents">; email: string | null; fbp: string | null; fbc: string | null; userAgent: string | null; origin: string }): Promise<ServerEvent> {
  const { row } = input;
  const em = await hashedEmail(input.email);
  const fbp = validFbp(input.fbp);
  const fbc = validFbc(input.fbc);
  const ua = cleanUserAgent(input.userAgent);
  const event: ServerEvent = {
    event_name: row.eventName,
    event_time: Math.floor(row.occurredAt / 1000),
    event_id: row.eventId,
    action_source: "website",
    event_source_url: eventSourceUrl(input.origin, row.sourcePath),
    user_data: {
      ...(em ? { em: [em] } : {}),
      external_id: [await hashedExternalId(row.companyId ?? `prospect:${row.prospectId ?? row.eventId}`)],
      ...(fbp ? { fbp } : {}),
      ...(fbc ? { fbc } : {}),
      ...(ua ? { client_user_agent: ua } : {}),
    },
  };
  if (row.product || row.valueCents !== undefined) {
    event.custom_data = {
      ...(row.valueCents !== undefined && row.currency ? { value: Math.round(row.valueCents) / 100, currency: row.currency.toUpperCase() } : {}),
      ...(row.product ? { content_ids: [row.product], content_type: "product" as const, content_name: row.product } : {}),
    };
  }
  return event;
}

export const deliver = internalAction({
  args: { id: v.id("metaEvents") },
  handler: async (ctx, args): Promise<string> => {
    const claimed: string = await ctx.runMutation(internal.metaConversions.claim, { id: args.id });
    if (claimed !== "claimed") return claimed;
    const m: Material | null = await ctx.runQuery(internal.metaConversions.material, { id: args.id });
    if (!m) return "missing";
    // The choice is checked again at the moment of sending, not only when the row was made.
    if (!m.adsAllowed) {
      await ctx.runMutation(internal.metaConversions.settle, { id: args.id, outcome: { kind: "suppressed_consent" } });
      return "suppressed_consent";
    }
    const config = metaConfig();
    const state = deliveryState(config);
    if (!state.ok) {
      await ctx.runMutation(internal.metaConversions.settle, { id: args.id, outcome: { kind: "retry", status: null, message: heldWords(state.reason) } });
      return "held";
    }
    const event = await buildServerEvent({ row: m.row, email: m.email, fbp: m.fbp, fbc: m.fbc, userAgent: m.userAgent, origin: appOrigin() ?? "https://app.selestial.io" });
    const result = await sendEvents(config, [event], state.testEventCode);
    if (result.kind === "accepted") {
      await ctx.runMutation(internal.metaConversions.settle, { id: args.id, outcome: { kind: "accepted", traceId: result.traceId, test: state.testEventCode !== null } });
    } else if (result.kind === "retry") {
      await ctx.runMutation(internal.metaConversions.settle, { id: args.id, outcome: { kind: "retry", status: result.status, message: result.message } });
    } else {
      await ctx.runMutation(internal.metaConversions.settle, { id: args.id, outcome: { kind: "rejected", status: result.status, message: result.message } });
    }
    return result.kind;
  },
});

/** Picks up what is due: retries whose time came, sends interrupted mid-flight, and held rows once delivery is on. */
export const sweep = internalMutation({
  args: {},
  handler: async (ctx) => {
    const now = Date.now();
    let scheduled = 0;
    for (const status of ["pending", "retry", "sending", "held"] as const) {
      const rows = await ctx.db
        .query("metaEvents")
        .withIndex("by_status_next", (q) => q.eq("status", status))
        .take(100);
      for (const row of rows) {
        const due = status === "pending" || status === "held" || (status === "retry" && (row.nextAttemptAt ?? 0) <= now) || (status === "sending" && row.updatedAt < now - STUCK_MS);
        if (!due) continue;
        if (status === "held" && !deliveryState(metaConfig()).ok && now - row.occurredAt <= SEND_WINDOW_MS) continue;
        await ctx.scheduler.runAfter(scheduled * 200, internal.metaConversions.deliver, { id: row._id });
        scheduled += 1;
      }
    }
    return scheduled;
  },
});

// ── Selestial staff: tracking health (/staff/tracking) ─────────────────────────────────────────────

const RETRYABLE_FAILURE = /Gave up after|Meta could not be reached|busy|held/i;

export const health = staffQuery({
  args: {},
  handler: async (ctx) => {
    if (ctx.staff.role !== "admin") notAllowed();
    const config = metaConfig();
    const state = deliveryState(config);
    const recent = await ctx.db.query("metaEvents").withIndex("by_created").order("desc").take(200);
    const count = (status: Doc<"metaEvents">["status"]) => recent.filter((row) => row.status === status).length;
    const lastAccepted = recent.find((row) => row.status === "accepted") ?? null;
    const companies = new Map<string, string>();
    for (const row of recent.slice(0, 50)) {
      if (row.companyId && !companies.has(row.companyId)) companies.set(row.companyId, (await ctx.db.get(row.companyId))?.name ?? "Deleted company");
    }
    const now = Date.now();
    return {
      environment: config.environment,
      pixelConfigured: config.pixelId !== null,
      tokenConfigured: config.token !== null,
      switchedOn: config.switchedOn,
      graphVersion: config.version,
      testMode: config.testEventCode !== null,
      delivering: state.ok,
      heldReason: state.ok ? null : state.reason,
      counts: { pending: count("pending") + count("sending") + count("retry"), held: count("held"), failed: count("failed"), accepted: count("accepted"), suppressedConsent: count("suppressed_consent"), suppressedDuplicate: count("suppressed_duplicate") },
      sampleSize: recent.length,
      lastAccepted: lastAccepted ? { eventName: lastAccepted.eventName, at: lastAccepted.acceptedAt ?? lastAccepted.updatedAt, test: lastAccepted.test === true } : null,
      events: recent.slice(0, 50).map((row) => ({
        id: row._id,
        eventName: row.eventName,
        eventId: row.eventId,
        company: row.companyId ? (companies.get(row.companyId) ?? "") : "Prospect (call booked)",
        product: row.product ?? null,
        valueCents: row.valueCents ?? null,
        currency: row.currency ?? null,
        status: row.status,
        attempts: row.attempts,
        occurredAt: row.occurredAt,
        nextAttemptAt: row.nextAttemptAt ?? null,
        lastError: row.lastError ?? null,
        test: row.test === true,
        browserIdIssued: row.browserIdIssuedAt !== undefined,
        retryable: row.status === "failed" && now - row.occurredAt < SEND_WINDOW_MS && RETRYABLE_FAILURE.test(row.lastError ?? ""),
      })),
    };
  },
});

/** Sends a failed event again, with the same event id and time. Only for failures that weren't Meta refusing it. */
export const retry = staffMutation({
  args: { id: v.id("metaEvents") },
  adminOnly: true,
  handler: async (ctx, args) => {
    const row = await ctx.db.get(args.id);
    if (!row) throw userError("That event no longer exists.");
    if (row.status !== "failed") throw userError("Only a failed event can be sent again.");
    if (Date.now() - row.occurredAt >= SEND_WINDOW_MS) throw userError("This event is older than Meta's 7-day limit and can't be sent.");
    if (!RETRYABLE_FAILURE.test(row.lastError ?? "")) throw userError("Meta refused this event. Sending it again unchanged would be refused again.");
    await ctx.db.patch(row._id, { status: "pending", nextAttemptAt: undefined, updatedAt: Date.now() });
    await ctx.scheduler.runAfter(0, internal.metaConversions.deliver, { id: row._id });
    return null;
  },
});
