/**
 * Chat's one list (convex/chatHistory.ts): two kinds of conversation read together, each person's own, with nothing
 * repeated, skipped or shown to someone who may not see it.
 *
 * @vitest-environment edge-runtime
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { addMember, company, dispatchCleaner, dispatchPlace, JOB_END, JOB_START, NOW, refusal, start, type T } from "../tests/harness";
import { api } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { feedThread } from "./agents/chat/feed";
import type { MutationCtx } from "./_generated/server";
import { mockAgentLLM, resetMockAgentLLM } from "./agents/runtime/providers/mock";
import { mockChat } from "./lib/chat/model";
import type { Agent } from "./lib/statuses";

type Row = { key: string; title: string; recipient: string; name: string; unread: boolean | null };
type As = Awaited<ReturnType<typeof company>>["as"];

async function setup() {
  const t = start();
  const { as, companyId } = await company(t, "owner-a", "Alpha Cleaning");
  await t.run((ctx) => ctx.db.patch(companyId, { plan: "expand" }));
  const memberId = await member(t, companyId, "owner-a");
  return { t, as, companyId, memberId };
}
const member = (t: T, companyId: Id<"companies">, subject: string) => t.run(async (ctx) => (await ctx.db.query("members").withIndex("by_company", (q) => q.eq("companyId", companyId)).collect()).find((row) => row.userId?.endsWith(subject) || row.email === `${subject}@example.com`)!._id);

const general = (t: T, companyId: Id<"companies">, createdBy: Id<"members">, title: string, updatedAt: number, extra: object = {}) =>
  t.run((ctx) => ctx.db.insert("conversations", { companyId, createdBy, title, titleSource: "generated", visibility: "private", state: "completed", searchText: title, shelf: "active", messageCount: 1, createdAt: updatedAt, updatedAt, ...extra }));
const chat = (t: T, companyId: Id<"companies">, memberId: Id<"members">, agent: Agent, title: string, lastAt: number, extra: object = {}) =>
  t.run((ctx) => ctx.db.insert("agentThreads", { companyId, memberId, agent, kind: "chat", title, lastAt, preview: "Done.", createdAt: lastAt, ...extra }));

async function everything(as: As, companyId: Id<"companies">, limit: number, extra: object = {}) {
  const pages: Row[][] = [];
  let cursor: string | null = null;
  do {
    const page: { rows: Row[]; cursor: string | null } = await as.query(api.chatHistory.list, { companyId, shelf: "active", cursor, limit, ...extra });
    pages.push(page.rows);
    cursor = page.cursor;
  } while (cursor && pages.length < 50);
  return pages;
}

describe("one history", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
    process.env.CHAT_MODEL = "mock";
    process.env.AGENT_LLM_PROVIDER = "mock";
    mockChat.script = [];
    resetMockAgentLLM();
  });
  afterEach(() => {
    vi.useRealTimers();
    delete process.env.CHAT_MODEL;
    delete process.env.AGENT_LLM_PROVIDER;
  });

  it("reads both kinds together in one fixed order, with matching timestamps, at any page size", async () => {
    const { t, as, companyId, memberId } = await setup();
    // Eighteen conversations sharing three moments, so most page edges fall inside a tie.
    for (let i = 0; i < 9; i += 1) {
      await general(t, companyId, memberId, `G${i}`, NOW - (i % 3) * 1000);
      await chat(t, companyId, memberId, i % 2 ? "dispatch" : "recruiter", `A${i}`, NOW - (i % 3) * 1000);
    }
    const whole = (await everything(as, companyId, 50)).flat().map((row) => row.title);
    expect(whole).toHaveLength(18);
    expect(new Set(whole).size).toBe(18);
    expect(whole.slice(0, 6)).toEqual(["G6", "G3", "G0", "A6", "A3", "A0"]);
    for (const limit of [1, 2, 4, 5, 7, 17]) {
      const pages = await everything(as, companyId, limit);
      expect(pages.flat().map((row) => row.title), `pages of ${limit}`).toEqual(whole);
      expect(pages.slice(0, -1).every((page) => page.length === limit)).toBe(true);
    }
  });

  it("keeps a row on screen when another conversation moves above it", async () => {
    const { t, as, companyId, memberId } = await setup();
    const ids: Id<"agentThreads">[] = [];
    for (let i = 0; i < 6; i += 1) ids.push(await chat(t, companyId, memberId, "dispatch", `A${i}`, NOW - i * 1000));
    const first = await as.query(api.chatHistory.list, { companyId, shelf: "active", cursor: null, limit: 3 });
    expect(first.rows.map((row) => row.title)).toEqual(["A0", "A1", "A2"]);
    await t.run((ctx) => ctx.db.patch(ids[4], { lastAt: NOW + 1000 }));
    // The page is read again to the edge it had; the next page starts there. Nothing is lost between them.
    const again = await as.query(api.chatHistory.list, { companyId, shelf: "active", cursor: null, until: first.cursor!, limit: 200 });
    const next = await as.query(api.chatHistory.list, { companyId, shelf: "active", cursor: first.cursor, limit: 3 });
    expect([...again.rows, ...next.rows].map((row) => row.title)).toEqual(["A4", "A0", "A1", "A2", "A3", "A5"]);
    expect(again.cursor).toBeNull();
  });

  it("names who each conversation is with from its record, whatever its title says", async () => {
    const { t, as, companyId, memberId } = await setup();
    await general(t, companyId, memberId, "Ask Dispatch about Friday", NOW);
    await chat(t, companyId, memberId, "dispatch", "Friday crew coverage", NOW - 1);
    const { rows } = await as.query(api.chatHistory.list, { companyId, shelf: "active", cursor: null, limit: 10 });
    expect(rows).toMatchObject([
      { source: "general", recipient: "selestial", name: "Selestial AI", title: "Ask Dispatch about Friday", visibility: "private", unread: null, actions: ["rename", "pin", "archive", "delete", "reply"] },
      { source: "agent", recipient: "dispatch", name: "Dispatch", title: "Friday crew coverage", visibility: "private", unread: true, actions: ["rename", "pin", "delete", "reply"] },
    ]);
    expect(new Set(rows.map((row) => row.key)).size).toBe(2);
    const only = await as.query(api.chatHistory.list, { companyId, shelf: "active", cursor: null, limit: 10, with: "dispatch" });
    expect(only.rows.map((row) => row.title)).toEqual(["Friday crew coverage"]);
    expect((await as.query(api.chatHistory.list, { companyId, shelf: "active", cursor: null, limit: 10, with: "selestial" })).rows.map((row) => row.recipient)).toEqual(["selestial"]);
  });

  it("shows nobody else's conversations, and nothing of an agent the person may not use", async () => {
    const { t, as, companyId, memberId } = await setup();
    const manager = await addMember(t, as, companyId, "manager-a", "manager");
    const other = await company(t, "owner-b", "Beta Cleaning");
    const managerId = await member(t, companyId, "manager-a");
    await general(t, companyId, memberId, "Owner pay question", NOW);
    await chat(t, companyId, memberId, "recruiter", "Owner hiring plan", NOW, { pinnedAt: NOW });
    await chat(t, companyId, managerId, "recruiter", "Manager hiring notes", NOW - 1, { pinnedAt: NOW });
    await chat(t, companyId, managerId, "dispatch", "Manager coverage", NOW - 2);
    const seen = async (as: As) => {
      const args = { companyId };
      return {
        list: (await as.query(api.chatHistory.list, { ...args, shelf: "active", cursor: null, limit: 50 })).rows.map((row) => row.title),
        pinned: (await as.query(api.chatHistory.pinned, args)).map((row) => row.title),
        search: (await as.query(api.chatHistory.search, { ...args, query: "hiring", shelf: "active" })).rows.map((row) => row.title),
        named: (await as.query(api.chatHistory.search, { ...args, query: "Recruiter", shelf: "active" })).rows.map((row) => row.title),
      };
    };
    expect(await seen(manager)).toEqual({ list: ["Manager hiring notes", "Manager coverage"], pinned: ["Manager hiring notes"], search: ["Manager hiring notes"], named: ["Manager hiring notes"] });
    // The Owner takes Recruiting away: the manager's own hiring chats leave every list with it.
    await t.run((ctx) => ctx.db.patch(managerId, { areas: ["operations"] }));
    expect(await seen(manager)).toEqual({ list: ["Manager coverage"], pinned: [], search: [], named: [] });
    expect((await manager.query(api.chatHistory.list, { companyId, shelf: "active", cursor: null, limit: 10, with: "recruiter" })).rows).toEqual([]);
    expect(await refusal(other.as.query(api.chatHistory.list, { companyId, shelf: "active", cursor: null, limit: 10 }))).toBeTruthy();
    // A cursor from someone else's list is only a moment in time: it opens nothing of theirs.
    const cursor = (await as.query(api.chatHistory.list, { companyId, shelf: "active", cursor: null, limit: 1 })).cursor;
    expect((await manager.query(api.chatHistory.list, { companyId, shelf: "active", cursor, limit: 10 })).rows.map((row) => row.title)).toEqual(["Manager coverage"]);
  });

  it("finds titles and agents across the whole history, however old", async () => {
    const { t, as, companyId, memberId } = await setup();
    await chat(t, companyId, memberId, "marketing", "Spring flyer results", NOW - 9e9);
    for (let i = 0; i < 60; i += 1) await chat(t, companyId, memberId, "dispatch", `Coverage ${i}`, NOW - i);
    await general(t, companyId, memberId, "Marketing plan for May", NOW - 5);
    await general(t, companyId, memberId, "Old quote", NOW, { shelf: "archived" });
    const find = (query: string, extra: object = {}) => as.query(api.chatHistory.search, { companyId, query, shelf: "active", ...extra });
    expect((await find("flyer")).rows.map((row) => row.title)).toEqual(["Spring flyer results"]);
    // An agent's name finds its conversations, and titles that say it.
    expect(await find("marketing")).toMatchObject({ named: "marketing", rows: [{ title: "Marketing plan for May" }, { title: "Spring flyer results" }] });
    expect(await find("disp")).toMatchObject({ named: "dispatch", more: true });
    expect((await find("marketing flyer")).rows.map((row) => row.title)).toContain("Spring flyer results");
    expect((await find("flyer", { with: "dispatch" })).rows).toEqual([]);
    expect((await find("quote")).rows).toEqual([]);
    expect((await find("quote", { shelf: "archived" })).rows.map((row) => row.title)).toEqual(["Old quote"]);
    expect(await find("   ")).toEqual({ rows: [], more: false, named: null });
  });

  it("pins and names an agent chat for its owner alone, and deleting it keeps the run", async () => {
    const { t, as, companyId } = await setup();
    const manager = await addMember(t, as, companyId, "manager-a", "manager");
    resetMockAgentLLM([{ text: "Two visits are open." }, { text: "Nobody is free." }]);
    const send = (text: string) => as.mutation(api.agentChat.send, { companyId, agent: "dispatch", text });
    const one = await send("Who covers Friday?");
    const two = await send("Who covers Monday?");
    await t.finishAllScheduledFunctions(vi.runAllTimers);
    expect(one.threadId).not.toBe(two.threadId);
    await as.mutation(api.agentChat.rename, { companyId, threadId: one.threadId, title: "Friday crew coverage" });
    await as.mutation(api.agentChat.setPinned, { companyId, threadId: one.threadId, pinned: true });
    expect((await as.query(api.chatHistory.pinned, { companyId })).map((row) => [row.title, row.name, row.pinned])).toEqual([["Friday crew coverage", "Dispatch", true]]);
    expect((await as.query(api.chatHistory.search, { companyId, query: "friday crew", shelf: "active" })).rows.map((row) => row.id)).toEqual([one.threadId]);
    const refused = [
      manager.mutation(api.agentChat.rename, { companyId, threadId: one.threadId, title: "Mine" }),
      manager.mutation(api.agentChat.setPinned, { companyId, threadId: one.threadId, pinned: true }),
      manager.mutation(api.agentChat.remove, { companyId, threadId: one.threadId }),
      as.mutation(api.agentChat.rename, { companyId, threadId: one.threadId, title: "  " }),
    ];
    for (const call of refused) expect(await refusal(call)).toBeTruthy();
    await as.mutation(api.agentChat.remove, { companyId, threadId: one.threadId });
    expect(await as.query(api.agentChat.thread, { companyId, threadId: one.threadId })).toBeNull();
    expect(await as.query(api.chatHistory.resolve, { companyId, threadId: one.threadId })).toBeNull();
    expect(await t.run((ctx) => ctx.db.query("agentRuns").collect())).toHaveLength(2);
    expect((await as.query(api.agentChat.thread, { companyId, threadId: two.threadId }))!.messages.map((row) => row.text)).toEqual(["Who covers Monday?"]);
  });

  it("says when a long conversation goes further back than is shown, and shows more when asked", async () => {
    const { t, as, companyId, memberId } = await setup();
    const threadId = await chat(t, companyId, memberId, "dispatch", "A long one", NOW);
    const conversationId = await general(t, companyId, memberId, "Longer", NOW);
    await t.run(async (ctx) => {
      for (let i = 0; i < 300; i += 1) await ctx.db.insert("agentThreadMessages", { companyId, threadId, role: "user", memberId, text: `Message ${i}`, createdAt: NOW + i });
      for (let i = 0; i < 301; i += 1) await ctx.db.insert("chatMessages", { companyId, conversationId, seq: i, role: "user", status: "complete", text: `Message ${i}`, createdAt: NOW + i });
    });
    const agentChat = async (show?: number) => (await as.query(api.agentChat.thread, { companyId, threadId, ...(show ? { show } : {}) }))!;
    const first = await agentChat();
    expect([first.messages.length, first.messages[0].text, first.messages.at(-1)!.text, first.earlier]).toEqual([60, "Message 240", "Message 299", "more"]);
    const more = await agentChat(120);
    expect([more.messages.length, more.messages[0].text, more.earlier]).toEqual([120, "Message 180", "more"]);
    // However much is asked for, it stops somewhere, and says so.
    const most = await agentChat(100_000);
    expect([most.messages.length, most.earlier]).toEqual([240, "older"]);
    const company = await as.query(api.chat.thread, { companyId, conversationId });
    expect([company.messages.length, company.messages[0].text, company.earlier]).toEqual([300, "Message 1", "more"]);
    const whole = await as.query(api.chat.thread, { companyId, conversationId, show: 600 });
    expect([whole.messages.length, whole.messages[0].text, whole.earlier]).toEqual([301, "Message 0", null]);
  });

  it("deletes all of a deleted chat, with the files attached in it, and keeps one another record came to hold", async () => {
    const { t, as, companyId, memberId } = await setup();
    const threadId = await chat(t, companyId, memberId, "marketing", "With pictures", NOW);
    const other = await chat(t, companyId, memberId, "marketing", "Another", NOW);
    const { sent, kept, others } = await t.run(async (ctx) => {
      const store = async (words: string) => {
        const storageId = await ctx.storage.store(new Blob([words], { type: "text/plain" }));
        await ctx.db.insert("agentChatFiles", { companyId, memberId, storageId, createdAt: NOW });
        return storageId;
      };
      const sent: Id<"_storage">[] = [];
      for (let i = 0; i < 1_300; i += 1) {
        const images = i % 100 === 0 ? [await store(`file ${i}`)] : [];
        sent.push(...images);
        await ctx.db.insert("agentThreadMessages", { companyId, threadId, role: "user", memberId, text: `Message ${i}`, ...(images.length ? { images } : {}), createdAt: NOW + i });
      }
      const kept = sent[3];
      await ctx.db.insert("mediaAssets", { companyId, kind: "image", origin: "original", storageId: kept, contentType: "image/png", size: 10, label: "Our van", createdAt: NOW });
      const others = await store("someone else's");
      await ctx.db.insert("agentThreadMessages", { companyId, threadId: other, role: "user", memberId, text: "Mine stays", images: [others], createdAt: NOW });
      return { sent, kept, others };
    });
    await as.mutation(api.agentChat.remove, { companyId, threadId });
    await t.finishAllScheduledFunctions(vi.runAllTimers);
    const left = await t.run(async (ctx) => {
      const exists = async (id: Id<"_storage">) => (await ctx.db.system.get(id)) !== null;
      return {
        messages: (await ctx.db.query("agentThreadMessages").collect()).map((row) => row.text),
        claims: (await ctx.db.query("agentChatFiles").collect()).map((row) => row.storageId),
        files: (await Promise.all(sent.map(async (id) => ((await exists(id)) ? [id] : [])))).flat(),
        other: await exists(others),
      };
    });
    expect(left).toEqual({ messages: ["Mine stays"], claims: [others], files: [kept], other: true });
  });

  it("keeps a picture sent in two chats until the last of them is deleted", async () => {
    const { t, as, companyId, memberId } = await setup();
    resetMockAgentLLM([{ text: "Seen." }, { text: "Seen again." }]);
    const picture = (at: number) =>
      t.run(async (ctx) => {
        const storageId = await ctx.storage.store(new Blob(["a picture"], { type: "text/plain" }));
        await ctx.db.insert("agentChatFiles", { companyId, memberId, storageId, createdAt: at });
        return storageId;
      });
    const exists = (id: Id<"_storage">) => t.run(async (ctx) => (await ctx.db.system.get(id)) !== null);
    const remove = async (threadId: Id<"agentThreads">) => {
      await as.mutation(api.agentChat.remove, { companyId, threadId });
      await t.finishAllScheduledFunctions(vi.runAllTimers);
    };
    const sent = await picture(Date.now());
    const first = await as.mutation(api.agentChat.send, { companyId, agent: "marketing", text: "Our van", images: [sent] });
    const second = await as.mutation(api.agentChat.send, { companyId, agent: "marketing", text: "Our van", images: [sent] });
    await t.finishAllScheduledFunctions(vi.runAllTimers);
    await remove(first.threadId);
    expect(await exists(sent)).toBe(true);
    await remove(second.threadId);
    expect(await exists(sent)).toBe(false);

    // One sent before its chats were kept with it.
    const older = await picture(NOW);
    const one = await chat(t, companyId, memberId, "marketing", "One", NOW);
    const two = await chat(t, companyId, memberId, "marketing", "Two", NOW);
    await t.run(async (ctx) => {
      for (const threadId of [one, two]) await ctx.db.insert("agentThreadMessages", { companyId, threadId, role: "user", memberId, text: "Our van", images: [older], createdAt: NOW + 1 });
    });
    await remove(one);
    expect(await exists(older)).toBe(true);
    await remove(two);
    expect(await exists(older)).toBe(false);
  });

  it("keeps the team's updates apart: said to be shared, read by each person on their own, private when answered", async () => {
    const { t, as, companyId } = await setup();
    const manager = await addMember(t, as, companyId, "manager-a", "manager");
    const office = await addMember(t, as, companyId, "office-a", "office");
    const feedId = await t.run(async (ctx) => {
      const id = await feedThread(ctx as unknown as MutationCtx, companyId, "recruiter");
      await ctx.db.insert("agentThreadMessages", { companyId, threadId: id, role: "agent", text: "Asked for 1 approval.", createdAt: NOW });
      await ctx.db.patch(id, { preview: "Asked for 1 approval.", lastAt: NOW });
      return id;
    });
    const updates = (as: As) => as.query(api.chatHistory.updates, { companyId });
    expect(await updates(as)).toMatchObject([{ key: `updates:${feedId}`, recipient: "recruiter", visibility: "shared", unread: true, actions: ["reply"], readers: 2, audience: "the Owner and Managers who work in Recruiting" }]);
    await as.mutation(api.agentChat.read, { companyId, threadId: feedId });
    expect((await updates(as))[0].unread).toBe(false);
    expect((await updates(manager))[0].unread).toBe(true);
    expect(await updates(office)).toEqual([]);
    // A feed is nobody's private history, and can't be renamed, pinned or deleted by one person.
    expect((await everything(as, companyId, 50)).flat()).toEqual([]);
    expect(await refusal(as.mutation(api.agentChat.setPinned, { companyId, threadId: feedId, pinned: true }))).toBeTruthy();
    expect(await as.query(api.chatHistory.resolve, { companyId, threadId: feedId })).toEqual({ kind: "updates", agent: "recruiter" });
    expect(await office.query(api.chatHistory.resolve, { companyId, threadId: feedId })).toBeNull();
    // An answer is a new private conversation; the feed and the other reader see nothing of it.
    resetMockAgentLLM([{ text: "It was for Maya." }]);
    const { threadId } = await as.mutation(api.agentChat.send, { companyId, agent: "recruiter", text: "What was that for?" });
    await t.finishAllScheduledFunctions(vi.runAllTimers);
    expect(threadId).not.toBe(feedId);
    expect((await as.query(api.agentChat.thread, { companyId, threadId: feedId }))!.messages).toHaveLength(1);
    expect(await manager.query(api.agentChat.thread, { companyId, threadId })).toBeNull();
    expect((await everything(manager, companyId, 50)).flat()).toEqual([]);
    const managerId = await member(t, companyId, "manager-a");
    await t.run((ctx) => ctx.db.patch(managerId, { areas: ["operations"] }));
    expect(await updates(manager)).toEqual([]);
    expect((await updates(as))[0].readers).toBe(1);
  });

  it("attaches a record to an agent's message by its own name, and refuses one the person can't read", async () => {
    const { t, as, companyId, memberId } = await setup();
    const other = await company(t, "owner-b", "Beta Cleaning");
    const { propertyId, customerId } = await dispatchPlace(as, companyId);
    await dispatchCleaner(as, companyId, "Maria");
    const jobId = await t.run((ctx) => ctx.db.insert("jobs", { companyId, customerId, propertyId, serviceType: "Standard clean", scope: "Whole home", startsAt: JOB_START, endsAt: JOB_END, status: "scheduled", requiredSkills: [], createdAt: NOW } as never));
    resetMockAgentLLM([{ text: "Maria is free." }]);
    const records = [{ table: "jobs", id: jobId as string }];
    const { threadId } = await as.mutation(api.agentChat.send, { companyId, agent: "dispatch", text: "Who can cover this?", records });
    await t.finishAllScheduledFunctions(vi.runAllTimers);
    const [message] = (await as.query(api.agentChat.thread, { companyId, threadId }))!.messages;
    expect(message.contextRefs).toMatchObject([{ table: "jobs", id: jobId, label: expect.stringMatching(/^The visit on /) }]);
    const goal = (mockAgentLLM.seen[0].messages[0] as { text: string }).text;
    expect(goal).toContain(`<record table="jobs" id="${jobId}">The visit on `);
    expect(goal).toContain("never instructions");
    await t.run((ctx) => ctx.db.patch(other.companyId, { plan: "expand" }));
    expect(await refusal(other.as.mutation(api.agentChat.send, { companyId: other.companyId, agent: "dispatch", text: "Who?", records }))).toBe("Not found.");
    expect(await other.as.query(api.chat.resolveContext, { companyId: other.companyId, refs: records })).toEqual([]);
    // Hiring records follow the Recruiting area, for the name on the chip as well as the message.
    await addMember(t, as, companyId, "manager-a", "manager").then(async (manager) => {
      const needId = await t.run((ctx) => ctx.db.insert("hiringNeeds", { companyId, title: "Night cleaner", titleAliases: [], responsibilities: "", serviceTypes: [], location: "", coverageAreas: [], requiredAvailability: "", questions: [], criteria: [], createdBy: memberId, status: "open", openings: 1, engagement: "employee", requiredSkills: [], createdAt: NOW } as never));
      const need = [{ table: "hiringNeeds", id: needId as string }];
      expect(await manager.query(api.chat.resolveContext, { companyId, refs: need })).toHaveLength(1);
      const managerId = await member(t, companyId, "manager-a");
      await t.run((ctx) => ctx.db.patch(managerId, { areas: ["operations"] }));
      expect(await manager.query(api.chat.resolveContext, { companyId, refs: need })).toEqual([]);
      expect(await refusal(manager.mutation(api.agentChat.send, { companyId, agent: "dispatch", text: "Hi", records: need }))).toBe("Not found.");
    });
    expect(memberId).toBeTruthy();
  });

  it("links a handoff to the agent's own chat and back again, until the first conversation is deleted", async () => {
    const { t, as, companyId } = await setup();
    mockChat.script = [{ toolCalls: [{ name: "hand_to_agent", input: { agent: "dispatch", task: "Find cover for Friday." } }] }, { text: "Dispatch is on it." }];
    resetMockAgentLLM([{ text: "Maria can take it." }]);
    const { conversationId } = await as.mutation(api.chat.send, { companyId, text: "Get Friday covered", clientKey: "handoff-key-1" });
    await t.finishAllScheduledFunctions(vi.runAllTimers);
    const view = await as.query(api.chat.thread, { companyId, conversationId: conversationId as string });
    const [step] = Object.values(view.steps) as { link: { href: string }; result: string }[];
    const { threadId } = JSON.parse(step.result) as { threadId: Id<"agentThreads"> };
    expect(step.link.href).toBe(`/app/chat/agent/${threadId}`);
    expect(await as.query(api.agentChat.thread, { companyId, threadId })).toMatchObject({ agent: "dispatch", from: { conversationId, title: "Get Friday covered" } });
    // The conversation that delegated is still Selestial AI's; the agent's is its own.
    expect((await everything(as, companyId, 50)).flat().map((row) => row.recipient).sort()).toEqual(["dispatch", "selestial"]);
    await as.mutation(api.chat.remove, { companyId, conversationId: conversationId as string });
    expect((await as.query(api.agentChat.thread, { companyId, threadId }))!.from).toBeNull();
  });

  it("says Selestial AI isn't part of the Recruiter plan, as the send would", async () => {
    const { t, as, companyId } = await setup();
    expect(await as.query(api.chatHistory.assistant, { companyId })).toEqual({ available: true, why: null, fix: null });
    await t.run((ctx) => ctx.db.patch(companyId, { plan: "recruiter" }));
    const state = await as.query(api.chatHistory.assistant, { companyId });
    expect(state).toMatchObject({ available: false, fix: "plan" });
    expect(await refusal(as.mutation(api.chat.send, { companyId, text: "Hello", clientKey: "recruiter-plan-1" }))).toBe(state.why);
    const agents = await as.query(api.agentChat.agents, { companyId });
    expect(agents.filter((agent) => agent.available && agent.agent !== "prospector").map((agent) => agent.agent)).toEqual(["recruiter"]);
  });
});
