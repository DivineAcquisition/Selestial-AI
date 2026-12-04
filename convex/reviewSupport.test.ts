/**
 * Platform review (P2-089, P3-069, P3-070, P3-071, P3-072, P3-073, P4-092, P4-093): Help & Support. The Owner's credit
 * figures stay out of what Managers read, account health shows a fresh failure, urgent requests are texted to on-call
 * staff once and even with a backlog, the staff queue keeps old open requests, one sender can't close help@ or use up a
 * request's reply limit, and "Contact support" never returns a request the Manager can't open. Each test failed before
 * its repair. The model is the scripted mock, email is the mock provider or unset, and texting has no sender.
 *
 * @vitest-environment edge-runtime
 */
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

import { addMember, company, drainScheduled, person, start, type T } from "../tests/harness";
import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { mockChat } from "./lib/chat/model";
import { mockEmailOutbox } from "./lib/email/provider";
import { mockNotices } from "./lib/messaging/email";

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;
const DOMAIN = "reply.selestial.test";

type As = ReturnType<T["withIdentity"]>;

async function paid(t: T, companyId: Id<"companies">) {
  await t.run((ctx) => ctx.db.patch(companyId, { plan: "operate" }));
}

let keys = 0;
const key = () => `review-key-${(keys += 1)}`;

async function ask(as: As, companyId: Id<"companies">, extra: Partial<{ subject: string; area: "imports" | "billing_plan" | "other"; blocking: boolean }> = {}) {
  return as.mutation(api.supportRequests.create, {
    companyId,
    subject: extra.subject ?? "Import stopped halfway",
    description: "My client import stopped at 40 rows.",
    area: extra.area ?? "imports",
    kind: "problem",
    blocking: extra.blocking ?? false,
    context: { page: "/app/migration", browser: "Chrome 131 on macOS", viewport: "1440×900", timezone: "America/Chicago" },
    references: [],
    attachmentIds: [],
    clientKey: key(),
  });
}

async function staff(t: T, subject: string, extra: Record<string, unknown> = {}) {
  const who = { subject, email: `${subject}@selestial.test`, name: "Dana Desk" };
  const staffId = await t.run((ctx) => ctx.db.insert("staff", { userId: who.subject, email: who.email, name: who.name, role: "support", status: "active", addedAt: Date.now(), addedBy: "console", ...extra } as never));
  return { as: t.withIdentity(person(who.subject, { email: who.email, name: who.name })), staffId: staffId as Id<"staff"> };
}

async function ownerMember(t: T, companyId: Id<"companies">) {
  return t.run(async (ctx) => (await ctx.db.query("members").withIndex("by_company", (q) => q.eq("companyId", companyId)).first())!);
}

describe("Help & Support", () => {
  beforeEach(() => {
    process.env.CHAT_MODEL = "mock";
    mockChat.script = [];
    mockChat.seen = [];
    mockChat.fallbackScript = [];
    mockChat.fallbackSeen = [];
    mockChat.onRespond = null;
    mockEmailOutbox.length = 0;
    mockNotices.length = 0;
  });
  afterEach(() => {
    vi.useRealTimers();
    for (const name of ["CHAT_MODEL", "EMAIL_PROVIDER", "SUPPORT_EMAILS", "SUPPORT_REPLY_DOMAIN"]) delete process.env[name];
  });

  // P2-089. Before the repair: when the Owner asked the assistant about credits and sent the conversation to the team
  // (not shared), the "What used credits" card was copied into the request's description and first message, which
  // Managers read. Managers never see credit figures; the team still reads every check.
  test("an Owner's credit usage checked by the assistant is not shown to Managers after escalation", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(Date.parse("2026-12-03T15:00:00Z"));
    const t = start();
    const { as: owner, companyId } = await company(t, "owner-a1", "Alpha Cleaning");
    await paid(t, companyId);
    const manager = await addMember(t, owner, companyId, "manager-a1", "manager");
    await t.run((ctx) => ctx.db.insert("aiExecutions", { companyId, env: "sandbox", key: "e-credit-1", agent: "recruiter", task: "applicant_evaluation", units: 1, rateCardVersion: "v1", rate: 1234, credits: 1234, charged: 1234, autonomous: true, state: "completed", lockAttempts: 0, settlement: "unverified", settleAttempts: 0, createdAt: Date.now() - DAY, updatedAt: Date.now() - DAY } as never));

    mockChat.script = [{ toolCalls: [{ name: "credit_usage", input: {} }] }, { text: "The Recruiter used most of your credits." }];
    const sent = await owner.mutation(api.supportAssistant.ask, { companyId, text: "Why is the Recruiter using so many credits?", clientKey: key() });
    await t.finishAllScheduledFunctions(vi.runAllTimers);
    if (!sent.ok) throw new Error(`refused: ${sent.words}`);
    // The Owner saw the figure (the tool ran for the Owner).
    expect(JSON.stringify(await owner.query(api.supportAssistant.conversation, { companyId, requestId: sent.requestId }))).toContain("1,234 credits");

    await owner.mutation(api.supportAssistant.escalate, { companyId, requestId: sent.requestId, issue: "The Recruiter is using a lot of credits.", unknown: "", impact: "", nextStep: "", area: "recruiter", blocking: false, shareConversation: false, shareStatus: false });
    const seenByManager = await manager.query(api.supportRequests.get, { companyId, requestId: sent.requestId });
    expect(JSON.stringify(seenByManager)).not.toContain("1,234 credits");
  });

  // P3-069. Before the repair: account health read the company's first 20 failed tasks by their old run time and
  // only then kept the last 14 days, so with 20 older failures a fresh one went unread and health said "working normally".
  test("a fresh agent failure shows on account health even when older failures exist", async () => {
    const t = start();
    const { as: owner, companyId } = await company(t, "owner-b1", "Bravo Cleaning");
    await paid(t, companyId);
    const now = Date.now();
    await t.run(async (ctx) => {
      const member = (await ctx.db.query("members").withIndex("by_company", (q) => q.eq("companyId", companyId)).first())!;
      const activationId = await ctx.db.insert("activations", { companyId, focus: "sales", secondary: [], source: "setup", contextVersion: "v1", context: [], status: "partial", startedBy: member._id, startedAt: now - 60 * DAY, budget: { estimatedCredits: 1, ceilingCredits: 2, allowance: "none" }, noticed: {}, updatedAt: now - 60 * DAY });
      const task = (at: number, title: string) => ({ companyId, activationId, template: "sales.booking_page", agent: "sales", title, objective: "x", sources: [], expectedOutput: "x", prerequisites: [], authority: { action: null, words: "x" }, estimate: { credits: 1, externalCents: 0, words: "x" }, priority: 1, dependsOn: [], completion: "x", state: "failed", statusLine: "Couldn't finish after 3 tries.", steps: [], outputs: [], attempts: 3, nextRunAt: at, charges: [], approvals: [], createdAt: at, updatedAt: at });
      for (let i = 0; i < 20; i += 1) await ctx.db.insert("activationTasks", task(now - 40 * DAY + i, `Old work ${i}`) as never);
      await ctx.db.insert("activationTasks", task(now - HOUR, "Make a booking page") as never);
    });
    const health = await owner.query(api.supportHealth.overview, { companyId });
    const agents = health.rows.find((row) => row.key === "agents")!;
    expect(agents.summary).not.toBe("Your agents are working normally.");
    expect(agents.tone).toBe("problem");
  });

  // P3-070. Before the repair: the on-call text was keyed to the shape of the grouped email's batch. While staff email
  // couldn't go, the urgent alert stayed in the batch, and every later alert texted the same request again.
  test("one urgent request is texted to on-call staff once, not again for each later alert", async () => {
    const t = start();
    const { as: owner, companyId } = await company(t, "owner-c1", "Charlie Cleaning");
    await paid(t, companyId);
    const { staffId } = await staff(t, "desk-c1", { alertPhone: "+15125550199", alertPhoneVerifiedAt: Date.now() });

    await ask(owner, companyId, { blocking: true, subject: "Nothing works" });
    await drainScheduled(t);
    await ask(owner, companyId, { subject: "A small question" });
    await drainScheduled(t);
    await ask(owner, companyId, { subject: "Another small question" });
    await drainScheduled(t);

    const texts = await t.run(async (ctx) => (await ctx.db.query("platformMessages").collect()).filter((row) => row.kind === "internal_alert" && row.staffId === staffId));
    expect(texts.length).toBe(1);
  });

  // P3-071. Before the repair: urgent requests were texted from the grouped email's batch, the 100 oldest waiting
  // alerts. With 100 alerts waiting (email down), a new blocking request was never read, so never texted.
  test("a blocking request is texted to on-call staff even when 100 older alerts are waiting", async () => {
    const t = start();
    process.env.SUPPORT_REPLY_DOMAIN = DOMAIN;
    const { as: owner, companyId } = await company(t, "owner-h1", "Hotel Cleaning");
    await paid(t, companyId);
    const { staffId } = await staff(t, "desk-h1", { alertPhone: "+15125550198", alertPhoneVerifiedAt: Date.now() });
    for (let i = 0; i < 100; i += 1) await t.mutation(internal.salesInbound.receive, { providerId: `resend-in:h-${i}`, from: `person${i}@outside.example`, recipients: [`help@${DOMAIN}`], subject: "Help", text: "Please help.", automatic: false, failedAuthentication: false, receivedAt: Date.now() });

    await ask(owner, companyId, { blocking: true, subject: "Nothing works" });
    await drainScheduled(t);

    const texts = await t.run(async (ctx) => (await ctx.db.query("platformMessages").collect()).filter((row) => row.kind === "internal_alert" && row.staffId === staffId));
    expect(texts.length).toBe(1);
  });

  // P3-072. Before the repair: the staff queue and its counts read the 500 most recently updated requests of any state.
  // Resolved requests stay with the team for good, so the open request waiting longest dropped out of the queue.
  test("an old open request stays in the staff queue after 500 newer resolved ones", async () => {
    const t = start();
    const { companyId } = await company(t, "owner-d1", "Delta Cleaning");
    await paid(t, companyId);
    const { as: desk } = await staff(t, "desk-d1");
    const requester = await ownerMember(t, companyId);
    const now = Date.now();
    const base = (i: number, at: number) => ({ companyId, reference: `S-D${String(i).padStart(5, "0")}`, stage: "team", requesterId: requester._id, subject: `Request ${i}`, description: "x", category: "problem", area: "imports", blocking: false, priority: "normal", source: "app", context: {}, references: [], replyKey: `${String(i).padStart(32, "0")}`, createdAt: at, updatedAt: at, reopenedCount: 0, awaitingStaff: false });
    const oldOpen = await t.run(async (ctx) => {
      const id = await ctx.db.insert("supportRequests", { ...base(0, now - 20 * DAY), state: "new", awaitingStaff: true } as never);
      for (let i = 1; i <= 500; i += 1) await ctx.db.insert("supportRequests", { ...base(i, now - 10 * DAY + i * 1000), state: "resolved", resolvedAt: now - 10 * DAY + i * 1000 } as never);
      return id;
    });
    const unassigned = await desk.query(api.supportDesk.queue, { view: "unassigned" });
    expect(unassigned.map((row) => row.id)).toContain(oldOpen);
    expect((await desk.query(api.supportDesk.counts, {}))!.unassigned).toBe(1);
  });

  // P4-093. Before the repair: "Contact support" on an issue card returned any open request linked to the incident,
  // including the Owner's billing request, which the Manager then couldn't open ("Not found.").
  test("Contact support on an issue card never returns a request the Manager can't open", async () => {
    const t = start();
    const { as: owner, companyId } = await company(t, "owner-e1", "Echo Cleaning");
    await paid(t, companyId);
    const manager = await addMember(t, owner, companyId, "manager-e1", "manager");
    const { as: desk } = await staff(t, "desk-e1");
    const member = await ownerMember(t, companyId);
    const incidentId = await t.run((ctx) =>
      ctx.db.insert("incidents", { key: `mailbox:${companyId}`, check: "agent_work", kind: "mailbox_reconnect", companyId, area: "connections", severity: "high", state: "waiting_owner", title: "Hiring inbox disconnected", impact: "New applicants aren't read.", nextAction: "Reconnect", firstSeenAt: Date.now(), lastSeenAt: Date.now(), lastCheckedAt: Date.now(), resolvedAt: 0, related: [{ table: "members", id: member._id }], occurrences: 1, recoveryAttempts: 0, updatedAt: Date.now() } as never),
    );
    const billing = await ask(owner, companyId, { area: "billing_plan", subject: "Charged twice this month" });
    await desk.mutation(api.supportDesk.linkIncident, { requestId: billing.requestId, incidentId: incidentId as Id<"incidents"> });

    const result = await manager.mutation(api.supportRequests.fromIssue, { companyId, incidentId: incidentId as Id<"incidents">, clientKey: "issue-key-e1" });
    expect(result.kind).toBe("request");
    if (result.kind !== "request") return;
    expect(result.requestId).not.toBe(billing.requestId);
    expect(await manager.query(api.supportRequests.get, { companyId, requestId: result.requestId }).then(() => "opened", (error) => `refused: ${error}`)).toBe("opened");
  });

  // P3-073. Before the repair: help@ had one shared 500-a-day limit and nothing per sender, so one address could use it
  // up and the next person's mail (an Owner locked out of the app) was dropped.
  test("a flood from one address to help@ doesn't drop another person's mail", { timeout: 120_000 }, async () => {
    const t = start();
    process.env.SUPPORT_REPLY_DOMAIN = DOMAIN;
    const mail = (providerId: string, from: string) => t.mutation(internal.salesInbound.receive, { providerId, from, recipients: [`help@${DOMAIN}`], subject: "Help", text: "Please help.", automatic: false, failedAuthentication: false, receivedAt: Date.now() });
    for (let i = 0; i < 500; i += 1) await mail(`resend-in:flood-${i}`, "flood@spam.example");
    expect(await mail("resend-in:real-1", "Pat <pat@outside.example>")).toEqual({ taken: true, why: "help_inbox" });
  });

  // P4-092. Before the repair: every email to a request's reply address counted against one limit before the sender
  // was checked, so 30 emails from someone else in an hour dropped the customer's own reply.
  test("unverified mail to a reply address can't use up the limit for the customer's own reply", async () => {
    const t = start();
    process.env.SUPPORT_REPLY_DOMAIN = DOMAIN;
    const { as: owner, companyId } = await company(t, "owner-g1", "Golf Cleaning");
    await paid(t, companyId);
    const { requestId } = await ask(owner, companyId);
    const replyKey = (await t.run((ctx) => ctx.db.get(requestId)))!.replyKey;
    const mail = (providerId: string, from: string) => t.mutation(internal.salesInbound.receive, { providerId, from, recipients: [`s-${replyKey}@${DOMAIN}`], subject: "Re: your request", text: "Any news?", automatic: false, failedAuthentication: false, receivedAt: Date.now() });
    for (let i = 0; i < 30; i += 1) expect((await mail(`resend-in:cc-${i}`, "colleague@other.example")).why).toBe("unverified_sender");
    expect(await mail("resend-in:owner-1", "Owner <owner-g1@example.com>")).toEqual({ taken: true, why: "reply" });
  });
});

