/**
 * Help & Support, end to end (docs/support/00-architecture.md, "Verifying the whole experience"): the scenarios the
 * support plan names, each walked through the real functions in the order a person would meet them, across
 * phases 1 to 4. Scenarios already proved in a phase's own suite are listed in the doc with where; this file
 * holds the journeys that cross phases and the ones no phase covered alone.
 *
 * Nothing leaves the test: email goes to the mock outbox, the model is the scripted mock, billing is the fake.
 *
 * @vitest-environment edge-runtime
 */
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

import { billing } from "../tests/setupBilling";
import { company, person, refusal, start, type T } from "../tests/harness";
import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { mockChat } from "./lib/chat/model";
import { mockNotices } from "./lib/messaging/email";
import { EXPORT_TABLES, NOT_EXPORTED } from "./lib/trust/exportTables";

const NOW = Date.parse("2026-12-03T15:00:00Z");
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const DOMAIN = "reply.selestial.test";
const admin = { subject: "user_scenario_admin", email: "scenario-admin@selestial.example", emailVerified: true, name: "Sam Admin", fva: [1, 1] };

type As = Awaited<ReturnType<typeof company>>["as"];
let keys = 0;
const key = (prefix = "scenario") => `${prefix}-key-${(keys += 1)}`;
const settle = (t: T) => t.finishAllScheduledFunctions(vi.runAllTimers);

async function onPlan(t: T, companyId: Id<"companies">, plan: "operate" | "recruiter") {
  await t.run((ctx) => ctx.db.patch(companyId, { plan }));
}

async function staffAs(t: T, subject: string, role: "admin" | "support" | "reviewer") {
  const who = { subject, email: `${subject}@selestial.test`, name: subject === "desk" ? "Robin Desk" : subject };
  await t.run((ctx) => ctx.db.insert("staff", { userId: who.subject, email: who.email, name: who.name, role, status: "active", addedAt: Date.now(), addedBy: "console" }));
  return t.withIdentity(person(who.subject, { email: who.email, name: who.name }));
}

async function ask(as: As, companyId: Id<"companies">, extra: Partial<{ subject: string; description: string; area: "billing_plan" | "recruiter" | "imports" | "other" }> = {}) {
  return as.mutation(api.supportRequests.create, {
    companyId,
    subject: extra.subject ?? "Something isn't working",
    description: extra.description ?? "It stopped this morning.",
    area: extra.area ?? "other",
    kind: "problem",
    blocking: false,
    context: { page: "/app", browser: "Safari on iPhone", viewport: "390×844", timezone: "America/Chicago" },
    references: [],
    attachmentIds: [],
    clientKey: key("request"),
  });
}

/** An email arriving at Selestial's inbound address, as the email service's webhook hands it over. */
function email(t: T, fields: { providerId: string; from: string; to: string; text: string; receivedAt: number }) {
  return t.mutation(internal.salesInbound.receive, { providerId: fields.providerId, from: fields.from, recipients: [fields.to], subject: "Re: your request", text: fields.text, automatic: false, failedAuthentication: false, receivedAt: fields.receivedAt });
}

const replyAddress = async (t: T, requestId: Id<"supportRequests">) => `s-${(await t.run((ctx) => ctx.db.get(requestId)))!.replyKey}@${DOMAIN}`;

describe("Help & Support, end to end", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
    process.env.EMAIL_PROVIDER = "mock";
    process.env.SUPPORT_EMAILS = "on";
    process.env.SUPPORT_REPLY_DOMAIN = DOMAIN;
    process.env.CHAT_MODEL = "mock";
    process.env.STAFF_BOOTSTRAP_EMAIL = admin.email;
    process.env.SUPPORT_ACCESS = "on";
    mockNotices.length = 0;
    mockChat.script = [];
    mockChat.seen = [];
    mockChat.fallbackScript = [];
    mockChat.fallbackSeen = [];
    mockChat.onRespond = null;
  });
  afterEach(() => {
    vi.useRealTimers();
    for (const name of ["EMAIL_PROVIDER", "SUPPORT_EMAILS", "SUPPORT_REPLY_DOMAIN", "CHAT_MODEL", "SUPPORT_ASSISTANT", "STAFF_BOOTSTRAP_EMAIL", "SUPPORT_ACCESS"]) delete process.env[name];
  });

  test("a Recruiter-only company asks the assistant, sends it to the team, answers by email, and reopens it", async () => {
    const t = start();
    const { as: owner, companyId } = await company(t, "owner-rec", "Recruit Only Co");
    await onPlan(t, companyId, "recruiter");

    // The assistant answers from a check, and the Owner sends it to the team with an edited summary.
    expect(await owner.query(api.supportAssistant.availability, { companyId })).toMatchObject({ state: "on", accountTools: true });
    mockChat.script = [{ toolCalls: [{ name: "agent_settings", input: { agent: "recruiter" } }] }, { text: "Recruiter is on. I can't see why applications stopped." }];
    const asked = await owner.mutation(api.supportAssistant.ask, { companyId, text: "The Recruiter stopped reading new applications", clientKey: key() });
    await settle(t);
    if (!asked.ok) throw new Error(asked.words);
    const requestId = asked.requestId;
    process.env.SUPPORT_ASSISTANT = "off";
    await owner.mutation(api.supportAssistant.prepareEscalation, { companyId, requestId });
    const sent = await owner.mutation(api.supportAssistant.escalate, { companyId, requestId, issue: "The Recruiter stopped reading new applications.", unknown: "Why.", impact: "No applicants since Monday.", nextStep: "", area: "recruiter", blocking: true, shareConversation: false, shareStatus: true });
    delete process.env.SUPPORT_ASSISTANT;

    // The team finds it in the queue and asks for something.
    const desk = await staffAs(t, "desk", "support");
    expect((await desk.query(api.supportDesk.queue, { view: "open" })).map((row) => [row.reference, row.area, row.priority])).toEqual([[sent.reference, "recruiter", "high"]]);
    vi.advanceTimersByTime(20 * MINUTE);
    await desk.mutation(api.supportDesk.reply, { requestId, body: "Which inbox does the Recruiter read?", asksForInfo: true });
    await settle(t);
    const asking = mockNotices.find((row) => row.to === "owner-rec@example.com" && /We need something from you/.test(row.subject));
    expect(asking?.replyTo).toBe(await replyAddress(t, requestId));

    // The Owner answers from their email; it lands on this request and goes back to the team.
    vi.advanceTimersByTime(30 * MINUTE);
    expect(await email(t, { providerId: "resend-in:rec-1", from: "Owner <owner-rec@example.com>", to: await replyAddress(t, requestId), text: "hiring@recruitonly.example\n\nOn Tue, Selestial wrote:\n> Which inbox", receivedAt: Date.now() })).toEqual({ taken: true, why: "reply" });
    let view = await owner.query(api.supportRequests.get, { companyId, requestId });
    expect(view.messages.at(-1)).toMatchObject({ via: "email", body: "hiring@recruitonly.example" });
    expect(view.request.status).toBe("investigating");

    // A person resolves it, saying what fixed it; the Owner reopens it by replying in the app.
    vi.advanceTimersByTime(2 * HOUR);
    await desk.mutation(api.supportDesk.resolve, { requestId, summary: "The hiring inbox had been disconnected by Google. It's reconnected and reading again." });
    vi.advanceTimersByTime(DAY);
    await owner.mutation(api.supportRequests.reply, { companyId, requestId, body: "It stopped again this morning.", attachmentIds: [] });
    view = await owner.query(api.supportRequests.get, { companyId, requestId });
    expect(view.request.status).not.toBe("resolved");

    // Support metrics count it: one request, one reply, resolved once and reopened.
    const metrics = await desk.query(api.supportMetrics.overview, { days: 7 });
    expect(metrics.requests.overall).toMatchObject({ requests: 1, open: 1 });
    expect(metrics.requests.overall.reply.median).toBe(20 * MINUTE);
    expect(metrics.requests.reopen).toEqual({ resolved: 1, reopened: 1, rate: 1 });
    expect(metrics.problems.byAgent[0]).toMatchObject({ key: "recruiter", count: 1 });
  });

  test("a company whose subscription ended can still ask about billing, and the team sees why", async () => {
    const t = start();
    const { as: owner, companyId } = await company(t, "owner-ended", "Ended Co");
    billing.seed(companyId, { plan: "operate" });
    await t.action(internal.billing.syncCompany, { companyId });
    billing.customerFor(`company_${companyId}`).plan = null;
    await t.action(internal.billing.syncCompany, { companyId });

    const overview = await owner.query(api.supportRequests.overview, { companyId });
    expect(overview).toMatchObject({ open: true, footing: "cancelled" });
    const made = await ask(owner, companyId, { subject: "Restart our plan", description: "Our card expired and the plan ended. How do we start again?", area: "billing_plan" });
    // The assistant is for companies on a plan; a person answers this one.
    expect(await owner.query(api.supportAssistant.availability, { companyId })).toMatchObject({ state: "plan", words: expect.stringContaining("talk to our team") });

    const desk = await staffAs(t, "desk", "support");
    const seen = await desk.query(api.supportDesk.request, { requestId: made.requestId });
    expect(seen.company).toMatchObject({ name: "Ended Co", plan: null, cancelled: true });
    expect(seen.request.area).toBe("billing_plan");
    await desk.mutation(api.supportDesk.reply, { requestId: made.requestId, body: "You can choose a plan again from Billing; your records are all still here.", asksForInfo: false });
    expect((await owner.query(api.supportRequests.get, { companyId, requestId: made.requestId })).messages.at(-1)).toMatchObject({ author: "staff" });
  });

  test("another company's ids read as not there, everywhere in Help & Support", async () => {
    const t = start();
    const a = await company(t, "owner-xa", "Alpha");
    const b = await company(t, "owner-xb", "Bravo");
    await onPlan(t, a.companyId, "operate");
    await onPlan(t, b.companyId, "operate");
    const fromA = await ask(a.as, a.companyId, { subject: "Alpha's private problem" });
    mockChat.script = [{ text: "Here's how." }];
    const chat = await a.as.mutation(api.supportAssistant.ask, { companyId: a.companyId, text: "Alpha's private question", clientKey: key() });
    await settle(t);
    if (!chat.ok) throw new Error(chat.words);
    const incidentId = await t.run((ctx) =>
      ctx.db.insert("incidents", { key: `mailbox_reconnect:${a.companyId}`, check: "mailboxes", kind: "mailbox_reconnect", area: "connections", companyId: a.companyId, severity: "high", state: "waiting_owner", title: "Alpha inbox", impact: "x", nextAction: "x", related: [], occurrences: 1, recoveryAttempts: 0, firstSeenAt: NOW, lastSeenAt: NOW, lastCheckedAt: NOW, resolvedAt: 0, updatedAt: NOW }),
    );

    // Bravo's Owner, in Bravo's workspace, naming Alpha's records.
    const tries = [
      b.as.query(api.supportRequests.get, { companyId: b.companyId, requestId: fromA.requestId }),
      b.as.mutation(api.supportRequests.reply, { companyId: b.companyId, requestId: fromA.requestId, body: "hello", attachmentIds: [] }),
      b.as.query(api.supportAssistant.conversation, { companyId: b.companyId, requestId: chat.requestId }),
      b.as.query(api.supportFixes.forRequest, { companyId: b.companyId, requestId: fromA.requestId }),
      b.as.mutation(api.supportRequests.fromIssue, { companyId: b.companyId, incidentId, clientKey: key() }),
    ];
    for (const attempt of tries) expect(await refusal(attempt)).toBe("Not found.");
    expect(await b.as.query(api.supportFixes.preview, { companyId: b.companyId, target: { kind: "recheck_issue", incidentId } })).toMatchObject({ state: "gone" });
    // Naming Alpha's company outright gets nowhere either.
    expect(await refusal(b.as.query(api.supportRequests.get, { companyId: a.companyId, requestId: fromA.requestId }))).toBeTruthy();
    // And Bravo's own lists hold nothing of Alpha's.
    expect(JSON.stringify(await b.as.query(api.supportRequests.list, { companyId: b.companyId, scope: "company", status: "all" }))).not.toContain("Alpha");
    expect(await b.as.query(api.supportAssistant.conversations, { companyId: b.companyId })).toEqual([]);
  });

  test("a staff note never reaches the company: not in the app, an email, the assistant, the fix history or an export", async () => {
    const t = start();
    const { as: owner, companyId } = await company(t, "owner-note", "Note Co");
    await onPlan(t, companyId, "operate");
    const made = await ask(owner, companyId);
    const desk = await staffAs(t, "desk", "support");
    const NOTE = "STAFF-ONLY suspect their Gmail token was revoked";
    await desk.mutation(api.supportDesk.note, { requestId: made.requestId, body: NOTE });
    await desk.mutation(api.supportDesk.reply, { requestId: made.requestId, body: "We're looking at your inbox connection now.", asksForInfo: false });
    await desk.mutation(api.supportDesk.resolve, { requestId: made.requestId, summary: "Reconnected the inbox and checked new mail arrives." });
    await settle(t);

    const seenByCompany = [
      await owner.query(api.supportRequests.get, { companyId, requestId: made.requestId }),
      await owner.query(api.supportRequests.list, { companyId, scope: "company", status: "all" }),
      await owner.query(api.supportFixes.history, { companyId }),
      await owner.query(api.supportFixes.forRequest, { companyId, requestId: made.requestId }),
      await owner.query(api.supportAssistant.conversations, { companyId }),
      mockNotices.filter((row) => row.to === "owner-note@example.com"),
    ];
    expect(mockNotices.some((row) => row.to === "owner-note@example.com" && /Resolved/.test(row.subject))).toBe(true);
    expect(JSON.stringify(seenByCompany)).not.toContain("STAFF-ONLY");
    // The company export leaves the notes table out by design, and no exported table carries a note.
    expect(NOT_EXPORTED.supportNotes).toContain("never shown to the company");
    expect(EXPORT_TABLES.some((row) => row.table === "supportNotes")).toBe(false);
    // Staff still have it.
    expect((await desk.query(api.supportDesk.request, { requestId: made.requestId })).notes.map((row) => row.body)).toEqual([NOTE]);
  });

  test("staff without the support role are told there's nothing there, from every desk door", async () => {
    const t = start();
    const { as: owner, companyId } = await company(t, "owner-role", "Role Co");
    await onPlan(t, companyId, "operate");
    const made = await ask(owner, companyId);
    const incidentId = await t.run((ctx) =>
      ctx.db.insert("incidents", { key: `mailbox_reconnect:${companyId}`, check: "mailboxes", kind: "mailbox_reconnect", area: "connections", companyId, severity: "high", state: "waiting_owner", title: "Inbox", impact: "x", nextAction: "x", related: [], occurrences: 1, recoveryAttempts: 0, firstSeenAt: NOW, lastSeenAt: NOW, lastCheckedAt: NOW, resolvedAt: 0, updatedAt: NOW }),
    );
    const reviewer = await staffAs(t, "reviewer", "reviewer");
    expect(await reviewer.query(api.supportDesk.counts, {})).toBeNull();
    const doors = [
      reviewer.query(api.supportDesk.queue, { view: "open" }),
      reviewer.query(api.supportDesk.request, { requestId: made.requestId }),
      reviewer.query(api.supportDesk.inbox, {}),
      reviewer.query(api.supportDesk.incidentAudience, { incidentId }),
      reviewer.query(api.supportMetrics.overview, { days: 30 }),
      reviewer.mutation(api.supportDesk.reply, { requestId: made.requestId, body: "Hello from a reviewer", asksForInfo: false }),
      reviewer.mutation(api.supportDesk.note, { requestId: made.requestId, body: "A note from a reviewer" }),
      reviewer.mutation(api.supportDesk.postIncidentUpdate, { incidentId, body: "An update nobody asked this reviewer to post." }),
    ];
    for (const door of doors) expect(await refusal(door)).toBe("Not found.");
    // Nothing was written.
    const view = await owner.query(api.supportRequests.get, { companyId, requestId: made.requestId });
    expect(view.messages.map((row) => row.author)).toEqual(["customer"]);
  });

  test("an expired support session can neither read the company nor apply a fix", async () => {
    const t = start();
    const { as: owner, companyId } = await company(t, "owner-exp", "Expiry Co");
    await onPlan(t, companyId, "operate");
    const incidentId = await t.run((ctx) =>
      ctx.db.insert("incidents", { key: `mailbox_reconnect:${companyId}`, check: "mailboxes", kind: "mailbox_reconnect", area: "connections", companyId, severity: "high", state: "waiting_owner", title: "Inbox", impact: "x", nextAction: "x", related: [], occurrences: 1, recoveryAttempts: 0, firstSeenAt: NOW, lastSeenAt: NOW, lastCheckedAt: NOW, resolvedAt: 0, updatedAt: NOW }),
    );
    const staff = t.withIdentity(admin);
    const supportSessionId = await staff.mutation(api.support.start, { companyId, reason: "Owner asked us to check the inbox issue" });
    await staff.mutation(api.support.switchToManage, { sessionId: supportSessionId, reason: "Re-check the inbox issue for the Owner" });
    const target = { kind: "recheck_issue" as const, incidentId };
    const preview = await staff.query(api.supportFixes.preview, { companyId, supportSessionId, target });
    expect(preview.state).toBe("ready");

    // The session runs out before Confirm.
    await t.run((ctx) => ctx.db.patch(supportSessionId, { expiresAt: Date.now() - 1 }));
    expect(await refusal(staff.mutation(api.supportFixes.apply, { companyId, supportSessionId, target, fingerprint: preview.fingerprint, clientKey: key(), via: "help", reason: "Re-checking for the Owner" }))).toContain("has ended");
    expect(await refusal(staff.query(api.supportFixes.preview, { companyId, supportSessionId, target }))).toContain("has ended");
    expect(await t.run((ctx) => ctx.db.query("supportFixes").collect())).toEqual([]);
    expect((await owner.query(api.supportFixes.history, { companyId })).length).toBe(0);
  });

  test("email replies: the same email twice is one message, and a late one takes its place without turning back the clock", async () => {
    const t = start();
    const { as: owner, companyId } = await company(t, "owner-mail", "Mail Co");
    await onPlan(t, companyId, "operate");
    const made = await ask(owner, companyId);
    const desk = await staffAs(t, "desk", "support");
    await desk.mutation(api.supportDesk.reply, { requestId: made.requestId, body: "Can you send a screenshot?", asksForInfo: true });
    const to = await replyAddress(t, made.requestId);
    const from = "Owner <owner-mail@example.com>";
    const sentEarlier = Date.now() + 5 * MINUTE;
    const sentLater = Date.now() + 9 * MINUTE;
    vi.advanceTimersByTime(10 * MINUTE);

    // The later email is delivered first; the earlier one turns up afterwards, then again.
    expect(await email(t, { providerId: "resend-in:later", from, to, text: "Second: it happens on the schedule page too.", receivedAt: sentLater })).toMatchObject({ why: "reply" });
    expect(await email(t, { providerId: "resend-in:earlier", from, to, text: "First: here is what I see.", receivedAt: sentEarlier })).toMatchObject({ why: "reply" });
    expect(await email(t, { providerId: "resend-in:earlier", from, to, text: "First: here is what I see.", receivedAt: sentEarlier })).toMatchObject({ why: "duplicate" });

    const view = await owner.query(api.supportRequests.get, { companyId, requestId: made.requestId });
    expect(view.messages.filter((row) => row.via === "email").map((row) => row.body)).toEqual(["First: here is what I see.", "Second: it happens on the schedule page too."]);
    const row = (await t.run((ctx) => ctx.db.get(made.requestId)))!;
    expect(row.lastCustomerAt).toBe(sentLater);
    expect(row).toMatchObject({ state: "investigating", awaitingStaff: true });
  });

  test("with the assistant unavailable, a person can still ask the team and get an answer", async () => {
    const t = start();
    const { as: owner, companyId } = await company(t, "owner-noai", "No AI Co");
    await onPlan(t, companyId, "operate");
    delete process.env.CHAT_MODEL;
    expect(await owner.query(api.supportAssistant.availability, { companyId })).toMatchObject({ state: "off", words: expect.stringContaining("talk to our team") });
    expect(await owner.mutation(api.supportAssistant.ask, { companyId, text: "Is anything wrong?", clientKey: key() })).toMatchObject({ ok: false, state: "off" });

    const made = await ask(owner, companyId, { subject: "Bookings missing", description: "Two bookings didn't show on the schedule." });
    const desk = await staffAs(t, "desk", "support");
    await desk.mutation(api.supportDesk.reply, { requestId: made.requestId, body: "We see them; they were saved as drafts. They're on the schedule now.", asksForInfo: false });
    await settle(t);
    expect((await owner.query(api.supportRequests.get, { companyId, requestId: made.requestId })).messages.map((row) => row.author)).toEqual(["customer", "staff"]);
    expect(mockNotices.some((row) => row.to === "owner-noai@example.com" && /^Re: Bookings missing/.test(row.subject))).toBe(true);
  });
});
