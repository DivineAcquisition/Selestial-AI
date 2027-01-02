/**
 * Retention's runtime tools. Reads find customers whose visits are slowing or stopping and what Retention
 * already holds on them. A concern is opened as a Retention case (lib/retention/cases.ts openCase). A check-in is
 * prepared as a case action (prepareAction) and carried out by Retention's own executor (carryOut), which stamps
 * what it was prepared on and refuses it if the case, the visit or the conversation moved on. A case a person
 * holds, or a serious concern, gets no message from the agent.
 */
import type { Doc, Id } from "../../_generated/dataModel";
import { stableHash } from "../../lib/chat/fields";
import { carryOut, careChannel, prepareAction, stampFor } from "../../lib/retention/actions";
import { openCase, openCasesFor, RETENTION } from "../../lib/retention/cases";
import { NEVER_OFFERED } from "../../lib/retention/returnOfferRule";
import { runCaseTool } from "../../lib/retention/tools";
import { RETENTION_KIND } from "../../lib/objectives/retention";
import { defineTool, type AgentTool, type Review, type ToolCtx } from "../runtime/tool";
import { idField, isRunEntity, own, refuse, sendProblem } from "./common";

const DAY = 24 * 60 * 60 * 1000;

/** How many completed visits are read, newest first. */
const QUIET_READS = 6000;

/** Customers whose completed visits have gone quiet: the gap since the last one is well past their usual gap, and nothing is booked. */
export async function quietCustomers(ctx: ToolCtx, lookbackDays = 180, limit = 25) {
  const since = ctx.now - lookbackDays * DAY;
  const done = await ctx.db
    .query("jobs")
    .withIndex("by_company_status_start", (q) => q.eq("companyId", ctx.company._id).eq("status", "completed").gte("startsAt", since))
    // The newest: read from the oldest, a busy company's last weeks were missing and its regulars looked as if they had stopped.
    .order("desc")
    .take(QUIET_READS);
  const byCustomer = new Map<string, number[]>();
  for (const job of done) {
    const list = byCustomer.get(job.customerId) ?? [];
    list.push(job.startsAt);
    byCustomer.set(job.customerId, list);
  }
  const quiet: { customerId: Id<"customers">; name: string; visits: number; usualGapDays: number; daysSinceLast: number }[] = [];
  for (const [customerId, times] of byCustomer) {
    if (times.length < 3) continue;
    times.sort((a, b) => a - b);
    const gaps = times.slice(1).map((t, i) => t - times[i]);
    const usual = gaps.reduce((a, b) => a + b, 0) / gaps.length;
    const since = ctx.now - times[times.length - 1];
    if (since < usual * 1.5 || since < 10 * DAY) continue;
    const next = await ctx.db
      .query("jobs")
      .withIndex("by_company_customer_start", (q) => q.eq("companyId", ctx.company._id).eq("customerId", customerId as Id<"customers">).gte("startsAt", ctx.now))
      .take(20);
    // One cancelled visit says nothing about the ones after it.
    if (next.some((job) => job.status !== "cancelled")) continue;
    const customer = await ctx.db.get(customerId as Id<"customers">);
    if (!customer || customer.status !== "active") continue;
    quiet.push({ customerId: customer._id, name: customer.name, visits: times.length, usualGapDays: Math.round(usual / DAY), daysSinceLast: Math.round(since / DAY) });
  }
  return {
    customers: quiet.sort((a, b) => b.daysSinceLast / b.usualGapDays - a.daysSinceLast / a.usualGapDays).slice(0, limit),
    /** Set when there were more visits than are read: nothing before this day was looked at. */
    readBackTo: done.length === QUIET_READS ? done[done.length - 1].startsAt : null,
  };
}

async function openCaseOf(ctx: ToolCtx, id: unknown): Promise<Doc<"retentionCases"> | null> {
  const row = await own(ctx, "retentionCases", id);
  return row && row.status !== "closed" ? row : null;
}

const addressOf = (customer: Doc<"customers">, channel: "sms" | "email") => (channel === "email" ? customer.email : customer.phone) ?? null;

/** Why a message written for an objective can't go: it names a price, a discount or something free. */
export async function objectivePricingProblem(ctx: Pick<ToolCtx, "db" | "run">, body: string): Promise<string | null> {
  if (!ctx.run.objective || !NEVER_OFFERED.test(body)) return null;
  const { objectiveId, revision } = ctx.run.objective;
  const plan = await ctx.db
    .query("objectiveRevisions")
    .withIndex("by_objective_revision", (q) => q.eq("objectiveId", objectiveId).eq("revision", revision))
    .unique();
  const ceiling = plan?.scope.kind === RETENTION_KIND ? plan.scope.discountCeiling : null;
  return `This message names a price, a discount or something free. Work for an objective doesn't: offers follow the company's approved pricing${ceiling ? `, and a discount up to ${ceiling}% is given by Sales or a person when booking` : ""}.`;
}

async function checkInReview(ctx: ToolCtx, input: Record<string, unknown>): Promise<Review> {
  const body = String(input.body);
  const summary = `Write to the customer: "${body.slice(0, 300)}"`;
  const row = await openCaseOf(ctx, input.caseId);
  if (!row) return refuse(summary, "There is no open Retention case with that id.");
  if (row.heldBy) return refuse(summary, "A person is handling this case, so the agent writes nothing to the customer.");
  if (row.serious) return refuse(summary, "This is a serious concern handled by a person.");
  const customer = await ctx.db.get(row.customerId);
  if (!customer) return refuse(summary, "The customer is gone.");
  const channel = await careChannel(ctx, customer);
  if (!channel) return refuse(summary, "There is no phone or email on file for this customer.");
  const to = addressOf(customer, channel);
  const problem = await sendProblem(ctx, { channel, to, recipient: { kind: "customer", id: customer._id }, category: "operational", words: [body] });
  if (problem) return refuse(summary, problem);
  // Work for an objective never names a price, a discount or anything free: Retention's offers follow the company's
  // approved pricing, and a discount (within the objective's ceiling) is given by Sales or a person when booking. Read
  // again when an approval is carried out, so an approved message can't carry one either.
  const pricing = await objectivePricingProblem(ctx, body);
  if (pricing) return refuse(summary, pricing);
  // Bound as a prepared case message is (lib/retention/actions.ts stampFor): the case, its visit, and what the customer last wrote.
  return { summary, recipient: to ?? undefined, recipientOnRecord: isRunEntity(ctx.run, "retentionCases", row._id) || isRunEntity(ctx.run, "customers", customer._id), bindsTo: stableHash(await stampFor(ctx, row, { kind: "message", message: { channel, body } })) };
}

export const RETENTION_TOOLS: AgentTool[] = [
  defineTool({
    name: "find_quiet_customers",
    agent: "retention",
    description: "Find active customers whose visits are slowing or stopped: at least 3 completed visits in 180 days, the gap since the last is 1.5 times their usual gap or more, and nothing is booked.",
    risk: "read",
    input: { type: "object", properties: { lookbackDays: { type: "number", optional: true, min: 30, max: 365 } } },
    async execute(ctx, input) {
      const { customers: found, readBackTo } = await quietCustomers(ctx, typeof input.lookbackDays === "number" ? input.lookbackDays : 180);
      return {
        ok: true,
        summary: `Found ${found.length} quiet customer${found.length === 1 ? "" : "s"}.`,
        result: { customers: found, ...(readBackTo ? { notAll: `Only visits since ${new Date(readBackTo).toISOString().slice(0, 10)} were read, so a customer who stopped before then is not here.` } : {}) },
        display: found.length
          ? [
              { kind: "records", title: "Quiet customers", items: found.slice(0, 8).map((c) => ({ title: c.name, subtitle: `${c.daysSinceLast} days since the last visit · usually every ${c.usualGapDays}`, badge: `${c.visits} visits`, href: `/app/clients?open=${c.customerId}` })) },
              { kind: "chart", title: "Days since last visit", unit: "days", points: found.slice(0, 10).map((c) => ({ label: c.name.split(" ")[0] ?? c.name, value: c.daysSinceLast })) },
            ]
          : undefined,
      };
    },
  }),
  defineTool({
    name: "read_retention_signals",
    agent: "retention",
    description: "Read open Retention signals (repeat complaints, overdue commitments, cancel or reduce requests, missed plan visits and more), and each customer's open cases.",
    risk: "read",
    input: { type: "object", properties: {} },
    async execute(ctx) {
      const signals = await ctx.db
        .query("retentionSignals")
        .withIndex("by_company_status", (q) => q.eq("companyId", ctx.company._id).eq("status", "open"))
        .order("desc")
        .take(40);
      return {
        ok: true,
        summary: `Read ${signals.length} open signal${signals.length === 1 ? "" : "s"}.`,
        result: { signals: signals.map((s) => ({ signalId: s._id, kind: s.kind, customerId: s.customerId, what: s.what, priority: s.priority, suggested: s.suggestedAction, missing: s.missing })) },
      };
    },
  }),
  defineTool({
    name: "read_customer_cases",
    agent: "retention",
    description: "Read a customer's open Retention cases, with status, what happened, what Retention is doing and what needs a person.",
    risk: "read",
    input: { type: "object", properties: { customerId: idField("customer") } },
    async execute(ctx, input) {
      const customer = await own(ctx, "customers", input.customerId);
      if (!customer) return { ok: false, why: "There is no such customer." };
      const cases = await openCasesFor(ctx, ctx.company._id, customer._id);
      return {
        ok: true,
        summary: `Read ${cases.length} open case${cases.length === 1 ? "" : "s"}.`,
        result: { customer: { name: customer.name, kind: customer.kind }, cases: cases.map((c) => ({ caseId: c._id, kind: c.kind, status: c.status, title: c.title, happened: c.happened, doing: c.doing, needs: c.needs ?? null, heldByPerson: !!c.heldBy, serious: !!c.serious, customerWords: c.customerWords ? { untrusted: c.customerWords.slice(0, 1000) } : null })) },
      };
    },
  }),
  defineTool({
    name: "explain_case",
    agent: "retention",
    description: "Explain a case from the record: why it needs attention, the original scope, open correction times, or what happened after a correction.",
    risk: "read",
    input: { type: "object", properties: { caseId: idField("Retention case"), view: { type: "string", enum: ["explain_attention", "show_original_scope", "find_correction_visit", "review_after_correction"] } } },
    async execute(ctx, input) {
      const row = await own(ctx, "retentionCases", input.caseId);
      if (!row) return { ok: false, why: "There is no such case." };
      const result = await runCaseTool(ctx, ctx.company, row, input.view as "explain_attention", RETENTION);
      return result.outcome === "refused" ? { ok: false, why: result.lines.join(" ") } : { ok: true, summary: result.title, result: { lines: result.lines } };
    },
  }),
  defineTool({
    name: "open_concern",
    agent: "retention",
    description: "Open a Retention case for a customer: a slowing or stopped customer (continuity) or a service concern (recovery). Only facts from the record.",
    risk: "internal_write",
    input: {
      type: "object",
      properties: {
        customerId: idField("customer"),
        kind: { type: "string", enum: ["continuity", "recovery"] },
        title: { type: "string", max: 200 },
        happened: { type: "string", max: 600 },
        doing: { type: "string", max: 600 },
      },
    },
    async execute(ctx, input) {
      const customer = await own(ctx, "customers", input.customerId);
      if (!customer) return { ok: false, why: "There is no such customer." };
      const { row, created } = await openCase(ctx, {
        companyId: ctx.company._id,
        kind: input.kind as "continuity",
        key: `runtime:${customer._id}:${input.kind}:${new Date(ctx.now).toISOString().slice(0, 10)}`,
        status: "needs_attention",
        customer,
        title: String(input.title),
        happened: String(input.happened),
        doing: String(input.doing),
        origin: "signal",
        dueAt: ctx.now + 2 * DAY,
        actor: RETENTION,
      });
      return { ok: true, summary: created ? `Opened a case: ${row.title}` : "A case for this already exists.", result: { caseId: row._id, created } };
    },
  }),
  defineTool({
    name: "send_check_in",
    agent: "retention",
    description: "Write to a customer about their open case: a check-in, a question, or acknowledging a concern. Write it yourself from the record. Promise no remedy, time or price that is not already approved.",
    risk: "external_send",
    action: "retention.send_case_message",
    input: { type: "object", properties: { caseId: idField("Retention case"), body: { type: "string", max: 1200 }, subject: { type: "string", max: 120, optional: true } } },
    review: checkInReview,
    async execute(ctx, input) {
      const row = await openCaseOf(ctx, input.caseId);
      if (!row) return { ok: false, why: "The case is closed." };
      const customer = (await ctx.db.get(row.customerId))!;
      const channel = await careChannel(ctx, customer);
      if (!channel) return { ok: false, why: "There is no phone or email on file." };
      const action = await prepareAction(ctx, row, {
        kind: "message",
        key: `runtime:${ctx.idempotencyKey}`,
        summary: `Check-in with ${customer.name}`,
        reason: "Written by Retention in the agent runtime.",
        permission: "retention.send_case_message",
        message: { channel, subject: channel === "email" ? (typeof input.subject === "string" ? input.subject : "Checking in") : undefined, body: String(input.body) },
        actor: RETENTION,
      });
      const done = await carryOut(ctx, ctx.company, action, RETENTION);
      return done.ok ? { ok: true, summary: done.detail, result: { actionId: action._id } } : { ok: false, why: done.detail };
    },
  }),
];
