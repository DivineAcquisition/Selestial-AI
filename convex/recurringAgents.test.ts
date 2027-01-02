/**
 * R12: what agents and Chat may do with a repeating client (docs/recurring/08-agents.md). They read what the person asking may
 * read, prepare a change for somebody to approve, and stop when the Owner says so, even part way. And what staff are told when
 * something falls behind, and the look at a company before anything is turned on for it.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { chatReads } from "../tests/agentReads";
import { addMember, person, refusal, staffWith } from "../tests/harness";
import { client, clientsPlan, effects, jobsOf, prepared, recurringEnv, salesPlan, settle, shop, type Shop } from "../tests/recurringHarness";
import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { ALL_TOOLS, type Outcome } from "./lib/chat/tools";
import { carryOutPlanChange } from "./lib/retention/planChanges";

let restore: () => void;
beforeEach(() => void (restore = recurringEnv()));
afterEach(() => restore());
const DAY = 86_400_000;

async function world() {
  const s = await shop();
  const where = await client(s);
  const ref = `service:${await clientsPlan(s, where)}`;
  await settle(s.t);
  await prepared(s);
  return { s, where, ref, planId: ref.slice(8) as Id<"servicePlans"> };
}
const off = (s: Shop, control: "agent_actions" | "visible", on = false) => s.as.mutation(api.recurringControls.set, { companyId: s.companyId, control, on, reason: "Looking into something" });
/** Chat's tool as its two halves: what it would do, for a person to read, and doing it once they said yes. */
async function chat(s: Shop, half: "preview" | "run", args: Record<string, unknown>, role: "owner" | "manager" = "owner"): Promise<Outcome> {
  const tool = ALL_TOOLS.find((row) => row.name === "change_recurring_plan")!;
  return s.t.run(async (ctx) => {
    const company = (await ctx.db.get(s.companyId))!;
    const member = (await ctx.db.query("members").collect()).find((row) => row.companyId === s.companyId && row.role === role)!;
    const c = { ...ctx, company, member, role, conversationId: "c" as never, runId: "r" as never, idempotencyKey: "k" };
    return (half === "preview" ? await tool.preview!(c, args) : await tool.run(c, args)) as Outcome;
  });
}

describe("Chat and agents", () => {
  it("answer from the same records, by the same permission, and change nothing by reading", async () => {
    const { s, where, ref } = await world();
    await addMember(s.t, s.as, s.companyId, "office-1", "office");
    const before = await effects(s);
    const all = await chatReads(s, "owner", "read_recurring", {});
    expect(all).toMatchObject({ status: "done" });
    const one = await chatReads(s, "office", "read_recurring", { customerId: where.customerId });
    expect(one).toMatchObject({ status: "done", data: { plans: [expect.objectContaining({ client: "Dana Whitfield", open: `/app/recurring/plans?plan=${encodeURIComponent(ref)}` })] } });
    // Nobody without Revenue hears an amount or that a payment failed.
    await s.t.run((ctx) => ctx.db.insert("recurringIssues", { companyId: s.companyId, customerId: where.customerId, propertyId: where.propertyId, ref, key: "roles", period: "x", code: "payment_failed", money: true, urgency: "now", status: "open", firstSeenAt: Date.now(), lastSeenAt: Date.now() } as never));
    expect(JSON.stringify(await chatReads(s, "office", "read_recurring", { customerId: where.customerId }))).not.toMatch(/refused|payment|\$/);
    expect(JSON.stringify(await chatReads(s, "owner", "read_recurring", { customerId: where.customerId }))).toMatch(/refused/);
    expect(await effects(s)).toEqual(before);
    await off(s, "visible");
    expect(await chatReads(s, "owner", "read_recurring", {})).toMatchObject({ status: "refused" });
  });

  it("show what a change does, make it once it is approved, and make it once", async () => {
    const { s, ref, planId } = await world();
    const args = { planId, change: "pause_service", from: "2027-03-08", until: "2027-03-20", reason: "Away" };
    const before = await effects(s);
    const shown = await chat(s, "preview", args);
    expect(shown).toMatchObject({ status: "needs_approval" });
    expect(await effects(s)).toEqual(before);
    expect(await chat(s, "run", args)).toMatchObject({ status: "done" });
    await settle(s.t);
    const days = async () => (await jobsOf(s, ref)).filter((job) => job.status === "scheduled").map((job) => job.planDate);
    expect(await days()).toEqual(["2027-03-02", "2027-03-23"]);
    // The model tries the same thing again after an answer it never heard.
    const revision = (await s.t.run((ctx) => ctx.db.get(planId)))!.revision;
    await chat(s, "run", args);
    expect(await days()).toEqual(["2027-03-02", "2027-03-23"]);
    expect((await s.t.run((ctx) => ctx.db.get(planId)))!.revision - revision).toBeLessThanOrEqual(1);
  });

  it("stop when the Owner says so, even between the question and the yes", async () => {
    const { s, where, planId } = await world();
    const args = { planId, change: "pause_service", from: "2027-03-08", reason: "Away" };
    expect(await chat(s, "preview", args)).toMatchObject({ status: "needs_approval" });
    await off(s, "agent_actions");
    const before = await effects(s);
    expect(await chat(s, "run", args)).toMatchObject({ status: "refused" });
    expect(await chat(s, "preview", args)).toMatchObject({ status: "refused" });
    // One that was already on its way, in an agent's own name.
    const shown = (await s.as.query(api.servicePlans.affected, { companyId: s.companyId, planId, from: "2027-03-08" })).visits.map((row) => row.id);
    const carry = (actor: { kind: "agent"; agent: "retention" } | { kind: "member"; memberId: Id<"members"> }) =>
      s.t.run(async (ctx) => carryOutPlanChange(ctx, (await ctx.db.get(s.companyId))!, where.customerId, { plan: { kind: "service", id: planId }, change: "pause_service", from: "2027-03-08", shown, requestedBy: "customer" } as never, actor as never, "retention"));
    expect(await carry({ kind: "agent", agent: "retention" })).toMatchObject({ ok: false });
    expect(await effects(s)).toEqual(before);
    // What a person decides is theirs.
    const memberId = (await s.t.run((ctx) => ctx.db.query("members").collect()))[0]!._id;
    expect(await carry({ kind: "member", memberId })).toMatchObject({ ok: true });
  });

  it("show up in Recurring at once, with their visits, like a change made on its own page", async () => {
    const { s, where, ref, planId } = await world();
    const shown = (await s.as.query(api.servicePlans.affected, { companyId: s.companyId, planId, from: "2027-03-08" })).visits.map((row) => row.id);
    await s.t.run(async (ctx) => carryOutPlanChange(ctx, (await ctx.db.get(s.companyId))!, where.customerId, { plan: { kind: "service", id: planId }, change: "pause_service", from: "2027-03-08", shown, requestedBy: "customer" } as never, { kind: "agent", agent: "retention" } as never, "retention"));
    await settle(s.t);
    vi.setSystemTime(Date.UTC(2027, 2, 9, 15));
    await s.t.mutation(internal.recurringSweep.refresh, { ref });
    expect((await s.as.query(api.recurring.plan, { companyId: s.companyId, ref })).state).toBe("paused");
  });

  it("end a plan on a day still ahead without losing the visits before it, in both kinds of plan", async () => {
    const { s, where, ref, planId } = await world();
    const sales = `sales:${await salesPlan(s, where)}`;
    await settle(s.t);
    const company = () => s.t.run(async (ctx) => (await ctx.db.get(s.companyId))!);
    for (const plan of [{ kind: "service", id: planId }, { kind: "sales", id: sales.slice(6) }] as const) {
      const look = (await s.as.query(api.retentionAgent.planPreview, { companyId: s.companyId, plan: plan as never, change: "end_service", from: "2027-05-18" }))!;
      const row = await company();
      expect(await s.t.run((ctx) => carryOutPlanChange(ctx, row, where.customerId, { plan, change: "end_service", from: "2027-05-18", shown: look.shown, requestedBy: "customer" } as never, { kind: "system" } as never, "retention"))).toMatchObject({ ok: true });
    }
    for (let day = 0; day < 90; day += 3) {
      vi.setSystemTime(Date.UTC(2027, 2, 1, 12) + day * DAY);
      await s.t.mutation(internal.servicePlans.bookAll, {});
      await s.t.mutation(internal.plans.sweep, {});
      await settle(s.t);
    }
    // Every Tuesday from March 2 until May 11: the last before May 18, when service stops.
    for (const one of [ref, sales]) expect((await jobsOf(s, one)).filter((job) => job.status === "scheduled").length, one).toBe(11);
  });
});

describe("Before it is turned on", () => {
  it("reports what a company has, twice the same, and writes nothing but the report", async () => {
    const s = await shop();
    const where = await client(s);
    const [a, b] = [`service:${await clientsPlan(s, where)}`, `sales:${await salesPlan(s, where)}`];
    const gone = await clientsPlan(s, await client(s, "Ravi Patel", "90 Oak Ave"), { start: false });
    await s.t.run(async (ctx) => ctx.db.delete((await ctx.db.get(gone))!.customerId));
    await settle(s.t);
    await s.t.run(async (ctx) => { for (const row of await ctx.db.query("recurringPlanIndex").collect()) await ctx.db.delete(row._id); });
    process.env.RECURRING_WORKSPACE = "off";
    const before = await effects(s);
    const run = async (key: string) => {
      const { operationId } = await s.t.mutation(internal.recurringSweep.startDryRun, { companyId: s.companyId, key });
      await settle(s.t);
      return (await s.t.run((ctx) => ctx.db.get(operationId)))!;
    };
    const first = await run("before-1");
    const second = await run("before-2");
    expect(first.state).toBe("done");
    expect(second.result).toBe(first.result);
    expect((await s.t.mutation(internal.recurringSweep.startDryRun, { companyId: s.companyId, key: "before-1" })).already).toBe(true);
    expect(await effects(s)).toEqual(before);
    expect(await s.t.run(async (ctx) => (await ctx.db.query("recurringPlanIndex").collect()).length)).toBe(0);
    const report = JSON.parse(first.result!);
    expect(report.plans).toEqual({ "service:pending": 2, "sales:pending": 1 });
    expect(report.doubles).toEqual([[a, b].sort()]);
    expect(report.missing).toEqual(expect.arrayContaining([{ ref: `service:${gone}`, what: "client" }]));
    // Ids only: nothing in it says who or where.
    expect(first.result).not.toMatch(/Dana|Ravi|Elm|Oak/);
  });
});

describe("When something falls behind", () => {
  const see = (s: Shop) => s.t.withIdentity(person("staff-1", { email: "ops@selestial.test" }));
  it("says which companies, who acts and what they do, and trying again makes nothing twice", async () => {
    const { s, ref } = await world();
    await staffWith(s.t, { subject: "staff-1", email: "ops@selestial.test", name: "Ops" }, []);
    const signals = async () => {
      const look = await see(s).query(api.recurringHealth.overview, {});
      if (!look.on) throw new Error("expected it on");
      return Object.fromEntries(look.signals.map((row) => [row.id, row]));
    };
    for (const row of Object.values(await signals())) expect(row, row.id).toMatchObject({ count: 0, state: "ok", who: expect.any(String), act: expect.any(String), runbook: expect.stringContaining("docs/recurring/09-runbook.md#") });
    // A plan's step was lost, and a charge has no answer.
    await s.t.run(async (ctx) => {
      await ctx.db.insert("recurringDirty", { companyId: s.companyId, ref, at: Date.now() - 20 * 60_000 });
      const plan = (await ctx.db.query("recurringPlanIndex").collect())[0]!;
      await ctx.db.insert("recurringIssues", { companyId: s.companyId, customerId: plan.customerId, propertyId: plan.propertyId, ref, key: "x", period: "x", code: "payment_unknown", money: true, urgency: "now", status: "open", firstSeenAt: Date.now() - 2 * 3_600_000, lastSeenAt: Date.now() } as never);
    });
    const now = await signals();
    expect(now.unknown).toMatchObject({ count: 1, state: "act", companies: [{ name: "Alpha Cleaning", count: 1 }] });
    expect(now.list).toMatchObject({ count: 1, state: "watch" });
    const before = await effects(s);
    for (const signal of ["list", "stuck", "booking", "uncovered", "members"] as const) for (let i = 0; i < 3; i += 1) await see(s).mutation(api.recurringHealth.tryAgain, { signal });
    await settle(s.t);
    expect(await effects(s)).toEqual(before);
    expect((await signals()).list).toMatchObject({ count: 0 });
    expect(await refusal(s.as.mutation(api.recurringHealth.tryAgain, { signal: "list" }))).toBeTruthy();
  });
});
