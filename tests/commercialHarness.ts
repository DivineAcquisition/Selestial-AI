/** Shared by the commercial scenario tests: a company with a cleaning service, and a proposal taken to its first visits. */
import { expect, vi } from "vitest";

import { api, internal } from "../convex/_generated/api";
import type { Id } from "../convex/_generated/dataModel";
import type { BidInput } from "../convex/lib/commercial/bid";
import type { ScopeRow } from "../convex/lib/commercial/scope";
import { generateVisits } from "../convex/lib/sales/plans";
import { blankSpec, type Spec } from "../convex/lib/services/spec";
import { company, readyCleaner, start, type T } from "./harness";
import { publish } from "./salesHarness";
import { billing } from "./setupBilling";

export type As = Awaited<ReturnType<typeof company>>["as"];
export const settle = (t: T) => t.finishAllScheduledFunctions(vi.runAllTimers);
export const MWF = { kind: "weekly" as const, weekdays: [1, 3, 5] };

export const officeSpec: Spec = {
  ...blankSpec("commercial"),
  name: "Office cleaning",
  summary: "Nightly office cleaning.",
  included: [{ id: "generic", label: "General tidy", section: "Every visit", requiresPhoto: false }],
  excluded: ["Window exteriors"],
  pricing: { method: "per_area", unit: "sq_ft", rateMillicents: 10_000, laborMinutesPer1000: 30, walkthroughAbove: 20_000 },
};

export const SCOPE: ScopeRow[] = [
  { id: "trash", task: "Empty trash", frequency: "each_visit", zone: "Offices", recurrence: { kind: "every_visit" } },
  { id: "restrooms", task: "Clean restrooms", frequency: "each_visit", zone: "Restrooms", recurrence: { kind: "every_visit" }, requiresPhoto: true },
  { id: "dust", task: "Dust surfaces", frequency: "weekly", recurrence: { kind: "weekdays", days: [1, 5] } },
  { id: "glass", task: "Clean glass", frequency: "weekly", recurrence: { kind: "weekdays", days: [3] }, instruction: "Lobby doors first" },
  { id: "floors", task: "Detail floors", frequency: "monthly", recurrence: { kind: "first_of_month", weekday: 5 }, minutes: 60 },
  { id: "carpet", task: "Extract carpet", frequency: "quarterly", recurrence: { kind: "first_of_quarter", weekday: 5 }, minutes: 120 },
  { id: "windows", task: "Exterior windows", frequency: "custom", extra: true },
];

export const BID: BidInput = {
  labor: { mode: "quick", people: 2, hoursPerVisit: 2 },
  visitsPerWeek: 3,
  rate: { kind: "loaded", loadedHourlyCents: 2_400 },
  costs: { suppliesCents: 15_200, equipmentCents: 0, travelCents: 0, subcontractCents: 0, overheadCents: 10_000 },
  targetMarginPercent: 30,
  roundToCents: 500,
};

export async function setup(plan: "essentials" | "operate" | "expand" = "operate") {
  const t = start();
  const owner = await company(t, "owner-c", "Cobalt Cleaning");
  billing.seed(owner.companyId, { plan, grant: 1000 });
  await t.action(internal.billing.syncCompany, { companyId: owner.companyId });
  const service = await publish(owner.as, owner.companyId, officeSpec);
  await readyCleaner(owner.as, owner.companyId, "Ana");
  await readyCleaner(owner.as, owner.companyId, "Bo");
  const customerId = await owner.as.mutation(api.customers.create, { companyId: owner.companyId, name: "Northwind Offices", kind: "commercial", email: "ops@northwind.example" });
  return { t, ...owner, service, customerId };
}
export type S = Awaited<ReturnType<typeof setup>>;

export const property = (s: S, line1: string) => s.as.mutation(api.properties.create, { companyId: s.companyId, customerId: s.customerId, kind: "commercial", address: { line1, city: "Austin", region: "TX", postalCode: "78701" } });
export const revision = async (s: S, draftId: Id<"salesDrafts">, as: As = s.as) => (await as.query(api.sales.draft, { companyId: s.companyId, draftId })).draft.revision;

export async function draftFor(s: S, sites: { key: string; propertyId: Id<"properties">; matrix?: ScopeRow[]; cadence?: typeof MWF; assessment?: "needed" }[], as: As = s.as, terms: Record<string, unknown> = {}) {
  const draftId = await s.as.mutation(api.sales.startDraft, { companyId: s.companyId, mode: "proposal", segment: "office", customerId: s.customerId });
  const body = { proposal: { sites: sites.map((site) => ({ label: site.key.toUpperCase(), serviceKey: s.service, input: { area: 6_000 }, cadence: MWF, ...site })), terms: { invoiceFrequency: "monthly", contractTermMonths: 12, netDays: 30, ...terms } } };
  await as.mutation(api.sales.saveDraft, { companyId: s.companyId, draftId, revision: await revision(s, draftId), body });
  return draftId;
}

/** Saves, sends and accepts the draft, signs its agreement, and confirms billing and access. */
export async function accept(s: S, draftId: Id<"salesDrafts">) {
  const { t, as, companyId } = s;
  const saved = await as.mutation(api.proposals.saveVersion, { companyId, draftId, revision: await revision(s, draftId) });
  expect(saved.unresolved).toEqual([]);
  const sent = await as.mutation(api.proposals.send, { companyId, proposalId: saved.proposalId, version: saved.version });
  const token = sent.url!.split("/c/proposal/")[1]!;
  const page = (await t.query(api.proposals.publicView, { token }))!;
  const answer = { token, version: page.version, hash: page.hash, kind: "accept" as const, name: "Jo Park", authorized: true };
  await t.mutation(api.proposals.respond, answer);
  expect((await t.mutation(api.proposals.respond, answer)).already).toBe(true);
  const setupId = (await as.query(api.proposals.get, { companyId, proposalId: saved.proposalId })).proposal.setupId!;
  const agreementId = await as.mutation(api.proposals.prepareAgreement, { companyId, setupId });
  await t.run((ctx) => ctx.db.patch(agreementId, { workflow: "signed" }));
  await as.mutation(api.proposals.markStep, { companyId, setupId, step: "billing", done: true });
  for (const site of (await as.query(api.proposals.setup, { companyId, setupId })).sites) await as.mutation(api.proposals.markStep, { companyId, setupId, step: "access", siteKey: site.key, done: true });
  return { setupId, page, agreementId };
}
export const begin = (s: S, setupId: Id<"serviceSetups">, siteKey: string, startDate = "2027-03-29") => s.as.mutation(api.proposals.activateSite, { companyId: s.companyId, setupId, siteKey, startDate, arrivalMinute: 18 * 60 });

/** Each visit's tasks, read from the checklists the crew works from. */
export const shifts = (s: S, planId: Id<"recurringPlans">) =>
  s.t.run(async (ctx) => {
    const out: Record<string, { tasks: string[]; minutes: number; jobId: Id<"jobs"> }> = {};
    const visits = (await ctx.db.query("planVisits").collect()).filter((row) => row.planId === planId && row.state === "scheduled");
    for (const visit of visits) {
      const job = (await ctx.db.get(visit.jobId!))!;
      const items = (await ctx.db.query("checklistItems").collect()).filter((item) => item.jobId === job._id).sort((a, b) => a.order - b.order);
      out[visit.date] = { tasks: items.map((item) => item.label), minutes: (job.endsAt - job.startsAt) / 60_000, jobId: job._id };
    }
    return out;
  });

/** Time passes and the sweep makes the visits ahead. */
export const later = (s: S, planId: Id<"recurringPlans">, at: string) => {
  vi.setSystemTime(Date.parse(at));
  return s.t.run(async (ctx) => generateVisits(ctx, (await ctx.db.get(planId))!, { kind: "system" }));
};

const HOUR = 3_600_000;
export const FIXED = { invoiceFrequency: "fixed_monthly", fixedMonthly: { timing: "start", partMonth: "days" } };

/** A site priced from a $2,000 bid, on a proposal with these terms. */
export async function priced(s: S, sites: string[], terms: Record<string, unknown> = FIXED, monthly = 200_000) {
  const rows = [];
  for (const [i, key] of sites.entries()) rows.push({ key, propertyId: await property(s, `${i + 1} Main St`), matrix: SCOPE });
  const draftId = await draftFor(s, rows, s.as, terms);
  for (const { key } of rows) {
    const saved = await s.as.mutation(api.commercialBids.save, { companyId: s.companyId, draftId, siteKey: key, name: "Three evenings", input: BID });
    await s.as.mutation(api.commercialBids.apply, { companyId: s.companyId, bidId: saved.bidId, revision: await revision(s, draftId), basis: monthly === 200_000 ? "direct" : "custom", ...(monthly === 200_000 ? {} : { customCents: monthly, reason: "Agreed" }) });
  }
  return { draftId, rows };
}
export const contractOf = async (s: S, setupId: Id<"serviceSetups">) => (await s.as.query(api.commercialContracts.forSetup, { companyId: s.companyId, setupId }))!._id;

/** A finished visit, with the crew's own time and checklist. */
export async function finish(s: S, jobId: Id<"jobs">, options: { hours?: number; issue?: string } = {}) {
  await s.t.run(async (ctx) => {
    const job = (await ctx.db.get(jobId))!;
    const cleaners = (await ctx.db.query("cleaners").collect()).slice(0, 2);
    for (const cleaner of cleaners) {
      const assignmentId = await ctx.db.insert("assignments", { companyId: s.companyId, jobId, cleanerId: cleaner._id, status: "accepted", scope: job.scope, payCents: 4_000, offeredAt: Date.now(), respondBy: Date.now(), jobStartsAt: job.startsAt });
      if (options.hours !== undefined) await ctx.db.insert("timeEntries", { companyId: s.companyId, jobId, assignmentId, cleanerId: cleaner._id, kind: "work", startedAt: job.startsAt, endedAt: job.startsAt + options.hours * HOUR, startVia: "link", endVia: "link", revision: 1, createdAt: Date.now(), updatedAt: Date.now() });
    }
    for (const item of (await ctx.db.query("checklistItems").collect()).filter((row) => row.jobId === jobId)) await ctx.db.patch(item._id, { state: "done" });
    await ctx.db.patch(jobId, { status: "completed", completionReportedAt: job.endsAt });
  });
}
