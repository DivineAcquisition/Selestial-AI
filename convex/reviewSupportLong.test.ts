/**
 * Platform review (P3-082): Help & Support with a long conversation. Past 500 messages, the customer, the team and the
 * assistant read the newest messages, not the first 500. Each test failed before its repair. The model is the scripted
 * mock and nothing is sent.
 *
 * @vitest-environment edge-runtime
 */
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

import { company, person, start, type T } from "../tests/harness";
import { api } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { mockChat } from "./lib/chat/model";
import { mockEmailOutbox } from "./lib/email/provider";
import { mockNotices } from "./lib/messaging/email";

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;

let keys = 0;
const key = () => `long-key-${(keys += 1)}`;

async function staff(t: T, subject: string) {
  const who = { subject, email: `${subject}@selestial.test`, name: "Dana Desk" };
  const staffId = await t.run((ctx) => ctx.db.insert("staff", { userId: who.subject, email: who.email, name: who.name, role: "support", status: "active", addedAt: Date.now(), addedBy: "console" } as never));
  return { as: t.withIdentity(person(who.subject, { email: who.email, name: who.name })), staffId: staffId as Id<"staff"> };
}

describe("Help & Support with a long conversation", () => {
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
    delete process.env.CHAT_MODEL;
  });

  // P3-082. Before the repair: a request's messages were read from the first one, 500 at most, so every reply past the
  // 500th (the team's newest answer included) was missing from the customer's view and from staff Support.
  test("past 500 messages, the customer and the team still see the newest ones", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(Date.parse("2026-12-03T15:00:00Z"));
    const t = start();
    const { as: owner, companyId } = await company(t, "owner-long", "Long Cleaning");
    await t.run((ctx) => ctx.db.patch(companyId, { plan: "operate" }));
    const desk = await staff(t, "staff-long");
    const sent = await owner.mutation(api.supportRequests.create, {
      companyId,
      subject: "Import keeps failing",
      description: "Every import stops at row 40.",
      area: "imports",
      kind: "problem",
      blocking: false,
      context: { page: "/app/migration", browser: "Chrome 131 on macOS", viewport: "1440×900", timezone: "America/Chicago" },
      references: [],
      attachmentIds: [],
      clientKey: key(),
    });
    const requestId = (sent as { requestId: Id<"supportRequests"> }).requestId;
    const memberId = await t.run(async (ctx) => (await ctx.db.get(requestId))!.requesterId);
    const base = Date.now();
    await t.run(async (ctx) => {
      for (let i = 0; i < 520; i += 1) await ctx.db.insert("supportMessages", { requestId, companyId, author: "customer", memberId, body: `Try ${i}`, via: "app", attachmentIds: [], at: base + i * MINUTE });
      await ctx.db.insert("supportMessages", { requestId, companyId, author: "staff", staffId: desk.staffId, staffName: "Dana", body: "Newest answer from the team", via: "app", attachmentIds: [], at: base + 600 * MINUTE });
    });
    vi.setSystemTime(base + 11 * HOUR);

    const mine = await owner.query(api.supportRequests.get, { companyId, requestId });
    expect(mine.messages.map((m) => m.body)).toContain("Newest answer from the team");

    const theirs = await desk.as.query(api.supportDesk.request, { requestId });
    const newest = theirs.messages.find((m: { body: string }) => m.body === "Newest answer from the team");
    expect(newest).toBeTruthy();
    expect(newest!.staffFullName).toBe("Dana Desk");
  });

  // P3-082. Before the repair: the assistant was given the last 30 of the conversation's first 500 messages, so in a
  // long conversation it never saw the question just asked and answered from old history.
  test("past 500 messages, the assistant is still shown the question just asked", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(Date.parse("2026-12-03T15:00:00Z"));
    const t = start();
    const { as: owner, companyId } = await company(t, "owner-chatty", "Chatty Cleaning");
    await t.run((ctx) => ctx.db.patch(companyId, { plan: "operate" }));
    mockChat.script = [{ text: "First answer." }];
    const first = await owner.mutation(api.supportAssistant.ask, { companyId, text: "First question", clientKey: key() });
    await t.finishAllScheduledFunctions(vi.runAllTimers);
    if (!first.ok) throw new Error(`refused: ${first.words}`);
    const requestId = first.requestId;
    const memberId = await t.run(async (ctx) => (await ctx.db.get(requestId))!.requesterId);
    const base = Date.now();
    // An earlier, long conversation (written over several days, under the hourly limit).
    await t.run(async (ctx) => {
      for (let i = 0; i < 260; i += 1) {
        await ctx.db.insert("supportMessages", { requestId, companyId, author: "customer", memberId, body: `Old question ${i}`, via: "app", attachmentIds: [], phase: "assistant", at: base + i * 2 * MINUTE });
        await ctx.db.insert("supportMessages", { requestId, companyId, author: "assistant", body: `Old answer ${i}`, via: "app", attachmentIds: [], phase: "assistant", state: "done", at: base + (i * 2 + 1) * MINUTE });
      }
    });
    vi.setSystemTime(base + 20 * HOUR);
    mockChat.seen = [];
    mockChat.script = [{ text: "Newest answer." }];
    const next = await owner.mutation(api.supportAssistant.ask, { companyId, requestId, text: "What about the newest question?", clientKey: key() });
    await t.finishAllScheduledFunctions(vi.runAllTimers);
    if (!next.ok) throw new Error(`refused: ${next.words}`);
    expect(mockChat.seen.length).toBeGreaterThan(0);
    expect(JSON.stringify(mockChat.seen[0].messages)).toContain("What about the newest question?");
  });
});
