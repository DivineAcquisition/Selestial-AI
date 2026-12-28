/**
 * One customer's booking, worked out from the record. `load` gathers what the session's experience,
 * the company's rules and the published services say; `recalc` works out every state again and saves
 * it; `view` is what the customer's page shows, and nothing more.
 *
 * The public view never carries internal costs, margins, cleaner names, staffing, other customers, team
 * notes or anything from another company. Access answers are shown back only as "saved".
 */
import type { Place } from "../coverage";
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
import { ENGINE_VERSION, type QuoteInput } from "../services/engine";
import { dayFullness } from "../services/operations";
import { canonical, inputHash, publishedByKey } from "../services/store";
import { scheduleLabel } from "../services/words";
import { scopeFor, spacesOf } from "../services/spaces";
import type { Spec } from "../services/spec";
import { localParts } from "../availability";
import { sha256 } from "../agreements/hash";
import { stateCode } from "../usStates";
import { prepareAgreement, type BookingFacts, type Prepared } from "./agreement";
import { anyoneWorks, holdLive, releaseHolds } from "./capacity";
import { closeUnpaidCheckout, moneyMoving } from "./checkout";
import { settleTime } from "./holding";
import { describeOutcome, REQUEST_WORDS, whatChanged, type Outcome, type RequestReason } from "./outcome";
import { termsAccepted } from "./sameDay";
import { bookingSummary, type BookingSummary } from "./summary";
import { upgradeDefinition, type BookingMode, type Definition, type OfferedService, type StepId } from "./definition";
import { choicesNeeded, confirmationGate, matchesAccepted, matchesAcceptedPrice, instantBlocker, policyIdFor, price, priceNeedsDate, promotionUsable, quoteInputFor, sizeComplete, sizeNeedsRequest, sizePlan, stepsFor, visibleQuestions, type HomeFacts, type Selection, type SizePlan } from "./logic";
import { bookingSettingsOf, dueNow, policyWords, type BookingSettings } from "./settings";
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
  /** What a service asks for when booking: its own policy or the form's. `missing`: it names one the rules no longer have. */
  policyFor: (serviceKey: string) => { policy: PaymentPolicy | null; missing: boolean };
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
  /** How full the company's day around this instant is. Read once per day, however many services are priced for it. */
  fullness: (at: number) => Promise<number | undefined>;
  /** Whether times are reserved at all: the company books by capacity, and somebody ready has said when they work or the Owner takes bookings without one. */
  timesHeld: () => Promise<boolean>;
};

/** Asks once per key, and hands everybody the same answer. */
export function once<K, V>(read: (key: K) => Promise<V>, keyOf: (key: K) => string): (key: K) => Promise<V> {
  const asked = new Map<string, Promise<V>>();
  return (key) => {
    const id = keyOf(key);
    if (!asked.has(id)) asked.set(id, read(key));
    return asked.get(id)!;
  };
}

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
  const policyFor: Loaded["policyFor"] = (serviceKey) => {
    const id = def.behavior.mode === "instant" ? policyIdFor(def, serviceKey) : null;
    const policy = id ? (settings.paymentPolicies.find((p) => p.id === id) ?? null) : null;
    return { policy, missing: id !== null && policy === null };
  };
  const { rule: agreementRule, gap: agreementGap } = agreementChoice(def, settings, session);
  const online = await onlinePaymentState(ctx, company._id);
  let eligible: Loaded["eligible"] = { ok: true };
  if (company.suspendedAt) eligible = { ok: false, why: "This company isn't taking online bookings right now." };
  // Booking pages are part of the full plan, not Recruiter (platform review P3-031: a page published before a move to
  // Recruiter kept booking visits).
  else if (!session.test && !isFullPlan(verifiedPlan(company))) eligible = { ok: false, why: "This company isn't taking online bookings right now." };
  else if (!session.test && experience.status !== "published") eligible = { ok: false, why: "This booking page has been closed. Please contact the company." };
  else if (offered.length && offered.every((row) => policyFor(row.service.key).missing)) eligible = { ok: false, why: "The payment terms for this page are unavailable. Please contact the company." };
  else if (session.selection && policyFor(session.selection.serviceKey).missing) eligible = { ok: false, why: "The payment terms for this service are unavailable. Choose another, or contact the company." };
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
    policyFor,
    agreementRule,
    agreementGap,
    eligible,
    provider: online.provider,
    minCents: online.minCents,
    canPayByCard: online.ready,
    stripeTestMode: online.testMode,
    fullness: once((at: number) => dayFullness(ctx, company, at), (at) => localParts(at, company.timezone).day),
    timesHeld: once(async () => settings.scheduling.mode === "capacity" && (settings.scheduling.payForPreferred === true || (await anyoneWorks(ctx, company._id))), () => "") as () => Promise<boolean>,
  };
}

/**
 * Whether the company serves this place, by the one coverage evaluator (lib/coverage.ts): true, false, or
 * undefined while it can't be told (a coverage circle needs the address's map location).
 */
export function inArea(business: BusinessSettings, place: string | Place): boolean | undefined {
  return bookingArea(coverageConfig(business), typeof place === "string" ? { postalCode: place } : place);
}

/** Never trust a previous decision when an Owner changes the service area mid-booking. */
export function currentArea(session: Doc<"bookingSessions">, L: Loaded) {
  if (!session.postalCode) return undefined;
  if (session.address && session.address.postalCode !== session.postalCode) return false;
  return inArea(L.business, session.address ?? session.postalCode);
}

type Priced = Pick<SessionQuote, "outcome" | "awaitingDate">;

/**
 * Why a choice must become a request instead of an instant booking, or null. A price that only waits for the visit's date
 * is not a reason: with a date it is firm, so the time can be reserved.
 */
function choiceReason(session: Doc<"bookingSessions">, L: Loaded, row: OfferedRow | null, selection: Selection | null, quote: Priced | null): RequestReason | null {
  if (session.inArea === false) return "out_of_area";
  // The address is in, but coverage circles can't place it on the map: the team confirms before it is booked.
  if (session.address && session.inArea === undefined && L.business.radii.length > 0) return "area_check";
  if (L.def.behavior.mode === "estimate_request") return "estimate";
  if (L.def.behavior.mode === "walkthrough_request") return "walkthrough";
  const gap = row && selection?.serviceKey !== session.selection?.serviceKey ? agreementChoice(L.def, L.settings, { address: session.address, selection: { serviceKey: row.service.key, addOns: [], answers: {} } }).gap : L.agreementGap;
  if (gap === "none_approved") return "agreement";
  if (sizeNeedsRequest(L.plan, session.home, L.def.behavior.customQuoteAboveArea, row?.spec)) return "size";
  if (row && instantBlocker(row.spec, selection)) return row.spec.pricing.method === "custom_quote" ? "service" : "recurring";
  if (quote?.outcome === "walkthrough") return "needs_walkthrough";
  if (quote?.outcome === "estimate" && !quote.awaitingDate) return "estimated_price";
  return null;
}

const rowOf = (L: Loaded, serviceKey: string | undefined) => (serviceKey ? (L.offered.find((r) => r.offered.serviceKey === serviceKey) ?? null) : null);

/** Why this session must become a request instead of an instant booking, or null. */
export function requestReason(session: Doc<"bookingSessions">, L: Loaded, quote: SessionQuote | null): RequestReason | null {
  return choiceReason(session, L, rowOf(L, session.selection?.serviceKey), session.selection ?? null, quote);
}

/**
 * Why finishing this session sends a request instead of making a visit, or null: a request reason, or a time chosen
 * only as a preference ("request a time" rules, or no cleaner has said when they work). Nothing is reserved for a
 * preferred time, so the team confirms it with the customer; it was never confirmable and could not be sent
 * (platform review P2-078). The capacity reads keep using requestReason, so a preference already chosen does not
 * stop live times being offered again.
 */
export function finishReason(session: Doc<"bookingSessions">, L: Loaded, quote: SessionQuote | null): RequestReason | null {
  return requestReason(session, L, quote) ?? (session.schedule?.preferredOnly && !timeLater(session, L, quote) ? "preferred_time" : null);
}

/**
 * Money arrived for a time that was only a preference when the payment was started (one release did this). It isn't a
 * request any more: the time is taken now, or a person settles another (handoff.commitBooking).
 */
export function timeLater(session: Doc<"bookingSessions">, L: Loaded, quote: SessionQuote | null): boolean {
  return Boolean(session.schedule?.preferredOnly && session.payBeforeTime && moneyMoving(session)) && requestReason(session, L, quote) === null;
}

export { REQUEST_WORDS };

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
  return bookingSummary(row.spec, { displayName: row.offered.displayName, home: session.home, selection: session.selection, sizeLabel: card?.label ?? null, quoteInput: JSON.parse(session.quote.input) as QuoteInput });
}

/** What one price is worked out from. `startsAt`: the time chosen, or undefined while there is none. */
type QuoteFacts = { home: HomeFacts; selection: Selection | null; postalCode?: string; startsAt?: number; /** Booked on the day itself. */ sameDay?: boolean };

/**
 * The one server path from a service to an amount: the engine, on the company's own calendar day, with that day's
 * demand, the form's approved promotion, tax, and the payment policy. The card, the picker, the review, the acceptance,
 * the invoice and the payment all come from here; nothing is worked out in the page.
 */
async function quoteService(ctx: Ctx, L: Loaded, row: OfferedRow, facts: QuoteFacts): Promise<SessionQuote> {
  void ctx;
  const spec = row.spec;
  const date = facts.startsAt !== undefined ? localParts(facts.startsAt, L.company.timezone).day : undefined;
  const promotionId = promotionUsable(spec, L.def.behavior.promotionId, date).ok ? L.def.behavior.promotionId : null;
  const input = quoteInputFor(spec, { home: facts.home, selection: facts.selection ?? { serviceKey: row.service.key, addOns: [], answers: {} }, postalCode: facts.postalCode, date, sameDay: facts.sameDay && L.settings.scheduling.sameDay?.serviceKeys.includes(row.service.key), promotionId });
  if (facts.startsAt !== undefined && spec.modifiers.demand.enabled && spec.modifiers.demand.busyDay.enabled) {
    const fullness = await L.fullness(facts.startsAt);
    if (fullness !== undefined) input.dayFullnessPercent = fullness;
  }
  const { policy } = L.policyFor(row.service.key);
  const priced = price(spec, input, { taxRateBps: L.finance.taxRateBps, taxable: L.finance.taxable.has(row.service.key), policy });
  const q = priced.quote;
  const schedule = facts.selection?.schedule;
  const quote: SessionQuote = {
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
    elapsedMinutes: Math.max(15, Math.round(q.time.elapsedMinutes || spec.team.maxVisitMinutes / 2)),
    crew: Math.max(1, q.time.crewSize || spec.team.crewSize),
    windowMinutes: spec.team.arrivalWindowMinutes || L.settings.scheduling.defaultWindowMinutes,
    ...(schedule ? { schedule } : {}),
    ...(q.awaitingDate ? { awaitingDate: true } : {}),
    computedAt: Date.now(),
  };
  return { ...quote, termsHash: termsHash(spec, input, quote) };
}

/**
 * What the customer agrees to. How full the day is isn't in it, only what that did to the price: a visit booked by
 * somebody else that moves no amount asks nobody to accept again.
 */
function termsHash(spec: Spec, input: QuoteInput, quote: SessionQuote): string {
  const { dayFullnessPercent, ...facts } = input;
  void dayFullnessPercent;
  return sha256(
    canonical({
      service: quote.serviceKey,
      scope: { name: spec.name, summary: spec.summary, included: scopeFor(spec, input.spaces).map((item) => [item.section ?? "", item.label]), excluded: spec.excluded },
      ...(spec.pricing.method === "recurring_package" ? { plan: spec.pricing } : {}),
      facts,
      lines: quote.lines.map((line) => [line.key, line.label, line.amountCents]),
      amounts: [quote.totalCents, quote.taxCents, quote.grandTotalCents, quote.dueNowCents],
      balance: quote.policy ? [quote.policy.kind, quote.policy.balanceTerms] : null,
    }),
  );
}

/** The same-day charge is for a time that is kept today. A request to look for somebody never carries it. */
const rushed = (session: Doc<"bookingSessions">) => Boolean(session.schedule?.sameDay && !session.schedule.preferredOnly);

/** The selected service's price, with the split its policy would ask for if it can be booked. */
export async function choiceQuote(ctx: Ctx, session: Doc<"bookingSessions">, L: Loaded): Promise<SessionQuote | null> {
  const row = rowOf(L, session.selection?.serviceKey);
  if (!row || !session.selection) return null;
  return quoteService(ctx, L, row, { home: session.home, selection: session.selection, postalCode: session.postalCode, startsAt: session.schedule?.startsAt, sameDay: rushed(session) });
}

/** A request collects nothing, so its price carries no split and no policy to show one with. */
function asFinished(session: Doc<"bookingSessions">, L: Loaded, quote: SessionQuote | null): SessionQuote | null {
  if (!quote || finishReason(session, L, quote) === null) return quote;
  return { ...quote, dueNowCents: 0, balanceCents: quote.grandTotalCents ?? 0, policy: null };
}

/** The quote for the selected service as this session would finish it: with what is due today, or nothing for a request. */
export async function quoteFor(ctx: Ctx, session: Doc<"bookingSessions">, L: Loaded): Promise<SessionQuote | null> {
  return asFinished(session, L, await choiceQuote(ctx, session, L));
}

/** Whether a policy this page asks to be acknowledged still isn't. */
export function policiesPending(session: Pick<Doc<"bookingSessions">, "policiesAccepted">, L: Pick<Loaded, "def">): boolean {
  return (L.def.content.policies ?? []).some((policy) => policy.acknowledge && !session.policiesAccepted?.some((row) => row.id === policy.id && row.url === policy.url));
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
    spaces: session.selection?.spaces,
  };
}

export async function agreementFor(ctx: Ctx, session: Doc<"bookingSessions">, L: Loaded, quote: SessionQuote | null): Promise<Prepared | null> {
  if (!L.agreementRule) return null;
  return prepareAgreement(ctx, L.company._id, L.agreementRule, agreementFacts(session, L, quote));
}

/** Whether the customer has given everything the booking needs, apart from price, time, signature and payment. */
export function answersComplete(session: Doc<"bookingSessions">, L: Loaded, request: boolean): boolean {
  if (!session.contact || !session.postalCode) return false;
  if (!request && !sizeComplete(L.plan, session.home)) return false;
  if (!session.address) return false;
  const questions = visibleQuestions(L.def.behavior.questions, { answers: session.answers, serviceKey: session.selection?.serviceKey ?? null, mode: L.def.behavior.mode });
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
  let worked = settled || (area === false && !paidFor) ? null : await choiceQuote(ctx, session, L);
  // The time follows the choice: let go for a request, taken again for another length, crew or service.
  if (worked && session.schedule && !paidFor && (await settleTime(ctx, session, L, worked, requestReason(session, L, worked)))) worked = await choiceQuote(ctx, session, L);
  const quote = settled ?? asFinished(session, L, worked);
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
  const quoteState: Doc<"bookingSessions">["quoteState"] = !quote ? "none" : session.accepted && !(settled ? matchesAcceptedPrice(quote, session.accepted) : matchesAccepted(quote, session.accepted, session.schedule?.startsAt)) ? "changed" : quote.outcome;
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
    quote: quote ? { outcome: quote.outcome, grandTotalCents: quote.grandTotalCents, inputHash: quote.inputHash, dueNowCents: quote.dueNowCents, termsHash: quote.termsHash } : null,
    accepted: session.accepted ?? null,
    startsAt: settled ? session.accepted?.startsAt : session.schedule?.startsAt,
    policiesPending: !paidFor && policiesPending(session, L),
    sameDayPending: !paidFor && Boolean(session.schedule?.sameDay) && !termsAccepted(L, session.schedule, session.sameDayAccepted),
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
    // Accepted for a day that is no longer the one chosen: gone with it, like its charge.
    ...(session.sameDayAccepted && session.sameDayAccepted.date !== session.schedule?.date ? { sameDayAccepted: undefined } : {}),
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
  /** The visit's date can still change this price: it is said beside the amount until there is one. */
  pendingDate: boolean;
  /** What choosing this does, and what is due today (outcome.ts). The one place the page reads it from. */
  outcomeFor: Outcome;
  /** Why choosing this sends a request, or null. The same words as `outcomeFor.why`. */
  request: string | null;
  extras: { id: string; label: string; priceCents: number; per: "visit" | "item" | "hour"; itemWord: string | null; max: number; included: boolean }[];
  conditions: { id: string; label: string }[];
  frequencies: { schedule: string; label: string; discount: string }[];
  questions: { id: string; label: string; kind: "number" | "choice" | "yes_no" | "text"; required: boolean; options: string[] }[];
  unitWord: string | null;
  /** A focused clean: the spaces a customer picks from, in order. Empty for every other service. */
  spaces: { id: string; label: string; priceCents: number; max: number }[];
  /** What still has to be chosen on the card before it has a price, first one first. */
  needs: string[];
  /** What approved discounts take off this exact scope, and what it costs without them. Null when nothing does. */
  savings: { cents: number; wasCents: number; label: string } | null;
};

function discountWords(a: { kind: "percent" | "fixed"; value: number }): string {
  return a.kind === "percent" ? `${a.value}% off each visit` : `$${(a.value / 100).toFixed(2)} off each visit`;
}

/**
 * What the discounts on a quote's own lines take off, and the price of the very same scope without them, both from the
 * engine. Said only when the price was really reduced: a code, a campaign or a claim is never a saving by itself.
 */
function savingsOf(spec: Spec, quote: SessionQuote, L: Loaded, serviceKey: string): OfferView["savings"] {
  const off = quote.lines.filter((line) => line.kind === "discount" && line.amountCents < 0);
  if (!off.length || quote.grandTotalCents === null) return null;
  const input = JSON.parse(quote.input) as QuoteInput;
  delete input.promotionId;
  delete input.schedule;
  const full = price(spec, input, { taxRateBps: L.finance.taxRateBps, taxable: L.finance.taxable.has(serviceKey), policy: null }).grandTotalCents;
  return full !== null && full > quote.grandTotalCents ? { cents: full - quote.grandTotalCents, wasCents: full, label: off.map((line) => line.label).join(" and ") } : null;
}

const choiceOf = (session: Doc<"bookingSessions">, serviceKey: string): Selection | null => (session.selection?.serviceKey === serviceKey ? session.selection : null);

/** A price that couldn't be given says which answer needs a person ("Severe build-up" needs a walkthrough), not that the page does. */
const whyWords = (L: Loaded, reason: RequestReason | null, quote: Pick<SessionQuote, "reasons"> | null): string | undefined => (L.def.behavior.mode === "instant" && (reason === "needs_walkthrough" || reason === "estimated_price") ? quote?.reasons[0] : undefined);

/** What a price means for a session: the shared outcome, with the split it would have once the visit has a date. */
async function offerOutcome(session: Doc<"bookingSessions">, L: Loaded, row: OfferedRow, quote: SessionQuote, pendingDate: boolean): Promise<Outcome> {
  const own = choiceOf(session, row.service.key);
  const time = own ? session.schedule : undefined;
  const reason = choiceReason(session, L, row, own, quote);
  // A date-less price is worked out as if nothing else moved it, so its deposit is only what it would be.
  const about = quote.awaitingDate && quote.grandTotalCents !== null ? dueNow(quote.policy ?? L.policyFor(row.service.key).policy, quote.grandTotalCents) : quote.dueNowCents;
  const held = time ? !time.preferredOnly : await L.timesHeld();
  return describeOutcome({
    unavailable: reason === null && L.policyFor(row.service.key).missing,
    reason: reason ?? (held || quote.outcome === "incomplete" ? null : "preferred_time"),
    why: whyWords(L, reason, quote),
    quote: { outcome: quote.outcome, grandTotalCents: quote.grandTotalCents, dueNowCents: about, balanceCents: (quote.grandTotalCents ?? 0) - about, balanceTerms: quote.policy?.balanceTerms ?? "" },
    pendingDate,
    reserves: Boolean(own && time && !time.preferredOnly && (session.capacityState === "held" || session.capacityState === "committed")),
  });
}

/**
 * What this property would pay for each offered service. The one chosen shows the session's own quote, the amount that is
 * accepted and charged; the others are worked out the same way for the same day.
 */
export async function offersFor(ctx: Ctx, session: Doc<"bookingSessions">, L: Loaded): Promise<OfferView[]> {
  const out: OfferView[] = [];
  for (const row of L.offered) {
    const spec = row.spec;
    const own = choiceOf(session, row.service.key);
    const quote =
      own && session.quote?.serviceKey === row.service.key
        ? session.quote
        : await quoteService(ctx, L, row, { home: session.home, selection: own ?? { serviceKey: row.service.key, addOns: [], answers: session.selection?.answers ?? {} }, postalCode: session.postalCode, startsAt: session.schedule?.startsAt, sameDay: rushed(session) });
    const pendingDate = quote.grandTotalCents !== null && !session.schedule && (quote.awaitingDate === true || (quote.outcome === "firm" && priceNeedsDate(spec, L.def.behavior.promotionId)));
    const outcome = await offerOutcome(session, L, row, quote, pendingDate);
    const request = outcome.kind === "request";
    const repeats = spec.modifiers.recurring.enabled && spec.pricing.method !== "recurring_package";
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
      per: quote.per,
      outcome: quote.outcome,
      grandTotalCents: quote.grandTotalCents,
      dueNowCents: request ? 0 : quote.dueNowCents,
      balanceCents: request ? (quote.grandTotalCents ?? 0) : quote.balanceCents,
      fromCents: spec.pricing.method === "custom_quote" ? spec.pricing.fromCents : null,
      reasons: quote.reasons,
      missing: quote.missing,
      pendingDate,
      outcomeFor: outcome,
      request: outcome.why,
      extras: L.def.services.showExtras
        ? spec.addOns.map((a) => ({ id: a.id, label: a.label, priceCents: a.priceCents, per: a.per, itemWord: a.itemWord ?? null, max: a.maxQuantity, included: Boolean(a.coversItemId && spec.included.some((i) => i.id === a.coversItemId)) }))
        : [],
      conditions: spec.modifiers.condition.enabled ? spec.modifiers.condition.levels.map((l) => ({ id: l.id, label: l.label })) : [],
      frequencies: L.def.services.showFrequencies && repeats ? spec.modifiers.recurring.options.map((o) => ({ schedule: o.schedule, label: scheduleLabel(o.schedule), discount: discountWords(o.discount) })) : [],
      questions: spec.questions.map((qq) => ({ id: qq.id, label: qq.label, kind: qq.kind, required: qq.required, options: qq.options })),
      unitWord: spec.pricing.method === "per_unit" ? spec.pricing.unitWord : null,
      spaces: spacesOf(spec).map((space) => ({ id: space.id, label: space.label, priceCents: space.unitCents, max: space.maxQuantity })),
      needs: choicesNeeded(spec, own),
      savings: savingsOf(spec, quote, L, row.service.key),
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
  // Prices are for places the company serves. Outside them there is nothing to choose from.
  const offers = stopped ? [] : await offersFor(ctx, session, L);
  const chosen = session.selection ? offers.find((o) => o.serviceKey === session.selection!.serviceKey) : undefined;
  const paidCents = payment?.status === "succeeded" ? payment.amountCents : session.paymentState === "simulated" ? (quote?.dueNowCents ?? 0) : 0;
  // Refunded and closed: nothing is due, and nothing is left to do.
  const outcome =
    session.status === "cancelled"
      ? null
      : paidFor || session.paymentState === "simulated"
      ? describeOutcome({ reason: null, pendingDate: false, reserves: session.capacityState === "held" || session.capacityState === "committed", quote: quote ? { outcome: quote.outcome, grandTotalCents: quote.grandTotalCents, dueNowCents: quote.dueNowCents, balanceCents: quote.balanceCents, balanceTerms: quote.policy?.balanceTerms ?? "" } : null, payment: { state: session.paymentState, paidCents, needsPerson: session.status === "needs_attention" } })
      : reason
        ? describeOutcome({ reason, why: whyWords(L, reason, quote), pendingDate: false, reserves: false, quote: null })
        : (chosen?.outcomeFor ?? null);
  // Before a time is chosen the saved price still carries the split it would have. Where choosing one only asks for it,
  // the price says what the card says: nothing is due.
  const shown = quote && outcome?.kind === "request" ? { ...quote, dueNowCents: 0, balanceCents: quote.grandTotalCents ?? 0, policy: null } : quote;
  return {
    status: session.status,
    test: session.test,
    stepReached: session.step as StepId,
    steps,
    request,
    // The same words as on the card and in the review.
    requestWords: outcome?.why ?? (reason ? (REQUEST_WORDS[reason] ?? null) : null),
    /** What finishing this booking does, and what is due today: the same facts as its card (outcome.ts). */
    outcome,
    outOfArea,
    /** Which part was refused: the ZIP code itself, or an exact address beyond the company's distance. */
    outOfAreaPlace: outOfArea && session.address && inArea(L.business, session.postalCode ?? "") !== false ? ("address" as const) : ("zip" as const),
    areaPending: Boolean(session.postalCode && session.inArea === undefined),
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
    offers,
    /** Everything this booking includes, from the version the customer was quoted. */
    summary: await summaryOf(ctx, session, L),
    selection: session.selection ?? null,
    quote: shown
      ? {
          serviceKey: shown.serviceKey,
          outcome: shown.outcome,
          lines: shown.lines,
          totalCents: shown.totalCents,
          taxCents: shown.taxCents,
          taxLabel: shown.taxLabel ?? null,
          grandTotalCents: shown.grandTotalCents,
          dueNowCents: shown.dueNowCents,
          balanceCents: shown.balanceCents,
          policyWords: policyWords(shown.policy),
          balanceTerms: shown.policy?.balanceTerms ?? "",
          per: shown.per,
          inputHash: shown.inputHash,
          termsHash: shown.termsHash ?? null,
          scheduleLabel: shown.schedule ? scheduleLabel(shown.schedule as never) : null,
          elapsedMinutes: shown.elapsedMinutes,
          crew: shown.crew,
          windowMinutes: shown.windowMinutes,
        }
      : null,
    accepted: session.accepted ?? null,
    /** What moved since it was accepted, when something did. */
    changed: quote && session.accepted && session.quoteState === "changed" ? whatChanged(session.accepted, { serviceKey: quote.serviceKey, grandTotalCents: quote.grandTotalCents, dueNowCents: quote.dueNowCents, startsAt: session.schedule?.startsAt }) : null,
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
    /** The company's own policies, with which of the ones that need it were acknowledged. */
    policies: (L.def.content.policies ?? []).map((policy) => ({ ...policy, accepted: Boolean(session.policiesAccepted?.some((row) => row.id === policy.id && row.url === policy.url)) })),
    /** Outside the area: whether an email can be left to hear when that changes. */
    waitlist: outOfArea && L.def.behavior.waitlist === true,
    /** The home is past what is priced online: the short quote request takes it from here. */
    oversize: sizeNeedsRequest(L.plan, session.home, L.def.behavior.customQuoteAboveArea),
    /** Booked for today: what has to be accepted first, and whether it was. The charge itself is a line of the quote. */
    sameDay: session.schedule?.sameDay && L.settings.scheduling.sameDay ? { terms: L.settings.scheduling.sameDay.terms, version: L.settings.scheduling.sameDay.termsVersion, accepted: termsAccepted(L, session.schedule, session.sameDayAccepted) } : null,
    holdExpiresAt: session.schedule?.holdId ? ((await ctx.db.get(session.schedule.holdId))?.expiresAt ?? null) : null,
    address: session.address ?? null,
    answers: session.answers,
    accessSaved: Boolean(session.accessNotes),
    questions: visibleQuestions(L.def.behavior.questions, { answers: session.answers, serviceKey: session.selection?.serviceKey ?? null, mode: L.def.behavior.mode }),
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
