/**
 * @vitest-environment edge-runtime
 *
 * Staff › Acquisition and the public calendar decision: staff-only access, the calendar override and transition,
 * workflows that can't be switched on unverified, opt-out suppression and dry-run sending, the Meta Schedule event
 * under the prospect's own consent (never a purchase), and the new customer's intake review.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { company, person, refusal, staffWith, start, type T } from "../tests/harness";
import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { ICLOSED_WINDOW_MS } from "./lib/prospects/calendar";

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

async function seedProspect(t: T, inviteeUuid: string | null = "inv-123456") {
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
    delete process.env.ACQUISITION_ICLOSED_LAUNCH_AT;
    delete process.env.ACQUISITION_MESSAGES_LIVE;
  });

  it("is for Selestial staff only, never a company's members", async () => {
    const t = start();
    await seedProspect(t);
    const { as } = await company(t, "owner-1", "Juniper Cleaning");
    expect(await refusal(as.query(api.acquisitionWorkspace.overview, {}))).toMatch(/not found/i);
    await staffWith(t, ADMIN, []);
    const staff = t.withIdentity(person(ADMIN.subject, { email: ADMIN.email, name: ADMIN.name }));
    const overview = await staff.query(api.acquisitionWorkspace.overview, {});
    expect(overview.board.find((c) => c.key === "call_booked")!.cards).toHaveLength(1);
    expect(overview.upcoming).toHaveLength(1);
  });

  it("switches new sessions to GHL seven days after the configured launch, and obeys an override", async () => {
    const t = start();
    expect((await t.query(api.acquisitionPublic.calendar, {})).provider).toBe("iclosed");
    process.env.ACQUISITION_ICLOSED_LAUNCH_AT = new Date(NOW - ICLOSED_WINDOW_MS + HOUR).toISOString();
    expect(await t.query(api.acquisitionPublic.calendar, {})).toEqual({ provider: "iclosed", switchAt: NOW + HOUR });
    vi.setSystemTime(NOW + HOUR);
    expect((await t.query(api.acquisitionPublic.calendar, {})).provider).toBe("ghl");
    await staffWith(t, ADMIN, []);
    const staff = t.withIdentity(person(ADMIN.subject, { email: ADMIN.email, name: ADMIN.name }));
    expect(await refusal(staff.mutation(api.acquisitionWorkspace.setOverride, { provider: "iclosed", reason: "" }))).toMatch(/why/);
    await staff.mutation(api.acquisitionWorkspace.setOverride, { provider: "iclosed", reason: "GHL calendar not ready" });
    expect((await t.query(api.acquisitionPublic.calendar, {})).provider).toBe("iclosed");
    const settings = await staff.query(api.acquisitionWorkspace.settings, {});
    expect(settings.calendar).toMatchObject({ provider: "iclosed", basis: "override", override: { reason: "GHL calendar not ready", by: "Ada Admin" } });
  });

  it("won't switch a workflow on until its sender, content and permissions are verified, and an edit resets them", async () => {
    const t = start();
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
    const t = start();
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
    const t = start();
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

  it("reports a verified booking to Meta as Schedule only under the visitor's own consent", async () => {
    const t = start();
    const prospectId = await seedProspect(t, "inv-123456");
    const schedule = await t.run((ctx) => ctx.db.query("metaEvents").collect());
    expect(schedule).toHaveLength(1);
    expect(schedule[0]).toMatchObject({ eventName: "Schedule", status: "suppressed_consent", prospectId });
    expect(schedule[0].companyId).toBeUndefined();
    // No consent from the pre-call page: no browser event id.
    const no = await t.mutation(api.acquisitionPublic.noteVisit, { secret: SECRET, inviteeUuid: "inv-123456", visitorKey: "v1", journey: { consent: { ads: false, at: NOW } } });
    expect(no.scheduleEventId).toBeNull();
    // An unknown invitee proves nothing and reveals nothing.
    expect((await t.mutation(api.acquisitionPublic.noteVisit, { secret: SECRET, inviteeUuid: "inv-unknown-1", visitorKey: "v1", journey: { consent: { ads: true, at: NOW } } })).scheduleEventId).toBeNull();
    expect(await refusal(t.mutation(api.acquisitionPublic.noteVisit, { secret: "wrong", inviteeUuid: "inv-123456", visitorKey: "v1" }))).toMatch(/not found/i);
  });

  it("applies a later yes to advertising and shares the event id for de-duplication", async () => {
    const t = start();
    // The visit arrives first; the booking is verified afterwards.
    await t.mutation(api.acquisitionPublic.noteVisit, { secret: SECRET, inviteeUuid: "inv-777777", visitorKey: "v2", journey: { consent: { ads: true, at: NOW } } });
    const prospectId = await seedProspect(t, "inv-777777");
    const p = await t.run((ctx) => ctx.db.get(prospectId));
    expect(p!.adsAllowed).toBe(true);
    const rows = await t.run((ctx) => ctx.db.query("metaEvents").collect());
    expect(rows[0]).toMatchObject({ eventName: "Schedule", status: "pending" });
    expect(rows.some((row) => row.eventName === "Purchase")).toBe(false);
    await settle(t);
  });

  it("lets the new customer's Owner review the business facts they gave, without switching anything on", async () => {
    const t = start();
    const prospectId = (await t.mutation(internal.prospects.iclosedSynced, {
      calls: [
        parsedCall("401", {
          answers: { constraint: { raw: "Recruiting and onboarding cleaners", value: "recruiting" }, cleaners: { raw: "6–15", value: "6_15" }, platform: { raw: "Jobber", value: "jobber" } },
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
});
