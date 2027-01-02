/**
 * Care's background work, in separate steps so a crash between any two is recoverable and nothing
 * is done twice (docs/care/00-architecture.md):
 *
 *   begin   (a mutation) takes a queued run under a lease, checks the company, the pause and the plan, and,
 *           when an AI reader is connected, opens the credit execution for this one reading.
 *   read    (the action) holds the credits and has the reader read the message. Without a verified hold, or if
 *           the reader fails, the company's rules read it and nothing is charged.
 *   apply   (a mutation) attaches the reading to requests and works each forward through the step engine.
 *           Everything it writes is one transaction; the run is marked done in the same one.
 *
 * A run whose worker died is found by the sweep when its lease lapses and is tried again, up to three times,
 * then a person is told. Requests due a follow-up are checked by the sweep too. Nothing here calls a messaging
 * provider: every message goes through the outbox (convex/messaging.ts).
 */
import { v } from "convex/values";

import { noSpend, paidAi } from "./lib/aiBudget/paid";
import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import { internalAction, internalMutation, type MutationCtx } from "./_generated/server";
import { agentVerdict, planEnded } from "./lib/billing/access";
import { onTriage } from "./lib/clientCare/triage";
import { finishExecution, openRetry } from "./lib/billing/executions";
import { reserveExecution } from "./lib/billing/reserve";
import { AGENT_PROFILES } from "./lib/departments";
import { refreshForWork } from "./highlevelSync";
import { leaningOf, saidBefore } from "./lib/clients/leaning";
import { applyReading, joinNext } from "./lib/clientCare/intake";
import { careModel } from "./lib/clientCare/model";
import { checkedReading, readByRule, type Reading } from "./lib/clientCare/read";
import { isOpen } from "./lib/clientCare/requests";
import { followThrough } from "./lib/clientCare/workflows";
import { liveTaskByKey, openTask } from "./lib/taskState";
import { recordMeter } from "./agentUsage";
import { usageMeter } from "./lib/ai/meter";

const MINUTE = 60_000;
/** Longer than one reading can take: three tries of 45 seconds, the waits between them and holding the credits. */
const LEASE = 6 * MINUTE;
const MAX_ATTEMPTS = 3;
const SYSTEM = { kind: "system" } as const;

/** The reading arrives as data and is checked again here; a malformed one is replaced by the rules'. */
const readingArg = v.any();

function stopped(company: Doc<"companies"> | null): string | null {
  if (!company || company.closingAt || company.deletedAt) return "The company is not active.";
  if (company.suspendedAt) return "The company is suspended.";
  return null;
}

/**
 * Why Care only records requests for this company, if it does: its plan doesn't include Care. Like every
 * agent's rules-based work, Care's runs before a plan is chosen; its AI reading is the plan's (openExecution).
 */
async function recordOnly(ctx: MutationCtx, company: Doc<"companies">): Promise<string | null> {
  // A subscription that ended is not a plan still being chosen: Care stops changing visits and plans for it
  // (platform review P2-005). Its messages were already refused (lib/messaging/policy.ts planEnded).
  if (!company.plan) return (await planEnded(ctx, company)) ? "The subscription has ended. Care recorded the request; a person answers it." : null;
  const verdict = agentVerdict(company, "customer-care");
  // Launch's client inbox triage works the request with Care's workflows, limited to its own actions (lib/clientCare/triage.ts).
  if (!verdict.ok && onTriage(company)) return null;
  return verdict.ok ? null : `${verdict.message} Care recorded the request; a person answers it.`;
}

async function finish(ctx: MutationCtx, run: Doc<"careRuns">, status: "done" | "skipped" | "failed", result: string) {
  await ctx.db.patch(run._id, { status, result: result.slice(0, 400), finishedAt: Date.now(), leaseUntil: undefined });
}

export const begin = internalMutation({
  args: { runId: v.id("careRuns") },
  handler: async (ctx, args) => {
    const run = await ctx.db.get(args.runId);
    const now = Date.now();
    if (!run || run.kind !== "read" || (run.status !== "queued" && !(run.status === "running" && (run.leaseUntil ?? 0) < now))) return null;
    const company = await ctx.db.get(run.companyId);
    const stop = stopped(company);
    if (stop) {
      await finish(ctx, run, "skipped", stop);
      return null;
    }
    // Paused: the message is kept, unread, and shown on Care's screens. The sweep picks it up when Care is resumed.
    if (company!.pausedAgents.includes("customer-care")) return null;
    const message = run.messageId ? await ctx.db.get(run.messageId) : null;
    if (!message || message.status !== "queued") {
      await finish(ctx, run, "skipped", "There was nothing to read.");
      return null;
    }
    if (await joinNext(ctx, message)) {
      await finish(ctx, run, "skipped", "They were still writing. Read together with their next text.");
      return null;
    }
    await ctx.db.patch(run._id, { status: "running", attempts: run.attempts + 1, startedAt: now, leaseUntil: now + LEASE });
    let executionId: Id<"aiExecutions"> | null = null;
    let billingNote: string | null = null;
    // An AI reading is one billable unit, opened here and held in the action. A retry goes on with credits still held, or holds afresh.
    if (careModel().name !== "rules" && !(await recordOnly(ctx, company!))) {
      const opened = await openRetry(ctx, { company: company!, key: `care-read:${run._id}`, agent: "customer-care", task: "care_message_reading", units: 1, autonomous: true, origin: "automatic", source: { table: "careMessages", id: message._id }, link: { label: "Care", path: "/app/agents/customer-care/requests" } });
      if (opened.ok && !opened.done) executionId = opened.executionId;
      else if (!opened.ok) billingNote = opened.message;
      if (executionId) await ctx.db.patch(run._id, { executionId });
    }
    const text = message.readText ?? message.text;
    const client = executionId && leaningOf(text) ? await ctx.db.get(message.customerId) : null;
    const before = client ? (await saidBefore(ctx, client, { text, at: message.receivedAt }, "customer-care")).lines.map((line) => ({ from: line.from, text: line.text })) : [];
    return { text, before, timezone: company!.timezone, receivedAt: message.receivedAt, executionId, billingNote };
  },
});

export const apply = internalMutation({
  args: { runId: v.id("careRuns"), reading: readingArg, read: v.boolean(), notes: v.array(v.string()) },
  handler: async (ctx, args) => {
    const run = await ctx.db.get(args.runId);
    if (!run || run.status !== "running") return null;
    const company = await ctx.db.get(run.companyId);
    const message = run.messageId ? await ctx.db.get(run.messageId) : null;
    if (!company || !message) {
      await finish(ctx, run, "skipped", "The message or the company is gone.");
      return null;
    }
    // Whatever came back is checked against the message and the rules again here, inside the transaction.
    const text = message.readText ?? message.text;
    const rules = readByRule(text, message.receivedAt, company.timezone);
    const given = args.reading as Reading | null;
    const reading = given && Array.isArray(given.intents) && given.reader !== "rules" ? checkedReading(given, rules, text) : rules;
    const result = await applyReading(ctx, company, message, reading, { recordOnly: await recordOnly(ctx, company) });
    await ctx.db.patch(run._id, { reader: reading.reader });
    await finish(ctx, (await ctx.db.get(run._id))!, "done", [result, ...args.notes].join(" "));
    // Charged only when the AI reader actually read the message. Anything else releases the hold.
    if (run.executionId) await finishExecution(ctx, run.executionId, args.read ? { completedUnits: 1 } : { ended: "failed" });
    return null;
  },
});

export const failed = internalMutation({
  args: { runId: v.id("careRuns") },
  handler: async (ctx, args) => {
    const run = await ctx.db.get(args.runId);
    if (!run || run.status === "done" || run.status === "skipped") return null;
    if (run.executionId) await finishExecution(ctx, run.executionId, { ended: "failed" });
    if (run.attempts < MAX_ATTEMPTS) {
      await ctx.db.patch(run._id, { status: "queued", leaseUntil: undefined, executionId: undefined, result: "This attempt did not finish. Care tries again." });
      await ctx.scheduler.runAfter(run.attempts * 30_000, internal.clientCareWork.read, { runId: run._id });
      return null;
    }
    await finish(ctx, run, "failed", "Care could not read this message after three tries. Nothing was sent.");
    await giveUp(ctx, run);
    return null;
  },
});

async function giveUp(ctx: MutationCtx, run: Doc<"careRuns">) {
  const message = run.messageId ? await ctx.db.get(run.messageId) : null;
  const key = `care.run_failed:${run._id}`;
  if (await liveTaskByKey(ctx, run.companyId, key)) return;
  await openTask(ctx, { companyId: run.companyId, agent: "customer-care", title: "Care could not read a client's message", nextAction: "Open the client's conversation and answer the message yourself.", dueAt: Date.now() + 60 * MINUTE, completionCondition: "A person read the message and dealt with it", about: message ? { table: "customers", id: message.customerId } : undefined, key, actor: SYSTEM });
}

export const read = internalAction({
  args: { runId: v.id("careRuns") },
  handler: async (ctx, args) => {
    try {
      // While HighLevel's history is still loading, this client's own conversation is read first.
      await refreshForWork(ctx, { careRunId: args.runId });
      const started = await ctx.runMutation(internal.clientCareWork.begin, { runId: args.runId });
      if (!started) return null;
      const notes: string[] = [];
      const meter = usageMeter(started.executionId ? paidAi(ctx, { payer: { executionId: started.executionId }, agent: "customer-care", what: "care.message_read" }) : noSpend);
      let model = careModel(undefined, meter);
      if (model.name !== "rules") {
        const held = started.executionId ? await reserveExecution(ctx, started.executionId) : null;
        if (!held?.ok) {
          const why = held && !held.ok ? held.message : started.billingNote;
          if (why) notes.push(`Read by the company's rules instead of AI: ${why}`);
          model = careModel("rules");
        }
      }
      let reading: Reading | null = null;
      let read = false;
      try {
        reading = await model.read({ text: started.text, now: started.receivedAt, timezone: started.timezone, ...(started.before.length ? { before: started.before } : {}) });
        read = model.name !== "rules" && reading.reader !== "rules";
      } catch {
        notes.push("The AI reader did not answer, so the company's rules read the message.");
        reading = null;
      }
      await recordMeter(ctx, meter, { agent: "customer-care", task: "care.message_read", executionId: started.executionId ?? undefined });
      await ctx.runMutation(internal.clientCareWork.apply, { runId: args.runId, reading, read, notes });
    } catch (error) {
      if (process.env.CARE_DEBUG) console.error("care run failed", error);
      await ctx.runMutation(internal.clientCareWork.failed, { runId: args.runId });
    }
    return null;
  },
});

/** Looks at one request on its own: a follow-up, a promised update, linked work that finished. */
export const check = internalMutation({
  args: { requestId: v.id("careRequests"), at: v.number() },
  handler: async (ctx, args) => {
    const request = await ctx.db.get(args.requestId);
    if (!request || !isOpen(request)) return null;
    const company = await ctx.db.get(request.companyId);
    if (stopped(company) || company!.pausedAgents.includes("customer-care")) return null;
    // Another check already ran for this moment.
    if (request.nextCheckAt !== args.at) return null;
    await ctx.db.patch(request._id, { nextCheckAt: undefined });
    if (await recordOnly(ctx, company!)) return null;
    const result = await followThrough(ctx, company!, request._id);
    await ctx.db.insert("careRuns", { companyId: request.companyId, kind: "check", key: `check:${request._id}:${args.at}`, requestId: request._id, status: "done", attempts: 1, result: result.slice(0, 400), queuedAt: args.at, startedAt: Date.now(), finishedAt: Date.now() });
    return null;
  },
});

/**
 * Every five minutes: runs whose worker died go back in the queue (and after three tries to a person), queued
 * runs that never started are started, and requests due a check are checked. Paused companies are left alone.
 */
/**
 * Every five minutes: runs that stalled or waited, and requests due a check. A paused or suspended company's rows are
 * skipped and stay in these lists, so each list is read past them (platform review P2-028: one company with 50
 * paused requests stopped every other company's promised updates). Past READ_CAP rows the rest carries on in a step
 * of its own.
 */
export const sweep = internalMutation({
  args: {},
  handler: async (ctx) => {
    if (!AGENT_PROFILES["customer-care"].built) return { retried: 0, checked: 0 };
    const now = Date.now();
    const running = await sweepList(ctx, "running", now, null);
    const queued = await sweepList(ctx, "queued", now, null);
    const checks = await sweepList(ctx, "checks", now, null);
    return { retried: running + queued, checked: checks };
  },
});

/** The rest of one list, after the row at `after` (its queuedAt or nextCheckAt). */
export const sweepFrom = internalMutation({
  args: { list: v.union(v.literal("running"), v.literal("queued"), v.literal("checks")), after: v.number(), afterCreation: v.optional(v.number()), now: v.number() },
  handler: async (ctx, args) => ({ done: await sweepList(ctx, args.list, args.now, { at: args.after, creation: args.afterCreation ?? 0 }) }),
});

const READ_CAP = 1000;
const BUDGET = { running: 100, queued: 100, checks: 50 } as const;

async function sweepList(ctx: MutationCtx, list: "running" | "queued" | "checks", now: number, from: { at: number; creation: number } | null): Promise<number> {
  const companies = new Map<string, Doc<"companies"> | null>();
  const companyOf = async (id: Id<"companies">) => {
    if (!companies.has(id)) companies.set(id, await ctx.db.get(id));
    return companies.get(id)!;
  };
  const stopped = (company: Doc<"companies"> | null, suspendedToo: boolean) => !company || company.pausedAgents.includes("customer-care") || (suspendedToo && company.suspendedAt !== undefined);
  let read = 0;
  let done = 0;
  // A step that stops carries on from the row it did not reach, that row included. Starting after its time skipped it, and
  // with the same paused companies' rows ahead of it every time, it was never looked at.
  const more = async (at: number, creation: number) => {
    await ctx.scheduler.runAfter(0, internal.clientCareWork.sweepFrom, { list, after: at, afterCreation: creation, now });
  };
  const passed = (at: number, creation: number) => from !== null && at === from.at && creation < from.creation;
  if (list === "checks") {
    const rows = ctx.db.query("careRequests").withIndex("by_check", (q) => (from === null ? q.gt("nextCheckAt", 0) : q.gte("nextCheckAt", from.at)).lte("nextCheckAt", now));
    for await (const request of rows) {
      if (passed(request.nextCheckAt!, request._creationTime)) continue;
      if (++read > READ_CAP) {
        await more(request.nextCheckAt!, request._creationTime);
        break;
      }
      if (stopped(await companyOf(request.companyId), true)) continue;
      await ctx.scheduler.runAfter(0, internal.clientCareWork.check, { requestId: request._id, at: request.nextCheckAt! });
      if (++done >= BUDGET.checks) break;
    }
    return done;
  }
  const rows = ctx.db.query("careRuns").withIndex("by_status_queued", (q) => {
    const status = q.eq("status", list);
    const onward = from === null ? status : status.gte("queuedAt", from.at);
    return list === "queued" ? onward.lt("queuedAt", now - 2 * MINUTE) : onward;
  });
  for await (const run of rows) {
    if (passed(run.queuedAt, run._creationTime)) continue;
    if (++read > READ_CAP) {
      await more(run.queuedAt, run._creationTime);
      break;
    }
    if (list === "running") {
      if ((run.leaseUntil ?? 0) > now) continue;
      if (stopped(await companyOf(run.companyId), false)) continue;
      if (run.attempts >= MAX_ATTEMPTS) {
        if (run.executionId) await finishExecution(ctx, run.executionId, { ended: "failed" });
        await finish(ctx, run, "failed", "Care could not finish reading this message after three tries. Nothing was sent.");
        await giveUp(ctx, run);
        continue;
      }
      await ctx.db.patch(run._id, { status: "queued", leaseUntil: undefined });
    } else if (stopped(await companyOf(run.companyId), true)) continue;
    await ctx.scheduler.runAfter(0, internal.clientCareWork.read, { runId: run._id });
    if (++done >= BUDGET[list]) break;
  }
  return done;
}

/** A person resumed Care: what waited unread is read now. */
export const resume = internalMutation({
  args: { companyId: v.id("companies") },
  handler: async (ctx, args) => {
    const queued = await ctx.db
      .query("careRuns")
      .withIndex("by_company_queued", (q) => q.eq("companyId", args.companyId))
      .order("desc")
      .take(100);
    for (const run of queued) if (run.status === "queued") await ctx.scheduler.runAfter(0, internal.clientCareWork.read, { runId: run._id });
    return null;
  },
});
