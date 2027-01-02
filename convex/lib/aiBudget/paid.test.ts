/** What the handle does with time: the ledger may be slow, the caller may give up, and neither may cost money or lose an answer. */
import { getFunctionName } from "convex/server";
import { expect, test } from "vitest";

import { claudeClient } from "../ai/claude";
import { paidAi } from "./paid";

const answer = { id: "m", type: "message", role: "assistant", model: "claude-sonnet-5-5", content: [{ type: "text", text: "Friday works." }], stop_reason: "end_turn", usage: { input_tokens: 20, output_tokens: 10, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 } };
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** A ledger that says yes, `slow` milliseconds late, and writes down what it was asked. */
function ledger(slow: Partial<Record<"reserve" | "settle", number>> = {}) {
  const asked: { name: string; args: Record<string, unknown> }[] = [];
  const ctx = {
    runMutation: async (ref: Parameters<typeof getFunctionName>[0], args: Record<string, unknown>) => {
      const name = getFunctionName(ref).split(":")[1]!;
      await wait(slow[name as "reserve"] ?? 0);
      asked.push({ name, args });
      return name === "reserve" ? { ok: true, attemptId: "attempt" } : null;
    },
  };
  return { asked, spend: paidAi(ctx as never, { payer: { companyId: "c" as never }, agent: "sales", what: "x" }) };
}
const request = { model: "claude-sonnet-5-5", max_tokens: 100, messages: [{ role: "user" as const, content: "When can you come?" }] };
const client = (spend: ReturnType<typeof ledger>["spend"], network: typeof fetch, timeout: number) => claudeClient({ apiKey: "sk-ant-test", timeout, maxRetries: 0, spend, fetch: network }, { ANTHROPIC_API_KEY: "sk-ant-test" });

test("a slow ledger doesn't use up the provider's time", async () => {
  const { spend, asked } = ledger({ reserve: 120, settle: 120 });
  const reply = await client(spend, (async () => Response.json(answer)) as typeof fetch, 60).messages.create(request);
  expect(reply.content[0]).toMatchObject({ text: "Friday works." });
  expect(asked.map((row) => row.name)).toEqual(["reserve", "settle"]);
});

test("the provider's own time is still kept, and an answer that never came stays set aside", async () => {
  const { spend, asked } = ledger();
  const never = ((_: unknown, init?: RequestInit) => new Promise((_resolve, reject) => init!.signal!.addEventListener("abort", () => reject(init!.signal!.reason)))) as typeof fetch;
  await expect(client(spend, never, 50).messages.create(request)).rejects.toThrow();
  expect(asked.at(-1)).toMatchObject({ name: "leave", args: { why: "no_answer" } });
});

test("someone who gives up while the ledger is asked costs nothing: nothing is sent and the room comes back", async () => {
  const { spend, asked } = ledger({ reserve: 80 });
  let sent = 0;
  const stop = new AbortController();
  setTimeout(() => stop.abort(), 20);
  const network = (async () => ((sent += 1), Response.json(answer))) as typeof fetch;
  await expect(client(spend, network, 5_000).messages.create(request, { signal: stop.signal })).rejects.toThrow();
  await wait(120);
  expect(sent).toBe(0);
  expect(asked.at(-1)).toMatchObject({ name: "release", args: { evidence: "never_sent" } });
});

test("an answer that breaks off halfway is taken as billed", async () => {
  const { spend, asked } = ledger();
  const broken = (async () => new Response(new ReadableStream({ start: (c) => (c.enqueue(new TextEncoder().encode("{")), c.error(new Error("gone"))) }), { headers: { "content-type": "application/json" } })) as typeof fetch;
  await expect(client(spend, broken, 5_000).messages.create(request)).rejects.toThrow();
  expect(asked.at(-1)).toMatchObject({ name: "leave", args: { why: "answer_broke" } });
});
