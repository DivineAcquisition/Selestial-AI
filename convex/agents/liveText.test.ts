/**
 * @vitest-environment edge-runtime
 *
 * A chat shows the agent's words as they are written, not all at once when the turn ends. The Anthropic adapter passes
 * each streamed piece on as it arrives; the loop saves what has arrived on the run at a steady pace; the chat reads it
 * while the run is running; recording the turn or ending the run clears it.
 */
import { afterEach, describe, expect, it, vi } from "vitest";

import { company, start } from "../../tests/harness";
import { internal } from "../_generated/api";
import type { Id } from "../_generated/dataModel";
import type { MutationCtx } from "../_generated/server";
import { liveWriter } from "./runtime/loop";
import { anthropicProvider } from "./runtime/providers/anthropic";
import { enqueueAgentRun } from "./runtime/runs";

/** Anthropic's streamed answer, as server-sent events, written in two pieces. */
function streamedAnswer(pieces: string[]): string {
  const event = (type: string, data: unknown) => `event: ${type}\ndata: ${JSON.stringify(data)}\n\n`;
  return [
    event("message_start", { type: "message_start", message: { id: "msg_1", type: "message", role: "assistant", model: "claude-sonnet-5-5", content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 10, output_tokens: 0 } } }),
    event("content_block_start", { type: "content_block_start", index: 0, content_block: { type: "text", text: "" } }),
    ...pieces.map((text) => event("content_block_delta", { type: "content_block_delta", index: 0, delta: { type: "text_delta", text } })),
    event("content_block_stop", { type: "content_block_stop", index: 0 }),
    event("message_delta", { type: "message_delta", delta: { stop_reason: "end_turn", stop_sequence: null }, usage: { output_tokens: 7 } }),
    event("message_stop", { type: "message_stop" }),
  ].join("");
}

describe("live words in a chat", () => {
  afterEach(() => vi.useRealTimers());

  it("passes each streamed piece on as it arrives, and returns the same finished answer", async () => {
    const seen: string[] = [];
    const fetchStub = (async () => new Response(streamedAnswer(["Two open ", "estimates are due."]), { status: 200, headers: { "content-type": "text/event-stream" } })) as typeof fetch;
    const provider = anthropicProvider({ apiKey: "test-key-not-real", model: "claude-sonnet-5-5", timeoutMs: 10_000, rates: { inputPerMTok: 2, outputPerMTok: 10 }, fetch: fetchStub });
    const reply = await provider.chat({ system: "Be brief.", messages: [{ role: "user", text: "What is due?" }], tools: [], maxTokens: 200, onText: (delta) => seen.push(delta) });
    expect(seen).toEqual(["Two open ", "estimates are due."]);
    expect(reply).toMatchObject({ stop: "end", text: "Two open estimates are due.", toolCalls: [] });
  });

  it("saves what has arrived at a steady pace, one write at a time, and the last words before the turn is recorded", async () => {
    vi.useFakeTimers();
    const writes: string[] = [];
    const ctx = { runMutation: async (_fn: unknown, args: { text: string }) => void writes.push(args.text) } as never;
    const live = liveWriter(ctx, "run" as Id<"agentRuns">);
    live.add("Checking ");
    live.add("your ");
    expect(writes).toEqual([]);
    await vi.advanceTimersByTimeAsync(300);
    expect(writes).toEqual(["Checking your "]);
    live.add("estimates.");
    await live.settled();
    // Settling waits for a write already under way, and drops the timer: the step records the rest.
    expect(writes).toEqual(["Checking your "]);
    live.add(" More.");
    await vi.advanceTimersByTimeAsync(300);
    expect(writes).toEqual(["Checking your ", "Checking your estimates. More."]);
  });

  it("shows the words only while the run is running, redacted, and clears them when the turn is recorded", async () => {
    const t = start();
    const { companyId } = await company(t, "owner-live", "Live Cleaning");
    await t.run(async (ctx) => {
      await ctx.db.patch(companyId, { plan: "operate" });
      await ctx.db.insert("agentRuntimeSettings", { companyId, agent: "sales", enabled: true, updatedAt: Date.now() });
    });
    process.env.AGENT_LLM_PROVIDER = "mock";
    try {
      const runId = await t.run(async (ctx) => (await enqueueAgentRun(ctx as unknown as MutationCtx, { companyId, agent: "sales", trigger: { kind: "manual", name: "test" }, entityKey: "live:1", dedupKey: "live:1", goal: "Answer." }))!.runId);
      const live = () => t.run(async (ctx) => (await ctx.db.get(runId))!.live ?? null);
      // Not running yet: nothing is written.
      await t.mutation(internal.agents.runtime.loop.writeLive, { runId, text: "Too early" });
      expect(await live()).toBeNull();
      await t.run((ctx) => ctx.db.patch(runId, { status: "running" }));
      await t.mutation(internal.agents.runtime.loop.writeLive, { runId, text: "Call me at 512-555-0142 about the quote" });
      expect((await live())?.text).not.toContain("512-555-0142");
      await t.mutation(internal.agents.runtime.loop.recordTurn, { runId, transcript: "[]", text: "Done.", toolCalls: [], inputTokens: 1, outputTokens: 1, costMicros: 0, provider: "mock", model: "mock-agent" });
      expect(await live()).toBeNull();
    } finally {
      delete process.env.AGENT_LLM_PROVIDER;
    }
  });
});
