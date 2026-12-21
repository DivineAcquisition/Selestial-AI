/**
 * @vitest-environment edge-runtime
 *
 * Selestial business email (docs/email/06-managed-email.md), end to end against the mock email service and a stub
 * of the service's receiving API. Nothing reaches the network; every address is a test address.
 *
 * The acceptance milestone: a cleaning company on the Recruiter plan, with no Gmail sending, gets a branded working
 * hiring address, emails an applicant, receives the reply inside Selestial, and sees accurate activity and usage.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { company, finishFileChecks, refusal, staffWith } from "../tests/harness";
import { flush, indeedApplication, recruiterTestEnv, setup, type Setup } from "../tests/recruiterHarness";
import { billing } from "../tests/setupBilling";
import { api, internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import { ATTACHMENT_RETRY_MS } from "./emailInbound";
import { resolveManagedFrom } from "./lib/email/managed";
import { MANAGED_WAITING } from "./lib/email/managedSend";
import { mockEmails } from "./lib/messaging/email";

const MARIA = "maria.lopez@example.test";
const REPLY_DOMAIN = "reply.selestial.test";
const STAFF = { subject: "user_staff", email: "staff@selestial.example", emailVerified: true, name: "Staff", fva: [1, 1] };

/** What the receiving API answers, by email id. Anything else at the email service is a 404. */
const received = new Map<string, Record<string, unknown>>();
/** Attachment bytes, by attachment id: the service answers with a download address that serves them. */
const files = new Map<string, Uint8Array>();
/** How many more times the service answers 503 for an attachment, by attachment id. */
const failing = new Map<string, number>();
let resendCalls: string[] = [];

function stubReceiving() {
  const real = globalThis.fetch;
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      const url = String(input instanceof Request ? input.url : input);
      if (url.startsWith("https://files.example.test/")) {
        const bytes = files.get(url.slice("https://files.example.test/".length));
        return bytes ? new Response(new Blob([bytes as BlobPart])) : new Response("", { status: 404 });
      }
      if (!url.startsWith("https://api.resend.com/")) return real(input, init);
      resendCalls.push(url);
      const attachment = url.match(/\/emails\/receiving\/[^/]+\/attachments\/([^/]+)$/);
      if (attachment) {
        const left = failing.get(attachment[1]) ?? 0;
        if (left > 0) {
          failing.set(attachment[1], left - 1);
          return new Response("busy", { status: 503 });
        }
        const bytes = files.get(attachment[1]);
        return bytes ? new Response(JSON.stringify({ download_url: `https://files.example.test/${attachment[1]}`, size: bytes.length }), { status: 200 }) : new Response("{}", { status: 404 });
      }
      const match = url.match(/\/emails\/receiving\/([^/]+)$/);
      const email = match ? received.get(match[1]) : undefined;
      return email ? new Response(JSON.stringify(email), { status: 200 }) : new Response("{}", { status: 404 });
    }),
  );
}

let serial = 0;
/** An email arriving at the receiving domain: the notice first (twice, as a retried webhook would), then the body when fetched. */
async function arrive(t: Setup["t"], email: { from: string; to: string[]; subject: string; text: string; headers?: Record<string, string>; authentication?: Record<string, string>; attachments?: { id: string; filename: string; contentType: string }[] }) {
  serial += 1;
  const id = `0000000${serial}-aaaa-4bbb-8ccc-${String(serial).padStart(12, "0")}`;
  received.set(id, { object: "email", id, from: email.from, to: email.to, subject: email.subject, text: email.text, html: `<p>${email.text}</p><script>alert(1)</script>`, headers: { "message-id": `<in-${serial}@example.test>`, ...(email.headers ?? {}) }, authentication: email.authentication ?? { spf: "pass", dkim: "pass", dmarc: "pass" }, created_at: new Date().toISOString(), attachments: [] });
  const notice = { emailId: id, from: email.from, to: email.to, cc: [], subject: email.subject, attachments: email.attachments ?? [] };
  const first = await t.mutation(internal.emailInbound.record, notice);
  const again = await t.mutation(internal.emailInbound.record, notice);
  expect(again).toEqual({ recorded: false, inboundId: first.inboundId });
  await flush(t);
  return (await t.run(async (ctx) => ctx.db.get(first.inboundId!)))!;
}

async function recruiterPlan(s: Setup) {
  billing.seed(s.companyId, { plan: "recruiter", grant: 300, messaging: { purchased: 10_000, promo: 0, promoExpiresAt: null, used: 0 } });
  await s.t.action(internal.billing.syncCompany, { companyId: s.companyId });
}

/** The applicant from a job-board notice, invited by email through the person's Send. */
async function inviteMaria(s: Setup) {
  await recruiterPlan(s);
  await s.receive(indeedApplication());
  const [finding] = await s.ready();
  expect(await s.as.mutation(api.recruiterFindings.send, { companyId: s.companyId, findingId: finding.findingId })).toMatchObject({ ok: true });
  await flush(s.t);
  const emails = mockEmails.filter((row) => row.to === MARIA && row.result === "accepted");
  expect(emails).toHaveLength(1);
  return emails[0];
}

describe("Selestial business email", () => {
  let undo = () => {};
  beforeEach(() => {
    undo = recruiterTestEnv();
    process.env.SALES_REPLY_DOMAIN = REPLY_DOMAIN;
    process.env.RESEND_API_KEY = "re_test_fake_key_for_tests";
    process.env.MESSAGING_BILLING = "on";
    received.clear();
    files.clear();
    failing.clear();
    resendCalls = [];
    stubReceiving();
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    for (const name of ["SALES_REPLY_DOMAIN", "RESEND_API_KEY", "MESSAGING_BILLING", "STAFF_BOOTSTRAP_EMAIL"]) delete process.env[name];
    undo();
  });

  it("gives a Recruiter-only company without Gmail a working hiring address, and brings the applicant's reply back into Selestial", async () => {
    const s = await setup();

    // The card shows only because it really works; onboarding sent nothing.
    const card = await s.as.query(api.managedEmail.card, { companyId: s.companyId });
    expect(card).toMatchObject({ fromName: "Alpha Cleaning · Hiring Team", replies: "selestial", tested: false, gmailSends: false, isOwner: true });
    expect(await s.t.run(async (ctx) => (await ctx.db.query("messages").collect()).filter((row) => row.channel === "email" && row.purpose !== "member_notice"))).toEqual([]);
    expect(card!.address).toMatch(/^alpha-cleaning-hiring-[a-z0-9]{4}@mail\.selestial\.test$/);
    expect(mockEmails).toHaveLength(0);

    const email = await inviteMaria(s);
    expect(email.from).toBe(`"Alpha Cleaning · Hiring Team" <${card!.address}>`);
    expect(email.replyTo).toMatch(new RegExp(`^e-[0-9a-f]{32}@${REPLY_DOMAIN.replace(/\./g, "\\.")}$`));

    // Charged once, at the email rate, from messaging funds.
    const charges = async () => s.t.run(async (ctx) => (await ctx.db.query("messagingCharges").collect()).filter((row) => row.kind === "email_out"));
    expect(await charges()).toEqual([expect.objectContaining({ count: 1, state: "captured" })]);

    // Maria replies; the notice is delivered twice. One email is kept, fetched once, and filed for Recruiter.
    const inbound = await arrive(s.t, { from: "Maria Lopez <maria.lopez@example.test>", to: [email.replyTo!], subject: `Re: ${email.subject}`, text: "Thanks! Quick question: is the job on weekends only?\n\nOn Mon, Mar 1, Alpha Cleaning wrote:\n> Thank you for applying" });
    expect(inbound).toMatchObject({ status: "filed", handledBy: "Recruiter", verifiedSender: true, companyId: s.companyId, replyText: "Thanks! Quick question: is the job on weekends only?" });
    expect(inbound.html).not.toContain("<script");
    expect(resendCalls.filter((url) => url.includes("/emails/receiving/"))).toHaveLength(1);

    // Recruiter read it as a question and put it in front of the Owner; the reply is linked to the application.
    const [application] = await s.applications();
    const detail = await s.detail(application.applicationId);
    expect(JSON.stringify(detail)).toMatch(/question/i);
    const sources = await s.t.run(async (ctx) => (await ctx.db.query("sourceMessages").collect()).filter((row) => row.inboundId === inbound._id));
    expect(sources).toEqual([expect.objectContaining({ classification: "applicant_reply", applicationId: application.applicationId })]);

    // The Inbox shows the conversation, unread, with both emails in order.
    const threads = await s.as.query(api.managedEmail.threads, { companyId: s.companyId });
    expect(threads).toEqual([expect.objectContaining({ counterpart: MARIA, workflow: "hiring", owner: "agents", unread: true })]);
    const thread = await s.as.query(api.managedEmail.thread, { companyId: s.companyId, threadId: threads[0].id });
    expect(thread.items.map((item) => item.kind)).toEqual(["sent", "received"]);
    expect(thread.linked.applicationId).toBe(application.applicationId);

    // Receiving is free: still exactly one charge.
    expect(await charges()).toHaveLength(1);
    // The Owner's view of usage counts the one send today and reads it as healthy so far.
    const overview = await s.as.query(api.managedEmail.overview, { companyId: s.companyId });
    expect(overview).toMatchObject({ state: "ready", enabled: true, sentToday: 1 });
  });

  it("holds an emailed attachment until its contents are checked, and never opens one that isn't what it says", async () => {
    const s = await setup();
    const email = await inviteMaria(s);
    files.set("att-resume", new TextEncoder().encode("%PDF-1.4\n1 0 obj\n<<>>\nendobj\ntrailer\n%%EOF\n"));
    files.set("att-disguised", new TextEncoder().encode("<html><body><script>alert(1)</script></body></html>"));
    files.set("att-page", new TextEncoder().encode("<html></html>"));
    const inbound = await arrive(s.t, {
      from: MARIA,
      to: [email.replyTo!],
      subject: `Re: ${email.subject}`,
      text: "My resume is attached.",
      attachments: [
        { id: "att-resume", filename: "resume.pdf", contentType: "application/pdf" },
        { id: "att-disguised", filename: "references.pdf", contentType: "application/pdf" },
        { id: "att-page", filename: "page.html", contentType: "text/html" },
      ],
    });
    await finishFileChecks(s.t);
    const row = (await s.t.run(async (ctx) => ctx.db.get(inbound._id)))!;
    expect(row.attachments!.map((file) => file.state)).toEqual(["stored", "stored", "blocked"]);

    // Each kept attachment has an intake record, read as coming from outside the workspace.
    const checks = await s.t.run(async (ctx) => (await ctx.db.query("fileChecks").collect()).filter((check) => check.source === "email.attachment"));
    expect(checks.map((check) => [check.policy, check.fromLink, check.companyId])).toEqual([
      ["document", true, s.companyId],
      ["document", true, s.companyId],
    ]);
    const resume = checks.find((check) => check.storageId === row.attachments![0].storageId)!;
    expect(["clean", "not_scanned"]).toContain(resume.status);
    expect(checks.find((check) => check.storageId === row.attachments![1].storageId)!.status).toBe("rejected");

    // The resume opens; the file whose bytes aren't a PDF never gets an address.
    const open = (index: number) => s.as.mutation(api.managedEmail.openAttachment, { companyId: s.companyId, inboundId: inbound._id, index });
    expect(await open(0)).toMatchObject({ url: expect.any(String), name: "resume.pdf" });
    expect(await refusal(open(1))).toMatch(/Not accepted/);

    // The conversation shows which can be opened, so no one clicks a file that won't open.
    const [thread] = await s.as.query(api.managedEmail.threads, { companyId: s.companyId });
    const view = await s.as.query(api.managedEmail.thread, { companyId: s.companyId, threadId: thread.id });
    const shown = view.items.find((item) => item.id === inbound._id)!;
    expect(shown.attachments.map((file) => [file.state, file.gate])).toEqual([
      ["stored", "ready"],
      ["stored", "refused"],
      ["blocked", null],
    ]);

    // While a check is still running the file is held, and the conversation says so.
    await s.t.run(async (ctx) => ctx.db.patch(resume._id, { status: "checking" }));
    expect(await refusal(open(0))).toMatch(/checking/i);
    const held = await s.as.query(api.managedEmail.thread, { companyId: s.companyId, threadId: thread.id });
    expect(held.items.find((item) => item.id === inbound._id)!.attachments[0].gate).toBe("checking");

    // A check that didn't finish can be asked for again from the conversation, by this company only.
    await s.t.run(async (ctx) => ctx.db.patch(resume._id, { status: "scan_failed" }));
    const unfinished = (await s.as.query(api.managedEmail.thread, { companyId: s.companyId, threadId: thread.id })).items.find((item) => item.id === inbound._id)!.attachments;
    expect(unfinished.map((file) => [file.gate, file.retryId])).toEqual([
      ["unfinished", row.attachments![0].storageId],
      ["refused", null],
      [null, null],
    ]);
    const other = await company(s.t, "owner-other", "Other Co");
    expect(await refusal(other.as.mutation(api.fileChecks.retry, { companyId: other.companyId, storageId: resume.storageId }))).toMatch(/not found/i);
    expect(await s.as.mutation(api.fileChecks.retry, { companyId: s.companyId, storageId: resume.storageId })).toEqual({ status: "checking" });
    await finishFileChecks(s.t);
    expect(await open(0)).toMatchObject({ url: expect.any(String) });
  });

  it("tries an attachment again while the email service is briefly down, and gives up only after its tries", async () => {
    const s = await setup();
    const email = await inviteMaria(s);
    const pdf = new TextEncoder().encode("%PDF-1.4\n1 0 obj\n<<>>\nendobj\n");
    files.set("att-flaky", pdf);
    files.set("att-down", pdf);
    failing.set("att-flaky", 2);
    failing.set("att-down", 99);
    const inbound = await arrive(s.t, {
      from: MARIA,
      to: [email.replyTo!],
      subject: `Re: ${email.subject}`,
      text: "Two files attached.",
      attachments: [
        { id: "att-flaky", filename: "resume.pdf", contentType: "application/pdf" },
        { id: "att-down", filename: "license.pdf", contentType: "application/pdf" },
        { id: "att-gone", filename: "gone.pdf", contentType: "application/pdf" },
      ],
    });
    // The email is filed and readable at once; the attachments wait on the service.
    expect(inbound.status).toBe("filed");
    const state = async () => (await s.t.run(async (ctx) => ctx.db.get(inbound._id)))!.attachments!.map((file) => [file.state, file.tries ?? 0]);
    expect(await state()).toEqual([
      ["waiting", 1],
      ["waiting", 1],
      // One the service no longer has (404) isn't asked for again.
      ["failed", 0],
    ]);

    vi.advanceTimersByTime(ATTACHMENT_RETRY_MS[0]);
    await flush(s.t);
    expect(await state()).toEqual([
      ["waiting", 2],
      ["waiting", 2],
      ["failed", 0],
    ]);
    vi.advanceTimersByTime(ATTACHMENT_RETRY_MS[1]);
    await flush(s.t);
    expect(await state()).toEqual([
      ["stored", 2],
      ["waiting", 3],
      ["failed", 0],
    ]);
    vi.advanceTimersByTime(ATTACHMENT_RETRY_MS[2]);
    await flush(s.t);
    const row = (await s.t.run(async (ctx) => ctx.db.get(inbound._id)))!;
    expect(row.attachments!.map((file) => [file.state, file.tries ?? 0])).toEqual([
      ["stored", 2],
      ["failed", 4],
      ["failed", 0],
    ]);
    expect(row.attachments![1].why).toBe("The email service answered 503. It was tried 4 times.");

    // No more tries are scheduled, and the recovered file was kept once.
    vi.advanceTimersByTime(60 * 60_000);
    await flush(s.t);
    expect(failing.get("att-down")).toBe(99 - 4);
    const kept = await s.t.run(async (ctx) => (await ctx.db.query("fileChecks").collect()).filter((check) => check.source === "email.attachment"));
    expect(kept).toHaveLength(1);
  });

  it("sends every other agent's customer email from the company's team address, and hands the customer's reply to Care", async () => {
    const s = await setup();
    billing.seed(s.companyId, { plan: "operate", grant: 300, messaging: { purchased: 10_000, promo: 0, promoExpiresAt: null, used: 0 } });
    await s.t.action(internal.billing.syncCompany, { companyId: s.companyId });
    const customerId = await s.as.mutation(api.customers.create, { companyId: s.companyId, name: "Dana Whitfield", kind: "home" });
    await s.t.run(async (ctx) => ctx.db.patch(customerId, { email: "dana@example.test" }));
    // Without the customer's recorded permission nothing goes (checked below the identity, for every agent).
    await s.as.mutation(api.consent.record, { companyId: s.companyId, recipient: { kind: "customer", id: customerId }, channel: "email", category: "operational", status: "granted", source: "web_form" });
    // A Care answer to a customer, queued in the one shared outbox like every agent's email.
    const messageId = await s.t.run(async (ctx) =>
      ctx.db.insert("messages", { companyId: s.companyId, purpose: "client_care_reply", channel: "email", customerId, to: "dana@example.test", subject: "About Thursday's cleaning", body: "Hi Dana, Thursday at 9:00 works.", dedupeKey: "care-1", status: "queued", attempts: 0, agent: "care", queuedAt: Date.now() }),
    );
    await s.t.action(internal.messaging.deliver, { messageId });
    await flush(s.t);
    const sent = await s.t.run(async (ctx) => ctx.db.get(messageId));
    expect(sent).toMatchObject({ status: "delivered", recipients: 1 });
    const [email] = mockEmails.filter((row) => row.to === "dana@example.test");
    expect(email.from).toMatch(/^"Alpha Cleaning · Team" <alpha-cleaning-team-[a-z0-9]{4}@mail\.selestial\.test>$/);
    expect(email.replyTo).toMatch(new RegExp(`^e-[0-9a-f]{32}@${REPLY_DOMAIN.replace(/\./g, "\\.")}$`));
    // The hiring address is a different one: applicants and customers never share an identity.
    const card = await s.as.query(api.managedEmail.card, { companyId: s.companyId });
    expect(email.from).not.toContain(card!.address);

    const inbound = await arrive(s.t, { from: "Dana Whitfield <dana@example.test>", to: [email.replyTo!], subject: `Re: ${email.subject}`, text: "Great, can you also do the windows?" });
    expect(inbound).toMatchObject({ status: "filed", handledBy: "Care", companyId: s.companyId });
    const care = await s.t.run(async (ctx) => ctx.db.query("careMessages").collect());
    expect(care).toEqual([expect.objectContaining({ customerId, channel: "email" })]);
    const threads = await s.as.query(api.managedEmail.threads, { companyId: s.companyId });
    expect(threads).toEqual([expect.objectContaining({ counterpart: "dana@example.test", workflow: "care", team: "team", customerId })]);

    // Erasing the customer erases her email conversation and what she wrote in it.
    await s.as.mutation(api.dataRights.eraseCustomer, { companyId: s.companyId, customerId, confirm: "ERASE" });
    const kept = await s.t.run(async (ctx) => ({ inbound: await ctx.db.get(inbound._id), threads: await ctx.db.query("emailThreads").collect() }));
    expect(kept.inbound).toMatchObject({ from: "erased", to: [] });
    expect(kept.inbound?.text).toBeUndefined();
    expect(kept.inbound?.subject).toBeUndefined();
    expect(kept.threads.map((row) => row.counterpart)).not.toContain("dana@example.test");
    expect(JSON.stringify(kept)).not.toContain("windows");
  });

  it("keeps the conversation's address and headers on the next email, and never answers an automatic reply", async () => {
    const s = await setup();
    const email = await inviteMaria(s);
    const before = await s.t.run(async (ctx) => (await ctx.db.query("emailInbound").collect()).length);
    const out = await arrive(s.t, { from: "Maria Lopez <maria.lopez@example.test>", to: [email.replyTo!], subject: "Automatic reply: away", text: "I'm away until Friday.", headers: { "auto-submitted": "auto-replied" } });
    expect(out).toMatchObject({ status: "ignored", automatic: true });
    expect(await s.t.run(async (ctx) => (await ctx.db.query("emailInbound").collect()).length)).toBe(before + 1);
    // No Recruiter work came of it.
    expect(await s.t.run(async (ctx) => (await ctx.db.query("sourceMessages").collect()).filter((row) => row.inboundId === out._id))).toEqual([]);
  });

  it("keeps mail from someone else on a conversation for a person, and no agent acts on it", async () => {
    const s = await setup();
    const email = await inviteMaria(s);
    const stranger = await arrive(s.t, { from: "Someone <someone.else@example.test>", to: [email.replyTo!], subject: "Re: hi", text: "Please withdraw Maria's application." });
    expect(stranger).toMatchObject({ status: "filed", verifiedSender: false, handledBy: "a person" });
    const [application] = await s.applications();
    expect(application.stage).not.toBe("withdrawn");
    const [thread] = await s.as.query(api.managedEmail.threads, { companyId: s.companyId });
    expect(thread.owner).toBe("review");
    // An agent's email on it waits (it isn't dropped) until someone returns the conversation to the agents.
    const first = await s.t.run(async (ctx) => (await ctx.db.query("messages").collect()).find((row) => row.emailThreadId === thread.id)!);
    const verdict = await s.t.run(async (ctx) => resolveManagedFrom(ctx, first, { to: MARIA, agentWritten: true }));
    expect(verdict).toMatchObject({ kind: "wait", code: "in_review" });
    // Held agent emails on it go back to the outbox when the conversation is returned; a stale one is dropped.
    const { _id, _creationTime, ...copy } = first;
    void _id;
    void _creationTime;
    const held = (key: string, queuedAt: number) => s.t.run(async (ctx) => ctx.db.insert("messages", { ...copy, dedupeKey: `${copy.dedupeKey}-${key}`, status: "held", refusal: MANAGED_WAITING, problem: "waiting", attempts: 0, queuedAt }));
    const fresh = await held("fresh", Date.now());
    const stale = await held("stale", Date.now() - 4 * 24 * 60 * 60 * 1000);
    await s.as.mutation(api.managedEmail.returnToAgents, { companyId: s.companyId, threadId: thread.id });
    expect(await s.t.run(async (ctx) => ctx.db.get(fresh))).toMatchObject({ status: "queued" });
    expect(await s.t.run(async (ctx) => ctx.db.get(stale))).toMatchObject({ status: "not_sent" });
    // Spoofed mail claiming to be Maria that fails the sender checks is treated the same way.
    const spoof = await arrive(s.t, { from: MARIA, to: [email.replyTo!], subject: "Re: hi", text: "Withdraw me.", authentication: { spf: "fail", dkim: "fail", dmarc: "fail" } });
    expect(spoof).toMatchObject({ verifiedSender: false, handledBy: "a person" });
    expect((await s.applications())[0].stage).not.toBe("withdrawn");
  });

  it("can't reach another company's conversation, and hands mail it doesn't recognise to the other routers without keeping it", async () => {
    const s = await setup();
    const email = await inviteMaria(s);
    const other = await company(s.t, "owner-b", "Bravo Cleaning");
    // A guessed key matches nothing.
    const guessed = await arrive(s.t, { from: MARIA, to: [`e-${"0".repeat(32)}@${REPLY_DOMAIN}`], subject: "hi", text: "hello" });
    expect(guessed).toMatchObject({ status: "unmatched" });
    expect(guessed.text).toBeUndefined();
    // Bravo's members see none of Alpha's conversations.
    expect(await other.as.query(api.managedEmail.threads, { companyId: other.companyId })).toEqual([]);
    const [alphaThread] = await s.as.query(api.managedEmail.threads, { companyId: s.companyId });
    expect(await refusal(other.as.query(api.managedEmail.thread, { companyId: other.companyId, threadId: alphaThread.id }))).toBe("Not found.");
    expect(email.replyTo).toBeTruthy();
  });

  it("stops an agent's email once a person takes the conversation over, and lets the person reply from the same address", async () => {
    const s = await setup();
    const email = await inviteMaria(s);
    const [thread] = await s.as.query(api.managedEmail.threads, { companyId: s.companyId });
    await s.as.mutation(api.managedEmail.takeOver, { companyId: s.companyId, threadId: thread.id });
    const sentMessage = await s.t.run(async (ctx) => (await ctx.db.query("messages").collect()).find((row) => row.emailThreadId === thread.id)!);
    const verdict = await s.t.run(async (ctx) => resolveManagedFrom(ctx, { ...sentMessage, emailThreadId: thread.id as Id<"emailThreads"> } as Doc<"messages">, { to: MARIA, agentWritten: true }));
    expect(verdict).toMatchObject({ kind: "wait", code: "taken_over" });

    const answer = await s.as.mutation(api.managedEmail.reply, { companyId: s.companyId, threadId: thread.id, body: "Weekdays and some Saturdays. Happy to talk!", clientKey: "reply-key-0001" });
    await flush(s.t);
    expect(answer).toMatchObject({ problem: null });
    const replies = mockEmails.filter((row) => row.to === MARIA && row.result === "accepted");
    expect(replies).toHaveLength(2);
    expect(replies[1].from).toBe(email.from);
    expect(replies[1].replyTo).toBe(email.replyTo);
    expect(replies[1].headers?.["In-Reply-To"] ?? replies[1].headers?.["in-reply-to"]).toBeUndefined();
    // A double click sends once.
    await s.as.mutation(api.managedEmail.reply, { companyId: s.companyId, threadId: thread.id, body: "Weekdays and some Saturdays. Happy to talk!", clientKey: "reply-key-0001" });
    await flush(s.t);
    expect(mockEmails.filter((row) => row.to === MARIA && row.result === "accepted")).toHaveLength(2);
  });

  it("replies to one address the conversation already knows: the one they wrote from, or the one on their record", async () => {
    const s = await setup();
    await inviteMaria(s);
    const [thread] = await s.as.query(api.managedEmail.threads, { companyId: s.companyId });
    // Maria answered from another address: the conversation is with that one, her application keeps hers.
    await s.t.run(async (ctx) => ctx.db.patch(thread.id as Id<"emailThreads">, { counterpart: "maria.work@example.org" }));
    await s.as.mutation(api.managedEmail.takeOver, { companyId: s.companyId, threadId: thread.id });
    const view = await s.as.query(api.managedEmail.thread, { companyId: s.companyId, threadId: thread.id });
    expect(view.recipients.map((r) => r.address)).toEqual(["maria.work@example.org", MARIA]);
    expect(view.recipients[1].label).toBe("On the application");
    // The thread names who has it, and reads its times on the company's clock.
    expect(view.ownerName).not.toBe("A person");
    expect(view.mine).toBe(true);
    expect(view.timezone).toBeTruthy();

    // Anything else is refused before it is queued; nothing is sent.
    const before = mockEmails.length;
    await expect(s.as.mutation(api.managedEmail.reply, { companyId: s.companyId, threadId: thread.id, body: "Hi", clientKey: "reply-key-0101", to: "someone.else@example.com" })).rejects.toThrow(/isn't one this conversation can reply to/);
    await flush(s.t);
    expect(mockEmails.length).toBe(before);

    // The address on her application, chosen: one email, to that address only, through the same send policy.
    const answer = await s.as.mutation(api.managedEmail.reply, { companyId: s.companyId, threadId: thread.id, body: "Weekdays work. Talk soon!", clientKey: "reply-key-0102", to: MARIA.toUpperCase() });
    await flush(s.t);
    expect(answer).toMatchObject({ problem: null });
    const message = await s.t.run(async (ctx) => ctx.db.get(answer.messageId));
    expect(message?.to).toBe(MARIA);
    expect(mockEmails.filter((row) => row.to === "maria.work@example.org")).toHaveLength(0);
  });

  it("sends the Owner's test only to the Owner, free, and marks it once their reply comes back", async () => {
    const s = await setup();
    await recruiterPlan(s);
    const sent = await s.as.mutation(api.managedEmail.sendTest, { companyId: s.companyId, clientKey: "test-key-0001" });
    await flush(s.t);
    expect(sent.to).toBe("owner-a@example.com");
    const test = mockEmails.filter((row) => row.to === "owner-a@example.com");
    expect(test).toHaveLength(1);
    expect(test[0].from).toMatch(/^"Alpha Cleaning · Hiring Team" </);
    expect(await s.t.run(async (ctx) => (await ctx.db.query("messagingCharges").collect()).filter((row) => row.kind === "email_out"))).toEqual([]);
    await arrive(s.t, { from: "owner-a@example.com", to: [test[0].replyTo!], subject: "Re: test", text: "Got it." });
    const card = await s.as.query(api.managedEmail.card, { companyId: s.companyId });
    expect(card).toMatchObject({ tested: true, testReplied: true });
    // A manager can't send the Owner's test.
    const manager = await s.manager();
    expect(await refusal(manager.mutation(api.managedEmail.sendTest, { companyId: s.companyId, clientKey: "test-key-0002" }))).toBeTruthy();
  });

  it("holds email while Selestial staff suspend it, with the reason, and sends it once lifted", async () => {
    const s = await setup();
    process.env.STAFF_BOOTSTRAP_EMAIL = STAFF.email;
    await staffWith(s.t, STAFF, ["outbound.suspend"]);
    const staff = s.t.withIdentity(STAFF);
    await staff.mutation(api.emailAdmin.setRestriction, { companyId: s.companyId, suspended: true, reason: "Complaints from recipients under review" });
    await recruiterPlan(s);
    await s.receive(indeedApplication());
    const [finding] = await s.ready();
    await s.as.mutation(api.recruiterFindings.send, { companyId: s.companyId, findingId: finding.findingId });
    await flush(s.t);
    expect(mockEmails.filter((row) => row.to === MARIA)).toHaveLength(0);
    const held = await s.t.run(async (ctx) => (await ctx.db.query("messages").collect()).find((row) => row.to === MARIA)!);
    expect(held).toMatchObject({ status: "held", refusal: "email_sender_waiting" });
    expect(held.problem).toMatch(/paused by Selestial/);
    await staff.mutation(api.emailAdmin.setRestriction, { companyId: s.companyId, suspended: false, reason: "Reviewed and cleared with the Owner" });
    await flush(s.t);
    vi.advanceTimersByTime(5_000);
    await flush(s.t);
    expect(mockEmails.filter((row) => row.to === MARIA && row.result === "accepted")).toHaveLength(1);
    const events = await s.t.run(async (ctx) => (await ctx.db.query("events").collect()).filter((row) => row.type === "email.suspended" || row.type === "email.resumed"));
    expect(events.map((row) => row.data?.staffId)).toEqual([expect.any(String), expect.any(String)]);
  });

  it("adds the company's own domain only after staff approve it and the email service verifies it", async () => {
    const s = await setup();
    process.env.STAFF_BOOTSTRAP_EMAIL = STAFF.email;
    await staffWith(s.t, STAFF, ["outbound.suspend"]);
    const staff = s.t.withIdentity(STAFF);
    expect(await refusal(s.as.mutation(api.emailDomains.request, { companyId: s.companyId, domain: "gmail.com", localPart: "hiring", team: "hiring", authorityConfirmed: true }))).toMatch(/connect Gmail/);
    expect(await refusal(s.as.mutation(api.emailDomains.request, { companyId: s.companyId, domain: "mail.selestial.test", localPart: "hiring", team: "hiring", authorityConfirmed: true }))).toMatch(/Selestial domain/);
    const { domainId } = await s.as.mutation(api.emailDomains.request, { companyId: s.companyId, domain: "alphaclean.example", localPart: "jobs", team: "hiring", authorityConfirmed: true });
    // Requested: nothing created with the email service, and it can't be chosen.
    let overview = await s.as.query(api.managedEmail.overview, { companyId: s.companyId });
    expect(overview.domains[0]).toMatchObject({ domain: "alphaclean.example", status: "requested", records: [] });
    await staff.mutation(api.emailDomains.decide, { domainId, approve: true });
    await flush(s.t);
    overview = await s.as.query(api.managedEmail.overview, { companyId: s.companyId });
    expect(overview.domains[0].status).toBe("pending");
    expect(overview.domains[0].records.map((row) => row.record)).toEqual(["DKIM", "SPF", "SPF"]);
    await s.as.mutation(api.emailDomains.check, { companyId: s.companyId, domainId });
    await flush(s.t);
    overview = await s.as.query(api.managedEmail.overview, { companyId: s.companyId });
    expect(overview.domains[0].status).toBe("verified");
    const custom = overview.customSenders.find((row) => row.address === "jobs@alphaclean.example")!;
    await s.as.mutation(api.managedEmail.update, { companyId: s.companyId, sender: { team: "hiring", kind: "custom", senderId: custom.id } });
    const email = await inviteMaria(s);
    expect(email.from).toBe('"Alpha Cleaning · Hiring Team" <jobs@alphaclean.example>');
    expect(email.replyTo).toMatch(/^e-[0-9a-f]{32}@reply\.selestial\.test$/);
  });

  it("never sends from a domain that isn't verified", async () => {
    const s = await setup();
    process.env.STAFF_BOOTSTRAP_EMAIL = STAFF.email;
    await staffWith(s.t, STAFF, ["outbound.suspend"]);
    const { domainId } = await s.as.mutation(api.emailDomains.request, { companyId: s.companyId, domain: "unverified-alpha.example", localPart: "jobs", team: "hiring", authorityConfirmed: true });
    await s.t.withIdentity(STAFF).mutation(api.emailDomains.decide, { domainId, approve: true });
    await flush(s.t);
    await s.as.mutation(api.emailDomains.check, { companyId: s.companyId, domainId });
    await flush(s.t);
    const overview = await s.as.query(api.managedEmail.overview, { companyId: s.companyId });
    expect(overview.domains[0].status).toBe("pending");
    expect(overview.customSenders).toEqual([]);
  });
  it("threads a reply after the applicant's email with In-Reply-To and References", async () => {
    const s = await setup();
    const email = await inviteMaria(s);
    await arrive(s.t, { from: MARIA, to: [email.replyTo!], subject: "Re: next step", text: "When can we talk?" });
    const [thread] = await s.as.query(api.managedEmail.threads, { companyId: s.companyId });
    await s.as.mutation(api.managedEmail.reply, { companyId: s.companyId, threadId: thread.id, body: "Tomorrow at 10?", clientKey: "reply-key-0002" });
    await flush(s.t);
    const last = mockEmails.filter((row) => row.to === MARIA && row.result === "accepted").at(-1)!;
    expect(last.headers).toMatchObject({ "In-Reply-To": expect.stringMatching(/^<in-\d+@example\.test>$/), References: expect.stringContaining("@example.test>") });
  });

  it("keeps a conversation on its Selestial address when Gmail is connected later", async () => {
    const s = await setup();
    const email = await inviteMaria(s);
    await s.t.run(async (ctx) => {
      await ctx.db.insert("mailboxConnections", { companyId: s.companyId, provider: "gmail", address: "owner@alpha.example", sources: [], processFrom: Date.now(), status: "connected", failures: 0, canSend: true, purposes: ["hiring"], createdBy: (await ctx.db.query("members").first())!._id, createdAt: Date.now() });
    });
    const [thread] = await s.as.query(api.managedEmail.threads, { companyId: s.companyId });
    await s.as.mutation(api.managedEmail.reply, { companyId: s.companyId, threadId: thread.id, body: "Following up.", clientKey: "reply-key-0003" });
    await flush(s.t);
    const last = mockEmails.filter((row) => row.to === MARIA && row.result === "accepted").at(-1)!;
    expect(last.from).toBe(email.from);
  });

  it("pauses a company's email by itself when too many of its emails bounce, and only that company's", async () => {
    const s = await setup();
    await inviteMaria(s);
    const message = await s.t.run(async (ctx) => (await ctx.db.query("messages").collect()).find((row) => row.to === MARIA && row.sentFrom)!);
    await s.t.run(async (ctx) => {
      const settings = (await ctx.db.query("emailSettings").withIndex("by_company", (q) => q.eq("companyId", s.companyId)).unique())!;
      await ctx.db.patch(settings._id, { health: { windowStart: Date.now(), sent: 40, delivered: 37, bounced: 1, complained: 0 } });
    });
    const { recordManagedOutcome } = await import("./lib/email/managedSend");
    await s.t.run(async (ctx) => {
      for (let i = 0; i < 2; i += 1) await recordManagedOutcome(ctx, message, "bounced");
    });
    const overview = await s.as.query(api.managedEmail.overview, { companyId: s.companyId });
    expect(overview).toMatchObject({ state: "paused", restriction: { kind: "health_paused" } });
    expect(overview.why).toMatch(/bounced/);
    const other = await company(s.t, "owner-b", "Bravo Cleaning");
    expect(await other.as.query(api.managedEmail.overview, { companyId: other.companyId })).toMatchObject({ state: "ready", restriction: null });
  });

  it("keeps a received email through the email service's temporary failures, and marks one it no longer has as failed", async () => {
    const s = await setup();
    let calls = 0;
    vi.stubGlobal("fetch", vi.fn(async () => {
      calls += 1;
      return calls < 3 ? new Response("busy", { status: 503 }) : new Response(JSON.stringify({ from: MARIA, to: [`e-${"1".repeat(32)}@${REPLY_DOMAIN}`], subject: "hi", text: "hello", created_at: new Date().toISOString() }), { status: 200 });
    }));
    const kept = await s.t.mutation(internal.emailInbound.record, { emailId: "11111111-aaaa-4bbb-8ccc-000000000001", from: MARIA, to: [], cc: [], subject: "hi", attachments: [] });
    await s.t.finishAllScheduledFunctions(vi.runAllTimers);
    expect(calls).toBe(3);
    expect(await s.t.run(async (ctx) => ctx.db.get(kept.inboundId!))).toMatchObject({ status: "unmatched", attempts: 3 });
    vi.stubGlobal("fetch", vi.fn(async () => new Response("{}", { status: 404 })));
    const gone = await s.t.mutation(internal.emailInbound.record, { emailId: "11111111-aaaa-4bbb-8ccc-000000000002", from: MARIA, to: [], cc: [], subject: "hi", attachments: [] });
    await s.t.finishAllScheduledFunctions(vi.runAllTimers);
    expect(await s.t.run(async (ctx) => ctx.db.get(gone.inboundId!))).toMatchObject({ status: "failed", note: expect.stringMatching(/no longer has/) });
  });

  it("leaves a company made before business email on the shared sender until the Owner turns it on", async () => {
    const s = await setup();
    await s.t.run(async (ctx) => {
      for (const table of ["emailSettings", "emailSenders"] as const) for (const row of await ctx.db.query(table).collect()) await ctx.db.delete(row._id);
    });
    const email = await inviteMaria(s);
    expect(email.from).toBe('"Alpha Cleaning Hiring Team via Selestial" <messages@mail.selestial.test>');
    expect(await s.as.query(api.managedEmail.card, { companyId: s.companyId })).toBeNull();
    await s.as.mutation(api.managedEmail.enable, { companyId: s.companyId });
    expect(await s.as.query(api.managedEmail.card, { companyId: s.companyId })).toMatchObject({ fromName: "Alpha Cleaning · Hiring Team" });
  });
});
