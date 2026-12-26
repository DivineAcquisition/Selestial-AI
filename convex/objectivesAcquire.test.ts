/**
 * @vitest-environment edge-runtime
 *
 * Objectives phase 5: acquisition. Marketing's objective counts bookings that came through a launched campaign's own
 * link, each once, keeping ready, live and booked apart; Marketing never launches. Prospector's objective counts
 * each business's first walkthrough after its handoff to Sales, once, and never starts while Prospector's own
 * outreach gate is closed. Nothing here calls a model, sends, publishes or spends.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { dispatchCleaner, NOW, type T } from "../tests/harness";
import { homeSpec, publish } from "../tests/salesHarness";
import { setup } from "../tests/objectivesHarness";
import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { stagesOf } from "./lib/objectives/marketing";
import { outreachGate } from "./lib/objectives/prospector";

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;
const settle = (t: T) => t.finishAllScheduledFunctions(vi.runAllTimers);

describe("Acquisition objectives: the rules", () => {
  it("keeps ready and live campaigns apart, and neither is a booking", () => {
    const campaign = (state: "draft" | "approved" | "launched" | "ended", launched = false) => ({ state, name: state, archivedAt: undefined, launch: launched ? { at: 1, by: "m" as Id<"members">, version: 1, externalAdSetIds: [], externalAdIds: [] } : undefined });
    expect(stagesOf([campaign("draft"), campaign("approved"), campaign("approved"), campaign("launched", true), campaign("ended", true)])).toEqual({ ready: 2, live: 1, readyNames: ["approved", "approved"] });
  });

  it("opens Prospector's outreach only through its own gate", () => {
    const ready = { status: "active" as const, confirmedAt: 1, firstEmailApprovedAt: 2, senderName: "Harbor Cleaning", postalAddress: "1 Main St", outreachPausedUntil: undefined };
    expect(outreachGate(ready, NOW)).toBeNull();
    expect(outreachGate(null, NOW)).toMatch(/Finish Prospector's setup/);
    expect(outreachGate({ ...ready, firstEmailApprovedAt: undefined }, NOW)).toMatch(/Approve one of Prospector's first emails/);
    expect(outreachGate({ ...ready, postalAddress: undefined }, NOW)).toMatch(/postal address/);
    expect(outreachGate({ ...ready, outreachPausedUntil: NOW + DAY }, NOW)).toMatch(/paused/);
  });
});

describe("Acquisition objectives: end to end", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
    // Prospector's runtime is released per deployment; this one has it.
    process.env.AGENT_RUNTIME_PROSPECTOR = "on";
  });
  afterEach(() => {
    vi.useRealTimers();
    delete process.env.AGENT_RUNTIME_PROSPECTOR;
  });

  type S = Awaited<ReturnType<typeof setup>>;

  async function place(s: S, name: string) {
    const customerId = await s.as.mutation(api.customers.create, { companyId: s.companyId, name, kind: "home", email: `${name.split(" ")[0].toLowerCase()}@example.com` });
    const propertyId = await s.as.mutation(api.properties.create, { companyId: s.companyId, customerId, kind: "home", address: { line1: "12 Elm St", city: "Austin", region: "TX", postalCode: "78701" } });
    return { customerId, propertyId };
  }

  async function campaign(s: S, name: string, state: "approved" | "launched") {
    const memberId = await s.t.run(async (ctx) => (await ctx.db.query("members").withIndex("by_company", (q) => q.eq("companyId", s.companyId)).first())!._id);
    return s.t.run((ctx) =>
      ctx.db.insert("marketingCampaigns", {
        companyId: s.companyId,
        name,
        trackingCode: `code-${name.toLowerCase().replace(/\W+/g, "-")}`,
        state,
        platform: { status: state === "launched" ? "active" : "not_launched", source: "none" },
        ...(state === "launched" ? { launch: { at: NOW - DAY, by: memberId, version: 1, externalAdSetIds: [], externalAdIds: [] } } : {}),
        createdAt: NOW - 2 * DAY,
        updatedAt: NOW - DAY,
      } as never),
    ) as Promise<Id<"marketingCampaigns">>;
  }

  /** A confirmed booking made the way the office makes one, whose inquiry carried a campaign's code. */
  async function bookedThrough(s: S, key: string, date: string, campaignId: Id<"marketingCampaigns">, customerId: Id<"customers">, propertyId: Id<"properties">, at: number) {
    const draftId = await s.as.mutation(api.sales.startDraft, { companyId: s.companyId, mode: "booking", customerId, propertyId, bookingKind: "one_time" });
    const { revision } = await s.as.mutation(api.sales.saveDraft, { companyId: s.companyId, draftId, revision: 0, body: { service: { key, input: { bedrooms: 3, bathrooms: 2 } }, schedule: { date, arrivalMinute: 9 * 60, windowMinutes: 60 }, payment: { policy: "after_service" } } });
    const { bookingId } = await s.as.mutation(api.bookings.request, { companyId: s.companyId, draftId, revision, sendLinks: false });
    await s.as.mutation(api.bookings.confirmNow, { companyId: s.companyId, bookingId });
    await settle(s.t);
    return s.t.run(async (ctx) => {
      const jobId = (await ctx.db.get(bookingId))!.jobId;
      const opportunityId = await ctx.db.insert("salesOpportunities", { companyId: s.companyId, title: "Inquiry", segment: "residential", customerId, stage: "won", followUps: "on", bookingId, createdAt: at, updatedAt: at } as never);
      await ctx.db.insert("marketingTouches", { companyId: s.companyId, campaignId, kind: "inquiry", recordId: opportunityId, at });
      return { jobId, bookingId, opportunityId };
    });
  }

  it("Marketing: counts bookings through a launched campaign's link once, keeps ready and live apart, and never launches", async () => {
    const s = await setup({ plan: "operate" });
    const key = await publish(s.as, s.companyId, homeSpec());
    await dispatchCleaner(s.as, s.companyId, "Ana", { shareBps: null });
    await dispatchCleaner(s.as, s.companyId, "Bo", { shareBps: null });
    const ready = await campaign(s, "Spring deep clean", "approved");
    const request = { kind: "marketing.campaign_bookings" as const, target: 3, deadline: { kind: "days" as const, days: 30 } };
    const preview = await s.as.query(api.objectives.preview, { companyId: s.companyId, request });
    expect(preview).toMatchObject({ ok: true, card: { canStart: true, lead: "marketing", title: "Get 3 bookings from your campaigns", facts: [{ value: 1 }, { value: 0 }, { value: 0 }] } });
    if (!preview.ok) throw new Error("no plan");
    // Marketing prepares; launching and spending stay with people.
    // Approved work may be published or set up paused (under Agent Controls); spending is never a plan step.
    expect(preview.card.steps[0].allowedActions).toEqual(expect.arrayContaining(["marketing.publish_post", "marketing.create_paused_campaign"]));
    expect(preview.card.steps[0].allowedActions.some((action) => /activate|resume|adjust_budget/.test(action))).toBe(false);

    const { objectiveId } = await s.as.mutation(api.objectives.saveDraft, { companyId: s.companyId, request, requestKey: "mkt-1" });
    await s.as.mutation(api.objectives.start, { companyId: s.companyId, objectiveId, revision: 1 });
    await settle(s.t);
    // Nothing is live: the one ready campaign is the Owner's to launch, and Marketing isn't woken to wait on it.
    let view = await s.as.query(api.objectives.detail, { companyId: s.companyId, objectiveId });
    expect(view.blocker?.words).toMatch(/ready for you to launch/);
    expect(view.stages).toEqual([
      { label: "Ready for you to launch", value: 1 },
      { label: "Live", value: 0 },
      { label: "Booked", value: 0 },
    ]);
    void ready;

    // The Owner launched one. A booking came through its link after the start, and an inquiry that hasn't booked.
    const live = await campaign(s, "Move-out cleans", "launched");
    const dana = await place(s, "Dana Whitfield");
    const eli = await place(s, "Eli Moreno");
    vi.setSystemTime(NOW + DAY);
    const first = await bookedThrough(s, key, "2027-03-09", live, dana.customerId, dana.propertyId, NOW + HOUR);
    await s.t.run(async (ctx) => {
      const opportunityId = await ctx.db.insert("salesOpportunities", { companyId: s.companyId, title: "Inquiry", segment: "residential", customerId: eli.customerId, stage: "quoting", followUps: "on", createdAt: NOW + 2 * HOUR, updatedAt: NOW + 2 * HOUR } as never);
      await ctx.db.insert("marketingTouches", { companyId: s.companyId, campaignId: live, kind: "inquiry", recordId: opportunityId, at: NOW + 2 * HOUR });
    });
    // The same booking touched a second time (a second inquiry): still one.
    await s.t.run(async (ctx) => {
      const opportunityId = await ctx.db.insert("salesOpportunities", { companyId: s.companyId, title: "Again", segment: "residential", customerId: dana.customerId, stage: "won", followUps: "on", bookingId: first.bookingId, createdAt: NOW + 3 * HOUR, updatedAt: NOW + 3 * HOUR } as never);
      await ctx.db.insert("marketingTouches", { companyId: s.companyId, campaignId: live, kind: "inquiry", recordId: opportunityId, at: NOW + 3 * HOUR });
    });
    await s.t.mutation(internal.objectives.evaluateNow, { objectiveId, reason: "test" });
    view = await s.as.query(api.objectives.detail, { companyId: s.companyId, objectiveId });
    expect(view.actual).toBe(1);
    expect(view.blocker).toBeNull();
    expect(view.evidence.filter((row) => row.role === "counted")).toHaveLength(1);
    expect(view.evidence[0]).toMatchObject({ words: 'Booked through "Move-out cleans".', via: "Campaign: Move-out cleans" });
    expect(view.stages).toEqual([
      { label: "Ready for you to launch", value: 1 },
      { label: "Live", value: 1 },
      { label: "Booked", value: 1 },
    ]);
    const runs = (await s.t.run((ctx) => ctx.db.query("agentRuns").collect())).filter((run) => run.objective?.objectiveId === objectiveId);
    expect(runs).toHaveLength(1);
    expect(runs[0]).toMatchObject({ agent: "marketing" });

    // The visit is cancelled: it stops counting and says why.
    await s.t.run((ctx) => ctx.db.patch(first.jobId!, { status: "cancelled" }));
    await s.t.mutation(internal.objectives.evaluateNow, { objectiveId, reason: "test" });
    view = await s.as.query(api.objectives.detail, { companyId: s.companyId, objectiveId });
    expect(view.actual).toBe(0);
    expect(view.evidence[0]).toMatchObject({ role: "excluded", words: expect.stringMatching(/then cancelled: no longer counts/), correction: { words: expect.stringMatching(/cancelled/) } });
  });

  it("Prospector: won't start until its own outreach gate is open, then counts each business's first walkthrough once", async () => {
    const s = await setup({ plan: "operate" });
    const request = { kind: "prospector.walkthroughs" as const, target: 2, deadline: { kind: "days" as const, days: 45 } };
    const closed = await s.as.query(api.objectives.preview, { companyId: s.companyId, request });
    expect(closed).toMatchObject({ ok: true, card: { canStart: false, needs: expect.arrayContaining([expect.objectContaining({ kind: "setup", href: "/app/agents/prospector/strategy" })]) } });

    const memberId = await s.t.run(async (ctx) => (await ctx.db.query("members").withIndex("by_company", (q) => q.eq("companyId", s.companyId)).first())!._id);
    await s.t.run((ctx) =>
      ctx.db.insert("prospectorSettings", {
        companyId: s.companyId,
        status: "active",
        mode: "focused",
        targets: ["office"],
        customSegments: [],
        roles: [],
        serviceIds: [],
        claims: [],
        excludedPostalCodes: [],
        limits: { monthlyCreditCap: 500, firstBatch: 25, dailyNew: 10, dailyNewAfterRamp: 20, followUps: 2, followUpDays: [3, 7], coolDownDays: 90, sendStartHour: 9, sendEndHour: 16 },
        senderName: "Harbor Cleaning",
        postalAddress: "1 Main St, Austin TX",
        sources: { hunter: false, apollo: false, dataAxle: false },
        prefilled: [],
        confirmedAt: NOW - DAY,
        confirmedBy: memberId,
        firstEmailApprovedAt: NOW - DAY,
        firstEmailApprovedBy: memberId,
        createdAt: NOW - 2 * DAY,
        updatedAt: NOW - DAY,
      } as never),
    );
    const open = await s.as.query(api.objectives.preview, { companyId: s.companyId, request });
    expect(open).toMatchObject({ ok: true, card: { canStart: true, lead: "prospector", title: "Book 2 walkthroughs with new commercial accounts" } });
    if (!open.ok) throw new Error("no plan");
    expect(open.card.facts.find((fact) => fact.label.startsWith("Monthly credit limit"))?.value).toBe(500);

    const { objectiveId } = await s.as.mutation(api.objectives.saveDraft, { companyId: s.companyId, request, requestKey: "pro-1" });
    await s.as.mutation(api.objectives.start, { companyId: s.companyId, objectiveId, revision: 1 });
    await settle(s.t);

    /** A business Prospector found and handed to Sales, with its opportunity. */
    const handed = async (name: string) => {
      const { customerId, propertyId } = await place(s, name);
      const organizationId = await s.t.run(async (ctx) => {
        const opportunityId = await ctx.db.insert("salesOpportunities", { companyId: s.companyId, title: name, segment: "commercial", customerId, stage: "qualifying", followUps: "on", createdAt: NOW, updatedAt: NOW } as never);
        return ctx.db.insert("prospectorOrganizations", { companyId: s.companyId, name, nameKey: name.toLowerCase(), kind: "business", stage: "handed_off", owner: "sales", opportunityId, source: { kind: "upload", at: NOW - DAY }, handedOffAt: NOW + HOUR, createdAt: NOW - DAY, updatedAt: NOW + HOUR } as never);
      });
      return { customerId, propertyId, organizationId };
    };
    const walkthrough = (at: { customerId: Id<"customers">; propertyId: Id<"properties"> }, status: "requested" | "scheduled", createdAt: number) =>
      s.t.run((ctx) => ctx.db.insert("assessments", { companyId: s.companyId, customerId: at.customerId, propertyId: at.propertyId, status, ...(status === "scheduled" ? { scheduledAt: createdAt + 2 * DAY } : {}), durationMinutes: 60, requiredFindings: [], photos: [], createdBy: memberId, createdAt, updatedAt: createdAt } as never) as Promise<Id<"assessments">>);
    const acme = await handed("Acme Dental");
    const birch = await handed("Birch Offices");
    vi.setSystemTime(NOW + DAY);
    const acmeFirst = await walkthrough(acme, "scheduled", NOW + 2 * HOUR);
    // A second walkthrough for the same business: still one business.
    await walkthrough(acme, "scheduled", NOW + 5 * HOUR);
    // A request without a time isn't a walkthrough.
    await walkthrough(birch, "requested", NOW + 3 * HOUR);
    await s.t.mutation(internal.objectives.evaluateNow, { objectiveId, reason: "test" });
    let view = await s.as.query(api.objectives.detail, { companyId: s.companyId, objectiveId });
    expect(view.actual).toBe(1);
    expect(view.evidence.filter((row) => row.active && row.role === "counted")).toHaveLength(1);
    expect(view.evidence[0]).toMatchObject({ words: "Acme Dental: walkthrough booked.", source: { table: "assessments" } });
    expect(view.stages).toEqual([
      { label: "Handed to Sales", value: 2 },
      { label: "Walkthroughs booked", value: 1 },
    ]);

    // Outreach paused in Prospector: the objective says so and doesn't wake Prospector to send.
    await s.t.run(async (ctx) => {
      const row = (await ctx.db.query("prospectorSettings").withIndex("by_company", (q) => q.eq("companyId", s.companyId)).first())!;
      await ctx.db.patch(row._id, { outreachPausedUntil: NOW + 5 * DAY });
    });
    await s.t.mutation(internal.objectives.evaluateNow, { objectiveId, reason: "test" });
    view = await s.as.query(api.objectives.detail, { companyId: s.companyId, objectiveId });
    expect(view.blocker?.words).toMatch(/paused/);
    void acmeFirst;
  });
});
