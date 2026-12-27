/**
 * One person stopped at launch reaches staff once, through the real report, check and alert sender, and nothing claims a
 * fix when reports merely stop (docs/reliability/43-first-trial.md).
 *
 * @vitest-environment edge-runtime
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { company, person, refusal, staffWith, start, type T } from "../tests/harness";
import { api, internal } from "./_generated/api";
import { mockEmailOutbox } from "./lib/email/provider";
import { selfCheck } from "./operations";

const NOW = Date.UTC(2026, 11, 28, 15, 0);
const MINUTE = 60_000;
const SECRET = "test-only-form-secret-0123456789";
const incidents = (t: T) => t.run(async (ctx) => (await ctx.db.query("incidents").collect()).filter((row) => row.check === "client_failures"));
const open = async (t: T) => (await incidents(t)).filter((row) => row.resolvedAt === 0);
const check = (t: T) => t.mutation(internal.operations.runCheck, { check: "client_failures" });
const alertsSent = () => mockEmailOutbox.filter((row) => row.idempotencyKey.startsWith("staff-alerts-") && row.result === "accepted");

describe("one person stopped by a failure", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
    mockEmailOutbox.length = 0;
    vi.stubEnv("EMAIL_PROVIDER", "mock");
    vi.stubEnv("PUBLIC_FORM_SECRET", SECRET);
    vi.stubEnv("ADMIN_ORIGIN", "https://admin.selestial.test");
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllEnvs();
  });
  const staffed = async (t: T) => {
    await staffWith(t, { subject: "staff-ops", email: "ops@selestial.test", name: "Ops" }, []);
    return t.withIdentity(person("staff-ops", { email: "ops@selestial.test" }));
  };

  it("a setup save that fails for one Owner opens one high incident, and staff get one email however often it repeats", async () => {
    const t = start();
    await staffed(t);
    const a = await company(t, "owner-a", "Harbor Home Cleaning");
    const fail = (route = "/app/setup") => a.as.mutation(api.clientFailures.report, { companyId: a.companyId, area: "setup.save", kind: "server", route });
    await fail();
    await check(t);
    const [incident] = await open(t);
    expect(incident).toMatchObject({ kind: "client_failure_blocking", severity: "high", state: "needs_staff", title: "Setup couldn't be saved", occurrences: 1, recoveryAttempts: 0 });
    // It names no company, person or answer: neither the incident nor the email.
    expect(incident.companyId).toBeUndefined();
    await t.action(internal.operations.sendStaffAlerts, {});
    expect(alertsSent().map((row) => row.to)).toEqual(["ops@selestial.test"]);
    expect(alertsSent()[0].text).toContain("Setup couldn't be saved");
    for (const text of [JSON.stringify(incident), alertsSent()[0].text, alertsSent()[0].html]) expect(text).not.toMatch(/Harbor|owner-a|k1[0-9a-z]{20}/);

    // The same failure again and again, and from other pages of setup: the same incident, no second email.
    for (let i = 0; i < 4; i += 1) {
      vi.setSystemTime(NOW + (i + 1) * 5 * MINUTE);
      await fail(i % 2 ? "/app/setup" : "/app/agents/sales");
      await check(t);
      await t.action(internal.operations.sendStaffAlerts, {});
    }
    expect(await open(t)).toHaveLength(1);
    expect((await open(t))[0].occurrences).toBe(5);
    expect(alertsSent()).toHaveLength(1);
    // Only repeats are counted: nothing says Selestial retried anything.
    const updates = await t.run((ctx) => ctx.db.query("incidentUpdates").collect());
    expect(updates.filter((row) => row.kind === "recovery")).toEqual([]);
  });

  it("when reports stop it says “No further reports”, never that it was fixed, and tells nobody waiting on support it was", async () => {
    const t = start();
    const staff = await staffed(t);
    const a = await company(t, "owner-a", "Harbor Home Cleaning");
    await a.as.mutation(api.clientFailures.report, { companyId: a.companyId, area: "setup.action", kind: "server", route: "/app/setup" });
    await check(t);
    const [incident] = await open(t);
    // Setup comes before the plan, and support requests need one: the Owner still reaches staff, with a reference to quote.
    const request = { companyId: a.companyId, kind: "problem" as const, area: "other" as const, subject: "A step in setup didn't work", description: "Setup showed an error.", blocking: true, context: {}, references: [], attachmentIds: [], clientKey: "report-key-01" };
    expect(await refusal(a.as.mutation(api.supportRequests.create, request))).toContain("once your company has a Selestial plan");
    const { reference } = await a.as.mutation(api.clientFailures.askForHelp, { companyId: a.companyId, area: "setup.action" });
    expect(reference).toMatch(/^F-[A-Z2-9]{7}$/);
    await check(t);
    const told = (await open(t)).find((row) => row.diagnostics?.includes(reference!))!;
    expect(told).toMatchObject({ kind: "client_failure_blocking", severity: "high" });
    expect(JSON.stringify(told)).not.toMatch(/Harbor|owner-a/);

    await t.run((ctx) => ctx.db.patch(a.companyId, { plan: "operate" }));
    const asked = await a.as.mutation(api.supportRequests.create, request);
    await t.run((ctx) => ctx.db.patch(asked.requestId, { incidentId: incident._id }));

    vi.setSystemTime(NOW + 31 * MINUTE);
    await check(t);
    await t.finishAllScheduledFunctions(vi.runAllTimers);
    const closed = (await t.run((ctx) => ctx.db.get(incident._id)))!;
    expect(closed).toMatchObject({ state: "resolved", closedQuiet: true, resolution: "No further reports." });
    expect(closed.evidence).toContain("not proof it was fixed");
    const seen = await staff.query(api.operations.incident, { id: closed._id });
    expect(seen).toMatchObject({ stateWords: "No further reports", phaseWords: "No further reports", quiet: true });
    const messages = await t.run((ctx) => ctx.db.query("supportMessages").collect());
    expect(messages.map((row) => row.body).join(" ")).not.toMatch(/fixed/i);
    expect((await t.run((ctx) => ctx.db.get(asked.requestId)))!.state).toBe("new");

    // It happens again later the same day: the same incident, open again, and no longer called quiet.
    vi.setSystemTime(Date.now() + 2 * 60 * MINUTE);
    await a.as.mutation(api.clientFailures.report, { companyId: a.companyId, area: "setup.action", kind: "server", route: "/app/setup" });
    await check(t);
    expect(await open(t)).toHaveLength(1);
    const again = (await t.run((ctx) => ctx.db.get(incident._id)))!;
    expect(again).toMatchObject({ resolvedAt: 0, reopens: 1 });
    expect(again.closedQuiet).toBeUndefined();
  });

  it("a refusal, a conflict, one offline tab and one person's background failure still alert nobody", async () => {
    const t = start();
    await staffed(t);
    const a = await company(t, "owner-a", "Harbor Home Cleaning");
    const report = (area: string, kind: string) => a.as.mutation(api.clientFailures.report, { companyId: a.companyId, area, kind, route: "/app/setup" });
    for (const kind of ["invalid", "conflict", "limit", "plan", "not_allowed", "signed_out", "network"]) await report("setup.save", kind);
    await report("inbox.read", "server");
    await check(t);
    expect(await open(t)).toEqual([]);
    await t.action(internal.operations.sendStaffAlerts, {});
    expect(alertsSent()).toEqual([]);
  });

  it("a person who can't create a company, and a public form that fails, are reported without saying who or whose", async () => {
    const t = start();
    const signedIn = t.withIdentity(person("new-owner", { email: "new@owner.test" }));
    expect(await signedIn.mutation(api.clientFailures.reportSignup, { kind: "server" })).toEqual({ recorded: true });
    expect(await signedIn.mutation(api.clientFailures.reportSignup, { kind: "invalid" })).toEqual({ recorded: false });
    expect(await refusal(t.mutation(api.clientFailures.reportSignup, { kind: "server" }))).toBeTruthy();

    // The public form's report needs the web server's secret: a browser has no way in.
    expect(await refusal(t.mutation(api.clientFailures.reportPublicForm, { secret: "guess", form: "booking", kind: "server" }))).toBe("Not found.");
    expect(await t.mutation(api.clientFailures.reportPublicForm, { secret: SECRET, form: "booking", kind: "server" })).toEqual({ recorded: true });
    // The last step's report must come with a link that works.
    for (const form of ["booking_send", "application_send"] as const) expect(await t.mutation(api.clientFailures.reportPublicForm, { secret: SECRET, form, kind: "server", token: "not-a-link" })).toEqual({ recorded: false });

    const signals = await t.run((ctx) => ctx.db.query("opsSignals").collect());
    expect(signals.map((row) => row.source).sort()).toEqual(["form.booking|server|/b", "signup.company|server|/app"]);
    expect(JSON.stringify(signals)).not.toMatch(/new-owner|new@owner/);
    await check(t);
    expect((await open(t)).map((row) => [row.title, row.severity]).sort()).toEqual([["A booking couldn't be started", "high"], ["A company couldn't be created", "high"]]);

    // However many arrive, the table takes a bounded number and it stays one incident per form.
    for (let i = 0; i < 60; i += 1) await t.mutation(api.clientFailures.reportPublicForm, { secret: SECRET, form: "booking", kind: "server" });
    expect((await t.run((ctx) => ctx.db.query("opsSignals").collect())).filter((row) => row.source.startsWith("form.booking|"))).toHaveLength(40);
    await check(t);
    expect(await open(t)).toHaveLength(2);
  });

  it("an alert nobody could receive stays waiting, shows in Operations and turns the outside check red; a missing recipient shows before any alert", async () => {
    const t = start();
    const staff = await staffed(t);
    const a = await company(t, "owner-a", "Harbor Home Cleaning");
    expect((await staff.query(api.operations.overview, {})).alerts).toMatchObject({ delivering: true, recipients: 1, gap: null });

    await a.as.mutation(api.clientFailures.report, { companyId: a.companyId, area: "app.render", kind: "unknown", route: "/app" });
    await check(t);
    vi.stubEnv("EMAIL_PROVIDER", "");
    await t.action(internal.operations.sendStaffAlerts, {});
    vi.setSystemTime(NOW + 21 * MINUTE);
    const failing = await staff.query(api.operations.overview, {});
    expect(failing.alerts).toMatchObject({ delivering: false, problem: "No email service is set up on this backend." });
    expect((await t.run((ctx) => selfCheck(ctx, Date.now()))).reasons).toContain("alerts_undelivered");

    // Back again: the same alert goes out once, and the warning clears.
    vi.stubEnv("EMAIL_PROVIDER", "mock");
    await t.action(internal.operations.sendStaffAlerts, {});
    expect(alertsSent()).toHaveLength(1);
    expect((await staff.query(api.operations.overview, {})).alerts.delivering).toBe(true);

    // The settings that would keep a stopped trial from alerting anyone are said before they matter.
    await t.run(async (ctx) => void (await ctx.db.insert("alertSettings", { minSeverity: "critical", textCritical: true, cooldownMinutes: 60, updatedAt: Date.now(), updatedBy: (await ctx.db.query("staff").first())!._id })));
    expect((await staff.query(api.operations.overview, {})).alerts.gap).toContain("Only critical incidents alert");
  });

  it("another company sees nothing of it", async () => {
    const t = start();
    const a = await company(t, "owner-a", "Harbor Home Cleaning");
    const b = await company(t, "owner-b", "Other Cleaning");
    await a.as.mutation(api.clientFailures.report, { companyId: a.companyId, area: "setup.save", kind: "server", route: "/app/setup" });
    await check(t);
    const [incident] = await open(t);
    expect((await b.as.query(api.operations.issues, { companyId: b.companyId })).open).toEqual([]);
    expect(await refusal(b.as.query(api.operations.incident, { id: incident._id }))).toBe("Not found.");
    expect(await refusal(b.as.query(api.setupStatus.diagnose, { companyId: a.companyId }))).toBe("Not found.");
    expect(await refusal(b.as.mutation(api.clientFailures.report, { companyId: a.companyId, area: "setup.save", kind: "server", route: "/app/setup" }))).toBeTruthy();
  });
});
