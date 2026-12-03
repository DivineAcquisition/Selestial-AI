/**
 * Help & Support fixes (docs/support/00-architecture.md, Phase 4): every fix is previewed from live records,
 * runs only when a person confirms it, only once per press, only through the operation the product already
 * has for it with that operation's own permissions, and is recorded under who really made it.
 *
 * @vitest-environment edge-runtime
 */
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

import { addMember, company, refusal, start, type T } from "../tests/harness";
import { dispatchTestEnv, flush, setup as dispatchSetup } from "../tests/dispatchHarness";
import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { mockOutbox, resetMockProvider } from "./lib/messaging/provider";
import type { FixTarget } from "./lib/support/fixSchema";

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const admin = { subject: "user_fix_admin", email: "fix-admin@selestial.example", emailVerified: true, name: "Fran Fixer", fva: [1, 1] };
let keys = 0;
const key = () => `fix-key-${(keys += 1)}`;

type As = Awaited<ReturnType<typeof company>>["as"];

async function failedTask(t: T, companyId: Id<"companies">) {
  const now = Date.now();
  return t.run(async (ctx) => {
    const owner = (await ctx.db.query("members").withIndex("by_company", (q) => q.eq("companyId", companyId)).first())!;
    const activationId = await ctx.db.insert("activations", { companyId, focus: "sales", secondary: [], source: "setup", contextVersion: "v1", context: [], status: "partial", startedBy: owner._id, startedAt: now - HOUR, budget: { estimatedCredits: 1, ceilingCredits: 2, allowance: "none" }, noticed: {}, updatedAt: now - HOUR });
    return ctx.db.insert("activationTasks", { companyId, activationId, template: "sales.booking_page", agent: "sales", title: "Make a booking page", objective: "x", sources: [], expectedOutput: "x", prerequisites: [], authority: { action: null, words: "x" }, estimate: { credits: 1, externalCents: 0, words: "x" }, priority: 1, dependsOn: [], completion: "x", state: "failed", statusLine: "Failed after 3 tries", steps: [], outputs: [], attempts: 3, nextRunAt: now, charges: [], approvals: [], createdAt: now - HOUR, updatedAt: now - HOUR });
  });
}

async function openIncident(t: T, companyId: Id<"companies">) {
  const now = Date.now();
  return t.run((ctx) => ctx.db.insert("incidents", { key: `mailbox_reconnect:${companyId}`, check: "mailboxes", kind: "mailbox_reconnect", area: "connections", companyId, severity: "high", state: "waiting_owner", title: "Inbox needs reconnecting", impact: "x", nextAction: "x", related: [], occurrences: 1, recoveryAttempts: 0, firstSeenAt: now, lastSeenAt: now, lastCheckedAt: now, resolvedAt: 0, updatedAt: now }));
}

async function ask(as: As, companyId: Id<"companies">) {
  return as.mutation(api.supportRequests.create, {
    companyId,
    subject: "Booking page work failed",
    description: "The booking page step says it failed.",
    area: "other",
    kind: "problem",
    blocking: false,
    context: { page: "/app/first-work", browser: "Chrome", viewport: "1440×900", timezone: "America/Chicago" },
    references: [],
    attachmentIds: [],
    clientKey: key(),
  });
}

async function confirm(as: As, companyId: Id<"companies">, target: FixTarget, extra: Record<string, unknown> = {}) {
  const preview = await as.query(api.supportFixes.preview, { companyId, target, ...(extra.supportSessionId ? { supportSessionId: extra.supportSessionId as Id<"supportSessions"> } : {}) });
  return as.mutation(api.supportFixes.apply, { companyId, target, fingerprint: preview.fingerprint, clientKey: key(), via: "help", ...extra });
}

describe("Help & Support fixes", () => {
  beforeEach(() => {
    process.env.STAFF_BOOTSTRAP_EMAIL = admin.email;
    process.env.SUPPORT_ACCESS = "on";
    process.env.EMAIL_PROVIDER = "mock";
  });
  afterEach(() => {
    for (const name of ["STAFF_BOOTSTRAP_EMAIL", "SUPPORT_ACCESS", "EMAIL_PROVIDER"]) delete process.env[name];
  });

  test("the Owner previews failed first work, confirms once, and the fix is kept with before and after", async () => {
    const t = start();
    const { as: owner, companyId } = await company(t, "owner-fx", "Alpha");
    await t.run((ctx) => ctx.db.patch(companyId, { plan: "operate" }));
    const taskId = await failedTask(t, companyId);

    const available = await owner.query(api.supportFixes.available, { companyId });
    expect(available.map((row) => row.target)).toContainEqual({ kind: "retry_first_work", taskId });
    const target = { kind: "retry_first_work" as const, taskId };
    const preview = await owner.query(api.supportFixes.preview, { companyId, target });
    expect(preview).toMatchObject({ state: "ready", title: 'Try "Make a booking page" again', reasonRequired: false });
    expect(preview.before).toContainEqual({ label: "State", value: "Failed after 3 tries" });
    // Nothing ran yet: a preview only reads.
    expect((await t.run((ctx) => ctx.db.get(taskId)))!.state).toBe("failed");

    // A fingerprint from another moment is refused: nobody applies what they didn't see.
    expect(await refusal(owner.mutation(api.supportFixes.apply, { companyId, target, fingerprint: "failed:1", clientKey: key(), via: "help" }))).toContain("changed since you looked");

    const { requestId } = await ask(owner, companyId);
    const clientKey = key();
    const applied = await owner.mutation(api.supportFixes.apply, { companyId, target, fingerprint: preview.fingerprint, clientKey, via: "request", requestId, reason: "It failed overnight" });
    expect(applied).toMatchObject({ result: "started" });
    expect((await t.run((ctx) => ctx.db.get(taskId)))!.state).toBe("queued");
    // A second press of the same Confirm returns the first result and runs nothing again.
    const again = await owner.mutation(api.supportFixes.apply, { companyId, target, fingerprint: preview.fingerprint, clientKey, via: "request", requestId });
    expect(again.fixId).toBe(applied.fixId);
    expect(await t.run((ctx) => ctx.db.query("supportFixes").collect())).toHaveLength(1);
    // A new press on work that is already going has nothing to do.
    const now = await owner.query(api.supportFixes.preview, { companyId, target });
    expect(now).toMatchObject({ state: "nothing", words: "It's already going." });

    // The Owner's history and the request both show it, under the Owner's own name.
    const history = await owner.query(api.supportFixes.history, { companyId });
    expect(history).toHaveLength(1);
    expect(history[0]).toMatchObject({ who: expect.any(String), bySupport: false, reason: "It failed overnight", result: "started", via: "request" });
    expect(history[0].before).toEqual(preview.before);
    expect(history[0].request?.id).toBe(requestId);
    expect(await owner.query(api.supportFixes.forRequest, { companyId, requestId })).toHaveLength(1);
    const conversation = await owner.query(api.supportRequests.get, { companyId, requestId });
    expect(conversation.messages.at(-1)).toMatchObject({ author: "system", body: expect.stringContaining('confirmed a fix: Try "Make a booking page" again.') });
    // Staff answering the request see the fix the company made, with its reason.
    const desk = await t.withIdentity(admin).query(api.supportDesk.request, { requestId });
    expect(desk.fixes).toEqual([expect.objectContaining({ title: preview.title, bySupport: false, reason: "It failed overnight", result: "started" })]);
  });

  test("each fix keeps its operation's own permissions: Owner-only stays Owner-only, and Office can't act", async () => {
    const t = start();
    const { as: owner, companyId } = await company(t, "owner-perm", "Alpha");
    await t.run((ctx) => ctx.db.patch(companyId, { plan: "operate" }));
    const manager = await addMember(t, owner, companyId, "manager-perm", "manager");
    const office = await addMember(t, owner, companyId, "office-perm", "office");
    const taskId = await failedTask(t, companyId);
    const incidentId = await openIncident(t, companyId);

    const retry = { kind: "retry_first_work" as const, taskId };
    expect(await manager.query(api.supportFixes.preview, { companyId, target: retry })).toMatchObject({ state: "not_allowed", words: expect.stringContaining("Only the Owner") });
    expect(await refusal(confirm(manager, companyId, retry))).toContain("Only the Owner");
    expect((await t.run((ctx) => ctx.db.get(taskId)))!.state).toBe("failed");

    const recheck = { kind: "recheck_issue" as const, incidentId };
    expect(await manager.query(api.supportFixes.preview, { companyId, target: recheck })).toMatchObject({ state: "ready" });
    expect(await office.query(api.supportFixes.preview, { companyId, target: recheck })).toMatchObject({ state: "not_allowed" });
    expect(await refusal(confirm(office, companyId, recheck))).toContain("Owner or Manager");

    // Resuming an agent and changing what one may do are the Owner's.
    await owner.mutation(api.companies.pauseAgent, { companyId, agent: "sales" });
    expect(await manager.query(api.supportFixes.preview, { companyId, target: { kind: "resume_agent", agent: "sales" } })).toMatchObject({ state: "not_allowed" });
    expect(await manager.query(api.supportFixes.preview, { companyId, target: { kind: "change_level", action: "dispatch.send_reminder", level: "execute" } })).toMatchObject({ state: "not_allowed" });
    expect(await t.run((ctx) => ctx.db.query("supportFixes").collect())).toHaveLength(0);
  });

  test("another company's records read as not there, and can't be fixed", async () => {
    const t = start();
    const a = await company(t, "owner-a-x", "Alpha");
    const b = await company(t, "owner-b-x", "Beta");
    const taskId = await failedTask(t, a.companyId);
    const incidentId = await openIncident(t, a.companyId);
    for (const target of [{ kind: "retry_first_work" as const, taskId }, { kind: "recheck_issue" as const, incidentId }]) {
      expect(await b.as.query(api.supportFixes.preview, { companyId: b.companyId, target })).toMatchObject({ state: "gone" });
      expect(await refusal(confirm(b.as, b.companyId, target))).toContain("isn't there any more");
    }
    expect((await b.as.query(api.supportFixes.available, { companyId: b.companyId })).length).toBe(0);
    // A request that isn't the caller's can't be named on a fix either.
    const { requestId } = await (async () => {
      await t.run((ctx) => ctx.db.patch(a.companyId, { plan: "operate" }));
      return ask(a.as, a.companyId);
    })();
    await b.as.mutation(api.companies.pauseAgent, { companyId: b.companyId, agent: "sales" });
    expect(await refusal(confirm(b.as, b.companyId, { kind: "resume_agent", agent: "sales" }, { requestId }))).toBe("Not found.");
  });

  test("resuming an agent and changing a level go through the same rules as their own pages", async () => {
    const t = start();
    const { as: owner, companyId } = await company(t, "owner-set", "Alpha");
    await owner.mutation(api.companies.pauseAgent, { companyId, agent: "sales" });
    const resume = { kind: "resume_agent" as const, agent: "sales" as const };
    expect(await owner.query(api.supportFixes.preview, { companyId, target: resume })).toMatchObject({ state: "ready", before: [{ label: "Sales", value: "Paused" }] });
    expect(await confirm(owner, companyId, resume)).toMatchObject({ result: "done" });
    expect((await t.run((ctx) => ctx.db.get(companyId)))!.pausedAgents).toEqual([]);
    expect(await owner.query(api.supportFixes.preview, { companyId, target: resume })).toMatchObject({ state: "nothing" });

    const raise = { kind: "change_level" as const, action: "dispatch.send_reminder", level: "execute" as const };
    const preview = await owner.query(api.supportFixes.preview, { companyId, target: raise });
    expect(preview.state).toBe("ready");
    expect(preview.after[0].value).toBe(preview.title.split(" → ")[1]);
    await confirm(owner, companyId, raise);
    const row = await t.run(async (ctx) => (await ctx.db.query("permissions").collect()).find((p) => p.action === "dispatch.send_reminder"));
    expect(row?.level).toBe("execute");
    // What the Permissions page refuses, a fix refuses too.
    expect(await owner.query(api.supportFixes.preview, { companyId, target: { kind: "change_level", action: "retention.refund_above_limit", level: "execute" } })).toMatchObject({ state: "nothing", words: expect.stringContaining("can't be set above") });
    expect(await owner.query(api.supportFixes.preview, { companyId, target: { kind: "change_level", action: "person.pay_run", level: "execute" } })).toMatchObject({ state: "gone" });
  });

  test("re-checking closes an issue only when its own check finds the problem gone", async () => {
    const t = start();
    const { as: owner, companyId } = await company(t, "owner-chk", "Alpha");
    const incidentId = await openIncident(t, companyId);
    const target = { kind: "recheck_issue" as const, incidentId };
    const result = await confirm(owner, companyId, target);
    const incident = (await t.run((ctx) => ctx.db.get(incidentId)))!;
    // No inbox is connected any more, so the reconnect issue is gone: closed by its check, not by the click.
    expect(result.result).toBe("done");
    expect(incident.resolvedAt).toBeGreaterThan(0);
    // Already fixed: nothing left to check.
    expect(await owner.query(api.supportFixes.preview, { companyId, target })).toMatchObject({ state: "nothing", words: "This issue is already fixed." });
    const fix = (await t.run((ctx) => ctx.db.query("supportFixes").collect()))[0];
    expect(fix).toMatchObject({ result: result.result, target });
  });

  test("staff fix inside a Manage session, with a reason, recorded as themselves; Owner-only fixes stay closed", async () => {
    const t = start();
    const { as: owner, companyId } = await company(t, "owner-staff", "Alpha");
    const taskId = await failedTask(t, companyId);
    await openIncident(t, companyId);
    const staff = t.withIdentity(admin);
    const supportSessionId = await staff.mutation(api.support.start, { companyId, reason: "Owner reported failed first work" });
    const target = { kind: "retry_first_work" as const, taskId };

    // View mode previews, and says it can't apply.
    expect(await staff.query(api.supportFixes.preview, { companyId, supportSessionId, target })).toMatchObject({ state: "not_allowed", reasonRequired: true, words: expect.stringContaining("view only") });
    await staff.mutation(api.support.switchToManage, { sessionId: supportSessionId, reason: "Retry the failed booking page work" });
    const preview = await staff.query(api.supportFixes.preview, { companyId, supportSessionId, target });
    expect(preview.state).toBe("ready");
    // A reason is required from staff.
    expect(await refusal(staff.mutation(api.supportFixes.apply, { companyId, supportSessionId, target, fingerprint: preview.fingerprint, clientKey: key(), via: "help" }))).toContain("Say why");
    await staff.mutation(api.supportFixes.apply, { companyId, supportSessionId, target, fingerprint: preview.fingerprint, clientKey: key(), via: "help", reason: "Booking page failed on a provider timeout" });
    expect((await t.run((ctx) => ctx.db.get(taskId)))!).toMatchObject({ state: "queued", statusLine: "Queued again by Selestial Support." });

    const after = await t.run(async (ctx) => ({ fixes: await ctx.db.query("supportFixes").collect(), events: await ctx.db.query("supportEvents").collect(), staff: (await ctx.db.query("staff").collect())[0] }));
    expect(after.fixes[0].actor).toEqual({ kind: "staff", staffId: after.staff._id, sessionId: supportSessionId });
    // The session's change list (the Owner's one-per-session summary) names the fix.
    expect(after.events.find((row) => row.kind === "change")).toMatchObject({ summary: "tried failed first agent work again (Help & Support fix)", staffId: after.staff._id });
    const history = await owner.query(api.supportFixes.history, { companyId });
    expect(history[0]).toMatchObject({ who: "Selestial Support", bySupport: true, reason: "Booking page failed on a provider timeout" });

    // Only the company resumes an agent or changes what one may do; staff can't, even in Manage.
    await owner.mutation(api.companies.pauseAgent, { companyId, agent: "sales" });
    const resume = { kind: "resume_agent" as const, agent: "sales" as const };
    expect(await staff.query(api.supportFixes.preview, { companyId, supportSessionId, target: resume })).toMatchObject({ state: "not_allowed", words: expect.stringContaining("Only the company resumes") });
    expect(await refusal(confirm(staff, companyId, resume, { supportSessionId, reason: "Resume sales for the owner" }))).toContain("Only the company resumes");
    expect((await t.run((ctx) => ctx.db.get(companyId)))!.pausedAgents).toEqual(["sales"]);
  });
});

describe("A fix for an unconfirmed text settles it with the provider, never sending twice", () => {
  let undo: () => void;
  beforeEach(() => {
    undo = dispatchTestEnv();
    resetMockProvider();
    process.env.STAFF_BOOTSTRAP_EMAIL = admin.email;
    process.env.SUPPORT_ACCESS = "on";
  });
  afterEach(() => {
    undo();
    delete process.env.STAFF_BOOTSTRAP_EMAIL;
    delete process.env.SUPPORT_ACCESS;
  });

  test("the Owner's check replays the provider's answer; staff need the per-person communications grant", async () => {
    const s = await dispatchSetup(["Lena"], { Lena: "+15550100006" });
    const messageId = await s.t.run((ctx) => ctx.db.insert("messages", { companyId: s.companyId, purpose: "assignment_confirmed", channel: "sms", cleanerId: s.cleaners.Lena, to: s.phone.Lena, body: "You're confirmed for tomorrow at 9.", dedupeKey: "confirm-fix", status: "queued", attempts: 0, queuedAt: Date.now() }));
    await s.t.action(internal.messaging.deliver, { messageId }).catch(() => undefined);
    vi.advanceTimersByTime(45 * MINUTE);
    await s.t.mutation(internal.messaging.sweepStuck, {});
    vi.advanceTimersByTime(30 * MINUTE);
    await s.t.mutation(internal.operations.runCheck, { check: "uncertain_messages" });
    await flush(s.t);
    expect((await s.t.run((ctx) => ctx.db.get(messageId)))?.status).toBe("unconfirmed");

    const target = { kind: "check_message" as const, messageId };
    const available = await s.as.query(api.supportFixes.available, { companyId: s.companyId });
    expect(available.map((row) => row.target)).toContainEqual(target);
    const preview = await s.as.query(api.supportFixes.preview, { companyId: s.companyId, target });
    expect(preview.before).toContainEqual({ label: "To", value: "…0006" });
    // The words of the text are never part of a preview.
    expect(JSON.stringify(preview)).not.toContain("confirmed for tomorrow");

    // Staff in Manage without the per-person grant are refused.
    const staff = s.t.withIdentity(admin);
    const supportSessionId = await staff.mutation(api.support.start, { companyId: s.companyId, reason: "Owner asked about an unconfirmed text" });
    await s.as.mutation(api.support.grantManage, { companyId: s.companyId, hours: 4 });
    await staff.mutation(api.support.switchToManage, { sessionId: supportSessionId, reason: "Check the unconfirmed confirmation text" });
    expect(await staff.query(api.supportFixes.preview, { companyId: s.companyId, supportSessionId, target })).toMatchObject({ state: "not_allowed" });
    expect(await refusal(confirm(staff, s.companyId, target, { supportSessionId, reason: "Settle the unconfirmed text" }))).toContain("can't make this change");

    expect(await confirm(s.as, s.companyId, target)).toMatchObject({ result: "started" });
    await flush(s.t);
    expect((await s.t.run((ctx) => ctx.db.get(messageId)))?.status).toBe("sent");
    expect(mockOutbox.map((row) => row.result)).toEqual(["accepted", "replayed"]);
    // Settled: there is nothing left to check, and nothing is sent again.
    expect(await s.as.query(api.supportFixes.preview, { companyId: s.companyId, target })).toMatchObject({ state: "nothing" });
    expect(await refusal(confirm(s.as, s.companyId, target))).toContain("isn't waiting on a check");
    expect(mockOutbox.map((row) => row.result)).toEqual(["accepted", "replayed"]);
  });
});
