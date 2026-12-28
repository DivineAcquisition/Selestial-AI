/**
 * The support assistant (docs/support/00-architecture.md, Phase 3). The model is the scripted mock
 * (lib/chat/model.ts): each test says what the model "answers", so what is checked is everything around it:
 * which tools each role gets, that tools only read this company and never message words, the caps and the
 * separate cost ledger, the backup provider and the Owner's switch for it, escalation that happens once and
 * shares only what the person chose, locked accounts, and the 90-day clean-up.
 *
 * @vitest-environment edge-runtime
 */
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

import { addMember, company, person, refusal, start, type T } from "../tests/harness";
import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { mockChat } from "./lib/chat/model";
import { ASSISTANT_LIMITS, companyKey, memberKey, monthOf } from "./lib/support/assistant";
import { fixRef, scrub } from "./lib/support/assistantTools";

const NOW = Date.parse("2026-12-03T15:00:00Z");
const DAY = 24 * 60 * 60 * 1000;
let keys = 0;
const key = () => `assistant-key-${(keys += 1)}`;

type As = ReturnType<T["withIdentity"]>;

const settle = (t: T) => t.finishAllScheduledFunctions(vi.runAllTimers);

async function paid(t: T, companyId: Id<"companies">) {
  await t.run((ctx) => ctx.db.patch(companyId, { plan: "operate" }));
}

async function setup() {
  const t = start();
  const { as: owner, companyId } = await company(t, "owner-sa", "Alpha Cleaning");
  await paid(t, companyId);
  return { t, owner, companyId };
}

async function ask(t: T, as: As, companyId: Id<"companies">, text: string, requestId?: Id<"supportRequests">) {
  const sent = await as.mutation(api.supportAssistant.ask, { companyId, text, clientKey: key(), ...(requestId ? { requestId } : {}) });
  await settle(t);
  return sent;
}

async function asked(t: T, as: As, companyId: Id<"companies">, text: string, requestId?: Id<"supportRequests">) {
  const sent = await ask(t, as, companyId, text, requestId);
  if (!sent.ok) throw new Error(`refused: ${sent.words}`);
  return sent.requestId;
}

const view = (as: As, companyId: Id<"companies">, requestId: Id<"supportRequests">) => as.query(api.supportAssistant.conversation, { companyId, requestId });
const lastAnswer = async (as: As, companyId: Id<"companies">, requestId: Id<"supportRequests">) => (await view(as, companyId, requestId)).messages.filter((m) => m.author === "assistant").at(-1)!;

async function staffDesk(t: T) {
  const who = { subject: "desk-sa", email: "desk@selestial.test", name: "Dana Desk" };
  await t.run((ctx) => ctx.db.insert("staff", { userId: who.subject, email: who.email, name: who.name, role: "support", status: "active", addedAt: Date.now(), addedBy: "console" }));
  return t.withIdentity(person(who.subject, { email: who.email, name: who.name }));
}

describe("Support assistant", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
    process.env.CHAT_MODEL = "mock";
    mockChat.script = [];
    mockChat.seen = [];
    mockChat.fallbackScript = [];
    mockChat.fallbackSeen = [];
    mockChat.onRespond = null;
  });
  afterEach(() => {
    vi.useRealTimers();
    for (const name of ["CHAT_MODEL", "CHAT_MOCK_FALLBACK", "SUPPORT_ASSISTANT", "SUPPORT_ASSISTANT_MONTHLY_USD"]) delete process.env[name];
  });

  test("answers are saved as written, and each role gets only its own tools", async () => {
    const { t, owner, companyId } = await setup();
    const manager = await addMember(t, owner, companyId, "manager-sa", "manager");
    const office = await addMember(t, owner, companyId, "office-sa", "office");

    mockChat.script = [{ text: "Open Settings, then Agents." }];
    const requestId = await asked(t, owner, companyId, "How do I turn on the Recruiter?");
    const answer = await lastAnswer(owner, companyId, requestId);
    expect(answer.body).toBe("Open Settings, then Agents.");
    expect(answer.state).toBe("done");
    expect(mockChat.seen[0].tools.sort()).toEqual(["account_status", "agent_activity", "agent_settings", "available_fixes", "credit_usage", "message_delivery", "offer_fix", "offer_team", "open_issues", "pending_approvals", "search_guides", "show_guide"]);
    expect(mockChat.seen[0].system).toContain("The person is the Owner");

    await asked(t, manager, companyId, "Why is Dispatch waiting?");
    expect(mockChat.seen[1].tools).not.toContain("credit_usage");
    expect(mockChat.seen[1].tools).toContain("account_status");

    await asked(t, office, companyId, "How do I add a client?");
    expect(mockChat.seen[2].tools.sort()).toEqual(["offer_team", "search_guides", "show_guide"]);
    expect(mockChat.seen[2].system).toContain("account checks are for the Owner and Managers");
  });

  test("the assistant offers a fix as a card; nothing runs until the person confirms it, and it never sees an id", async () => {
    const { t, owner, companyId } = await setup();
    const manager = await addMember(t, owner, companyId, "manager-fix", "manager");
    const taskId = await t.run(async (ctx) => {
      const member = (await ctx.db.query("members").withIndex("by_company", (q) => q.eq("companyId", companyId)).first())!;
      const activationId = await ctx.db.insert("activations", { companyId, focus: "sales", secondary: [], source: "setup", contextVersion: "v1", context: [], status: "partial", startedBy: member._id, startedAt: NOW - 3_600_000, budget: { estimatedCredits: 1, ceilingCredits: 2, allowance: "none" }, noticed: {}, updatedAt: NOW - 3_600_000 });
      await ctx.db.insert("incidents", { key: `mailbox_reconnect:${companyId}`, check: "mailboxes", kind: "mailbox_reconnect", area: "connections", companyId, severity: "high", state: "waiting_owner", title: "Inbox needs reconnecting", impact: "x", nextAction: "x", related: [], occurrences: 1, recoveryAttempts: 0, firstSeenAt: NOW, lastSeenAt: NOW, lastCheckedAt: NOW, resolvedAt: 0, updatedAt: NOW });
      return ctx.db.insert("activationTasks", { companyId, activationId, template: "sales.booking_page", agent: "sales", title: "Make a booking page", objective: "x", sources: [], expectedOutput: "x", prerequisites: [], authority: { action: null, words: "x" }, estimate: { credits: 1, externalCents: 0, words: "x" }, priority: 1, dependsOn: [], completion: "x", state: "failed", statusLine: "Failed", steps: [], outputs: [], attempts: 3, nextRunAt: NOW, charges: [], approvals: [], createdAt: NOW, updatedAt: NOW });
    });
    const target = { kind: "retry_first_work" as const, taskId };
    const ref = fixRef(target);

    mockChat.script = [
      { toolCalls: [{ name: "open_issues", input: {} }, { name: "available_fixes", input: {} }] },
      { toolCalls: [{ name: "offer_fix", input: { ref } }, { name: "offer_fix", input: { ref: "fix_made_up" } }] },
      { text: "Your booking page work failed. You can try it again from the card below." },
    ];
    const requestId = await asked(t, owner, companyId, "Why didn't my booking page get made?");
    const read = JSON.stringify(mockChat.seen[1].messages.at(-1));
    expect(read).toContain("Your inbox needs reconnecting");
    expect(read).toContain(ref);
    // The model gets refs and plain words, never a record id.
    expect(read).not.toContain(taskId);
    expect(JSON.stringify(mockChat.seen[2].messages.at(-1))).toContain("No fix has that ref");
    const answer = await lastAnswer(owner, companyId, requestId);
    expect(answer.cards.find((card) => card.kind === "fix")).toEqual({ kind: "fix", target, title: 'Try "Make a booking page" again' });
    expect(answer.cards.find((card) => card.kind === "facts")).toMatchObject({ topic: "issues", summary: "1 open" });
    // Offering changed nothing.
    expect((await t.run((ctx) => ctx.db.get(taskId)))!.state).toBe("failed");
    expect(await t.run((ctx) => ctx.db.query("supportFixes").collect())).toHaveLength(0);

    // The Owner confirms it from the card: it runs once, and the conversation says so.
    const preview = await owner.query(api.supportFixes.preview, { companyId, target });
    await owner.mutation(api.supportFixes.apply, { companyId, target, fingerprint: preview.fingerprint, clientKey: key(), via: "assistant", requestId });
    expect((await t.run((ctx) => ctx.db.get(taskId)))!.state).toBe("queued");
    expect((await view(owner, companyId, requestId)).messages.at(-1)).toMatchObject({ author: "system", body: expect.stringContaining("confirmed a fix") });

    // A Manager is told who can make an Owner-only fix, with no card.
    mockChat.script = [{ toolCalls: [{ name: "offer_fix", input: { action: "dispatch.send_reminder", level: "execute" } }, { name: "offer_fix", input: { action: "person.pay_run", level: "execute" } }] }, { text: "Only the Owner can change that." }];
    const forManager = await asked(t, manager, companyId, "Let Dispatch send reminders on its own");
    const said = JSON.stringify(mockChat.seen[4].messages.at(-1));
    expect(said).toContain("Only the Owner");
    expect(said).toContain("Unknown action");
    expect((await lastAnswer(manager, companyId, forManager)).cards).toEqual([]);
  });

  test("a tool the role doesn't have is refused when called, even by name", async () => {
    const { t, owner, companyId } = await setup();
    const manager = await addMember(t, owner, companyId, "manager-sb", "manager");
    const office = await addMember(t, owner, companyId, "office-sb", "office");

    mockChat.script = [{ toolCalls: [{ name: "credit_usage", input: {} }] }, { text: "That's the Owner's to see." }];
    const forManager = await asked(t, manager, companyId, "What used our credits?");
    expect(JSON.stringify(mockChat.seen[1].messages.at(-1))).toContain("Owner's to see");
    expect((await lastAnswer(manager, companyId, forManager)).cards).toEqual([]);

    mockChat.script = [{ toolCalls: [{ name: "account_status", input: {} }, { name: "message_delivery", input: {} }] }, { text: "I can't check that for you." }];
    const forOffice = await asked(t, office, companyId, "Is our email connected?");
    expect(JSON.stringify(mockChat.seen[3].messages.at(-1))).toContain("Account checks are for the Owner and Managers");
    expect((await lastAnswer(office, companyId, forOffice)).cards).toEqual([]);

    // A tool nobody has, and an agent that doesn't exist, are refused too.
    mockChat.script = [{ toolCalls: [{ name: "pause_agent", input: { agent: "sales" } }, { name: "agent_activity", input: { agent: "billing" } }] }, { text: "Done checking." }];
    await asked(t, owner, companyId, "Pause Sales for me");
    const results = JSON.stringify(mockChat.seen[5].messages.at(-1));
    expect(results).toContain("There is no such tool");
    expect(results).toContain("Unknown agent");
  });

  test("account checks read only this company, and never a message's words or address", async () => {
    const { t, owner, companyId } = await setup();
    const other = await company(t, "owner-sc", "Beta Cleaning");
    await t.run(async (ctx) => {
      await ctx.db.insert("messages", { companyId, purpose: "offer", channel: "sms", agent: "dispatch", about: { table: "cleaners", id: "c1", label: "Rosa Lima" }, to: "+15125550123", body: "SECRET BODY about 12 Elm St", dedupeKey: "a1", status: "sent", attempts: 1, queuedAt: NOW - 60_000, sentAt: NOW - 50_000 });
      await ctx.db.insert("messages", { companyId, purpose: "payment_reminder", channel: "email", about: { table: "customers", id: "c2", label: "Dana Park" }, to: "dana@example.com", subject: "SECRET SUBJECT", body: "SECRET BODY", dedupeKey: "a2", status: "failed", problem: "Mailbox dana@example.com rejected it", attempts: 1, queuedAt: NOW - 120_000, failedAt: NOW - 100_000 });
      await ctx.db.insert("messages", { companyId: other.companyId, purpose: "offer", channel: "sms", about: { table: "cleaners", id: "c3", label: "Other Company Cleaner" }, body: "hi", dedupeKey: "b1", status: "delivered", attempts: 1, queuedAt: NOW - 60_000 });
    });

    mockChat.script = [{ toolCalls: [{ name: "message_delivery", input: { days: 2 } }] }, { text: "One text left Selestial; one email failed." }];
    const requestId = await asked(t, owner, companyId, "Did my messages go out?");
    const toolResult = JSON.stringify(mockChat.seen[1].messages.at(-1));
    expect(toolResult).toContain("Rosa Lima");
    expect(toolResult).toContain("Provider accepted");
    expect(toolResult).toContain("[address hidden] rejected it");
    for (const secret of ["SECRET", "+15125550123", "dana@example.com", "12 Elm St", "Other Company Cleaner"]) expect(toolResult).not.toContain(secret);

    const card = (await lastAnswer(owner, companyId, requestId)).cards[0];
    expect(card.kind).toBe("facts");
    if (card.kind !== "facts") return;
    expect(card.topic).toBe("delivery");
    expect(card.rows.map((row) => row.label)).toEqual(["Job offer to a cleaner · Rosa Lima", "Payment reminder to a customer · Dana Park"]);
    expect(card.rows[0].value).toBe("Text · Provider accepted");
    expect(JSON.stringify(card)).not.toContain("SECRET");
    expect(scrub("Call +1 (512) 555-0123 or a@b.co")).toBe("Call [number hidden] or [address hidden]");
  });

  test("account status cards come from the same checks as Account status, at the person's level", async () => {
    const { t, owner, companyId } = await setup();
    const manager = await addMember(t, owner, companyId, "manager-sd", "manager");
    mockChat.script = [{ toolCalls: [{ name: "account_status", input: { parts: ["email", "billing", "nonsense"] } }] }, { text: "Here's what I found." }];
    const forOwner = await asked(t, owner, companyId, "Is everything working?");
    const cards = (await lastAnswer(owner, companyId, forOwner)).cards;
    expect(cards.map((card) => (card.kind === "status" ? card.key : card.kind))).toEqual(["email", "billing"]);
    const ownerHealth = await owner.query(api.supportHealth.overview, { companyId });
    const ownerEmail = ownerHealth.rows.find((row) => row.key === "email")!;
    const emailCard = cards[0];
    expect(emailCard.kind === "status" && emailCard.summary).toBe(ownerEmail.summary);

    mockChat.script = [{ toolCalls: [{ name: "account_status", input: { parts: ["billing"] } }] }, { text: "Billing." }];
    const forManager = await asked(t, manager, companyId, "Is billing fine?");
    const managerCard = (await lastAnswer(manager, companyId, forManager)).cards[0];
    const managerBilling = (await manager.query(api.supportHealth.overview, { companyId })).rows.find((row) => row.key === "billing")!;
    expect(managerCard.kind === "status" && managerCard.details).toEqual(managerBilling.details);
  });

  test("guides come from the published library, and a made-up guide is refused", async () => {
    const { t, owner, companyId } = await setup();
    mockChat.script = [{ toolCalls: [{ name: "search_guides", input: { query: "connect email inbox" } }] }, { toolCalls: [{ name: "show_guide", input: { id: "help-connect-email" } }, { name: "show_guide", input: { id: "help-made-up" } }] }, { text: "Follow the guide below." }];
    const requestId = await asked(t, owner, companyId, "How do I connect my email?");
    expect(JSON.stringify(mockChat.seen[1].messages.at(-1))).toContain("help-connect-email");
    expect(JSON.stringify(mockChat.seen[2].messages.at(-1))).toContain("No published guide has that id");
    const cards = (await lastAnswer(owner, companyId, requestId)).cards;
    expect(cards).toEqual([expect.objectContaining({ kind: "guide", id: "help-connect-email" })]);

    // A guide staff retired is no longer given to the assistant.
    await t.run((ctx) => ctx.db.insert("tutorialSettings", { tutorialId: "help-connect-email", state: "retired", updatedAt: NOW, updatedBy: "staff" } as never));
    mockChat.script = [{ toolCalls: [{ name: "search_guides", input: { query: "connect email inbox" } }] }, { text: "No guide." }];
    await asked(t, owner, companyId, "How do I connect my email?");
    expect(JSON.stringify(mockChat.seen[4].messages.at(-1))).not.toContain("help-connect-email");
  });

  test("conversations are the asker's alone", async () => {
    const { t, owner, companyId } = await setup();
    const manager = await addMember(t, owner, companyId, "manager-se", "manager");
    const other = await company(t, "owner-se", "Beta Cleaning");
    const requestId = await asked(t, manager, companyId, "Why is Sales paused?");
    expect(await refusal(owner.query(api.supportAssistant.conversation, { companyId, requestId }))).toMatch(/not found|isn't available/i);
    await expect(other.as.query(api.supportAssistant.conversation, { companyId: other.companyId, requestId })).rejects.toThrow();
    expect(await owner.query(api.supportAssistant.conversations, { companyId })).toEqual([]);
    expect((await manager.query(api.supportAssistant.conversations, { companyId })).map((row) => row.id)).toEqual([requestId]);
    // Nor in anyone's list of requests, or the staff queue, until it is sent to the team.
    expect(await owner.query(api.supportRequests.list, { companyId, scope: "company", status: "all" })).toEqual([]);
    const desk = await staffDesk(t);
    expect(await refusal(desk.query(api.supportDesk.request, { requestId }))).toMatch(/not found|isn't available/i);
  });

  test("the same send twice is one question; a second question waits for the first answer", async () => {
    const { t, owner, companyId } = await setup();
    const clientKey = key();
    const first = await owner.mutation(api.supportAssistant.ask, { companyId, text: "Hello?", clientKey });
    const again = await owner.mutation(api.supportAssistant.ask, { companyId, text: "Hello?", clientKey });
    expect(first.ok && again.ok && first.requestId === again.requestId).toBe(true);
    if (!first.ok) return;
    const busy = await owner.mutation(api.supportAssistant.ask, { companyId, text: "And another thing", clientKey: key(), requestId: first.requestId });
    expect(busy).toEqual({ ok: false, state: "busy", words: expect.stringContaining("Wait for this answer") });
    await settle(t);
    expect((await view(owner, companyId, first.requestId)).messages.map((m) => m.author)).toEqual(["person", "assistant"]);
  });

  test("caps: per person each hour, per company each day, and Selestial's monthly spend", async () => {
    const { t, owner, companyId } = await setup();
    const owners = await t.run((ctx) => ctx.db.query("members").withIndex("by_company", (q) => q.eq("companyId", companyId)).first());
    await t.run((ctx) => ctx.db.insert("rateLimits", { key: memberKey(owners!._id), windowStart: NOW, count: ASSISTANT_LIMITS.perMemberHour }));
    expect(await ask(t, owner, companyId, "One more?")).toEqual({ ok: false, state: "limited", words: expect.stringContaining("this hour") });
    expect((await owner.query(api.supportAssistant.availability, { companyId })).state).toBe("limited");

    await t.run(async (ctx) => {
      const row = await ctx.db.query("rateLimits").withIndex("by_key", (q) => q.eq("key", memberKey(owners!._id))).unique();
      await ctx.db.delete(row!._id);
      await ctx.db.insert("rateLimits", { key: companyKey(companyId), windowStart: NOW, count: ASSISTANT_LIMITS.perCompanyDay });
    });
    expect(await ask(t, owner, companyId, "One more?")).toEqual({ ok: false, state: "limited", words: expect.stringContaining("today") });

    await t.run(async (ctx) => {
      const row = await ctx.db.query("rateLimits").withIndex("by_key", (q) => q.eq("key", companyKey(companyId))).unique();
      await ctx.db.delete(row!._id);
      await ctx.db.insert("supportAssistantSpend", { month: monthOf(NOW), micros: 200_000_000, runs: 900 });
    });
    expect(await ask(t, owner, companyId, "One more?")).toEqual({ ok: false, state: "limited", words: expect.stringContaining("resting") });
    process.env.SUPPORT_ASSISTANT_MONTHLY_USD = "500";
    expect((await owner.query(api.supportAssistant.availability, { companyId })).state).toBe("on");
    process.env.SUPPORT_ASSISTANT_MONTHLY_USD = "0";
    expect((await owner.query(api.supportAssistant.availability, { companyId })).state).toBe("limited");
    const stats = await t.run((ctx) => ctx.db.query("supportAssistantStats").withIndex("by_company_day", (q) => q.eq("companyId", companyId)).collect());
    expect(stats[0].limited).toBe(3);
  });

  test("Selestial pays: cost goes to its own ledger, never the company's credits", async () => {
    const { t, owner, companyId } = await setup();
    mockChat.script = [{ toolCalls: [{ name: "account_status", input: {} }] }, { text: "All good." }];
    const requestId = await asked(t, owner, companyId, "Is everything working?");
    const runs = await t.run((ctx) => ctx.db.query("supportAssistantRuns").withIndex("by_request_started", (q) => q.eq("requestId", requestId)).collect());
    expect(runs).toHaveLength(1);
    expect(runs[0]).toMatchObject({ status: "completed", usage: { inputTokens: 200, outputTokens: 40 } });
    // 200 input tokens at $2 and 40 output at $10 per million: 400 + 400 micro-dollars.
    expect(runs[0].costMicros).toBe(800);
    const spend = await t.run((ctx) => ctx.db.query("supportAssistantSpend").collect());
    expect(spend).toEqual([expect.objectContaining({ month: "2026-12", micros: 800, runs: 1 })]);
    const executions = await t.run((ctx) => ctx.db.query("aiExecutions").withIndex("by_company_created", (q) => q.eq("companyId", companyId)).collect());
    expect(executions).toEqual([]);
    const stats = await t.run((ctx) => ctx.db.query("supportAssistantStats").withIndex("by_company_day", (q) => q.eq("companyId", companyId)).collect());
    expect(stats[0]).toMatchObject({ conversations: 1, questions: 1, answers: 1, micros: 800 });
  });

  test("an outage moves to the backup, unless the Owner turned other providers off", async () => {
    const { t, owner, companyId } = await setup();
    process.env.CHAT_MOCK_FALLBACK = "1";
    mockChat.script = [{ error: "The provider is overloaded.", outage: true }];
    mockChat.fallbackScript = [{ text: "Here's the answer from the backup." }];
    const requestId = await asked(t, owner, companyId, "Why is Dispatch waiting?");
    const answer = await lastAnswer(owner, companyId, requestId);
    expect(answer.body).toBe("Here's the answer from the backup.");
    expect(answer.notice).toContain("a backup finished this answer");
    expect(JSON.stringify(answer)).not.toMatch(/openrouter|claude|sonnet|mock/i);

    await t.run((ctx) => ctx.db.patch(companyId, { aiFeatures: { otherChatModels: false } }));
    mockChat.script = [{ error: "The provider is overloaded.", outage: true }];
    mockChat.fallbackSeen = [];
    const second = await asked(t, owner, companyId, "And Sales?");
    const failed = await lastAnswer(owner, companyId, second);
    expect(failed.state).toBe("failed");
    expect(failed.notice).toContain("talk to our team");
    expect(mockChat.fallbackSeen).toEqual([]);
  });

  test("Stop ends the answer and says so", async () => {
    const { t, owner, companyId } = await setup();
    let requestId: Id<"supportRequests"> | null = null;
    mockChat.script = [{ toolCalls: [{ name: "search_guides", input: { query: "agents" } }] }, { text: "A long answer…" }];
    mockChat.onRespond = async () => {
      if (mockChat.seen.length === 2 && requestId) await owner.mutation(api.supportAssistant.stop, { companyId, requestId });
    };
    const sent = await owner.mutation(api.supportAssistant.ask, { companyId, text: "Tell me everything", clientKey: key() });
    if (sent.ok) requestId = sent.requestId;
    await settle(t);
    const answer = await lastAnswer(owner, companyId, requestId!);
    expect(answer.state).toBe("stopped");
    expect(answer.notice).toContain("Stopped");
  });

  test("a locked account, a company without a plan, and the off switch get guides and the team only", async () => {
    const { t, owner, companyId } = await setup();
    await t.run((ctx) => ctx.db.patch(companyId, { billingLockedAt: NOW }));
    expect((await owner.query(api.supportAssistant.availability, { companyId })).state).toBe("locked");
    expect(await refusal(owner.mutation(api.supportAssistant.ask, { companyId, text: "Help", clientKey: key() }))).toContain("locked");

    const setupOnly = await company(t, "owner-sf", "Gamma Cleaning");
    expect((await setupOnly.as.query(api.supportAssistant.availability, { companyId: setupOnly.companyId })).state).toBe("plan");

    await t.run((ctx) => ctx.db.patch(companyId, { billingLockedAt: undefined }));
    process.env.SUPPORT_ASSISTANT = "off";
    expect((await owner.query(api.supportAssistant.availability, { companyId })).state).toBe("off");
    expect((await ask(t, owner, companyId, "Help")).ok).toBe(false);
    delete process.env.SUPPORT_ASSISTANT;
    delete process.env.CHAT_MODEL;
    const before = process.env.ANTHROPIC_API_KEY;
    delete process.env.ANTHROPIC_API_KEY;
    try {
      expect((await owner.query(api.supportAssistant.availability, { companyId })).state).toBe("off");
    } finally {
      if (before !== undefined) process.env.ANTHROPIC_API_KEY = before;
    }
  });

  test("Talk to our team: an editable summary, sent once, sharing only what the person chose", async () => {
    const { t, owner, companyId } = await setup();
    const manager = await addMember(t, owner, companyId, "manager-sg", "manager");
    mockChat.script = [{ toolCalls: [{ name: "account_status", input: { parts: ["email"] } }] }, { text: "Your inbox needs reconnecting." }];
    const requestId = await asked(t, owner, companyId, "Recruiter stopped reading applications");

    mockChat.script = [{ toolCalls: [{ name: "write_summary", input: { issue: "Recruiter stopped reading applications.", unknown: "Why the inbox stopped.", impact: "No new applicants since Monday.", nextStep: "Check the inbox connection.", area: "recruiter" } }] }];
    expect(await owner.mutation(api.supportAssistant.prepareEscalation, { companyId, requestId })).toEqual({ state: "writing" });
    await settle(t);
    const draft = (await view(owner, companyId, requestId)).draft;
    expect(draft).toMatchObject({ state: "ready", by: "assistant", area: "recruiter", issue: "Recruiter stopped reading applications." });
    expect(draft?.state === "ready" && draft.checked[0]).toMatch(/^Email/);
    expect(mockChat.seen.at(-1)!.tools).toEqual(["write_summary"]);

    const send = () => owner.mutation(api.supportAssistant.escalate, { companyId, requestId, issue: "Recruiter stopped reading applications (edited).", unknown: "", impact: "No new applicants.", nextStep: "", area: "recruiter", blocking: true, shareConversation: false, shareStatus: true });
    const [first, second] = [await send(), await send()];
    expect(first.existing).toBe(false);
    expect(second).toEqual({ requestId, reference: first.reference, existing: true });
    const requests = await t.run((ctx) => ctx.db.query("supportRequests").withIndex("by_company_created", (q) => q.eq("companyId", companyId)).collect());
    expect(requests).toHaveLength(1);
    expect(requests[0]).toMatchObject({ stage: "team", state: "new", priority: "high", area: "recruiter", awaitingStaff: true });
    expect(requests[0].diagnostics?.rows.length).toBeGreaterThan(0);
    expect((await view(owner, companyId, requestId)).escalated?.reference).toBe(first.reference);

    // The team reads the summary as sent, and not the conversation, because it wasn't shared.
    const desk = await staffDesk(t);
    const seen = await desk.query(api.supportDesk.request, { requestId });
    expect(seen.escalation).toMatchObject({ issue: "Recruiter stopped reading applications (edited).", sharedConversation: false, sharedStatus: true });
    expect(seen.messages.map((m) => m.phase)).toEqual([null]);
    expect(seen.messages[0].body).toContain("What the assistant checked");
    expect(JSON.stringify(seen.messages)).not.toContain("Your inbox needs reconnecting.");
    // The Manager sees the request in the company's list, but not what the Owner said to the assistant.
    const forManager = await manager.query(api.supportRequests.get, { companyId, requestId });
    expect(forManager.messages.map((m) => m.phase)).toEqual([null]);
    // The Owner still sees their own conversation on the request.
    const forOwner = await owner.query(api.supportRequests.get, { companyId, requestId });
    expect(forOwner.messages.map((m) => m.phase)).toEqual(["assistant", "assistant", null]);
    // Once it's with the team, the assistant takes no more questions on it.
    expect(await ask(t, owner, companyId, "Anything else?", requestId)).toMatchObject({ ok: false, state: "busy" });
  });

  test("a question from an issue card keeps the issue: private until sent, then with it, and one request for both ways", async () => {
    const { t, owner, companyId } = await setup();
    const office = await addMember(t, owner, companyId, "office-inc", "office");
    const incident = (id: Id<"companies">, kind: "mailbox_reconnect" | "ai_settlement_unverified" = "mailbox_reconnect") =>
      t.run((ctx) => ctx.db.insert("incidents", { key: `${kind}:${id}:${key()}`, check: "mailboxes", kind, area: "connections", companyId: id, severity: "high", state: "waiting_owner", title: "Inbox", impact: "x", nextAction: "x", related: [], occurrences: 1, recoveryAttempts: 0, firstSeenAt: NOW, lastSeenAt: NOW, lastCheckedAt: NOW, resolvedAt: 0, updatedAt: NOW }));
    const incidentId = await incident(companyId);
    const card = (await owner.query(api.operations.issues, { companyId })).open[0];

    // Refused: another company's issue, one with no card, and anyone who doesn't see the cards.
    const { companyId: other } = await company(t, "owner-other", "Beta Cleaning");
    const from = (as: As, id: Id<"incidents">) => as.mutation(api.supportAssistant.ask, { companyId, text: "Explain it", clientKey: key(), incidentId: id });
    expect(await refusal(from(owner, await incident(other)))).toBe("Not found.");
    expect(await refusal(from(owner, await incident(companyId, "ai_settlement_unverified")))).toBe("Not found.");
    expect(await refusal(from(office, incidentId))).toBe("Not found.");

    // The same press twice is one question, and the model finds the issue by the reference on the card.
    mockChat.script = [{ toolCalls: [{ name: "open_issues", input: {} }] }, { text: "Your inbox needs reconnecting." }];
    const press = { companyId, text: `Explain our open issue ${card.reference}`, clientKey: key(), page: "/app", incidentId };
    const [one, two] = [await owner.mutation(api.supportAssistant.ask, press), await owner.mutation(api.supportAssistant.ask, press)];
    await settle(t);
    if (!one.ok || !two.ok) throw new Error("refused");
    expect(two.requestId).toBe(one.requestId);
    expect(mockChat.seen).toHaveLength(2);
    expect(JSON.stringify(mockChat.seen[1].messages)).toContain(card.reference);

    // Not sent yet: nothing that works from an issue's requests can reach the conversation, and support hasn't been told.
    const linked = () => t.run((ctx) => ctx.db.query("supportRequests").withIndex("by_incident", (q) => q.eq("incidentId", incidentId)).collect());
    expect(await linked()).toEqual([]);
    expect((await owner.query(api.operations.issues, { companyId })).open[0].supportAsked).toBe(false);

    const sent = await owner.mutation(api.supportAssistant.escalate, { companyId, requestId: one.requestId, issue: "Our inbox needs reconnecting and we can't.", unknown: "", impact: "", nextStep: "", area: "email_connection", blocking: false, shareConversation: true, shareStatus: true });
    expect(await linked()).toMatchObject([{ _id: one.requestId, stage: "team" }]);
    expect((await linked())[0].aboutIncidentId).toBeUndefined();
    expect((await owner.query(api.operations.issues, { companyId })).open[0].supportAsked).toBe(true);

    // Selestial's team sees it in the queue with the issue; Contact support on the card opens it, not a second one.
    const desk = await staffDesk(t);
    expect((await desk.query(api.supportDesk.queue, { view: "open" })).map((row) => [row.reference, row.incident])).toEqual([[sent.reference, card.reference]]);
    expect(await owner.mutation(api.supportRequests.fromIssue, { companyId, incidentId, clientKey: key() })).toMatchObject({ kind: "request", requestId: one.requestId, existing: true });
  });

  test("the instructions keep a rejection, a missing issue and sign-in codes straight", async () => {
    const { t, owner, companyId } = await setup();
    mockChat.script = [{ text: "ok" }];
    await asked(t, owner, companyId, "Hello");
    const { system } = mockChat.seen[0];
    expect(system).toContain("If none has it, say you can't find it");
    expect(system).toContain("is not a rejection");
    expect(system).toContain("When no reason was recorded, say so");
    expect(system).toContain("for sign-in trouble, offer the team");
  });

  test("a shared conversation goes to the team; without the model the summary is built from the checks", async () => {
    const { t, owner, companyId } = await setup();
    mockChat.script = [{ toolCalls: [{ name: "agent_settings", input: { agent: "sales" } }] }, { text: "Sales is on." }];
    const requestId = await asked(t, owner, companyId, "Sales isn't replying to leads");
    process.env.SUPPORT_ASSISTANT = "off";
    expect(await owner.mutation(api.supportAssistant.prepareEscalation, { companyId, requestId })).toEqual({ state: "ready" });
    const draft = (await view(owner, companyId, requestId)).draft;
    expect(draft).toMatchObject({ state: "ready", by: "checks", issue: "Sales isn't replying to leads", checked: ["Sales settings: Sales is on."] });
    await owner.mutation(api.supportAssistant.escalate, { companyId, requestId, issue: "Sales isn't replying to leads", unknown: "", impact: "", nextStep: "", area: "sales", blocking: false, shareConversation: true, shareStatus: false });
    const seen = await (await staffDesk(t)).query(api.supportDesk.request, { requestId });
    expect(seen.messages.map((m) => [m.author, m.phase])).toEqual([["customer", "assistant"], ["assistant", "assistant"], ["customer", null]]);
    expect(seen.snapshot).toBeNull();
  });

  test("feedback is counted; an answer is never a resolution", async () => {
    const { t, owner, companyId } = await setup();
    const requestId = await asked(t, owner, companyId, "How do I invite a teammate?");
    const answer = await lastAnswer(owner, companyId, requestId);
    await owner.mutation(api.supportAssistant.feedback, { companyId, messageId: answer.id, helpful: true });
    await owner.mutation(api.supportAssistant.feedback, { companyId, messageId: answer.id, helpful: false });
    expect((await lastAnswer(owner, companyId, requestId)).feedback).toBe(false);
    const stats = await t.run((ctx) => ctx.db.query("supportAssistantStats").withIndex("by_company_day", (q) => q.eq("companyId", companyId)).unique());
    expect(stats).toMatchObject({ helpful: 0, unhelpful: 1 });
    const request = await t.run((ctx) => ctx.db.get(requestId));
    expect(request).toMatchObject({ stage: "assistant", state: "new" });
    expect(request?.resolvedAt).toBeUndefined();
  });

  test("an interrupted answer is closed honestly, and old conversations are removed after 90 days", async () => {
    const { t, owner, companyId } = await setup();
    const sent = await owner.mutation(api.supportAssistant.ask, { companyId, text: "Hello?", clientKey: key() });
    if (!sent.ok) throw new Error("refused");
    // The worker never ran; three minutes later the sweep closes it.
    await t.run(async (ctx) => {
      for (const job of await ctx.db.system.query("_scheduled_functions").collect()) if (job.state.kind === "pending") await ctx.scheduler.cancel(job._id);
    });
    vi.setSystemTime(NOW + 4 * 60_000);
    await t.mutation(internal.supportAssistant.sweep, {});
    expect((await lastAnswer(owner, companyId, sent.requestId)).state).toBe("failed");

    vi.setSystemTime(NOW + 91 * DAY);
    await t.mutation(internal.supportAssistant.purge, {});
    const left = await t.run(async (ctx) => ({
      request: await ctx.db.get(sent.requestId),
      messages: await ctx.db.query("supportMessages").withIndex("by_request_at", (q) => q.eq("requestId", sent.requestId)).collect(),
      runs: await ctx.db.query("supportAssistantRuns").withIndex("by_request_started", (q) => q.eq("requestId", sent.requestId)).collect(),
      stats: await ctx.db.query("supportAssistantStats").withIndex("by_company_day", (q) => q.eq("companyId", companyId)).collect(),
    }));
    expect(left.request).toBeNull();
    expect(left.messages).toEqual([]);
    expect(left.runs).toEqual([]);
    expect(left.stats[0]).toMatchObject({ questions: 1, failed: 1 });
  });
});
