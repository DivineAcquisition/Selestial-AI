/**
 * Help & Support requests (docs/support/00-architecture.md): who can ask, who sees what, how status moves, that
 * staff-only notes never reach a company, that email replies are matched by address and sender (never by
 * subject), and that the same email or notice twice is one.
 */
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { mockEmailOutbox } from "./lib/email/provider";
import { mockNotices } from "./lib/messaging/email";
import { verifyWebhook } from "./lib/messaging/resend";
import { checkAttachmentBytes, checkDeclared, cleanFileName } from "./lib/support/attachments";
import { STATE_CHANGES, canSee, customerStatusOf, REQUEST_STATES } from "./lib/support/requestCatalog";
import { addMember, company, drainScheduled, person, refusal, start, type T } from "../tests/harness";

const DAY = 24 * 60 * 60 * 1000;
const DOMAIN = "reply.selestial.test";

async function paid(t: T, companyId: Id<"companies">, plan: "operate" | "recruiter" = "operate") {
  await t.run((ctx) => ctx.db.patch(companyId, { plan }));
}

async function ask(as: Awaited<ReturnType<typeof company>>["as"], companyId: Id<"companies">, extra: Partial<{ subject: string; description: string; area: "imports" | "billing_plan" | "team_access" | "other"; blocking: boolean; clientKey: string }> = {}) {
  return as.mutation(api.supportRequests.create, {
    companyId,
    subject: extra.subject ?? "Import stopped halfway",
    description: extra.description ?? "My client import stopped at 40 rows.",
    area: extra.area ?? "imports",
    kind: "problem",
    blocking: extra.blocking ?? false,
    context: { page: "/app/migration?step=verify&token=secret", browser: "Chrome 131 on macOS", viewport: "1440×900", timezone: "America/Chicago" },
    references: [],
    attachmentIds: [],
    clientKey: extra.clientKey ?? `key-${Math.random().toString(36).slice(2, 12)}`,
  });
}

const desk = { subject: "desk-1", email: "desk@selestial.test", name: "Dana Desk" };

async function staff(t: T, who: { subject: string; email: string; name: string }, role: "admin" | "support" | "reviewer") {
  await t.run((ctx) => ctx.db.insert("staff", { userId: who.subject, email: who.email, name: who.name, role, status: "active", addedAt: Date.now(), addedBy: "console" }));
  return t.withIdentity(person(who.subject, { email: who.email, name: who.name }));
}

describe("Help & Support requests", () => {
  beforeEach(() => {
    process.env.EMAIL_PROVIDER = "mock";
    mockEmailOutbox.length = 0;
    mockNotices.length = 0;
  });
  afterEach(() => {
    vi.useRealTimers();
    delete process.env.EMAIL_PROVIDER;
    delete process.env.SUPPORT_EMAILS;
    delete process.env.SUPPORT_REPLY_DOMAIN;
  });

  test("a company on a plan, or locked for an unpaid one, can ask; one still in setup can't yet", async () => {
    const t = start();
    const setup = await company(t, "owner-setup", "Setup Co");
    expect(await refusal(ask(setup.as, setup.companyId))).toContain("open once your company has a Selestial plan");
    expect((await setup.as.query(api.supportRequests.overview, { companyId: setup.companyId })).open).toBe(false);

    const recruiter = await company(t, "owner-recruit", "Recruit Co");
    await paid(t, recruiter.companyId, "recruiter");
    const made = await ask(recruiter.as, recruiter.companyId);
    expect(made.reference).toMatch(/^S-[A-HJ-NP-Z2-9]{6}$/);

    const locked = await company(t, "owner-locked", "Locked Co");
    await paid(t, locked.companyId);
    await t.run((ctx) => ctx.db.patch(locked.companyId, { billingLockedAt: Date.now() }));
    // The rest of the workspace is closed while locked; asking for help is not.
    const fromLocked = await ask(locked.as, locked.companyId, { blocking: false });
    const row = await t.run((ctx) => ctx.db.get(fromLocked.requestId));
    expect(row?.lockedWhenSent).toBe(true);
    expect(row?.priority).toBe("high");
    expect((await locked.as.query(api.supportRequests.overview, { companyId: locked.companyId })).footing).toBe("locked");
  });

  test("the same send twice is one request, and the page's query string is never kept", async () => {
    const t = start();
    const { as, companyId } = await company(t, "owner-a", "Alpha");
    await paid(t, companyId);
    const first = await ask(as, companyId, { clientKey: "send-key-0001" });
    const again = await ask(as, companyId, { clientKey: "send-key-0001" });
    expect(again).toEqual({ ...first, existing: true });
    const rows = await t.run((ctx) => ctx.db.query("supportRequests").collect());
    expect(rows).toHaveLength(1);
    expect(rows[0].context.page).toBe("/app/migration");
    const view = await as.query(api.supportRequests.get, { companyId, requestId: first.requestId });
    expect(view.request.status).toBe("received");
    expect(view.messages).toHaveLength(1);
    expect(view.messages[0]).toMatchObject({ author: "customer", body: "My client import stopped at 40 rows." });
    // Staff-side fields never reach the company.
    expect(JSON.stringify(view)).not.toMatch(/priority|assignee|replyKey|clientKey|awaitingStaff/);
  });

  test("everyone sees their own; the Owner sees all; a Manager doesn't see others' billing; Office sees only theirs", async () => {
    const t = start();
    const { as: owner, companyId } = await company(t, "owner-v", "Visible Co");
    await paid(t, companyId);
    const manager = await addMember(t, owner, companyId, "manager-v", "manager");
    const office = await addMember(t, owner, companyId, "office-v", "office");
    const billing = await ask(office, companyId, { area: "billing_plan", subject: "Charged twice" });
    const imports = await ask(office, companyId, { area: "imports" });
    const own = await ask(manager, companyId, { area: "other", subject: "Manager question" });

    const ids = async (who: typeof owner, scope: "mine" | "company") => (await who.query(api.supportRequests.list, { companyId, scope, status: "all" })).map((row) => row.id).sort();
    expect(await ids(owner, "company")).toEqual([billing.requestId, imports.requestId, own.requestId].sort());
    expect(await ids(manager, "company")).toEqual([imports.requestId, own.requestId].sort());
    expect(await ids(office, "company")).toEqual([billing.requestId, imports.requestId].sort());
    expect(await refusal(manager.query(api.supportRequests.get, { companyId, requestId: billing.requestId }))).toBe("Not found.");
    expect(await refusal(office.query(api.supportRequests.get, { companyId, requestId: own.requestId }))).toBe("Not found.");
    expect(await refusal(office.mutation(api.supportRequests.reply, { companyId, requestId: own.requestId, body: "me too", attachmentIds: [] }))).toBe("Not found.");
  });

  test("another company can't read, answer or close a request, even with its id", async () => {
    const t = start();
    const a = await company(t, "owner-x", "Xeno");
    const b = await company(t, "owner-y", "Yonder");
    await paid(t, a.companyId);
    await paid(t, b.companyId);
    const { requestId } = await ask(a.as, a.companyId);
    expect(await refusal(b.as.query(api.supportRequests.get, { companyId: b.companyId, requestId }))).toBe("Not found.");
    expect(await refusal(b.as.query(api.supportRequests.get, { companyId: a.companyId, requestId }))).not.toBe("");
    expect(await refusal(b.as.mutation(api.supportRequests.reply, { companyId: b.companyId, requestId, body: "hi", attachmentIds: [] }))).toBe("Not found.");
    expect(await refusal(b.as.mutation(api.supportRequests.confirmResolved, { companyId: b.companyId, requestId }))).toBe("Not found.");
  });

  test("staff work it from the desk; notes stay with staff; status moves only as people act", async () => {
    // Midday on the company's clock: member emails wait out the night (lib/notify/route.ts), so a test run in the
    // early morning would otherwise see only the first one. Only Date is faked; scheduled work still runs.
    vi.useFakeTimers({ toFake: ["Date"] });
    let clock = Date.parse("2026-12-03T18:00:00Z");
    const later = () => vi.setSystemTime((clock += 60_000));
    vi.setSystemTime(clock);
    const t = start();
    process.env.SUPPORT_EMAILS = "on";
    process.env.SUPPORT_REPLY_DOMAIN = DOMAIN;
    const { as, companyId } = await company(t, "owner-n", "Notes Co");
    await paid(t, companyId);
    const { requestId } = await ask(as, companyId);
    const agent = await staff(t, desk, "support");

    const queue = await agent.query(api.supportDesk.queue, { view: "unassigned" });
    expect(queue.map((row) => row.id)).toEqual([requestId]);

    later();
    await agent.mutation(api.supportDesk.note, { requestId, body: "INTERNAL: their CSV has a BOM, suspect parser bug" });
    await agent.mutation(api.supportDesk.reply, { requestId, body: "Could you send the file you imported?", asksForInfo: true });
    let view = await as.query(api.supportRequests.get, { companyId, requestId });
    expect(view.request.status).toBe("waiting_on_you");
    expect(view.request.unread).toBe(true);
    expect(view.messages.at(-1)).toMatchObject({ author: "staff", name: "Selestial Support · Dana", asksForInfo: true });
    expect(JSON.stringify(view)).not.toContain("INTERNAL");
    const listed = await as.query(api.supportRequests.list, { companyId, scope: "company", status: "all" });
    expect(JSON.stringify(listed)).not.toContain("INTERNAL");

    // The customer answering moves it back to Selestial.
    later();
    await as.mutation(api.supportRequests.reply, { companyId, requestId, body: "Here it is.", attachmentIds: [] });
    view = await as.query(api.supportRequests.get, { companyId, requestId });
    expect(view.request.status).toBe("investigating");

    // A reply going out never resolves it; a person does, with what fixed it.
    expect(await refusal(agent.mutation(api.supportDesk.resolve, { requestId, summary: "ok" }))).toContain("Say what fixed it");
    later();
    await agent.mutation(api.supportDesk.resolve, { requestId, summary: "We fixed how imports read files saved from Excel. Your import finished." });
    view = await as.query(api.supportRequests.get, { companyId, requestId });
    expect(view.request).toMatchObject({ status: "resolved", canReopen: true, resolution: { by: "staff" } });

    // The emails quote Selestial's words, reply to the request's own address, and never carry a note.
    await drainScheduled(t);
    const sent = mockNotices.filter((row) => row.result === "accepted" && row.to === "owner-n@example.com" && !/set up on Selestial/.test(row.subject));
    expect(sent.map((row) => row.subject)).toEqual(expect.arrayContaining([expect.stringContaining("We have your request"), expect.stringContaining("We need something from you"), expect.stringContaining("Resolved:")]));
    for (const mail of sent) {
      expect(mail.to).toBe("owner-n@example.com");
      expect(mail.replyTo).toMatch(new RegExp(`^s-[0-9a-f]{32}@${DOMAIN.replace(/\./g, "\\.")}$`));
      expect(mail.text).not.toContain("INTERNAL");
      expect(mail.html).not.toContain("INTERNAL");
    }
    expect(sent.find((row) => row.subject.includes("We need something"))?.text).toContain("Could you send the file you imported?");

    // Every change is recorded under who made it.
    const auditRows = await t.run((ctx) => ctx.db.query("supportAudit").collect());
    expect(auditRows.some((row) => row.actor.kind === "staff" && row.kind === "noted")).toBe(true);
    expect(auditRows.some((row) => row.actor.kind === "member" && row.kind === "created")).toBe(true);
  });

  test("support email stays off until SUPPORT_EMAILS=on", async () => {
    const t = start();
    const { as, companyId } = await company(t, "owner-quiet", "Quiet Co");
    await paid(t, companyId);
    await ask(as, companyId);
    await drainScheduled(t);
    const planned = await t.run(async (ctx) => (await ctx.db.query("messages").collect()).filter((row) => row.notice?.event.startsWith("support_")));
    expect(planned).toEqual([]);
  });

  test("a resolved request reopens on a reply within 30 days, and not after", async () => {
    const t = start();
    const { as, companyId } = await company(t, "owner-r", "Reopen Co");
    await paid(t, companyId);
    const { requestId } = await ask(as, companyId);
    const agent = await staff(t, desk, "admin");
    await agent.mutation(api.supportDesk.resolve, { requestId, summary: "Your import finished after we fixed the file reader." });
    const again = await as.mutation(api.supportRequests.reply, { companyId, requestId, body: "It happened again today.", attachmentIds: [] });
    expect(again.reopened).toBe(true);
    let row = await t.run((ctx) => ctx.db.get(requestId));
    expect(row).toMatchObject({ state: "investigating", reopenedCount: 1, awaitingStaff: true });
    expect(row?.resolution).toBeUndefined();

    await agent.mutation(api.supportDesk.resolve, { requestId, summary: "Fixed for good this time: the import reads every row." });
    await t.run((ctx) => ctx.db.patch(requestId, { resolvedAt: Date.now() - 31 * DAY }));
    expect(await refusal(as.mutation(api.supportRequests.reply, { companyId, requestId, body: "Again?", attachmentIds: [] }))).toContain("more than 30 days ago");
    row = await t.run((ctx) => ctx.db.get(requestId));
    expect(row?.state).toBe("resolved");
  });

  test("only staff who work support see the desk; a reviewer and a company member get Not found", async () => {
    const t = start();
    const { as, companyId } = await company(t, "owner-d", "Desk Co");
    await paid(t, companyId);
    const { requestId } = await ask(as, companyId);
    const reviewer = await staff(t, { subject: "rev-1", email: "rev@selestial.test", name: "Rae Reviewer" }, "reviewer");
    expect(await refusal(reviewer.query(api.supportDesk.queue, { view: "open" }))).toBe("Not found.");
    expect(await refusal(reviewer.query(api.supportDesk.request, { requestId }))).toBe("Not found.");
    expect(await refusal(reviewer.mutation(api.supportDesk.reply, { requestId, body: "hello", asksForInfo: false }))).toBe("Not found.");
    expect(await reviewer.query(api.supportDesk.counts, {})).toBeNull();
    expect(await refusal(as.query(api.supportDesk.queue, { view: "open" }))).toBe("Not found.");
    const agent = await staff(t, desk, "support");
    const detail = await agent.query(api.supportDesk.request, { requestId });
    expect(detail.company?.name).toBe("Desk Co");
    expect(detail.requester?.role).toBe("owner");
  });

  test("an email reply is the customer's only from their own address on the request's own reply address", async () => {
    const t = start();
    process.env.SUPPORT_REPLY_DOMAIN = DOMAIN;
    const { as, companyId } = await company(t, "owner-e", "Email Co");
    await paid(t, companyId);
    const { requestId } = await ask(as, companyId);
    const agent = await staff(t, desk, "support");
    await agent.mutation(api.supportDesk.reply, { requestId, body: "Which file was it?", asksForInfo: true });
    const key = (await t.run((ctx) => ctx.db.get(requestId)))!.replyKey;
    const mail = (over: Partial<{ providerId: string; from: string; recipients: string[]; subject: string; text: string; automatic: boolean; failedAuthentication: boolean }>) =>
      t.mutation(internal.salesInbound.receive, { providerId: "resend-in:1", from: "Owner <owner-e@example.com>", recipients: [`s-${key}@${DOMAIN}`], subject: `Re: anything ${requestId}`, text: "It was clients.csv\n\nOn Mon, Selestial wrote:\n> Which file was it?", automatic: false, failedAuthentication: false, receivedAt: Date.now(), ...over });

    expect(await mail({ automatic: true, providerId: "resend-in:auto" })).toEqual({ taken: false, why: "automatic" });
    expect(await mail({ from: "someone@else.example", providerId: "resend-in:stranger" })).toEqual({ taken: true, why: "unverified_sender" });
    expect(await mail({ failedAuthentication: true, providerId: "resend-in:spoof" })).toEqual({ taken: true, why: "unverified_sender" });
    // A subject naming the request finds nothing: only the address does.
    expect(await mail({ recipients: [`help-desk@${DOMAIN}`], providerId: "resend-in:subject" })).not.toMatchObject({ why: "reply" });
    expect(await mail({})).toEqual({ taken: true, why: "reply" });
    expect(await mail({})).toEqual({ taken: true, why: "duplicate" });

    const view = await as.query(api.supportRequests.get, { companyId, requestId });
    const fromEmail = view.messages.filter((row) => row.via === "email");
    expect(fromEmail).toHaveLength(1);
    expect(fromEmail[0].body).toBe("It was clients.csv");
    expect(view.request.status).toBe("investigating");
    // What the stranger and the spoof wrote is with staff only.
    expect(JSON.stringify(view)).not.toContain("someone@else.example");
    const inbox = await agent.query(api.supportDesk.inbox, {});
    expect(inbox.map((row) => row.from).sort()).toEqual(["owner-e@example.com", "someone@else.example"].sort());
  });

  test("mail to help@ goes to staff with one generic answer a day, which names no request", async () => {
    const t = start();
    process.env.SUPPORT_REPLY_DOMAIN = DOMAIN;
    process.env.SUPPORT_EMAILS = "on";
    const send = (providerId: string) => t.mutation(internal.salesInbound.receive, { providerId, from: "Pat <pat@outside.example>", recipients: [`help@${DOMAIN}`], subject: "Can't log in", text: "Please reset my account for Alpha.", automatic: false, failedAuthentication: false, receivedAt: Date.now() });
    expect(await send("resend-in:h1")).toEqual({ taken: true, why: "help_inbox" });
    expect(await send("resend-in:h2")).toEqual({ taken: true, why: "help_inbox" });
    await drainScheduled(t);
    const answers = mockEmailOutbox.filter((row) => row.to === "pat@outside.example");
    expect(answers).toHaveLength(1);
    expect(answers[0].headers).toMatchObject({ "Auto-Submitted": "auto-replied" });
    expect(answers[0].text).not.toMatch(/S-[A-Z0-9]{6}|Alpha/);
  });

  test("a reply to an address Selestial only sends from reaches staff, who are alerted, and nobody is answered", async () => {
    const t = start();
    process.env.SUPPORT_REPLY_DOMAIN = DOMAIN;
    process.env.SUPPORT_EMAILS = "on";
    process.env.EMAIL_FROM = "Selestial <hello@mail.selestial.test>";
    try {
      await t.mutation(internal.staff.grant, { email: "desk@selestial.example", name: "Desk", role: "support" });
      const mail = (providerId: string, change: Record<string, unknown> = {}) =>
        t.mutation(internal.salesInbound.receive, { providerId, from: "Pat <pat@outside.example>", recipients: ["Selestial <Hello@mail.selestial.test>"], subject: "Re: Your week", text: "Can someone call me?", automatic: false, failedAuthentication: false, receivedAt: Date.now(), ...change } as never);
      expect(await mail("resend-in:o1")).toEqual({ taken: true, why: "own_address" });
      expect(await mail("resend-in:o1")).toEqual({ taken: true, why: "duplicate" });
      // An out-of-office note, Selestial's own mail and an address that isn't ours alert nobody.
      expect(await mail("resend-in:o2", { automatic: true })).toEqual({ taken: false, why: "automatic" });
      expect(await mail("resend-in:o3", { from: "Selestial <hello@mail.selestial.test>" })).toEqual({ taken: false, why: "own_mail" });
      expect(await mail("resend-in:o4", { recipients: ["nobody@mail.selestial.test"] })).toEqual({ taken: false, why: "no_conversation" });
      // help@ keeps its own rules when both are written to.
      expect(await mail("resend-in:o5", { from: "sam@outside.example", recipients: ["hello@mail.selestial.test", `help@${DOMAIN}`] })).toEqual({ taken: true, why: "help_inbox" });
      const rows = await t.run((ctx) => ctx.db.query("supportInbox").collect());
      expect(rows.map((row) => [row.kind, row.to ?? null, row.from, row.autoReplied])).toEqual([["own_address", "hello@mail.selestial.test", "pat@outside.example", false], ["help_address", null, "sam@outside.example", true]]);
      await t.action(internal.supportMail.sendStaffAlerts, {});
      await drainScheduled(t);
      const alerts = mockEmailOutbox.filter((row) => row.to === "desk@selestial.example");
      expect(alerts.length).toBeGreaterThan(0);
      expect(alerts.map((row) => row.text).join("\n")).toContain("Email needs a look");
      expect(alerts.map((row) => row.text).join("\n")).not.toContain("call me");
      expect(mockEmailOutbox.filter((row) => row.to === "pat@outside.example")).toEqual([]);
    } finally {
      delete process.env.EMAIL_FROM;
    }
  });

  test("staff hear again about a request nobody answered: after an hour, after four, then daily, until someone replies", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-28T14:03:00Z"));
    process.env.EMAIL_FROM = "Selestial <hello@mail.selestial.test>";
    const HOUR = 60 * 60 * 1000;
    try {
      const t = start();
      const { as, companyId } = await company(t, "owner-w", "Waiting Co");
      await paid(t, companyId);
      const me = await staff(t, desk, "admin");
      const { requestId } = await ask(as, companyId, { subject: "Forms accept a ZIP we don't serve" });
      const run = async (at: number) => {
        vi.setSystemTime(at);
        mockEmailOutbox.length = 0;
        await t.action(internal.supportMail.sendStaffAlerts, {});
        return mockEmailOutbox.filter((row) => row.to === desk.email && row.text.includes("Still waiting")).map((row) => row.text);
      };
      const from = Date.now();
      expect(await run(from + 5 * 60_000)).toEqual([]);
      const first = await run(from + HOUR + 60_000);
      expect(first).toHaveLength(1);
      expect(first[0]).toContain("Still waiting for a reply after 1 hour");
      expect(first[0]).not.toContain("ZIP");
      // Once per step, and writing again doesn't start the clock over.
      expect(await run(from + 2 * HOUR)).toEqual([]);
      await as.mutation(api.supportRequests.reply, { companyId, requestId, body: "Any news?", attachmentIds: [] });
      expect((await run(from + 4 * HOUR + 60_000))[0]).toContain("after 4 hours");
      expect(await run(from + 20 * HOUR)).toEqual([]);
      expect(await run(from + 25 * HOUR)).toHaveLength(1);
      expect(await run(from + 49 * HOUR)).toHaveLength(1);

      await me.mutation(api.supportDesk.reply, { requestId, body: "Fixed: listed ZIP codes are the only ones accepted.", asksForInfo: false });
      expect(await run(from + 80 * HOUR)).toEqual([]);
    } finally {
      delete process.env.EMAIL_FROM;
    }
  });

  test("the email service's notice delivered again fetches the email once", async () => {
    const t = start();
    expect(await t.mutation(internal.salesInbound.firstNotice, { eventId: "msg_2abcDEF" })).toBe(true);
    expect(await t.mutation(internal.salesInbound.firstNotice, { eventId: "msg_2abcDEF" })).toBe(false);
  });

  test("Contact support on an issue card opens one request with the incident attached", async () => {
    const t = start();
    const { as, companyId } = await company(t, "owner-i", "Issue Co");
    await paid(t, companyId);
    const owner = await t.run(async (ctx) => (await ctx.db.query("members").withIndex("by_company", (q) => q.eq("companyId", companyId)).first())!);
    const incidentId = await t.run((ctx) =>
      ctx.db.insert("incidents", { key: `mailbox:${companyId}`, check: "agent_work", kind: "mailbox_reconnect", companyId, area: "connections", severity: "high", state: "waiting_owner", title: "Hiring inbox disconnected", impact: "New applicants aren't read.", nextAction: "Reconnect", firstSeenAt: Date.now(), lastSeenAt: Date.now(), lastCheckedAt: Date.now(), resolvedAt: 0, related: [{ table: "members", id: owner._id }], occurrences: 1, recoveryAttempts: 0, updatedAt: Date.now() } as never),
    );
    const first = await as.mutation(api.supportRequests.fromIssue, { companyId, incidentId, clientKey: "issue-key-01" });
    const again = await as.mutation(api.supportRequests.fromIssue, { companyId, incidentId, clientKey: "issue-key-02" });
    expect(first.kind).toBe("request");
    expect(again).toMatchObject({ kind: "request", existing: true });
    if (first.kind === "request" && again.kind === "request") expect(again.requestId).toBe(first.requestId);
  });
});

describe("Help & Support rules", () => {
  test("every internal state maps to one customer status, and resolved only reopens", () => {
    for (const state of REQUEST_STATES) expect(["received", "investigating", "waiting_on_you", "resolved"]).toContain(customerStatusOf(state));
    expect(STATE_CHANGES.resolved).toEqual(["investigating"]);
    expect(canSee({ memberId: "m2", role: "manager" }, { requesterId: "m1", category: "account_access" })).toBe(false);
    expect(canSee({ memberId: "m2", role: "office" }, { requesterId: "m1", category: "problem" })).toBe(false);
  });

  test("attachments: a strict list of types, checked by their own bytes", () => {
    expect(checkDeclared({ name: "shot.png", contentType: "image/png", size: 1000 })).toEqual({ ok: true, contentType: "image/png" });
    expect(checkDeclared({ name: "rows.csv", contentType: "application/vnd.ms-excel", size: 10 })).toEqual({ ok: true, contentType: "text/csv" });
    expect(checkDeclared({ name: "logo.svg", contentType: "image/svg+xml", size: 10 }).ok).toBe(false);
    expect(checkDeclared({ name: "page.html", contentType: "text/html", size: 10 }).ok).toBe(false);
    expect(checkDeclared({ name: "shot.png", contentType: "image/jpeg", size: 10 }).ok).toBe(false);
    expect(checkDeclared({ name: "big.pdf", contentType: "application/pdf", size: 11 * 1024 * 1024 }).ok).toBe(false);
    const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0]);
    expect(checkAttachmentBytes("image/png", png).ok).toBe(true);
    expect(checkAttachmentBytes("image/jpeg", png).ok).toBe(false);
    const webp = new Uint8Array([0x52, 0x49, 0x46, 0x46, 1, 2, 3, 4, 0x57, 0x45, 0x42, 0x50]);
    expect(checkAttachmentBytes("image/webp", webp).ok).toBe(true);
    expect(checkAttachmentBytes("text/plain", new TextEncoder().encode("<!DOCTYPE html><script>")).ok).toBe(false);
    expect(checkAttachmentBytes("text/csv", new Uint8Array([0x61, 0, 0x62])).ok).toBe(false);
    expect(cleanFileName("../../etc/pass\u0000wd")).toBe("passwd");
  });

  test("the email service's webhook signature matches Svix's published test vector", async () => {
    const body = '{"event_type":"ping","data":{"success":true}}';
    const input = { secret: "whsec_plJ3nmyCDGBKInavdOK15jsl", id: "msg_loFOjxBNrRLzqYUf", timestamp: "1731705121", body, now: 1731705121 * 1000 };
    expect(await verifyWebhook({ ...input, signature: "v1,rAvfW3dJ/X/qxhsaXPOyyCGmRKsaKWcsNccKXlIktD0=" })).toBe(true);
    expect(await verifyWebhook({ ...input, signature: "v1,rAvfW3dJ/X/qxhsaXPOyyCGmRKsaKWcsNccKXlIktD1=" })).toBe(false);
    expect(await verifyWebhook({ ...input, body: body.replace("true", "false"), signature: "v1,rAvfW3dJ/X/qxhsaXPOyyCGmRKsaKWcsNccKXlIktD0=" })).toBe(false);
    expect(await verifyWebhook({ ...input, now: (1731705121 + 600) * 1000, signature: "v1,rAvfW3dJ/X/qxhsaXPOyyCGmRKsaKWcsNccKXlIktD0=" })).toBe(false);
  });
});
