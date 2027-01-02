/**
 * The agreement a customer signs while booking. Its words come from an approved customer template in
 * Company Agreements (the clause library, never a model), filled with the company's standing answers
 * from the booking rules and with this booking's facts. What the customer saw is kept word for word with
 * its hash, the template version, the typed name, an optional drawn signature and the evidence.
 *
 * An agreement that would still say [[TO CONFIRM: …]] after filling can't be signed: the experience
 * can't be published with it (readiness.ts), and a session is never shown one.
 */
import type { Doc, Id } from "../../_generated/dataModel";
import type { QueryCtx } from "../../_generated/server";
import { DOC_TYPE_BY_KEY } from "../agreements/catalog";
import { contentHash, render, type Kit } from "../agreements/compose";
import type { Terms } from "../agreements/variables";
import type { Schedule, Spec } from "../services/spec";
import { scopeFor } from "../services/spaces";
import { formatCents } from "../services/words";
import { localParts } from "../availability";
import type { BookingAgreementRule } from "./schema";

export type BookingFacts = {
  companyName: string;
  customerName?: string;
  address?: string;
  spec?: Spec;
  priceCents?: number | null;
  depositCents?: number;
  startsAt?: number;
  windowMinutes?: number;
  elapsedMinutes?: number;
  timezone: string;
  accessNotes?: string;
  schedule?: string;
  /** For a focused clean: the spaces chosen. Only their rooms are in the agreement. */
  spaces?: { id: string; quantity: number }[];
  /** Starting a plan: today's price is for its first visit or month, and each later one has its own. */
  plan?: { monthly: boolean; laterCents: number };
  /** Two visits sold together: the offer's name, the second service, how long after the first it may be, and its own time. */
  second?: { name: string; spec: Spec; days: string; startsAt?: number; windowMinutes?: number };
};

/** Every schedule a customer can book: one left out would make a repeating booking's agreement say "One time". */
const FREQUENCY: Record<Schedule, string> = { every_7_days: "Weekly", every_14_days: "Every two weeks", every_28_days: "Every four weeks", twice_per_month: "Twice a month", once_per_month: "Monthly" };

/** What a booking knows, as agreement answers. Only facts the customer gave or the service states. */
export function bookingTerms(facts: BookingFacts): Terms {
  const terms: Terms = { companyName: facts.companyName };
  if (facts.customerName) {
    terms.counterpartyName = facts.customerName;
    terms.counterpartySigner = facts.customerName;
  }
  if (facts.address) terms.serviceAddress = facts.address;
  if (facts.spec) {
    terms.serviceName = facts.spec.name;
    terms.scopeSummary = facts.spec.summary || facts.spec.name;
    if (facts.spec.excluded.length) terms.exclusions = facts.spec.excluded.join("; ");
    const areas = [...new Set(scopeFor(facts.spec, facts.spaces).map((item) => item.section).filter((s): s is string => Boolean(s)))];
    if (areas.length) terms.areasIncluded = areas;
  }
  const plan = facts.spec?.pricing.method === "recurring_package" ? facts.spec.pricing : null;
  if (plan) {
    // A plan has its own calendar and a price for the month: never "One time", and never a price for one visit.
    terms.frequency = plan.basis === "included" ? "As needed" : FREQUENCY[plan.schedule];
    if (facts.priceCents !== undefined && facts.priceCents !== null) {
      terms.monthlyTotalCents = facts.priceCents;
      terms.fixedMonthlyFee = `${formatCents(facts.priceCents)} each calendar month${plan.basis === "included" ? `, for ${plan.includedVisits} visits` : ""}`;
    }
  } else {
    terms.frequency = facts.schedule ? (FREQUENCY[facts.schedule as Schedule] ?? "One time") : "One time";
    if (facts.priceCents !== undefined && facts.priceCents !== null) terms.pricePerVisitCents = facts.priceCents;
  }
  if (facts.depositCents !== undefined) terms.depositCents = facts.depositCents;
  if (facts.startsAt !== undefined) {
    terms.startDate = localParts(facts.startsAt, facts.timezone).day;
    if (facts.windowMinutes !== undefined) {
      const fmt = (at: number) => new Intl.DateTimeFormat("en-US", { timeZone: facts.timezone, hour: "numeric", minute: "2-digit" }).format(new Date(at));
      terms.serviceWindow = facts.windowMinutes > 0 ? `Arrival between ${fmt(facts.startsAt)} and ${fmt(facts.startsAt + facts.windowMinutes * 60_000)}` : `Starting at ${fmt(facts.startsAt)}`;
    }
  }
  if (facts.plan && facts.priceCents != null && facts.priceCents !== facts.plan.laterCents) {
    terms.fixedMonthlyFee = `${formatCents(facts.priceCents)} for the first ${facts.plan.monthly ? "month" : "visit"}, then ${formatCents(facts.plan.laterCents)} ${facts.plan.monthly ? "each calendar month" : "for each visit"}`;
    terms.pricePerVisitCents = "";
  }
  if (facts.plan?.monthly) terms.monthlyTotalCents = facts.plan.laterCents;
  if (facts.second) Object.assign(terms, twoVisits(facts, facts.second));
  if (facts.elapsedMinutes) terms.visitDurationHours = Math.max(1, Math.round(facts.elapsedMinutes / 60));
  if (facts.accessNotes) terms.accessMethod = "As given by the customer when booking.";
  return terms;
}

/** One signature for two visits: both services, both days and the price for the two of them, never as a price for each visit. */
function twoVisits(facts: BookingFacts, second: NonNullable<BookingFacts["second"]>): Terms {
  const day = (at: number) => new Intl.DateTimeFormat("en-US", { timeZone: facts.timezone, month: "long", day: "numeric", year: "numeric" }).format(new Date(at));
  const clock = (at: number) => new Intl.DateTimeFormat("en-US", { timeZone: facts.timezone, hour: "numeric", minute: "2-digit" }).format(new Date(at));
  const at = (startsAt: number, windowMinutes: number) => `${day(startsAt)}, ${windowMinutes > 0 ? `arrival between ${clock(startsAt)} and ${clock(startsAt + windowMinutes * 60_000)}` : `starting at ${clock(startsAt)}`}`;
  const scope = (spec: Spec) => spec.summary || spec.name;
  const terms: Terms = {
    serviceName: `${second.name} (${facts.spec?.name ?? "the first visit"}, then ${second.spec.name} ${second.days} later)`,
    scopeSummary: `first visit, ${facts.spec ? scope(facts.spec) : ""}; second visit, ${scope(second.spec)}`,
    frequency: "Two visits",
    pricePerVisitCents: "",
  };
  const excluded = [...new Set([...(facts.spec?.excluded ?? []), ...second.spec.excluded])];
  if (excluded.length) terms.exclusions = excluded.join("; ");
  if (facts.priceCents !== undefined && facts.priceCents !== null) terms.fixedMonthlyFee = `${formatCents(facts.priceCents)} for both visits together`;
  if (facts.startsAt !== undefined && second.startsAt !== undefined) {
    terms.startDate = `${day(facts.startsAt)} and ${day(second.startsAt)}`;
    terms.serviceWindow = `${at(facts.startsAt, facts.windowMinutes ?? 0)}, and ${at(second.startsAt, second.windowMinutes ?? facts.windowMinutes ?? 0)}`;
  }
  return terms;
}

export type Prepared = { ok: true; title: string; markdown: string; hash: string; templateId: Id<"agreementTemplates">; templateVersion: number } | { ok: false; why: string; unresolved: string[] };

/** The template's approved clauses, or why it can't be used. */
export async function approvedKit(ctx: QueryCtx, companyId: Id<"companies">, templateId: Id<"agreementTemplates">): Promise<{ template: Doc<"agreementTemplates">; kit: Kit; version: number } | { why: string }> {
  const template = await ctx.db.get(templateId);
  if (!template || template.companyId !== companyId) return { why: "The agreement template no longer exists." };
  if (template.status !== "approved" || template.approvedVersion === undefined) return { why: `"${template.title}" isn't approved in Company Agreements.` };
  const type = DOC_TYPE_BY_KEY.get(template.docType);
  if (!type || type.category !== "customer") return { why: `"${template.title}" isn't a customer agreement.` };
  const row = await ctx.db
    .query("agreementTemplateVersions")
    .withIndex("by_company_template_version", (q) => q.eq("companyId", companyId).eq("templateId", templateId).eq("version", template.approvedVersion!))
    .unique();
  if (!row) return { why: `The approved version of "${template.title}" is missing.` };
  return { template, kit: { clauses: row.clauses.map((c) => ({ ...c, flags: (c.flags ?? []) as never })), extra: row.extra as never }, version: row.version };
}

/** The exact words for this booking, or why they can't be shown yet. */
export async function prepareAgreement(ctx: QueryCtx, companyId: Id<"companies">, rule: BookingAgreementRule, facts: BookingFacts): Promise<Prepared> {
  const found = await approvedKit(ctx, companyId, rule.templateId);
  if ("why" in found) return { ok: false, why: found.why, unresolved: [] };
  const type = DOC_TYPE_BY_KEY.get(found.template.docType)!;
  const terms: Terms = { ...rule.standing, ...bookingTerms(facts) };
  const rendered = render(type, terms, { kit: found.kit, titleOverride: found.template.title });
  if (rendered.unresolved.length) return { ok: false, why: "Some answers the agreement needs aren't set.", unresolved: rendered.unresolved };
  // A template that can only say a price for each visit would have the customer sign for the wrong amount.
  if ((facts.second || facts.plan) && terms.fixedMonthlyFee && !rendered.markdown.includes(String(terms.fixedMonthlyFee))) return { ok: false, why: `"${found.template.title}" has no clause that can say ${facts.second ? "one price for two visits" : "a first price and a later one"}. Add the "Price and payment" clause for a fixed fee, then approve it again.`, unresolved: [] };
  return { ok: true, title: rendered.title, markdown: rendered.markdown, hash: contentHash(rendered.markdown), templateId: rule.templateId, templateVersion: found.version };
}

/** A sample booking, to check before publishing that the agreement will fill completely. */
export function sampleFacts(companyName: string, spec: Spec | undefined, timezone: string, second?: { name: string; spec: Spec; days: string }): BookingFacts {
  return { ...(second ? { second: { ...second, startsAt: Date.UTC(2030, 0, 22, 15) } } : {}), companyName, customerName: "Sample Customer", address: "1 Sample St, Sample City", spec, priceCents: 10000, depositCents: 5000, startsAt: Date.UTC(2030, 0, 15, 15), windowMinutes: 60, elapsedMinutes: 120, timezone, accessNotes: "Sample" };
}
