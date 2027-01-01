/**
 * Selestial's own AI provider cost is internal economics (convex/economics.ts, staff only). A company member,
 * Office included, can read Settings › Plan & usage, so that answer must carry no cost or token figure.
 *
 * @vitest-environment edge-runtime
 */
import { describe, expect, it } from "vitest";

import { company, person, start } from "../tests/harness";
import { api } from "./_generated/api";

const COST_KEYS = /micros|cost|price|margin|token/i;

function keysOf(value: unknown, path = ""): string[] {
  if (!value || typeof value !== "object") return [];
  return Object.entries(value as Record<string, unknown>).flatMap(([key, inner]) => [`${path}${key}`, ...keysOf(inner, `${path}${key}.`)]);
}

describe("AI usage shown to a company", () => {
  it("counts calls and errors, and returns no provider cost or token counts to any member", async () => {
    const t = start();
    const { companyId } = await company(t, "owner_ai", "Glow Co");
    await t.run(async (ctx) => {
      await ctx.db.insert("members", { companyId, userId: "office_ai", userIssuer: "https://clerk.selestial.test", email: "office_ai@example.com", name: "Office", role: "office", status: "active", createdAt: Date.now() });
      for (const outcome of ["ok", "error"] as const) {
        await ctx.db.insert("aiUsage", { companyId, feature: "chat", capability: "chat", provider: "anthropic", model: "m", units: { inputTokens: 1200, outputTokens: 300 }, estimatedMicros: 4500, reconciledMicros: 4400, outcome, at: Date.now() } as never);
      }
    });
    const answer = await t.withIdentity(person("office_ai")).query(api.ai.overview, { companyId });
    expect(answer.usage).toEqual([{ feature: "chat", calls: 2, images: 0, videoSeconds: 0, errors: 1 }]);
    const leaked = keysOf(answer.usage).filter((key) => COST_KEYS.test(key));
    expect(leaked).toEqual([]);
  });
});
