/** @vitest-environment edge-runtime */
/**
 * Platform review (P3-009 to P3-016): pricing and quotes. The engine's limits, imported prices, the agreement's terms,
 * and the Sales agent's quotes and bookings matching what the customer accepted and what the online booking form charges.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { AREA, company, NOW, start, withLinkSecret } from "../tests/harness";
import { agentSetup, agentTestEnv, flush, PROSPECT, publish, quoteLink } from "../tests/salesHarness";
import { api } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { price as bookingPrice, quoteInputFor } from "./lib/booking/logic";
import { quoteTotal } from "./lib/sales/agentQuotes";
import { quote, sumOfLines } from "./lib/services/engine";
import { blankSpec, defaultModifiers, type Spec } from "./lib/services/spec";

function service(patch: Partial<Spec> = {}): Spec {
  return { ...blankSpec("residential"), name: "Standard clean", summary: "A tidy home.", ...patch };
}

const ADDRESS = { line1: "12 Elm St", city: "Austin", region: "TX", postalCode: AREA };

// ── The engine holds the Owner's limits ─────────────────────────────────────────────────────────────

describe("engine limits", () => {
  it("never lets a monthly package's promotion go past the service's discount limit", () => {
    const spec = service({
      pricing: { method: "recurring_package", monthlyCents: 60000, basis: "schedule", schedule: "every_7_days", includedVisits: 0, extraVisitCents: null, laborMinutesPerVisit: 120 },
      modifiers: { ...defaultModifiers(), discounts: { stacking: "best_only", maxTotalPercent: 20 }, promotions: [{ id: "launch", label: "Launch offer", discount: { kind: "percent", value: 50 }, startsOn: null, endsOn: null, approved: true }] },
    });
    // A per-visit service with the same limit holds the same promotion to 20%.
    const perVisit = quote(service({ pricing: { method: "fixed", amountCents: 60000, laborMinutes: 120 }, modifiers: spec.modifiers }), { promotionId: "launch" });
    expect(perVisit.totalCents).toBe(48000);
    // 20% of $600 is the most the Owner allows off the package: $480.
    expect(quote(spec, { promotionId: "launch" }).totalCents).toBe(48000);
  });

  it("never rounds a job below the service's minimum charge", () => {
    const spec = service({ pricing: { method: "fixed", amountCents: 6000, laborMinutes: 60 }, modifiers: { ...defaultModifiers(), minimumCents: 9400, rounding: { stepCents: 1000, mode: "nearest" } } });
    const result = quote(spec, {});
    expect(sumOfLines(result.lines)).toBe(result.totalCents);
    expect(result.totalCents).toBeGreaterThanOrEqual(9400);
  });
});

// ── Importing pricing ───────────────────────────────────────────────────────────────────────────────

describe("importing pricing", () => {
  it("keeps the price the person saw when they choose 'per sq ft' for a row whose unit was unclear", async () => {
    const t = start();
    const { as, companyId } = await company(t, "owner-a", "Alpha Cleaning");
    const created = await as.mutation(api.servicesImports.create, { companyId, kind: "text", name: "Price sheet", source: "Office cleaning - $0.12 per sf - offices, restrooms, break room" });
    const read = await as.query(api.servicesImports.get, { companyId, importId: created.importId });
    // Read as $0.12 with an unclear unit; the review screen shows "0.12" and, once "per sq ft" is chosen, "$0.12 per sq ft".
    expect(read.rows[0]).toMatchObject({ method: null, priceCents: 12, flags: ["unclear_unit"] });
    // The person picks "per sq ft" and keeps the price shown (the screen sends no price when it was not retyped).
    const { serviceId } = await as.mutation(api.servicesImports.decide, { companyId, importId: created.importId, rowId: read.rows[0].id, decision: "draft", category: "commercial", method: "per_area" });
    const draft = await t.run(async (ctx) => (await ctx.db.query("serviceDrafts").collect()).find((row) => row.serviceId === serviceId)!);
    // $0.12 per sq ft is 12,000 millicents.
    expect(draft.spec.pricing).toMatchObject({ method: "per_area", rateMillicents: 12000 });
  });
});

// ── Proposals: the agreement states what the client accepted ────────────────────────────────────────

describe("proposals", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
  });
  afterEach(() => vi.useRealTimers());

  /** A one-site office proposal at $0.10/sq ft × 5,000 sq ft = $500 a visit, weekly, invoiced monthly for the visits done; sent, accepted, and its agreement prepared. */
  async function acceptedProposal(site: Record<string, unknown> = {}) {
    const t = start();
    const { as, companyId } = await company(t, "owner-a", "Alpha Cleaning");
    const office = await publish(as, companyId, {
      ...blankSpec("commercial"),
      name: "Office cleaning",
      summary: "Nightly office cleaning.",
      included: [{ id: "trash", label: "Empty trash and recycling", section: "Every visit", requiresPhoto: false }],
      excluded: ["Window exteriors"],
      pricing: { method: "per_area", unit: "sq_ft", rateMillicents: 10_000, laborMinutesPer1000: 30, walkthroughAbove: 20_000 },
      modifiers: { ...blankSpec("commercial").modifiers, recurring: { enabled: true, options: [{ schedule: "every_7_days", discount: { kind: "percent", value: 0 } }] } },
    });
    const customerId = await as.mutation(api.customers.create, { companyId, name: "Northwind Offices", kind: "commercial", email: "ops@northwind.example" });
    const propertyId = await as.mutation(api.properties.create, { companyId, customerId, kind: "commercial", address: { line1: "1 Main St", city: "Austin", region: "TX", postalCode: "78701" } });
    const draftId = await as.mutation(api.sales.startDraft, { companyId, mode: "proposal", segment: "commercial", customerId });
    let draft = await as.query(api.sales.draft, { companyId, draftId });
    await as.mutation(api.sales.saveDraft, { companyId, draftId, revision: draft.draft.revision, body: { ...draft.draft.body, proposal: { sites: [{ key: "s1", propertyId, label: "HQ", serviceKey: office, input: { area: 5000 }, cadence: { kind: "weekly", weekdays: [2] }, ...site }], terms: { invoiceFrequency: "monthly", netDays: 15, contractTermMonths: 12 } } } });
    draft = await as.query(api.sales.draft, { companyId, draftId });
    const saved = await as.mutation(api.proposals.saveVersion, { companyId, draftId, revision: draft.draft.revision });
    const sent = await as.mutation(api.proposals.send, { companyId, proposalId: saved.proposalId, version: saved.version });
    const token = sent.url!.split("/c/proposal/")[1]!;
    const page = (await t.query(api.proposals.publicView, { token }))!;
    await t.mutation(api.proposals.respond, { token, version: page.version, hash: page.hash, kind: "accept", name: "Jo Park", authorized: true });
    const setupId = (await as.query(api.proposals.get, { companyId, proposalId: saved.proposalId })).proposal.setupId!;
    const agreementId = await as.mutation(api.proposals.prepareAgreement, { companyId, setupId });
    const agreement = await t.run(async (ctx) => (await ctx.db.query("agreementVersions").collect()).find((row) => row.agreementId === agreementId)!.markdown);
    return { page, agreement };
  }

  it("carries the initial charge the client accepted into the agreement prepared from it", async () => {
    await withLinkSecret(async () => {
      const { page, agreement } = await acceptedProposal({ initialChargeCents: 45_000, initialChargeLabel: "Initial deep clean" });
      // The client read and accepted a $450.00 initial deep clean on top of the per-visit rate.
      expect(page.content.sites[0]!.initialCharge).toEqual({ label: "Initial deep clean", cents: 45_000 });
      expect(agreement).toContain("$500.00 per visit");
      expect(agreement).toContain("$450.00");
    });
  });

  it("does not turn the proposal's monthly estimate into a fixed monthly bill in the agreement", async () => {
    await withLinkSecret(async () => {
      const { page, agreement } = await acceptedProposal();
      // The client was told visits are invoiced monthly as done, and $2,175 is an average (4 or 5 Tuesdays a month: $2,000 or $2,500).
      expect(page.content.terms.invoiceFrequency).toBe("Invoiced monthly for the visits done");
      expect(page.content.sites[0]!.monthlyEstimateCents).toBe(217_500);
      expect(agreement).not.toContain("The Company will bill $2,175.00 per month.");
    });
  });
});

// ── The Sales agent: what the customer accepts is what is booked ────────────────────────────────────

describe("sales agent: quote to booking", () => {
  let undo: () => void;
  beforeEach(() => {
    undo = agentTestEnv();
  });
  afterEach(() => undo());

  /** Publishes a new version of the seeded service, as the Owner would from the workspace. */
  async function republish(s: Awaited<ReturnType<typeof agentSetup>>, change: (spec: Spec) => Spec) {
    const serviceId = await s.t.run(async (ctx) => (await ctx.db.query("services").collect()).find((row) => row.companyId === s.companyId && row.key === s.serviceKey)!._id as Id<"services">);
    const { revision } = await s.as.mutation(api.services.editLive, { companyId: s.companyId, serviceId });
    const live = await s.t.run(async (ctx) => (await ctx.db.get((await ctx.db.get(serviceId))!.publishedVersionId!))!.spec);
    const saved = await s.as.mutation(api.services.saveDraft, { companyId: s.companyId, serviceId, expectedRevision: revision, spec: change(live), step: "review" });
    if (!saved.ok) throw new Error("draft conflict");
    await s.as.mutation(api.services.publishDraft, { companyId: s.companyId, serviceId, expectedRevision: saved.revision, reason: "Price change." });
  }

  const firstClean = (percent: number) => ({ enabled: true, price: { kind: "percent" as const, value: percent }, timePercent: percent });

  it("books each recurring visit at the per-visit price the customer accepted", async () => {
    const s = await agentSetup({ autonomous: true });
    await republish(s, (spec) => ({ ...spec, modifiers: { ...spec.modifiers, firstClean: firstClean(50), recurring: { enabled: true, options: [{ schedule: "every_14_days", discount: { kind: "percent", value: 10 } }] } } }));
    await s.text(PROSPECT.phone, `3 bedrooms and 2 bathrooms, every two weeks please. We're in ${AREA}.`);
    await flush(s.t);
    const token = quoteLink(PROSPECT.phone);
    // The Owner raises the minimum charge after the quote went out.
    await republish(s, (spec) => ({ ...spec, modifiers: { ...spec.modifiers, minimumCents: 20000 } }));
    const page = (await s.t.query(api.quotePage.view, { token }))!;
    // The page: first visit $249.75 ($185 + 50% first clean, less 10%), then $166.50 each visit.
    expect({ first: page.quote.firstCents, each: page.quote.visitCents }).toEqual({ first: 24975, each: 16650 });
    expect((await s.t.mutation(api.quotePage.accept, { token, hash: page.quote.hash!, name: "Maria Lopez", startsAt: page.times[0].startsAt, address: ADDRESS, access: "Key under the mat." })).status).toBe("accepted");
    await flush(s.t);
    const [after] = await s.opportunities();
    // Never booked at a per-visit price the customer didn't accept: as for a changed first visit, a person decides.
    const bookings = await s.t.run(async (ctx) => (await ctx.db.query("bookings").collect()).filter((row) => row.companyId === s.companyId));
    expect(bookings.filter((row) => row.priceCents !== 16650)).toEqual([]);
    expect(after.nextBy).toBe("owner");
    expect(after.nextAction).toContain("price changed");
  });

  it("books on the payment terms the customer accepted, not a deposit added afterwards", async () => {
    const s = await agentSetup({ autonomous: true });
    await s.text(PROSPECT.phone, `3 bedrooms and 2 bathrooms please. We're in ${AREA}.`);
    await flush(s.t);
    const token = quoteLink(PROSPECT.phone);
    // The Owner starts asking for a 50% deposit after this quote (no deposit: pay after the service) went out.
    await s.t.run(async (ctx) => {
      const row = (await ctx.db.get(s.companyId))!;
      await ctx.db.patch(s.companyId, { sales: { ...row.sales, booking: { agreementRequired: false, deposit: { kind: "percent", percent: 50 }, holdMinutes: 120, minimumNoticeHours: 24 } } });
    });
    const page = (await s.t.query(api.quotePage.view, { token }))!;
    expect(page.quote.depositCents).toBeNull();
    await s.t.mutation(api.quotePage.accept, { token, hash: page.quote.hash!, name: "Maria Lopez", startsAt: page.times[0].startsAt, address: ADDRESS, access: "Key under the mat." });
    await flush(s.t);
    const [after] = await s.opportunities();
    const booking = (await s.t.run(async (ctx) => ctx.db.get(after.bookingId!)))!;
    expect(booking.requirements.payment.dueNowCents).toBe(0);
  });

  it("creates the visit the customer booked when a monthly series starts on the 29th to 31st", async () => {
    const s = await agentSetup({ autonomous: true });
    await republish(s, (spec) => ({ ...spec, modifiers: { ...spec.modifiers, firstClean: firstClean(50), recurring: { enabled: true, options: [{ schedule: "once_per_month", discount: { kind: "percent", value: 5 } }] } } }));
    // Saturday March 27, 2027: the first Tuesday the page offers is March 30.
    vi.setSystemTime(Date.UTC(2027, 2, 27, 15, 0));
    await s.text(PROSPECT.phone, `3 bedrooms and 2 bathrooms, once a month please. We're in ${AREA}.`);
    await flush(s.t);
    const token = quoteLink(PROSPECT.phone);
    const page = (await s.t.query(api.quotePage.view, { token }))!;
    const slot = page.times[0];
    expect(new Date(slot.startsAt).toISOString().slice(0, 10)).toBe("2027-03-30");
    await s.t.mutation(api.quotePage.accept, { token, hash: page.quote.hash!, name: "Maria Lopez", startsAt: slot.startsAt, address: ADDRESS, access: "Key under the mat." });
    await flush(s.t);
    const [after] = await s.opportunities();
    const booking = (await s.t.run(async (ctx) => ctx.db.get(after.bookingId!)))!;
    expect(booking).toMatchObject({ status: "confirmed", handoff: { state: "done" }, slot: { startsAt: slot.startsAt } });
    const jobs = await s.t.run(async (ctx) => (await ctx.db.query("jobs").collect()).filter((job) => job.companyId === s.companyId && job.status !== "cancelled"));
    // The visit the customer chose, and was told is booked, exists at the first visit's price.
    expect(jobs.find((job) => job.startsAt === slot.startsAt)?.priceCents).toBe(page.quote.firstCents);
  });

  it("quotes a new customer's one-time clean at the price the company's online booking form charges for it", async () => {
    const s = await agentSetup({ autonomous: true });
    // As in the "Standard clean" template: a 25% first-clean reset.
    await republish(s, (spec) => ({ ...spec, modifiers: { ...spec.modifiers, firstClean: firstClean(25) } }));
    await s.text(PROSPECT.phone, `3 bedrooms and 2 bathrooms please. We're in ${AREA}.`);
    await flush(s.t);
    const [row] = await s.opportunities();
    const sent = await s.t.run(async (ctx) => (await ctx.db.get(row.quoteId!))!);
    expect(sent.kind).toBe("one_time");
    const spec = await s.t.run(async (ctx) => (await ctx.db.get(sent.visit.versionId))!.spec);
    // The same home, service and new customer, priced by the online booking form's own code.
    const online = bookingPrice(spec, quoteInputFor(spec, { home: { bedrooms: 3, bathrooms: 2 }, selection: { serviceKey: s.serviceKey, addOns: [], answers: {} }, postalCode: AREA }), { taxRateBps: 0, taxable: false, policy: null });
    expect(quoteTotal(sent)).toBe(online.quote.totalCents);
  });
});
