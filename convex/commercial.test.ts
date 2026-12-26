/**
 * @vitest-environment edge-runtime
 *
 * Commercial cleaning end to end: a walkthrough, a priced bid, a scope with exact days, the client's acceptance, the
 * contract, and the tasks on each shift. Then what goes wrong: closed days, retries, changes, plans and site counts.
 *
 * The first test also records what this backend answered at each step, for the visual check (tests/visual/app.mjs
 * "commercial-*"): written to tests/fixtures/commercialScreens.json when COMMERCIAL_SCREENS_OUT is set.
 */
import { writeFileSync } from "node:fs";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { addMember, company, NOW, readyCleaner, refusal, start, withLinkSecret, type T } from "../tests/harness";
import { flush, publish } from "../tests/salesHarness";
import { billing } from "../tests/setupBilling";
import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import type { BidInput } from "./lib/commercial/bid";
import { setWalkthroughReaderForTests } from "./lib/commercial/reader";
import type { ScopeRow } from "./lib/commercial/scope";
import { linkToken } from "./lib/sales/links";
import { assertSiteRoom, siteUsage } from "./lib/commercial/sites";
import { generateVisits } from "./lib/sales/plans";
import { blankSpec, type Spec } from "./lib/services/spec";

type As = Awaited<ReturnType<typeof company>>["as"];
const settle = (t: T) => t.finishAllScheduledFunctions(vi.runAllTimers);
const MWF = { kind: "weekly" as const, weekdays: [1, 3, 5] };

const officeSpec: Spec = {
  ...blankSpec("commercial"),
  name: "Office cleaning",
  summary: "Nightly office cleaning.",
  included: [{ id: "generic", label: "General tidy", section: "Every visit", requiresPhoto: false }],
  excluded: ["Window exteriors"],
  pricing: { method: "per_area", unit: "sq_ft", rateMillicents: 10_000, laborMinutesPer1000: 30, walkthroughAbove: 20_000 },
};

const SCOPE: ScopeRow[] = [
  { id: "trash", task: "Empty trash", frequency: "each_visit", zone: "Offices", recurrence: { kind: "every_visit" } },
  { id: "restrooms", task: "Clean restrooms", frequency: "each_visit", zone: "Restrooms", recurrence: { kind: "every_visit" }, requiresPhoto: true },
  { id: "dust", task: "Dust surfaces", frequency: "weekly", recurrence: { kind: "weekdays", days: [1, 5] } },
  { id: "glass", task: "Clean glass", frequency: "weekly", recurrence: { kind: "weekdays", days: [3] }, instruction: "Lobby doors first" },
  { id: "floors", task: "Detail floors", frequency: "monthly", recurrence: { kind: "first_of_month", weekday: 5 }, minutes: 60 },
  { id: "carpet", task: "Extract carpet", frequency: "quarterly", recurrence: { kind: "first_of_quarter", weekday: 5 }, minutes: 120 },
  { id: "windows", task: "Exterior windows", frequency: "custom", extra: true },
];

const BID: BidInput = {
  labor: { mode: "quick", people: 2, hoursPerVisit: 2 },
  visitsPerWeek: 3,
  rate: { kind: "loaded", loadedHourlyCents: 2_400 },
  costs: { suppliesCents: 15_200, equipmentCents: 0, travelCents: 0, subcontractCents: 0, overheadCents: 10_000 },
  targetMarginPercent: 30,
  roundToCents: 500,
};

async function setup(plan: "essentials" | "operate" | "expand" = "operate") {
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
type S = Awaited<ReturnType<typeof setup>>;

const property = (s: S, line1: string) => s.as.mutation(api.properties.create, { companyId: s.companyId, customerId: s.customerId, kind: "commercial", address: { line1, city: "Austin", region: "TX", postalCode: "78701" } });
const revision = async (s: S, draftId: Id<"salesDrafts">, as: As = s.as) => (await as.query(api.sales.draft, { companyId: s.companyId, draftId })).draft.revision;

async function draftFor(s: S, sites: { key: string; propertyId: Id<"properties">; matrix?: ScopeRow[]; cadence?: typeof MWF; assessment?: "needed" }[], as: As = s.as) {
  const draftId = await s.as.mutation(api.sales.startDraft, { companyId: s.companyId, mode: "proposal", segment: "office", customerId: s.customerId });
  const body = { proposal: { sites: sites.map((site) => ({ label: site.key.toUpperCase(), serviceKey: s.service, input: { area: 6_000 }, cadence: MWF, ...site })), terms: { invoiceFrequency: "monthly", contractTermMonths: 12, netDays: 30 } } };
  await as.mutation(api.sales.saveDraft, { companyId: s.companyId, draftId, revision: await revision(s, draftId), body });
  return draftId;
}

/** Saves, sends and accepts the draft, signs its agreement, and confirms billing and access. */
async function accept(s: S, draftId: Id<"salesDrafts">) {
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
const begin = (s: S, setupId: Id<"serviceSetups">, siteKey: string, startDate = "2027-03-29") => s.as.mutation(api.proposals.activateSite, { companyId: s.companyId, setupId, siteKey, startDate, arrivalMinute: 18 * 60 });

/** Each visit's tasks, read from the checklists the crew works from. */
const shifts = (s: S, planId: Id<"recurringPlans">) =>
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
const later = (s: S, planId: Id<"recurringPlans">, at: string) => {
  vi.setSystemTime(Date.parse(at));
  return s.t.run(async (ctx) => generateVisits(ctx, (await ctx.db.get(planId))!, { kind: "system" }));
};

describe("commercial cleaning", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
  });
  afterEach(() => {
    vi.useRealTimers();
    setWalkthroughReaderForTests(null);
    delete process.env.COMMERCIAL_SITE_LIMITS;
  });

  it("carries a walkthrough through a priced bid and an accepted scope to the tasks on each shift", async () => {
    await withLinkSecret(async () => {
      const s = await setup();
      const { t, as, companyId } = s;
      const propertyId = await property(s, "1 Main St");
      const draftId = await draftFor(s, [{ key: "hq", propertyId, matrix: SCOPE, assessment: "needed" }]);

      // The walkthrough: what wasn't counted stays unknown, and what was reaches the bid.
      const assessmentId = await as.mutation(api.assessments.request, { companyId, draftId, siteKey: "hq", scheduledAt: NOW + 86_400_000 });
      const walkToken = await t.run(async (ctx) => (await linkToken("assess", (await ctx.db.get(assessmentId))!.publicId))!);
      const stages: Record<string, unknown> = { walkthrough: { "assessments:linkView": await t.query(api.assessments.linkView, { token: walkToken }) } };
      await as.mutation(api.assessments.record, { companyId, assessmentId, findings: { area: 12_000, "c:cleanableArea": 9_500, "c:fixtures": 12, notes: "About 40 desks upstairs. Maybe 45 with the new team. Client buys the paper and soap." }, finish: true });
      await as.mutation(api.assessments.applyToSite, { companyId, assessmentId, revision: await revision(s, draftId) });
      expect((await as.query(api.commercialBids.list, { companyId, draftId, siteKey: "hq" })).walkthrough).toEqual({ cleanableArea: 9_500, fixtures: 12 });

      // The bid: saving the same numbers twice is one revision, and the price goes on as this site's rate.
      const saved = await as.mutation(api.commercialBids.save, { companyId, draftId, siteKey: "hq", name: "Three evenings", input: BID });
      expect(await as.mutation(api.commercialBids.save, { companyId, draftId, siteKey: "hq", name: "Three evenings", input: BID })).toEqual(saved);
      const [bid] = (await as.query(api.commercialBids.list, { companyId, draftId, siteKey: "hq" })).bids;
      expect(bid!.result.onDirect!.priceCents).toBe(200_000);
      expect(bid!.result.coveringOverhead!.priceCents).toBe(214_500);
      const applied = await as.mutation(api.commercialBids.apply, { companyId, bidId: saved.bidId, revision: await revision(s, draftId), basis: "direct" });
      expect(applied).toMatchObject({ monthlyCents: 200_000, perVisitCents: 15_385, profitCents: 60_000, afterOverheadCents: 50_000 });

      setWalkthroughReaderForTests(async () => ({
        ok: true,
        unclear: ["Does the new team count toward the desks?"],
        suggestions: [
          { key: "workstations", value: "40", source: "notes", quote: "About 40 desks upstairs", photo: null },
          { key: "workstations", value: "45", source: "notes", quote: "Maybe 45 with the new team", photo: null },
          { key: "consumables", value: "The client does", source: "notes", quote: "Client buys the paper and soap", photo: null },
        ],
      }));
      await as.mutation(api.commercialReading.read, { companyId, assessmentId });
      await flush(t);
      const five = { ...BID, visitsPerWeek: 5 };
      await as.mutation(api.commercialBids.save, { companyId, draftId, siteKey: "hq", name: "Five evenings", input: five });
      stages.proposal = {
        "sales:draft": await as.query(api.sales.draft, { companyId, draftId }),
        "sales:price": await as.query(api.sales.price, { companyId, draftId }),
        "commercialBids:list": await as.query(api.commercialBids.list, { companyId, draftId, siteKey: "hq" }),
        "proposals:preview": await as.query(api.proposals.preview, { companyId, draftId }),
        "commercialReading:view": await as.query(api.commercialReading.view, { companyId, assessmentId }),
        "assessments:forDraft": await as.query(api.assessments.forDraft, { companyId, draftId }),
      };

      const { setupId, page, agreementId } = await accept(s, draftId);
      stages.client = { "proposals:publicView": page };
      // The client reads the scope with its days, and none of the company's numbers.
      expect(page.content.sites[0]).toMatchObject({ priceCents: 15_385, monthlyEstimateCents: 200_000, monthlyVisits: 13, scope: [] });
      expect(page.content.sites[0]!.matrix.map((row) => row.frequency)).toEqual(["Every visit", "Every visit", "Monday and Friday", "Wednesday", "First Friday of each month", "First Friday of each quarter", "Quoted separately"]);
      expect(JSON.stringify(page)).not.toMatch(/2400|margin|overhead|internal|scopeTasks|bidId|Priced from|Lobby doors/i);
      const agreement = await t.run((ctx) => ctx.db.get(agreementId));
      expect(JSON.stringify(agreement)).toMatch(/Clean glass \(wednesday\)/);

      const planId = await begin(s, setupId, "hq");
      expect(await refusal(begin(s, setupId, "hq"))).toMatch(/already started/);
      const days = await shifts(s, planId);
      expect(days["2027-03-29"]!.tasks).toEqual(["Empty trash", "Clean restrooms", "Dust surfaces"]);
      expect(days["2027-03-31"]!.tasks).toEqual(["Empty trash", "Clean restrooms", "Clean glass"]);
      expect(days["2027-04-02"]!.tasks).toEqual(["Empty trash", "Clean restrooms", "Dust surfaces", "Detail floors", "Extract carpet"]);
      expect(days["2027-04-09"]!.tasks).toEqual(["Empty trash", "Clean restrooms", "Dust surfaces"]);
      // Booked for the time that was priced, and longer the day the floors and carpet are due.
      expect(days["2027-03-31"]!.minutes).toBe(120);
      expect(days["2027-04-02"]!.minutes).toBe(120 + 180 / 2);

      const contract = (await as.query(api.commercialContracts.forSetup, { companyId, setupId }))!;
      expect(contract.status).toBe("active");
      expect(contract.owed.map((row) => [row.task, row.period, row.state])).toEqual([["Detail floors", "2027-04", "scheduled"], ["Extract carpet", "2027-Q2", "scheduled"]]);
      // A month on, the next visits are made: May owes the floors again, and the quarter's carpet is already settled.
      await later(s, planId, "2027-04-01T15:00:00Z");
      const may = (await shifts(s, planId))["2027-05-07"]!.tasks;
      expect(may).toContain("Detail floors");
      expect(may).not.toContain("Extract carpet");
      await settle(t);
      // The month as a calendar: the visits made, then the ones still to be made, by the same rule.
      const april = await as.query(api.commercialContracts.month, { companyId, contractId: contract._id, siteKey: "hq", month: "2027-04" });
      expect(april.days.map((day) => day.date).slice(0, 3)).toEqual(["2027-04-02", "2027-04-05", "2027-04-07"]);
      expect(april.days.every((day) => day.planned === false)).toBe(true);
      expect(april.days[0]).toMatchObject({ minutes: 210, tasks: [{ id: "trash" }, { id: "restrooms" }, { id: "dust" }, { id: "floors" }, { id: "carpet" }] });
      const july = await as.query(api.commercialContracts.month, { companyId, contractId: contract._id, siteKey: "hq", month: "2027-07" });
      expect(july.days.every((day) => day.planned && day.jobId === null)).toBe(true);
      expect(july.days.find((day) => day.date === "2027-07-02")!.tasks.map((task) => task.label)).toEqual(["Empty trash", "Clean restrooms", "Dust surfaces", "Detail floors", "Extract carpet"]);
      expect(july.days.find((day) => day.date === "2027-07-09")!.tasks.map((task) => task.label)).toEqual(["Empty trash", "Clean restrooms", "Dust surfaces"]);
      expect(await refusal(as.query(api.commercialContracts.month, { companyId, contractId: contract._id, siteKey: "hq", month: "April" }))).toBe("Choose a month.");
      const manager = (await as.query(api.commercialContracts.forSetup, { companyId, setupId }))!;
      await as.mutation(api.commercialContracts.proposeAmendment, { companyId, contractId: manager._id, siteKey: "hq", rows: SCOPE.filter((row) => !row.extra).map((row) => (row.id === "glass" ? { ...row, recurrence: { kind: "weekdays" as const, days: [5] } } : row)), effectiveFrom: "2027-04-12", reason: "The client asked for Fridays" });
      stages.contract = { "proposals:setup": await as.query(api.proposals.setup, { companyId, setupId }), "commercialContracts:forSetup": await as.query(api.commercialContracts.forSetup, { companyId, setupId }), "commercialContracts:month": april };
      const out = process.env.COMMERCIAL_SCREENS_OUT;
      if (out) writeFileSync(out, `${JSON.stringify({ recordedAt: Date.now(), draftId, setupId, ...stages }, null, 2)}\n`);
    });
  });

  it("makes nothing twice when a step runs again", async () => {
    await withLinkSecret(async () => {
      const s = await setup();
      const draftId = await draftFor(s, [{ key: "hq", propertyId: await property(s, "1 Main St"), matrix: SCOPE }]);
      const { setupId } = await accept(s, draftId);
      const planId = await begin(s, setupId, "hq");
      const count = () => s.t.run(async (ctx) => [(await ctx.db.query("serviceContracts").collect()).length, (await ctx.db.query("scopeObligations").collect()).length, (await ctx.db.query("planVisits").collect()).length, (await ctx.db.query("checklistItems").collect()).length]);
      const before = await count();
      // An interrupted worker starts over from the beginning of the plan.
      await s.t.run(async (ctx) => {
        await ctx.db.patch(planId, { generatedThrough: undefined });
        await generateVisits(ctx, (await ctx.db.get(planId))!, { kind: "system" });
      });
      expect(await count()).toEqual(before);
    });
  });

  it("keeps monthly work owed when its day is closed, until a person moves or waives it", async () => {
    await withLinkSecret(async () => {
      const s = await setup();
      const { t, as, companyId } = s;
      await t.run(async (ctx) => {
        await ctx.db.patch(companyId, { businessSettings: { hours: [1, 2, 3, 4].map((weekday) => ({ weekday, startMinute: 480, endMinute: 1_200 })) } });
      });
      const draftId = await draftFor(s, [{ key: "hq", propertyId: await property(s, "1 Main St"), matrix: SCOPE }]);
      const { setupId } = await accept(s, draftId);
      const planId = await begin(s, setupId, "hq");
      const view = async () => (await as.query(api.commercialContracts.forSetup, { companyId, setupId }))!.owed;
      const [floors, carpet] = await view();
      expect([floors!.state, carpet!.state]).toEqual(["needs_decision", "needs_decision"]);
      const days = await shifts(s, planId);
      // It never slid to another day by itself.
      expect(Object.values(days).some((day) => day.tasks.includes("Detail floors"))).toBe(false);
      await as.mutation(api.commercialContracts.decideOwed, { companyId, obligationId: floors!._id, decision: { kind: "move", jobId: days["2027-04-05"]!.jobId }, reason: "Closed Fridays" });
      await as.mutation(api.commercialContracts.decideOwed, { companyId, obligationId: carpet!._id, decision: { kind: "waive" }, reason: "Client agreed by email" });
      expect((await shifts(s, planId))["2027-04-05"]!.tasks).toContain("Detail floors");
      expect((await view()).map((row) => row.state).sort()).toEqual(["moved", "waived"]);
    });
  });

  it("applies an approved change from its date, and leaves the original and earlier visits as they were", async () => {
    await withLinkSecret(async () => {
      const s = await setup();
      const { t, as, companyId } = s;
      const manager = await addMember(t, as, companyId, "manager-c", "manager");
      const draftId = await draftFor(s, [{ key: "hq", propertyId: await property(s, "1 Main St"), matrix: SCOPE }]);
      const { setupId, agreementId } = await accept(s, draftId);
      const planId = await begin(s, setupId, "hq");
      const contract = (await as.query(api.commercialContracts.forSetup, { companyId, setupId }))!;
      const before = await shifts(s, planId);
      const signed = await t.run((ctx) => ctx.db.get(agreementId));
      const rows = SCOPE.map((row) => (row.id === "glass" ? { ...row, recurrence: { kind: "weekdays" as const, days: [5] } } : row));
      // Dropping Wednesdays would leave the glass on no visit at all.
      expect(await refusal(as.mutation(api.plans.changeFuture, { companyId, planId, effectiveFrom: "2027-04-12", cadence: { kind: "weekly", weekdays: [1, 5] }, reason: "Two evenings" }))).toMatch(/no longer come: Clean glass/);
      const change = { companyId, contractId: contract._id, siteKey: "hq", rows, effectiveFrom: "2027-04-12" };
      expect(await manager.query(api.commercialContracts.previewAmendment, change)).toMatchObject({ added: [], removed: [], changed: [{ task: "Clean glass", from: "Wednesday", to: "Friday" }] });
      const { version } = await manager.mutation(api.commercialContracts.proposeAmendment, { ...change, reason: "The client asked for Fridays" });
      expect((await shifts(s, planId))["2027-04-14"]!.tasks).toContain("Clean glass");
      expect(await refusal(manager.mutation(api.commercialContracts.decideAmendment, { companyId, contractId: contract._id, version, approve: true, clientAgreed: "Email" }))).toBeTruthy();
      expect(await refusal(as.mutation(api.commercialContracts.decideAmendment, { companyId, contractId: contract._id, version, approve: true }))).toMatch(/How the client agreed/i);
      await as.mutation(api.commercialContracts.decideAmendment, { companyId, contractId: contract._id, version, approve: true, clientAgreed: "Jo Park, by email on March 30" });
      const after = await shifts(s, planId);
      expect(after["2027-04-07"]).toEqual(before["2027-04-07"]);
      expect(after["2027-04-14"]!.tasks).toEqual(["Empty trash", "Clean restrooms"]);
      expect(after["2027-04-16"]!.tasks).toEqual(["Empty trash", "Clean restrooms", "Dust surfaces", "Clean glass"]);
      // The same visits, with the same crew: only their tasks changed.
      expect(after["2027-04-16"]!.jobId).toBe(before["2027-04-16"]!.jobId);
      await later(s, planId, "2027-04-01T15:00:00Z");
      expect((await shifts(s, planId))["2027-05-07"]!.tasks).toEqual(["Empty trash", "Clean restrooms", "Dust surfaces", "Clean glass", "Detail floors"]);
      expect(await t.run((ctx) => ctx.db.get(agreementId))).toEqual(signed);
      expect((await as.query(api.commercialContracts.forSetup, { companyId, setupId }))!.owed).toHaveLength(3);
    });
  });

  it("keeps Launch's proposals and task list, and refuses the additions on the server", async () => {
    await withLinkSecret(async () => {
      const s = await setup("essentials");
      const { as, companyId } = s;
      const propertyId = await property(s, "1 Main St");
      expect(await refusal(draftFor(s, [{ key: "hq", propertyId, matrix: SCOPE }]))).toMatch(/isn't part of the Launch plan/);
      const old: ScopeRow[] = [{ task: "Empty trash", frequency: "each_visit" }, { task: "Dust", frequency: "weekly" }];
      const draftId = await draftFor(s, [{ key: "hq", propertyId, matrix: old }]);
      expect(await refusal(as.mutation(api.commercialBids.save, { companyId, draftId, siteKey: "hq", name: "Bid", input: BID }))).toMatch(/isn't part of the Launch plan/);
      const { setupId, page } = await accept(s, draftId);
      expect(page.content.sites[0]!.matrix).toEqual([{ task: "Empty trash", frequency: "Each visit", note: null }, { task: "Dust", frequency: "Weekly", note: null }]);
      const planId = await begin(s, setupId, "hq");
      expect(await as.query(api.commercialContracts.forSetup, { companyId, setupId })).toBeNull();
      expect(Object.values(await shifts(s, planId))[0]!.tasks).toEqual(["General tidy"]);
    });
  });

  it("asks which day before a scope can be sent, and which bid fits the plan", async () => {
    const s = await setup();
    const { as, companyId } = s;
    const propertyId = await property(s, "1 Main St");
    const draftId = await draftFor(s, [{ key: "hq", propertyId, matrix: [...SCOPE.slice(0, 2), { id: "blinds", task: "Blinds", frequency: "monthly" }, { id: "sat", task: "Lot", frequency: "weekly", recurrence: { kind: "weekdays", days: [6] } }] }]);
    const { unresolved } = (await as.query(api.proposals.preview, { companyId, draftId })).content;
    expect(unresolved.join(" ")).toMatch(/say which day these are done \(Blinds\).*never comes on the day chosen for Lot/);
    const five = await as.mutation(api.commercialBids.save, { companyId, draftId, siteKey: "hq", name: "Five", input: { ...BID, visitsPerWeek: 5 } });
    expect(await refusal(as.mutation(api.commercialBids.apply, { companyId, bidId: five.bidId, revision: await revision(s, draftId), basis: "direct" }))).toMatch(/different number of visits/);
    const unknown = await as.mutation(api.commercialBids.save, { companyId, draftId, siteKey: "hq", name: "No supplies", input: { ...BID, costs: { ...BID.costs, suppliesCents: null } } });
    expect(await refusal(as.mutation(api.commercialBids.apply, { companyId, bidId: unknown.bidId, revision: await revision(s, draftId), basis: "direct" }))).toMatch(/Still to enter: Supplies/);
  });

  it("keeps bids from Office users and other companies, and a chosen price from being rewritten", async () => {
    const s = await setup();
    const { t, as, companyId } = s;
    const office = await addMember(t, as, companyId, "office-c", "office");
    const draftId = await draftFor(s, [{ key: "hq", propertyId: await property(s, "1 Main St"), matrix: SCOPE }]);
    const { bidId } = await as.mutation(api.commercialBids.save, { companyId, draftId, siteKey: "hq", name: "Bid", input: BID });
    expect(await refusal(office.query(api.commercialBids.list, { companyId, draftId, siteKey: "hq" }))).toBeTruthy();
    const other = await company(t, "owner-d", "Dune Cleaning");
    expect(await refusal(other.as.mutation(api.commercialBids.apply, { companyId: other.companyId, bidId, revision: 1, basis: "direct" }))).toBeTruthy();
    await as.mutation(api.commercialBids.apply, { companyId, bidId, revision: await revision(s, draftId), basis: "direct" });
    expect(await refusal(as.mutation(api.commercialBids.apply, { companyId, bidId, revision: await revision(s, draftId), basis: "custom", customCents: 190_000 }))).toMatch(/Say why/);
    await as.mutation(api.commercialBids.apply, { companyId, bidId, revision: await revision(s, draftId), basis: "custom", customCents: 190_000, reason: "Two-year term" });
    const { bids, appliedId } = await as.query(api.commercialBids.list, { companyId, draftId, siteKey: "hq" });
    expect(bids.map((bid) => [bid.revision, bid.decision!.monthlyCents])).toEqual([[2, 190_000], [1, 200_000]]);
    expect(appliedId).toBe(bids[0]!._id);
  });

  it("counts each serviced building once, never blocks while measuring, and holds the last place when enforced", async () => {
    await withLinkSecret(async () => {
      const s = await setup("essentials");
      const { t, companyId } = s;
      const ids: Id<"properties">[] = [];
      for (let i = 0; i < 4; i += 1) ids.push(await property(s, `${i + 1} Main St`));
      // Two proposals cover building 0. It is one site.
      const twice = await accept(s, await draftFor(s, [{ key: "a", propertyId: ids[0]! }, { key: "b", propertyId: ids[1]! }, { key: "c", propertyId: ids[2]! }, { key: "d", propertyId: ids[3]! }]));
      const again = await accept(s, await draftFor(s, [{ key: "a", propertyId: ids[0]! }]));
      await begin(s, twice.setupId, "a", "2027-03-08");
      await begin(s, again.setupId, "a", "2027-03-08");
      const usage = (at?: number) => t.run(async (ctx) => { const u = await siteUsage(ctx, (await ctx.db.get(companyId))!, at); return { active: u.active.size, planned: u.planned.size }; });
      const later = Date.parse("2027-03-10T18:00:00Z");
      expect(await usage(later)).toEqual({ active: 1, planned: 0 });
      await begin(s, twice.setupId, "b", "2027-03-08");
      await begin(s, twice.setupId, "c", "2027-04-05");
      expect(await usage(later)).toEqual({ active: 2, planned: 1 });

      // Launch's proposed allowance is 3. The one starting in April holds its place.
      process.env.COMMERCIAL_SITE_LIMITS = "enforce";
      expect(await refusal(begin(s, twice.setupId, "d"))).toMatch(/3 active commercial sites, and Launch includes 3/);
      await t.run(async (ctx) => assertSiteRoom(ctx, (await ctx.db.get(companyId))!, ids[0]!));
      delete process.env.COMMERCIAL_SITE_LIMITS;
      await begin(s, twice.setupId, "d", "2027-03-08");
      expect(await usage(later)).toEqual({ active: 3, planned: 1 });
      // A pause still counts; ended service doesn't.
      await t.run(async (ctx) => {
        const plans = await ctx.db.query("recurringPlans").collect();
        await ctx.db.patch(plans.find((plan) => plan.propertyId === ids[1])!._id, { status: "paused" });
        await ctx.db.patch(plans.find((plan) => plan.propertyId === ids[3])!._id, { endDate: "2027-03-09" });
      });
      expect(await usage(later)).toEqual({ active: 2, planned: 1 });
    });
  });

  it("books no shift on a day the building is closed, keeps its clock, and asks the plan's own cleaner first", async () => {
    await withLinkSecret(async () => {
      const s = await setup();
      const { t, as, companyId } = s;
      const propertyId = await property(s, "1 Main St");
      await t.run((ctx) => ctx.db.patch(propertyId, { timezone: "America/Denver" }));
      await as.mutation(api.commercialFacilities.save, { companyId, propertyId, revision: 0, closures: [{ from: "2027-04-02", to: "2027-04-05", reason: "Spring holiday" }] });
      const draftId = await draftFor(s, [{ key: "hq", propertyId, matrix: SCOPE }]);
      const { setupId } = await accept(s, draftId);
      const planId = await begin(s, setupId, "hq");
      const days = await shifts(s, planId);
      expect(Object.keys(days).slice(0, 3)).toEqual(["2027-03-29", "2027-03-31", "2027-04-07"]);
      const read = await t.run(async (ctx) => ({
        first: (await ctx.db.get(days["2027-03-29"]!.jobId))!,
        closed: (await ctx.db.query("planVisits").collect()).filter((row) => row.state === "exception"),
        tasks: (await ctx.db.query("tasks").collect()).filter((row) => row.key?.startsWith("plan.closed:")),
        owed: await ctx.db.query("scopeObligations").collect(),
      }));
      // 6 PM where the building is, not where the company is.
      expect(new Date(read.first.startsAt).toISOString()).toBe("2027-03-30T00:00:00.000Z");
      expect(read.closed.map((row) => [row.date, row.jobId, row.exception])).toEqual([["2027-04-02", undefined, expect.stringContaining("Spring holiday")], ["2027-04-05", undefined, expect.stringContaining("Spring holiday")]]);
      expect(read.tasks).toHaveLength(2);
      // The month's floor work fell on the closed Friday: it is owed, not lost and not moved.
      expect(read.owed.find((row) => row.taskId === "floors")).toMatchObject({ dueDate: "2027-04-02" });
      expect(read.owed.find((row) => row.taskId === "floors")!.jobId).toBeUndefined();
    });
  });

  it("carries a plan's preferred cleaner to its visits", async () => {
    await withLinkSecret(async () => {
      const s = await setup();
      const propertyId = await property(s, "1 Main St");
      const { setupId } = await accept(s, await draftFor(s, [{ key: "hq", propertyId, matrix: SCOPE }]));
      const planId = await begin(s, setupId, "hq");
      const cleanerId = await s.t.run(async (ctx) => {
        const cleaner = (await ctx.db.query("cleaners").collect())[0]!;
        const version = (await ctx.db.query("recurringPlanVersions").collect()).find((row) => row.planId === planId)!;
        await ctx.db.patch(version._id, { preferredCleanerId: cleaner._id });
        return cleaner._id;
      });
      const had = new Set(Object.keys(await shifts(s, planId)));
      await later(s, planId, "2027-04-20T12:00:00Z");
      const added = Object.entries(await shifts(s, planId)).filter(([date]) => !had.has(date));
      expect(added.length).toBeGreaterThan(0);
      for (const [, day] of added) expect((await s.t.run((ctx) => ctx.db.get(day.jobId)))!.preferredCleanerIds).toEqual([cleanerId]);
    });
  });
});
