/**
 * The two pipelines over the real backend (convex/pipeline.ts, lib/sales/board.ts): a commercial deal stands where its
 * walkthrough, proposal, agreement and set-up put it, a home where its quote and booking do, and a person's hand moves
 * only what no live record decides, without saying anything a customer workflow could act on.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { company, NOW, refusal, start, withLinkSecret } from "../tests/harness";
import { publish } from "../tests/salesHarness";
import { api } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import { blankSpec } from "./lib/services/spec";

const DAY = 86_400_000;

async function setup(limits = false) {
  const t = start(limits);
  const owner = await company(t, "owner-a", "Alpha Cleaning");
  const { as, companyId } = owner;
  const board = async (id: Id<"salesOpportunities">) => (await as.query(api.pipeline.list, { companyId })).opportunities.find((row) => row._id === id)!;
  const move = (opportunityId: Id<"salesOpportunities">, place: Parameters<typeof as.mutation<typeof api.pipeline.update>>[1]["place"], closedReason?: string) => as.mutation(api.pipeline.update, { companyId, opportunityId, place, ...(closedReason ? { closedReason } : {}) });
  const stored = (id: Id<"salesOpportunities">) => t.run((ctx) => ctx.db.get(id));
  return { t, ...owner, board, move, stored };
}

describe("the pipelines people see", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
  });
  afterEach(() => vi.useRealTimers());

  it("keep a deal under way however many others came and went since, under Convex's limits", async () => {
    const { t, as, companyId, board } = await setup(true);
    const waiting = await as.mutation(api.pipeline.create, { companyId, title: "Northwind Offices, 3 floors", segment: "office" });
    /** Deals like that one, each with a client and a workspace of its own, changed after it. */
    const more = async (count: number, stage: "new" | "lost") => {
      for (let from = 0; from < count; from += 100)
        await t.run(async (ctx) => {
          const like = Object.fromEntries(Object.entries((await ctx.db.get(waiting))!).filter(([name]) => name !== "_id" && name !== "_creationTime")) as Omit<Doc<"salesOpportunities">, "_id" | "_creationTime">;
          for (let i = from; i < Math.min(from + 100, count); i += 1) {
            const at = NOW + (i + 1) * 1000;
            const customerId = await ctx.db.insert("customers", { companyId, name: `Client ${stage} ${i}`, kind: "home", status: "active", createdAt: at });
            const opportunityId = await ctx.db.insert("salesOpportunities", { ...like, title: `Deal ${i}`, customerId, stage, createdAt: at, updatedAt: at });
            await ctx.db.insert("salesDrafts", { companyId, mode: "booking", segment: "residential", bookingKind: "one_time", opportunityId, customerId, body: {}, revision: 1, status: "open", createdAt: at, updatedAt: at });
          }
        });
    };
    await more(320, "lost");
    expect(await board(waiting)).toMatchObject({ place: "new", title: "Northwind Offices, 3 floors" });
    await more(499, "new");
    const full = await as.query(api.pipeline.list, { companyId });
    expect(full.opportunities).toHaveLength(500 + 300);
    expect(full.more).toBeNull();
    expect(full.opportunities.at(-1)!._id).toBe(waiting);
    // One more than the board holds: it says so instead of leaving one out in silence.
    await as.mutation(api.pipeline.create, { companyId, title: "One more", segment: "office" });
    expect((await as.query(api.pipeline.list, { companyId })).more).toBe(500);
  }, 60_000);

  it("take an office from a question to its first shift, each stage from what happened", async () => {
    await withLinkSecret(async () => {
      const { t, as, companyId, board, move } = await setup();
      const office = await publish(as, companyId, { ...blankSpec("commercial"), name: "Office cleaning", summary: "Nightly office cleaning.", included: [{ id: "trash", label: "Empty trash", section: "Every visit", requiresPhoto: false }], pricing: { method: "per_area", unit: "sq_ft", rateMillicents: 10_000, laborMinutesPer1000: 30, walkthroughAbove: 20_000 }, modifiers: { ...blankSpec("commercial").modifiers, recurring: { enabled: true, options: [{ schedule: "every_7_days", discount: { kind: "percent", value: 0 } }] } } });
      const customerId = await as.mutation(api.customers.create, { companyId, name: "Northwind Offices", kind: "commercial", email: "ops@northwind.example" });
      const propertyId = await as.mutation(api.properties.create, { companyId, customerId, kind: "commercial", address: { line1: "1 Main St", city: "Austin", region: "TX", postalCode: "78701" } });
      const id = await as.mutation(api.pipeline.create, { companyId, title: "Northwind Offices, 3 floors", segment: "office", customerId });
      expect(await board(id)).toMatchObject({ place: "new", held: null, byHand: false });
      await move(id, "details");
      expect((await board(id)).place).toBe("details");

      const draftId = await as.mutation(api.sales.startDraft, { companyId, mode: "proposal", segment: "office", customerId, opportunityId: id });
      const save = async (site: Record<string, unknown>) => {
        const { draft } = await as.query(api.sales.draft, { companyId, draftId });
        await as.mutation(api.sales.saveDraft, { companyId, draftId, revision: draft.revision, body: { ...draft.body, proposal: { sites: [{ key: "s1", propertyId, label: "Main office", serviceKey: office, input: {}, cadence: { kind: "weekly", weekdays: [1, 3, 5] }, assessment: "needed", ...site }], terms: { invoiceFrequency: "monthly", netDays: 30, contractTerm: "12 months", startTogether: false, expiryDays: 30 } } } });
      };
      await save({});
      const assessmentId = await as.mutation(api.assessments.request, { companyId, draftId, siteKey: "s1", scheduledAt: NOW + DAY });
      expect(await board(id)).toMatchObject({ place: "walkthrough", walkthroughAt: NOW + DAY });
      await as.mutation(api.assessments.record, { companyId, assessmentId, findings: { area: 12_000, notes: "Two floors" }, finish: true });
      expect(await board(id)).toMatchObject({ place: "ready", walkthroughAt: null });

      const { draft } = await as.query(api.sales.draft, { companyId, draftId });
      await as.mutation(api.assessments.applyToSite, { companyId, assessmentId, revision: draft.revision });
      const send = async () => {
        const now = await as.query(api.sales.draft, { companyId, draftId });
        const saved = await as.mutation(api.proposals.saveVersion, { companyId, draftId, revision: now.draft.revision });
        const sent = await as.mutation(api.proposals.send, { companyId, proposalId: saved.proposalId, version: saved.version });
        const token = sent.url!.split("/c/proposal/")[1]!;
        return { proposalId: saved.proposalId, token, page: (await t.query(api.proposals.publicView, { token }))! };
      };
      // Withdrawn before they answer: it goes back to the bid, says so, and a person may move it again.
      const early = await send();
      await as.mutation(api.proposals.withdraw, { companyId, proposalId: early.proposalId, reason: "Wrong floor count" });
      expect(await board(id)).toMatchObject({ place: "ready", held: null, milestoneWords: "Proposal withdrawn" });
      const first = await send();
      expect((await board(id)).place).toBe("sent");
      // The client holds it: nobody's hand says otherwise, though it can still be lost.
      expect(await refusal(move(id, "details"))).toContain("follows their answer");
      await t.mutation(api.proposals.respond, { token: first.token, version: first.page.version, hash: first.page.hash, kind: "changes", name: "Jo Park", note: "Two nights, not three", authorized: true });
      expect(await board(id)).toMatchObject({ place: "changes", held: expect.stringContaining("new version") });

      const second = await send();
      expect((await board(id)).place).toBe("sent");
      await t.mutation(api.proposals.respond, { token: second.token, version: second.page.version, hash: second.page.hash, kind: "accept", name: "Jo Park", title: "Office manager", authorized: true });
      expect(await board(id)).toMatchObject({ place: "agreement", stage: "quoting", stillNeeded: [] });

      const setupId = (await as.query(api.proposals.get, { companyId, proposalId: second.proposalId })).proposal.setupId!;
      const agreementId = await as.mutation(api.proposals.prepareAgreement, { companyId, setupId });
      expect((await board(id)).place).toBe("agreement");
      await t.run((ctx) => ctx.db.patch(agreementId, { workflow: "signed" }));
      expect(await board(id)).toMatchObject({ place: "startup", milestoneWords: "Agreement signed", stillNeeded: ["billing", "access", "a first day"] });
      await as.mutation(api.proposals.markStep, { companyId, setupId, step: "billing", done: true });
      await as.mutation(api.proposals.markStep, { companyId, setupId, step: "access", siteKey: "s1", done: true });
      expect((await board(id)).stillNeeded).toEqual(["a first day"]);
      await as.mutation(api.proposals.activateSite, { companyId, setupId, siteKey: "s1", startDate: "2027-03-08", arrivalMinute: 18 * 60 });
      expect(await board(id)).toMatchObject({ place: "won", stage: "won", held: null });
    });
  });

  it("let a person move a deal worked on paper, and never record that a quote or proposal went out", async () => {
    const { as, companyId, board, move, stored } = await setup();
    const office = await as.mutation(api.pipeline.create, { companyId, title: "Tower Five lobby", segment: "commercial" });
    for (const [place, stage] of [["walkthrough", "qualifying"], ["ready", "quoting"], ["sent", "quoting"], ["changes", "quoting"], ["agreement", "quoting"], ["startup", "quoting"], ["details", "qualifying"], ["new", "new"]] as const) {
      await move(office, place);
      expect(await board(office), place).toMatchObject({ place, stage });
      expect((await stored(office))!.milestone, place).toBeUndefined();
    }
    // Asking for where it already is changes nothing.
    await move(office, "walkthrough");
    const before = await stored(office);
    await move(office, "walkthrough");
    expect(await stored(office)).toMatchObject({ stage: before!.stage, placed: before!.placed });
    // The older way of moving, by its stored stage, still works and wins over an earlier hand.
    await as.mutation(api.pipeline.update, { companyId, opportunityId: office, stage: "quoting" });
    expect((await board(office)).place).toBe("ready");
    expect(await refusal(move(office, "lost"))).toContain("why the deal was lost");
    await move(office, "lost", "Kept their vendor");
    expect(await board(office)).toMatchObject({ place: "lost", stage: "lost", followUps: "stopped" });

    const home = await as.mutation(api.pipeline.create, { companyId, title: "Whitfield home", segment: "residential" });
    expect(await refusal(move(home, "walkthrough"))).toContain("no such stage");
    await move(home, "won");
    expect(await board(home)).toMatchObject({ place: "won", followUps: "stopped" });
  });

  it("keep another company's deals and walkthroughs out", async () => {
    const { t, as, companyId } = await setup();
    const id = await as.mutation(api.pipeline.create, { companyId, title: "Tower Five lobby", segment: "commercial" });
    const other = await company(t, "owner-b", "Beta Cleaning");
    expect((await other.as.query(api.pipeline.list, { companyId: other.companyId })).opportunities).toEqual([]);
    expect(await refusal(other.as.mutation(api.pipeline.update, { companyId: other.companyId, opportunityId: id, place: "won" }))).toBeTruthy();
  });
});
