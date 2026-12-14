/** @vitest-environment edge-runtime */
/**
 * Platform review (P4-056 to P4-061): the staff console and support tools. Money and registration actions need their
 * grant, Client Care texts are hidden in View mode, hand-closed incidents stay closed, a restore lock-down keeps
 * agents paused, a re-added staffer's sessions work, and adding staff is recorded. Each test failed before its repair.
 */
import { afterEach, beforeEach, describe, expect, test } from "vitest";

import { careSetup, TUESDAY_10 } from "../tests/careHarness";
import { dispatchTestEnv } from "../tests/dispatchHarness";
import { company, drainScheduled, start, type T } from "../tests/harness";
import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { AGENTS } from "./lib/statuses";

const MINUTE = 60 * 1000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

/** The first staff admin (STAFF_BOOTSTRAP_EMAIL), with a second factor confirmed a minute ago. */
const ADMIN = { subject: "user_review_admin", email: "review-admin@selestial.example", emailVerified: true, name: "Review Admin", fva: [1, 1] };
const REVIEWER = { subject: "user_review_reviewer", email: "review-reviewer@selestial.example", emailVerified: true, name: "Rita Reviewer", fva: [1, 1] };
const HELPER = { subject: "user_review_helper", email: "review-helper@selestial.example", emailVerified: true, name: "Hal Helper", fva: [1, 1] };
const BRAND = { displayName: "Alpha Cleaning", companyName: "Alpha Cleaning LLC", phone: "+15125550199", street: "1 Main St", city: "Austin", state: "TX", postalCode: "78701", email: "owner@alpha.example", website: "https://alpha.example", vertical: "PROFESSIONAL" };

/** What a call came to: the refusal's words, or "succeeded" (with its result) when nothing refused it. */
async function outcome(run: Promise<unknown>): Promise<string> {
  try {
    const result = await run;
    return `succeeded: ${JSON.stringify(result)}`;
  } catch (error) {
    const data = (error as { data?: { message?: unknown } }).data;
    if (data && typeof data.message === "string") return data.message;
    return error instanceof Error ? error.message : String(error);
  }
}

async function ownerOf(t: T, companyId: Id<"companies">) {
  return t.run(async (ctx) => (await ctx.db.query("members").withIndex("by_company", (q) => q.eq("companyId", companyId)).first())!);
}

async function addReviewer(t: T) {
  await t.withIdentity(ADMIN).mutation(api.staff.add, { email: REVIEWER.email, name: REVIEWER.name, role: "reviewer" });
  return t.withIdentity(REVIEWER);
}

let current: T | null = null;

describe("Staff console and support tools", () => {
  beforeEach(() => {
    process.env.STAFF_BOOTSTRAP_EMAIL = ADMIN.email;
    process.env.SUPPORT_ACCESS = "on";
  });
  afterEach(async () => {
    if (current) await drainScheduled(current);
    current = null;
    delete process.env.STAFF_BOOTSTRAP_EMAIL;
    delete process.env.SUPPORT_ACCESS;
  });

  // ── Billing changes reachable by staff who hold no billing capability ─────────────────────────────

  test("a reviewer (no billing.adjust) cannot charge a company's messaging balance a registration fee", async () => {
    const t = (current = start());
    const { companyId } = await company(t, "owner_fee", "Alpha");
    const owner = await ownerOf(t, companyId);
    const now = Date.now();
    const requestId = await t.run((ctx) =>
      ctx.db.insert("textingRequests", { companyId, phoneNumber: "+15125550100", status: "active", brand: BRAND, consentWording: "Reply STOP to opt out.", requestedBy: owner._id, requestedAt: now - DAY, fees: { authorizedAt: now - DAY, authorizedBy: owner._id, wording: "Charge texting fees to my messaging balance." } }),
    );
    const reviewer = await addReviewer(t);
    // billing.adjust ("Credits, balances, refunds and plans. Granted per person.") is what every other staff money path needs.
    expect(await outcome(reviewer.mutation(api.texting.chargeRegistrationFee, { requestId, cents: 50_000, description: "Brand vetting", key: "review-1" }))).toBe("Not allowed.");
    const fees = await t.run(async (ctx) => (await ctx.db.query("messagingCharges").collect()).filter((row) => row.kind === "registration_fee"));
    expect(fees).toEqual([]);
  });

  test("a reviewer (no billing.adjust) cannot take a company's top-up funds back by recording a dispute", async () => {
    const t = (current = start());
    const { companyId } = await company(t, "owner_dispute", "Alpha");
    const now = Date.now();
    const topUpId = await t.run((ctx) => ctx.db.insert("messagingTopUps", { companyId, env: "sandbox", source: "manual", amount: 250_000, cents: 2_500, status: "paid", invoiceId: "in_review_topup", applied: [], clawedBack: 0, createdAt: now, updatedAt: now }));
    const reviewer = await addReviewer(t);
    expect(await outcome(reviewer.mutation(api.messagingFunds.recordDispute, { topUpId, eventId: "dp_review", kind: "dispute_opened", cents: 2_500 }))).toBe("Not allowed.");
    expect(await t.run((ctx) => ctx.db.get(topUpId))).toMatchObject({ status: "paid", clawedBack: 0 });
  });

  test("a reviewer (texting evidence only) cannot mark a company's carrier registration approved; approving texting is admin-only", async () => {
    const t = (current = start());
    const { companyId } = await company(t, "owner_reg", "Alpha");
    const reviewer = await addReviewer(t);
    // texting.approve, the guided approval, is adminOnly; this direct path approves the same thing.
    expect(await outcome(reviewer.mutation(api.compliance.setRegistration, { companyId, status: "approved", note: "Looked fine to me." }))).toBe("Not allowed.");
  });

  // ── Support sessions ─────────────────────────────────────────────────────────────────────────────

  test("a View-mode support session does not show a client's own Client Care texts until content is revealed", async () => {
    const undo = dispatchTestEnv();
    try {
      const s = await careSetup();
      current = s.t;
      await s.visit(TUESDAY_10);
      await s.text("Has my cleaning on Tuesday been confirmed? My husband just came home from hospital, please keep it quiet.");
      const [request] = await s.requests();
      // The owner sees the client's words in the thread.
      const mine = await s.detail(request._id);
      expect(JSON.stringify(mine.thread.filter((row) => row.direction === "in"))).toContain("hospital");

      const staff = s.t.withIdentity(ADMIN);
      const sessionId = await staff.mutation(api.support.start, { companyId: s.companyId, reason: "Owner asked why Care answered this way" });
      const seen = await staff.query(api.clientCare.detail, { companyId: s.companyId, supportSessionId: sessionId, requestId: request._id });
      const inbound = seen.thread.filter((row) => row.direction === "in");
      expect(inbound.length).toBeGreaterThan(0);
      // Outbound messages in the same thread are already hidden; the client's own words must be too.
      expect(JSON.stringify(inbound)).not.toContain("hospital");
    } finally {
      undo();
    }
  });

  test("a support staff member who was removed and added back can read in the support sessions they start", async () => {
    const t = (current = start());
    const { companyId } = await company(t, "owner_readd", "Alpha");
    const admin = t.withIdentity(ADMIN);
    await admin.mutation(api.staff.add, { email: HELPER.email, name: HELPER.name, role: "support" });
    const helper = t.withIdentity(HELPER);
    const first = await helper.mutation(api.support.start, { companyId, reason: "Checking the inbox setup" });
    expect((await helper.query(api.companies.get, { companyId, supportSessionId: first })).name).toBe("Alpha");

    const old = await t.run(async (ctx) => (await ctx.db.query("staff").withIndex("by_email", (q) => q.eq("email", HELPER.email)).first())!);
    await admin.mutation(api.staff.remove, { staffId: old._id });
    await admin.mutation(api.staff.add, { email: HELPER.email, name: HELPER.name, role: "support" });

    // The console accepts them again and lets them start a session...
    const again = await helper.mutation(api.support.start, { companyId, reason: "Checking the inbox setup again" });
    // ...so every read in it must work too.
    expect(await outcome(helper.query(api.companies.get, { companyId, supportSessionId: again }))).toContain("Alpha");
  });

  // ── Operations incidents ─────────────────────────────────────────────────────────────────────────

  test("a texting-failed incident staff closed by hand stays closed on the next check, and nobody is alerted again", async () => {
    const t = (current = start());
    const { companyId } = await company(t, "owner_tx", "Alpha");
    const owner = await ownerOf(t, companyId);
    const now = Date.now();
    await t.run((ctx) => ctx.db.insert("textingRequests", { companyId, phoneNumber: "+15125550100", status: "failed", problem: "Number order rejected", brand: BRAND, consentWording: "Reply STOP to opt out.", requestedBy: owner._id, requestedAt: now - DAY, updatedAt: now - HOUR }));
    await t.mutation(internal.operations.runCheck, { check: "texting" });
    const opened = await t.run(async (ctx) => (await ctx.db.query("incidents").collect()).filter((row) => row.resolvedAt === 0));
    expect(opened).toHaveLength(1);
    expect(opened[0]).toMatchObject({ kind: "texting_failed", state: "needs_staff", severity: "high" });
    const alertsBefore = await t.run(async (ctx) => (await ctx.db.query("staffAlerts").collect()).length);
    // Every notice, whatever it now says: closing changes the one notice about this problem, it adds none.
    const noticesBefore = await t.run(async (ctx) => (await ctx.db.query("memberNotices").collect()).length);
    expect(alertsBefore).toBe(1);

    // "Close this once handled": staff close it with a reason, as the kind allows (CLOSE_BY_HAND).
    await t.withIdentity(ADMIN).mutation(api.operations.resolve, { id: opened[0]._id, reason: "Owner chose not to text for now; nothing to fix at Telnyx." });
    await t.mutation(internal.operations.runCheck, { check: "texting" });

    const after = await t.run(async (ctx) => ({
      open: (await ctx.db.query("incidents").collect()).filter((row) => row.resolvedAt === 0).map((row) => row.kind),
      alerts: (await ctx.db.query("staffAlerts").collect()).length,
      notices: (await ctx.db.query("memberNotices").collect()).length,
    }));
    expect(after).toEqual({ open: [], alerts: alertsBefore, notices: noticesBefore });
  });

  // ── Restoration lock-down ────────────────────────────────────────────────────────────────────────

  test("a locked plan paid during a restore lock-down does not resume the company's agents before release", async () => {
    const t = (current = start());
    const { companyId } = await company(t, "owner_lock", "Alpha");
    const now = Date.now();
    // The plan locked before the restore: every agent paused, the Owner's own choice (none paused) kept on the invoice.
    const rowId = await t.run(async (ctx) => {
      const id = await ctx.db.insert("billingDunning", { companyId, env: "sandbox", invoiceId: "in_review_locked", attempts: 2, amountCents: 29_900, currency: "usd", hostedUrl: null, firstFailedAt: now - 2 * DAY, lastFailedAt: now - DAY, nextAttemptAt: null, lockedAt: now - DAY, priorPausedAgents: [], events: [], updatedAt: now - DAY });
      await ctx.db.patch(companyId, { billingLockedAt: now - DAY, pausedAgents: [...AGENTS] });
      return id;
    });
    const locked = await t.mutation(internal.restoration.lockDown, { reason: "Restored from the 03:00 backup" });
    expect(locked.done).toBe(true);

    // Stripe's "paid" arrives while staff are still reconciling the restore.
    await t.mutation(internal.billingLock.settled, { rowId, resolution: "paid" });
    const row = (await t.run((ctx) => ctx.db.get(companyId)))!;
    expect(row.suspendedAt).toBeDefined();
    expect([...row.pausedAgents].sort()).toEqual([...AGENTS].sort());
  });

  // ── Staff audit ──────────────────────────────────────────────────────────────────────────────────

  test("adding a staff member is recorded in staffAudit, like every other staff change", async () => {
    const t = (current = start());
    const admin = t.withIdentity(ADMIN);
    const added = await admin.mutation(api.staff.add, { email: HELPER.email, name: HELPER.name, role: "admin" });
    const audit = await t.run(async (ctx) => ctx.db.query("staffAudit").collect());
    expect(audit.filter((row) => row.staffId === added).map((row) => row.kind)).toEqual(["added"]);
  });
});
