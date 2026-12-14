/**
 * Staff › Operations › Agent health (sections 15 and 30): one lifecycle over every runtime's records, honest cards
 * (nothing ended means no rate), a run's account without its content, and two audited recovery actions that only
 * staff with "Recover agent work" may take, each checked against the run's state on the server.
 */
import { afterEach, beforeEach, describe, expect, test } from "vitest";

import { api } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import { operationalState } from "./agentHealth";
import { company, refusal, start, type T } from "../tests/harness";

const admin = { subject: "user_health_admin", email: "health@selestial.example", emailVerified: true, name: "Health Admin", fva: [1, 1] };
const reviewer = { subject: "user_health_reviewer", email: "reviewer@selestial.example", emailVerified: true, name: "Reviewer", fva: [1, 1] };
const MINUTE = 60_000;

type RunFields = Partial<Doc<"agentRuns">>;

async function agentRun(t: T, companyId: Id<"companies">, fields: RunFields = {}) {
  const now = Date.now();
  return t.run((ctx) =>
    ctx.db.insert("agentRuns", {
      companyId,
      agent: "sales",
      trigger: { kind: "event", name: "inquiry.received" },
      entityKey: `inquiries:${Math.random()}`,
      dedupKey: `dedup:${Math.random()}`,
      goal: "Reply to Maria Lopez at 512-555-0100 about a deep clean.",
      status: "done",
      transcript: "[]",
      steps: 0,
      turns: 1,
      inputTokens: 10,
      outputTokens: 10,
      costMicros: 1200,
      limits: { maxSteps: 12, maxCostMicros: 500_000, timeoutMs: 10 * MINUTE },
      createdAt: now - 10 * MINUTE,
      startedAt: now - 10 * MINUTE,
      heartbeatAt: now - 9 * MINUTE,
      finishedAt: now - 9 * MINUTE,
      ...fields,
    }),
  );
}

async function step(t: T, run: Id<"agentRuns">, companyId: Id<"companies">, index: number, fields: Partial<Doc<"agentRunSteps">>) {
  return t.run((ctx) => ctx.db.insert("agentRunSteps", { companyId, runId: run, agent: "sales", index, kind: "tool", at: Date.now(), ...fields } as never));
}

describe("Agent health", () => {
  beforeEach(() => {
    process.env.STAFF_BOOTSTRAP_EMAIL = admin.email;
  });
  afterEach(() => {
    delete process.env.STAFF_BOOTSTRAP_EMAIL;
  });

  test("a card is healthy only on evidence, and says so when nothing ran", () => {
    expect(operationalState({ ended: 0, troubled: 0, interrupted: 0 }).state).toBe("no_activity");
    expect(operationalState({ ended: 10, troubled: 0, interrupted: 0 }).state).toBe("healthy");
    expect(operationalState({ ended: 10, troubled: 3, interrupted: 0 }).state).toBe("degraded");
    expect(operationalState({ ended: 10, troubled: 1, interrupted: 1 }).state).toBe("degraded");
    expect(operationalState({ ended: 10, troubled: 6, interrupted: 0 }).state).toBe("failing");
  });

  test("cards count each lifecycle from the runtime's own records; members and outsiders get Not found.", async () => {
    const t = start();
    const { as, companyId } = await company(t, "owner_a", "Alpha");
    await agentRun(t, companyId, {});
    await agentRun(t, companyId, { status: "running", heartbeatAt: Date.now() - 20 * MINUTE, finishedAt: undefined });
    await agentRun(t, companyId, { status: "waiting_approval", finishedAt: undefined });
    await agentRun(t, companyId, { status: "stopped", endReason: "cancelled" });
    const partial = await agentRun(t, companyId, { status: "failed", endReason: "provider", error: "The model could not be reached." });
    await step(t, partial, companyId, 0, { tool: "send_reply", decision: "executed", risk: "external_send", why: "At the Owner's level." });

    expect(await refusal(as.query(api.agentHealth.overview, {}))).toBe("Not found.");
    const data = await t.withIdentity(admin).query(api.agentHealth.overview, {});
    const sales = data.cards.find((card) => card.key === "sales")!;
    expect(sales).toMatchObject({ runs: 5, completed: 1, interrupted: 1, awaitingApproval: 1, cancelled: 1, partial: 1, failed: 0, state: "degraded" });
    expect(sales.lastFailure).toMatchObject({ state: "partially_completed", company: "Alpha", words: "The model could not be reached." });
    // No run is no rate.
    expect(data.cards.find((card) => card.key === "marketing")).toMatchObject({ runs: 0, state: "no_activity", averageMs: null, recovery: null });
    expect(data.cards.find((card) => card.key === "selestial")?.name).toBe("Selestial AI");
  });

  test("a run's account shows what it did and who authorized it, never its goal or content", async () => {
    const t = start();
    const { companyId } = await company(t, "owner_a", "Alpha");
    const id = await agentRun(t, companyId, { status: "failed", endReason: "interrupted", error: "The run was interrupted." });
    await step(t, id, companyId, 0, { tool: "send_reply", decision: "executed", risk: "external_send", why: "At the Owner's level.", input: JSON.stringify({ to: "Maria Lopez" }), output: JSON.stringify({ sent: "Hi Maria" }) });
    const account = await t.withIdentity(admin).query(api.agentHealth.run, { runtime: "agent", id });
    expect(account).toMatchObject({ state: "partially_completed", label: "Partially completed", company: "Alpha", authorizedBy: expect.stringContaining("Nobody"), startedBy: "An event (inquiry.received)" });
    expect(account.steps).toEqual([expect.objectContaining({ decision: "executed", external: true, why: "At the Owner's level." })]);
    expect(account.resume).toMatchObject({ allowed: true });
    const json = JSON.stringify(account);
    expect(json).not.toContain("Maria");
    expect(json).not.toContain("512-555");
  });

  test("cancel and resume are checked on the server, need Recover agent work, and are audited", async () => {
    const t = start();
    const { companyId } = await company(t, "owner_a", "Alpha");
    const staff = t.withIdentity(admin);
    await staff.mutation(api.staff.add, { email: reviewer.email, name: reviewer.name, role: "reviewer" });

    // Cancel: only a run still going; a reviewer may look but not act.
    const queued = await agentRun(t, companyId, { status: "queued", startedAt: undefined, finishedAt: undefined });
    expect(await refusal(t.withIdentity(reviewer).mutation(api.agentHealth.cancel, { id: queued }))).toBe("Not allowed.");
    await staff.mutation(api.agentHealth.cancel, { id: queued });
    expect(await t.run((ctx) => ctx.db.get(queued))).toMatchObject({ status: "stopped", endReason: "cancelled" });
    expect((await staff.query(api.agentHealth.run, { runtime: "agent", id: queued })).state).toBe("cancelled");
    expect(await refusal(staff.mutation(api.agentHealth.cancel, { id: queued }))).toBe("This run has already ended.");

    // Resume: never a finished run or one that stopped at a limit.
    const done = await agentRun(t, companyId, {});
    expect(await refusal(staff.mutation(api.agentHealth.resume, { id: done }))).toContain("Only a run that was interrupted");
    const limited = await agentRun(t, companyId, { status: "stopped", endReason: "limit" });
    expect(await refusal(staff.mutation(api.agentHealth.resume, { id: limited }))).toContain("the Owner starts it again");

    // An interrupted run cut off mid-turn: the calls are closed with what really happened, then it is queued again.
    const transcript = JSON.stringify([
      { role: "user", text: "Work on it." },
      { role: "assistant", text: "", toolCalls: [{ id: "c1", name: "send_reply", input: {} }, { id: "c2", name: "add_note", input: {} }] },
    ]);
    const cut = await agentRun(t, companyId, { status: "failed", endReason: "interrupted", error: "The run was interrupted.", transcript });
    await step(t, cut, companyId, 0, { tool: "send_reply", callId: "c1", decision: "executed", risk: "external_send", idempotencyKey: `${cut}:c1`, output: JSON.stringify({ ok: true }) });
    await staff.mutation(api.agentHealth.resume, { id: cut });
    const resumed = (await t.run((ctx) => ctx.db.get(cut)))!;
    expect(resumed).toMatchObject({ status: "queued", resumes: 1 });
    expect(resumed.endReason).toBeUndefined();
    const last = JSON.parse(resumed.transcript).at(-1);
    expect(last.role).toBe("tool");
    expect(JSON.parse(last.results[0].content)).toMatchObject({ status: "already_done", decision: "executed" });
    expect(JSON.parse(last.results[1].content)).toMatchObject({ status: "not_run" });
    expect(resumed.inbox?.at(-1)).toContain("[resumed]");
    // Only one resume at a time: it is queued now, so it can't be resumed again.
    expect(await refusal(staff.mutation(api.agentHealth.resume, { id: cut }))).toContain("Only a run that was interrupted");

    const audit = await t.run((ctx) => ctx.db.query("securityEvents").collect());
    expect(audit.filter((row) => row.type === "staff.agent_run_cancelled")).toHaveLength(1);
    expect(audit.filter((row) => row.type === "staff.agent_run_resumed")).toHaveLength(1);
    const history = await t.run(async (ctx) => (await ctx.db.query("events").collect()).map((row) => row.type));
    expect(history).toEqual(expect.arrayContaining(["agent_runtime.staff_cancelled", "agent_runtime.staff_resumed"]));
  });
});
