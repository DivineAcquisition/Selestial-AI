/**
 * One worker of the contention test (contention.mjs): its own process, its own connections. It runs the product's own
 * handle (convex/lib/aiBudget/paid.ts) and Claude client against a real Convex backend, and a stand-in provider on this
 * machine. Nothing here can reach a real provider: every address is rewritten to the stand-in.
 */
import { ConvexHttpClient } from "convex/browser";
import { getFunctionName } from "convex/server";

import { claudeClient } from "../../convex/lib/ai/claude";
import { boundQuoted } from "../../convex/lib/aiBudget/bounds";
import { budgetDenial, paidAi } from "../../convex/lib/aiBudget/paid";
import type { ActionCtx } from "../../convex/_generated/server";
import type { Id } from "../../convex/_generated/dataModel";

export type Job = { id: string; companyId: string; agent: string; kind: "quoted" | "claude"; micros?: number; maxTokens?: number; task?: string; once?: boolean; waitMs: number };
export type Result = { id: string; outcome: string; ms: number; calls: number };

const { CONVEX_URL, ADMIN_KEY, PROVIDER } = process.env as Record<string, string>;
for (const url of [CONVEX_URL!, PROVIDER!]) if (new URL(url).hostname !== "127.0.0.1") throw new Error("This machine only.");
const backend = new ConvexHttpClient(CONVEX_URL!, { logger: false });
(backend as unknown as { setAdminAuth: (key: string) => void }).setAdminAuth(ADMIN_KEY!);
const mutate = (ref: Parameters<typeof getFunctionName>[0], args: Record<string, unknown>) => (backend as unknown as { function: (name: string, component: undefined, args: Record<string, unknown>) => Promise<unknown> }).function(getFunctionName(ref), undefined, args);

async function run(job: Job): Promise<Result> {
  const began = performance.now();
  let calls = 0;
  const ctx = { runMutation: (ref: never, args: never) => ((calls += 1), mutate(ref, args)) } as unknown as ActionCtx;
  const spend = paidAi(ctx, { payer: { companyId: job.companyId as Id<"companies"> }, agent: job.agent, what: "sandbox.contention", waitMs: job.waitMs, ...(job.task ? { task: job.task } : {}), ...(job.once ? { once: true } : {}) });
  const done = (outcome: string): Result => ({ id: job.id, outcome, ms: performance.now() - began, calls });
  try {
    if (job.kind === "quoted") {
      const pass = await spend.attempt(boundQuoted("sandbox", "quoted", job.micros, "sandbox"));
      const answer = (await (await fetch(`${PROVIDER}/quoted`, { method: "POST", body: JSON.stringify({ attempt: pass.attemptId, owner: job.companyId, micros: job.micros }) })).json()) as { micros: number };
      await pass.settle(answer.micros, "sandbox");
      return done("completed");
    }
    const network = ((_input: unknown, init?: RequestInit) => fetch(`${PROVIDER}/messages`, { method: "POST", body: init?.body, signal: init?.signal, headers: { "x-owner": job.companyId, "x-attempt": String((init as Record<symbol, unknown>)[Symbol.for("selestial.ai.authorized")] ?? "none") } })) as typeof fetch;
    const claude = claudeClient({ apiKey: "sk-ant-sandbox", maxRetries: 1, spend, fetch: network, timeout: 45_000 }, { ANTHROPIC_API_KEY: "sk-ant-sandbox" });
    await claude.messages.create({ model: "claude-sonnet-5-5", max_tokens: job.maxTokens ?? 500, messages: [{ role: "user", content: `Synthetic job ${job.id}` }] });
    return done("completed");
  } catch (error) {
    const denied = budgetDenial(error);
    return done(denied ? `denied:${denied.reason}` : `failed:${(error as Error).message.slice(0, 60)}`);
  }
}

process.on("message", async (jobs: Job[]) => {
  process.send!(await Promise.all(jobs.map(run)));
  process.exit(0);
});
process.send!("ready");
