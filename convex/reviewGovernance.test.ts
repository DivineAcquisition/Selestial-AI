/** @vitest-environment edge-runtime */
/**
 * Platform review (P3-047 to P3-049, P4-068 to P4-070, P5-010): agent governance and the work queue. A payment link
 * waits for the Owner's price decision, phone codes stop after five wrong guesses, an Owner-only Quality case stays
 * out of Office's queue, approval reminders reach every approval due, an expired approval lets a proposal or booking
 * ask again, and a held approval email isn't sent to someone who no longer decides it. Each test failed before its
 * repair. Mock providers only.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { dispatchTestEnv, flush, setup as dispatchSetup } from "../tests/dispatchHarness";
import { addMember, company, dispatchCleaner, NOW, person, start, staffWith, type T } from "../tests/harness";
import { qualitySetup } from "../tests/qualityHarness";
import { homeSpec, publish } from "../tests/salesHarness";
import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { requestApproval } from "./lib/approvalQueue";
import { mockNotices as mockEmails } from "./lib/messaging/email";
import { mockOutbox } from "./lib/messaging/provider";
import { blankSpec, type Spec } from "./lib/services/spec";

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const SECRET = "test-only-secret-for-action-links-0123456789";

/** What a call answered: its result, or the words it was refused with. */
async function outcome(run: Promise<unknown>): Promise<string> {
  try {
    return `done: ${JSON.stringify(await run)}`;
  } catch (error) {
    const data = (error as { data?: { message?: unknown } }).data;
    return typeof data?.message === "string" ? data.message : error instanceof Error ? error.message : String(error);
  }
}

// ── Phone confirmation codes ────────────────────────────────────────────────────────────────────

describe("phone confirmation codes", () => {
  const CODES_FROM = "+18885550100";
  const NOTICES_FROM = "+18885550101";
  let undo = () => {};
  beforeEach(() => {
    undo = dispatchTestEnv();
    process.env.PLATFORM_SMS_CODES_FROM = CODES_FROM;
    process.env.PLATFORM_SMS_CODES_PROFILE_ID = "profile-codes";
    process.env.PLATFORM_SMS_NOTICES_FROM = NOTICES_FROM;
    process.env.PLATFORM_SMS_NOTICES_PROFILE_ID = "profile-notices";
  });
  afterEach(() => {
    undo();
    for (const name of ["PLATFORM_SMS_CODES_FROM", "PLATFORM_SMS_CODES_PROFILE_ID", "PLATFORM_SMS_NOTICES_FROM", "PLATFORM_SMS_NOTICES_PROFILE_ID"]) delete process.env[name];
  });

  // Before the repair: each wrong code's try is counted and then undone by the error thrown in the same mutation
  // (convex/staffAlerts.ts confirmPhone), so the count stays 0 and the right code is still accepted after any
  // number of wrong guesses. The staff alert phone can be confirmed by guessing.
  it("stops accepting a staff alert phone code after five wrong guesses", async () => {
    const s = await dispatchSetup(["Lena"]);
    const identity = person("staff-ops");
    await staffWith(s.t, identity, []);
    const staff = s.t.withIdentity(identity);
    const phone = "+15125550188";
    await staff.mutation(api.staffAlerts.startPhone, { phone });
    await flush(s.t);
    const code = /(\d{6})/.exec(mockOutbox.find((row) => row.to === phone)!.body)![1];
    const wrong = code === "000000" ? "111111" : "000000";
    for (let i = 0; i < 5; i += 1) expect(await outcome(staff.mutation(api.staffAlerts.confirmPhone, { code: wrong }))).toMatch(/isn't right/);
    const attempts = await s.t.run(async (ctx) => (await ctx.db.query("staff").collect()).find((row) => row.userId === identity.subject)!.alertPhoneCheck?.attempts);
    expect(attempts).toBe(5);
    expect(await outcome(staff.mutation(api.staffAlerts.confirmPhone, { code }))).toMatch(/Too many wrong codes/);
  });

  // Before the repair: the same undone count in convex/myPhone.ts confirm: a member's notification phone can be confirmed
  // by guessing, however many wrong codes came first.
  it("stops accepting a member's notification phone code after five wrong guesses", async () => {
    const s = await dispatchSetup(["Lena"]);
    const phone = "+15125550166";
    await s.as.mutation(api.myPhone.start, { phone });
    await flush(s.t);
    const code = /(\d{6})/.exec(mockOutbox.find((row) => row.from === CODES_FROM && row.to === phone)!.body)![1];
    const wrong = code === "000000" ? "111111" : "000000";
    for (let i = 0; i < 5; i += 1) expect(await outcome(s.as.mutation(api.myPhone.confirm, { code: wrong }))).toMatch(/isn't right/);
    const attempts = await s.t.run(async (ctx) => (await ctx.db.query("userPhones").collect())[0]?.check?.attempts);
    expect(attempts).toBe(5);
    expect(await outcome(s.as.mutation(api.myPhone.confirm, { code }))).toMatch(/Too many wrong codes/);
  });
});

// ── Approval notices ────────────────────────────────────────────────────────────────────────────

describe("approval notices", () => {
  // Wednesday Nov 18 2026, 11:00 AM in Chicago.
  const DAYTIME = Date.UTC(2026, 10, 18, 17, 0);
  // Thursday Nov 19 2026, 2:00 AM in Chicago: non-critical notices wait for 7:00.
  const NIGHT = Date.UTC(2026, 10, 19, 8, 0);
  const settle = (t: T) => t.finishAllScheduledFunctions(vi.runAllTimers);

  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(DAYTIME);
    process.env.ACTION_LINK_SECRET = SECRET;
    process.env.EMAIL_PROVIDER = "mock";
    process.env.APP_ORIGIN = "https://app.selestial.test";
    process.env.CONVEX_SITE_URL = "https://deployment.convex.site";
    mockEmails.length = 0;
  });
  afterEach(() => {
    vi.useRealTimers();
    for (const name of ["ACTION_LINK_SECRET", "EMAIL_PROVIDER", "APP_ORIGIN", "CONVEX_SITE_URL"]) delete process.env[name];
  });

  // Before the repair: the hourly sweep reads at most 50 pending approvals whose deadline is 1 to 2 hours away
  // (convex/notifications.ts hourly, .take(50)). The 51st is never reminded: by the next run its deadline is
  // less than an hour away, outside the window. Approvals made by one sweep share a deadline, so they land together.
  it("reminds the deciders of every approval about to expire, not only the first 50", async () => {
    const t = start();
    const { companyId } = await company(t, "owner-a", "Alpha Cleaning");
    await settle(t);
    const decideBy = DAYTIME + 90 * 60_000;
    await t.run(async (ctx) => {
      for (let i = 0; i < 51; i += 1) {
        await ctx.db.insert("approvals", { companyId, agent: "sales", action: "send_quote", summary: `Send a revised quote ${i}`, reason: "They asked for biweekly service.", authorizes: "Send one email with the revised quote.", ifWaiting: "The quote isn't sent.", status: "pending", decideBy, createdAt: Date.now() });
      }
    });
    await t.mutation(internal.notifications.hourly, {});
    vi.setSystemTime(DAYTIME + HOUR);
    await t.mutation(internal.notifications.hourly, {});
    // Every one is covered, in one email that counts them all and not in 51.
    expect(await t.run(async (ctx) => (await ctx.db.query("approvals").collect()).filter((a) => a.expiryRemindedAt !== undefined).length)).toBe(51);
    await settle(t);
    const reminders = mockEmails.filter((m) => m.subject.startsWith("Still waiting:"));
    expect(reminders.map((m) => m.subject)).toEqual(["Still waiting: 51 decisions from Sales"]);
  });

  // Before the repair: an "approval needed" email planned at night waits for the morning, and is then composed and sent
  // without checking the person's role again (convex/lib/notify/compose.ts composeNotice checks status,
  // settings and address only). A Manager moved to Office overnight still gets "needs your decision" with
  // the proposal's summary, reason and customer, though Office never sees the approval queue.
  it("does not send an approval request held overnight to a Manager moved to Office before it went", async () => {
    const t = start();
    const { as: owner, companyId } = await company(t, "owner-a", "Alpha Cleaning");
    await addMember(t, owner, companyId, "manny", "manager");
    // That night, 2:00 AM company time, an agent asks for a decision.
    vi.setSystemTime(NIGHT);
    await t.run((ctx) => requestApproval(ctx, { companyId, action: "dispatch.broadcast_offer", summary: "Offer Tuesday's visit to three cleaners at once", reason: "Rosa declined and nobody else answered.", decideBy: NIGHT + 12 * HOUR, authorizes: "Text three nearby cleaners the same offer." }));
    const held = await t.run(async (ctx) => (await ctx.db.query("messages").collect()).filter((m) => m.notice?.event === "approval_needed"));
    expect(held.map((m) => m.status)).toEqual(["held", "held"]);
    const manny = await t.run(async (ctx) => (await ctx.db.query("members").collect()).find((m) => m.email === "manny@example.com")!._id);
    await owner.mutation(api.members.setRole, { companyId, memberId: manny, role: "office" });
    await settle(t);
    const asked = mockEmails.filter((m) => m.subject.includes("needs your decision")).map((m) => m.to);
    expect(asked).toEqual(["owner-a@example.com"]);
  });
});

// ── Restricted Quality cases in the work queue ──────────────────────────────────────────────────

describe("restricted Quality cases in the work queue", () => {
  let undo = () => {};
  beforeEach(() => {
    undo = dispatchTestEnv();
  });
  afterEach(() => undo());

  // Before the repair: a serious concern makes the Quality case Owner-only (Quality's pages hide it from everyone else, and
  // the sidebar does not even count it), but its task, titled with the customer's name and "a serious concern",
  // is shown to Office and to Managers who were not named in Decisions and in the hand-over summary
  // (convex/overview.ts openDecisions, convex/tasks.ts handoffSummary read every needs_decision task).
  it("keeps an Owner-only Quality case's task out of Office's Decisions and hand-over summary", async () => {
    const s = await qualitySetup();
    await s.trustRequests();
    await s.submitted({ checklist: [{ label: "Clean the shower", state: "done" }], after: 3, report: "A picture frame in the hallway was broken when we finished." });
    const [qcase] = await s.qcases();
    expect(qcase).toMatchObject({ restricted: true });
    const office = await addMember(s.t, s.as, s.companyId, "office-1", "office");
    // Quality's own page hides it from Office.
    expect((await office.query(api.quality.cases, { companyId: s.companyId })).hidden).toBe(1);
    const decisions = await office.query(api.overview.decisions, { companyId: s.companyId, asOf: Date.now() });
    const summary = await office.query(api.tasks.handoffSummary, { companyId: s.companyId, asOf: Date.now() });
    const shown = {
      decisions: decisions.filter((d) => d.ref.id === qcase.taskId || d.title === qcase.title).map((d) => d.title),
      handoff: summary.groups.flatMap((g) => g.samples).filter((sample) => sample.includes(qcase.title)),
    };
    expect(shown).toEqual({ decisions: [], handoff: [] });
  });
});

// ── Price changes waiting for the Owner ─────────────────────────────────────────────────────────

type As = Awaited<ReturnType<typeof company>>["as"];

describe("price changes waiting for the Owner", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
    process.env.ACTION_LINK_SECRET = SECRET;
  });
  afterEach(() => {
    vi.useRealTimers();
    delete process.env.ACTION_LINK_SECRET;
  });

  async function bookingDraft(as: As, companyId: Id<"companies">, key: string, date = "2027-03-02") {
    const customerId = await as.mutation(api.customers.create, { companyId, name: "Dana Whitfield", kind: "home", email: "dana@example.com" });
    const propertyId = await as.mutation(api.properties.create, { companyId, customerId, kind: "home", address: { line1: "12 Elm St", city: "Austin", region: "TX", postalCode: "78701" } });
    const draftId = await as.mutation(api.sales.startDraft, { companyId, mode: "booking", customerId, propertyId, bookingKind: "one_time" });
    await as.mutation(api.sales.saveDraft, {
      companyId,
      draftId,
      revision: 0,
      body: { service: { key, input: { bedrooms: 3, bathrooms: 2 } }, schedule: { date, arrivalMinute: 9 * 60, windowMinutes: 60 }, payment: { policy: "deposit", depositCents: 5000 }, override: { priceCents: 15000, reason: "Returning customer" } },
    });
    return draftId;
  }

  // Before the repair: a Manager's out-of-band price waits for the Owner and its payment link is held back, but the
  // booking's payment stays "link_needed", so the booking page offers the Manager "Send payment link", and
  // convex/bookings.ts resend issues the invoice at the unapproved price and sends it to the customer
  // without looking at the override. "Only the Owner decides price changes" is bypassed.
  it("refuses a Manager's Send payment link while the changed price waits for the Owner", async () => {
    const t = start();
    const { as, companyId } = await company(t, "owner-a", "Alpha Cleaning");
    const key = await publish(as, companyId, homeSpec());
    await dispatchCleaner(as, companyId, "Cleaner 1");
    const manager = await addMember(t, as, companyId, "manager-1", "manager");
    const draftId = await bookingDraft(as, companyId, key);
    const draft = await manager.query(api.sales.draft, { companyId, draftId });
    const { bookingId } = await manager.mutation(api.bookings.request, { companyId, draftId, revision: draft.draft.revision, sendLinks: false });
    const before = (await manager.query(api.bookings.get, { companyId, bookingId })).booking;
    expect(before.override?.state).toBe("waiting");
    expect(before.invoiceId).toBeUndefined();
    const answer = await outcome(manager.mutation(api.bookings.resend, { companyId, bookingId }));
    const after = (await manager.query(api.bookings.get, { companyId, bookingId })).booking;
    const invoice = after.invoiceId ? await t.run((ctx) => ctx.db.get(after.invoiceId!)) : null;
    expect({ answer, invoicedCents: invoice?.totals.totalCents ?? null }).toEqual({ answer: expect.stringMatching(/Owner/), invoicedCents: null });
  });

  // Before the repair: when the Owner lets a Manager's changed booking price expire, nothing tells the booking
  // (convex/approvals.ts expireDue has no sales_price_override case; a payment-link approval is handed back by
  // afterSalesExpiry, this one is not). The booking keeps saying "The changed price is waiting for the Owner's
  // approval." while the Owner's queue holds nothing to approve, and it can't be booked again from its draft.
  it("stops showing a booking as waiting for the Owner once its price approval expired", async () => {
    const t = start();
    const { as, companyId } = await company(t, "owner-a", "Alpha Cleaning");
    const key = await publish(as, companyId, homeSpec());
    await dispatchCleaner(as, companyId, "Cleaner 1");
    const manager = await addMember(t, as, companyId, "manager-1", "manager");
    // A visit a week out: the Owner has two days to decide.
    const draftId = await bookingDraft(as, companyId, key, "2027-03-09");
    const draft = await manager.query(api.sales.draft, { companyId, draftId });
    const { bookingId } = await manager.mutation(api.bookings.request, { companyId, draftId, revision: draft.draft.revision, sendLinks: false });
    const approvalId = (await manager.query(api.bookings.get, { companyId, bookingId })).booking.override!.approvalId!;
    vi.setSystemTime(NOW + 2 * DAY + 60_000);
    await t.mutation(internal.approvals.expireDue, {});
    expect((await t.run((ctx) => ctx.db.get(approvalId)))?.status).toBe("expired");
    const pendingForBooking = await t.run(async (ctx) => (await ctx.db.query("approvals").collect()).filter((a) => a.status === "pending" && a.proposal?.kind === "sales_price_override" && a.proposal.bookingId === bookingId).length);
    const booking = (await as.query(api.bookings.get, { companyId, bookingId })).booking;
    // Either the Owner is asked again, or the booking says the change lapsed: never "waiting" with nothing to decide.
    expect({ pendingForBooking, override: booking.override?.state }).not.toEqual({ pendingForBooking: 0, override: "waiting" });
  });

  /** Commercial cleaning by area: $0.10 a square foot. */
  function officeSpec(): Spec {
    return {
      ...blankSpec("commercial"),
      name: "Office cleaning",
      summary: "Nightly office cleaning.",
      included: [{ id: "trash", label: "Empty trash and recycling", section: "Every visit", requiresPhoto: false }],
      excluded: ["Window exteriors"],
      pricing: { method: "per_area", unit: "sq_ft", rateMillicents: 10_000, laborMinutesPer1000: 30, walkthroughAbove: 20_000 },
      modifiers: { ...blankSpec("commercial").modifiers, recurring: { enabled: true, options: [{ schedule: "every_7_days", discount: { kind: "percent", value: 0 } }] } },
    };
  }

  // Before the repair: when the Owner lets a Manager's custom-rate approval expire, nothing tells the proposal
  // (convex/approvals.ts expireDue has no proposal_rates case). The proposal keeps the dead approval as
  // "waiting", and saving the same version again reuses it (convex/proposals.ts saveVersion matches on the
  // hash only), so no new approval reaches the Owner and the Manager can never send the proposal.
  it("asks the Owner again when a Manager saves custom rates whose earlier approval expired", async () => {
    const t = start();
    const { as, companyId } = await company(t, "owner-a", "Alpha Cleaning");
    const serviceKey = await publish(as, companyId, officeSpec());
    const manager = await addMember(t, as, companyId, "manager-1", "manager");
    const customerId = await as.mutation(api.customers.create, { companyId, name: "Northwind Offices", kind: "commercial", email: "ops@northwind.example" });
    const propertyId = await as.mutation(api.properties.create, { companyId, customerId, kind: "commercial", address: { line1: "1 Main St", city: "Austin", region: "TX", postalCode: "78701" } });
    const draftId = await as.mutation(api.sales.startDraft, { companyId, mode: "proposal", segment: "commercial", customerId });
    const current = await manager.query(api.sales.draft, { companyId, draftId });
    await manager.mutation(api.sales.saveDraft, {
      companyId,
      draftId,
      revision: current.draft.revision,
      body: { ...current.draft.body, proposal: { sites: [{ key: "s1", propertyId, label: "Main office", serviceKey, input: { area: 5000 }, cadence: { kind: "weekly", weekdays: [1, 3, 5] }, customRateCents: 45_000, customReason: "Three-year relationship" }], terms: { invoiceFrequency: "monthly", netDays: 15, contractTermMonths: 12, expiresInDays: 14 } } },
    });
    const save = async () => {
      const draft = await manager.query(api.sales.draft, { companyId, draftId });
      return manager.mutation(api.proposals.saveVersion, { companyId, draftId, revision: draft.draft.revision });
    };
    const pendingRates = () => t.run(async (ctx) => (await ctx.db.query("approvals").collect()).filter((a) => a.companyId === companyId && a.status === "pending" && a.proposal?.kind === "proposal_rates").length);
    const first = await save();
    expect(first).toMatchObject({ waitingForApproval: true, unresolved: [] });
    expect(await pendingRates()).toBe(1);
    // The Owner doesn't decide within three days: the approval expires.
    vi.setSystemTime(NOW + 3 * DAY + 60_000);
    await t.mutation(internal.approvals.expireDue, {});
    expect(await pendingRates()).toBe(0);
    // The Manager saves the proposal again to ask once more.
    const again = await save();
    expect(again.waitingForApproval).toBe(true);
    expect(await pendingRates()).toBe(1);
  });
});
