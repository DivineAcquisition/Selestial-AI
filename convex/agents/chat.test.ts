/**
 * @vitest-environment edge-runtime
 *
 * Agent chat: talking to one agent runs it on the runtime with the conversation as its goal, shows its steps and
 * what its tools display, keeps chats private, lets the agent post first in its feed when it acted on its own,
 * and shows it pictures.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { addMember, company, readyMessaging, refusal, start } from "../../tests/harness";
import { api } from "../_generated/api";
import type { Id } from "../_generated/dataModel";
import type { MutationCtx } from "../_generated/server";
import { setPermission } from "../lib/compliance/permissions";
import { recordEvent } from "../lib/events";
import { AGENT_TEAM_TOOLS } from "../lib/chat/agentTeamTools";
import { withImages } from "./runtime/loop";
import type { LLMMessage } from "./runtime/provider";
import { toAnthropicMessages } from "./runtime/providers/anthropic";
import { mockAgentLLM, resetMockAgentLLM } from "./runtime/providers/mock";
import { setTestTools } from "./runtime/registry";
import { defineTool } from "./runtime/tool";

type T = ReturnType<typeof start>;

const LOOK = defineTool({
  name: "t_look",
  agent: "recruiter",
  description: "Look at applicants",
  risk: "read",
  input: { type: "object", properties: {} },
  async execute() {
    return { ok: true, summary: "Found 2 applicants.", result: { applicants: ["Maya", "Sam"] }, display: [{ kind: "records", title: "Applicants", items: [{ title: "Maya", badge: "new" }, { title: "Sam" }] }, { kind: "chart", title: "Scores", points: [{ label: "Maya", value: 82 }] }] };
  },
});

const SEND = defineTool({
  name: "t_send",
  agent: "recruiter",
  description: "Send a message",
  risk: "external_send",
  action: "recruiter.reply_inquiry",
  input: { type: "object", properties: { to: { type: "string" }, body: { type: "string" } } },
  async review(_ctx, input) {
    return { summary: `Email ${input.to}: ${input.body}`, recipient: String(input.to), recipientOnRecord: true };
  },
  async execute() {
    return { ok: true, summary: "Sent" };
  },
});

async function setup() {
  const t = start();
  const { as, companyId } = await company(t, "owner-a", "Alpha Cleaning");
  await t.run((ctx) => ctx.db.patch(companyId, { plan: "expand" }));
  await readyMessaging(t, companyId);
  await t.run(async (ctx) => {
    const applicantId = await ctx.db.insert("applicants", { companyId, name: "Maya", email: "maya@example.com", createdAt: Date.now() });
    await setPermission(ctx as unknown as MutationCtx, { companyId, recipient: { kind: "applicant", id: applicantId }, channel: "email", category: "recruiting", status: "granted", source: "job_application", evidence: "Applied.", recordedBy: { kind: "system" }, at: Date.now(), actor: { kind: "system" } });
  });
  const enable = () => as.mutation(api.agentRuntime.setAgent, { companyId, agent: "recruiter", enabled: true });
  const settle = () => t.finishAllScheduledFunctions(vi.runAllTimers);
  return { t, as, companyId, enable, settle };
}

describe("agent chat", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    process.env.AGENT_LLM_PROVIDER = "mock";
    resetMockAgentLLM();
    setTestTools("recruiter", [LOOK, SEND]);
  });
  afterEach(() => {
    vi.useRealTimers();
    delete process.env.AGENT_LLM_PROVIDER;
    setTestTools("recruiter", null);
  });

  it("saves a whole document, and still has all of it when asked to change it", async () => {
    const s = await setup();
    await s.enable();
    const guide = `${"Dust from the top down, then the floors. ".repeat(220)}THE LAST LINE`;
    mockAgentLLM.script = [{ toolCalls: [{ name: "prepare_draft", input: { tool: "save_draft", arguments: JSON.stringify({ title: "Training guide", kind: "sop", content: guide }) } }] }, { text: guide }];
    const { threadId } = await s.as.mutation(api.agentChat.send, { companyId: s.companyId, agent: "recruiter", text: "Write our training guide.", clientKey: "guide-1" });
    await s.settle();
    const drafts = await s.t.run((ctx) => ctx.db.query("chatArtifactVersions").collect());
    expect(drafts.map((row) => row.content)).toEqual([guide]);
    mockAgentLLM.script = [{ text: "Shorter now." }];
    await s.as.mutation(api.agentChat.send, { companyId: s.companyId, agent: "recruiter", threadId, text: "Make it shorter.", clientKey: "guide-2" });
    await s.settle();
    expect(JSON.stringify(mockAgentLLM.seen.at(-1)!.messages)).toContain("THE LAST LINE");
  });

  it("answers without being switched on, and says why once the Owner switches it off", async () => {
    const s = await setup();
    const before = await s.as.query(api.agentChat.agents, { companyId: s.companyId });
    expect(before.find((a) => a.agent === "recruiter")).toMatchObject({ available: true });
    await s.as.mutation(api.agentRuntime.setAgent, { companyId: s.companyId, agent: "recruiter", enabled: true });
    await s.as.mutation(api.agentRuntime.setAgent, { companyId: s.companyId, agent: "recruiter", enabled: false });
    const listed = await s.as.query(api.agentChat.agents, { companyId: s.companyId });
    expect(listed.find((a) => a.agent === "recruiter")).toMatchObject({ available: false, fix: "settings" });
    expect(await refusal(s.as.mutation(api.agentChat.send, { companyId: s.companyId, agent: "recruiter", text: "Who applied today?" }))).toMatch(/switched off/);
  });

  it("answers through a run, showing its steps and what its tools display", async () => {
    const s = await setup();
    await s.enable();
    resetMockAgentLLM([{ text: "Let me look.", toolCalls: [{ name: "t_look", input: {} }] }, { text: "Maya and Sam applied today." }]);
    const { threadId } = await s.as.mutation(api.agentChat.send, { companyId: s.companyId, agent: "recruiter", text: "Who applied today?", context: { path: "/app/agents/recruiter", label: "Recruiter" } });
    await s.settle();
    const view = (await s.as.query(api.agentChat.thread, { companyId: s.companyId, threadId }))!;
    expect(view).toMatchObject({ agent: "recruiter", kind: "chat", title: "Who applied today?" });
    expect(view.messages).toHaveLength(1);
    const run = view.messages[0].run!;
    expect(run).toMatchObject({ status: "done", result: "Maya and Sam applied today." });
    const tool = run.steps.find((step) => step.tool === "t_look")!;
    expect(tool.decision).toBe("read");
    expect(tool.display).toEqual([
      { kind: "records", title: "Applicants", items: [{ title: "Maya", badge: "new" }, { title: "Sam" }] },
      { kind: "chart", title: "Scores", points: [{ label: "Maya", value: 82 }] },
    ]);
    // The display is for the screen: the log keeps the result without it, and a chat is never sent what a tool was given or returned.
    expect((await s.t.run((ctx) => ctx.db.query("agentRunSteps").collect())).find((row) => row.tool === "t_look")?.output).not.toContain("chart");
    expect(tool).not.toHaveProperty("output");
    expect(tool).not.toHaveProperty("input");
    // The model was told who it is talking with and what page they are on.
    expect(mockAgentLLM.seen[0].messages[0]).toMatchObject({ role: "user" });
    const first = (mockAgentLLM.seen[0].messages[0] as { text: string }).text;
    expect(first).toContain("Who applied today?");
    expect(first).toContain("/app/agents/recruiter");

    const threads = await s.as.query(api.agentChat.threads, { companyId: s.companyId });
    expect(threads).toMatchObject([{ id: threadId, preview: "Maya and Sam applied today.", unread: true }]);
    await s.as.mutation(api.agentChat.read, { companyId: s.companyId, threadId });
    expect((await s.as.query(api.agentChat.threads, { companyId: s.companyId }))[0].unread).toBe(false);
  });

  it("records a message sent again with the same key once, with one run and one model call (audit finding 06)", async () => {
    const s = await setup();
    await s.enable();
    resetMockAgentLLM([{ text: "Maya applied." }]);
    const send = (extra: { threadId?: Id<"agentThreads"> } = {}) => s.as.mutation(api.agentChat.send, { companyId: s.companyId, agent: "recruiter", text: "Who applied?", clientKey: "agent-chat-key-0001", ...extra });
    const first = await send();
    // The answer was lost, so the browser sends the same message again, still without a thread.
    const again = await send();
    expect(again).toEqual({ threadId: first.threadId, runId: first.runId, duplicate: true });
    await s.settle();
    const view = (await s.as.query(api.agentChat.thread, { companyId: s.companyId, threadId: first.threadId }))!;
    expect(view.messages).toHaveLength(1);
    expect(mockAgentLLM.seen).toHaveLength(1);
    expect(await s.t.run((ctx) => ctx.db.query("agentThreads").collect())).toHaveLength(1);
    // A different message, or the same key from someone else, is its own.
    resetMockAgentLLM([{ text: "She has two years of experience." }]);
    const next = await s.as.mutation(api.agentChat.send, { companyId: s.companyId, threadId: first.threadId, agent: "recruiter", text: "Tell me about her.", clientKey: "agent-chat-key-0002" });
    expect(next.duplicate).toBe(false);
    expect(next.runId).not.toBe(first.runId);
    const office = await addMember(s.t, s.as, s.companyId, "office-a", "office");
    const theirs = await office.mutation(api.agentChat.send, { companyId: s.companyId, agent: "recruiter", text: "Who applied?", clientKey: "agent-chat-key-0001" });
    expect(theirs.duplicate).toBe(false);
    expect(theirs.threadId).not.toBe(first.threadId);
  });

  it("carries the conversation into the next message", async () => {
    const s = await setup();
    await s.enable();
    resetMockAgentLLM([{ text: "Maya applied." }]);
    const { threadId } = await s.as.mutation(api.agentChat.send, { companyId: s.companyId, agent: "recruiter", text: "Who applied?" });
    await s.settle();
    resetMockAgentLLM([{ text: "She has two years of experience." }]);
    await s.as.mutation(api.agentChat.send, { companyId: s.companyId, threadId, agent: "recruiter", text: "Tell me about her." });
    await s.settle();
    const text = (mockAgentLLM.seen[0].messages[0] as { text: string }).text;
    expect(text).toContain("Them: Who applied?");
    expect(text).toContain("You: Maya applied.");
    expect(text).toContain("Tell me about her.");
  });

  it("shows a proposal inline, waiting for a decision", async () => {
    const s = await setup();
    await s.enable();
    resetMockAgentLLM([{ toolCalls: [{ name: "t_send", input: { to: "maya@example.com", body: "Can you start Monday?" } }] }]);
    const { threadId } = await s.as.mutation(api.agentChat.send, { companyId: s.companyId, agent: "recruiter", text: "Ask Maya if she can start Monday." });
    await s.settle();
    const run = (await s.as.query(api.agentChat.thread, { companyId: s.companyId, threadId }))!.messages[0].run!;
    expect(run.status).toBe("waiting_approval");
    expect(run.steps.find((step) => step.decision === "proposed")!.approval).toMatchObject({ status: "pending" });
  });

  it("keeps a chat private to the person who wrote it, and lets Office chat but not read an agent's own feed", async () => {
    const s = await setup();
    await s.enable();
    const { threadId } = await s.as.mutation(api.agentChat.send, { companyId: s.companyId, agent: "recruiter", text: "Hi" });
    await s.settle();
    const manager = await addMember(s.t, s.as, s.companyId, "manager-b", "manager");
    expect(await manager.query(api.agentChat.thread, { companyId: s.companyId, threadId })).toBeNull();
    expect(await manager.query(api.agentChat.threads, { companyId: s.companyId })).toEqual([]);
    expect(await refusal(manager.mutation(api.agentChat.send, { companyId: s.companyId, threadId, agent: "recruiter", text: "Hi" }))).toBeTruthy();
    const office = await addMember(s.t, s.as, s.companyId, "office-c", "office");
    const own = await office.mutation(api.agentChat.send, { companyId: s.companyId, agent: "recruiter", text: "Hi" });
    expect(await office.query(api.agentChat.thread, { companyId: s.companyId, threadId: own.threadId })).not.toBeNull();
    expect(await office.query(api.agentChat.thread, { companyId: s.companyId, threadId })).toBeNull();
    expect((await office.query(api.agentChat.agents, { companyId: s.companyId })).every((a) => a.feedId === null)).toBe(true);
    expect(await refusal(office.mutation(api.agentChat.openFeed, { companyId: s.companyId, agent: "recruiter" }))).toBeTruthy();
  });

  it("stops the agent's work on a thread", async () => {
    const s = await setup();
    await s.enable();
    const { threadId, runId } = await s.as.mutation(api.agentChat.send, { companyId: s.companyId, agent: "recruiter", text: "Look into everyone." });
    await s.as.mutation(api.agentChat.stop, { companyId: s.companyId, threadId });
    expect(await s.t.run(async (ctx) => (await ctx.db.get(runId))!.status)).toBe("stopped");
  });

  it("lets an agent speak first in its feed when it acted or proposed on its own, and stays quiet otherwise", async () => {
    const s = await setup();
    await s.enable();
    const event = () => s.t.run((ctx) => recordEvent(ctx as unknown as MutationCtx, { companyId: s.companyId, type: "application.received", actor: { kind: "system" }, subject: { table: "companies", id: s.companyId } }));
    resetMockAgentLLM([{ toolCalls: [{ name: "t_look", input: {} }] }, { text: "Nothing to do." }]);
    await event();
    await s.settle();
    expect(await s.as.query(api.agentChat.unread, { companyId: s.companyId })).toBe(0);

    resetMockAgentLLM([{ text: "Maya looks strong; I asked to reply.", toolCalls: [{ name: "t_send", input: { to: "maya@example.com", body: "Thanks for applying!" } }] }]);
    await event();
    await s.settle();
    const agents = await s.as.query(api.agentChat.agents, { companyId: s.companyId });
    const recruiter = agents.find((a) => a.agent === "recruiter")!;
    expect(recruiter).toMatchObject({ unread: true, activity: "waiting" });
    expect(await s.as.query(api.agentChat.unread, { companyId: s.companyId })).toBe(1);
    const feed = (await s.as.query(api.agentChat.thread, { companyId: s.companyId, threadId: recruiter.feedId! }))!;
    expect(feed.kind).toBe("feed");
    expect(feed.messages).toHaveLength(1);
    expect(feed.messages[0]).toMatchObject({ role: "agent", text: expect.stringContaining("Waiting for your decision") });
    expect(feed.messages[0].run!.steps.some((step) => step.approval?.status === "pending")).toBe(true);
    // Another manager reads the feed too.
    const manager = await addMember(s.t, s.as, s.companyId, "manager-b", "manager");
    expect(await manager.query(api.agentChat.thread, { companyId: s.companyId, threadId: recruiter.feedId! })).not.toBeNull();
  });

  it("lets Selestial AI hand a task to an agent, opening the person's chat with it, and read the answer back", async () => {
    const s = await setup();
    const tool = (name: string) => AGENT_TEAM_TOOLS.find((row) => row.name === name)!;
    const call = (name: string, args: Record<string, unknown>) =>
      s.t.run(async (ctx) => {
        const company = (await ctx.db.get(s.companyId))!;
        const member = (await ctx.db.query("members").collect()).find((row) => row.companyId === s.companyId && row.role === "owner")!;
        return tool(name).run({ ...ctx, company, member, role: "owner", conversationId: "c" as never, runId: "r" as never, idempotencyKey: "k" }, args);
      });

    // Switched off by the Owner: the agent can't take work, and nothing is opened.
    await s.as.mutation(api.agentRuntime.setAgent, { companyId: s.companyId, agent: "recruiter", enabled: false });
    expect(await call("hand_to_agent", { agent: "recruiter", task: "Who applied today?" })).toMatchObject({ status: "unavailable" });
    expect(await s.as.query(api.agentChat.threads, { companyId: s.companyId })).toEqual([]);

    await s.enable();
    const team = (await call("team_status", {})) as unknown as { data: { agents: { agent: string; canTakeWork: boolean }[] } };
    expect(team.data.agents.find((a) => a.agent === "recruiter")).toMatchObject({ canTakeWork: true });

    resetMockAgentLLM([{ toolCalls: [{ name: "t_look", input: {} }] }, { text: "Maya and Sam applied today." }]);
    const handed = (await call("hand_to_agent", { agent: "recruiter", task: "Who applied today?" })) as unknown as { status: string; data: { threadId: string }; link: { href: string } };
    expect(handed).toMatchObject({ status: "done", link: { href: expect.stringMatching(/^\/app\/chat\/agent\/\w+/) } });
    const threadId = handed.data.threadId as Id<"agentThreads">;
    // The chat is the person's own, says Selestial AI wrote the task, and the agent was told so.
    const thread = (await s.as.query(api.agentChat.thread, { companyId: s.companyId, threadId }))!;
    expect(thread.messages[0].text).toBe("Selestial AI: Who applied today?");
    expect(await call("read_agent_chat", { threadId })).toMatchObject({ status: "done" });

    await s.settle();
    expect(await call("read_agent_chat", { threadId })).toMatchObject({ status: "done", data: { status: "done", answer: "Maya and Sam applied today." } });
    expect((mockAgentLLM.seen[0].messages[0] as { text: string }).text).toContain("Selestial AI");

    // A chat that isn't with this agent can't be continued through another one.
    expect(await call("hand_to_agent", { agent: "sales", task: "Follow up.", threadId })).toMatchObject({ status: expect.stringMatching(/refused|unavailable/) });
  });

  it("only attaches pictures the person uploaded themselves", async () => {
    const s = await setup();
    await s.enable();
    const storageId = await s.t.run((ctx) => ctx.storage.store(new Blob([new Uint8Array([0x89, 0x50, 0x4e, 0x47])], { type: "image/png" })));
    expect(await refusal(s.as.mutation(api.agentChat.send, { companyId: s.companyId, agent: "recruiter", text: "Look", images: [storageId as Id<"_storage">] }))).toBeTruthy();
  });
});

describe("pictures for the model", () => {
  const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 1, 2, 3]);
  const storage = {
    get: async (id: string) => (id === "gone" ? null : id === "pdf" ? new Blob([png], { type: "application/pdf" }) : new Blob([png], { type: "image/png" })),
  };
  // File intake has no record of these (stored before checks), so every one is ready.
  const ready = { runQuery: async () => ({ gate: "ready", checkId: null, attempts: 0 }), runMutation: async () => null };

  it("reads named files into bytes, pictures and PDFs alike, and never passes a bare id", async () => {
    const messages: LLMMessage[] = [
      { role: "user", text: "Look", images: [{ storageId: "a" }, { storageId: "gone" }, { storageId: "pdf" }] },
      { role: "assistant", text: "", toolCalls: [{ id: "c1", name: "t", input: {} }] },
      { role: "tool", results: [{ id: "c1", content: "{}", isError: false, images: [{ storageId: "b" }] }] },
    ];
    const out = await withImages({ storage, ...ready } as never, messages, new Map());
    expect(out[0]).toEqual({ role: "user", text: "Look", images: [{ mediaType: "image/png", data: btoa(String.fromCharCode(...png)) }, { mediaType: "application/pdf", data: btoa(String.fromCharCode(...png)) }] });
    expect((out[2] as { results: { images: unknown[] }[] }).results[0].images).toHaveLength(1);
    // The stored conversation is unchanged.
    expect(messages[0]).toMatchObject({ images: [{ storageId: "a" }, { storageId: "gone" }, { storageId: "pdf" }] });

    const sent = toAnthropicMessages(out);
    expect(sent[0].content).toEqual([{ type: "image", source: { type: "base64", media_type: "image/png", data: expect.any(String) } }, { type: "document", source: { type: "base64", media_type: "application/pdf", data: expect.any(String) } }, { type: "text", text: "Look" }]);
    const toolTurn = sent[2].content as { type: string; content: unknown }[];
    expect(toolTurn[0]).toMatchObject({ type: "tool_result", content: [{ type: "text", text: "{}" }, { type: "image" }] });
  });

  it("sends at most twelve files, newest first", async () => {
    const messages: LLMMessage[] = Array.from({ length: 7 }, (_, i) => ({ role: "user" as const, text: `m${i}`, images: [{ storageId: `x${i}` }, { storageId: `y${i}` }] }));
    const out = await withImages({ storage, ...ready } as never, messages, new Map());
    const counts = out.map((m) => (m.role === "user" ? (m.images?.length ?? 0) : 0));
    expect(counts).toEqual([0, 2, 2, 2, 2, 2, 2]);
  });

  it("sends a text file as its words, marked as an attached document", async () => {
    const text = { get: async () => new Blob(["Quote: $180 for a deep clean."], { type: "text/plain" }) };
    const out = await withImages({ storage: text, ...ready } as never, [{ role: "user", text: "Read this", images: [{ storageId: "t" }] }], new Map());
    const sent = toAnthropicMessages(out);
    expect(JSON.stringify(sent[0].content)).toContain("<attached_document>\\nQuote: $180 for a deep clean.");
  });
});

export type { T };
