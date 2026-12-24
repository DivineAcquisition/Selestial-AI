/**
 * @vitest-environment edge-runtime
 *
 * Staff › Acquisition: staff-only access, workflows that can't be switched on unverified, opt-out suppression and
 * dry-run sending, host-only no-shows, and the new customer's intake review.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { highLevelOn, company, person, refusal, staffWith, start, type T } from "../tests/harness";
import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";

const NOW = Date.UTC(2026, 11, 3, 15);
const HOUR = 3_600_000;
const SECRET = "test-form-secret";
const ADMIN = { subject: "staff-admin", email: "admin@selestial.test", name: "Ada Admin" };
const settle = (t: T) => t.finishAllScheduledFunctions(vi.runAllTimers);

const parsedCall = (id: string, extra: Record<string, unknown> = {}) => ({
  callId: id,
  contactId: "c1",
  inviteeEmail: "lena@example.com",
  inviteeName: "Lena Ortiz",
  startAt: NOW + 48 * HOUR,
  endAt: null,
  timeZone: "America/Chicago",
  hostName: "Malik",
  hostEmail: null,
  cancelled: false,
  cancelReason: null,
  rescheduled: false,
  outcome: null,
  noSaleReason: null,
  objection: null,
  answers: {},
  utm: {},
  createdAt: NOW - HOUR,
  updatedAt: NOW - HOUR,
  ...extra,
});

async function seedProspect(t: T, inviteeUuid: string | null = null) {
  const result = await t.mutation(internal.prospects.iclosedSynced, { calls: [parsedCall("201")], inviteeUuid });
  return result.prospectId!;
}

describe("acquisition workspace", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
    process.env.PUBLIC_FORM_SECRET = SECRET;
    // GHL not configured: sync jobs park as needs_attention without any network call.
    delete process.env.GHL_PRIVATE_INTEGRATION_TOKEN;
  });
  afterEach(() => {
    vi.useRealTimers();
    delete process.env.ACQUISITION_MESSAGES_LIVE;
  });

  it("is for Selestial staff only, never a company's members", async () => {
    const t = await highLevelOn(start());
    await seedProspect(t);
    const { as } = await company(t, "owner-1", "Juniper Cleaning");
    expect(await refusal(as.query(api.acquisitionWorkspace.overview, {}))).toMatch(/not found/i);
    await staffWith(t, ADMIN, []);
    const staff = t.withIdentity(person(ADMIN.subject, { email: ADMIN.email, name: ADMIN.name }));
    const overview = await staff.query(api.acquisitionWorkspace.overview, {});
    expect(overview.board.find((c) => c.key === "call_booked")!.cards).toHaveLength(1);
    expect(overview.upcoming).toHaveLength(1);
  });


  it("won't switch a workflow on until its sender, content and permissions are verified, and an edit resets them", async () => {
    const t = await highLevelOn(start());
    await staffWith(t, ADMIN, []);
    const staff = t.withIdentity(person(ADMIN.subject, { email: ADMIN.email, name: ADMIN.name }));
    expect(await refusal(staff.mutation(api.acquisitionWorkspace.setWorkflowEnabled, { key: "paid_onboarding", enabled: true }))).toMatch(/sender configuration/);
    for (const check of ["sender", "content", "permissions"] as const) await staff.mutation(api.acquisitionWorkspace.verifyWorkflow, { key: "paid_onboarding", check, value: true });
    await staff.mutation(api.acquisitionWorkspace.setWorkflowEnabled, { key: "paid_onboarding", enabled: true });
    expect((await staff.query(api.acquisitionWorkspace.settings, {})).workflows.find((w) => w.key === "paid_onboarding")!.enabled).toBe(true);
    await staff.mutation(api.acquisitionWorkspace.saveWorkflow, { key: "paid_onboarding", sender: "selestial_resend", channel: "email", subject: "Welcome", body: "Hi", delayMinutes: 0 });
    const after = (await staff.query(api.acquisitionWorkspace.settings, {})).workflows.find((w) => w.key === "paid_onboarding")!;
    expect(after).toMatchObject({ enabled: false, verified: { sender: false, content: false, permissions: false } });
  });

  it("sends nothing while messaging isn't live, and stops planned messages on opt-out", async () => {
    const t = await highLevelOn(start());
    await staffWith(t, ADMIN, []);
    const staff = t.withIdentity(person(ADMIN.subject, { email: ADMIN.email, name: ADMIN.name }));
    for (const check of ["sender", "content", "permissions"] as const) await staff.mutation(api.acquisitionWorkspace.verifyWorkflow, { key: "paid_onboarding", check, value: true });
    await staff.mutation(api.acquisitionWorkspace.setWorkflowEnabled, { key: "paid_onboarding", enabled: true });
    const prospectId = await seedProspect(t);
    const { companyId } = await company(t, "owner-2", "Lena Cleaning");
    await staff.mutation(api.acquisitionWorkspace.associateAccount, { prospectId, accountId: companyId });
    await t.run(async (ctx) => {
      const { markPaid } = await import("./lib/prospects/records");
      await markPaid(ctx, prospectId, companyId, NOW);
    });
    await t.action(internal.prospects.messageSweep, {});
    const messages = await t.run((ctx) => ctx.db.query("prospectMessages").collect());
    expect(messages).toHaveLength(1);
    expect(messages[0]).toMatchObject({ workflow: "paid_onboarding", state: "dry_run" });
    // A second prospect opts out before anything goes out.
    const other = (await t.mutation(internal.prospects.iclosedSynced, { calls: [parsedCall("301", { contactId: "c2", inviteeEmail: "sam@example.com" })] })).prospectId!;
    await t.run((ctx) => ctx.db.insert("prospectMessages", { prospectId: other, workflow: "pre_call_preparation", dueAt: NOW, state: "scheduled", createdAt: NOW }));
    await staff.mutation(api.acquisitionWorkspace.recordOptOut, { prospectId: other, channel: "all" });
    const stopped = await t.run((ctx) => ctx.db.query("prospectMessages").collect());
    expect(stopped.find((m) => m.prospectId === other)).toMatchObject({ state: "cancelled" });
    expect((await staff.query(api.acquisitionWorkspace.detail, { prospectId: other }))!.consent.unsubscribedAt).toBeGreaterThanOrEqual(NOW);
  });

  it("records a no-show only from the host, and only after the call's time", async () => {
    const t = await highLevelOn(start());
    await staffWith(t, ADMIN, []);
    const staff = t.withIdentity(person(ADMIN.subject, { email: ADMIN.email, name: ADMIN.name }));
    const prospectId = await seedProspect(t);
    expect(await refusal(staff.mutation(api.acquisitionWorkspace.recordAttendance, { prospectId, attended: false }))).toMatch(/hasn't started/);
    vi.setSystemTime(NOW + 49 * HOUR);
    await staff.mutation(api.acquisitionWorkspace.recordAttendance, { prospectId, attended: false });
    const detail = (await staff.query(api.acquisitionWorkspace.detail, { prospectId }))!;
    expect(detail).toMatchObject({ stage: "no_show_rebook", scheduling: "no_show" });
    expect(detail.appointments[0].attendanceSource).toBe("host");
    expect(await refusal(staff.mutation(api.acquisitionWorkspace.moveStage, { prospectId, stage: "customer_paid" }))).toMatch(/billing/);
  });



  it("lets the new customer's Owner review the business facts they gave, without switching anything on", async () => {
    const t = await highLevelOn(start());
    const prospectId = (await t.mutation(internal.prospects.iclosedSynced, {
      calls: [
        parsedCall("401", {
          answers: { time_drain: { raw: "Recruiting and onboarding cleaners", value: "recruiting" }, team_size: { raw: "6–15 cleaners", value: "6_15" }, current_system: { raw: "Jobber", value: "jobber" } },
        }),
      ],
    })).prospectId!;
    const { as, companyId } = await company(t, "owner-3", "Ortiz Clean");
    await t.run(async (ctx) => {
      await ctx.db.patch(prospectId as Id<"prospects">, { accountCompanyId: companyId });
      const { markPaid } = await import("./lib/prospects/records");
      await markPaid(ctx, prospectId, companyId, NOW);
    });
    const intake = await as.query(api.acquisitionIntake.intake, { companyId });
    expect(intake).toMatchObject({ state: "to_review", priorities: [{ id: "recruiter" }, { id: "sales" }, { id: "dispatch" }, { id: "retention" }] });
    expect(intake!.fields.map((f) => f.value)).toEqual(["recruiting", "6_15", "jobber"]);
    expect(await refusal(as.mutation(api.acquisitionIntake.confirmIntake, { companyId, cleaners: "1000" }))).toMatch(/listed/);
    await as.mutation(api.acquisitionIntake.confirmIntake, { companyId, cleaners: "16_30" });
    expect((await as.query(api.acquisitionIntake.intake, { companyId }))!.state).toBe("confirmed");
    // Nothing was switched on for the company from it.
    const company_ = await t.run((ctx) => ctx.db.get(companyId));
    expect(company_!.pausedAgents).toEqual([]);
  });
  it("retries parked GHL syncs once per prospect, reopening the job instead of adding another", async () => {
    const t = await highLevelOn(start());
    const prospectId = await seedProspect(t);
    await settle(t);
    const jobs = () => t.run((ctx) => ctx.db.query("acquisitionSyncJobs").collect());
    // GHL isn't configured, so the first sync parks.
    expect((await jobs()).map((j) => j.state)).toEqual(["needs_attention"]);
    // An older, superseded parked job for the same prospect (as left behind before reopening existed).
    const stale = await t.run((ctx) => ctx.db.insert("acquisitionSyncJobs", { prospectId, state: "needs_attention", attempts: 1, nextAttemptAt: NOW - HOUR, requestedAt: NOW - HOUR, updatedAt: NOW - HOUR, lastError: "old" }));
    await staffWith(t, ADMIN, []);
    const staff = t.withIdentity(person(ADMIN.subject, { email: ADMIN.email, name: ADMIN.name }));
    // After the GHL cutover nothing is sent, so "Retry all" says none was retried and the parked job stays.
    const setHighLevel = (ghl: "retired" | "sync") => t.run(async (ctx) => ctx.db.patch((await ctx.db.query("growthSettings").first())!._id, { ghl }));
    await setHighLevel("retired");
    expect(await staff.mutation(api.acquisitionWorkspace.retryProblemSyncs, {})).toEqual({ retried: 0, superseded: 1 });
    // And the screen lists none of them: a sync that will never be sent needs nobody.
    expect(await staff.query(api.acquisitionWorkspace.issues, {})).toMatchObject({ highLevel: false, jobs: [], ghlMissing: null });
    await setHighLevel("sync");
    await t.run((ctx) => ctx.db.patch(stale, { state: "needs_attention", completedAt: undefined }));
    expect(await staff.mutation(api.acquisitionWorkspace.retryProblemSyncs, {})).toEqual({ retried: 1, superseded: 1 });
    await settle(t);
    const after = await jobs();
    expect(after).toHaveLength(2);
    expect(after.find((j) => j._id === stale)!.state).toBe("completed");
    // Still not configured: the reopened job parks again, as the one entry for this prospect.
    expect((await staff.query(api.acquisitionWorkspace.issues, {})).jobs).toHaveLength(1);
    // Once GHL setup is there, a retry runs the same job (exercised by "Sync now" on the prospect too).
    await staff.mutation(api.acquisitionWorkspace.retrySync, { prospectId });
    expect((await jobs()).filter((j) => j.state === "queued")).toHaveLength(1);
    expect(await jobs()).toHaveLength(2);
  });
});
