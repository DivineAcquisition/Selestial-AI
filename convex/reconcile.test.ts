/**
 * Settling unconfirmed texts with the provider (convex/lib/operations/reconcile.ts), and the gaps ported
 * on top of Operations: a support session's background check is rechecked when it runs, public Google
 * writes wait out a suspension, and every company function is bound to the support session.
 */
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { mockOutbox, resetMockProvider } from "./lib/messaging/provider";
import { company, dispatchJob, refusal, type T } from "../tests/harness";
import { dispatchTestEnv, flush, setup } from "../tests/dispatchHarness";

const MINUTE = 60_000;
const admin = { subject: "user_ops_admin", email: "ops-admin@selestial.example", emailVerified: true, name: "Avery Admin", fva: [1, 1] };

/** A job confirmation to a cleaner who agreed to work texts, sent to a number the mock accepts and then loses the answer for. */
async function lostAnswer(s: Awaited<ReturnType<typeof setup>>, dedupeKey = "confirm-1") {
  const messageId = await s.t.run((ctx) => ctx.db.insert("messages", { companyId: s.companyId, purpose: "assignment_confirmed", channel: "sms", cleanerId: s.cleaners.Lena, to: s.phone.Lena, body: "You're confirmed for tomorrow at 9.", dedupeKey, status: "queued", attempts: 0, queuedAt: Date.now() }));
  await s.t.action(internal.messaging.deliver, { messageId }).catch(() => undefined);
  return messageId;
}

async function unconfirm(t: T, after: number) {
  vi.advanceTimersByTime(after);
  await t.mutation(internal.messaging.sweepStuck, {});
}

const check = (t: T) => t.mutation(internal.operations.runCheck, { check: "uncertain_messages" });
const incidentOf = (t: T, companyId: Id<"companies">) => t.run(async (ctx) => (await ctx.db.query("incidents").collect()).find((row) => row.key === `message_unconfirmed:${companyId}`) ?? null);

describe("Unconfirmed texts are settled with the provider, never sent twice", () => {
  let undo: () => void;
  beforeEach(() => {
    undo = dispatchTestEnv();
    resetMockProvider();
  });
  afterEach(() => undo());

  test("a provider that accepted and timed out replays its answer: one send, the record says sent", async () => {
    const s = await setup(["Lena"], { Lena: "+15550100006" });
    const messageId = await lostAnswer(s);
    expect(mockOutbox.map((row) => row.result)).toEqual(["accepted"]);
    await unconfirm(s.t, 6 * MINUTE);
    expect((await s.t.run((ctx) => ctx.db.get(messageId)))?.status).toBe("unconfirmed");

    // The monitor checks a fresh one by itself, under the message's own key.
    await check(s.t);
    expect(await incidentOf(s.t, s.companyId)).toMatchObject({ kind: "message_unconfirmed", state: "recovering" });
    await flush(s.t);
    const after = await s.t.run((ctx) => ctx.db.get(messageId));
    expect(after).toMatchObject({ status: "sent", providerMessageId: `mock-${messageId}` });
    expect(after?.replayedAt).toBeTypeOf("number");
    expect(mockOutbox.map((row) => row.result)).toEqual(["accepted", "replayed"]);
    // Settled by the record, not by the click: the next check closes the incident.
    await check(s.t);
    expect((await incidentOf(s.t, s.companyId))?.resolvedAt).toBeGreaterThan(0);
  });

  test("a check that runs out of tries on a busy provider leaves the text unconfirmed, never failed", async () => {
    const s = await setup(["Lena"], { Lena: "+15550100006" });
    const messageId = await lostAnswer(s);
    await unconfirm(s.t, 6 * MINUTE);
    // The check is under way and on its last try when the provider answers 429 / 5xx / 409 again.
    await s.t.run(async (ctx) => {
      const message = (await ctx.db.get(messageId))!;
      await ctx.db.patch(messageId, { status: "sending", attempts: 3, reconcile: { requestedAt: Date.now(), deadline: (message.attemptedAt ?? Date.now()) + 23 * 60 * MINUTE, by: "system" } });
    });
    await s.t.mutation(internal.messaging.settle, { messageId, result: { ok: false, retryable: true, problem: "The texting provider is busy (429)." } });
    const after = (await s.t.run((ctx) => ctx.db.get(messageId)))!;
    // The first attempt may have gone: it is not failed, nothing is released as "not sent", and it is not queued to go again.
    expect(after.status).toBe("unconfirmed");
    expect(after.failedAt).toBeUndefined();
    expect(after.reconcile).toBeUndefined();
    expect(after.problem).toContain("Not confirmed with the provider");
    const types = await s.t.run(async (ctx) => (await ctx.db.query("events").collect()).filter((row) => row.subject.id === messageId).map((row) => row.type));
    expect(types).not.toContain("message.failed");
    expect(mockOutbox.filter((row) => row.result !== "threw").map((row) => row.result)).toEqual(["accepted"]);
    // An ordinary send that runs out of tries still fails as before.
    const plain = await s.t.run((ctx) => ctx.db.insert("messages", { companyId: s.companyId, purpose: "assignment_confirmed", channel: "sms", cleanerId: s.cleaners.Lena, to: s.phone.Lena, body: "Second.", dedupeKey: "confirm-2", status: "sending", attempts: 3, attemptedAt: Date.now(), queuedAt: Date.now() }));
    await s.t.mutation(internal.messaging.settle, { messageId: plain, result: { ok: false, retryable: true, problem: "The texting provider is busy (429)." } });
    expect((await s.t.run((ctx) => ctx.db.get(plain)))?.status).toBe("failed");
  });

  test("work that moved on is not sent: Dispatch already offered the visit to someone else", async () => {
    const s = await setup(["Lena"], { Lena: "+15550100006" });
    await s.autonomous();
    await dispatchJob(s.as, s.companyId, s.place);
    await flush(s.t);
    await unconfirm(s.t, 6 * MINUTE);
    await check(s.t);
    await flush(s.t);
    const offer = await s.t.run(async (ctx) => (await ctx.db.query("messages").collect()).find((m) => m.purpose === "offer")!);
    expect(offer.status).toBe("unconfirmed");
    expect(offer.problem).toMatch(/Not checked with the provider: The link was closed/);
    expect(mockOutbox.map((row) => row.result)).toEqual(["accepted"]);
  });

  test("a suspension that lands before the check runs stops it, and the message stays unconfirmed", async () => {
    const s = await setup(["Lena"], { Lena: "+15550100006" });
    const messageId = await lostAnswer(s);
    await unconfirm(s.t, 6 * MINUTE);
    await check(s.t);
    await s.t.run((ctx) => ctx.db.patch(s.companyId, { suspendedAt: Date.now() }));
    await flush(s.t);
    const message = await s.t.run((ctx) => ctx.db.get(messageId));
    expect(message).toMatchObject({ status: "unconfirmed" });
    expect(message?.problem).toMatch(/Not checked with the provider/);
    expect(mockOutbox.map((row) => row.result)).toEqual(["accepted"]);
  });

  test("an older one waits for a person, who can check it or leave it; leaving sends nothing and stops tracking it", async () => {
    const s = await setup(["Lena"], { Lena: "+15550100006" });
    const first = await lostAnswer(s, "confirm-a");
    const second = await lostAnswer(s, "confirm-b");
    await unconfirm(s.t, 45 * MINUTE);
    vi.advanceTimersByTime(30 * MINUTE);
    await check(s.t);
    await flush(s.t);
    expect(mockOutbox.map((row) => row.result)).toEqual(["accepted", "accepted"]);
    const incident = (await incidentOf(s.t, s.companyId))!;
    expect(incident.state).toBe("needs_staff");
    // The owner's card offers the review, with the masked recipient and no message words.
    const issues = await s.as.query(api.operations.issues, { companyId: s.companyId });
    expect(issues.open[0].action).toMatchObject({ kind: "messages" });
    const rows = await s.as.query(api.operations.uncertainMessages, { companyId: s.companyId, incidentId: incident._id });
    expect(rows.map((row) => row.to)).toEqual(["…0006", "…0006"]);
    expect(JSON.stringify(rows)).not.toContain("confirmed for tomorrow");
    // Check one: the provider replays it. Leave the other.
    await s.as.mutation(api.operations.checkMessage, { companyId: s.companyId, messageId: first });
    await s.as.mutation(api.operations.leaveMessage, { companyId: s.companyId, messageId: second });
    await flush(s.t);
    expect((await s.t.run((ctx) => ctx.db.get(first)))?.status).toBe("sent");
    expect((await s.t.run((ctx) => ctx.db.get(second)))).toMatchObject({ status: "unconfirmed" });
    expect(mockOutbox.map((row) => row.result)).toEqual(["accepted", "accepted", "replayed"]);
    await check(s.t);
    expect((await incidentOf(s.t, s.companyId))?.resolvedAt).toBeGreaterThan(0);
  });

  test("past the provider's 24-hour window nothing can be checked, and another company can't act on it", async () => {
    const s = await setup(["Lena"], { Lena: "+15550100006" });
    const messageId = await lostAnswer(s);
    await unconfirm(s.t, 25 * 60 * MINUTE);
    await check(s.t);
    expect(await refusal(s.as.mutation(api.operations.checkMessage, { companyId: s.companyId, messageId }))).toMatch(/too late/);
    const other = await company(s.t, "owner-z", "Zeta");
    expect(await refusal(other.as.mutation(api.operations.checkMessage, { companyId: other.companyId, messageId }))).toBe("Not found.");
  });
});

describe("A support session's check is rechecked when it runs", () => {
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

  test("needs communications.send, and does not run once the session has ended", async () => {
    const s = await setup(["Lena"], { Lena: "+15550100006" });
    const staff = s.t.withIdentity(admin);
    const messageId = await lostAnswer(s);
    await unconfirm(s.t, 45 * MINUTE);
    await s.as.mutation(api.support.grantManage, { companyId: s.companyId, hours: 4 });
    const sessionId = await staff.mutation(api.support.start, { companyId: s.companyId, reason: "Owner asked about an unconfirmed text" });
    await staff.mutation(api.support.switchToManage, { sessionId, reason: "Check the unconfirmed confirmation text" });
    // Reaching a person is granted per person: an admin without it is refused.
    expect(await refusal(staff.mutation(api.operations.checkMessage, { companyId: s.companyId, supportSessionId: sessionId, messageId }))).toBe("Not allowed.");
    const me = (await staff.query(api.staff.list, {})).find((row) => row.email === admin.email)!;
    await staff.mutation(api.staff.grantCapability, { staffId: me.id, capability: "communications.send", reason: "Settles unconfirmed texts" });
    await staff.mutation(api.operations.checkMessage, { companyId: s.companyId, supportSessionId: sessionId, messageId });
    // The admin leaves before the scheduled send runs: nothing goes.
    await staff.mutation(api.support.exit, { sessionId });
    await flush(s.t);
    const message = await s.t.run((ctx) => ctx.db.get(messageId));
    expect(message).toMatchObject({ status: "unconfirmed" });
    expect(message?.problem).toMatch(/support session that asked for this check ended/);
    expect(mockOutbox.map((row) => row.result)).toEqual(["accepted"]);
  });
});

describe("A suspension holds public Google writes", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  test("a review reply waits while the company is suspended, and runs again once it is lifted", async () => {
    const t = (await import("../tests/harness")).start();
    const { companyId } = await company(t, "owner-a", "Alpha");
    const jobId = await t.run((ctx) => ctx.db.insert("googleJobs", { companyId, kind: "review_reply", key: "reply-1", status: "queued", payload: "{}", attempts: 0, nextAt: Date.now() - 1000, createdAt: Date.now(), updatedAt: Date.now() }));
    await t.run((ctx) => ctx.db.patch(companyId, { suspendedAt: Date.now() }));
    await t.mutation(internal.googleWork.tick, {});
    expect(await t.run((ctx) => ctx.db.get(jobId))).toMatchObject({ status: "queued", attempts: 0, lastError: expect.stringMatching(/Held/) });
    await t.run((ctx) => ctx.db.patch(companyId, { suspendedAt: undefined }));
    vi.advanceTimersByTime(16 * MINUTE);
    await t.mutation(internal.googleWork.tick, {});
    expect((await t.run((ctx) => ctx.db.get(jobId)))?.status).toBe("running");
  });
});

describe("Every company function is bound to the support session", () => {
  test("each public function that takes a companyId also takes supportSessionId, so it goes through the company builders", async () => {
    const modules = import.meta.glob(["./**/*.ts", "!./**/*.test.ts", "!./_generated/**", "!./lib/**"], { eager: true }) as Record<string, Record<string, unknown>>;
    const missing: string[] = [];
    for (const [path, mod] of Object.entries(modules)) {
      for (const [name, fn] of Object.entries(mod)) {
        if (typeof fn !== "function") continue;
        const f = fn as unknown as { isPublic?: boolean; exportArgs?: () => string };
        if (!f.isPublic || typeof f.exportArgs !== "function") continue;
        const args = JSON.parse(f.exportArgs()) as { type: string; value?: Record<string, unknown> };
        if (args.type === "object" && args.value && "companyId" in args.value && !("supportSessionId" in args.value)) missing.push(`${path}:${name}`);
      }
    }
    // Staff console functions that name a company, and joining before any membership exists. None runs inside a workspace.
    const outsideWorkspace = new Set(["./members.ts:join", "./compliance.ts:setRegistration", "./compliance.ts:setSuspended", "./requests.ts:route", "./messagingFunds.ts:supportCredit", "./support.ts:start", "./operations.ts:list", "./founding.ts:setExcludedFromCounts", "./economics.ts:company", "./economics.ts:recompute", "./developerStaff.ts:company", "./developerStaff.ts:decide", "./developerStaff.ts:setLimits", "./partners.ts:correctAttribution"]);
    // A member's own sign-in status, read before the workspace opens so a blocked member is told why. It
    // answers only an active member of that company, and only whether the rule is on and their sign-in meets it.
    outsideWorkspace.add("./teamSecurity.ts:mine");
    // Staff console: a company's business email suspension and daily limit (convex/emailAdmin.ts). Staff only, audited.
    outsideWorkspace.add("./emailAdmin.ts:setRestriction");
    outsideWorkspace.add("./emailAdmin.ts:setDailyLimit");
    // Refer & earn: whether to invite this person to their own partner profile. Personal, never a workspace action,
    // so a support session must not see it; it answers only the company's Owner, and only show or not.
    outsideWorkspace.add("./partners.ts:invitation");
    // Staff console: finance workspace, a company's billing timeline and its refresh. Staff only.
    outsideWorkspace.add("./staffFinance.ts:companyTimeline");
    outsideWorkspace.add("./staffFinance.ts:refreshCompany");
    // Staff console: a company's effective access, read only (convex/staffAccess.ts). Staff only.
    outsideWorkspace.add("./staffAccess.ts:effectiveAccess");
    // Staff console: a company's Enterprise contract, read by staff and written by staff admins (convex/enterprise.ts).
    outsideWorkspace.add("./enterprise.ts:forCompany");
    // Staff console: whether single sign-on is offered to a company (convex/singleSignOn.ts). Staff only, and recorded.
    for (const name of ["staffStatus", "setOpen", "staffTurnOff"]) outsideWorkspace.add(`./singleSignOn.ts:${name}`);
    outsideWorkspace.add("./enterprise.ts:saveDraft");
    // Staff console: looking again at one company's recurring bills (convex/recurringHealth.ts). Staff who may recover work only; it adds the records up and moves no money.
    outsideWorkspace.add("./recurringHealth.ts:tryAgain");
    // Staff console: Selestial Objectives for one company, its switch (admin only, recorded) and its status (staff only) (convex/objectives.ts).
    outsideWorkspace.add("./objectives.ts:setAvailability");
    outsideWorkspace.add("./objectives.ts:staffStatus");
    // Staff console: agents working together for one company, its rollout switch (admin only, with a note, recorded) and counts (convex/agentCollabWork.ts).
    outsideWorkspace.add("./agentCollabWork.ts:setAvailability");
    outsideWorkspace.add("./agentCollabWork.ts:staffStatus");
    // Staff console: switching Selestial Workflows on or off for one company (convex/workflows.ts). Staff admin only, audited.
    outsideWorkspace.add("./workflows.ts:setEnabled");
    // Staff console: one company's month against the AI ceiling, and which company's room a workspace uses (convex/aiBudget.ts). Staff admins only.
    outsideWorkspace.add("./aiBudget.ts:company");
    outsideWorkspace.add("./aiBudget.ts:shareBudget");
    // Staff console: outside assistants (MCP) for one company, the release switch (admin only, with a reason, audited) and counts (convex/mcpStaff.ts).
    outsideWorkspace.add("./mcpStaff.ts:status");
    outsideWorkspace.add("./mcpStaff.ts:setOpen");
    outsideWorkspace.add("./workflows.ts:staffStatus");
    outsideWorkspace.add("./workflows.ts:staffResults");
    // Staff console: why a company's workflows do or don't run, per workflow (convex/workflowsStaff.ts). Staff only, reads only.
    outsideWorkspace.add("./workflowsStaff.ts:diagnostics");
    // Staff console: where one company's setup stands, for support (convex/setupStatus.ts). Staff who may view workspaces
    // only; reads only, and answers counts, states and times: no answers, names, message text or amounts.
    outsideWorkspace.add("./setupStatus.ts:diagnose");
    // Staff console: marking a company as one of Selestial's own internal test companies (convex/intelligence/internal.ts). Staff admin only, kept.
    outsideWorkspace.add("./intelligence/api.ts:internalStatus");
    outsideWorkspace.add("./intelligence/api.ts:setInternal");
    // My Work: a cleaner's own sign-in (cleanerQuery/cleanerMutation), never a workspace member, so no support session can act through it.
    const cleanerSignIn = (name: string) => name.startsWith("./myWork.ts:");
    // Mobile: the cleaner's own notices (cleanerQuery/cleanerMutation, as My Work), and a phone's push
    // registration, which belongs to the signed-in person's own device and is re-checked against their membership or
    // binding. A support session never registers a phone.
    for (const name of ["cleanerNotices", "markCleanerNoticeRead", "markAllCleanerNoticesRead", "registerDevice"]) outsideWorkspace.add(`./mobile.ts:${name}`);
    expect(missing.filter((name) => !outsideWorkspace.has(name) && !cleanerSignIn(name))).toEqual([]);
  });
});
