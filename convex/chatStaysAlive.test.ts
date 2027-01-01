/**
 * An answer in Company Chat outlives what used to end it: a long document (written as an action, with no words arriving), a
 * dropped connection, a write the database turned away for a moment, and the action's own time limit (convex/chatRuns.ts).
 *
 * @vitest-environment edge-runtime
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { company, NOW, start, type T } from "../tests/harness";
import { api, internal } from "./_generated/api";
import { mockChat } from "./lib/chat/model";

const MINUTE = 60_000;
const settle = (t: T) => t.finishAllScheduledFunctions(vi.runAllTimers);
let keys = 0;
/** The machine's own clock, so what the database does between two moments of the made-up one can finish. */
const realTimeout = globalThis.setTimeout;
const breathe = () => new Promise<void>((resolve) => realTimeout(resolve, 2));

async function setup() {
  const t = start();
  const { as, companyId } = await company(t, "owner-a", "Alpha Cleaning");
  const send = async (text: string) => (await as.mutation(api.chat.send, { companyId, text, clientKey: `alive-${(keys += 1)}` })).conversationId as string;
  const view = (conversationId: string) => as.query(api.chat.thread, { companyId, conversationId });
  const words = async (conversationId: string) => (await view(conversationId)).messages.flatMap((message) => (message.role === "user" ? [] : message.parts.flatMap((part) => (part.kind === "text" || part.kind === "notice" ? [part.text] : [])))).join("");
  const runs = () => t.run((ctx) => ctx.db.query("chatRuns").collect());
  /** Time passes as it does in production, with the sweep looking on. */
  const pass = async (ms: number) => {
    for (let gone = 0; gone < ms; gone += 10_000) {
      await vi.advanceTimersByTimeAsync(10_000);
      await breathe();
      await t.mutation(internal.chatRuns.sweep, {});
    }
  };
  return { t, as, companyId, send, view, words, runs, pass };
}

const takes = (ms: number) => () => new Promise<void>((resolve) => setTimeout(resolve, ms));
const draft = { name: "save_draft", input: { title: "Move-out checklist", kind: "sop", content: "# Move-out checklist\n\n1. Kitchen" } };

describe("an answer in Company Chat outlives what used to end it", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
    process.env.CHAT_MODEL = "mock";
    mockChat.script = [];
    mockChat.seen = [];
    mockChat.onRespond = null;
  });
  afterEach(() => {
    vi.useRealTimers();
    mockChat.onRespond = null;
    delete process.env.CHAT_MODEL;
  });

  it("keeps a document that takes longer to write than a silent run is given", async () => {
    const s = await setup();
    mockChat.script = [{ toolCalls: [draft] }, { text: "Your checklist is saved." }];
    mockChat.onRespond = () => (mockChat.seen.length === 1 ? takes(4 * MINUTE)() : undefined);
    const id = await s.send("Write our move-out checklist.");
    await s.pass(5 * MINUTE);
    expect((await s.runs()).map((run) => run.status)).toEqual(["completed"]);
    expect(await s.words(id)).toContain("Your checklist is saved.");
    expect(Object.keys((await s.view(id)).artifacts)).toHaveLength(1);
  });

  it("hears Stop while a document is being written, not after it", async () => {
    const s = await setup();
    mockChat.script = [{ toolCalls: [draft] }];
    mockChat.onRespond = takes(3 * MINUTE);
    const id = await s.send("Write our move-out checklist.");
    await s.pass(20_000);
    await s.as.mutation(api.chat.stop, { companyId: s.companyId, conversationId: id });
    await s.pass(20_000);
    expect((await s.runs()).map((run) => run.status)).toEqual(["stopped"]);
    expect(Object.keys((await s.view(id)).artifacts)).toHaveLength(0);
  });

  it("ends a turn before the action's own ten minutes would, and goes on in the next one", async () => {
    const s = await setup();
    mockChat.script = [{ text: "Here is the rest." }];
    mockChat.onRespond = () => (mockChat.seen.length === 1 ? takes(20 * MINUTE)() : undefined);
    const id = await s.send("Plan the whole quarter.");
    await s.pass(10 * MINUTE);
    expect((await s.runs()).map((run) => run.status)).toEqual(["completed", "completed"]);
    expect(await s.words(id)).toContain("Here is the rest.");
  });

  it("asks again when the connection drops, from where the words stopped", async () => {
    const s = await setup();
    mockChat.script = [{ text: "Charge by the room, ", error: "The answer was interrupted. Try again.", dropped: true }, { text: "not by the hour." }];
    const id = await s.send("How should I price?");
    await settle(s.t);
    expect((await s.runs()).map((run) => run.status)).toEqual(["completed"]);
    expect(await s.words(id)).toBe("Charge by the room, not by the hour.");
    expect(JSON.stringify(mockChat.seen[1].messages)).toContain("Go on exactly where it stopped");
  });

  it("says so when the connection keeps dropping, and charges nothing", async () => {
    const s = await setup();
    mockChat.script = Array.from({ length: 6 }, () => ({ error: "The model provider could not be reached. Try again.", dropped: true }));
    const id = await s.send("How should I price?");
    await settle(s.t);
    expect(mockChat.seen).toHaveLength(3);
    expect((await s.view(id)).run).toMatchObject({ status: "failed", canRetry: true });
    expect(await s.words(id)).toContain("could not be reached");
    expect((await s.t.run((ctx) => ctx.db.query("aiExecutions").collect())).filter((row) => row.state === "completed")).toEqual([]);
  });
});
