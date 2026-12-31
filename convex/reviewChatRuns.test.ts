/** @vitest-environment edge-runtime */
/**
 * Platform review (P2-068 to P2-070, P3-054, P3-055, P4-084 to P4-086): Company Chat's run engine, tools and AI
 * switches. An Owner-only Quality case's task stays out of an Office member's Chat, staff and Owner switches stop
 * photos, video and draft text reaching providers, a long review is not swept as interrupted, an approved step no
 * longer leaves the chat waiting, impossible dates are refused and clock changes respected, and earlier research
 * chats stay listed. Each test failed before its repair. Mock providers only: the chat model is the scripted mock,
 * provider HTTP is a stub that records calls and answers nothing useful.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { dispatchTestEnv, flush } from "../tests/dispatchHarness";
import { addMember, company, dispatchPlace, NOW, start, type T } from "../tests/harness";
import { qualitySetup } from "../tests/qualityHarness";
import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { mockChat } from "./lib/chat/model";

let keys = 0;
const key = () => `review-key-${(keys += 1)}`;
const settle = (t: T) => t.finishAllScheduledFunctions(vi.runAllTimers);

type Call = { url: string; method: string; body: string };
let calls: Call[] = [];

function resetChat() {
  process.env.CHAT_MODEL = "mock";
  mockChat.script = [];
  mockChat.seen = [];
  mockChat.fallbackScript = [];
  mockChat.fallbackSeen = [];
  mockChat.onRespond = null;
}

function stubProviders() {
  calls = [];
  vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    calls.push({ url, method: init?.method ?? "GET", body: typeof init?.body === "string" ? init.body : "" });
    return new Response("{}", { status: 404, headers: { "content-type": "application/json" } });
  });
}

// ── Restricted Quality cases through Chat's task tools ─────────────────────────────────────────────

describe("restricted Quality cases in Chat", () => {
  let undo = () => {};
  beforeEach(() => {
    undo = dispatchTestEnv();
    resetChat();
  });
  afterEach(() => {
    undo();
    delete process.env.CHAT_MODEL;
  });

  // Before the repair: list_tasks returns the restricted case's task ("Dana Whitfield: a serious concern ...") to the Office
  // member, although the Tasks page and overview hide it from them (qualityTaskHidden is never applied in Chat).
  it("keeps an Owner-only Quality case's task out of an Office member's Chat task list", async () => {
    const s = await qualitySetup();
    await s.trustRequests();
    await s.submitted({ checklist: [{ label: "Clean the shower", state: "done" }], after: 3, report: "A picture frame in the hallway was broken when we finished." });
    const [qcase] = await s.qcases();
    expect(qcase).toMatchObject({ restricted: true });
    const task = await s.t.run(async (ctx) => ctx.db.get(qcase.taskId!));
    const office = await addMember(s.t, s.as, s.companyId, "office-1", "office");
    mockChat.script = [{ toolCalls: [{ name: "list_tasks", input: { status: task!.status } }] }, { text: "Here are the tasks." }];
    await office.mutation(api.chat.send, { companyId: s.companyId, text: "Which tasks are waiting?", clientKey: key() });
    await flush(s.t);
    const shown = JSON.stringify(mockChat.seen.at(-1)!.messages.at(-1));
    expect(shown).toContain("tasks");
    expect(shown).not.toContain(task!.title);
  });
});

// ── Dates the model writes into tasks ──────────────────────────────────────────────────────────────

describe("task deadlines from Chat", () => {
  let undo = () => {};
  beforeEach(() => {
    undo = dispatchTestEnv();
    resetChat();
  });
  afterEach(() => {
    undo();
    delete process.env.CHAT_MODEL;
  });

  const task = (title: string, due: string) => ({ name: "create_task", input: { agent: "dispatch", title, nextAction: "Call the customer", due, completionCondition: "Customer called" } });
  const tasksTitled = (t: T, title: string) => t.run(async (ctx) => (await ctx.db.query("tasks").collect()).filter((row) => row.title === title));

  // Before the repair: "2027-04-31" is accepted and the task is created due May 1; "2027-03-05T25:30" is accepted and the
  // task is created due 1:30 on March 6. Neither is refused.
  it("refuses a task deadline on a day or at a time that does not exist", async () => {
    const t = start();
    const { as, companyId } = await company(t, "owner-a", "Alpha Cleaning");
    mockChat.script = [{ toolCalls: [task("Call about April 31", "2027-04-31"), task("Call at 25:30", "2027-03-05T25:30")] }, { text: "Done." }];
    await as.mutation(api.chat.send, { companyId, text: "Make two follow-up tasks.", clientKey: key() });
    await flush(t);
    expect(JSON.stringify(mockChat.seen.at(-1)!.messages.at(-1))).toContain("refused");
    expect(await tasksTitled(t, "Call about April 31")).toEqual([]);
    expect(await tasksTitled(t, "Call at 25:30")).toEqual([]);
  });

  // Before the repair: on the day the clocks go forward (Sunday March 14, 2027 in America/Chicago) the task is due at 10:00,
  // because the time is added to local midnight as a plain number of hours.
  it("puts a Chat task due at 9:00 on the day the clocks change at 9:00 on the company's clock", async () => {
    const t = start();
    const { as, companyId } = await company(t, "owner-a", "Alpha Cleaning");
    mockChat.script = [{ toolCalls: [task("Call after the clocks change", "2027-03-14T09:00")] }, { text: "Done." }];
    await as.mutation(api.chat.send, { companyId, text: "Make a follow-up task.", clientKey: key() });
    await flush(t);
    const [row] = await tasksTitled(t, "Call after the clocks change");
    const local = new Intl.DateTimeFormat("en-US", { timeZone: "America/Chicago", hour: "2-digit", minute: "2-digit", hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit" }).format(row.dueAt);
    expect(local).toBe("03/14/2027, 09:00");
  });
});

// ── AI switched off ────────────────────────────────────────────────────────────────────────────────

const PNG = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";
const STAFF = { subject: "user_staff", email: "staff@selestial.example", emailVerified: true, name: "Staff", fva: [1, 1] };

describe("provider calls from Chat", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
    resetChat();
    stubProviders();
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    for (const name of ["CHAT_MODEL", "ANTHROPIC_API_KEY", "OPENAI_API_KEY", "STAFF_BOOTSTRAP_EMAIL"]) delete process.env[name];
  });

  async function visitWithPhotos(t: T, as: ReturnType<T["withIdentity"]>, companyId: Id<"companies">) {
    const place = await dispatchPlace(as, companyId);
    const jobId = await as.mutation(api.jobs.create, { companyId, ...place, serviceType: "standard", scope: "Kitchen and two bathrooms", startsAt: NOW + 3_600_000, endsAt: NOW + 7_200_000 });
    return t.run(async (ctx) => {
      const cleanerId = await ctx.db.insert("cleaners", { companyId, name: "Rosa", engagement: "contractor", status: "ready", skills: [], serviceAreas: [], createdAt: NOW });
      const assignmentId = await ctx.db.insert("assignments", { companyId, jobId, cleanerId, status: "accepted", scope: "x", payCents: 8000, offeredAt: NOW, respondBy: NOW + 1 });
      for (const kind of ["before", "after"] as const) {
        const storageId = await ctx.storage.store(new Blob([Uint8Array.from(atob(PNG), (c) => c.charCodeAt(0))], { type: "image/png" }));
        await ctx.db.insert("evidence", { companyId, jobId, assignmentId, cleanerId, kind, storageId, clientKey: `${kind}-1`, uploadedAt: NOW });
      }
      return jobId;
    });
  }

  // Before the repair: the AI page reports photo understanding "disabled", yet review_visit_photos still POSTs the visit's
  // photos to api.anthropic.com, because performWork resolves the capability without the staff setting.
  it("does not send a visit's photos to a model after Selestial staff switch photo understanding off", async () => {
    const t = start();
    const { as, companyId } = await company(t, "owner-a", "Alpha Cleaning");
    process.env.ANTHROPIC_API_KEY = "test";
    process.env.STAFF_BOOTSTRAP_EMAIL = STAFF.email;
    await t.withIdentity(STAFF).mutation(api.aiAdmin.setCapability, { capability: "image_understanding", enabled: false, evaluation: "rejected" });
    // The company's own AI page now says photo review is switched off.
    const overview = await as.query(api.ai.overview, { companyId });
    expect(overview.capabilities.find((row) => row.capability === "image_understanding")?.state).toBe("disabled");
    const jobId = await visitWithPhotos(t, as, companyId);
    mockChat.script = [{ toolCalls: [{ name: "review_visit_photos", input: { jobId } }] }, { text: "Here is what the photos show." }];
    await as.mutation(api.chat.send, { companyId, text: "Check the photos from this visit.", clientKey: key() });
    await settle(t);
    expect(calls.filter((call) => call.url.includes("api.anthropic.com"))).toEqual([]);
  });

  // Before the repair: the photo review gives the run no heartbeat, so the sweep closes the still-working run as "interrupted"
  // after 3 minutes; the review's result is then thrown away and the answer is never written.
  it("does not mark an answer interrupted while it is still waiting on a long photo review", async () => {
    const t = start();
    const { as, companyId } = await company(t, "owner-a", "Alpha Cleaning");
    process.env.ANTHROPIC_API_KEY = "test";
    const jobId = await visitWithPhotos(t, as, companyId);
    let swept = false;
    vi.stubGlobal("fetch", async (input: RequestInfo | URL) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      calls.push({ url, method: "POST", body: "" });
      if (!swept && url.includes("api.anthropic.com")) {
        // The provider takes over three minutes to look at the photos (inside its own 120 s timeout and two retries);
        // meanwhile the two-minute cron runs the sweep.
        swept = true;
        vi.setSystemTime(Date.now() + 3.5 * 60_000);
        await t.mutation(internal.chatRuns.sweep, {});
      }
      return new Response("{}", { status: 404, headers: { "content-type": "application/json" } });
    });
    mockChat.script = [{ toolCalls: [{ name: "review_visit_photos", input: { jobId } }] }, { text: "Here is what the photos show." }];
    const sent = await as.mutation(api.chat.send, { companyId, text: "Check the photos from this visit.", clientKey: key() });
    // A little at a time: running every timer would end the client's own time limit before the ledger has answered.
    await t.finishAllScheduledFunctions(() => vi.advanceTimersByTime(100));
    expect(swept).toBe(true);
    const view = await as.query(api.chat.thread, { companyId, conversationId: sent.conversationId });
    expect(view.run).toMatchObject({ status: "completed", error: null });
    expect(JSON.stringify(view.messages.at(-1)!.parts)).toContain("Here is what the photos show.");
  });

  // Before the repair: with document search off, saving a draft still POSTs its text to api.openai.com/v1/embeddings
  // (knowledge.index never reads the company's documentSearch switch).
  it("does not send drafts to the embedding provider after the Owner switches document search off", async () => {
    const t = start();
    const { as, companyId } = await company(t, "owner-a", "Alpha Cleaning");
    process.env.OPENAI_API_KEY = "test";
    await as.mutation(api.ai.setFeatures, { companyId, imageGeneration: true, videoGeneration: true, photoReview: true, documentSearch: false });
    await as.mutation(api.chatArtifacts.create, { companyId, title: "Whitfield agreement", kind: "agreement", content: "Dana Whitfield, 12 Elm St. Gate code 4411." });
    await settle(t);
    expect(calls.filter((call) => call.url.includes("/v1/embeddings"))).toEqual([]);
  });

  // Before the repair: with embeddings switched off by staff, saving a draft still POSTs its text to api.openai.com/v1/embeddings
  // (knowledge.index resolves "embed" without the staff setting).
  it("does not send drafts to the embedding provider after Selestial staff switch embeddings off", async () => {
    const t = start();
    const { as, companyId } = await company(t, "owner-a", "Alpha Cleaning");
    process.env.OPENAI_API_KEY = "test";
    process.env.STAFF_BOOTSTRAP_EMAIL = STAFF.email;
    await t.withIdentity(STAFF).mutation(api.aiAdmin.setCapability, { capability: "embed", enabled: false, evaluation: "rejected" });
    await as.mutation(api.chatArtifacts.create, { companyId, title: "Whitfield agreement", kind: "agreement", content: "Dana Whitfield, 12 Elm St. Gate code 4411." });
    await settle(t);
    expect(calls.filter((call) => call.url.includes("/v1/embeddings"))).toEqual([]);
  });
});

// ── Approving while the answer is still being written ──────────────────────────────────────────────

describe("approving a step while the answer is still being written", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
    resetChat();
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    for (const name of ["CHAT_MODEL", "OPENAI_API_KEY"]) delete process.env[name];
  });

  // Before the repair: the person approves the only waiting step while a later step in the same answer (a document search)
  // is still running; the run then closes as "awaiting_approval" and the chat stays marked as needing approval
  // with nothing left to approve, until the person sends another message.
  it("does not leave the chat marked as needing approval once the person approved its only waiting step", async () => {
    const t = start();
    const { as, companyId } = await company(t, "owner-a", "Alpha Cleaning");
    const artifactId = await as.mutation(api.chatArtifacts.create, { companyId, title: "Whitfield agreement", kind: "agreement", content: "Weekly cleaning, Tuesdays." });
    process.env.OPENAI_API_KEY = "test";
    let decided: { status: string } | null = null;
    vi.stubGlobal("fetch", async () => {
      if (!decided) {
        const waiting = await t.run(async (ctx) => (await ctx.db.query("chatActionSteps").collect()).filter((row) => row.status === "awaiting_approval"));
        // The person presses Approve on the card the thread is already showing.
        if (waiting.length === 1) decided = await as.mutation(api.chat.decideStep, { companyId, stepId: waiting[0]._id, approve: true });
      }
      return new Response("{}", { status: 404, headers: { "content-type": "application/json" } });
    });
    mockChat.script = [{ toolCalls: [{ name: "record_draft_status", input: { artifactId, version: 1, state: "terms_approved" } }, { name: "search_company_documents", input: { query: "Whitfield terms" } }] }];
    const sent = await as.mutation(api.chat.send, { companyId, text: "Mark the Whitfield terms approved and find what we said about Tuesdays.", clientKey: key() });
    await settle(t);
    expect(decided).toMatchObject({ status: "done" });
    const view = await as.query(api.chat.thread, { companyId, conversationId: sent.conversationId });
    const steps = await t.run(async (ctx) => ctx.db.query("chatActionSteps").collect());
    expect(steps.map((step) => step.status)).toEqual(["done", "refused"]);
    expect(view.conversation.state).not.toBe("awaiting_approval");
  });
});

// ── Lists that stop at a cap ───────────────────────────────────────────────────────────────────────

describe("research chats on Research & Insights", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
    resetChat();
  });
  afterEach(() => {
    vi.useRealTimers();
    delete process.env.CHAT_MODEL;
  });

  // Before the repair: the query reads the member's 100 most recently updated chats and only then keeps research ones, so
  // after 100 ordinary chats the Research page's "earlier research chats" list is empty.
  it("still lists a member's research chat after they have had 100 ordinary chats since", async () => {
    const t = start();
    const { as, companyId } = await company(t, "owner-a", "Alpha Cleaning");
    const research = await as.mutation(api.chat.send, { companyId, text: "What do move-out cleans cost near Austin?", clientKey: key(), origin: { kind: "research" } });
    await settle(t);
    await t.run(async (ctx) => {
      const member = (await ctx.db.query("members").collect()).find((row) => row.companyId === companyId)!;
      for (let i = 1; i <= 100; i += 1) {
        await ctx.db.insert("conversations", { companyId, createdBy: member._id, title: `Chat ${i}`, titleSource: "generated", visibility: "private", state: "completed", searchText: `chat ${i}`, shelf: "active", messageCount: 2, createdAt: NOW + i * 60_000, updatedAt: NOW + i * 60_000 });
      }
    });
    const listed = await as.query(api.chat.researchChats, { companyId });
    expect(listed.map((row) => row.id)).toEqual([research.conversationId]);
  });
});
