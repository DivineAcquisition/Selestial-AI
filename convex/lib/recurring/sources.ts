/**
 * The two kinds of plan, read the same way. Each keeps its own rules: a Clients plan counts from its first day and ends before
 * `endsOn`; a Sales plan has versions, a last day that is included, a pause whose last day is included, and sometimes a
 * contract. This file turns both into one shape and decides nothing for either.
 */
import type { Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../_generated/server";
import { standingPause } from "../clients/pauses";
import { priceOn } from "../clients/plans";
import { feeFor, feesOf } from "../commercial/feeDrafts";
import { addDays, cadenceLabel, pricingSchedule, type Cadence } from "../sales/cadence";
import { pauseOf, todayIn, versionFor, versionsOf } from "../sales/plans";
import { scheduleFacts } from "../services/engine";
import { scheduleLabel } from "../services/words";
import type { Basis, Collect, Frequency, PlanState, Source } from "./schema";

type Ctx = QueryCtx | MutationCtx;

export type PlanRef = `${Source}:${string}`;
export const serviceRef = (id: Id<"servicePlans">): PlanRef => `service:${id}`;
export const salesRef = (id: Id<"recurringPlans">): PlanRef => `sales:${id}`;

/** The record a ref names, if it is one of this company's. A wrong, foreign or missing one all read as nothing. */
export async function loadPlan(ctx: Ctx, companyId: Id<"companies">, ref: string): Promise<{ source: "service"; plan: Doc<"servicePlans"> } | { source: "sales"; plan: Doc<"recurringPlans"> } | null> {
  const found = await loadAny(ctx, ref);
  return found && found.plan.companyId === companyId ? found : null;
}

export async function loadAny(ctx: Ctx, ref: string): Promise<{ source: "service"; plan: Doc<"servicePlans"> } | { source: "sales"; plan: Doc<"recurringPlans"> } | null> {
  const at = ref.indexOf(":");
  const id = ref.slice(at + 1);
  if (ref.slice(0, at) === "service") {
    const key = ctx.db.normalizeId("servicePlans", id);
    const plan = key ? await ctx.db.get(key) : null;
    return plan ? { source: "service", plan } : null;
  }
  if (ref.slice(0, at) === "sales") {
    const key = ctx.db.normalizeId("recurringPlans", id);
    const plan = key ? await ctx.db.get(key) : null;
    return plan ? { source: "sales", plan } : null;
  }
  return null;
}

export type Terms = {
  ref: PlanRef;
  source: Source;
  planId: Id<"servicePlans"> | Id<"recurringPlans">;
  companyId: Id<"companies">;
  customerId: Id<"customers">;
  propertyId: Id<"properties">;
  state: PlanState;
  held: boolean;
  frequency: Frequency;
  frequencyWords: string;
  service: string;
  timezone: string;
  startsOn: string;
  /** The last day with service, included. */
  lastDay: string | null;
  pause: { from: string; until: string | null } | null;
  startMinute: number;
  arrivalWindowMinutes: number;
  durationMinutes: number;
  crew: number;
  basis: Basis;
  collect: Collect;
  cents: number | null;
  unit: "visit" | "month";
  /** What is fixed each month, counted once however many sites or visits it covers. */
  monthlyCents: number;
  visitsMonthCents: number;
  billsOn: string | null;
  bookedThrough: string | null;
  contractId: Id<"serviceContracts"> | null;
  agreementId: Id<"agreements"> | null;
  preferredCleanerIds: Id<"cleaners">[];
  /** Which terms these are: a Sales plan's version in effect, or a Clients plan's count of changes. */
  version: number;
  /** Changes whenever the plan does. A change is refused when it was prepared for another one. */
  revision: string;
  createdAt: number;
};

const minuteOf = (time: string) => {
  const match = /^(\d{2}):(\d{2})$/.exec(time);
  return match ? Number(match[1]) * 60 + Number(match[2]) : 9 * 60;
};

const SCHEDULE_FREQUENCY: Record<string, Frequency> = { every_7_days: "weekly", every_14_days: "every_2_weeks", every_28_days: "every_4_weeks", twice_per_month: "twice_monthly", once_per_month: "monthly" };
const CADENCE_FREQUENCY: Record<Cadence["kind"], Frequency> = { weekly: "weekly", every_2_weeks: "every_2_weeks", every_4_weeks: "every_4_weeks", monthly: "monthly", twice_monthly: "twice_monthly" };

export async function serviceTerms(ctx: Ctx, plan: Doc<"servicePlans">, timezone: string): Promise<Terms> {
  const today = todayIn(timezone);
  const service = await ctx.db.get(plan.serviceId);
  const pause = plan.pausedFrom ? standingPause({ from: plan.pausedFrom, ...(plan.pausedUntil ? { until: plan.pausedUntil } : {}) }, today) : null;
  // Paused from its day, not from the day somebody asked: until then its visits still come. The plan's own word only says that
  // booking ahead has reached the pause.
  const pausedToday = pause ? pause.from <= today : plan.state === "paused";
  const ended = plan.state === "ended" && (plan.endsOn === undefined || plan.endsOn <= today);
  const state: PlanState = ended ? "ended" : plan.state === "setup" ? "pending" : pausedToday ? "paused" : plan.startsOn > today && !plan.migration?.held ? "pending" : "running";
  // Without an agreement about billing it is billed by hand, as it always was. Nothing else about the plan changes that.
  const billing = plan.billing;
  const basis: Basis = !billing ? "by_hand" : billing.kind === "monthly" ? "monthly_fee" : "per_visit";
  const monthly = basis === "monthly_fee";
  const price = priceOn(plan, today);
  const cents = monthly ? price.monthCents : plan.prices?.some((row) => row.from <= today) ? price.visitCents : (billing?.cents ?? plan.priceCents);
  return {
    ref: serviceRef(plan._id),
    source: "service",
    planId: plan._id,
    companyId: plan.companyId,
    customerId: plan.customerId,
    propertyId: plan.propertyId,
    state,
    held: plan.migration?.held ?? false,
    frequency: plan.cadence ? SCHEDULE_FREQUENCY[plan.cadence] : "on_request",
    frequencyWords: plan.cadence ? scheduleLabel(plan.cadence) : "When they ask",
    service: service?.name ?? "A service",
    timezone,
    startsOn: plan.startsOn,
    lastDay: plan.endsOn ? addDays(plan.endsOn, -1) : null,
    pause: pause ? { from: pause.from, until: pause.until ?? null } : plan.state === "paused" ? { from: plan.pausedFrom ?? today, until: null } : null,
    startMinute: minuteOf(plan.startTime),
    arrivalWindowMinutes: plan.arrivalWindowMinutes,
    durationMinutes: plan.durationMinutes,
    crew: plan.crewSize,
    basis,
    collect: billing?.collect ?? "by_hand",
    cents,
    unit: monthly ? "month" : "visit",
    monthlyCents: monthly ? (cents ?? 0) : 0,
    visitsMonthCents: !monthly && cents !== null && plan.cadence ? Math.round(cents * scheduleFacts(plan.cadence).monthlyAverage) : 0,
    billsOn: monthly && !ended && !plan.migration?.held ? (billing!.nextOn ?? null) : null,
    bookedThrough: plan.bookedThrough ?? null,
    contractId: null,
    agreementId: plan.agreementId ?? null,
    preferredCleanerIds: plan.preferredCleanerIds,
    version: plan.revision,
    revision: `s${plan.revision}`,
    createdAt: plan.createdAt,
  };
}

/** Visits in an average month, by the same year a Clients plan is counted in, so one price reads the same in both. */
const averageMonth = (cadence: Cadence) => scheduleFacts(pricingSchedule(cadence)).monthlyAverage * (cadence.kind === "weekly" ? cadence.weekdays.length : 1);

/** This site's part of its contract's monthly fee. One undivided price is counted once, on the contract's first site. */
async function feeShare(ctx: Ctx, plan: Doc<"recurringPlans">, month: string): Promise<{ cents: number | null; counted: number }> {
  const contract = plan.contractId ? await ctx.db.get(plan.contractId) : null;
  const fees = contract ? await feesOf(ctx, contract._id) : [];
  const fee = feeFor(fees, month) ?? [...fees].sort((a, b) => a.from.localeCompare(b.from) || a.version - b.version)[0] ?? null;
  if (!contract || !fee) return { cents: null, counted: 0 };
  const own = fee.split?.find((share) => share.siteKey === plan.contractSiteKey);
  if (fee.split) return { cents: own?.cents ?? 0, counted: own?.cents ?? 0 };
  const setup = await ctx.db.get(contract.setupId);
  const lead = setup?.sites.find((site) => site.planId)?.planId;
  return { cents: fee.cents, counted: lead === plan._id ? fee.cents : 0 };
}

export async function salesTerms(ctx: Ctx, plan: Doc<"recurringPlans">): Promise<Terms> {
  const today = todayIn(plan.timezone);
  const versions = await versionsOf(ctx, plan._id);
  const current = versionFor(versions, today) ?? versions[0] ?? null;
  const cadence = (current?.cadence ?? null) as Cadence | null;
  const spec = current ? await ctx.db.get(current.versionId) : null;
  const pause = standingPause(pauseOf(plan), today);
  const pausedToday = pause ? pause.from <= today : plan.status === "paused";
  const ended = plan.status === "ended" || (plan.endDate !== undefined && plan.endDate < today);
  const state: PlanState = ended ? "ended" : plan.status === "pending" ? "pending" : pausedToday ? "paused" : plan.startDate > today ? "pending" : "running";
  const basis: Basis = plan.billing === "per_visit" ? "per_visit" : plan.billing === "monthly_consolidated" ? "month_of_visits" : "contract_fee";
  const share = basis === "contract_fee" ? await feeShare(ctx, plan, today.slice(0, 7)) : null;
  const booking = plan.bookingId ? await ctx.db.get(plan.bookingId) : null;
  const visitCents = current?.visitPriceCents ?? null;
  return {
    ref: salesRef(plan._id),
    source: "sales",
    planId: plan._id,
    companyId: plan.companyId,
    customerId: plan.customerId,
    propertyId: plan.propertyId,
    state,
    held: false,
    frequency: !cadence ? "on_request" : cadence.kind === "weekly" && cadence.weekdays.length > 1 ? "several_weekly" : CADENCE_FREQUENCY[cadence.kind],
    frequencyWords: cadence ? cadenceLabel(cadence) : "No schedule yet",
    service: spec?.spec.name ?? "A service",
    timezone: plan.timezone,
    startsOn: plan.startDate,
    lastDay: plan.endDate ?? null,
    pause: pause ? { from: pause.from, until: pause.until ?? null } : null,
    startMinute: current?.arrivalMinute ?? 9 * 60,
    arrivalWindowMinutes: current?.arrivalWindowMinutes ?? 0,
    durationMinutes: current?.durationMinutes ?? 0,
    crew: current?.crew ?? 1,
    basis,
    // A Sales plan never charges a card by itself: a finished visit or month becomes an invoice a person sends.
    collect: "draft",
    cents: share ? share.cents : visitCents,
    unit: share ? "month" : "visit",
    monthlyCents: share?.counted ?? 0,
    visitsMonthCents: !share && visitCents !== null && cadence ? Math.round(visitCents * averageMonth(cadence)) : 0,
    billsOn: null,
    bookedThrough: plan.generatedThrough ?? null,
    contractId: plan.contractId ?? null,
    agreementId: booking?.requirements.agreement.agreementId ?? null,
    preferredCleanerIds: current?.preferredCleanerId ? [current.preferredCleanerId] : [],
    version: current?.version ?? 0,
    revision: `p${plan.currentVersion}.${plan.changes ?? 0}`,
    createdAt: plan.createdAt,
  };
}

export async function termsOf(ctx: Ctx, found: NonNullable<Awaited<ReturnType<typeof loadAny>>>, company: Pick<Doc<"companies">, "timezone">): Promise<Terms> {
  return found.source === "service" ? serviceTerms(ctx, found.plan, company.timezone) : salesTerms(ctx, found.plan);
}
