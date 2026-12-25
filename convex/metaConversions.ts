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
 *   Conversions API is never a way around a "no". Schedule (a demo booking, before any company exists) reads the
 *   choice the confirmation page's request carried (convex/lib/demo/schedule.ts).
 *
 *   One dataset. Each row records the dataset (META_PIXEL_ID) it was queued for and is only ever sent there:
 *   when META_PIXEL_ID changes, rows queued for the old dataset are withdrawn, never sent to the new one.
 *
 *   What Meta receives: the event name and id, its time, the Selestial page it happened on (path only), the
 *   owner's email hashed (SHA-256, normalized as Meta requires), the company id hashed, Meta's own browser
 *   cookies (_fbp, _fbc) and the browser's user agent when they were collected under that choice, and for a
 *   purchase its product, value and currency. For Schedule: the booking attendee's email hashed, and the same
 *   browser facts from the confirmation page. Never applicant, cleaner, customer or employee data, messages,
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
import { checkDataset, cleanUserAgent, deliveryState, eventSourceUrl, hashedEmail, hashedExternalId, metaConfig, RETRY_DELAYS_MS, sendEvents, SEND_WINDOW_MS, validFbc, validFbp, type ServerEvent } from "./lib/meta/capi";
import { chainConsent, chainTo, currentOf } from "./lib/demo/chain";
import { isPresenterDemo, isSandbox } from "./lib/presenter/identity";

/** The public site, where a demo is booked: SITE_ORIGIN on the deployment (https://www.selestial.io in production). */
function publicOrigin(): string {
  const value = process.env.SITE_ORIGIN?.trim().replace(/\/+$/, "") ?? "";
  return /^https:\/\/[a-z0-9.-]+$/i.test(value) ? value : "https://www.selestial.io";
}

const MINUTE = 60_000;
const STUCK_MS = 10 * MINUTE;

export type QueueInput = {
  eventName: MetaEventName;
  /** The business event's own opaque id, e.g. `purchase_<revenueEvents id>`. */
  eventId: string;
  /** The company the event is about; its journey holds the advertising choice. */
  companyId?: Id<"companies">;
  /** Schedule: the first booking of the chain. Its choice is passed as `adsAllowed`. */
  demoBookingId?: Id<"demoBookings">;
  /** Only without a company: the advertising choice the caller already checked. */
  adsAllowed?: boolean;
  occurredAt: number;
  sourcePath: string;
  product?: Product;
  valueCents?: number;
  currency?: string;
  revenueEventId?: Id<"revenueEvents">;
  details?: Doc<"metaEvents">["details"];
};

/** Fixed words only: letters, digits, dots, dashes and underscores. Anything else is dropped, not guessed at. */
const detailWord = (value: string | undefined) => {
  const clean = (value ?? "").replace(/[^A-Za-z0-9_.-]/g, "").slice(0, 60);
  return clean && !/\d{7,}/.test(clean) ? clean : undefined;
};

export function cleanDetails(details: QueueInput["details"]): Doc<"metaEvents">["details"] {
  if (!details) return undefined;
  const plan = detailWord(details.plan);
  const offer = detailWord(details.offer);
  const provider = detailWord(details.provider);
  const trialDays = typeof details.trialDays === "number" && Number.isInteger(details.trialDays) && details.trialDays > 0 && details.trialDays <= 90 ? details.trialDays : undefined;
  const out = { ...(plan ? { plan } : {}), ...(trialDays ? { trialDays } : {}), ...(offer ? { offer } : {}), ...(provider ? { provider } : {}) };
  return Object.keys(out).length ? out : undefined;
}

/**
 * Adds one event to the outbox, once. Called inside the mutation that records the business fact, so the two
 * can't disagree. Returns the row's event id and whether this call made it.
 */
export async function queueMetaEvent(ctx: MutationCtx, input: QueueInput): Promise<{ eventId: string; created: boolean; status: Doc<"metaEvents">["status"] }> {
  // The presenter demo and the sandbox are not customers. Nothing that happens there is sent, and no row is kept.
  if (isPresenterDemo() || isSandbox()) return { eventId: input.eventId, created: false, status: "suppressed_consent" };
  const existing = await ctx.db
    .query("metaEvents")
    .withIndex("by_event_id", (q) => q.eq("eventId", input.eventId))
    .first();
  if (existing) return { eventId: existing.eventId, created: false, status: existing.status };
  const companyId = input.companyId;
  const journey = companyId
    ? await ctx.db
        .query("acquisitionJourneys")
        .withIndex("by_company", (q) => q.eq("companyId", companyId))
        .first()
    : null;
  const adsAllowed = companyId ? journey?.adsAllowed === true : input.adsAllowed === true;
  const now = Date.now();
  const status: Doc<"metaEvents">["status"] = adsAllowed ? "pending" : "suppressed_consent";
  const datasetId = metaConfig().pixelId;
  const id = await ctx.db.insert("metaEvents", {
    eventId: input.eventId,
    eventName: input.eventName,
    ...(companyId ? { companyId } : {}),
    ...(input.demoBookingId ? { demoBookingId: input.demoBookingId } : {}),
    ...(datasetId ? { datasetId } : {}),
    ...(input.revenueEventId ? { revenueEventId: input.revenueEventId } : {}),
    ...(input.product ? { product: input.product } : {}),
    ...(input.valueCents !== undefined ? { valueCents: input.valueCents } : {}),
    ...(input.currency ? { currency: input.currency.toUpperCase() } : {}),
    ...(cleanDetails(input.details) ? { details: cleanDetails(input.details) } : {}),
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

/**
 * Rows made before each row recorded its dataset (December 12, 2026). Any such row still unsent is withdrawn rather
 * than sent, because which dataset it was meant for isn't known.
 */
export const DATASET_RECORDED_SINCE = Date.UTC(2026, 11, 12, 0, 0, 0);

/** Why a row must not go to the dataset configured now, or null when it may. */
export function datasetMismatch(row: Pick<Doc<"metaEvents">, "datasetId" | "createdAt">, pixelId: string | null): string | null {
  if (!pixelId) return null;
  if (row.datasetId === undefined) return row.createdAt < DATASET_RECORDED_SINCE ? "Queued before events recorded their dataset; not sent to the dataset configured now." : null;
  return row.datasetId === pixelId ? null : `Queued for dataset ${row.datasetId}; META_PIXEL_ID is now ${pixelId}, so it isn't sent to the new dataset.`;
}

/** Takes a row for sending, if it is due. Only one send can hold it. */
export const claim = internalMutation({
  args: { id: v.id("metaEvents") },
  handler: async (ctx, args): Promise<"claimed" | "not_due" | "held" | "too_old" | "withdrawn"> => {
    const row = await ctx.db.get(args.id);
    if (!row) return "not_due";
    const now = Date.now();
    const due = row.status === "pending" || row.status === "held" || (row.status === "retry" && (row.nextAttemptAt ?? 0) <= now) || (row.status === "sending" && row.updatedAt < now - STUCK_MS);
    if (!due) return "not_due";
    if (now - row.occurredAt > SEND_WINDOW_MS) {
      await ctx.db.patch(row._id, { status: "failed", lastError: "Older than Meta's 7-day limit for events; not sent.", nextAttemptAt: undefined, updatedAt: now });
      return "too_old";
    }
    const config = metaConfig();
    const mismatch = datasetMismatch(row, config.pixelId);
    if (mismatch) {
      await ctx.db.patch(row._id, { status: "withdrawn", lastError: mismatch, nextAttemptAt: undefined, updatedAt: now });
      return "withdrawn";
    }
    const state = deliveryState(config);
    if (!state.ok) {
      if (row.status !== "held") await ctx.db.patch(row._id, { status: "held", lastError: heldWords(state.reason), updatedAt: now });
      return "held";
    }
    // A row queued while no dataset was configured belongs to the first one it is sent to.
    await ctx.db.patch(row._id, { status: "sending", attempts: row.attempts + 1, ...(row.datasetId === undefined && config.pixelId ? { datasetId: config.pixelId } : {}), updatedAt: now });
    return "claimed";
  },
});

function heldWords(reason: "not_configured" | "switched_off" | "needs_test_code"): string {
  if (reason === "not_configured") return "Held: META_PIXEL_ID or META_CONVERSIONS_API_ACCESS_TOKEN isn't set on this backend.";
  if (reason === "switched_off") return "Held: META_CONVERSIONS_API_ENABLED isn't 1 on this backend.";
  return "Held: this isn't the production backend, and META_TEST_EVENT_CODE isn't set.";
}

/** What the send needs, read in one place. The owner's (or attendee's) email never leaves this function unhashed. */
type Material = { row: Doc<"metaEvents">; adsAllowed: boolean; withdrawn: string | null; email: string | null; fbp: string | null; fbc: string | null; userAgent: string | null };

export const material = internalQuery({
  args: { id: v.id("metaEvents") },
  handler: async (ctx, args): Promise<Material | null> => {
    const row = await ctx.db.get(args.id);
    if (!row) return null;
    if (row.demoBookingId) {
      const root = await ctx.db.get(row.demoBookingId);
      if (!root) return { row, adsAllowed: false, withdrawn: "The booking no longer exists.", email: null, fbp: null, fbc: null, userAgent: null };
      const current = await currentOf(ctx, root);
      const chain = await chainTo(ctx, current);
      const consent = chainConsent(chain);
      return {
        row,
        adsAllowed: consent?.adsAllowed === true,
        // Only a booking that is still on is a scheduled appointment.
        withdrawn: current.status === "accepted" ? null : current.status === "cancelled" ? "The booking was cancelled before the event was sent." : `The booking is ${current.status}, not confirmed.`,
        email: current.attendeeEmail ?? root.attendeeEmail ?? null,
        fbp: consent?.adsAllowed ? (consent.fbp ?? null) : null,
        fbc: consent?.adsAllowed ? (consent.fbc ?? null) : null,
        userAgent: consent?.userAgent ?? null,
      };
    }
    const companyId = row.companyId;
    if (!companyId) return { row, adsAllowed: false, withdrawn: "The event names neither a company nor a booking.", email: null, fbp: null, fbc: null, userAgent: null };
    const journey = await ctx.db
      .query("acquisitionJourneys")
      .withIndex("by_company", (q) => q.eq("companyId", companyId))
      .first();
    const owner = journey?.ownerMemberId ? await ctx.db.get(journey.ownerMemberId) : null;
    return {
      row,
      adsAllowed: journey?.adsAllowed === true,
      withdrawn: null,
      email: owner && owner.companyId === row.companyId ? owner.email : null,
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
      v.object({ kind: v.literal("withdrawn"), message: v.string() }),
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
    } else if (o.kind === "withdrawn") {
      await ctx.db.patch(row._id, { status: "withdrawn", lastError: o.message, nextAttemptAt: undefined, updatedAt: now });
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
/** What each kind of event is, in Meta's content_category. */
const CATEGORY: Record<Doc<"metaEvents">["eventName"], string> = {
  Schedule: "sales_call",
  CompleteRegistration: "signup",
  InitiateCheckout: "checkout",
  StartTrial: "trial",
  FirstApplicantReceived: "recruiting",
  Subscribe: "subscription",
  Purchase: "subscription",
  PlanUpgraded: "upgrade",
};

/**
 * The event's custom_data: what it was about, from the row alone. Values come only from Selestial's own
 * records (Autumn's quote for a checkout, Stripe's paid invoice for a payment); nothing is projected or guessed,
 * so an event without a known amount carries none.
 */
export function customData(row: Doc<"metaEvents">): NonNullable<ServerEvent["custom_data"]> {
  const d = row.details ?? {};
  const value = row.valueCents !== undefined && row.currency ? Math.round(row.valueCents) / 100 : undefined;
  const money = value !== undefined ? { value, currency: row.currency!.toUpperCase() } : {};
  const product = row.eventName === "Schedule" ? "platform" : row.product;
  const content = product ? { content_ids: [product], content_type: "product" as const } : {};
  const extra = { ...(d.plan ? { plan: d.plan } : {}), ...(d.trialDays ? { trial_days: d.trialDays } : {}), ...(d.offer ? { offer: d.offer } : {}) };
  const category = CATEGORY[row.eventName];
  switch (row.eventName) {
    case "Schedule":
      return { content_name: "selestial_call", content_category: category, ...content, ...(d.provider ? { booking_provider: d.provider } : {}) };
    case "CompleteRegistration":
      return { content_name: "company_registration", content_category: category, status: "registered", ...content };
    case "FirstApplicantReceived":
      return { content_name: "first_applicant", content_category: category, ...content };
    case "InitiateCheckout":
    case "StartTrial":
      return { ...money, content_name: d.plan ?? product ?? "plan", content_category: category, ...content, ...(product ? { contents: [{ id: product, quantity: 1 }], num_items: 1 } : {}), ...extra };
    case "Subscribe":
    case "Purchase":
    case "PlanUpgraded":
      return {
        ...money,
        content_name: d.plan ?? product ?? "plan",
        content_category: category,
        ...content,
        ...(product ? { contents: [{ id: product, quantity: 1, ...(value !== undefined ? { item_price: value } : {}) }], num_items: 1 } : {}),
        ...(row.revenueEventId ? { order_id: row.revenueEventId } : {}),
        ...extra,
      };
  }
}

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
      ...(row.companyId ? { external_id: [await hashedExternalId(row.companyId)] } : {}),
      ...(fbp ? { fbp } : {}),
      ...(fbc ? { fbc } : {}),
      ...(ua ? { client_user_agent: ua } : {}),
    },
  };
  event.custom_data = customData(row);
  return event;
}

export const deliver = internalAction({
  args: { id: v.id("metaEvents") },
  handler: async (ctx, args): Promise<string> => {
    const claimed: string = await ctx.runMutation(internal.metaConversions.claim, { id: args.id });
    if (claimed !== "claimed") return claimed;
    const m: Material | null = await ctx.runQuery(internal.metaConversions.material, { id: args.id });
    if (!m) return "missing";
    if (m.withdrawn) {
      await ctx.runMutation(internal.metaConversions.settle, { id: args.id, outcome: { kind: "withdrawn", message: m.withdrawn } });
      return "withdrawn";
    }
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
    // A booking happens on the public site; everything else in the workspace.
    const origin = m.row.eventName === "Schedule" ? publicOrigin() : (appOrigin() ?? "https://app.selestial.io");
    const event = await buildServerEvent({ row: m.row, email: m.email, fbp: m.fbp, fbc: m.fbc, userAgent: m.userAgent, origin });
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

// ── Selestial staff: tracking health (/sales/tracking) ─────────────────────────────────────────────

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
    const check = await ctx.db.query("metaConnectionChecks").withIndex("by_at").order("desc").first();
    const now = Date.now();
    // Rows still waiting that were queued for another dataset than the one configured now: they will be withdrawn.
    const otherDataset = recent.filter((row) => ["pending", "retry", "held", "sending"].includes(row.status) && datasetMismatch(row, config.pixelId) !== null).length;
    return {
      environment: config.environment,
      /** Public (the same id the Pixel uses on the website). Never the token. */
      datasetId: config.pixelId,
      pixelConfigured: config.pixelId !== null,
      tokenConfigured: config.token !== null,
      switchedOn: config.switchedOn,
      graphVersion: config.version,
      testMode: config.testEventCode !== null,
      delivering: state.ok,
      heldReason: state.ok ? null : state.reason,
      counts: { pending: count("pending") + count("sending") + count("retry"), held: count("held"), failed: count("failed"), accepted: count("accepted"), suppressedConsent: count("suppressed_consent"), suppressedDuplicate: count("suppressed_duplicate"), withdrawn: count("withdrawn"), otherDataset },
      lastCheck: check ? { ok: check.ok, datasetId: check.datasetId, datasetName: check.datasetName ?? null, message: check.message, at: check.at, current: check.datasetId === config.pixelId } : null,
      sampleSize: recent.length,
      lastAccepted: lastAccepted ? { eventName: lastAccepted.eventName, at: lastAccepted.acceptedAt ?? lastAccepted.updatedAt, test: lastAccepted.test === true } : null,
      events: recent.slice(0, 50).map((row) => ({
        id: row._id,
        eventName: row.eventName,
        eventId: row.eventId,
        company: row.companyId ? (companies.get(row.companyId) ?? "") : row.demoBookingId ? "Demo booking" : "",
        datasetId: row.datasetId ?? null,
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

/** Records an admin's connection check (below). */
export const recordCheck = internalMutation({
  args: { staffId: v.id("staff"), datasetId: v.union(v.string(), v.null()), ok: v.boolean(), datasetName: v.optional(v.string()), message: v.string() },
  handler: async (ctx, args) => {
    await ctx.db.insert("metaConnectionChecks", { datasetId: args.datasetId, ok: args.ok, ...(args.datasetName ? { datasetName: args.datasetName } : {}), message: args.message.slice(0, 300), checkedBy: args.staffId, at: Date.now() });
  },
});

export const runCheck = internalAction({
  args: { staffId: v.id("staff") },
  handler: async (ctx, args): Promise<boolean> => {
    const config = metaConfig();
    const result = await checkDataset(config);
    const message = result.ok
      ? `Meta accepted a test event for dataset ${result.datasetId}${result.name ? ` (${result.name})` : ""}. It shows under Test Events only.${result.readable ? "" : " The token can send but not read the dataset's settings, which delivery doesn't need."}`
      : result.message;
    await ctx.runMutation(internal.metaConversions.recordCheck, { staffId: args.staffId, datasetId: config.pixelId, ok: result.ok, ...(result.ok && result.name ? { datasetName: result.name } : {}), message });
    return result.ok;
  },
});

/**
 * HQ › Sales › Ad tracking "Check connection" (admins): sends Meta one test event (never a conversion) with the server
 * token, to prove it can deliver to the configured dataset. The answer appears in the health panel (lastCheck); never the token.
 */
export const checkConnection = staffMutation({
  args: {},
  adminOnly: true,
  handler: async (ctx) => {
    await ctx.scheduler.runAfter(0, internal.metaConversions.runCheck, { staffId: ctx.staff._id });
    return null;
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
