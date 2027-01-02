/**
 * One customer's booking, worked out from the record. `load` gathers what the session's experience,
 * the company's rules and the published services say; `recalc` works out every state again and saves
 * it; `view` is what the customer's page shows, and nothing more.
 *
 * The public view never carries internal costs, margins, cleaner names, staffing, other customers, team
 * notes or anything from another company. Access answers are shown back only as "saved".
 */
import { DEFAULT_PREP } from "../field/prep";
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
import { cannotHold, holdHash, holdWords, type HoldTerms } from "../finance/holdOffer";
import { holdDueAt, type LeadHours } from "../finance/holdRules";
import { customerHold } from "../finance/holdCustomer";
import type { HoldAccount } from "../finance/holdAccount";
import { holdsReady } from "../finance/holds";
import { authorizationFor, balanceWords, savedCardAccount, type AutopayOffer } from "../finance/savedCard";
import { amountRequested } from "../finance/invoiceState";
import { payToken, payUrl } from "../finance/payLinks";
import { businessSettingsOf, type BusinessSettings } from "../settings/business";
import { ENGINE_VERSION, scheduleFacts, type QuoteInput } from "../services/engine";
import { dayFullness } from "../services/operations";
import { canonical, inputHash, publishedByKey } from "../services/store";
import { formatCents, scheduleLabel } from "../services/words";
import { scopeFor, spacesOf } from "../services/spaces";
import type { Schedule, Spec } from "../services/spec";
import { DOC_TYPE_BY_KEY } from "../agreements/catalog";
import { localParts } from "../availability";
import { sha256 } from "../agreements/hash";
import { stateCode } from "../usStates";
import { prepareAgreement, type BookingFacts, type Prepared } from "./agreement";
import { canStaff, holdLive, readyTeam, releaseHolds, type Need } from "./capacity";
import { closeUnpaidCheckout, moneyMoving } from "./checkout";
import { capabilityOn } from "./capabilities";
import { heldCredit, keepCredit, settleCredit, usableCredits, withCredit } from "./credit";
import { settleTime } from "./holding";
import { canEmail } from "./mailbox";
import { describeOutcome, REQUEST_WORDS, whatChanged, type Outcome, type RequestReason } from "./outcome";
import { joinQuotes } from "./pairQuote";
import { daysWords, discountWords as discountWordsOf, pairBlocker, pairCadence, type PairOffer, type VisitDiscount } from "./pairs";
import { referralFor } from "./referral";
import { firstRenewal, laterWords, longDate, planTerms, type PlanQuote, type RepeatRule } from "./repeat";
import { termsAccepted } from "./sameDay";
import { bookingSummary, type BookingSummary } from "./summary";
import { upgradeDefinition, type BookingMode, type CustomQuestion, type Definition, type OfferedService, type StepId } from "./definition";
import { choicesNeeded, confirmationGate, detailNeedsPerson, detailQuestions, matchesAccepted, matchesAcceptedPrice, instantBlocker, pairPolicyId, paymentOf, policyIdFor, price, priceNeedsDate, promotionUsable, quoteInputFor, sizeComplete, sizeNeedsRequest, sizePlan, stepsFor, visibleQuestions, type HomeFacts, type Selection, type SizePlan } from "./logic";
import { bookingSettingsOf, dueNow, opensHours, policyWords, type BookingSettings } from "./settings";
import type { BookingAgreementRule, ChosenTime, PaymentPolicy, SessionQuote } from "./schema";
import { fileUrl } from "../files/intake";

type Ctx = QueryCtx | MutationCtx;
const MINUTE = 60_000;

export type OfferedRow = { offered: OfferedService; spec: Spec; service: Doc<"services">; version: Doc<"serviceVersions"> };
/** A two-visit offer this page can sell now, with both of its published services. */
export type PairRow = { pair: PairOffer; first: OfferedRow; second: OfferedRow };

export type Loaded = {
  company: Doc<"companies">;
  experience: Doc<"bookingExperiences">;
  def: Definition;
  settings: BookingSettings;
  business: BusinessSettings;
  /** Visible offered services that have a live published version, in the experience's order. */
  offered: OfferedRow[];
  /** Two-visit offers, while the booking rules allow them. */
  pairs: PairRow[];
  /** Services a plan's first visit can be instead, by key, whether or not they have a card of their own. */
  firsts: OfferedRow[];
  /** What starting a plan online needs beyond the choice: a card can be saved and charged, and the form's agreement can say a plan. */
  canEnroll: { card: boolean; agreement: boolean };
  /** Somebody's referral code this booking came with, while it still counts for whoever is booking, and the promotion it brings. */
  referral: { code: Doc<"referralCodes">; promotionId: string | null } | null;
  plan: SizePlan;
  finance: { taxRateBps: number; taxLabel: string; taxable: Set<string> };
  /**
   * How a choice is paid: its own policy or the form's, and the company's deposit when neither names one.
   *  - `missing`: it names a policy the rules no longer have.
   *  - `openTeam`: the opening hours are offered for it while no ready cleaner fits (settings.ts opensHours).
   *  - `unpayable`: published before every form took a deposit, by a company that can't take a card yet. It takes requests:
   *    not free visits, and not a checkout nobody can finish.
   */
  policyFor: (choice: string | { serviceKey: string; pairId?: string }) => { policy: PaymentPolicy | null; missing: boolean; openTeam: boolean; unpayable: boolean };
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
  timesHeld: (choice: { serviceKey: string; pairId?: string }, needs: Need[]) => Promise<boolean>;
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

/** How a service that isn't on the form under its own card is named: as Services names it. */
const plainOffer = (serviceKey: string): OfferedService => ({ serviceKey, displayName: "", blurb: "", benefits: [], badge: "", hidden: false });

async function offeredOne(ctx: Ctx, companyId: Id<"companies">, offered: OfferedService): Promise<OfferedRow | null> {
  const found = await publishedByKey(ctx, companyId, offered.serviceKey);
  return found && found.service.status === "active" ? { offered, spec: found.version.spec, service: found.service, version: found.version } : null;
}

export async function offeredRows(ctx: Ctx, companyId: Id<"companies">, def: Definition): Promise<OfferedRow[]> {
  const rows: OfferedRow[] = [];
  for (const offered of def.services.offered) {
    const row = offered.hidden ? null : await offeredOne(ctx, companyId, offered);
    if (row) rows.push(row);
  }
  return rows;
}

/** The two-visit offers whose services are both live and can both be booked without a person. */
async function pairRows(ctx: Ctx, companyId: Id<"companies">, def: Definition, offered: OfferedRow[]): Promise<PairRow[]> {
  const out: PairRow[] = [];
  const rowFor = async (serviceKey: string) => offered.find((row) => row.service.key === serviceKey) ?? offeredOne(ctx, companyId, def.services.offered.find((o) => o.serviceKey === serviceKey) ?? plainOffer(serviceKey));
  for (const pair of def.services.pairs ?? []) {
    if (pair.hidden) continue;
    const first = await rowFor(pair.first.serviceKey);
    const second = await rowFor(pair.second.serviceKey);
    if (first && second && !pairBlocker(first.spec, "first") && !pairBlocker(second.spec, "second")) out.push({ pair, first, second });
  }
  return out;
}

/** A published service this page sells, on its own card, inside a two-visit offer or as a plan's first visit. */
export function offeredRow(L: Pick<Loaded, "offered" | "pairs" | "firsts">, serviceKey: string): OfferedRow | null {
  return L.offered.find((row) => row.service.key === serviceKey) ?? [...L.pairs.flatMap((p) => [p.first, p.second]), ...L.firsts].find((row) => row.service.key === serviceKey) ?? null;
}

/** The services plans on this form can start with. One that needs a person, or answers of its own, is left out. */
async function firstRows(ctx: Ctx, companyId: Id<"companies">, def: Definition, offered: OfferedRow[]): Promise<OfferedRow[]> {
  const out: OfferedRow[] = [];
  for (const key of new Set(offered.flatMap((row) => (row.offered.repeat?.firstKey ? [row.offered.repeat.firstKey] : [])))) {
    const row = offered.find((r) => r.service.key === key) ?? (await offeredOne(ctx, companyId, def.services.offered.find((o) => o.serviceKey === key) ?? plainOffer(key)));
    if (row && !pairBlocker(row.spec, "second")) out.push(row);
  }
  return out;
}

/** A form's one agreement written for a single service can't be signed for a plan: that customer's plan is set up by the team. */
async function agreementFitsPlans(ctx: Ctx, def: Definition, settings: BookingSettings): Promise<boolean> {
  const ids = new Set([def.behavior.agreementId, ...(def.behavior.serviceAgreements ?? []).map((row) => row.agreementId)]);
  for (const rule of settings.agreements) {
    if (!ids.has(rule.id)) continue;
    const template = await ctx.db.get(rule.templateId);
    if (!template || DOC_TYPE_BY_KEY.get(template.docType)?.clauses.includes("one_time_term")) return false;
  }
  return true;
}

/**
 * Whether this choice starts a plan by itself, and by which rule, or null when the team sets it up. The Owner turned it on
 * for the service, the schedule or package is one the calendar can follow, and later amounts can be paid the way the form
 * says they are. Everything else stays the request it always was.
 */
function enrolls(L: Loaded, row: OfferedRow | null, selection: Selection | null): RepeatRule | null {
  const rule = row?.offered.repeat;
  if (!row || !rule || selection?.pairId || L.def.behavior.mode !== "instant" || !capabilityOn(L.settings, "plans") || !L.canEnroll.agreement) return null;
  const pricing = row.spec.pricing;
  if (pricing.method === "recurring_package") {
    // A number of visits a month without days has nothing to book ahead, and extras on a package are the team's to agree.
    if (pricing.basis !== "schedule" || selection?.addOns.some((a) => a.quantity > 0)) return null;
  } else if (!selection?.schedule) return null;
  if (rule.collect === "card") {
    const { policy } = L.policyFor(selection ?? row.service.key);
    if (!L.canEnroll.card || !policy || policy.kind === "none") return null;
  }
  return rule;
}

/** The schedules a customer may pick for a service because each starts by itself (enrolls). A package's days are its own, so it has none to pick. */
export function startsPlans(L: Loaded, row: OfferedRow): Spec["modifiers"]["recurring"]["options"] {
  const { recurring } = row.spec.modifiers;
  if (!recurring.enabled || row.spec.pricing.method === "recurring_package") return [];
  return recurring.options.filter((option) => enrolls(L, row, { serviceKey: row.service.key, schedule: option.schedule, addOns: [], answers: {} }) !== null);
}

/** Whether the opening hours are offered for what this session chose while no ready cleaner fits it. */
export const openTeamFor = (L: Loaded, session: Pick<Doc<"bookingSessions">, "selection">): boolean => L.policyFor(session.selection ?? "").openTeam;

const pairOf = (L: Pick<Loaded, "pairs">, selection: Pick<Selection, "pairId"> | null | undefined): PairRow | null => (selection?.pairId ? (L.pairs.find((row) => row.pair.id === selection.pairId) ?? null) : null);

/** Which agreement this booking signs: the page's one agreement, or the one for the chosen service in the state it is in. */
export function agreementChoice(def: Definition, settings: Pick<BookingSettings, "agreements">, session: Pick<Doc<"bookingSessions">, "address" | "selection">): { rule: BookingAgreementRule | null; gap: Loaded["agreementGap"] } {
  const rows = def.behavior.serviceAgreements ?? [];
  const find = (id: string | null) => (id ? (settings.agreements.find((a) => a.id === id) ?? null) : null);
  if (!rows.length) return { rule: find(def.behavior.agreementId), gap: null };
  if (!session.selection || !session.address) return { rule: null, gap: "not_known_yet" };
  const state = stateCode(session.address.region);
  const approved = (serviceKey: string) => rows.find((row) => row.serviceKey === serviceKey && row.state === state)?.agreementId ?? null;
  const id = approved(session.selection.serviceKey);
  // Two visits are signed for once, so both services need the same approved terms.
  const second = session.selection.pairId ? def.services.pairs?.find((pair) => pair.id === session.selection!.pairId)?.second.serviceKey : undefined;
  const rule = second !== undefined && approved(second) !== id ? null : find(id);
  return rule ? { rule, gap: null } : { rule: null, gap: "none_approved" };
}

export async function load(ctx: Ctx, session: Doc<"bookingSessions">, company: Doc<"companies">): Promise<Loaded> {
  const experience = (await ctx.db.get(session.experienceId))!;
  const def = await definitionFor(ctx, session, experience);
  const settings = await bookingSettingsOf(ctx, company);
  const offered = await offeredRows(ctx, company._id, def);
  const pairs = capabilityOn(settings, "pairs") && def.behavior.mode === "instant" ? await pairRows(ctx, company._id, def, offered) : [];
  const plansOn = capabilityOn(settings, "plans") && offered.some((row) => row.offered.repeat);
  const firsts = plansOn ? await firstRows(ctx, company._id, def, offered) : [];
  const canEnroll = { card: plansOn && (await savedCardAccount(ctx, company._id)) !== null, agreement: plansOn && (await agreementFitsPlans(ctx, def, settings)) };
  const code = await referralFor(ctx, settings, session);
  const fin = financeSettingsOf(await financeRow(ctx, company._id));
  const online = await onlinePaymentState(ctx, company._id);
  const policyFor: Loaded["policyFor"] = (choice) => {
    const pair = typeof choice === "string" ? null : pairOf({ pairs }, choice);
    const serviceKey = typeof choice === "string" ? choice : choice.serviceKey;
    const policy = paymentOf(def, settings, pair ? { pair: pair.pair } : { serviceKey });
    const named = pair ? pairPolicyId(def, pair.pair) : policyIdFor(def, serviceKey);
    return { policy, missing: def.behavior.mode === "instant" && policy === null, openTeam: opensHours(settings, policy), unpayable: named === null && policy !== null && policy.kind !== "none" && !online.ready };
  };
  const team = once((id: Id<"companies">) => readyTeam(ctx, id), (id) => id);
  const { rule: agreementRule, gap: agreementGap } = agreementChoice(def, settings, session);
  let eligible: Loaded["eligible"] = { ok: true };
  if (company.suspendedAt) eligible = { ok: false, why: "This company isn't taking online bookings right now." };
  // Booking pages are part of the full plan, not Recruiter (platform review P3-031: a page published before a move to
  // Recruiter kept booking visits).
  else if (!session.test && !isFullPlan(verifiedPlan(company))) eligible = { ok: false, why: "This company isn't taking online bookings right now." };
  else if (!session.test && experience.status !== "published") eligible = { ok: false, why: "This booking page has been closed. Please contact the company." };
  else if (offered.length && offered.every((row) => policyFor(row.service.key).missing)) eligible = { ok: false, why: "The payment terms for this page are unavailable. Please contact the company." };
  else if (session.selection && policyFor(session.selection).missing) eligible = { ok: false, why: "The payment terms for this service are unavailable. Choose another, or contact the company." };
  else if (!offered.length) eligible = { ok: false, why: "No services are available to book right now." };
  return {
    company,
    experience,
    def,
    settings,
    business: businessSettingsOf(company),
    offered,
    pairs,
    firsts,
    canEnroll,
    referral: code ? { code, promotionId: settings.referrals?.friendPromotionId ?? null } : null,
    plan: sizePlan(
      // A service sold only as one of two visits still needs its size asked.
      [...new Map([...offered, ...pairs.flatMap((p) => [p.first, p.second]), ...firsts].map((r) => [r.service.key, r.spec])).values()],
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
    timesHeld: async (choice, needs) => {
      if (settings.scheduling.mode !== "capacity") return false;
      if (policyFor(choice).openTeam) return true;
      const ready = await team(company._id);
      return ready.length > 0 && needs.every((need) => canStaff(ready, need));
    },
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
  const { policy, unpayable } = L.policyFor(session.selection ?? "");
  const paying = policy !== null && policy.kind !== "none" && !unpayable;
  return paying && session.address !== undefined && session.areaLookup?.state === "not_found" && inArea(L.business, session.address) === undefined;
}

/**
 * Before the address is given. A company that serves a distance says yes to a ZIP code whose middle is inside a circle, so
 * its customers see "we serve you" and pay in the order the form asks. One further out waits for the address.
 */
function zipArea(session: Doc<"bookingSessions">, L: Loaded): boolean | undefined {
  const known = inArea(L.business, session.postalCode!);
  const zip = session.zipPlace?.postalCode === session.postalCode ? session.zipPlace : null;
  if (known !== undefined || !zip) return known;
  return L.business.radii.some((circle) => milesBetween(zip!, circle) <= circle.miles) ? true : undefined;
}

/**
 * Never trust a previous decision when an Owner changes the service area mid-booking. An address the map can't find
 * doesn't stop a paid booking: it counts as served unless its ZIP code is plainly beyond every circle. A form that takes no
 * payment still sends such a booking to the team as a request.
 */
export function currentArea(session: Doc<"bookingSessions">, L: Loaded) {
  if (!session.postalCode) return undefined;
  if (!session.address) return zipArea(session, L);
  if (session.address && session.address.postalCode !== session.postalCode) return false;
  if (!addressUnplaced(session, L)) return inArea(L.business, session.address ?? session.postalCode);
  const zip = session.areaLookup!.zip;
  return !zip || L.business.radii.some((circle) => milesBetween(zip, circle) <= circle.miles + ZIP_REACH);
}

type Priced = Pick<SessionQuote, "outcome" | "awaitingDate">;

/**
 * Why a choice must become a request instead of an instant booking, or null. A price that only waits for the visit's date
 * is not a reason: with a date it is firm, so the time can be reserved.
 */
function choiceReason(session: Doc<"bookingSessions">, L: Loaded, row: OfferedRow | null, selection: Selection | null, quote: Priced | null): RequestReason | null {
  if (session.inArea === false) return "out_of_area";
  // They would rather arrange payment with the company than have a hold. No money is taken on terms they didn't agree to.
  if (session.asksToArrange && !moneyMoving(session)) return "arrange_payment";
  // The address is still being looked up (seconds), or the map doesn't know it and nothing would be paid: the team confirms it.
  if (session.address && session.inArea === undefined && L.business.radii.length > 0) return "area_check";
  if (L.def.behavior.mode === "estimate_request") return "estimate";
  if (L.def.behavior.mode === "walkthrough_request") return "walkthrough";
  const gap = row && (selection?.serviceKey !== session.selection?.serviceKey || selection?.pairId !== session.selection?.pairId) ? agreementChoice(L.def, L.settings, { address: session.address, selection: { serviceKey: row.service.key, addOns: [], answers: {}, ...(selection?.pairId ? { pairId: selection.pairId } : {}) } }).gap : L.agreementGap;
  if (gap === "none_approved") return "agreement";
  // Somebody whose money is here or on its way isn't sent back to asking because the company's card payments stopped since.
  if (L.policyFor(selection ?? row?.service.key ?? "").unpayable && !moneyMoving(session)) return "unpayable";
  const second = pairOf(L, selection)?.second.spec;
  if ([row?.spec, ...(second ? [second] : [])].some((spec) => sizeNeedsRequest(L.plan, session.home, L.def.behavior.customQuoteAboveArea, spec))) return "size";
  if (row && instantBlocker(row.spec, selection) && !enrolls(L, row, selection)) return row.spec.pricing.method === "custom_quote" ? "service" : "recurring";
  if (row && session.selection?.serviceKey === row.service.key && detailNeedsPerson(row.spec, session.answers)) return "answer";
  if (quote?.outcome === "walkthrough") return "needs_walkthrough";
  if (quote?.outcome === "estimate" && !quote.awaitingDate) return "estimated_price";
  return null;
}

/** The service a choice is priced from: its own card, or the first of two visits. */
const rowOf = (L: Loaded, selection: Selection | null | undefined): OfferedRow | null => (!selection ? null : selection.pairId ? (pairOf(L, selection)?.first ?? null) : (L.offered.find((r) => r.offered.serviceKey === selection.serviceKey) ?? null));

/** Why this session must become a request instead of an instant booking, or null. */
export function requestReason(session: Doc<"bookingSessions">, L: Loaded, quote: SessionQuote | null): RequestReason | null {
  const reason = choiceReason(session, L, rowOf(L, session.selection), session.selection ?? null, quote);
  // A plan they agreed to and paid for stays one, whatever was switched off before its payment arrived.
  return reason === "recurring" && quote?.plan && moneyMoving(session) && matchesAcceptedPrice(quote, session.accepted ?? null) ? null : reason;
}

/**
 * Why finishing this session sends a request instead of making a visit, or null: a request reason, or a time chosen
 * only as a preference ("request a time" rules, or no cleaner has said when they work). Nothing is reserved for a
 * preferred time, so the team confirms it with the customer; it was never confirmable and could not be sent
 * (platform review P2-078). The capacity reads keep using requestReason, so a preference already chosen does not
 * stop live times being offered again.
 */
export function finishReason(session: Doc<"bookingSessions">, L: Loaded, quote: SessionQuote | null): RequestReason | null {
  return requestReason(session, L, quote) ?? ((session.schedule?.preferredOnly || session.followUp?.preferredOnly) && !timeLater(session, L, quote) ? "preferred_time" : null);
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
  const offered = L.def.services.offered.find((o) => o.serviceKey === quote.serviceKey) ?? plainOffer(quote.serviceKey);
  return { offered, spec: version.spec, service, version };
}

/** The choices the second of two visits is priced with: the home and the answers, and nothing bought for the first. */
const secondSelection = (serviceKey: string, selection: Selection | null): Selection => ({ serviceKey, addOns: [], answers: selection?.answers ?? {} });

/** What this session is buying, from the version its quote was made with. Null before a service is chosen. */
export async function summaryOf(ctx: Ctx, session: Doc<"bookingSessions">, L: Loaded): Promise<BookingSummary | null> {
  const pair = session.quote?.pair;
  if (!session.selection || !session.quote || quotedKey(session.quote) !== session.selection.serviceKey || pair?.id !== session.selection.pairId) return null;
  const first = await visitSummary(ctx, session, L, 1);
  const plan = session.quote.plan;
  if (first && plan) return { ...first, ...(await planSummary(ctx, L, session.quote, first)) };
  if (!first || !pair) return first;
  const second = await visitSummary(ctx, session, L, 2);
  if (!second) return null;
  return { ...first, name: pair.name, cadence: pairCadence(pair, first.extras.length > 0), frequency: pairCadence(pair, false).visits, visits: [first, second] };
}

/** The service a quote is for, as the customer chose it: a plan's own, whatever its first visit is. */
const quotedKey = (quote: Pick<SessionQuote, "serviceKey" | "plan">) => quote.plan?.serviceKey ?? quote.serviceKey;

/** A plan by its own name, with what today's amount is for and what comes after it. */
async function planSummary(ctx: Ctx, L: Loaded, quote: SessionQuote, first: BookingSummary): Promise<Partial<BookingSummary>> {
  const plan = quote.plan!;
  const row = await quotedRow(ctx, L, plan);
  const name = row ? row.offered.displayName || row.spec.name : first.name;
  const tax = plan.laterTaxCents ? ", tax included" : "";
  const cadence: BookingSummary["cadence"] = {
    ...first.cadence,
    kind: plan.kind === "monthly" ? "monthly_schedule" : "per_visit",
    visits: scheduleLabel(plan.schedule as never),
    price: plan.kind === "monthly" ? "for the first month" : `for the first ${row?.spec.visitWord ?? "visit"}`,
    first: plan.kind === "monthly" ? "The first month" : "The first visit",
    renews: `${formatCents(plan.laterCents + plan.laterTaxCents)} ${plan.kind === "monthly" ? "each month" : "for each visit"}${tax}`,
    renewalCents: plan.laterCents,
  };
  return { name, frequency: cadence.visits, cadence, ...(plan.firstKey ? { firstName: first.name } : {}) };
}

/** One visit of it, on its own: what its crew does and what its agreement and its card say. */
export async function visitSummary(ctx: Ctx, session: Doc<"bookingSessions">, L: Loaded, visit: 1 | 2): Promise<BookingSummary | null> {
  if (!session.selection || !session.quote) return null;
  const pair = session.quote.pair;
  const part = visit === 1 ? session.quote : pair?.second;
  const row = part ? await quotedRow(ctx, L, part) : null;
  if (!part || !row) return null;
  const sizeKey = session.home.sizeKey;
  const card = sizeKey && !session.home.exact && L.plan.area?.kind === "cards" ? L.plan.area.cards.find((c) => c.key === sizeKey) : undefined;
  return bookingSummary(row.spec, { displayName: row.offered.displayName, home: session.home, selection: visit === 1 && part.serviceKey === session.selection.serviceKey ? session.selection : secondSelection(part.serviceKey, session.selection), sizeLabel: card?.label ?? null, quoteInput: JSON.parse(part.input) as QuoteInput });
}

/** What one price is worked out from. `startsAt`: the time chosen, or undefined while there is none. */
type QuoteFacts = {
  home: HomeFacts;
  selection: Selection | null;
  postalCode?: string;
  startsAt?: number;
  /** Booked on the day itself. */
  sameDay?: boolean;
  /** One of two visits: what the offer takes off it, instead of the form's promotion, and whether it is the second. */
  part?: { offer?: QuoteInput["offer"]; again: boolean };
};

/**
 * The one server path from a service to an amount: the engine, on the company's own calendar day, with that day's
 * demand, the form's approved promotion, tax, and the payment policy. The card, the picker, the review, the acceptance,
 * the invoice and the payment all come from here; nothing is worked out in the page.
 */
async function quoteService(ctx: Ctx, L: Loaded, row: OfferedRow, facts: QuoteFacts): Promise<SessionQuote> {
  void ctx;
  const spec = row.spec;
  const date = facts.startsAt !== undefined ? localParts(facts.startsAt, L.company.timezone).day : undefined;
  // One promotion at most: the form's, or the one a referral brings, whichever takes more off. Each is approved in Services
  // and inside its dates, or it isn't there.
  const offered = facts.part ? [] : [L.def.behavior.promotionId, L.referral?.promotionId ?? null].filter((id): id is string => id !== null && spec.modifiers.promotions.some((p) => p.id === id) && promotionUsable(spec, id, date).ok);
  const inputWith = (promotionId: string | null) => quoteInputFor(spec, { home: facts.home, selection: facts.selection ?? { serviceKey: row.service.key, addOns: [], answers: {} }, postalCode: facts.postalCode, date, sameDay: facts.sameDay && L.settings.scheduling.sameDay?.serviceKeys.includes(row.service.key), promotionId, ...(facts.part ? { offer: facts.part.offer, again: facts.part.again } : {}) });
  const fullness = facts.startsAt !== undefined && spec.modifiers.demand.enabled && spec.modifiers.demand.busyDay.enabled ? await L.fullness(facts.startsAt) : undefined;
  const policy = facts.part ? null : L.policyFor(row.service.key).policy;
  const { input, priced } = (offered.length ? offered : [null])
    .map((promotionId) => {
      const input = { ...inputWith(promotionId), ...(fullness !== undefined ? { dayFullnessPercent: fullness } : {}) };
      return { input, priced: price(spec, input, { taxRateBps: L.finance.taxRateBps, taxable: L.finance.taxable.has(row.service.key), policy }) };
    })
    .reduce((best, next) => ((next.priced.grandTotalCents ?? Infinity) < (best.priced.grandTotalCents ?? Infinity) ? next : best));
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
    policy: keptPolicy(policy),
    elapsedMinutes: Math.max(15, Math.round(q.time.elapsedMinutes || spec.team.maxVisitMinutes / 2)),
    crew: Math.max(1, q.time.crewSize || spec.team.crewSize),
    windowMinutes: spec.team.arrivalWindowMinutes || L.settings.scheduling.defaultWindowMinutes,
    ...(schedule ? { schedule } : {}),
    ...(q.awaitingDate ? { awaitingDate: true } : {}),
    computedAt: Date.now(),
  };
  return { ...quote, termsHash: termsHash(spec, input, quote) };
}

const keptPolicy = (policy: PaymentPolicy | null): SessionQuote["policy"] => (policy ? { id: policy.id, label: policy.label, kind: policy.kind, ...(policy.percent !== undefined ? { percent: policy.percent } : {}), ...(policy.cents !== undefined ? { cents: policy.cents } : {}), balanceTerms: policy.balanceTerms } : null);

/** Two visits as one price: each priced by the same path as any service, on its own day, then joined (pairQuote.ts). */
async function quotePair(ctx: Ctx, L: Loaded, { pair, first, second }: PairRow, facts: QuoteFacts & { followUpAt?: number }): Promise<SessionQuote> {
  const { followUpAt, ...own } = facts;
  const off = (discount: VisitDiscount | undefined) => (discount ? { label: pair.name, discount } : undefined);
  const a = await quoteService(ctx, L, first, { ...own, part: { offer: off(pair.first.off), again: false } });
  const b = await quoteService(ctx, L, second, { home: facts.home, postalCode: facts.postalCode, selection: secondSelection(second.service.key, facts.selection), startsAt: followUpAt, part: { offer: off(pair.second.off), again: true } });
  const { policy } = L.policyFor({ serviceKey: first.service.key, pairId: pair.id });
  return joinQuotes(pair, a, b, { taxRateBps: L.finance.taxRateBps, firstTaxable: L.finance.taxable.has(first.service.key), secondTaxable: L.finance.taxable.has(second.service.key), policy: keptPolicy(policy), dueNow: (total) => dueNow(policy, total) });
}

/**
 * Starting a plan: today's amount is for the first visit or month, and each later one is priced by the same engine without
 * what only the first has: its reset, its extras, its date, a rush and the form's promotion. The first visit can be another
 * service, at its own price.
 */
async function quotePlan(ctx: Ctx, L: Loaded, row: OfferedRow, rule: RepeatRule, facts: QuoteFacts): Promise<SessionQuote> {
  const pricing = row.spec.pricing;
  const monthly = pricing.method === "recurring_package";
  const schedule = monthly ? pricing.schedule : (facts.selection!.schedule as Schedule);
  const upgrade = !monthly && facts.selection?.firstKey && facts.selection.firstKey === rule.firstKey ? (L.firsts.find((r) => r.service.key === rule.firstKey) ?? null) : null;
  const first = await quoteService(ctx, L, upgrade ?? row, upgrade ? { ...facts, selection: secondSelection(upgrade.service.key, facts.selection) } : facts);
  const later = await quoteService(ctx, L, row, { home: facts.home, postalCode: facts.postalCode, selection: { ...(facts.selection ?? { serviceKey: row.service.key, answers: {} }), addOns: [] }, part: { again: true } });
  // What is due today follows the plan's own policy, also when the first visit is another service.
  const { policy } = L.policyFor(facts.selection ?? row.service.key);
  const due = first.outcome === "firm" && first.grandTotalCents !== null ? dueNow(policy, first.grandTotalCents) : 0;
  const balance = (first.grandTotalCents ?? 0) - due;
  const kept = keptPolicy(policy);
  if (kept && rule.collect === "card" && balance > 0) kept.balanceTerms = `Charged to the same card after the first visit`;
  const unpriced = later.totalCents === null;
  const plan: PlanQuote = {
    kind: monthly ? "monthly" : "per_visit",
    schedule,
    serviceKey: row.service.key,
    serviceId: row.service._id,
    versionId: row.version._id,
    version: row.version.version,
    input: later.input,
    laterCents: later.totalCents ?? 0,
    laterTaxCents: later.taxCents,
    visitCents: monthly ? Math.round(((later.totalCents ?? 0) * 12) / scheduleFacts(schedule).visitsPerYear) : (later.totalCents ?? 0),
    elapsedMinutes: later.elapsedMinutes,
    crew: later.crew,
    windowMinutes: later.windowMinutes,
    collect: rule.collect,
    cancellation: rule.cancellation,
    ...(upgrade ? { firstKey: upgrade.service.key } : {}),
  };
  return {
    ...first,
    ...(unpriced ? { outcome: later.outcome, reasons: later.reasons, missing: later.missing } : {}),
    dueNowCents: unpriced ? 0 : due,
    balanceCents: unpriced ? (first.grandTotalCents ?? 0) : balance,
    policy: kept,
    schedule,
    inputHash: sha256(canonical({ first: first.inputHash, later: later.inputHash })),
    termsHash: sha256(canonical({ first: first.termsHash, due, balance: kept ? [kept.kind, kept.balanceTerms] : null, plan })),
    plan,
  };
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
  const row = rowOf(L, session.selection);
  if (!row || !session.selection) return null;
  const facts = { home: session.home, selection: session.selection, postalCode: session.postalCode, startsAt: session.schedule?.startsAt, sameDay: rushed(session) };
  const pair = pairOf(L, session.selection);
  const rule = enrolls(L, row, session.selection);
  if (rule) return quotePlan(ctx, L, row, rule, facts);
  return pair ? quotePair(ctx, L, pair, { ...facts, followUpAt: session.followUp?.startsAt }) : quoteService(ctx, L, row, facts);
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

/**
 * The offer to charge the rest to today's card, for this booking as it is priced now, or null. Only where the Owner offers
 * it on the policy, the company's Stripe account can do it, something is paid today and something is left.
 */
export async function autopayOffer(ctx: Ctx, L: Loaded, quote: SessionQuote | null, startsOn?: string, session?: Doc<"bookingSessions">): Promise<(AutopayOffer & { required?: true }) | null> {
  // A plan has terms of its own, with everything it will charge. They aren't optional: there is no plan without them.
  if (quote?.plan) {
    if (quote.outcome !== "firm" || !startsOn) return null;
    const row = offeredRow(L, quote.plan.serviceKey);
    const words = planTerms({ company: L.settings.profile.displayName || L.company.name, name: row?.offered.displayName || row?.spec.name || "Recurring service", plan: quote.plan, startsOn, firstBalanceCents: quote.balanceCents, paysToday: quote.dueNowCents > 0 });
    return { words, hash: sha256(words), maxCents: quote.plan.laterCents + quote.plan.laterTaxCents, firstMaxCents: quote.balanceCents, required: true };
  }
  if (!quote?.policy || quote.outcome !== "firm" || quote.dueNowCents <= 0 || quote.balanceCents <= 0 || L.provider !== "stripe" || !L.canPayByCard) return null;
  // One box, not two: where a hold is offered, it is the hold (holdOffer).
  if (session && (await holdOffer(ctx, L, session, quote))) return null;
  if (!capabilityOn(L.settings, "auto_balance") || !L.settings.paymentPolicies.find((policy) => policy.id === quote.policy!.id)?.offerAutopay) return null;
  if (!(await savedCardAccount(ctx, L.company._id))) return null;
  return balanceWords({ company: L.settings.profile.displayName || L.company.name, balanceCents: quote.balanceCents, visits: quote.pair ? 2 : 1 });
}

export type HoldOffer = AutopayOffer & {
  leadHours: LeadHours;
  /** When the hold is expected, and whether that is as soon as the booking is made. */
  placedAt: number;
  soon: boolean;
  paidNowCents: number;
  /** Nothing is paid today, so the card is saved on a form of its own. */
  needsCard: boolean;
  declined: "pay_link" | "ask_us";
  policyVersion: number;
  quoteHash: string;
  /** The company's account the card is kept and held on. */
  account: HoldAccount;
};

/**
 * The offer to protect this booking's payment, as it is priced and timed now, or null. Only where the Owner chose it on the
 * policy and switched it on, the company's own Stripe or Square account can hold a card, and one hold can last until the review.
 */
export async function holdOffer(ctx: Ctx, L: Loaded, session: Doc<"bookingSessions">, quote: SessionQuote | null): Promise<HoldOffer | null> {
  const rule = quote?.policy ? L.settings.paymentPolicies.find((policy) => policy.id === quote.policy!.id)?.hold : undefined;
  if (!rule || !quote || quote.outcome !== "firm" || !quote.termsHash || !capabilityOn(L.settings, "holds") || !session.schedule || session.schedule.preferredOnly || !session.contact) return null;
  // A plan keeps a card with its first payment, and only when it is paid by card. A month's fee is never held for.
  if (quote.plan && (quote.plan.kind !== "per_visit" || quote.plan.collect !== "card" || quote.dueNowCents <= 0)) return null;
  const ready = await holdsReady(ctx, L.company, L.provider);
  if (!ready.ready) return null;
  const now = Date.now();
  const startsAt = session.schedule.startsAt;
  if (cannotHold({ startsAt, endsAt: startsAt + quote.elapsedMinutes * MINUTE, capCents: quote.balanceCents, leadHours: rule.leadHours, minCents: L.minCents, visits: quote.pair ? 2 : 1 })) return null;
  const terms: HoldTerms = {
    company: L.settings.profile.displayName || L.company.name,
    paidNowCents: quote.dueNowCents,
    capCents: quote.balanceCents,
    leadHours: rule.leadHours,
    startsAt,
    ...(quote.plan ? { later: { often: scheduleLabel(quote.plan.schedule as never).toLowerCase(), capCents: quote.plan.laterCents + quote.plan.laterTaxCents } } : {}),
  };
  const words = holdWords(terms, now);
  const policyVersion = rule.version ?? 1;
  const hash = holdHash(words, terms, { companyId: L.company._id, sessionId: session._id, customer: `${session.contact.email.trim().toLowerCase()} ${customerName(session)}`, quoteHash: quote.termsHash, accountId: ready.account.accountId, livemode: ready.account.livemode, policyVersion });
  const placedAt = holdDueAt(startsAt, rule.leadHours, now);
  return {
    words,
    hash,
    maxCents: quote.plan ? quote.plan.laterCents + quote.plan.laterTaxCents : quote.balanceCents,
    ...(quote.plan ? { firstMaxCents: quote.balanceCents } : {}),
    leadHours: rule.leadHours,
    placedAt,
    soon: placedAt <= now,
    paidNowCents: quote.dueNowCents,
    needsCard: quote.dueNowCents <= 0,
    declined: rule.declined,
    policyVersion,
    account: ready.account,
    quoteHash: quote.termsHash,
  };
}

/** What still stands between this booking and the hold it was offered with, in words, or null. */
export async function holdPending(ctx: Ctx, session: Doc<"bookingSessions">, offer: HoldOffer | null): Promise<string | null> {
  if (!offer) return null;
  if (session.hold?.hash !== offer.hash) return offer.declined === "ask_us" ? "The card hold hasn't been agreed to." : null;
  if (!offer.needsCard) return null;
  return (await savedForHold(ctx, session, offer.hash)) ? null : "The card for the hold hasn't been saved.";
}

/** The permission behind this booking's ticked hold, once its card is saved. */
export async function savedForHold(ctx: Ctx, session: Doc<"bookingSessions">, hash = session.hold?.hash): Promise<Doc<"paymentAuthorizations"> | null> {
  if (!hash) return null;
  const rows = await ctx.db
    .query("paymentAuthorizations")
    .withIndex("by_company_session", (q) => q.eq("companyId", session.companyId).eq("scope.sessionId", session._id))
    .take(20);
  return rows.find((row) => row.status === "active" && row.hold?.termsHash === hash) ?? null;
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
  const row = quote ? (offeredRow(L, quotedKey(quote)) ?? undefined) : undefined;
  const second = quote?.pair ? offeredRow(L, quote.pair.second.serviceKey) : null;
  return {
    companyName: L.settings.profile.displayName || L.company.name,
    customerName: customerName(session) || undefined,
    address: addressLine(session.address) || undefined,
    spec: row?.spec,
    priceCents: quote?.grandTotalCents ?? undefined,
    depositCents: quote && quote.dueNowCents && quote.balanceCents > 0 ? quote.dueNowCents : undefined,
    startsAt: session.schedule?.startsAt,
    windowMinutes: session.schedule?.windowMinutes,
    elapsedMinutes: quote?.elapsedMinutes,
    timezone: L.company.timezone,
    accessNotes: session.accessNotes,
    schedule: session.selection?.schedule,
    spaces: session.selection?.spaces,
    ...(quote?.plan ? { plan: { monthly: quote.plan.kind === "monthly", laterCents: quote.plan.laterCents + quote.plan.laterTaxCents } } : {}),
    ...(quote?.pair && second ? { second: { name: quote.pair.name, spec: second.spec, days: daysWords(quote.pair), startsAt: session.followUp?.startsAt, windowMinutes: session.followUp?.windowMinutes } } : {}),
  };
}

export async function agreementFor(ctx: Ctx, session: Doc<"bookingSessions">, L: Loaded, quote: SessionQuote | null): Promise<Prepared | null> {
  if (!L.agreementRule) return null;
  return prepareAgreement(ctx, L.company._id, L.agreementRule, agreementFacts(session, L, quote));
}

/** Everything asked with the address: the form's own questions, then what the chosen service still must know. */
export function questionsOf(session: Doc<"bookingSessions">, L: Loaded): CustomQuestion[] {
  const row = rowOf(L, session.selection);
  return [...L.def.behavior.questions, ...(row ? detailQuestions(L.def, row.spec, { home: session.home, answers: session.selection!.answers }) : [])];
}

/** Whether the customer has given everything the booking needs, apart from price, time, signature and payment. */
export function answersComplete(session: Doc<"bookingSessions">, L: Loaded, request: boolean): boolean {
  if (!session.contact || !session.postalCode) return false;
  if (!request && !sizeComplete(L.plan, session.home, true)) return false;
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
  // The two-visit offer was taken off the form's sale while they were choosing: nothing of it is kept, and it is said.
  if (session.selection?.pairId && !paidFor && !pairOf(L, session.selection)) {
    await releaseHolds(ctx, session.companyId, session._id);
    const gone = { selection: undefined, schedule: undefined, followUp: undefined, accepted: undefined, versionNotice: "That offer isn't available any more. Please choose again." };
    await ctx.db.patch(sessionId, gone);
    Object.assign(session, gone);
  }
  let worked = settled || (area === false && !paidFor) ? null : await choiceQuote(ctx, session, L);
  // The time follows the choice: let go for a request, taken again for another length, crew or service.
  if (worked && session.schedule && !paidFor && (await settleTime(ctx, session, L, worked, requestReason(session, L, worked)))) worked = await choiceQuote(ctx, session, L);
  const finished = settled ?? asFinished(session, L, worked);
  // A request pays nothing, so it keeps none of the customer's credit from another booking.
  const asks = !settled && finishReason(session, L, finished) !== null;
  if (paidFor) await keepCredit(ctx, session);
  const credit = settled ? 0 : paidFor ? await heldCredit(ctx, session) : await settleCredit(ctx, session, asks || finished?.outcome !== "firm" || !capabilityOn(L.settings, "credits") ? 0 : (finished.grandTotalCents ?? 0));
  const quote = settled || !finished || asks ? finished : withCredit(finished, credit, L.minCents);
  const reason = finishReason(session, L, quote);
  const request = reason !== null;
  const stateOf = async (time: ChosenTime | undefined): Promise<Doc<"bookingSessions">["capacityState"]> => {
    if (!time) return "none";
    if (time.preferredOnly) return "requested";
    const hold = time.holdId ? await ctx.db.get(time.holdId) : null;
    return hold?.status === "committed" ? "committed" : holdLive(hold) ? "held" : "expired";
  };
  // Two visits are as sure as the less sure of their times.
  const times = [await stateOf(session.schedule), ...(quote?.pair ? [await stateOf(session.followUp)] : [])];
  const capacityState = (["expired", "none", "requested", "held", "committed"] as const).find((state) => times.includes(state)) ?? "none";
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
  const quoteState: Doc<"bookingSessions">["quoteState"] = !quote ? "none" : session.accepted && !(settled ? matchesAcceptedPrice(quote, session.accepted) : matchesAccepted(quote, session.accepted, session.schedule?.startsAt, session.followUp?.startsAt)) ? "changed" : quote.outcome;
  // A received payment counts only for the booking it paid for: the same total, and at least what is due now.
  let paymentMismatch = false;
  if (payment?.status === "succeeded") {
    const invoice = await ctx.db.get(payment.invoiceId);
    paymentMismatch = request || !quote || quote.grandTotalCents === null || !invoice || invoice.totals.totalCents !== quote.grandTotalCents || invoice.totals.paidCents < quote.dueNowCents;
  }
  const terms = quote?.plan && !request && !paidFor ? await autopayOffer(ctx, L, quote, session.schedule?.date) : null;
  const hold = !request && !paidFor ? await holdPending(ctx, session, await holdOffer(ctx, L, session, quote)) : null;
  const complete = answersComplete(session, L, request);
  const gate = confirmationGate({
    request,
    answersComplete: complete || (pays && L.def.behavior.detailsTiming === "after_payment" && Boolean(session.contact && session.postalCode && session.inArea === true)),
    quote: quote ? { outcome: quote.outcome, grandTotalCents: quote.grandTotalCents, inputHash: quote.inputHash, dueNowCents: quote.dueNowCents, termsHash: quote.termsHash } : null,
    accepted: session.accepted ?? null,
    startsAt: settled ? session.accepted?.startsAt : session.schedule?.startsAt,
    ...(quote?.pair ? { followUpStartsAt: (settled ? session.accepted?.followUpStartsAt : session.followUp?.startsAt) ?? null } : {}),
    policiesPending: !paidFor && policiesPending(session, L),
    planPending: terms !== null && session.autopay?.hash !== terms.hash,
    holdPending: hold,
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
  const cleared = { schedule: undefined, followUp: undefined, accepted: undefined, acceptanceId: undefined, paymentId: undefined, paymentState: "not_required" as const };
  await ctx.db.patch(session._id, cleared);
  Object.assign(session, cleared);
}

// ── The customer's view ─────────────────────────────────────────────────────────────────────────────

export type OfferView = {
  /** The card's own id: the service's key, or `pair:<id>` for a two-visit offer. */
  id: string;
  /** A two-visit offer: its id, the days between, and each visit with its own price before tax. Null for one service. */
  pair: { id: string; days: string; visits: { name: string; totalCents: number | null; off: string | null }[] } | null;
  /** The service. For two visits, the first one's: its choices are the ones asked. */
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
  /** The schedules this one can start by itself (Services' own options), where the Owner turned that on. Absent otherwise: nothing else is asked. */
  frequencies?: { schedule: string; label: string; discount: string }[];
  /** Choosing this as it is now starts a plan: what comes after today's amount, and which other service its first visit is. */
  plan: { then: string; first: string | null } | null;
  /** Services a plan of this one can start with instead. */
  firsts: { serviceKey: string; name: string }[];
  /** What booking this pays, in words, also before the price is known. Null for a request. */
  pays: { later: boolean; words: string } | null;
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
  const without = (spec: Spec, stored: string, serviceKey: string) => {
    const input = JSON.parse(stored) as QuoteInput;
    delete input.promotionId;
    delete input.schedule;
    delete input.offer;
    return price(spec, input, { taxRateBps: L.finance.taxRateBps, taxable: L.finance.taxable.has(serviceKey), policy: null }).grandTotalCents;
  };
  const second = quote.pair ? offeredRow(L, quote.pair.second.serviceKey) : null;
  const visits = [without(spec, quote.input, serviceKey), ...(second ? [without(second.spec, quote.pair!.second.input, second.service.key)] : [])];
  const full = visits.includes(null) ? null : visits.reduce<number>((sum, cents) => sum + cents!, 0);
  return full !== null && full > quote.grandTotalCents ? { cents: full - quote.grandTotalCents, wasCents: full, label: [...new Set(off.map((line) => line.label))].join(" and ") } : null;
}

const choiceOf = (session: Doc<"bookingSessions">, serviceKey: string, pairId?: string): Selection | null => (session.selection?.serviceKey === serviceKey && session.selection.pairId === pairId ? session.selection : null);

/** "Then $120.00 for each visit, every 14 days." */
const planThen = (plan: PlanQuote) => `Then ${formatCents(plan.laterCents + plan.laterTaxCents)} ${plan.kind === "monthly" ? "each month" : "for each visit"}, ${plan.kind === "monthly" ? "with visits " : ""}${scheduleLabel(plan.schedule as never).toLowerCase()}`;

/** A price that couldn't be given says which answer needs a person ("Severe build-up" needs a walkthrough), not that the page does. */
const whyWords = (L: Loaded, reason: RequestReason | null, quote: Pick<SessionQuote, "reasons"> | null): string | undefined => (L.def.behavior.mode === "instant" && (reason === "needs_walkthrough" || reason === "estimated_price") ? quote?.reasons[0] : undefined);

/** What a price means for a session: the shared outcome, with the split it would have once the visit has a date. */
async function offerOutcome(session: Doc<"bookingSessions">, L: Loaded, row: OfferedRow, quote: SessionQuote, pendingDate: boolean, pairId?: string): Promise<Outcome> {
  const own = choiceOf(session, row.service.key, pairId);
  const time = own ? session.schedule : undefined;
  const choice = own ?? { serviceKey: row.service.key, ...(pairId ? { pairId } : {}), addOns: [], answers: {} };
  const reason = choiceReason(session, L, row, pairId ? choice : own, quote);
  // A date-less price is worked out as if nothing else moved it, so its deposit is only what it would be.
  const about = quote.awaitingDate && quote.grandTotalCents !== null ? dueNow(quote.policy ?? L.policyFor(choice).policy, quote.grandTotalCents) : quote.dueNowCents;
  const visit = (part: Pick<SessionQuote, "crew" | "elapsedMinutes" | "windowMinutes">, spec: Spec | undefined): Need => ({ crew: part.crew, skills: spec?.team.skills ?? [], postalCode: session.postalCode ?? "", elapsedMinutes: part.elapsedMinutes, windowMinutes: part.windowMinutes });
  const held = time ? !time.preferredOnly : await L.timesHeld(choice, [visit(quote, row.spec), ...(quote.pair ? [visit(quote.pair.second, offeredRow(L, quote.pair.second.serviceKey)?.spec)] : [])]);
  return describeOutcome({
    unavailable: reason === null && L.policyFor(choice).missing,
    reason: reason ?? (held || quote.outcome === "incomplete" ? null : "preferred_time"),
    why: whyWords(L, reason, quote),
    quote: { outcome: quote.outcome, grandTotalCents: quote.grandTotalCents, dueNowCents: about, balanceCents: (quote.grandTotalCents ?? 0) - (quote.creditCents ?? 0) - about, balanceTerms: quote.policy?.balanceTerms ?? "" },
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
  const cards = [...L.offered.map((row) => ({ row, two: null as PairRow | null })), ...L.pairs.map((two) => ({ row: two.first, two }))];
  for (const { row, two } of cards) {
    const spec = row.spec;
    const pairId = two?.pair.id;
    const own = choiceOf(session, row.service.key, pairId);
    const facts = { home: session.home, selection: own ?? { serviceKey: row.service.key, ...(pairId ? { pairId } : {}), addOns: [], answers: session.selection?.answers ?? {} }, postalCode: session.postalCode, startsAt: session.schedule?.startsAt, sameDay: rushed(session) };
    const rule = two ? null : enrolls(L, row, facts.selection);
    const quote = own && session.quote && quotedKey(session.quote) === row.service.key && session.quote.pair?.id === pairId ? session.quote : rule ? await quotePlan(ctx, L, row, rule, facts) : two ? await quotePair(ctx, L, two, { ...facts, followUpAt: own ? session.followUp?.startsAt : undefined }) : await quoteService(ctx, L, row, facts);
    const dated = session.schedule && (!two || (own && session.followUp));
    const pendingDate = quote.grandTotalCents !== null && !dated && (quote.awaitingDate === true || (quote.outcome === "firm" && (two ? [two.first, two.second].some((r) => priceNeedsDate(r.spec, null)) : priceNeedsDate(spec, L.def.behavior.promotionId) || priceNeedsDate(spec, L.referral?.promotionId ?? null))));
    const outcome = await offerOutcome(session, L, row, quote, pendingDate, pairId);
    const request = outcome.kind === "request";
    const frequencies = two ? [] : startsPlans(L, row).map((option) => ({ schedule: option.schedule, label: scheduleLabel(option.schedule), discount: discountWords(option.discount) }));
    const paid = L.policyFor({ serviceKey: row.service.key, ...(pairId ? { pairId } : {}) }).policy;
    const tasks = (of: OfferedRow) => of.spec.included.map((item) => (item.section ? `${item.section}: ${item.label}` : item.label));
    const nameOf = (of: OfferedRow) => of.offered.displayName || of.spec.name;
    out.push({
      id: two ? `pair:${pairId}` : row.service.key,
      pair: two
        ? { id: two.pair.id, days: daysWords(two.pair), visits: [{ name: nameOf(two.first), totalCents: quote.pair && quote.totalCents !== null ? quote.pair.first.totalCents : null, off: two.pair.first.off ? discountWordsOf(two.pair.first.off) : null }, { name: nameOf(two.second), totalCents: quote.pair && quote.totalCents !== null ? quote.pair.second.totalCents : null, off: two.pair.second.off ? discountWordsOf(two.pair.second.off) : null }] }
        : null,
      serviceKey: row.service.key,
      serviceName: two ? two.pair.name : spec.name,
      summary: two ? "" : spec.summary,
      name: two ? two.pair.name : nameOf(row),
      blurb: two ? two.pair.blurb : row.offered.blurb || spec.summary,
      benefits: two ? [`First visit: ${nameOf(two.first)}`, `Second visit: ${nameOf(two.second)}, ${daysWords(two.pair)} later`] : row.offered.benefits.length ? row.offered.benefits : tasks(row).slice(0, 6),
      badge: two ? two.pair.badge : row.offered.badge,
      featured: !two && L.def.services.featuredKey === row.service.key,
      included: two ? [two.first, two.second].flatMap((of, i) => tasks(of).map((task) => `${i === 0 ? "First visit" : "Second visit"}, ${task}`)) : tasks(row),
      excluded: two ? [...new Set([...two.first.spec.excluded, ...two.second.spec.excluded])] : spec.excluded,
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
      plan: quote.plan ? { then: planThen(quote.plan), first: quote.plan.firstKey ?? null } : null,
      firsts: !two && row.offered.repeat?.firstKey && spec.pricing.method !== "recurring_package" && capabilityOn(L.settings, "plans") ? L.firsts.filter((r) => r.service.key === row.offered.repeat!.firstKey).map((r) => ({ serviceKey: r.service.key, name: nameOf(r) })) : [],
      ...(frequencies.length ? { frequencies } : {}),
      pays: request || !paid ? null : { later: paid.kind === "none", words: policyWords(paid) },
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
  const secondJob = session.followUpJobId ? await ctx.db.get(session.followUpJobId) : null;
  const tz = company.timezone;
  // Once booked, the visit itself says when it is: the office may have moved it since.
  const timeOf = (time: ChosenTime, visit: Doc<"jobs"> | null) => timeView(visit && visit.status !== "cancelled" && visit.startsAt !== time.startsAt ? { ...time, date: localParts(visit.startsAt, tz).day, startsAt: visit.startsAt } : time, tz);
  const invoice = session.invoiceId && session.status !== "active" ? await ctx.db.get(session.invoiceId) : null;
  const saved = invoice ? await authorizationFor(ctx, invoice) : null;
  const token = invoice && session.status === "confirmed" && !saved && amountRequested(invoice) > 0 ? await payToken(invoice) : null;
  // Prices are for places the company serves. Outside them there is nothing to choose from.
  const offers = stopped ? [] : await offersFor(ctx, session, L);
  const chosen = session.selection ? offers.find((o) => o.serviceKey === session.selection!.serviceKey && (o.pair?.id ?? undefined) === session.selection!.pairId) : undefined;
  const autopay = !paidFor && session.status === "active" && !request ? await autopayOffer(ctx, L, quote, session.schedule?.date, session) : null;
  const hold = !paidFor && session.status === "active" && !request ? await holdOffer(ctx, L, session, quote) : null;
  const paidCents = payment?.status === "succeeded" ? payment.amountCents : session.paymentState === "simulated" ? (quote?.dueNowCents ?? 0) : 0;
  // Refunded and closed: nothing is due, and nothing is left to do.
  const outcome =
    session.status === "cancelled"
      ? null
      : paidFor || session.paymentState === "simulated"
      ? describeOutcome({ reason: null, pendingDate: false, reserves: session.capacityState === "held" || session.capacityState === "committed", quote: quote ? { outcome: quote.outcome, grandTotalCents: quote.grandTotalCents, dueNowCents: quote.dueNowCents, creditCents: quote.creditCents, balanceCents: quote.balanceCents, balanceTerms: quote.policy?.balanceTerms ?? "" } : null, payment: { state: session.paymentState, paidCents, needsPerson: session.status === "needs_attention" } })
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
    offers,
    /** Everything this booking includes, from the version the customer was quoted. */
    summary: await summaryOf(ctx, session, L),
    /** Two visits sold together: what each costs and how far apart they are, as this booking was priced. */
    pair: quote?.pair ? { id: quote.pair.id, name: quote.pair.name, minDays: quote.pair.minDays, maxDays: quote.pair.maxDays, days: daysWords(quote.pair), totals: [quote.pair.first.totalCents, quote.pair.second.totalCents], elapsedMinutes: quote.pair.second.elapsedMinutes, crew: quote.pair.second.crew } : null,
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
          creditCents: shown.creditCents ?? 0,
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
    /** What to do before the team comes, once a visit is booked: the company's own words, or the standard ones. */
    prep: session.status === "confirmed" ? company.fieldOps?.customerPrep?.trim() || DEFAULT_PREP : null,
    accepted: session.accepted ?? null,
    /** What moved since it was accepted, when something did. */
    changed: quote && session.accepted && session.quoteState === "changed" ? whatChanged(session.accepted, { serviceKey: quote.serviceKey, grandTotalCents: quote.grandTotalCents, dueNowCents: quote.dueNowCents, startsAt: session.schedule?.startsAt, followUpStartsAt: session.followUp?.startsAt }) : null,
    scheduling: { mode: L.settings.scheduling.mode, horizonDays: L.settings.scheduling.horizonDays },
    schedule: session.schedule ? timeOf(session.schedule, job) : null,
    /** The second visit's time, for two visits sold together. */
    followUp: session.followUp && quote?.pair ? timeOf(session.followUp, secondJob) : null,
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
    /** The box to have the rest charged to today's card. Null when it isn't offered. Unticked, the rest is paid by link. */
    autopay: autopay ? { words: autopay.words, hash: autopay.hash, accepted: session.autopay?.hash === autopay.hash, required: autopay.required === true } : null,
    /**
     * The box for a temporary hold on the card before the visit (holdOffer). Never ticked for them. `declined`: what leaving it
     * empty means. Null when it isn't offered. `arranging`: they asked to arrange payment with the company instead.
     */
    hold: hold
      ? {
          words: hold.words,
          hash: hold.hash,
          accepted: session.hold?.hash === hold.hash,
          capCents: hold.maxCents !== hold.firstMaxCents && hold.firstMaxCents !== undefined ? hold.firstMaxCents : hold.maxCents,
          paidNowCents: hold.paidNowCents,
          leadHours: hold.leadHours,
          soon: hold.soon,
          placedLabel: new Intl.DateTimeFormat("en-US", { timeZone: tz, weekday: "long", month: "long", day: "numeric" }).format(new Date(hold.placedAt)),
          needsCard: hold.needsCard,
          cardSaved: hold.needsCard && (await savedForHold(ctx, session, hold.hash)) !== null,
          declined: hold.declined,
        }
      : null,
    arranging: session.status === "active" && session.asksToArrange === true,
    /** Credit with the company: whether a code can be asked for, and only once it was typed back, what there is and what is used. */
    credit:
      capabilityOn(L.settings, "credits") && session.status === "active" && !request && !paidFor && quote?.outcome === "firm" && (await canEmail(ctx, company._id))
        ? {
            verified: session.verified !== undefined,
            use: session.verified?.use === true,
            availableCents: session.verified ? (await usableCredits(ctx, company._id, session.verified.customerId, session._id)).reduce((sum, row) => sum + row.leftCents, 0) : null,
            usedCents: quote.creditCents ?? 0,
          }
        : null,
    /** A referral code: whether one can be typed, and whether the one this booking has still counts. Never whose it is. */
    referral: capabilityOn(L.settings, "referrals") ? { given: session.referral !== undefined, code: L.referral?.code.code ?? null, open: session.status === "active" && !paidFor && !session.referral } : null,
    /** Starting a plan: how later amounts are paid, the next one that isn't for a visit, and how it ends. */
    plan: quote?.plan
      ? {
          kind: quote.plan.kind,
          collect: quote.plan.collect,
          cancellation: quote.plan.cancellation,
          later: session.schedule ? laterWords(quote.plan, session.schedule.date) : null,
          next: session.schedule && firstRenewal(quote.plan, session.schedule.date) ? longDate(firstRenewal(quote.plan, session.schedule.date)!) : null,
          first: quote.plan.firstKey ? (offeredRow(L, quote.plan.firstKey)?.offered.displayName || offeredRow(L, quote.plan.firstKey)?.spec.name || null) : null,
          started: session.planId !== undefined,
        }
      : null,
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
      /** The visits still on the calendar, for the customer's own. A request, a payment on its way and a cancelled visit have none. */
      visits: session.status === "confirmed" ? [job, secondJob].flatMap((visit, i) => (visit?.status === "scheduled" ? [{ visit: i + 1, of: secondJob ? 2 : 1, startsAt: visit.startsAt, endsAt: visit.endsAt + (visit.arrivalWindowMinutes ?? 0) * MINUTE }] : [])) : [],
      /** What the invoice says now, not what the page worked out before. */
      money: invoice && invoice.status !== "void"
        ? { totalCents: invoice.totals.totalCents, creditCents: invoice.totals.creditedCents, paidCents: invoice.totals.paidCents, processingCents: invoice.totals.processingCents, refundedCents: invoice.totals.refundedCents, leftCents: Math.max(0, invoice.totals.balanceCents - invoice.totals.processingCents), /** What the company is asking for now, and where to pay it. After a deposit that is nothing until the visit is done. */ askedCents: token ? amountRequested(invoice) : 0, payUrl: token ? payUrl(token) : null }
        : null,
      /** The agreement as it was signed: the exact words, by whom and when. */
      signed: acceptance && (session.status !== "active" || session.agreementState === "accepted") ? { title: acceptance.title, markdown: acceptance.markdown, signerName: acceptance.signerName, at: acceptance.acceptedAt } : null,
      /** The card they agreed to have charged later, which they can take back here. */
      savedCard: saved && !saved.hold ? { words: saved.words, method: saved.stripe?.methodLabel ?? "The card you paid with" } : null,
      /** The hold on their card for this visit: planned, in place, in need of them, or over. */
      hold: invoice ? await customerHold(ctx, invoice) : null,
      /** A public link to share: the booking page and nothing about them. What it gives is said only where it is really given. */
      share:
        session.status === "confirmed" && !session.test && capabilityOn(L.settings, "referrals") && L.settings.handle && L.experience.status === "published"
          ? { path: `/b/${L.settings.handle}/${L.experience.slug}`, rewardCents: L.settings.referrals?.rewardCents ?? 0, rewardDays: L.settings.referrals?.rewardDays ?? null, friend: friendWords(L, tz) }
          : null,
    },
    versionNotice: session.versionNotice ?? null,
  };
}

/** The approved discount somebody new gets with a referral, as Services words it, while it can be used today. */
function friendWords(L: Loaded, tz: string): string | null {
  const id = L.settings.referrals?.friendPromotionId;
  const today = localParts(Date.now(), tz).day;
  return id ? (L.offered.flatMap((row) => (promotionUsable(row.spec, id, today).ok ? row.spec.modifiers.promotions.filter((p) => p.id === id) : []))[0]?.label ?? null) : null;
}

function timeView(time: ChosenTime, tz: string) {
  return {
    date: time.date,
    startsAt: time.startsAt,
    windowMinutes: time.windowMinutes,
    preferredOnly: time.preferredOnly,
    label: new Intl.DateTimeFormat("en-US", { timeZone: tz, weekday: "long", month: "long", day: "numeric" }).format(new Date(time.startsAt)),
    windowLabel: time.preferredOnly
      ? // The time they asked for, never as a promise.
        `About ${fmtClock(time.startsAt, tz)}, once the team confirms it`
      : time.windowMinutes > 0
        ? `Arrives ${fmtClock(time.startsAt, tz)}–${fmtClock(time.startsAt + time.windowMinutes * MINUTE, tz)}`
        : `Starts at ${fmtClock(time.startsAt, tz)}`,
  };
}

function fmtClock(at: number, tz: string): string {
  return new Intl.DateTimeFormat("en-US", { timeZone: tz, hour: "numeric", minute: "2-digit" }).format(new Date(at));
}
