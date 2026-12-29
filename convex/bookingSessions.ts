/**
 * A customer working on their own booking, through the private link (convex/lib/booking/tokens.ts).
 * Every function here is a `bookingQuery` or `bookingMutation`: the token is the only authorization, no
 * id in the arguments is trusted, and nothing reaches another session or another company.
 *
 * Each change is checked against the published services and the company's rules, then every state is
 * worked out again (`recalc`). Prices always come from the engine; times always from capacity; paid
 * only from Stripe through Finance.
 */
import { v } from "convex/values";

import { internal } from "./_generated/api";
import type { Doc } from "./_generated/dataModel";
import type { MutationCtx } from "./_generated/server";
import { localParts } from "./lib/availability";
import { bookingMutation, bookingQuery } from "./lib/builders";
import { CALENDAR_VISIT_READ, candidateStarts, dayStartOf, loadSupply, occupied, releaseHolds, slotOf, spareCrew, hasSupply, holdLive } from "./lib/booking/capacity";
import { holdTimes, needOf } from "./lib/booking/holding";
import { inWindow, secondDays } from "./lib/booking/pairQuote";
import { daysWords } from "./lib/booking/pairs";
import { calendarBusy, isBusy } from "./lib/google/busy";
import { checkAnswer, plain } from "./lib/booking/definition";
import { closeUnpaidCheckout, moneyMoving, partlyPaid } from "./lib/booking/checkout";
import { CODE_LIFE, CODE_SENT_WORDS, CODE_TRIES, creditCodeHash, usableCredits } from "./lib/booking/credit";
import { funnel, offerKind } from "./lib/booking/funnel";
import { commitBooking, finishPaid, finishTest, submitRequest } from "./lib/booking/handoff";
import { bathroomsOk, cardFor, choicesNeeded, ROOM_LIMITS, sizeNeedsRequest, waitlistWords } from "./lib/booking/logic";
import { earliestOn, sameDayOpen, termsAccepted } from "./lib/booking/sameDay";
import { spacesOf } from "./lib/services/spaces";
import { checkBookingPayment, grantFor, startBookingPayment } from "./lib/booking/payments";
import { customerKind, ensureCustomer, ensureProperty } from "./lib/booking/handoff";
import { extendHolds } from "./lib/booking/capacity";
import { matchesAccepted } from "./lib/booking/logic";
import { autopayOffer, choiceQuote, currentArea, finishReason, holdOffer, inArea, load, openTeamFor, questionsOf, recalc, requestReason, REQUEST_WORDS, view as sessionView, type Loaded } from "./lib/booking/session";
import { capabilityOn } from "./lib/booking/capabilities";
import { canEmail } from "./lib/booking/mailbox";
import { queueCreditCode } from "./lib/booking/messages";
import { codeFor, ownCode, tidyCode } from "./lib/booking/referral";
import { newCode } from "./lib/cleaners/portal";
import { sha256 } from "./lib/agreements/hash";
import { checkedKey, closeSessionForms, enterCard, formByKey, formView, openSaveForm, squareForm } from "./lib/finance/cardForms";
import { formOf, openHoldForm } from "./lib/finance/holdCustomer";
import { payWithCard } from "./squareCards";
import { authorizationFor, stop } from "./lib/finance/savedCard";
import { newToken, revokeBookingLinks, tokenHash } from "./lib/booking/tokens";
import { userError } from "./lib/errors";
import { recordEvent } from "./lib/events";
import { allow } from "./lib/rateLimit";
import { stripeConfig } from "./lib/finance/stripe";
import { liveTaskByKey, openTask } from "./lib/taskState";
import { bookingPostalCode } from "./lib/booking/area";
import { settingsRow } from "./lib/booking/settings";
import { textConsentFor } from "./lib/texting/pages";
import { email as checkedEmail } from "./lib/text";
import { addLocalDays, startOfLocalDay } from "./lib/time";

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;

// ── Reading ──────────────────────────────────────────────────────────────────────────────────────

export const view = bookingQuery({
  args: {},
  handler: async (ctx) => {
    if (!ctx.booking) return { ended: true as const, company: null };
    const { session, company, open } = ctx.booking;
    if (!open) return { ended: true as const, company: company.name };
    return { ended: false as const, ...(await sessionView(ctx, session, company)) };
  },
});

function window(L: Loaded) {
  const s = L.settings.scheduling;
  const now = Date.now();
  // Today can open sooner than the ordinary notice, when the Owner gave it a notice of its own.
  return { now, earliest: now + Math.min(s.noticeHours, s.sameDay?.noticeHours ?? s.noticeHours) * HOUR, until: addLocalDays(startOfLocalDay(now, L.company.timezone), s.horizonDays + 1, L.company.timezone) };
}

/** Asked for the second of two visits sold together. Absent: the only visit, or the first. */
const secondVisit = v.optional(v.literal(2));

/**
 * The days the second visit may fall on: inside the offer's days after the first, whatever the form's own horizon is, so
 * a first visit near its end can still have its second. Empty before there is a first.
 */
function secondWindow(L: Loaded, session: Doc<"bookingSessions">, quote: Awaited<ReturnType<typeof choiceQuote>>) {
  const { now, earliest } = window(L);
  if (!session.schedule || !quote?.pair) return { now, earliest, until: earliest };
  const { from, through } = secondDays(session.schedule.date, quote.pair);
  return { now, earliest: Math.max(earliest, dayStartOf(from, L.company.timezone)!), until: addLocalDays(dayStartOf(through, L.company.timezone)!, 1, L.company.timezone) };
}

/** Days customers can book in the horizon, each with whether any time is open. */
export const days = bookingQuery({
  args: { visit: secondVisit },
  handler: async (ctx, args) => {
    if (!ctx.booking?.open) return null;
    const { session, company } = ctx.booking;
    const L = await load(ctx, session, company);
    if (currentArea(session, L) === false) return null;
    // The price worked out for this read, not the one saved: a rule changed since decides what the calendar can promise.
    const quote = await choiceQuote(ctx, session, L);
    // The second visit's days are counted from the first, so there are none before it has one.
    if (args.visit === 2 && !(session.schedule && quote?.pair)) return { capacity: false, days: [] };
    const n = needOf(L, session, quote, args.visit);
    const tz = company.timezone;
    const { now, earliest, until } = args.visit === 2 ? secondWindow(L, session, quote) : window(L);
    // The whole horizon at once, nearest visits first: a day past what was read isn't shown as open (platform review P3-066).
    const supply = n && L.settings.scheduling.mode === "capacity" ? await loadSupply(ctx, company, earliest, until, { visits: CALENDAR_VISIT_READ, openTeam: openTeamFor(L, session), need: n }) : null;
    const capacity = Boolean(supply && hasSupply(supply)) && requestReason(session, L, quote) === null;
    // Busy times on the Owner's Google calendars are not offered (convex/lib/google/busy.ts).
    const busy = await calendarBusy(ctx, company._id, earliest, until);
    const elapsed = n?.elapsedMinutes ?? 60;
    const mine = (args.visit === 2 ? session.followUp : session.schedule)?.holdId;
    const out: { date: string; available: boolean; sameDay?: true }[] = [];
    for (let day = startOfLocalDay(earliest, tz); day < until; day = addLocalDays(day, 1, tz)) {
      const date = localParts(day + 12 * HOUR, tz).day;
      const from = earliestOn(L, args.visit === 2 ? null : (quote?.serviceKey ?? null), date, now);
      // Today is sold only as a time that is kept (lib/booking/sameDay.ts).
      const open = from !== null && (!from.sameDay || capacity);
      const starts = !open ? [] : candidateStarts({ date, hours: L.business.hours, slotMinutes: L.settings.scheduling.slotMinutes, earliest: from.at, need: { elapsedMinutes: elapsed }, timezone: tz }).filter((at) => !isBusy(busy, { startsAt: at, endsAt: at + elapsed * 60_000 }));
      const available = starts.length > 0 && (!capacity || !n || starts.some((at) => spareCrew(supply!, occupied(at, n), n, mine) >= n.crew));
      out.push({ date, available, ...(open && from.sameDay && available ? { sameDay: true as const } : {}) });
    }
    return { capacity, days: out };
  },
});

/** The start times for one date, with which are open right now. */
export const slots = bookingQuery({
  args: { date: v.string(), visit: secondVisit },
  handler: async (ctx, args) => {
    if (!ctx.booking?.open) return null;
    const { session, company } = ctx.booking;
    const L = await load(ctx, session, company);
    const quote = await choiceQuote(ctx, session, L);
    const n = needOf(L, session, quote, args.visit);
    if (!n || dayStartOf(args.date, company.timezone) === null || currentArea(session, L) === false) return [];
    const { now, earliest, until } = args.visit === 2 ? secondWindow(L, session, quote) : window(L);
    const tz = company.timezone;
    if (args.visit === 2 && !(session.schedule && quote?.pair && inWindow(session.schedule.date, args.date, quote.pair))) return [];
    const from = earliestOn(L, args.visit === 2 ? null : quote!.serviceKey, args.date, now);
    if (!from) return [];
    const mine = (args.visit === 2 ? session.followUp : session.schedule)?.holdId;
    const starts = candidateStarts({ date: args.date, hours: L.business.hours, slotMinutes: L.settings.scheduling.slotMinutes, earliest: from.at, need: n, timezone: tz }).filter((at) => at < until);
    const capacity = L.settings.scheduling.mode === "capacity" && requestReason(session, L, quote) === null;
    const supply = capacity ? await loadSupply(ctx, company, starts[0] ?? earliest, (starts[starts.length - 1] ?? earliest) + 24 * HOUR, { openTeam: openTeamFor(L, session), need: n }) : null;
    const counting = Boolean(supply && hasSupply(supply));
    if (from.sameDay && !counting) return [];
    // A time on a busy block of the Owner's Google Calendar is shown as taken (convex/lib/google/busy.ts).
    const busy = starts.length ? await calendarBusy(ctx, company._id, starts[0]!, starts[starts.length - 1]! + n.elapsedMinutes * 60_000) : [];
    const free = (at: number) => !isBusy(busy, { startsAt: at, endsAt: at + n.elapsedMinutes * 60_000 });
    return starts.map((at) => slotOf(at, n.windowMinutes, tz, free(at) && (!counting || spareCrew(supply!, occupied(at, n), n, mine) >= n.crew))).map((slot) => ({ ...slot, preferredOnly: !counting }));
  },
});

/** One payment this session started, as the card form needs it. */
export const paymentAttempt = bookingQuery({
  args: { paymentId: v.id("payments") },
  handler: async (ctx, args) => {
    if (!ctx.booking?.open) return null;
    const { session } = ctx.booking;
    const payment = await ctx.db.get(args.paymentId);
    if (!payment || !session.invoiceId || payment.companyId !== session.companyId || payment.invoiceId !== session.invoiceId) return null;
    if (payment.square) {
      return {
        status: payment.status,
        preparing: !payment.square.card && (payment.status === "awaiting_customer" || payment.status === "checking") && !payment.square.checkoutUrl,
        amountCents: payment.amountCents,
        problem: payment.problem ?? null,
        clientSecret: null,
        publishableKey: null,
        accountId: null,
        // Square's own card form on this page, when the card is also kept for a hold.
        squareForm: payment.square.card && payment.status === "awaiting_customer" ? squareForm(payment.square.locationId) : null,
        // Square's hosted checkout, only while this attempt can still be paid.
        checkoutUrl: payment.status === "awaiting_customer" && payment.square.checkoutUrl ? payment.square.checkoutUrl : null,
      };
    }
    if (!payment.stripe) return null;
    const config = stripeConfig();
    const ready = payment.status === "awaiting_customer" && Boolean(payment.stripe.paymentIntentId && payment.stripe.clientSecret);
    return {
      status: payment.status,
      preparing: payment.status === "awaiting_customer" && !payment.stripe.paymentIntentId,
      amountCents: payment.amountCents,
      problem: payment.problem ?? null,
      clientSecret: ready ? payment.stripe.clientSecret! : null,
      publishableKey: ready ? (config?.publishableKey ?? null) : null,
      accountId: ready ? payment.stripe.accountId : null,
      squareForm: null,
      checkoutUrl: null,
    };
  },
});

// ── Changing ─────────────────────────────────────────────────────────────────────────────────────

async function reached(ctx: MutationCtx, session: Doc<"bookingSessions">, step: Doc<"bookingSessions">["step"], completed: Doc<"bookingSessions">["step"]) {
  const order = ["location", "size", "service", "details", "checkout", "confirmation"];
  if (order.indexOf(step) > order.indexOf(session.step)) await ctx.db.patch(session._id, { step });
  await ctx.db.patch(session._id, { lastSeenAt: Date.now() });
  await funnel(ctx, session, "step_completed", { step: completed });
}

/**
 * What the customer pays for can't change once money is moving: a payment that is processing or received
 * is for exactly this booking, and changes go through the company. A card form that was opened but not
 * finished is cancelled, so it can't be completed for the old choice.
 */
async function beforeChanging(ctx: MutationCtx & { session: Doc<"bookingSessions">; company: Doc<"companies"> }) {
  const state = ctx.session.paymentState;
  if (state === "processing" || state === "succeeded" || (await partlyPaid(ctx, ctx.session))) {
    const L = await load(ctx, ctx.session, ctx.company);
    throw userError(`Your payment for this booking has been received, so it can't be changed here. Please contact ${L.settings.profile.displayName || ctx.company.name} to change it.`);
  }
  // A declined card's form is still open at the provider and could still be paid, so it is closed like one never finished.
  if ((state === "started" || state === "failed") && ctx.session.invoiceId) {
    await closeUnpaidCheckout(ctx, ctx.session, "The booking changed before it was paid.");
    await ctx.db.patch(ctx.session._id, { paymentId: undefined, paymentState: "pending" });
  }
  // A card form was for the terms as they were.
  if (ctx.session.hold) await closeSessionForms(ctx, ctx.session.companyId, ctx.session._id);
  // A test's pretend payment was for the booking as it was.
  if (state === "simulated") await ctx.db.patch(ctx.session._id, { paymentState: "pending" });
}

/** Prices, times and details are for places the company serves, checked against its coverage as it is now. */
function mustBeServed(session: Doc<"bookingSessions">, L: Loaded) {
  if (!session.postalCode) throw userError("Enter your ZIP code first.");
  if (currentArea(session, L) === false) throw userError(`We don't currently serve ${session.address ? "this address" : session.postalCode}. Change the ZIP code to continue.`);
}

export const setLocation = bookingMutation({
  args: { postalCode: v.string() },
  handler: async (ctx, args) => {
    await beforeChanging(ctx);
    const postal = bookingPostalCode(args.postalCode);
    if (!postal) throw userError("Enter a valid ZIP code.");
    const L = await load(ctx, ctx.session, ctx.company);
    // Choosing a ZIP code again after an exact address was refused starts the address over too.
    const changed = postal !== ctx.session.postalCode || (ctx.session.address !== undefined && currentArea(ctx.session, L) === false);
    const area = inArea(L.business, !changed && ctx.session.address?.postalCode === postal ? ctx.session.address : postal);
    await ctx.db.patch(ctx.session._id, {
      postalCode: postal, inArea: area,
      ...(changed ? { address: undefined, areaLookup: undefined, accessNotes: undefined, accessAnswered: undefined, accepted: undefined, acceptanceId: undefined, propertyId: undefined, versionNotice: undefined } : {}),
    });
    // A new area can change the price and who can come, so the reserved time goes.
    if (changed && ctx.session.schedule) {
      await releaseHolds(ctx, ctx.companyId, ctx.session._id);
      await ctx.db.patch(ctx.session._id, { schedule: undefined, followUp: undefined, ...(area === false ? {} : { versionNotice: "Your ZIP code changed, so please pick a time again." }) });
    }
    if (area === undefined && ctx.session.zipPlace?.postalCode !== postal) await ctx.scheduler.runAfter(0, internal.coverage.locateSessionZip, { sessionId: ctx.session._id });
    await recalc(ctx, ctx.session._id);
    return { inArea: area };
  },
});

export const setContact = bookingMutation({
  args: { firstName: v.string(), lastName: v.string(), email: v.string(), phone: v.string(), textOk: v.boolean(), textVersion: v.optional(v.number()) },
  handler: async (ctx, args) => {
    const L = await load(ctx, ctx.session, ctx.company);
    // Outside the service area, details are taken only as a question about future service, and only when the Owner allows it.
    if (currentArea(ctx.session, L) === false && L.def.behavior.outOfArea !== "request") throw userError(`We don't currently serve ${ctx.session.postalCode}. Change the ZIP code to continue.`);
    const digits = args.phone.replace(/\D/g, "");
    if (digits.length < 10 || digits.length > 15) throw userError("Enter a phone number we can reach you on.");
    // A yes to texts counts only against the wording on screen, and only while it is still the published version.
    let textVersion: number | undefined;
    if (args.textOk) {
      const wording = await textConsentFor(ctx, ctx.session.companyId, (await settingsRow(ctx, ctx.session.companyId))?.handle);
      if (!wording || wording.version !== args.textVersion) throw userError("The text message wording just changed. Reload the page to see it, then try again.");
      textVersion = wording.version;
    }
    const contact = {
      firstName: plain(args.firstName, "First name", 60, false),
      lastName: plain(args.lastName, "Last name", 60, false),
      email: checkedEmail(args.email),
      phone: digits.length === 10 ? `+1${digits}` : `+${digits}`,
      textOk: args.textOk,
      ...(textVersion !== undefined ? { textVersion } : {}),
    };
    // Another email isn't the one the code went to: the credit it opened is let go.
    const other = ctx.session.verified && ctx.session.contact?.email.trim().toLowerCase() !== contact.email.trim().toLowerCase();
    if (other) await beforeChanging(ctx);
    await ctx.db.patch(ctx.session._id, { contact, ...(other ? { verified: undefined, customerId: undefined, propertyId: undefined } : {}) });
    await reached(ctx, ctx.session, "size", "location");
    await recalc(ctx, ctx.session._id);
    return { ok: true };
  },
});

const number = (value: number | undefined, label: string, max: number, step = 1): number | undefined => {
  if (value === undefined) return undefined;
  if (!Number.isFinite(value) || value < 0 || value > max || Math.round(value / step) * step !== value) throw userError(`${label} doesn't look right.`);
  return value;
};

export const setHome = bookingMutation({
  args: { sizeKey: v.optional(v.string()), area: v.optional(v.number()), bedrooms: v.optional(v.number()), bathrooms: v.optional(v.number()), halfBaths: v.optional(v.number()), beds: v.optional(v.number()), units: v.optional(v.number()) },
  handler: async (ctx, args) => {
    await beforeChanging(ctx);
    const L = await load(ctx, ctx.session, ctx.company);
    mustBeServed(ctx.session, L);
    const home = { ...ctx.session.home };
    if (args.sizeKey !== undefined) {
      const card = L.plan.area?.kind === "cards" ? [...L.plan.area.cards].find((c) => c.key === args.sizeKey) : null;
      const custom = L.plan.area?.kind === "cards" && L.plan.area.customQuoteFrom !== null && args.sizeKey === `area-${L.plan.area.customQuoteFrom}-custom`;
      if (!card && !custom) throw userError("Choose one of the sizes shown.");
      home.sizeKey = args.sizeKey;
      home.area = card ? card.facts.area : (L.plan.area as { customQuoteFrom: number }).customQuoteFrom;
      home.areaTo = card?.facts.areaTo;
      delete home.exact;
    }
    if (args.area !== undefined) {
      home.area = number(args.area, "The size", 1_000_000);
      if (!home.area) throw userError("The size doesn't look right.");
      delete home.sizeKey;
      delete home.areaTo;
      delete home.exact;
      // Typed under the ranges: it is in one of them, or past what is priced online.
      const cards = L.plan.area?.kind === "cards" ? L.plan.area : null;
      if (cards) {
        const past = cards.customQuoteFrom !== null && home.area! >= cards.customQuoteFrom;
        const card = cardFor(cards.cards, home.area!);
        home.sizeKey = past ? `area-${cards.customQuoteFrom}-custom` : card?.key;
        home.areaTo = past ? undefined : card?.facts.areaTo;
        home.exact = true;
      }
    }
    if (args.bedrooms !== undefined) home.bedrooms = number(args.bedrooms, "Bedrooms", ROOM_LIMITS.bedrooms);
    if (args.bathrooms !== undefined) {
      if (!bathroomsOk(args.bathrooms + (args.halfBaths ?? 0) * 0.5)) throw userError("Bathrooms doesn't look right.");
      home.bathrooms = number(args.bathrooms, "Bathrooms", ROOM_LIMITS.bathrooms);
      home.halfBaths = number(args.halfBaths ?? 0, "Half baths", 5);
    }
    if (args.beds !== undefined) home.beds = number(args.beds, "Beds", 40);
    if (args.units !== undefined) {
      if (!Number.isInteger(args.units) || args.units < 1 || args.units > 100) throw userError("Choose how many.");
      home.units = args.units;
    }
    await ctx.db.patch(ctx.session._id, { home });
    // The time is held again for the visit's new length and crew, or let go (lib/booking/holding.ts settleTime).
    const after = await recalc(ctx, ctx.session._id);
    await reached(ctx, after, "service", "size");
    return { request: finishReason(after, L, after.quote ?? null), oversize: sizeNeedsRequest(L.plan, after.home, L.def.behavior.customQuoteAboveArea) };
  },
});

export const selectService = bookingMutation({
  args: {
    serviceKey: v.string(),
    /** A two-visit offer of this form, by id. `serviceKey` is then its first service. */
    pairId: v.optional(v.string()),
    /** A plan's first visit is this service instead, one the form offers for it. */
    firstKey: v.optional(v.string()),
    condition: v.optional(v.string()),
    schedule: v.optional(v.string()),
    units: v.optional(v.number()),
    /** For a focused clean. Absent: the ones picked here before, if any. */
    spaces: v.optional(v.array(v.object({ id: v.string(), quantity: v.number() }))),
    addOns: v.array(v.object({ id: v.string(), quantity: v.number() })),
    answers: v.record(v.string(), v.union(v.string(), v.number(), v.boolean())),
  },
  handler: async (ctx, args) => {
    await beforeChanging(ctx);
    const L = await load(ctx, ctx.session, ctx.company);
    mustBeServed(ctx.session, L);
    const pair = args.pairId === undefined ? null : L.pairs.find((p) => p.pair.id === args.pairId && p.first.service.key === args.serviceKey);
    if (pair === undefined) throw userError("That offer isn't available any more. Please choose another.");
    const row = pair ? pair.first : L.offered.find((r) => r.service.key === args.serviceKey);
    if (!row) throw userError("That service isn't offered here.");
    const spec = row.spec;
    if (pair && args.schedule !== undefined) throw userError("Two visits are booked together. Choose a single service to repeat it.");
    if (L.policyFor({ serviceKey: row.service.key, pairId: args.pairId }).missing) throw userError("The payment terms for this service are unavailable. Choose another, or contact the company.");
    if (args.condition !== undefined && !spec.modifiers.condition.levels.some((l) => l.id === args.condition)) throw userError("Choose one of the conditions shown.");
    if (args.firstKey !== undefined && (pair || row.offered.repeat?.firstKey !== args.firstKey || !L.firsts.some((r) => r.service.key === args.firstKey))) throw userError("That first visit isn't offered any more. Please choose again.");
    if (args.schedule !== undefined && !spec.modifiers.recurring.options.some((o) => o.schedule === args.schedule)) throw userError("Choose one of the schedules shown.");
    for (const a of args.addOns) {
      const addOn = spec.addOns.find((x) => x.id === a.id);
      if (!addOn) throw userError("Choose from the extras shown.");
      if (!Number.isInteger(a.quantity) || a.quantity < 0 || a.quantity > addOn.maxQuantity) throw userError(`Choose up to ${addOn.maxQuantity} of "${addOn.label}".`);
    }
    const sold = spacesOf(spec);
    for (const chosen of args.spaces ?? []) {
      const space = sold.find((row) => row.id === chosen.id);
      if (!space) throw userError("Choose from the spaces shown.");
      if (!Number.isInteger(chosen.quantity) || chosen.quantity < 0 || chosen.quantity > space.maxQuantity) throw userError(`Choose up to ${space.maxQuantity} of "${space.label}".`);
    }
    const before = ctx.session.spacesBefore ?? [];
    const spaces = sold.length ? (args.spaces ?? before.find((row) => row.serviceKey === args.serviceKey)?.spaces ?? []).filter((row) => row.quantity > 0 && sold.some((space) => space.id === row.id)) : undefined;
    if (args.units !== undefined && (!Number.isInteger(args.units) || args.units < 1 || args.units > 100)) throw userError("Choose how many.");
    // Answers to the service's own questions, kept by question id so another service asking the same reuses them.
    const answers = { ...(ctx.session.selection?.answers ?? {}) };
    for (const [id, value] of Object.entries(args.answers)) {
      const q = spec.questions.find((x) => x.id === id);
      if (!q) continue;
      if (q.kind === "number" && (typeof value !== "number" || !Number.isFinite(value) || value < 0 || value > 100_000)) throw userError(`"${q.label}" needs a number.`);
      if (q.kind === "choice" && (typeof value !== "string" || !q.options.includes(value))) throw userError(`Choose an answer for "${q.label}".`);
      if (q.kind === "yes_no" && typeof value !== "boolean") throw userError(`Answer "${q.label}" with yes or no.`);
      answers[id] = typeof value === "string" ? plain(value, q.label, 500) : value;
    }
    await ctx.db.patch(ctx.session._id, {
      selection: { serviceKey: args.serviceKey, ...(pair ? { pairId: pair.pair.id } : {}), ...(args.firstKey ? { firstKey: args.firstKey } : {}), ...(args.condition ? { condition: args.condition } : {}), ...(args.schedule ? { schedule: args.schedule } : {}), ...(args.units !== undefined ? { units: args.units } : {}), ...(spaces ? { spaces } : {}), addOns: args.addOns.filter((a) => a.quantity > 0), answers },
      ...(spaces ? { spacesBefore: [...before.filter((row) => row.serviceKey !== args.serviceKey), { serviceKey: args.serviceKey, spaces }].slice(-12) } : {}),
    });
    const after = await recalc(ctx, ctx.session._id);
    if (after.quote) await funnel(ctx, after, "quote_calculated", { amountCents: after.quote.grandTotalCents ?? undefined });
    if (ctx.session.selection?.serviceKey !== args.serviceKey || ctx.session.selection?.pairId !== args.pairId || ctx.session.selection?.schedule !== args.schedule) await funnel(ctx, after, "offer_selected", { detail: offerKind(after.quote) });
    // What the card should bring into view next, before the calendar.
    return { outcome: after.quote?.outcome ?? null, grandTotalCents: after.quote?.grandTotalCents ?? null, needs: choicesNeeded(spec, after.selection ?? null) };
  },
});

/** Holds an available time for this session. Checked again here; a time taken a moment ago is refused. */
export const chooseTime = bookingMutation({
  args: { startsAt: v.number(), visit: secondVisit },
  handler: async (ctx, args) => {
    if (args.visit === 2) return chooseSecond(ctx, args.startsAt);
    await beforeChanging(ctx);
    const L = await load(ctx, ctx.session, ctx.company);
    mustBeServed(ctx.session, L);
    const tz = ctx.company.timezone;
    const { now, until } = window(L);
    const date = localParts(args.startsAt, tz).day;
    const from = earliestOn(L, ctx.session.selection?.serviceKey ?? null, date, now);
    // The price on that day decides whether a crew can be reserved: a service priced by how busy the day is has no firm
    // price until there is one.
    const wanted = { ...ctx.session, schedule: { date, startsAt: args.startsAt, windowMinutes: 0, preferredOnly: false, ...(from?.sameDay ? { sameDay: true } : {}) } };
    const quote = await choiceQuote(ctx, wanted, L);
    const n = needOf(L, ctx.session, quote);
    if (!quote || !n) throw userError("Choose a service first.");
    const starts = from ? candidateStarts({ date, hours: L.business.hours, slotMinutes: L.settings.scheduling.slotMinutes, earliest: from.at, need: n, timezone: tz }) : [];
    if (!starts.includes(args.startsAt) || args.startsAt >= until) throw userError("That time can't be booked. Please choose another.");
    const span = { startsAt: args.startsAt, endsAt: args.startsAt + n.elapsedMinutes * 60_000 };
    if (isBusy(await calendarBusy(ctx, ctx.companyId, span.startsAt, span.endsAt), span)) return { ok: false, why: "That time was just taken. Please choose another." };
    const supply = L.settings.scheduling.mode === "capacity" ? await loadSupply(ctx, ctx.company, args.startsAt - HOUR, args.startsAt + 24 * HOUR, { openTeam: openTeamFor(L, ctx.session), need: n }) : null;
    const counting = Boolean(supply && hasSupply(supply)) && requestReason(wanted, L, quote) === null;
    // Nobody to keep today for: it isn't sold as a request, with or without its charge.
    if (!counting && from?.sameDay) return { ok: false, why: "Today can't be reserved. Please choose another day." };
    if (!counting) {
      await releaseHolds(ctx, ctx.companyId, ctx.session._id);
      await ctx.db.patch(ctx.session._id, { schedule: { date, startsAt: args.startsAt, windowMinutes: n.windowMinutes, preferredOnly: true }, ...(ctx.session.followUp ? { followUp: { date: ctx.session.followUp.date, startsAt: ctx.session.followUp.startsAt, windowMinutes: ctx.session.followUp.windowMinutes, preferredOnly: true } } : {}), versionNotice: undefined });
    } else {
      // The time already held is kept unless this one is taken. A second visit's stays while it is still in its days
      // (holding.ts settleTime).
      const held = await holdTimes(ctx, ctx.session, L, [{ visit: 1, serviceKey: quote.serviceKey, need: n, at: { date, startsAt: args.startsAt, sameDay: from?.sameDay } }]);
      if (!held.ok) return { ok: false, why: held.why };
    }
    const after = await recalc(ctx, ctx.session._id);
    await funnel(ctx, after, "schedule_selected");
    if (after.capacityState === "held") await funnel(ctx, after, "time_held");
    return { ok: true, preferredOnly: !counting };
  },
});

/**
 * Holds the second visit's time beside the first. Both are kept, or nothing changes: when the first one's hold has ended,
 * it is taken again in the same step, and the second isn't taken without it.
 */
async function chooseSecond(ctx: MutationCtx & { session: Doc<"bookingSessions">; company: Doc<"companies">; companyId: Doc<"companies">["_id"] }, startsAt: number) {
  await beforeChanging(ctx);
  const L = await load(ctx, ctx.session, ctx.company);
  mustBeServed(ctx.session, L);
  const first = ctx.session.schedule;
  const tz = ctx.company.timezone;
  const date = localParts(startsAt, tz).day;
  const wanted = { ...ctx.session, followUp: { date, startsAt, windowMinutes: 0, preferredOnly: false } };
  const quote = await choiceQuote(ctx, wanted, L);
  if (!quote?.pair) throw userError("Choose an offer with two visits first.");
  if (!first) throw userError("Choose the first visit's time first.");
  if (!inWindow(first.date, date, quote.pair)) return { ok: false, why: `The second visit has to be ${daysWords(quote.pair)} after the first. Please choose another day.` };
  const n = needOf(L, ctx.session, quote, 2);
  const firstNeed = needOf(L, ctx.session, quote, 1);
  if (!n || !firstNeed) throw userError("Choose a service first.");
  const { now, earliest } = secondWindow(L, ctx.session, quote);
  const from = earliestOn(L, null, date, now);
  const starts = from ? candidateStarts({ date, hours: L.business.hours, slotMinutes: L.settings.scheduling.slotMinutes, earliest: Math.max(from.at, earliest), need: n, timezone: tz }) : [];
  if (!starts.includes(startsAt)) throw userError("That time can't be booked. Please choose another.");
  const span = { startsAt, endsAt: startsAt + n.elapsedMinutes * 60_000 };
  if (isBusy(await calendarBusy(ctx, ctx.companyId, span.startsAt, span.endsAt), span)) return { ok: false, why: "That time was just taken. Please choose another." };
  if (first.preferredOnly || requestReason(wanted, L, quote) !== null) {
    await ctx.db.patch(ctx.session._id, { followUp: { date, startsAt, windowMinutes: n.windowMinutes, preferredOnly: true }, versionNotice: undefined });
  } else {
    const live = holdLive(first.holdId ? await ctx.db.get(first.holdId) : null);
    const held = await holdTimes(ctx, ctx.session, L, [...(live ? [] : [{ visit: 1 as const, serviceKey: quote.serviceKey, need: firstNeed, at: first }]), { visit: 2, serviceKey: quote.pair.second.serviceKey, need: n, at: { date, startsAt } }]);
    if (!held.ok) return { ok: false, why: held.visit === 1 ? "The first visit's time ended and was taken. Please choose it again." : held.why };
  }
  const after = await recalc(ctx, ctx.session._id);
  await funnel(ctx, after, "schedule_selected");
  if (after.capacityState === "held") await funnel(ctx, after, "time_held");
  return { ok: true, preferredOnly: after.followUp?.preferredOnly === true };
}

/**
 * The customer accepts the price, what is due today and the arrival time. Any of them moving since it was drawn is
 * refused with the new terms. `startsAt` and `termsHash` say what was on screen; they are optional, like `dueNowCents`,
 * only for a page that was open before they were added.
 */
export const acceptQuote = bookingMutation({
  args: { inputHash: v.string(), grandTotalCents: v.number(), dueNowCents: v.optional(v.number()), startsAt: v.optional(v.number()), /** The second visit's, for two visits sold together. */ followUpStartsAt: v.optional(v.number()), termsHash: v.optional(v.string()), /** The version of the same-day terms the customer ticked. */ sameDayVersion: v.optional(v.number()) },
  handler: async (ctx, args) => {
    await beforeChanging(ctx);
    const session = await recalc(ctx, ctx.session._id);
    const quote = session.quote;
    if (!quote || quote.grandTotalCents === null) throw userError("There's no price to accept yet.");
    const total = quote.grandTotalCents;
    const refuse = (why: string) => ({ ok: false, grandTotalCents: total, why });
    if (total !== args.grandTotalCents) return refuse(`The price is now $${(total / 100).toFixed(2)}. Please review it.`);
    if (args.dueNowCents !== undefined && args.dueNowCents !== quote.dueNowCents) return refuse(`The amount due today is now $${(quote.dueNowCents / 100).toFixed(2)}. Please review it.`);
    if (args.termsHash !== undefined && quote.termsHash !== undefined ? args.termsHash !== quote.termsHash : args.inputHash !== quote.inputHash) return refuse("Your booking changed since this page showed it. Please review it.");
    const time = session.schedule;
    const second = quote.pair ? session.followUp : undefined;
    if (args.startsAt !== undefined && time?.startsAt !== args.startsAt) return refuse("Your arrival time changed since this page showed it. Please review it.");
    if (quote.pair && (!second || args.followUpStartsAt !== second.startsAt)) return refuse(second ? "Your second visit's time changed since this page showed it. Please review it." : "Choose a date and an arrival time for the second visit first.");
    const L = await load(ctx, session, ctx.company);
    // A booking is accepted with a time that is really kept. A request keeps none, and has nothing to accept.
    if (finishReason(session, L, quote) === null) {
      if (!time) return refuse("Choose a date and an arrival time first.");
      for (const at of [time, second]) if (at && !at.preferredOnly && !holdLive(at.holdId ? await ctx.db.get(at.holdId) : null)) return refuse("The time you chose is no longer held. Please choose a time again.");
    }
    let sameDayAccepted = session.sameDayAccepted;
    if (time?.sameDay && !termsAccepted(L, time, sameDayAccepted)) {
      // Asked again here: the cutoff may have passed, or the rule changed, since the time was chosen.
      if (!sameDayOpen(L, quote.serviceKey, Date.now()) || time.startsAt <= Date.now()) return refuse("Today can't be booked any more. Please choose another day.");
      const rule = L.settings.scheduling.sameDay!;
      if (args.sameDayVersion !== rule.termsVersion) return refuse("Please read and accept the terms for a same-day visit first.");
      sameDayAccepted = { version: rule.termsVersion, date: time.date, at: Date.now() };
    }
    await ctx.db.patch(session._id, { ...(sameDayAccepted ? { sameDayAccepted } : {}), accepted: { inputHash: quote.inputHash, grandTotalCents: total, dueNowCents: quote.dueNowCents, version: quote.version, acceptedAt: Date.now(), ...(quote.termsHash ? { termsHash: quote.termsHash } : {}), serviceKey: quote.serviceKey, ...(time ? { startsAt: time.startsAt } : {}), ...(second ? { followUpStartsAt: second.startsAt } : {}) } });
    const after = await recalc(ctx, session._id);
    await reached(ctx, after, "details", "service");
    return { ok: true };
  },
});

export const setDetails = bookingMutation({
  args: {
    address: v.object({ line1: v.string(), line2: v.optional(v.string()), city: v.string(), region: v.string(), postalCode: v.string() }),
    answers: v.record(v.string(), v.union(v.string(), v.number(), v.boolean(), v.array(v.string()))),
  },
  handler: async (ctx, args) => {
    const L = await load(ctx, ctx.session, ctx.company);
    const postal = bookingPostalCode(args.address.postalCode);
    if (!postal || !ctx.session.postalCode) throw userError("Enter a valid ZIP code first.");
    if (postal !== ctx.session.postalCode) throw userError(`The address must be in ${ctx.session.postalCode}, the ZIP code you started with. Go back to change it.`);
    const address = {
      line1: plain(args.address.line1, "Street address", 120, false),
      ...(args.address.line2?.trim() ? { line2: plain(args.address.line2, "Apartment or unit", 60) } : {}),
      city: plain(args.address.city, "City", 60, false),
      region: plain(args.address.region, "State", 40, false),
      postalCode: postal,
    };
    const answers: Doc<"bookingSessions">["answers"] = {};
    const access: string[] = [];
    const accessAnswered: string[] = [];
    for (const q of questionsOf(ctx.session, L)) {
      const raw = args.answers[q.id];
      const value = checkAnswer(q, raw);
      if (value === null) continue;
      if (q.purpose === "access") {
        access.push(`${q.label}: ${Array.isArray(value) ? value.join(", ") : String(value)}`);
        accessAnswered.push(q.id);
      } else answers[q.id] = value;
    }
    // The same address keeps the map location it was already given; a changed one is located again.
    const before = ctx.session.address;
    const same = before && before.line1 === address.line1 && before.line2 === address.line2 && before.city === address.city && before.region === address.region && before.postalCode === address.postalCode;
    // Saved access details are never shown again, so sending the page without them means "as before", as the page says.
    const keepAccess = Boolean(same && !access.length && ctx.session.accessNotes);
    // Another address is another property: an open card form was for the first one, and so was its property record.
    if (!same && before && !moneyMoving(ctx.session)) await beforeChanging(ctx);
    const located = before && same && typeof before.lat === "number" && typeof before.lng === "number" ? { ...address, lat: before.lat, lng: before.lng } : address;
    // Coverage again with the full address: a ZIP can be decided at the first step, a circle needs the location.
    // An answer that can't be given yet replaces the old address's answer, so the team checks the area first.
    const area = inArea(L.business, located);
    await ctx.db.patch(ctx.session._id, { address: located, answers, ...(keepAccess ? {} : { accessNotes: access.length ? access.join("\n").slice(0, 3000) : undefined, accessAnswered }), inArea: area, areaLookup: area === undefined ? { state: "pending", at: Date.now() } : undefined, ...(same ? {} : { propertyId: undefined }) });
    if (area === undefined) {
      await ctx.scheduler.runAfter(0, internal.coverage.locateSession, { sessionId: ctx.session._id });
      // The map service never answering doesn't leave the customer waiting: after ten seconds the ZIP code decides.
      await ctx.scheduler.runAfter(10_000, internal.coverage.saveSessionLocation, { sessionId: ctx.session._id, expected: { line1: address.line1, postalCode: address.postalCode, city: address.city, region: address.region }, location: null });
    }
    const after = await recalc(ctx, ctx.session._id);
    if (after.answersState === "complete") await reached(ctx, after, "checkout", "details");
    // Paid before the details were given: finishing the details finishes the booking, once the address has been looked up.
    await finishPaid(ctx, after);
    return { complete: after.answersState === "complete", outOfArea: after.inArea === false };
  },
});

/** Sends a request (estimate, walkthrough, recurring set-up, a size past online pricing, or out of area). */
export const sendRequest = bookingMutation({
  args: {},
  handler: async (ctx) => {
    const L = await load(ctx, ctx.session, ctx.company);
    // A request is a booking too: a closed page, a suspended company or a plan without booking pages takes none
    // (platform review P3-032).
    if (!L.eligible.ok) throw userError(L.eligible.why ?? "This company isn't taking online bookings right now.");
    // A request takes no money: a card form left open for the booking it used to be is closed first.
    await beforeChanging(ctx);
    const session = await recalc(ctx, ctx.session._id);
    const reason = session.inArea === false ? "out_of_area" : finishReason(session, L, session.quote ?? null);
    if (reason === "out_of_area" && L.def.behavior.outOfArea !== "request") throw userError(`We don't currently serve ${session.postalCode}. Change the ZIP code to continue.`);
    if (!reason) throw userError("This booking can be confirmed directly.");
    if (!session.contact) throw userError("Add your name and contact details first.");
    if (reason !== "out_of_area" && session.answersState !== "complete") throw userError("Please finish the details first.");
    if (session.test) {
      await ctx.db.patch(session._id, { status: "requested", confirmationState: "requested", requestedAt: Date.now() });
      await funnel(ctx, session, "request_sent", { detail: reason });
      return { ok: true, test: true };
    }
    await submitRequest(ctx, session._id, reason === "out_of_area" ? `Outside the service area (${session.postalCode}).` : (REQUEST_WORDS[reason] ?? "Asked for a quote."), reason);
    return { ok: true, test: false };
  },
});

/**
 * A home past what is priced online asks for a quote with what is already known: who they are, about how large it is and a
 * few words. No arrival time is made up, nothing is reserved, and it is one task for the team however often it is pressed.
 */
export const askForQuote = bookingMutation({
  args: { area: v.optional(v.number()), notes: v.optional(v.string()) },
  handler: async (ctx, args) => {
    const L = await load(ctx, ctx.session, ctx.company);
    if (!L.eligible.ok) throw userError(L.eligible.why ?? "This company isn't taking online bookings right now.");
    mustBeServed(ctx.session, L);
    if (!ctx.session.contact) throw userError("Add your name and contact details first.");
    const home = args.area === undefined ? ctx.session.home : { ...ctx.session.home, area: number(args.area, "The size", 1_000_000) };
    if (!sizeNeedsRequest(L.plan, home, L.def.behavior.customQuoteAboveArea)) throw userError(L.plan.area ? "A home that size can be priced online. Go back and choose its size." : "This home can be priced online.");
    await beforeChanging(ctx);
    const notes = args.notes?.trim() ? plain(args.notes, "Your note", 300) : "";
    await releaseHolds(ctx, ctx.companyId, ctx.session._id);
    await ctx.db.patch(ctx.session._id, { home, selection: undefined, schedule: undefined, followUp: undefined, accepted: undefined, versionNotice: undefined, quoteNotes: notes || undefined });
    const session = await recalc(ctx, ctx.session._id);
    if (session.test) {
      await ctx.db.patch(session._id, { status: "requested", confirmationState: "requested", requestedAt: Date.now() });
      await funnel(ctx, session, "request_sent", { detail: "size" });
      return { ok: true };
    }
    const unit = L.plan.area?.unit === "sq_m" ? "m²" : "sq ft";
    await submitRequest(ctx, session._id, `Asked for a custom quote${home.area ? ` for about ${home.area.toLocaleString("en-US")} ${unit}` : ""}.${notes ? ` They wrote: "${notes}"` : ""}`, "size");
    return { ok: true };
  },
});

/** The customer ticks the policies the page asks them to. Kept with the name and address of each, as they saw it. */
export const acknowledgePolicies = bookingMutation({
  args: { ids: v.array(v.string()) },
  handler: async (ctx, args) => {
    const L = await load(ctx, ctx.session, ctx.company);
    const policies = L.def.content.policies ?? [];
    if (args.ids.some((id) => !policies.some((policy) => policy.id === id))) throw userError("That policy isn't on this page any more. Reload and try again.");
    const now = Date.now();
    const before = ctx.session.policiesAccepted ?? [];
    const kept = policies.filter((policy) => args.ids.includes(policy.id)).map(({ id, label, url }) => before.find((row) => row.id === id && row.url === url) ?? { id, label, url, at: now });
    await ctx.db.patch(ctx.session._id, { policiesAccepted: kept });
    await recalc(ctx, ctx.session._id);
    return { ok: true };
  },
});

/** Ticks or unticks the box to have the rest charged to today's card. The words on screen are named, so a changed amount is asked again. */
export const allowAutopay = bookingMutation({
  args: { allow: v.boolean(), hash: v.string() },
  handler: async (ctx, args) => {
    if (args.allow) {
      const L = await load(ctx, ctx.session, ctx.company);
      const offer = await autopayOffer(ctx, L, ctx.session.quote ?? null, ctx.session.schedule?.date, ctx.session);
      if (!offer || offer.hash !== args.hash) throw userError("What you would allow changed. Please read it again.");
    }
    // A card form that is already open saves the card or doesn't: it is closed, and the page opens the right one.
    await beforeChanging(ctx);
    await ctx.db.patch(ctx.session._id, { autopay: args.allow ? { hash: args.hash, at: Date.now() } : undefined, updatedAt: Date.now() });
    await recalc(ctx, ctx.session._id);
    return { ok: true };
  },
});

/**
 * Ticks or unticks the box for a temporary hold before the visit (lib/finance/holdOffer.ts). Only the customer on this page can:
 * nothing staff or an agent calls reaches it. The hash names the words, the amounts, the time and the account on screen.
 */
export const agreeHold = bookingMutation({
  args: { allow: v.boolean(), hash: v.string() },
  handler: async (ctx, args) => {
    const L = await load(ctx, ctx.session, ctx.company);
    if (args.allow && (await holdOffer(ctx, L, ctx.session, ctx.session.quote ?? null))?.hash !== args.hash) throw userError("What you would agree to changed. Please read it again.");
    // A payment or card form that is already open was for the other answer.
    await beforeChanging(ctx);
    await ctx.db.patch(ctx.session._id, { hold: args.allow ? { hash: args.hash, at: Date.now() } : undefined, ...(args.allow ? { asksToArrange: undefined } : {}), updatedAt: Date.now() });
    await recalc(ctx, ctx.session._id);
    return { ok: true };
  },
});

/** The company needs a hold and the customer would rather not: the booking becomes a request, and no money is taken online. */
export const arrangePayment = bookingMutation({
  args: { on: v.boolean() },
  handler: async (ctx, args) => {
    await beforeChanging(ctx);
    await ctx.db.patch(ctx.session._id, { asksToArrange: args.on || undefined, ...(args.on ? { hold: undefined } : {}), updatedAt: Date.now() });
    await recalc(ctx, ctx.session._id);
    return { ok: true };
  },
});

/** Saves a card for the hold when nothing is paid today. Everything else about the booking must be done, as before a payment. */
export const startCardForm = bookingMutation({
  args: { clientKey: v.string() },
  handler: async (ctx, args) => {
    const clientKey = checkedKey(args.clientKey);
    const repeat = await formByKey(ctx, ctx.companyId, clientKey);
    if (repeat) {
      if (repeat.sessionId !== ctx.session._id) throw userError("Reload the page and try again.");
      return { formId: repeat._id };
    }
    if (ctx.session.test) throw userError("A test booking never saves a real card.");
    if (!(await allow(ctx, `booking-card:${ctx.session._id}`, 10, 15 * MINUTE))) return { refused: "Too many tries. Please wait a few minutes and try again." };
    const session = await recalc(ctx, ctx.session._id);
    const L = await load(ctx, session, ctx.company);
    const quote = session.quote;
    const offer = await holdOffer(ctx, L, session, quote ?? null);
    if (!quote || !offer?.needsCard) return { refused: "No card needs to be saved for this booking." };
    if (session.hold?.hash !== offer.hash) return { refused: "Please read and tick the terms of the card hold first." };
    if (!matchesAccepted(quote, session.accepted ?? null, session.schedule?.startsAt, session.followUp?.startsAt)) return { refused: "The price or your arrival time changed. Review and accept it first." };
    const left = session.blockers.filter((why) => why !== "The card for the hold hasn't been saved.");
    if (left.length) return { refused: left[0]! };
    const kind = customerKind(L.experience.kind);
    const customerId = await ensureCustomer(ctx, session, kind);
    await ensureProperty(ctx, (await ctx.db.get(session._id))!, customerId, kind);
    const fresh = (await ctx.db.get(session._id))!;
    const authorizationId = await grantFor(ctx, { session: fresh, customerId, quote, saves: null, hold: offer, account: offer.account, company: L.settings.profile.displayName || ctx.company.name, at: fresh.hold!.at });
    // The time stays theirs while they type a card, and no longer than for somebody paying.
    await extendHolds(ctx, ctx.companyId, session._id, Date.now() + 20 * MINUTE, 120 * MINUTE);
    return { formId: await openSaveForm(ctx, { authorization: (await ctx.db.get(authorizationId))!, clientKey, sessionId: session._id }) };
  },
});

/** The card form this booking opened. Only its own. */
export const cardForm = bookingQuery({
  args: { formId: v.id("cardForms") },
  handler: async (ctx, args) => {
    if (!ctx.booking) return null;
    const form = await ctx.db.get(args.formId);
    if (form?.sessionId === ctx.booking.session._id) return formView(form);
    const invoice = ctx.booking.session.invoiceId ? await ctx.db.get(ctx.booking.session.invoiceId) : null;
    return invoice ? ((await formOf(ctx, invoice, args.formId))?.view ?? null) : null;
  },
});

/** Square's own form gave the page a one-time token for the card the customer typed. It is kept only until Square has answered for it. */
export const cardEntered = bookingMutation({
  args: { formId: v.id("cardForms"), source: v.string() },
  afterConfirmation: true,
  handler: async (ctx, args) => {
    const form = await ctx.db.get(args.formId);
    const invoice = ctx.session.invoiceId ? await ctx.db.get(ctx.session.invoiceId) : null;
    if (!form || !(form.sessionId === ctx.session._id || (invoice && (await formOf(ctx, invoice, args.formId))))) return { refused: "This card form is no longer open. Reload the page and try again." };
    if (!(await allow(ctx, `card-entered:${ctx.session._id}`, 10, 15 * MINUTE))) return { refused: "Too many tries. Please wait a few minutes and try again." };
    return enterCard(ctx, form, args.source);
  },
});

/**
 * Pays what is due today with the card typed into Square's form on this page, and keeps it for the hold they ticked. Everything
 * about the booking is worked out again first, as before any payment. From here the payment is in flight until Square answers.
 */
export const paySquareCard = bookingMutation({
  args: { paymentId: v.id("payments"), source: v.string() },
  handler: async (ctx, args) => {
    const ready = await checkBookingPayment(ctx, await recalc(ctx, ctx.session._id), args.paymentId);
    if (!ready.ok) return { refused: ready.why };
    if (!(await allow(ctx, `square-card:${ctx.session._id}`, 10, 15 * MINUTE))) return { refused: "Too many tries. Please wait a few minutes and try again." };
    return payWithCard(ctx, args.paymentId, args.source);
  },
});

/** Back from the card form: Stripe is asked now instead of waiting for its notice. Proves nothing by itself. */
export const cardReturned = bookingMutation({
  args: { formId: v.id("cardForms") },
  afterConfirmation: true,
  handler: async (ctx, args) => {
    const form = await ctx.db.get(args.formId);
    const invoice = ctx.session.invoiceId ? await ctx.db.get(ctx.session.invoiceId) : null;
    const own = form?.sessionId === ctx.session._id || (invoice && form && (await formOf(ctx, invoice, args.formId)));
    if (!own || !(await allow(ctx, `card-return:${args.formId}`, 20, 10 * MINUTE))) return { ok: false };
    await ctx.scheduler.runAfter(0, internal.cardForms.sync, { formId: args.formId });
    return { ok: true };
  },
});

/** After booking: another card for the hold, or approving it when the bank asks. */
export const openHoldCard = bookingMutation({
  args: { clientKey: v.string() },
  afterConfirmation: true,
  handler: async (ctx, args) => {
    const clientKey = checkedKey(args.clientKey);
    const invoice = ctx.session.invoiceId ? await ctx.db.get(ctx.session.invoiceId) : null;
    if (ctx.session.status !== "confirmed" || !invoice) throw userError("There's no card to change on this booking.");
    if (!(await allow(ctx, `protect-card:${invoice._id}`, 10, 15 * MINUTE))) return { refused: "Too many tries. Please wait a few minutes and try again." };
    return { formId: await openHoldForm(ctx, invoice, clientKey) };
  },
});

// ── Credit and referrals ───────────────────────────────────────────────────────────

/**
 * Sends a code to the email this booking gave, if a customer of this company has credit under it. The answer is the same
 * either way, so nobody learns whose email is known here or that there is anything to use.
 */
export const askCreditCode = bookingMutation({
  args: {},
  handler: async (ctx) => {
    const settings = await settingsRow(ctx, ctx.companyId);
    if (!capabilityOn(settings, "credits") || !(await canEmail(ctx, ctx.companyId))) throw userError("Credit can't be used online with this company.");
    const email = ctx.session.contact?.email.trim().toLowerCase();
    if (!email) throw userError("Enter your email first.");
    if (ctx.session.test) return { ok: true, words: `${CODE_SENT_WORDS} In a test, none is sent.` };
    if (!(await allow(ctx, `credit-code:${ctx.session._id}`, 3, 15 * MINUTE))) return { ok: false, why: "A few codes were asked for just now. Please wait 15 minutes and try again." };
    const answer = { ok: true as const, words: CODE_SENT_WORDS };
    // However many bookings ask, one inbox gets a few an hour. Not said: that would tell them something.
    if (!(await allow(ctx, `credit-code:${sha256(`${ctx.companyId}:${email}`)}`, 5, 60 * MINUTE))) return answer;
    const matches = await ctx.db
      .query("customers")
      .withIndex("by_company_email", (q) => q.eq("companyId", ctx.companyId).eq("email", email))
      .take(5);
    for (const customer of matches) {
      if (customer.status !== "active" || !(await usableCredits(ctx, ctx.companyId, customer._id, ctx.session._id)).length) continue;
      const code = newCode();
      const now = Date.now();
      const codeId = await ctx.db.insert("bookingCodes", { companyId: ctx.companyId, sessionId: ctx.session._id, customerId: customer._id, codeHash: creditCodeHash(ctx.session._id, code), tries: 0, expiresAt: now + CODE_LIFE, createdAt: now });
      await queueCreditCode(ctx, { session: ctx.session, company: ctx.company, customer, codeId, code });
      break;
    }
    return answer;
  },
});

/** The code typed back: this booking may now see and use that customer's credit, and is theirs. */
export const enterCreditCode = bookingMutation({
  args: { code: v.string() },
  handler: async (ctx, args) => {
    // Answered, never thrown: a wrong try has to be counted.
    const no = { ok: false as const, why: "That code didn't work. Check it, or ask for a new one." };
    const now = Date.now();
    const latest = await ctx.db
      .query("bookingCodes")
      .withIndex("by_company_session", (q) => q.eq("companyId", ctx.companyId).eq("sessionId", ctx.session._id))
      .order("desc")
      .first();
    if (!latest || latest.usedAt || latest.expiresAt <= now || latest.tries >= CODE_TRIES) return no;
    if (creditCodeHash(ctx.session._id, args.code.replace(/\D/g, "").slice(0, 6)) !== latest.codeHash) {
      await ctx.db.patch(latest._id, { tries: latest.tries + 1 });
      return no;
    }
    const customer = await ctx.db.get(latest.customerId);
    if (!customer || customer.status !== "active" || customer.email?.trim().toLowerCase() !== ctx.session.contact?.email.trim().toLowerCase()) return no;
    await beforeChanging(ctx);
    await ctx.db.patch(latest._id, { usedAt: now });
    await ctx.db.patch(ctx.session._id, { verified: { customerId: customer._id, at: now, use: true }, ...(ctx.session.customerId !== customer._id ? { customerId: customer._id, propertyId: undefined } : {}), updatedAt: now });
    await recalc(ctx, ctx.session._id);
    return { ok: true as const };
  },
});

/** Uses the credit on this booking, or keeps it for another time. */
export const useCredit = bookingMutation({
  args: { use: v.boolean() },
  handler: async (ctx, args) => {
    if (!ctx.session.verified) throw userError("Type the code from your email first.");
    await beforeChanging(ctx);
    await ctx.db.patch(ctx.session._id, { verified: { ...ctx.session.verified, use: args.use }, updatedAt: Date.now() });
    await recalc(ctx, ctx.session._id);
    return { ok: true };
  },
});

/** A referral code typed on the page. The first one a booking has stays: nobody is referred twice. */
export const enterReferral = bookingMutation({
  args: { code: v.string() },
  handler: async (ctx, args) => {
    if (!capabilityOn(await settingsRow(ctx, ctx.companyId), "referrals")) throw userError("This company doesn't take referral codes.");
    if (ctx.session.referral) return { ok: false, why: "This booking already has a referral code." };
    if (!(await allow(ctx, `referral-code:${ctx.session._id}`, 10, 60 * MINUTE))) return { ok: false, why: "Too many tries. Please wait a while and try again." };
    const code = await codeFor(ctx, ctx.companyId, tidyCode(args.code));
    if (!code) return { ok: false, why: "That code didn't work. Check it with whoever gave it to you." };
    await beforeChanging(ctx);
    await ctx.db.patch(ctx.session._id, { referral: { codeId: code._id, at: Date.now() }, updatedAt: Date.now() });
    await recalc(ctx, ctx.session._id);
    return { ok: true };
  },
});

/** The confirmed customer's own code, for the public link they share. The page builds the link; nothing private is in it. */
export const shareCode = bookingMutation({
  args: {},
  afterConfirmation: true,
  handler: async (ctx) => {
    if (ctx.session.test || ctx.session.status !== "confirmed" || !ctx.session.customerId || !capabilityOn(await settingsRow(ctx, ctx.companyId), "referrals")) return { code: null };
    return { code: await ownCode(ctx, ctx.companyId, ctx.session.customerId) };
  },
});

/** The customer takes back their permission to charge the saved card. What is still owed is asked for by link. */
export const stopCard = bookingMutation({
  args: {},
  afterConfirmation: true,
  handler: async (ctx) => {
    const invoice = ctx.session.invoiceId ? await ctx.db.get(ctx.session.invoiceId) : null;
    const authorization = invoice ? await authorizationFor(ctx, invoice) : null;
    if (authorization) await stop(ctx, authorization, "customer");
    return { ok: true };
  },
});

/** Leaves an email to hear when the company serves this ZIP code. No customer, no task, no booking, and the same answer twice. */
export const joinWaitlist = bookingMutation({
  args: { email: v.string() },
  handler: async (ctx, args) => {
    const L = await load(ctx, ctx.session, ctx.company);
    const postalCode = ctx.session.postalCode;
    if (!postalCode || currentArea(ctx.session, L) !== false) throw userError("You're in the area this company serves, so you can book now.");
    if (!L.def.behavior.waitlist) throw userError("This company doesn't keep a waitlist.");
    const email = checkedEmail(args.email);
    if (ctx.session.test) return { ok: true };
    const existing = await ctx.db
      .query("bookingWaitlist")
      .withIndex("by_company_postal_email", (q) => q.eq("companyId", ctx.companyId).eq("postalCode", postalCode).eq("email", email))
      .first();
    if (!existing) {
      await ctx.db.insert("bookingWaitlist", { companyId: ctx.companyId, experienceId: ctx.session.experienceId, postalCode, email, disclosure: waitlistWords(L.settings.profile.displayName || ctx.company.name, postalCode), createdAt: Date.now() });
      await funnel(ctx, ctx.session, "waitlist_joined");
    }
    return { ok: true };
  },
});

/** Confirms a booking that needs no payment now. Every requirement is checked again on the server. */
export const confirm = bookingMutation({
  args: {},
  handler: async (ctx) => {
    const session = await recalc(ctx, ctx.session._id);
    if (session.paymentState === "pending" || session.paymentState === "started" || session.paymentState === "failed") throw userError("This booking needs its payment first.");
    if (session.test) {
      if (session.blockers.length) return { ok: false, blockers: session.blockers };
      await finishTest(ctx, session);
      return { ok: true, blockers: [] as string[] };
    }
    const outcome = await commitBooking(ctx, session._id);
    const after = (await ctx.db.get(session._id))!;
    return { ok: outcome === "committed" || outcome === "already", blockers: after.blockers };
  },
});

export const startPayment = bookingMutation({
  args: { clientKey: v.string(), returnTo: v.optional(v.string()) },
  handler: async (ctx, args) => {
    const session = await recalc(ctx, ctx.session._id);
    return startBookingPayment(ctx, session, args.clientKey, args.returnTo);
  },
});

/**
 * Asked right before a card is charged or Square's page is opened: is this attempt still the one for this booking,
 * at this price, for a place still served, with its time still held? A page left open in another tab is stopped here.
 */
export const checkPayment = bookingMutation({
  args: { paymentId: v.id("payments") },
  handler: async (ctx, args) => checkBookingPayment(ctx, await recalc(ctx, ctx.session._id), args.paymentId),
});

/** Back from the card form: ask the provider now instead of waiting for its notice. Proves nothing by itself. */
export const paymentReturned = bookingMutation({
  args: { paymentId: v.id("payments") },
  // The provider's own notice often confirms the booking before the customer is back.
  afterConfirmation: true,
  handler: async (ctx, args) => {
    const payment = await ctx.db.get(args.paymentId);
    if (!payment || !ctx.session.invoiceId || payment.companyId !== ctx.companyId || payment.invoiceId !== ctx.session.invoiceId || payment.source === "manual") return { ok: false };
    // Share the invoice link's limit so opening the booking on another device cannot double the allowance.
    if (!(await allow(ctx, `pay-return:${payment._id}`, 10, 10 * MINUTE))) return { ok: false };
    const square = payment.source === "square";
    // The provider was asked for a checkout and none came back (the job was lost): the same request again, under the same
    // key, so it can only ever make the one checkout.
    const neverMade = payment.status === "awaiting_customer" && !(square ? payment.square?.linkId : payment.stripe?.paymentIntentId);
    if (neverMade) {
      if (Date.now() - payment.createdAt > 10_000) await ctx.scheduler.runAfter(0, square ? internal.financeSquarePay.createLink : internal.financeStripe.createIntent, { paymentId: payment._id });
    } else await ctx.scheduler.runAfter(0, square ? internal.financeSquarePay.syncPayment : internal.financeStripe.syncPayment, { paymentId: payment._id });
    return { ok: true };
  },
});

/** A test booking pretends its payment went through, so the rest of the flow can be tried. Never on a live session. */
export const simulatePayment = bookingMutation({
  args: {},
  handler: async (ctx) => {
    if (!ctx.session.test) throw userError("Only a test booking can skip payment.");
    const session = await recalc(ctx, ctx.session._id);
    if (session.inArea !== true || finishReason(session, await load(ctx, session, ctx.company), session.quote ?? null) || !session.quote || session.quote.dueNowCents <= 0) throw userError("Nothing needs to be paid.");
    await ctx.db.patch(session._id, { paymentState: "simulated" });
    const after = await recalc(ctx, session._id);
    await funnel(ctx, after, "payment_verified", { amountCents: session.quote.dueNowCents });
    if (!after.blockers.length && after.answersState === "complete") {
      await finishTest(ctx, after);
    }
    return { ok: true, blockers: after.blockers };
  },
});

// ── After it's sent: managing it ──────────────────────────────────────────────────────────────────

/** Replaces the private link: the old one, and any emailed one, stop working. Answers with the new token once. */
export const rotateLink = bookingMutation({
  args: {},
  afterConfirmation: true,
  handler: async (ctx) => {
    const token = newToken();
    await ctx.db.patch(ctx.session._id, { tokenHash: tokenHash(token), linkTokenHash: undefined, tokenIssuedAt: Date.now() });
    await revokeBookingLinks(ctx, ctx.session);
    await recordEvent(ctx, { companyId: ctx.companyId, type: "booking.link_rotated", actor: { kind: "system" }, subject: { table: "bookingSessions", id: ctx.session._id } });
    return { token };
  },
});

const UPDATED = "\nAccess (updated by the customer):";
/** The crew's words with the customer's latest way in at the end. What was there before gives way, never the new part. */
function withAccess(words: string | undefined, notes: string, max: number): string {
  const latest = notes ? `${UPDATED} ${notes}` : "";
  return `${(words ?? "").split(UPDATED)[0].slice(0, max - latest.length)}${latest}`;
}

/**
 * The customer updates how the team gets in. It goes to the instructions of every visit of theirs still to come: both of two
 * sold together, and a plan's, with the plan's own note for the visits it books later.
 */
export const updateAccess = bookingMutation({
  args: { notes: v.string() },
  afterConfirmation: true,
  handler: async (ctx, args) => {
    const { session, companyId } = ctx;
    if (session.status !== "confirmed" && session.status !== "active") throw userError("This booking can't be changed here. Please contact the company.");
    const notes = plain(args.notes, "Access notes", 600);
    await ctx.db.patch(session._id, { accessNotes: notes || undefined });
    if (session.status === "active") return { ok: true };
    const plan = session.planId ? await ctx.db.get(session.planId) : null;
    const running = plan && plan.companyId === companyId && plan.state !== "ended" ? plan : null;
    const own = [];
    for (const id of [session.jobId, session.followUpJobId]) if (id) own.push(await ctx.db.get(id));
    const planned = running
      ? await ctx.db
          .query("jobs")
          .withIndex("by_company_plan", (q) => q.eq("companyId", companyId).eq("planId", running._id).gte("startsAt", Date.now()))
          .take(200)
      : [];
    const visits = [...new Map([...own, ...planned].flatMap((job) => (job?.status === "scheduled" ? [[job._id, job] as const] : []))).values()];
    if (!visits.length && !running) throw userError("Your visit has started or is no longer on the schedule, so this can't be changed here. Please contact the company.");
    for (const job of visits) await ctx.db.patch(job._id, { instructions: withAccess(job.instructions, notes, 4000) });
    // The revision moves, so somebody editing the plan at this moment is asked to look again and doesn't put the old note back.
    if (running) await ctx.db.patch(running._id, { scopeNote: withAccess(running.scopeNote, notes, 1000), revision: running.revision + 1, updatedAt: Date.now() });
    // The way in this booking itself wrote on a new property, while nobody has changed it since.
    const property = session.propertyId ? await ctx.db.get(session.propertyId) : null;
    if (notes && property?.accessInstructions && property.accessInstructions === session.accessNotes?.slice(0, 2000)) await ctx.db.patch(property._id, { accessInstructions: notes });
    await recordEvent(ctx, { companyId, type: "booking.access_updated", actor: { kind: "system" }, subject: { table: "bookingSessions", id: session._id }, data: { ...(visits[0] ? { jobId: visits[0]._id } : {}), visits: visits.length } });
    return { ok: true };
  },
});

/** The customer asks to change or cancel. A person handles it: nothing is moved or refunded here. Each message is its own task, so a later one is never lost. */
export const requestChange = bookingMutation({
  args: { kind: v.union(v.literal("reschedule"), v.literal("cancel"), v.literal("other")), message: v.string() },
  afterConfirmation: true,
  handler: async (ctx, args) => {
    if (ctx.session.test) return { ok: true };
    // As long as a task can say in full.
    const message = plain(args.message, "Your message", 500);
    // The same words again are the same request.
    const key = `booking-change:${ctx.session._id}:${sha256(`${args.kind}:${message}`).slice(0, 16)}`;
    if (!(await liveTaskByKey(ctx, ctx.companyId, key))) {
      if (!(await allow(ctx, `booking-change:${ctx.session._id}`, 5, HOUR))) throw userError("We have your messages, and somebody will reply. For anything else right now, please contact the company directly.");
      await openTask(ctx, {
        companyId: ctx.companyId,
        agent: "sales",
        title: `Customer asked to ${args.kind === "cancel" ? "cancel" : args.kind === "reschedule" ? "reschedule" : "change"} a booking`,
        nextAction: message || "No message.",
        dueAt: Date.now() + 4 * HOUR,
        completionCondition: "The customer has an answer and the visit reflects it.",
        about: { table: "bookingSessions", id: ctx.session._id },
        key,
        actor: { kind: "system" },
      });
    }
    return { ok: true };
  },
});
