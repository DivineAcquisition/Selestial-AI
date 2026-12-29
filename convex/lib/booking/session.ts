/**
 * One customer's booking, worked out from the record. `load` gathers what the session's experience,
 * the company's rules and the published services say; `recalc` works out every state again and saves
 * it; `view` is what the customer's page shows, and nothing more.
 *
 * The public view never carries internal costs, margins, cleaner names, staffing, other customers, team
 * notes or anything from another company. Access answers are shown back only as "saved".
 */
import { milesBetween, type Place } from "../coverage";
import { bookingArea } from "./area";
import { coverageConfig } from "../settings/business";
import { textConsentFor } from "../texting/pages";
import type { Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../_generated/server";
import { verifiedPlan } from "../billing/access";
import { isFullPlan } from "../billing/catalog";
import { settingsOf as financeSettingsOf, settingsRow as financeRow } from "../finance/settings";
import { onlinePaymentState } from "../finance/provider";
import { stripeConfig } from "../finance/stripe";
import { currentStripeAccount } from "../finance/stripeState";
import { businessSettingsOf, type BusinessSettings } from "../settings/business";
import { ENGINE_VERSION } from "../services/engine";
import { dayFullness } from "../services/operations";
import { canonical, inputHash, publishedByKey } from "../services/store";
import { scheduleLabel } from "../services/words";
import type { Spec } from "../services/spec";
import { localParts } from "../availability";
import { sha256 } from "../agreements/hash";
import { stateCode } from "../usStates";
import { prepareAgreement, type BookingFacts, type Prepared } from "./agreement";
import { holdLive, releaseHolds } from "./capacity";
import { closeUnpaidCheckout, moneyMoving } from "./checkout";
import { bookingSummary, type BookingSummary } from "./summary";
import { upgradeDefinition, type BookingMode, type CustomQuestion, type Definition, type OfferedService, type StepId } from "./definition";
import { confirmationGate, detailNeedsPerson, detailQuestions, matchesAcceptedPrice, instantBlocker, price, promotionUsable, quoteInputFor, sizeComplete, sizeNeedsRequest, sizePlan, stepsFor, visibleQuestions, type SizePlan } from "./logic";
import { bookingSettingsOf, opensHours, paymentFor, policyWords, type BookingSettings } from "./settings";
import type { BookingAgreementRule, PaymentPolicy, SessionQuote } from "./schema";
import { fileUrl } from "../files/intake";

type Ctx = QueryCtx | MutationCtx;
const MINUTE = 60_000;

export type OfferedRow = { offered: OfferedService; spec: Spec; service: Doc<"services">; version: Doc<"serviceVersions"> };

export type Loaded = {
  company: Doc<"companies">;
  experience: Doc<"bookingExperiences">;
  def: Definition;
  settings: BookingSettings;
  business: BusinessSettings;
  /** Visible offered services that have a live published version, in the experience's order. */
  offered: OfferedRow[];
  plan: SizePlan;
  finance: { taxRateBps: number; taxLabel: string; taxable: Set<string> };
  /** The opening hours are offered while no ready cleaner has said when they work (`opensHours`). */
  openTeam: boolean;
  /** Published before every form took a deposit, by a company that can't take a card yet: it takes requests, not free visits and not a checkout nobody can finish. */
  unpayable: boolean;
  policy: PaymentPolicy | null;
  agreementRule: BookingAgreementRule | null;
  /** This page has terms for each service and state, and none are approved for this choice (or it isn't known yet). */
  agreementGap: "none_approved" | "not_known_yet" | null;
  /** The experience can take bookings right now, or why not. */
  eligible: { ok: boolean; why?: string };
  provider: "stripe" | "square";
  /** The smallest amount that provider takes online. */
  minCents: number;
  canPayByCard: boolean;
  stripeTestMode: boolean;
};

/** The definition a session runs on: its pinned published version, or the live draft for a test. */
export async function definitionFor(ctx: Ctx, session: Pick<Doc<"bookingSessions">, "companyId" | "experienceId" | "version" | "test">, experience: Doc<"bookingExperiences">): Promise<Definition> {
  if (session.test || session.version === 0) return upgradeDefinition(experience.draft);
  const row = await ctx.db
    .query("bookingExperienceVersions")
    .withIndex("by_company_experience_version", (q) => q.eq("companyId", session.companyId).eq("experienceId", session.experienceId).eq("version", session.version))
    .unique();
  return upgradeDefinition(row?.definition ?? experience.draft);
}

export async function offeredRows(ctx: Ctx, companyId: Id<"companies">, def: Definition): Promise<OfferedRow[]> {
  const rows: OfferedRow[] = [];
  for (const offered of def.services.offered) {
    if (offered.hidden) continue;
    const found = await publishedByKey(ctx, companyId, offered.serviceKey);
    if (!found || found.service.status !== "active") continue;
    rows.push({ offered, spec: found.version.spec, service: found.service, version: found.version });
  }
  return rows;
}

/** Which agreement this booking signs: the page's one agreement, or the one for the chosen service in the state it is in. */
export function agreementChoice(def: Definition, settings: Pick<BookingSettings, "agreements">, session: Pick<Doc<"bookingSessions">, "address" | "selection">): { rule: BookingAgreementRule | null; gap: Loaded["agreementGap"] } {
  const rows = def.behavior.serviceAgreements ?? [];
  const find = (id: string | null) => (id ? (settings.agreements.find((a) => a.id === id) ?? null) : null);
  if (!rows.length) return { rule: find(def.behavior.agreementId), gap: null };
  if (!session.selection || !session.address) return { rule: null, gap: "not_known_yet" };
  const state = stateCode(session.address.region);
  const rule = find(rows.find((row) => row.serviceKey === session.selection!.serviceKey && row.state === state)?.agreementId ?? null);
  return rule ? { rule, gap: null } : { rule: null, gap: "none_approved" };
}

export async function load(ctx: Ctx, session: Doc<"bookingSessions">, company: Doc<"companies">): Promise<Loaded> {
  const experience = (await ctx.db.get(session.experienceId))!;
  const def = await definitionFor(ctx, session, experience);
  const settings = await bookingSettingsOf(ctx, company);
  const offered = await offeredRows(ctx, company._id, def);
  const fin = financeSettingsOf(await financeRow(ctx, company._id));
  const policy = paymentFor(def.behavior, settings);
  const { rule: agreementRule, gap: agreementGap } = agreementChoice(def, settings, session);
  const online = await onlinePaymentState(ctx, company._id);
  let eligible: Loaded["eligible"] = { ok: true };
  if (company.suspendedAt) eligible = { ok: false, why: "This company isn't taking online bookings right now." };
  // Booking pages are part of the full plan, not Recruiter (platform review P3-031: a page published before a move to
  // Recruiter kept booking visits).
  else if (!session.test && !isFullPlan(verifiedPlan(company))) eligible = { ok: false, why: "This company isn't taking online bookings right now." };
  else if (!session.test && experience.status !== "published") eligible = { ok: false, why: "This booking page has been closed. Please contact the company." };
  else if (def.behavior.paymentPolicyId && !policy) eligible = { ok: false, why: "The payment terms for this page are unavailable. Please contact the company." };
  else if (!offered.length) eligible = { ok: false, why: "No services are available to book right now." };
  return {
    company,
    experience,
    def,
    settings,
    business: businessSettingsOf(company),
    offered,
    plan: sizePlan(
      offered.map((r) => r.spec),
      def.sizes.labels,
      def.behavior.customQuoteAboveArea,
    ),
    finance: { taxRateBps: fin.taxRateBps ?? 0, taxLabel: fin.taxLabel, taxable: new Set(fin.taxableServiceIds) },
    policy,
    openTeam: opensHours(settings, policy),
    unpayable: def.behavior.paymentPolicyId === null && policy !== null && policy.kind !== "none" && !online.ready,
    agreementRule,
    agreementGap,
    eligible,
    provider: online.provider,
    minCents: online.minCents,
    canPayByCard: online.ready,
    stripeTestMode: online.testMode,
  };
}

/**
 * Whether the company serves this place, by the one coverage evaluator (lib/coverage.ts): true, false, or
 * undefined while it can't be told (a coverage circle needs the address's map location).
 */
export function inArea(business: BusinessSettings, place: string | Place): boolean | undefined {
  return bookingArea(coverageConfig(business), typeof place === "string" ? { postalCode: place } : place);
}

/** How far past a circle the middle of a ZIP code may be, in miles, for an address in it to still be inside. */
const ZIP_REACH = 5;

/** The address is given, the map doesn't know it, and the form takes a payment: its ZIP code decides, and the team is asked to check it. */
export function addressUnplaced(session: Doc<"bookingSessions">, L: Loaded): boolean {
  const paying = L.policy !== null && L.policy.kind !== "none" && !L.unpayable;
  return paying && session.address !== undefined && session.areaLookup?.state === "not_found" && inArea(L.business, session.address) === undefined;
}

/**
 * Never trust a previous decision when an Owner changes the service area mid-booking. An address the map can't find
 * doesn't stop a paid booking: it counts as served unless its ZIP code is plainly beyond every circle. A form that takes no
 * payment still sends such a booking to the team as a request.
 */
export function currentArea(session: Doc<"bookingSessions">, L: Loaded) {
  if (!session.postalCode) return undefined;
  if (session.address && session.address.postalCode !== session.postalCode) return false;
  if (!addressUnplaced(session, L)) return inArea(L.business, session.address ?? session.postalCode);
  const zip = session.areaLookup!.zip;
  return !zip || L.business.radii.some((circle) => milesBetween(zip, circle) <= circle.miles + ZIP_REACH);
}

/** Why this session must become a request instead of an instant booking, or null. */
export function requestReason(session: Doc<"bookingSessions">, L: Loaded, quote: SessionQuote | null): string | null {
  if (session.inArea === false) return "out_of_area";
  // The address is still being looked up (seconds), or the map doesn't know it and nothing would be paid: the team confirms it.
  if (session.address && session.inArea === undefined && L.business.radii.length > 0) return "area_check";
  if (L.def.behavior.mode === "estimate_request") return "estimate";
  if (L.def.behavior.mode === "walkthrough_request") return "walkthrough";
  if (L.agreementGap === "none_approved") return "agreement";
  if (L.unpayable) return "unpayable";
  if (sizeNeedsRequest(L.plan, session.home, L.def.behavior.customQuoteAboveArea)) return "size";
  const row = session.selection ? L.offered.find((r) => r.offered.serviceKey === session.selection!.serviceKey) : null;
  if (row) {
    const blocked = instantBlocker(row.spec, session.selection ?? null);
    if (blocked) return "service";
    if (detailNeedsPerson(row.spec, session.answers)) return "answer";
  }
  if (quote && (quote.outcome === "walkthrough" || quote.outcome === "estimate")) return quote.outcome;
  return null;
}

/**
 * Why finishing this session sends a request instead of making a visit, or null: a request reason, or a time chosen
 * only as a preference ("request a time" rules, or no cleaner has said when they work). Nothing is reserved for a
 * preferred time, so the team confirms it with the customer; it was never confirmable and could not be sent
 * (platform review P2-078). The capacity reads keep using requestReason, so a preference already chosen does not
 * stop live times being offered again.
 */
export function finishReason(session: Doc<"bookingSessions">, L: Loaded, quote: SessionQuote | null): string | null {
  return requestReason(session, L, quote) ?? (session.schedule?.preferredOnly && !timeLater(session, L, quote) ? "preferred_time" : null);
}

/**
 * Money arrived for a time that was only a preference when the payment was started (one release did this). It isn't a
 * request any more: the time is taken now, or a person settles another (handoff.commitBooking).
 */
export function timeLater(session: Doc<"bookingSessions">, L: Loaded, quote: SessionQuote | null): boolean {
  return Boolean(session.schedule?.preferredOnly && session.payBeforeTime && moneyMoving(session)) && requestReason(session, L, quote) === null;
}

export const REQUEST_WORDS: Record<string, string> = {
  out_of_area: "This address is outside our service area.",
  estimate: "This page sends a request. The team replies with a price.",
  walkthrough: "This page asks for a walkthrough. The team will arrange a time to see the property.",
  agreement: "The team confirms the terms for this service with you before it's booked.",
  size: "This property is larger than we price online, so we'll prepare a custom quote.",
  service: "This choice is set up by the team, so it's sent as a request.",
  unpayable: "The team confirms this booking with you. Nothing is charged now.",
  answer: "One of your answers means the team needs to see the property first. They'll arrange a time with you.",
  preferred_time: "You chose a preferred time. The team confirms it with you.",
  area_check: "We're confirming that we serve your address. The team will reply to confirm your booking.",
};

/**
 * The exact service version a quote was made from. Once a customer accepted it and paid, or the booking was
 * sent, the scope and price they saw are these, whatever Services publishes or archives afterwards.
 */
export async function quotedRow(ctx: Ctx, L: Loaded, quote: Pick<SessionQuote, "serviceKey" | "versionId" | "serviceId">): Promise<OfferedRow | null> {
  const live = L.offered.find((r) => r.service.key === quote.serviceKey && r.version._id === quote.versionId);
  if (live) return live;
  const version = await ctx.db.get(quote.versionId);
  const service = await ctx.db.get(quote.serviceId);
  if (!version || !service || version.companyId !== L.company._id || service.companyId !== L.company._id) return null;
  const offered = L.def.services.offered.find((o) => o.serviceKey === quote.serviceKey) ?? { serviceKey: quote.serviceKey, displayName: "", blurb: "", benefits: [], badge: "", hidden: false };
  return { offered, spec: version.spec, service, version };
}

/** What this session is buying, from the version its quote was made with. Null before a service is chosen. */
export async function summaryOf(ctx: Ctx, session: Doc<"bookingSessions">, L: Loaded): Promise<BookingSummary | null> {
  if (!session.selection || !session.quote || session.quote.serviceKey !== session.selection.serviceKey) return null;
  const row = await quotedRow(ctx, L, session.quote);
  if (!row) return null;
  const sizeKey = session.home.sizeKey;
  const card = sizeKey && L.plan.area?.kind === "cards" ? L.plan.area.cards.find((c) => c.key === sizeKey) : undefined;
  return bookingSummary(row.spec, { displayName: row.offered.displayName, home: session.home, selection: session.selection, sizeLabel: card?.label ?? null });
}

/** The quote for the selected service, from the one engine, with tax and the payment split. */
export async function quoteFor(ctx: Ctx, session: Doc<"bookingSessions">, L: Loaded): Promise<SessionQuote | null> {
  const sel = session.selection;
  if (!sel) return null;
  const row = L.offered.find((r) => r.offered.serviceKey === sel.serviceKey);
  if (!row) return null;
  const date = session.schedule ? localParts(session.schedule.startsAt, L.company.timezone).day : undefined;
  const promotionId = promotionUsable(row.spec, L.def.behavior.promotionId, date).ok ? L.def.behavior.promotionId : null;
  const input = quoteInputFor(row.spec, { home: session.home, selection: sel, postalCode: session.postalCode, date, promotionId });
  if (date && row.spec.modifiers.demand.enabled && row.spec.modifiers.demand.busyDay.enabled && session.schedule) {
    const fullness = await dayFullness(ctx, L.company, session.schedule.startsAt);
    if (fullness !== undefined) input.dayFullnessPercent = fullness;
  }
  const policy = requestReasonless(session, L) ? L.policy : null;
  const priced = price(row.spec, input, { taxRateBps: L.finance.taxRateBps, taxable: L.finance.taxable.has(row.service.key), policy });
  const q = priced.quote;
  return {
    serviceKey: row.service.key,
    serviceId: row.service._id,
    versionId: row.version._id,
    version: row.version.version,
    engineVersion: ENGINE_VERSION,
    input: canonical(input),
    inputHash: inputHash(input),
    outcome: q.outcome,
    reasons: q.reasons,
    missing: q.missing,
    per: q.per,
    lines: q.lines.filter((line) => line.kind !== "info").map((line) => ({ key: line.key, kind: line.kind, label: line.label.slice(0, 200), detail: line.detail.slice(0, 300), amountCents: line.amountCents })),
    totalCents: q.totalCents,
    taxCents: priced.taxCents,
    ...(priced.taxCents ? { taxLabel: L.finance.taxLabel } : {}),
    grandTotalCents: priced.grandTotalCents,
    dueNowCents: priced.dueNowCents,
    balanceCents: priced.balanceCents,
    policy: policy ? { id: policy.id, label: policy.label, kind: policy.kind, ...(policy.percent !== undefined ? { percent: policy.percent } : {}), ...(policy.cents !== undefined ? { cents: policy.cents } : {}), balanceTerms: policy.balanceTerms } : null,
    elapsedMinutes: Math.max(15, Math.round(q.time.elapsedMinutes || row.spec.team.maxVisitMinutes / 2)),
    crew: Math.max(1, q.time.crewSize || row.spec.team.crewSize),
    windowMinutes: row.spec.team.arrivalWindowMinutes || L.settings.scheduling.defaultWindowMinutes,
    ...(sel.schedule ? { schedule: sel.schedule } : {}),
    computedAt: Date.now(),
  };
}

/** True when nothing about the mode or the size already makes this a request (the selected service is checked by the quote). */
function requestReasonless(session: Doc<"bookingSessions">, L: Loaded): boolean {
  return L.def.behavior.mode === "instant" && !L.unpayable && !sizeNeedsRequest(L.plan, session.home, L.def.behavior.customQuoteAboveArea);
}

export function customerName(session: Pick<Doc<"bookingSessions">, "contact">): string {
  return session.contact ? `${session.contact.firstName} ${session.contact.lastName}`.trim() : "";
}

export function addressLine(address: Doc<"bookingSessions">["address"]): string {
  if (!address) return "";
  return [address.line1, address.line2, `${address.city}, ${address.region} ${address.postalCode}`].filter(Boolean).join(", ");
}

export function agreementFacts(session: Doc<"bookingSessions">, L: Loaded, quote: SessionQuote | null): BookingFacts {
  const row = quote ? L.offered.find((r) => r.service.key === quote.serviceKey) : undefined;
  return {
    companyName: L.settings.profile.displayName || L.company.name,
    customerName: customerName(session) || undefined,
    address: addressLine(session.address) || undefined,
    spec: row?.spec,
    priceCents: quote?.grandTotalCents ?? undefined,
    depositCents: quote && quote.dueNowCents && quote.dueNowCents < (quote.grandTotalCents ?? 0) ? quote.dueNowCents : undefined,
    startsAt: session.schedule?.startsAt,
    windowMinutes: session.schedule?.windowMinutes,
    elapsedMinutes: quote?.elapsedMinutes,
    timezone: L.company.timezone,
    accessNotes: session.accessNotes,
    schedule: session.selection?.schedule,
  };
}

export async function agreementFor(ctx: Ctx, session: Doc<"bookingSessions">, L: Loaded, quote: SessionQuote | null): Promise<Prepared | null> {
  if (!L.agreementRule) return null;
  return prepareAgreement(ctx, L.company._id, L.agreementRule, agreementFacts(session, L, quote));
}

/** Everything asked with the address: the form's own questions, then what the chosen service still must know. */
export function questionsOf(session: Doc<"bookingSessions">, L: Loaded): CustomQuestion[] {
  const row = session.selection ? L.offered.find((r) => r.offered.serviceKey === session.selection!.serviceKey) : null;
  return [...L.def.behavior.questions, ...(row ? detailQuestions(L.def, row.spec, { home: session.home, answers: session.selection!.answers }) : [])];
}

/** Whether the customer has given everything the booking needs, apart from price, time, signature and payment. */
export function answersComplete(session: Doc<"bookingSessions">, L: Loaded, request: boolean): boolean {
  if (!session.contact || !session.postalCode) return false;
  if (!request && !sizeComplete(L.plan, session.home)) return false;
  if (!session.address) return false;
  const questions = visibleQuestions(questionsOf(session, L), { answers: session.answers, serviceKey: session.selection?.serviceKey ?? null, mode: L.def.behavior.mode });
  for (const q of questions) {
    if (!q.required) continue;
    if (q.purpose === "access") {
      if (!session.accessAnswered?.includes(q.id)) return false;
    } else if (session.answers[q.id] === undefined) return false;
  }
  return true;
}

/** Works every state out again from the record and saves them. Called after every change. */
export async function recalc(ctx: MutationCtx, sessionId: Id<"bookingSessions">): Promise<Doc<"bookingSessions">> {
  const session = (await ctx.db.get(sessionId))!;
  const company = (await ctx.db.get(session.companyId))!;
  if (session.status !== "active") return session;
  const L = await load(ctx, session, company);
  const paymentRow = session.paymentId ? await ctx.db.get(session.paymentId) : null;
  const paidFor = moneyMoving(session) || paymentRow?.status === "succeeded" || paymentRow?.status === "processing";
  const area = currentArea(session, L);
  if (session.inArea !== area) {
    await ctx.db.patch(sessionId, { inArea: area });
    session.inArea = area;
  }
  // Outside the service area nothing is priced, held or payable. Money already received is never dropped: that
  // booking goes to a person instead (handoff.commitBooking).
  if (area === false && !paidFor) await dropOutOfArea(ctx, session);
  // What the customer accepted and paid for stays as it was: a price or a deposit rule changed since doesn't reopen it.
  const settled = paidFor && session.quote && matchesAcceptedPrice(session.quote, session.accepted ?? null) ? session.quote : null;
  const quote = settled ?? (area === false && !paidFor ? null : await quoteFor(ctx, session, L));
  const reason = finishReason(session, L, quote);
  const request = reason !== null;
  const hold = session.schedule?.holdId ? await ctx.db.get(session.schedule.holdId) : null;
  const capacityState: Doc<"bookingSessions">["capacityState"] = !session.schedule ? "none" : session.schedule.preferredOnly ? "requested" : hold?.status === "committed" ? "committed" : holdLive(hold) ? "held" : "expired";
  const prepared = request ? null : await agreementFor(ctx, session, L, quote);
  const acceptance = session.acceptanceId ? await ctx.db.get(session.acceptanceId) : null;
  const agreementState: Doc<"bookingSessions">["agreementState"] = request || (!L.agreementRule && !L.agreementGap) ? "not_required" : acceptance && prepared?.ok && acceptance.contentHash === prepared.hash ? "accepted" : "pending";
  const payment = session.paymentId ? paymentRow : null;
  const pays = !request && Boolean(quote && quote.dueNowCents > 0);
  // Money that arrived (or is arriving) is never forgotten, even if the booking no longer asks for any.
  const moneyIn = payment !== null && (payment.status === "succeeded" || payment.status === "processing");
  let paymentState: Doc<"bookingSessions">["paymentState"] = pays ? "pending" : "not_required";
  if (session.paymentState === "simulated") paymentState = "simulated";
  else if (payment && (pays || moneyIn)) paymentState = payment.status === "succeeded" ? "succeeded" : payment.status === "processing" ? "processing" : payment.status === "failed" ? "failed" : payment.status === "awaiting_customer" || payment.status === "checking" ? "started" : "pending";
  const quoteState: Doc<"bookingSessions">["quoteState"] = !quote ? "none" : session.accepted && !matchesAcceptedPrice(quote, session.accepted) ? "changed" : quote.outcome;
  // A received payment counts only for the booking it paid for: the same total, and at least what is due now.
  let paymentMismatch = false;
  if (payment?.status === "succeeded") {
    const invoice = await ctx.db.get(payment.invoiceId);
    paymentMismatch = request || !quote || quote.grandTotalCents === null || !invoice || invoice.totals.totalCents !== quote.grandTotalCents || payment.amountCents < quote.dueNowCents;
  }
  const complete = answersComplete(session, L, request);
  const gate = confirmationGate({
    request,
    answersComplete: complete || (pays && L.def.behavior.detailsTiming === "after_payment" && Boolean(session.contact && session.postalCode && session.inArea === true)),
    quote: quote ? { outcome: quote.outcome, grandTotalCents: quote.grandTotalCents, inputHash: quote.inputHash, dueNowCents: quote.dueNowCents } : null,
    accepted: session.accepted ?? null,
    agreementRequired: agreementState !== "not_required",
    agreementAccepted: agreementState === "accepted",
    paymentRequired: pays,
    paymentSucceeded: (paymentState === "succeeded" && !paymentMismatch) || paymentState === "simulated",
    paymentMismatch,
    capacity: capacityState,
    timeLater: timeLater(session, L, quote),
    eligible: L.eligible.ok && area !== false,
    eligibilityWhy: area === false ? REQUEST_WORDS.out_of_area : L.eligible.why,
  });
  await ctx.db.patch(session._id, {
    quote: quote ?? undefined,
    quoteState,
    answersState: complete ? "complete" : "incomplete",
    agreementState,
    paymentState,
    capacityState,
    blockers: gate.blockers,
    updatedAt: Date.now(),
  });
  return (await ctx.db.get(session._id))!;
}

/** Forgets what only made sense inside the service area: the held time, the accepted price and signature, and an unpaid checkout. */
async function dropOutOfArea(ctx: MutationCtx, session: Doc<"bookingSessions">): Promise<void> {
  if (!session.schedule && !session.accepted && !session.acceptanceId && !session.paymentId && session.paymentState !== "simulated") return;
  await releaseHolds(ctx, session.companyId, session._id);
  await closeUnpaidCheckout(ctx, session, "The address is outside the service area, so the booking wasn't made.");
  const cleared = { schedule: undefined, accepted: undefined, acceptanceId: undefined, paymentId: undefined, paymentState: "not_required" as const };
  await ctx.db.patch(session._id, cleared);
  Object.assign(session, cleared);
}

// ── The customer's view ─────────────────────────────────────────────────────────────────────────────

export type OfferView = {
  serviceKey: string;
  /** The service's own name and summary in Services, before any display wording. */
  serviceName: string;
  summary: string;
  name: string;
  blurb: string;
  benefits: string[];
  badge: string;
  featured: boolean;
  included: string[];
  excluded: string[];
  per: string;
  /** The price for this property, when there is one. */
  outcome: "firm" | "estimate" | "walkthrough" | "incomplete";
  grandTotalCents: number | null;
  dueNowCents: number;
  balanceCents: number;
  fromCents: number | null;
  reasons: string[];
  missing: string[];
  request: string | null;
  /** What booking this pays, in words, also before the price is known. Null for a request. */
  pays: { later: boolean; words: string } | null;
};

/** The price this property would pay for each offered service, worked out with the same engine. */
export async function offersFor(ctx: Ctx, session: Doc<"bookingSessions">, L: Loaded): Promise<OfferView[]> {
  const out: OfferView[] = [];
  const date = session.schedule ? localParts(session.schedule.startsAt, L.company.timezone).day : undefined;
  for (const row of L.offered) {
    const spec = row.spec;
    const own = session.selection?.serviceKey === row.service.key ? session.selection : null;
    const promotionId = promotionUsable(spec, L.def.behavior.promotionId, date).ok ? L.def.behavior.promotionId : null;
    const input = quoteInputFor(spec, { home: session.home, selection: own ?? { serviceKey: row.service.key, addOns: [], answers: session.selection?.answers ?? {} }, postalCode: session.postalCode, date, promotionId });
    const blocked = instantBlocker(spec, own);
    const policy = L.def.behavior.mode === "instant" && !blocked && !L.unpayable ? L.policy : null;
    const priced = price(spec, input, { taxRateBps: L.finance.taxRateBps, taxable: L.finance.taxable.has(row.service.key), policy });
    const q = priced.quote;
    const request = L.def.behavior.mode !== "instant" ? REQUEST_WORDS[L.def.behavior.mode === "estimate_request" ? "estimate" : "walkthrough"] : blocked ? blocked : L.unpayable ? REQUEST_WORDS.unpayable : q.outcome === "walkthrough" ? "This property needs a walkthrough before a firm price." : q.outcome === "estimate" ? "This is an estimate. The team confirms the price." : null;
    out.push({
      serviceKey: row.service.key,
      serviceName: spec.name,
      summary: spec.summary,
      name: row.offered.displayName || spec.name,
      blurb: row.offered.blurb || spec.summary,
      benefits: row.offered.benefits.length ? row.offered.benefits : spec.included.slice(0, 6).map((item) => (item.section ? `${item.section}: ${item.label}` : item.label)),
      badge: row.offered.badge,
      featured: L.def.services.featuredKey === row.service.key,
      included: spec.included.map((item) => (item.section ? `${item.section}: ${item.label}` : item.label)),
      excluded: spec.excluded,
      per: q.per,
      outcome: q.outcome,
      grandTotalCents: priced.grandTotalCents,
      dueNowCents: priced.dueNowCents,
      balanceCents: priced.balanceCents,
      fromCents: spec.pricing.method === "custom_quote" ? spec.pricing.fromCents : null,
      reasons: q.reasons,
      missing: q.missing,
      request,
      pays: request || !policy ? null : { later: policy.kind === "none", words: policyWords(policy) },
    });
  }
  return out;
}

export type SessionView = Awaited<ReturnType<typeof view>>;

/** Everything the customer's page needs for this session. */
export async function view(ctx: Ctx, session: Doc<"bookingSessions">, company: Doc<"companies">) {
  const L = await load(ctx, session, company);
  if (session.status === "active") session = { ...session, inArea: currentArea(session, L) };
  const quote = session.quote ?? null;
  const outOfArea = session.inArea === false;
  const paidFor = moneyMoving(session);
  // Someone who paid is never asked to "send a request" instead: their booking is finished, or a person takes it.
  const reason = paidFor ? null : finishReason(session, L, quote);
  const request = reason !== null;
  // A customer who paid keeps their steps, whatever happened to the service area since: nobody sends them back to a ZIP form.
  const stopped = outOfArea && session.status === "active" && !paidFor;
  const pays = !request && Boolean(quote && quote.dueNowCents > 0);
  const steps = stepsFor(L.def, { mode: L.def.behavior.mode as BookingMode, sizeNeeded: L.plan.needed, outOfArea: stopped, request, pays: pays || paidFor, detailsFirst: Boolean(L.agreementRule || L.agreementGap) || (session.inArea !== true && !paidFor) });
  const prepared = request || !session.selection ? null : await agreementFor(ctx, session, L, quote);
  const acceptance = session.acceptanceId ? await ctx.db.get(session.acceptanceId) : null;
  const logoUrl = L.settings.profile.logo ? await fileUrl(ctx, L.settings.profile.logo) : null;
  const heroUrl = L.def.theme.heroImage ? await fileUrl(ctx, L.def.theme.heroImage) : null;
  const payment = session.paymentId ? await ctx.db.get(session.paymentId) : null;
  const job = session.jobId ? await ctx.db.get(session.jobId) : null;
  // A test shows Stripe's own form as customers get it: opened with the public key and the company's account, and no payment.
  const testForm = session.test && L.provider === "stripe" && L.canPayByCard ? { publishableKey: stripeConfig()!.publishableKey!, accountId: (await currentStripeAccount(ctx, company._id))!.accountId! } : null;
  const tz = company.timezone;
  return {
    status: session.status,
    test: session.test,
    stepReached: session.step as StepId,
    steps,
    request,
    // A price that couldn't be given says which answer needs a person ("Severe build-up" needs a walkthrough), not that the page does.
    requestWords: reason ? ((L.def.behavior.mode === "instant" && quote && reason === quote.outcome && quote.reasons[0]) || REQUEST_WORDS[reason] || null) : null,
    outOfArea,
    /** Which part was refused: the ZIP code itself, or an exact address beyond the company's distance. */
    outOfAreaPlace: outOfArea && session.address && inArea(L.business, session.postalCode ?? "") !== false ? ("address" as const) : ("zip" as const),
    areaPending: Boolean(session.postalCode && session.inArea === undefined),
    /** The map doesn't know this address, so the customer is asked to check it before paying. */
    addressUnplaced: addressUnplaced(session, L),
    /** Looking the address up on the map: still running, or it couldn't be placed and the team checks it. */
    areaLookup: session.address && session.inArea === undefined ? (session.areaLookup ?? null) : null,
    eligible: L.eligible,
    company: {
      name: L.settings.profile.displayName || company.name,
      phone: L.settings.profile.phone ?? null,
      email: L.settings.profile.email ?? null,
      website: L.settings.profile.website ?? null,
      logoUrl,
      brandColor: L.settings.profile.brandColor,
      accentColor: L.settings.profile.accentColor,
      timezone: tz,
      texting: await textConsentFor(ctx, company._id, L.settings.handle),
    },
    definition: L.def,
    heroUrl,
    contact: session.contact ? { firstName: session.contact.firstName, lastName: session.contact.lastName, email: session.contact.email, phone: session.contact.phone, textOk: session.contact.textOk, textVersion: session.contact.textVersion ?? null } : null,
    postalCode: session.postalCode ?? null,
    size: L.plan,
    home: session.home,
    // Prices are for places the company serves. Outside them there is nothing to choose from.
    offers: stopped ? [] : await offersFor(ctx, session, L),
    /** Everything this booking includes, from the version the customer was quoted. */
    summary: await summaryOf(ctx, session, L),
    selection: session.selection ?? null,
    quote: quote
      ? {
          serviceKey: quote.serviceKey,
          outcome: quote.outcome,
          lines: quote.lines,
          totalCents: quote.totalCents,
          taxCents: quote.taxCents,
          taxLabel: quote.taxLabel ?? null,
          grandTotalCents: quote.grandTotalCents,
          dueNowCents: quote.dueNowCents,
          balanceCents: quote.balanceCents,
          policyWords: policyWords(quote.policy),
          balanceTerms: quote.policy?.balanceTerms ?? "",
          per: quote.per,
          inputHash: quote.inputHash,
          scheduleLabel: quote.schedule ? scheduleLabel(quote.schedule as never) : null,
          elapsedMinutes: quote.elapsedMinutes,
          crew: quote.crew,
          windowMinutes: quote.windowMinutes,
        }
      : null,
    accepted: session.accepted ?? null,
    scheduling: { mode: L.settings.scheduling.mode, horizonDays: L.settings.scheduling.horizonDays },
    schedule: session.schedule
      ? {
          date: session.schedule.date,
          startsAt: session.schedule.startsAt,
          windowMinutes: session.schedule.windowMinutes,
          preferredOnly: session.schedule.preferredOnly,
          label: new Intl.DateTimeFormat("en-US", { timeZone: tz, weekday: "long", month: "long", day: "numeric" }).format(new Date(session.schedule.startsAt)),
          windowLabel: session.schedule.preferredOnly
            ? // The time they asked for, never as a promise.
              `About ${fmtClock(session.schedule.startsAt, tz)}, once the team confirms it`
            : session.schedule.windowMinutes > 0
              ? `Arrives ${fmtClock(session.schedule.startsAt, tz)}–${fmtClock(session.schedule.startsAt + session.schedule.windowMinutes * MINUTE, tz)}`
              : `Starts at ${fmtClock(session.schedule.startsAt, tz)}`,
        }
      : null,
    holdExpiresAt: session.schedule?.holdId ? ((await ctx.db.get(session.schedule.holdId))?.expiresAt ?? null) : null,
    address: session.address ?? null,
    answers: session.answers,
    accessSaved: Boolean(session.accessNotes),
    questions: visibleQuestions(questionsOf(session, L), { answers: session.answers, serviceKey: session.selection?.serviceKey ?? null, mode: L.def.behavior.mode }),
    agreement: L.agreementRule && !request
      ? {
          required: true,
          title: prepared?.ok ? prepared.title : L.agreementRule.label,
          markdown: prepared?.ok ? prepared.markdown : null,
          hash: prepared?.ok ? prepared.hash : null,
          unavailable: prepared && !prepared.ok ? "The agreement can't be shown yet. Choose a service and time first." : null,
          accepted: session.agreementState === "accepted",
          signerName: acceptance?.signerName ?? null,
        }
      : L.agreementGap === "not_known_yet" && !request
        ? // Which terms depends on the state, so they follow the address. Said now, so the page stops to have them signed.
          { required: true, title: "service agreement", markdown: null, hash: null, unavailable: null, accepted: false, signerName: null }
        : null,
    payment: {
      required: pays,
      state: session.paymentState,
      provider: payment?.square ? ("square" as const) : payment?.stripe ? ("stripe" as const) : L.provider,
      /** Too small for the provider to take online, so the company has to be contacted. */
      belowMinimum: pays && !paidFor && quote!.dueNowCents < L.minCents,
      /** What was actually received, never what was asked for. */
      paidCents: payment?.status === "succeeded" ? payment.amountCents : 0,
      canPayByCard: L.canPayByCard,
      testForm,
      testMode: L.stripeTestMode,
      paymentId: session.paymentId ?? null,
      problem: payment?.problem ?? null,
    },
    states: {
      answers: session.answersState,
      quote: session.quoteState,
      agreement: session.agreementState,
      payment: session.paymentState,
      capacity: session.capacityState,
      confirmation: session.confirmationState,
    },
    blockers: session.blockers,
    detailsTiming: L.def.behavior.detailsTiming,
    confirmation: {
      confirmedAt: session.confirmedAt ?? null,
      requestedAt: session.requestedAt ?? null,
      reference: sha256(`booking-reference:${session._id}`).slice(0, 8).toUpperCase(),
      // Whether a cleaner has accepted is Dispatch's and is never claimed here.
      visitScheduled: Boolean(job && job.status === "scheduled"),
    },
    versionNotice: session.versionNotice ?? null,
  };
}

function fmtClock(at: number, tz: string): string {
  return new Intl.DateTimeFormat("en-US", { timeZone: tz, hour: "numeric", minute: "2-digit" }).format(new Date(at));
}
