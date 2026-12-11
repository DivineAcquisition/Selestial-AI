/**
 * @vitest-environment edge-runtime
 *
 * Contract records for existing handoffs: written once per key, opening no task and no run, closed once with the
 * evidence. The workflows themselves are covered end to end in retentionAgent, qualityAgent and recruiterHiring.
 */
import { describe, expect, it } from "vitest";

import { company, start } from "../../tests/harness";
import type { MutationCtx } from "../_generated/server";
import { closeContract, recordContract, type Mirrored } from "./contracts";

describe("contract records for existing handoffs", () => {
  it("writes one record per key, opens nothing else, and closes once with its evidence", async () => {
    const t = start();
    const { companyId } = await company(t, "owner-a", "Alpha Cleaning");
    const input: Mirrored = {
      companyId,
      from: "customer-care",
      to: "dispatch",
      kind: "care_scheduling",
      objective: "Check the crew can bring the client's own supplies",
      context: { category: "visit_instructions" },
      expectedOutput: "Settled on the task.",
      verification: "The request is resolved.",
      dedupKey: "care:r1:dispatch",
      specialized: { table: "careSteps", id: "s1" },
      related: [{ table: "careRequests", id: "r1" }],
      holder: "owner",
    };
    const before = await t.run(async (ctx) => ({ tasks: (await ctx.db.query("tasks").collect()).length, runs: (await ctx.db.query("agentRuns").collect()).length }));
    const a = await t.run((ctx) => recordContract(ctx as unknown as MutationCtx, input));
    const b = await t.run((ctx) => recordContract(ctx as unknown as MutationCtx, input));
    expect(b).toBe(a);
    const after = await t.run(async (ctx) => ({ tasks: (await ctx.db.query("tasks").collect()).length, runs: (await ctx.db.query("agentRuns").collect()).length }));
    expect(after).toEqual(before);
    const row = await t.run((ctx) => ctx.db.get(a));
    expect(row).toMatchObject({ status: "open", holder: "owner", capabilities: [], budget: { maxSteps: 0, maxCostMicros: 0 }, depth: 0, evidenceAsOf: expect.any(Number) });

    expect(await t.run((ctx) => closeContract(ctx as unknown as MutationCtx, companyId, "care:r1:dispatch", "done", "The client's request is resolved.", { kind: "request_resolved", ref: { table: "careRequests", id: "r1" } }))).toBe(true);
    expect(await t.run((ctx) => closeContract(ctx as unknown as MutationCtx, companyId, "care:r1:dispatch", "failed", "Later.", { kind: "x" }))).toBe(false);
    expect(await t.run((ctx) => ctx.db.get(a))).toMatchObject({ status: "done", closingEvidence: { kind: "request_resolved", words: "The client's request is resolved." } });
    // A key with no record: nothing happens.
    expect(await t.run((ctx) => closeContract(ctx as unknown as MutationCtx, companyId, "care:none:dispatch", "done", "x", { kind: "x" }))).toBe(false);
  });
});
