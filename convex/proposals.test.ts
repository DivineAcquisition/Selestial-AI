import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { addMember, company, NOW, readyCleaner, refusal, start, withLinkSecret, type T } from "../tests/harness";
import { homeSpec, publish } from "../tests/salesHarness";
import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { linkToken } from "./lib/sales/links";
import { blankSpec, type Spec } from "./lib/services/spec";

type As = Awaited<ReturnType<typeof company>>["as"];
const settle = (t: T) => t.finishAllScheduledFunctions(vi.runAllTimers);
const DAY = 86_400_000;

/** Commercial cleaning by area: $0.10 a square foot, 30 labor-minutes per 1,000, walkthrough above 20,000. */
function officeSpec(patch: Partial<Spec> = {}): Spec {
  return {
    ...blankSpec("commercial"),
    name: "Office cleaning",
    summary: "Nightly office cleaning.",
    included: [{ id: "trash", label: "Empty trash and recycling", section: "Every visit", requiresPhoto: false }],
    excluded: ["Window exteriors"],
    pricing: { method: "per_area", unit: "sq_ft", rateMillicents: 10_000, laborMinutesPer1000: 30, walkthroughAbove: 20_000 },
    modifiers: { ...blankSpec("commercial").modifiers, recurring: { enabled: true, options: [{ schedule: "every_7_days", discount: { kind: "percent", value: 0 } }] } },
    ...patch,
  };
}

function turnoverSpec(): Spec {
  return {
    ...blankSpec("short_term_rental"),
    name: "Turnover",
    summary: "Clean and reset between stays.",
    visitWord: "turnover",
    included: [{ id: "beds", label: "Make the beds", section: "Bedrooms", requiresPhoto: true }],
    excluded: [],
    pricing: { method: "per_unit", unitWord: "turnover", unitCents: 0, baseCents: 9500, minimumUnits: 0, laborMinutesPerUnit: 0, baseLaborMinutes: 120 },
  };
}

async function setup() {
  const t = start();
  const owner = await company(t, "owner-a", "Alpha Cleaning");
  const office = await publish(owner.as, owner.companyId, officeSpec());
  const turnover = await publish(owner.as, owner.companyId, turnoverSpec());
  const home = await publish(owner.as, owner.companyId, homeSpec());
  await readyCleaner(owner.as, owner.companyId, "Ana");
  await readyCleaner(owner.as, owner.companyId, "Bo");
  return { t, ...owner, keys: { office, turnover, home } };
}

async function client(as: As, companyId: Id<"companies">, segment: "commercial" | "office" | "str", sites: { line1: string }[]) {
  const customerId = await as.mutation(api.customers.create, { companyId, name: "Northwind Offices", kind: segment === "str" ? "short_term_rental" : "commercial", email: "ops@northwind.example" });
  const propertyIds: Id<"properties">[] = [];
  for (const site of sites) propertyIds.push(await as.mutation(api.properties.create, { companyId, customerId, kind: segment === "str" ? "short_term_rental" : "commercial", address: { line1: site.line1, city: "Austin", region: "TX", postalCode: "78701" } }));
  const draftId = await as.mutation(api.sales.startDraft, { companyId, mode: "proposal", segment, customerId });
  return { customerId, propertyIds, draftId };
}

async function saveBody(as: As, companyId: Id<"companies">, draftId: Id<"salesDrafts">, proposal: Record<string, unknown>) {
  const draft = await as.query(api.sales.draft, { companyId, draftId });
  return as.mutation(api.sales.saveDraft, { companyId, draftId, revision: draft.draft.revision, body: { ...draft.draft.body, proposal } });
}

describe("proposals", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
  });
  afterEach(() => vi.useRealTimers());

  it("takes a new business through a walkthrough, an approved custom rate, acceptance and the first service", async () => {
    await withLinkSecret(async () => {
      const { t, as, companyId, keys } = await setup();
      const manager = await addMember(t, as, companyId, "manager-1", "manager");
      const { propertyIds, draftId } = await client(as, companyId, "commercial", [{ line1: "1 Main St" }]);
      await saveBody(manager, companyId, draftId, { sites: [{ key: "s1", propertyId: propertyIds[0], label: "Main office", serviceKey: keys.office, input: {}, cadence: { kind: "weekly", weekdays: [1, 3, 5] }, assessment: "needed" }], terms: { invoiceFrequency: "monthly", netDays: 15, contractTermMonths: 12, expiresInDays: 14 } });
      // The area is unknown, so the rate is unresolved, never $0.
      let preview = await manager.query(api.proposals.preview, { companyId, draftId });
      expect(preview.content.sites[0]!.priceCents).toBeNull();
      expect(preview.content.unresolved.join(" ")).toMatch(/walkthrough not completed/);

      const assessmentId = await manager.mutation(api.assessments.request, { companyId, draftId, siteKey: "s1", scheduledAt: NOW + DAY, siteContact: { name: "Lee", phone: "512-555-0111" } });
      const [walk] = await manager.query(api.assessments.forDraft, { companyId, draftId });
      expect(walk!.required.map((f) => f.key)).toContain("area");
      // The assessor records from their phone through the link.
      const row = await t.run((ctx) => ctx.db.get(assessmentId));
      const token = (await linkToken("assess", row!.publicId))!;
      expect(await refusal(t.mutation(api.assessments.linkRecord, { token, findings: { notes: "Two floors" }, finish: true, name: "Sam" }))).toMatch(/Still to record/);
      await t.mutation(api.assessments.linkRecord, { token, findings: { area: 12_000, notes: "Two floors, badge entry" }, finish: true, name: "Sam" });
      let draft = await manager.query(api.sales.draft, { companyId, draftId });
      // The walkthrough is done, so nobody is still told to go to it.
      expect(await t.run(async (ctx) => (await ctx.db.query("tasks").collect()).filter((row) => row.key === `assessment:${assessmentId}`).map((row) => [row.status, row.outcome]))).toEqual([["done", "The findings were recorded by Sam (assessor link)."]]);
      await manager.mutation(api.assessments.applyToSite, { companyId, assessmentId, revision: draft.draft.revision });
      preview = await manager.query(api.proposals.preview, { companyId, draftId });
      // 12,000 sq ft × $0.10 = $1,200 per visit; three visits a week ≈ 13.04 a month.
      expect(preview.content.sites[0]!.priceCents).toBe(120_000);
      expect(preview.content.sites[0]!.monthlyVisits).toBeCloseTo(13.04, 1);

      // A custom rate from a Manager waits for the Owner's approval of this exact version.
      draft = await manager.query(api.sales.draft, { companyId, draftId });
      const body = draft.draft.body as { proposal: { sites: Record<string, unknown>[] } };
      await saveBody(manager, companyId, draftId, { ...body.proposal, sites: [{ ...body.proposal.sites[0], customRateCents: 110_000, customReason: "Three-year relationship" }] });
      draft = await manager.query(api.sales.draft, { companyId, draftId });
      const saved = await manager.mutation(api.proposals.saveVersion, { companyId, draftId, revision: draft.draft.revision });
      expect(saved.waitingForApproval).toBe(true);
      expect(await refusal(manager.mutation(api.proposals.send, { companyId, proposalId: saved.proposalId, version: saved.version }))).toMatch(/waiting for the Owner/);
      const approval = await t.run((ctx) => ctx.db.query("approvals").withIndex("by_company_status_decideBy", (q) => q.eq("companyId", companyId).eq("status", "pending")).first());
      expect(await refusal(manager.mutation(api.approvals.decide, { companyId, approvalId: approval!._id, decision: "approved" }))).toMatch(/Only the Owner/);
      await as.mutation(api.approvals.decide, { companyId, approvalId: approval!._id, decision: "approved" });
      const sent = await manager.mutation(api.proposals.send, { companyId, proposalId: saved.proposalId, version: saved.version });
      expect(sent.url).toMatch(/\/c\/proposal\//);

      // The client's page shows no internal notes, reference prices or reasons.
      const ptoken = sent.url!.split("/c/proposal/")[1]!;
      const page = (await t.query(api.proposals.publicView, { token: ptoken }))!;
      const json = JSON.stringify(page);
      expect(json).not.toMatch(/badge entry|Three-year|referenceCents|customReason|internal/);
      expect(page.content.sites[0]!.priceCents).toBe(110_000);

      // Accepting needs authority; accepting twice records once.
      expect(await refusal(t.mutation(api.proposals.respond, { token: ptoken, version: page.version, hash: page.hash, kind: "accept", name: "Jo Park", authorized: false }))).toMatch(/authorized/);
      await t.mutation(api.proposals.respond, { token: ptoken, version: page.version, hash: page.hash, kind: "accept", name: "Jo Park", title: "Office manager", authorized: true });
      expect((await t.mutation(api.proposals.respond, { token: ptoken, version: page.version, hash: page.hash, kind: "accept", name: "Jo Park", authorized: true })).already).toBe(true);
      const accepted = await as.query(api.proposals.get, { companyId, proposalId: saved.proposalId });
      expect(accepted.proposal.status).toBe("accepted");
      expect(accepted.responses.filter((r) => r.kind === "accept")).toHaveLength(1);

      // Service setup: nothing is scheduled until the agreement is signed, billing set and access confirmed.
      const setupId = accepted.proposal.setupId!;
      expect(await refusal(as.mutation(api.proposals.activateSite, { companyId, setupId, siteKey: "s1", startDate: "2027-03-08", arrivalMinute: 18 * 60 }))).toMatch(/agreement/);
      const agreementId = await as.mutation(api.proposals.prepareAgreement, { companyId, setupId });
      await t.run((ctx) => ctx.db.patch(agreementId, { workflow: "signed" }));
      await as.mutation(api.proposals.markStep, { companyId, setupId, step: "billing", done: true });
      await as.mutation(api.proposals.markStep, { companyId, setupId, step: "access", siteKey: "s1", done: true });
      const planId = await as.mutation(api.proposals.activateSite, { companyId, setupId, siteKey: "s1", startDate: "2027-03-08", arrivalMinute: 18 * 60 });
      await settle(t);
      const plan = await as.query(api.plans.get, { companyId, planId });
      expect(plan.upcoming[0]!.job?.priceCents).toBe(110_000);
      expect(plan.upcoming.slice(0, 3).map((v) => v.date)).toEqual(["2027-03-08", "2027-03-10", "2027-03-12"]);
    });
  });

  it("emails the client again when the same version is sent again, and once for one click", async () => {
    await withLinkSecret(async () => {
      const { t, as, companyId, keys } = await setup();
      const { propertyIds, draftId } = await client(as, companyId, "commercial", [{ line1: "1 Main St" }]);
      await saveBody(as, companyId, draftId, { sites: [{ key: "s1", propertyId: propertyIds[0], label: "HQ", serviceKey: keys.office, input: { area: 5000 }, cadence: { kind: "weekly", weekdays: [2] } }], terms: { invoiceFrequency: "monthly", expiresInDays: 7 } });
      const draft = await as.query(api.sales.draft, { companyId, draftId });
      const { proposalId, version } = await as.mutation(api.proposals.saveVersion, { companyId, draftId, revision: draft.draft.revision });
      const send = (clientKey: string) => as.mutation(api.proposals.send, { companyId, proposalId, version, clientKey });
      const emails = () => t.run(async (ctx) => (await ctx.db.query("messages").collect()).filter((row) => row.purpose === "proposal_sent").length);
      await send("click-1");
      await send("click-1");
      expect(await emails()).toBe(1);
      // It expired. Sending it again opens it again, so the client has to hear about it.
      vi.setSystemTime(NOW + 8 * DAY);
      await send("click-2");
      expect((await as.query(api.proposals.get, { companyId, proposalId })).proposal.status).toBe("sent");
      expect(await emails()).toBe(2);
    });
  });

  it("refuses answers to an older version, and expired proposals", async () => {
    await withLinkSecret(async () => {
      const { t, as, companyId, keys } = await setup();
      const { propertyIds, draftId } = await client(as, companyId, "commercial", [{ line1: "1 Main St" }]);
      await saveBody(as, companyId, draftId, { sites: [{ key: "s1", propertyId: propertyIds[0], label: "HQ", serviceKey: keys.office, input: { area: 5000 }, cadence: { kind: "weekly", weekdays: [2] } }], terms: { invoiceFrequency: "monthly", expiresInDays: 7 } });
      let draft = await as.query(api.sales.draft, { companyId, draftId });
      const v1 = await as.mutation(api.proposals.saveVersion, { companyId, draftId, revision: draft.draft.revision });
      const sent = await as.mutation(api.proposals.send, { companyId, proposalId: v1.proposalId, version: v1.version });
      const token = sent.url!.split("/c/proposal/")[1]!;
      const first = (await t.query(api.proposals.publicView, { token }))!;
      await t.mutation(api.proposals.respond, { token, version: first.version, hash: first.hash, kind: "changes", name: "Jo", authorized: false, note: "Can you do Thursdays?" });
      await saveBody(as, companyId, draftId, { ...(draft.draft.body as { proposal: object }).proposal, sites: [{ key: "s1", propertyId: propertyIds[0], label: "HQ", serviceKey: keys.office, input: { area: 5000 }, cadence: { kind: "weekly", weekdays: [4] } }] });
      draft = await as.query(api.sales.draft, { companyId, draftId });
      const v2 = await as.mutation(api.proposals.saveVersion, { companyId, draftId, revision: draft.draft.revision });
      expect(v2.version).toBe(2);
      await as.mutation(api.proposals.send, { companyId, proposalId: v1.proposalId, version: 2 });
      expect(await refusal(t.mutation(api.proposals.respond, { token, version: 1, hash: first.hash, kind: "accept", name: "Jo", authorized: true }))).toMatch(/newer version/);
      vi.setSystemTime(NOW + 8 * DAY);
      const second = (await t.query(api.proposals.publicView, { token }))!;
      expect(second.status).toBe("expired");
      expect(await refusal(t.mutation(api.proposals.respond, { token, version: 2, hash: second.hash, kind: "accept", name: "Jo", authorized: true }))).toMatch(/expired/);
    });
  });

  it("starts each office site on its own, and holds back a site that isn't ready", async () => {
    await withLinkSecret(async () => {
      const { t, as, companyId, keys } = await setup();
      const { propertyIds, draftId } = await client(as, companyId, "office", [{ line1: "1 Main St" }, { line1: "9 Side St" }]);
      const site = (key: string, i: number) => ({ key, propertyId: propertyIds[i], label: `Floor ${i + 1}`, serviceKey: keys.office, input: { area: 4000 }, cadence: { kind: "weekly", weekdays: [1] }, details: { workstations: 40, restrooms: 2, afterHoursAccess: "Badge 4411" }, matrix: [{ task: "Vacuum carpets", frequency: "each_visit" }, { task: "Wipe blinds", frequency: "monthly" }] });
      await saveBody(as, companyId, draftId, { sites: [site("a", 0), site("b", 1)], terms: { invoiceFrequency: "monthly", startTogether: false } });
      const draft = await as.query(api.sales.draft, { companyId, draftId });
      const saved = await as.mutation(api.proposals.saveVersion, { companyId, draftId, revision: draft.draft.revision });
      const sent = await as.mutation(api.proposals.send, { companyId, proposalId: saved.proposalId, version: saved.version });
      const token = sent.url!.split("/c/proposal/")[1]!;
      const page = (await t.query(api.proposals.publicView, { token }))!;
      expect(page.content.sites[0]!.matrix.map((m) => m.frequency)).toEqual(["Each visit", "Monthly"]);
      expect(JSON.stringify(page)).not.toMatch(/Badge 4411/);
      await t.mutation(api.proposals.respond, { token, version: page.version, hash: page.hash, kind: "accept", name: "Jo", authorized: true, signer: { name: "Pat Lee", email: "pat@northwind.example", title: "COO" } });
      const setupId = (await as.query(api.proposals.get, { companyId, proposalId: saved.proposalId })).proposal.setupId!;
      const agreementId = await as.mutation(api.proposals.prepareAgreement, { companyId, setupId });
      const agreement = await t.run((ctx) => ctx.db.get(agreementId));
      // The named signer signs; the contract party is still the client.
      expect(agreement!.parties.some((p) => p.name === "Pat Lee" && p.signer)).toBe(true);
      await t.run((ctx) => ctx.db.patch(agreementId, { workflow: "signed" }));
      await as.mutation(api.proposals.markStep, { companyId, setupId, step: "billing", done: true });
      await as.mutation(api.proposals.markStep, { companyId, setupId, step: "access", siteKey: "a", done: true });
      await as.mutation(api.proposals.activateSite, { companyId, setupId, siteKey: "a", startDate: "2027-03-08", arrivalMinute: 19 * 60 });
      expect(await refusal(as.mutation(api.proposals.activateSite, { companyId, setupId, siteKey: "b", startDate: "2027-03-08", arrivalMinute: 19 * 60 }))).toMatch(/Access/);
      const view = await as.query(api.proposals.setup, { companyId, setupId });
      expect(view.sites.find((s) => s.key === "a")?.plan).not.toBeNull();
      expect(view.sites.find((s) => s.key === "b")?.ready).toBe(false);
    });
  });

  it("accepts a standing STR rate without booking turnovers, then books one from a real stay", async () => {
    await withLinkSecret(async () => {
      const { t, as, companyId, keys } = await setup();
      const { propertyIds, draftId } = await client(as, companyId, "str", [{ line1: "5 Lake Rd" }]);
      await saveBody(as, companyId, draftId, { sites: [{ key: "h1", propertyId: propertyIds[0], label: "Lake house", serviceKey: keys.turnover, input: {}, perTurnover: true, initialChargeCents: 25_000, details: { beds: 4, laundry: "On site" } }], terms: { invoiceFrequency: "monthly", rushTerms: "Same-day turnovers by request, when a crew is free." } });
      const draft = await as.query(api.sales.draft, { companyId, draftId });
      const saved = await as.mutation(api.proposals.saveVersion, { companyId, draftId, revision: draft.draft.revision });
      const preview = await as.query(api.proposals.preview, { companyId, draftId });
      // Variable volume: no monthly total is promised.
      expect(preview.content.totals.fixedMonthlyEstimateCents).toBeNull();
      expect(preview.content.totals.anyVariable).toBe(true);
      expect(preview.content.totals.initialCents).toBe(25_000);
      const sent = await as.mutation(api.proposals.send, { companyId, proposalId: saved.proposalId, version: saved.version });
      const token = sent.url!.split("/c/proposal/")[1]!;
      const page = (await t.query(api.proposals.publicView, { token }))!;
      await t.mutation(api.proposals.respond, { token, version: page.version, hash: page.hash, kind: "accept", name: "Host", authorized: true });
      const setupId = (await as.query(api.proposals.get, { companyId, proposalId: saved.proposalId })).proposal.setupId!;
      const jobsBefore = await t.run((ctx) => ctx.db.query("jobs").collect());
      expect(jobsBefore).toHaveLength(0);
      const agreementId = await as.mutation(api.proposals.prepareAgreement, { companyId, setupId });
      await t.run((ctx) => ctx.db.patch(agreementId, { workflow: "signed" }));
      await as.mutation(api.proposals.markStep, { companyId, setupId, step: "billing", done: true });
      await as.mutation(api.proposals.markStep, { companyId, setupId, step: "access", siteKey: "h1", done: true });
      expect(await refusal(as.mutation(api.proposals.activateSite, { companyId, setupId, siteKey: "h1", startDate: "2027-03-08", arrivalMinute: 11 * 60 }))).toMatch(/one at a time/);
      const jobId = await as.mutation(api.proposals.scheduleTurnover, { companyId, setupId, siteKey: "h1", date: "2027-03-02", startMinute: 11 * 60, deadlineMinute: 16 * 60 });
      const job = await t.run((ctx) => ctx.db.get(jobId));
      expect(job?.priceCents).toBe(9500);
      expect(job?.hardDeadlineAt).toBeDefined();
      // The one-time charge the host agreed to is drafted when service starts, and never again.
      const next = { companyId, setupId, siteKey: "h1", date: "2027-03-09", startMinute: 11 * 60 };
      const booked = await as.mutation(api.proposals.scheduleTurnover, next);
      // Pressed twice, or sent again after a lost answer: the same clean, not a second crew and a second charge.
      expect(await as.mutation(api.proposals.scheduleTurnover, next)).toBe(booked);
      expect(await t.run((ctx) => ctx.db.query("jobs").collect())).toHaveLength(2);
      // Cancelled since, it can be booked again.
      await t.run((ctx) => ctx.db.patch(booked, { status: "cancelled" }));
      expect(await as.mutation(api.proposals.scheduleTurnover, next)).not.toBe(booked);
      const drafts = await t.run((ctx) => ctx.db.query("invoices").collect());
      expect(drafts.map((invoice) => [invoice.status, invoice.lines[0]!.description, invoice.totals.totalCents])).toEqual([["draft", "Initial deep clean and setup · Lake house", 25_000]]);
    });
  });

  it("starts service at the option the client accepted, never at the main plan's rate", async () => {
    await withLinkSecret(async () => {
      const { t, as, companyId, keys } = await setup();
      const premium = await publish(as, companyId, officeSpec({ name: "Premium office cleaning", pricing: { method: "per_area", unit: "sq_ft", rateMillicents: 20_000, laborMinutesPer1000: 30, walkthroughAbove: 20_000 } }));
      const { propertyIds, draftId } = await client(as, companyId, "commercial", [{ line1: "9 Option Way" }]);
      await saveBody(as, companyId, draftId, {
        sites: [{ key: "s1", propertyId: propertyIds[0], label: "HQ", serviceKey: keys.office, input: { area: 10_000 }, cadence: { kind: "weekly", weekdays: [2] } }],
        options: [{ id: "b", label: "Option B", siteServiceKeys: { s1: premium } }],
        terms: { invoiceFrequency: "per_visit" },
      });
      const draft = await as.query(api.sales.draft, { companyId, draftId });
      const saved = await as.mutation(api.proposals.saveVersion, { companyId, draftId, revision: draft.draft.revision });
      const sent = await as.mutation(api.proposals.send, { companyId, proposalId: saved.proposalId, version: saved.version });
      const token = sent.url!.split("/c/proposal/")[1]!;
      const page = (await t.query(api.proposals.publicView, { token }))!;
      expect(page.content.sites[0]!.priceCents).toBe(100_000);
      expect(page.content.options[0]!.sites[0]).toEqual({ key: "s1", serviceName: "Premium office cleaning", priceCents: 200_000 });
      await t.mutation(api.proposals.respond, { token, version: page.version, hash: page.hash, kind: "accept", optionId: "b", name: "Jo Park", authorized: true });
      const setupId = (await as.query(api.proposals.get, { companyId, proposalId: saved.proposalId })).proposal.setupId!;

      // The setup and the agreement show what was accepted.
      let view = await as.query(api.proposals.setup, { companyId, setupId });
      expect(view.acceptedOption).toBe("Option B");
      expect(view.sites[0]).toMatchObject({ priceCents: 200_000, serviceName: "Premium office cleaning" });
      const agreementId = await as.mutation(api.proposals.prepareAgreement, { companyId, setupId });
      const agreement = await t.run((ctx) => ctx.db.get(agreementId));
      expect(JSON.stringify(agreement)).toMatch(/Premium office cleaning/);
      expect(JSON.stringify(agreement)).not.toMatch(/100000/);
      await t.run((ctx) => ctx.db.patch(agreementId, { workflow: "signed" }));
      await as.mutation(api.proposals.markStep, { companyId, setupId, step: "billing", done: true });
      await as.mutation(api.proposals.markStep, { companyId, setupId, step: "access", siteKey: "s1", done: true });

      // A version saved before options carried their service details can't be resolved: activation stops and says why.
      const version = await t.run((ctx) => ctx.db.query("proposalVersions").withIndex("by_proposal_version", (q) => q.eq("proposalId", saved.proposalId).eq("version", saved.version)).unique());
      const content = version!.content as { options: { sites: Record<string, unknown>[] }[] };
      await t.run((ctx) => ctx.db.patch(version!._id, { content: { ...content, options: content.options.map((o) => ({ ...o, sites: o.sites.map(({ internal: _internal, ...site }) => site) })) } }));
      expect(await refusal(as.mutation(api.proposals.activateSite, { companyId, setupId, siteKey: "s1", startDate: "2027-03-09", arrivalMinute: 18 * 60 }))).toMatch(/accepted "Option B".*\$2,000/);
      view = await as.query(api.proposals.setup, { companyId, setupId });
      expect(view.sites[0]!.ready).toBe(false);
      expect(await t.run((ctx) => ctx.db.query("recurringPlans").collect())).toHaveLength(0);
      await t.run((ctx) => ctx.db.patch(version!._id, { content }));

      const planId = await as.mutation(api.proposals.activateSite, { companyId, setupId, siteKey: "s1", startDate: "2027-03-09", arrivalMinute: 18 * 60 });
      await settle(t);
      const plan = await as.query(api.plans.get, { companyId, planId });
      expect(plan.upcoming[0]!.job?.priceCents).toBe(200_000);
      const job = await t.run((ctx) => ctx.db.query("jobs").first());
      expect(job?.serviceSnapshot?.name).toBe("Premium office cleaning");
    });
  });

  it("bills a monthly plan's visits once, picks up a visit completed late, and sweeps every plan", async () => {
    await withLinkSecret(async () => {
      const { t, as, companyId, keys } = await setup();
      const { propertyIds, draftId } = await client(as, companyId, "office", [{ line1: "1 Main St" }, { line1: "9 Side St" }]);
      const site = (key: string, i: number) => ({ key, propertyId: propertyIds[i], label: `Floor ${i + 1}`, serviceKey: keys.office, input: { area: 4000 }, cadence: { kind: "weekly", weekdays: [2] } });
      await saveBody(as, companyId, draftId, { sites: [site("a", 0), site("b", 1)], terms: { invoiceFrequency: "monthly", startTogether: false } });
      const draft = await as.query(api.sales.draft, { companyId, draftId });
      const saved = await as.mutation(api.proposals.saveVersion, { companyId, draftId, revision: draft.draft.revision });
      const sent = await as.mutation(api.proposals.send, { companyId, proposalId: saved.proposalId, version: saved.version });
      const token = sent.url!.split("/c/proposal/")[1]!;
      const page = (await t.query(api.proposals.publicView, { token }))!;
      await t.mutation(api.proposals.respond, { token, version: page.version, hash: page.hash, kind: "accept", name: "Jo", authorized: true });
      const setupId = (await as.query(api.proposals.get, { companyId, proposalId: saved.proposalId })).proposal.setupId!;
      const agreementId = await as.mutation(api.proposals.prepareAgreement, { companyId, setupId });
      await t.run((ctx) => ctx.db.patch(agreementId, { workflow: "signed" }));
      await as.mutation(api.proposals.markStep, { companyId, setupId, step: "billing", done: true });
      const planIds: Id<"recurringPlans">[] = [];
      for (const key of ["a", "b"]) {
        await as.mutation(api.proposals.markStep, { companyId, setupId, step: "access", siteKey: key, done: true });
        planIds.push(await as.mutation(api.proposals.activateSite, { companyId, setupId, siteKey: key, startDate: "2027-03-08", arrivalMinute: 19 * 60 }));
      }
      await settle(t);
      const planId = planIds[0]!;
      const visits = await t.run((ctx) => ctx.db.query("planVisits").withIndex("by_plan_date", (q) => q.eq("planId", planId)).collect());
      const march = visits.filter((v) => v.date.startsWith("2027-03")).sort((x, y) => x.date.localeCompare(y.date));
      expect(march.map((v) => v.date)).toEqual(["2027-03-09", "2027-03-16", "2027-03-23", "2027-03-30"]);
      const complete = (i: number) => t.run((ctx) => ctx.db.patch(march[i]!.jobId!, { status: "completed" }));
      const invoices = () => t.run(async (ctx) => (await ctx.db.query("invoices").collect()).filter((invoice) => invoice.monthly?.planId === planId));
      await complete(0);
      await complete(1);

      // April: one sweep reaches both plans, a page at a time.
      vi.setSystemTime(Date.UTC(2027, 3, 2, 12, 0));
      expect(await t.mutation(internal.plans.sweep, { pageSize: 1 })).toEqual({ plans: 1, more: true });
      await settle(t);
      const plans = await t.run((ctx) => Promise.all(planIds.map((id) => ctx.db.get(id))));
      expect(plans.map((plan) => plan!.billedThrough)).toEqual(["2027-03", "2027-03"]);
      let drafts = await invoices();
      expect(drafts).toHaveLength(1);
      expect(drafts[0]).toMatchObject({ status: "draft", monthly: { planId, month: "2027-03" } });
      expect(drafts[0]!.lines).toHaveLength(2);
      expect(drafts[0]!.coveredJobIds).toEqual([march[0]!.jobId, march[1]!.jobId]);

      // A visit on the monthly invoice is not offered again, and asking for its invoice opens the monthly one.
      const overview = await as.query(api.finance.overview, { companyId, period: "this_month" });
      expect(overview.findings.find((f) => f.id === "uninvoiced")).toBeUndefined();
      expect(await as.mutation(api.finance.createInvoice, { companyId, jobId: march[0]!.jobId! })).toEqual({ invoiceId: drafts[0]!._id, existing: true });

      // Marked complete after the month was drafted: it joins the draft, and a second sweep adds nothing twice.
      await complete(2);
      await t.mutation(internal.plans.sweep, {});
      await settle(t);
      await t.mutation(internal.plans.sweep, {});
      await settle(t);
      drafts = await invoices();
      expect(drafts).toHaveLength(1);
      expect(drafts[0]!.lines).toHaveLength(3);
      expect(drafts[0]!.revision).toBe(1);
      expect(drafts[0]!.totals.totalCents).toBe(3 * 40_000);

      // Once the month's invoice is issued, a still-later visit gets a draft of its own for the same month.
      await as.mutation(api.finance.issueInvoice, { companyId, invoiceId: drafts[0]!._id, revision: 1, dueDate: null });
      await complete(3);
      await t.mutation(internal.plans.sweep, {});
      await settle(t);
      drafts = await invoices();
      expect(drafts.map((invoice) => [invoice.status, invoice.lines.length])).toEqual([["open", 3], ["draft", 1]]);
      expect(drafts[1]!.coveredJobIds).toEqual([march[3]!.jobId]);

      // A draft the Owner discards is not made again; its visit shows as not invoiced instead.
      const preview = await as.query(api.finance.voidPreview, { companyId, invoiceId: drafts[1]!._id });
      await as.mutation(api.finance.voidInvoice, { companyId, invoiceId: drafts[1]!._id, reason: "Billing this one by hand", bindsTo: preview.bindsTo });
      await t.mutation(internal.plans.sweep, {});
      await settle(t);
      expect(await invoices()).toHaveLength(2);
      const after = await as.query(api.finance.overview, { companyId, period: "this_month" });
      expect(after.findings.find((f) => f.id === "uninvoiced")?.records).toHaveLength(1);
    });
  });

  it("covers a repeat client's next proposal in a line they signed for, and starts a new agreement for a new line", async () => {
    await withLinkSecret(async () => {
      const { t, as, companyId, keys } = await setup();
      const { customerId, propertyIds, draftId } = await client(as, companyId, "str", [{ line1: "5 Lake Rd" }]);
      const accept = async (draft: Id<"salesDrafts">, proposal: Record<string, unknown>) => {
        await saveBody(as, companyId, draft, proposal);
        const row = await as.query(api.sales.draft, { companyId, draftId: draft });
        const saved = await as.mutation(api.proposals.saveVersion, { companyId, draftId: draft, revision: row.draft.revision });
        const sent = await as.mutation(api.proposals.send, { companyId, proposalId: saved.proposalId, version: saved.version });
        const token = sent.url!.split("/c/proposal/")[1]!;
        const page = (await t.query(api.proposals.publicView, { token }))!;
        await t.mutation(api.proposals.respond, { token, version: page.version, hash: page.hash, kind: "accept", name: "Host", authorized: true });
        const setupId = (await as.query(api.proposals.get, { companyId, proposalId: saved.proposalId })).proposal.setupId!;
        return (await t.run((ctx) => ctx.db.get(setupId)))!;
      };
      const turnover = (line1Index: number) => ({ sites: [{ key: "h1", propertyId: propertyIds[line1Index], label: "Lake house", serviceKey: keys.turnover, input: {}, perTurnover: true, details: { beds: 4, laundry: "On site" } }], terms: { invoiceFrequency: "monthly" } });

      // First sale: the setup waits for its own agreement, which the client signs.
      const first = await accept(draftId, turnover(0));
      expect(first.agreementId).toBeUndefined();
      const agreementId = await as.mutation(api.proposals.prepareAgreement, { companyId, setupId: first._id });
      await t.run(async (ctx) => {
        const agreement = (await ctx.db.get(agreementId))!;
        const version = (await ctx.db.query("agreementVersions").withIndex("by_company_agreement_version", (q) => q.eq("companyId", companyId).eq("agreementId", agreementId).eq("version", agreement.currentVersion)).unique())!;
        const member = (await ctx.db.query("members").first())!;
        await ctx.db.insert("agreementSignatureRequests", { companyId, agreementId, version: version.version, hash: version.hash, provider: "selestial", status: "completed", signers: [{ role: "customer", name: "Host", email: "ops@northwind.example", order: 1, status: "signed", signedAt: Date.now() }], expiresAt: Date.now() + DAY, sentBy: member._id, createdAt: Date.now(), completedAt: Date.now(), reminders: 0 });
        await ctx.db.patch(agreementId, { workflow: "signed", signedVersion: version.version, provenance: "provider_signed" });
      });

      // Another short-term rental sale for the same client: covered by the signed agreement.
      const again = await as.mutation(api.sales.startDraft, { companyId, mode: "proposal", segment: "str", customerId });
      const second = await accept(again, turnover(0));
      expect(second).toMatchObject({ agreementId, agreement: "done" });

      // Commercial is a new line: it starts without an agreement and prepares its own.
      const officeId = await as.mutation(api.properties.create, { companyId, customerId, kind: "commercial", address: { line1: "1 Main St", city: "Austin", region: "TX", postalCode: "78701" } });
      const commercial = await as.mutation(api.sales.startDraft, { companyId, mode: "proposal", segment: "commercial", customerId });
      const third = await accept(commercial, { sites: [{ key: "s1", propertyId: officeId, label: "HQ", serviceKey: keys.office, input: { area: 1000 }, cadence: { kind: "weekly", weekdays: [2] } }], terms: { invoiceFrequency: "monthly" } });
      expect(third.agreementId).toBeUndefined();
      expect(await as.mutation(api.proposals.prepareAgreement, { companyId, setupId: third._id })).not.toBe(agreementId);
    });
  });

  it("keeps proposals to their company", async () => {
    const { t, as, companyId, keys } = await setup();
    const { propertyIds, draftId } = await client(as, companyId, "commercial", [{ line1: "1 Main St" }]);
    await saveBody(as, companyId, draftId, { sites: [{ key: "s1", propertyId: propertyIds[0], label: "HQ", serviceKey: keys.office, input: { area: 1000 }, cadence: { kind: "weekly", weekdays: [2] } }], terms: { invoiceFrequency: "monthly" } });
    const draft = await as.query(api.sales.draft, { companyId, draftId });
    const saved = await as.mutation(api.proposals.saveVersion, { companyId, draftId, revision: draft.draft.revision });
    const other = await company(t, "owner-b", "Beta Cleaning");
    expect(await refusal(other.as.query(api.proposals.get, { companyId: other.companyId, proposalId: saved.proposalId }))).toMatch(/not found/i);
    expect(await refusal(other.as.mutation(api.proposals.send, { companyId: other.companyId, proposalId: saved.proposalId, version: 1 }))).toMatch(/not found/i);
  });
});
