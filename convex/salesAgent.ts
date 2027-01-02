/**
 * One run of the Sales agent, in separate steps so a crash between any two is recoverable and
 * nothing is done twice:
 *
 *   begin    (a mutation) takes a queued run, checks Sales is not paused and no person holds the
 *            conversation, and gathers what the reader needs. If an AI reader is connected, it opens
 *            the credit execution for this one reading.
 *   read     (the action) holds the credits, then has the reader read the customer's message. Without
 *            a verified hold, or if the reader fails, the company's rules read it and nothing is charged.
 *   apply    (a mutation) checks the reading against the message, then works the opportunity forward
 *            through the bounded tools (convex/lib/sales/agent.ts). Everything it writes is one
 *            transaction. With the rules reader it also routes what it prepared.
 *   word     (the action) lets the AI reader reword what was prepared.
 *   finish   (a mutation) keeps a rewording only if it adds nothing the draft did not say, routes each
 *            draft by the Owner's permission as it is at that moment, and settles the credits.
 *
 * Nothing leaves the building except through the outbox (convex/messaging.ts). A run never calls a
 * provider itself, so a provider timeout is never mistaken for a failed send.
 */
import { noSpend, paidAi } from "./lib/aiBudget/paid";
import { agentMayAct } from "./lib/billing/access";
import { v } from "convex/values";

import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import { internalAction, internalMutation, type MutationCtx } from "./_generated/server";
import { refreshForWork } from "./highlevelSync";
import { finishExecution, openRetry } from "./lib/billing/executions";
import { reserveExecution } from "./lib/billing/reserve";
import { recordEvent } from "./lib/events";
import { routeAction } from "./lib/sales/actions";
import { advance, wantsWork } from "./lib/sales/agent";
import { openFollowUps, stopFollowUps } from "./lib/sales/agentFollowUps";
import { leaningOf, saidBefore } from "./lib/clients/leaning";
import { currentQuote, isOpen, load, setNext, SYSTEM, unansweredMessage, view, type Opp } from "./lib/sales/agentOpportunity";
import { salesHold } from "./lib/quo/route";
import { expireDue } from "./lib/sales/agentQuotes";
import { readingValidator, type RunStep } from "./lib/sales/agentSchema";
import { kindOfService, requirementsFor, type Requirement } from "./lib/sales/facts";
import { checked, readByRule, type ReadInput } from "./lib/sales/interpret";
import { salesModel, type WordingInput } from "./lib/sales/model";
import { enqueueRun, reminderComing, stillWriting, wholeText } from "./lib/sales/runs";
import { salesSettings } from "./lib/sales/settings";
import { acceptWording } from "./lib/sales/words";
import { agentNames, agentSender } from "./lib/messaging/sender";
import { publishedCatalog } from "./lib/services/store";
import { recordMeter } from "./agentUsage";
import { usageMeter } from "./lib/ai/meter";
import { agentConsult, workContext } from "./lib/knowledge/use";
import { writeQuoteReminder } from "./workflowWriting";
import { workflowHeld } from "./lib/dispatch/coverRule";
import { followUpOwnedBy } from "./lib/workflows/ownership";

const MINUTE = 60_000;
const MAX_ATTEMPTS = 3;
const STUCK_AFTER = 5 * MINUTE;

const note = (tool: string, outcome: RunStep["outcome"], summary: string): RunStep => ({ tool, outcome, summary: summary.slice(0, 400), at: Date.now() });

async function end(ctx: MutationCtx, run: Doc<"salesRuns">, status: "done" | "failed" | "skipped", result: string, steps: RunStep[] = []) {
  await ctx.db.patch(run._id, { status, result: result.slice(0, 500), steps: [...run.steps, ...steps].slice(-16), finishedAt: Date.now() });
}

/** Every question any service of this kind might ask, so a first message's details are not lost before the service is known. */
function requirementsAcross(catalog: Awaited<ReturnType<typeof publishedCatalog>>, opportunity: Opp): Requirement[] {
  const kind = opportunity.agent.kind;
  const chosen = catalog.find((row) => row.service.key === opportunity.serviceKey);
  if (chosen) return requirementsFor(chosen.version.spec, kind);
  const out = new Map<string, Requirement>();
  for (const row of catalog.filter((item) => kindOfService(item.version.spec) === kind)) for (const requirement of requirementsFor(row.version.spec, kind)) if (!out.has(requirement.key)) out.set(requirement.key, requirement);
  if (out.size === 0) for (const requirement of requirementsFor(null, kind)) out.set(requirement.key, requirement);
  return [...out.values()];
}

export const begin = internalMutation({
  args: { runId: v.id("salesRuns"), messageId: v.optional(v.id("salesMessages")) },
  handler: async (ctx, args) => {
    const run = await ctx.db.get(args.runId);
    if (!run || run.status !== "queued") return null;
    const row = await ctx.db.get(run.opportunityId);
    const opportunity = row ? view(row) : null;
    const company = await ctx.db.get(run.companyId);
    if (!opportunity || !company) {
      await end(ctx, run, "skipped", "The opportunity no longer exists.");
      return null;
    }
    // Paused: nothing is read, written or sent. The work is picked up when Sales is resumed.
    if (company.pausedAgents.includes("sales")) {
      await end(ctx, run, "skipped", "Sales is paused, so it did nothing. This is picked up when Sales is resumed.");
      await ctx.db.patch(run._id, { heldForPause: true });
      return null;
    }
    // Not on the plan, or the plan ended: the inquiry and its messages stay on file, and a person answers them.
    const may = await agentMayAct(ctx, company, "sales");
    const live = isOpen(opportunity.agent.stage) || opportunity.agent.stage === "deferred";
    if (!may.ok) {
      await end(ctx, run, "skipped", `${may.words} The inquiry is kept on file; Sales took no steps.`);
      if (live) await setNext(ctx, opportunity, { what: "Sales isn't working on this because it isn't part of your current plan. Answer this inquiry yourself, or upgrade to Operate.", by: "owner", dueAt: Date.now() + 4 * 60 * MINUTE });
      return null;
    }
    if (opportunity.agent.takeover) {
      await end(ctx, run, "skipped", "A person is handling this conversation, so the agent did nothing.");
      return null;
    }
    // Someone has the text conversation (the Inbox, or their own phone). Nothing is read or written, and the lead is
    // never left without anyone: what is next is that person's, on the opportunity's one task.
    const hold = await salesHold(ctx, opportunity);
    if (hold) {
      await end(ctx, run, "skipped", `${hold} Sales did nothing.`);
      if (live && (run.trigger === "reply" || run.trigger === "inquiry")) {
        const name = (await ctx.db.get(opportunity.customerId))?.name ?? "The customer";
        await setNext(ctx, opportunity, { what: `${name} wrote, and a person has this text conversation, so Sales isn't answering. Reply to them, or return the conversation to the agents in the Inbox.`, by: "owner", dueAt: Date.now() + 4 * 60 * MINUTE });
      }
      return null;
    }
    if (!live) {
      await end(ctx, run, "skipped", "The opportunity is closed.");
      return null;
    }
    const message = args.messageId ? await ctx.db.get(args.messageId) : null;
    if (message && (await stillWriting(ctx, message))) {
      await end(ctx, run, "skipped", "They were still writing. Read together with their next text.");
      await ctx.db.patch(run._id, { readWithNext: true });
      return null;
    }
    await ctx.db.patch(run._id, { status: "running", startedAt: Date.now(), attempt: run.attempt + 1 });
    const words = message ? await wholeText(ctx, message) : "";
    const customer = await ctx.db.get(opportunity.customerId);
    const settings = salesSettings(company);
    let read: ReadInput | null = null;
    if (message && message.companyId === company._id && message.direction === "in" && message.author.kind === "customer") {
      const latest = opportunity.agent.asked.reduce((max, row) => Math.max(max, row.at), 0);
      const open = opportunity.agent.asked.filter((row) => row.at === latest && !row.key.startsWith("booking:"));
      const held = await currentQuote(ctx, opportunity);
      const before = customer && salesModel().name !== "rules" && leaningOf(words) ? (await saidBefore(ctx, customer, { text: words, at: message.at }, "sales")).lines.map((line) => ({ from: line.from, text: line.text })) : [];
      read = { ...(before.length ? { before } : {}), text: words, requirements: requirementsAcross(await publishedCatalog(ctx, company._id), opportunity), lastAsked: open.length === 1 ? open[0].key : null, askedRooms: open.length === 2 && open.every((row) => row.key === "bedrooms" || row.key === "bathrooms"), quoteOut: opportunity.agent.stage === "quote_sent" || (opportunity.agent.stage === "deferred" && held?.status === "sent" && held.expiresAt > Date.now()), now: message.at };
    }
    // An AI reading is one billable unit. It is opened here and held in the action; without a hold, the rules read.
    let executionId: Id<"aiExecutions"> | null = null;
    let billingNote: string | null = null;
    if (read && salesModel().name !== "rules") {
      const opened = await openRetry(ctx, { company, key: `sales-read:${run._id}`, agent: "sales", task: "sales_message_reading", units: 1, autonomous: true, origin: "automatic", source: { table: "salesOpportunities", id: opportunity._id }, link: { label: "Sales", path: `/app/agents/sales/pipeline?open=${opportunity._id}` } });
      if (opened.ok && !opened.done) executionId = opened.executionId;
      else if (!opened.ok) billingNote = opened.message;
      if (executionId) await ctx.db.patch(run._id, { executionId });
    }
    // Company knowledge for the reply, only what may be said to a customer and applies to this customer, property
    // and service. Used when a model words the reply; its words still pass the same checks as the templates' facts.
    let knowledge: string | null = null;
    if (read && salesModel().name !== "rules") {
      const context = await workContext(ctx, company._id, { customerId: opportunity.customerId, propertyId: opportunity.propertyId ?? null, serviceKeys: opportunity.serviceKey ? [opportunity.serviceKey] : [] });
      const found = await agentConsult(ctx, { companyId: company._id, agent: "sales", audience: "external", query: read.text, context, purpose: "Reply to an inquiry", recordGap: false, record: { table: "salesOpportunities", id: opportunity._id, label: customer?.name ?? "Inquiry" } });
      knowledge = found.passages.length ? found.block : null;
    }
    return {
      read,
      executionId,
      billingNote,
      wording: { tone: settings.voice.tone, channel: opportunity.agent.channel, companyName: await agentSender(ctx, company), approvedAnswers: settings.answers.map((row) => ({ question: row.question, answer: row.answer })), knowledge, customerMessage: message?.direction === "in" && message.author.kind === "customer" ? words : null, customerName: customer?.name ?? "" },
    };
  },
});

const writingValidator = v.object({
  written: v.optional(v.object({ line: v.optional(v.string()), body: v.optional(v.string()) })),
  note: v.optional(v.string()),
  executionId: v.optional(v.id("aiExecutions")),
  charged: v.optional(v.boolean()),
});

export const apply = internalMutation({
  args: { runId: v.id("salesRuns"), reading: v.optional(readingValidator), messageId: v.optional(v.id("salesMessages")), followUpId: v.optional(v.id("salesFollowUps")), route: v.boolean(), notes: v.array(v.string()), reader: v.string(), writing: v.optional(writingValidator) },
  handler: async (ctx, args) => {
    const run = await ctx.db.get(args.runId);
    if (!run || run.status !== "running") return null;
    const company = await ctx.db.get(run.companyId);
    if (!company) return null;
    const message = args.messageId ? await ctx.db.get(args.messageId) : null;
    const output = await advance(ctx, company, run.opportunityId, { trigger: run.trigger, runId: run._id, reading: args.reading, messageRef: message?._id, messageText: message?.direction === "in" ? await wholeText(ctx, message) : undefined, messageAt: message?.at, followUpId: args.followUpId, route: args.route, written: args.writing?.written, writingNote: args.writing?.note });
    // AI's words for a reminder are charged only when the reminder was prepared with them, in this same transaction.
    if (args.writing?.executionId) await finishExecution(ctx, args.writing.executionId, args.writing.charged && output.usedWritten ? { completedUnits: 1 } : { ended: "failed" });
    const steps = [...args.notes.map((text) => note("read_opportunity", "read", text)), ...output.steps];
    await ctx.db.patch(run._id, { reader: args.reader });
    const fresh = (await ctx.db.get(run._id))!;
    if (args.route || output.drafts.length === 0) {
      await end(ctx, fresh, "done", output.result, steps);
      return { drafts: [] };
    }
    await ctx.db.patch(run._id, { steps: [...fresh.steps, ...steps].slice(-16), result: output.result.slice(0, 500) });
    const drafts: { actionId: Id<"salesActions">; draft: string; channel: "sms" | "email" }[] = [];
    for (const actionId of output.drafts) {
      const action = await ctx.db.get(actionId);
      if (action?.body && action.channel) drafts.push({ actionId, draft: action.body, channel: action.channel });
    }
    return { drafts };
  },
});

export const finish = internalMutation({
  args: { runId: v.id("salesRuns"), wording: v.array(v.object({ actionId: v.id("salesActions"), text: v.union(v.string(), v.null()) })), reader: v.string(), read: v.boolean() },
  handler: async (ctx, args) => {
    const run = await ctx.db.get(args.runId);
    if (!run) return null;
    const company = await ctx.db.get(run.companyId);
    const steps: RunStep[] = [];
    if (run.status === "running" && company) {
      const names = await agentNames(ctx, company);
      for (const row of args.wording) {
        const action = await ctx.db.get(row.actionId);
        if (!action || action.runId !== run._id || action.status !== "prepared" || !action.body || !action.channel) continue;
        const accepted = acceptWording(action.body, row.text, action.channel, names);
        if (accepted) await ctx.db.patch(action._id, { body: accepted, writtenBy: args.reader, updatedAt: Date.now() });
        else if (row.text) steps.push(note("send_message", "refused", "The AI's rewording added, dropped or introduced something the draft did not, so the company's own wording was kept."));
        const opportunity = await load(ctx, action.opportunityId).catch(() => null);
        if (opportunity) {
          const routed = await routeAction(ctx, company, opportunity, (await ctx.db.get(action._id))!);
          steps.push(note("send_message", routed === "sent" ? "done" : routed === "failed" || routed === "not_allowed" ? "refused" : "proposed", `${routed === "sent" ? "Sent" : routed === "awaiting_approval" ? "Waiting for your approval" : routed === "batched" ? "In your first review batch" : routed === "held" ? "Held: Sales isn't sending this by itself" : routed === "not_allowed" ? "Not sent: switched off for Sales" : "Could not be sent"}: ${action.summary}`));
        }
      }
      await end(ctx, (await ctx.db.get(run._id))!, "done", run.result ?? "Done.", steps);
    }
    // Charged only when the AI reader actually read the message. Anything else releases the hold.
    if (run.executionId) await finishExecution(ctx, run.executionId, args.read ? { completedUnits: 1 } : { ended: "failed" });
    return null;
  },
});

/** A run that could not finish. It is tried again a few times; after that the opportunity goes to a person, in plain words. */
export const failed = internalMutation({
  args: { runId: v.id("salesRuns"), messageId: v.optional(v.id("salesMessages")), followUpId: v.optional(v.id("salesFollowUps")) },
  handler: async (ctx, args) => {
    const run = await ctx.db.get(args.runId);
    if (!run || run.status === "done" || run.status === "skipped") return null;
    if (run.executionId) await finishExecution(ctx, run.executionId, { ended: "failed" });
    if (run.attempt < MAX_ATTEMPTS) {
      await ctx.db.patch(run._id, { status: "queued", executionId: undefined, steps: [...run.steps, note("read_opportunity", "refused", "This attempt did not finish. Sales is trying again.")].slice(-16) });
      await ctx.scheduler.runAfter(run.attempt * 30_000, internal.salesAgent.run, { runId: run._id, messageId: args.messageId, followUpId: args.followUpId });
      return null;
    }
    await end(ctx, run, "failed", "Sales could not finish working on this after three tries. Nothing was sent. You can have Sales try again, or handle it yourself.");
    const opportunity = await load(ctx, run.opportunityId).catch(() => null);
    if (opportunity && (isOpen(opportunity.agent.stage) || opportunity.agent.stage === "deferred")) await setNext(ctx, opportunity, { what: "The agent could not finish working on this. Have it try again, or handle it yourself.", by: "owner", dueAt: Date.now() + 60 * MINUTE });
    await recordEvent(ctx, { companyId: run.companyId, type: "opportunity.run_failed", actor: SYSTEM, subject: { table: "salesOpportunities", id: run.opportunityId } });
    return null;
  },
});

export const run = internalAction({
  args: { runId: v.id("salesRuns"), messageId: v.optional(v.id("salesMessages")), followUpId: v.optional(v.id("salesFollowUps")) },
  handler: async (ctx, args) => {
    try {
      // While HighLevel's history is still loading, this customer's own conversation is read first.
      if (args.messageId) await refreshForWork(ctx, { salesRunId: args.runId });
      const started = await ctx.runMutation(internal.salesAgent.begin, { runId: args.runId, messageId: args.messageId });
      if (!started) return null;
      const notes: string[] = [];
      const meter = usageMeter(started.executionId ? paidAi(ctx, { payer: { executionId: started.executionId }, agent: "sales", what: "sales.inquiry_read" }) : noSpend);
      let model = salesModel(undefined, meter);
      // The AI reader is used only with credits verified as held for this reading.
      if (model.name !== "rules") {
        const held = started.executionId ? await reserveExecution(ctx, started.executionId) : null;
        if (!held?.ok) {
          const why = held && !held.ok ? held.message : (started.billingNote ?? null);
          if (started.read && why) notes.push(`Read by the company's rules instead of AI: ${why}`);
          model = salesModel("rules");
        }
      }
      let read = false;
      let reading = undefined;
      if (started.read) {
        try {
          reading = checked(await model.read(started.read), started.read);
          read = model.name !== "rules" && reading.reader !== "rules";
        } catch {
          reading = checked(readByRule(started.read), started.read);
          notes.push("The AI reader did not answer, so the company's rules read the message.");
        }
      }
      const useAi = model.name !== "rules" && read;
      // A due quote reminder whose published wording has AI write part of it: written now, checked by code, and used
      // when the reminder is prepared. Without usable words it goes without them, and says why.
      const writing = args.followUpId && !started.read ? await writeQuoteReminder(ctx, args.followUpId) : null;
      const applied = await ctx.runMutation(internal.salesAgent.apply, { runId: args.runId, reading, messageId: args.messageId, followUpId: args.followUpId, route: !useAi, notes, reader: useAi ? model.name : "rules", ...(writing ? { writing } : {}) });
      const wording: { actionId: Id<"salesActions">; text: string | null }[] = [];
      for (const draft of applied?.drafts ?? []) {
        let text: string | null = null;
        try {
          const input: WordingInput = { draft: draft.draft, customerMessage: started.wording.customerMessage, tone: started.wording.tone, channel: draft.channel, companyName: started.wording.companyName, approvedAnswers: started.wording.approvedAnswers, knowledge: started.wording.knowledge };
          text = await model.word(input);
        } catch {
          text = null;
        }
        wording.push({ actionId: draft.actionId, text });
      }
      await recordMeter(ctx, meter, { agent: "sales", task: "sales.inquiry_read", executionId: started.executionId ?? undefined });
      await ctx.runMutation(internal.salesAgent.finish, { runId: args.runId, wording, reader: model.name, read });
    } catch (error) {
      if (process.env.SALES_DEBUG) console.error("sales run failed", error);
      // The reason is never shown raw. The run is retried, and after that a person is told in plain words.
      await ctx.runMutation(internal.salesAgent.failed, { runId: args.runId, messageId: args.messageId, followUpId: args.followUpId });
    }
    return null;
  },
});

/**
 * Run on a schedule. It finds what a missed trigger would otherwise leave stuck: a run that started and
 * never finished, an opportunity whose next step is the agent's and overdue (after a pause, for example),
 * a quote past its last day, a reminder whose timer was lost. Expired booking holds are the booking
 * engine's sweep (convex/bookings.ts).
 */
export const sweep = internalMutation({
  args: {},
  handler: async (ctx) => {
    const now = Date.now();
    let touched = 0;
    const stuck = await ctx.db
      .query("salesRuns")
      .withIndex("by_status_started", (q) => q.eq("status", "running").lt("startedAt", now - STUCK_AFTER))
      .take(50);
    for (const run of stuck) {
      // With what it was started for: tried again without the message, Sales answered without having read it.
      await ctx.scheduler.runAfter(0, internal.salesAgent.failed, { runId: run._id, messageId: run.messageId, followUpId: run.followUpId });
      touched += 1;
    }
    for (const quote of await expireDue(ctx, now)) {
      const opportunity = quote.opportunityId ? await load(ctx, quote.opportunityId).catch(() => null) : null;
      if (!opportunity || !opportunity.intake || opportunity.agent.stage !== "quote_sent" || opportunity.quoteId !== quote._id) continue;
      await stopFollowUps(ctx, opportunity, "The quote expired.", SYSTEM);
      await setNext(ctx, opportunity, { what: "The quote expired without an answer. Have the agent send a fresh quote, defer it, or close it.", by: "owner", dueAt: now + 24 * 60 * MINUTE });
      touched += 1;
    }
    await ctx.scheduler.runAfter(0, internal.salesAgent.dueReminders, { asOf: now });
    for (const stage of ["new", "qualifying", "quoting"] as const) {
      const rows = await ctx.db
        .query("salesOpportunities")
        .withIndex("by_stage_updated", (q) => q.eq("stage", stage))
        .order("desc")
        .take(200);
      for (const row of rows) {
        const opportunity = view(row);
        // What Sales owes by a time is found by that time (`pickUp`); this is for one with no next step at all.
        if (!opportunity || opportunity.agent.next || !wantsWork(opportunity, now)) continue;
        if (await pickBackUp(ctx, opportunity, now)) touched += 1;
      }
    }
    await ctx.scheduler.runAfter(0, internal.salesAgent.pickUp, { asOf: now });
    return touched;
  },
});

/**
 * Reminders whose moment passed without their timer, a page at a time. One on hold, or whose run already met a person
 * holding the texts, stays planned and in the list for as long as that lasts: a bounded read stopped at the first of them.
 */
export const dueReminders = internalMutation({
  args: { asOf: v.number(), cursor: v.optional(v.string()) },
  handler: async (ctx, args): Promise<null> => {
    const page = await ctx.db
      .query("salesFollowUps")
      .withIndex("by_status_due", (q) => q.eq("status", "scheduled").lt("dueAt", args.asOf - 2 * MINUTE))
      .paginate({ cursor: args.cursor ?? null, numItems: 100 });
    for (const followUp of page.page) {
      // Nothing to start while Sales is paused or its workflow is on hold: the first run after that finds it here.
      const company = await ctx.db.get(followUp.companyId);
      if (!company || company.pausedAgents.includes("sales") || (followUpOwnedBy(company, followUp) && workflowHeld(company, "sales.quote_follow_up"))) continue;
      if (await reminderComing(ctx, followUp)) await ctx.scheduler.runAfter(0, internal.salesFollowUps.due, { followUpId: followUp._id });
    }
    if (!page.isDone) await ctx.scheduler.runAfter(0, internal.salesAgent.dueReminders, { asOf: args.asOf, cursor: page.continueCursor });
    return null;
  },
});

/** Starts Sales on an opportunity again. One pick-up per opportunity per revision per hour, so a sweep that finds nothing new starts nothing. */
async function pickBackUp(ctx: MutationCtx, opportunity: Opp, now: number): Promise<boolean> {
  const company = await ctx.db.get(opportunity.companyId);
  if (!company || company.pausedAgents.includes("sales")) return false;
  // A message that arrived while Sales was paused, or before a run failed, is still unanswered: read it.
  const unanswered = await unansweredMessage(ctx, opportunity);
  const key = `resume:${opportunity._id}:${opportunity.agent.revision}:${Math.floor(now / (60 * MINUTE))}`;
  return (await enqueueRun(ctx, opportunity, unanswered ? { trigger: "reply", key, messageId: unanswered._id } : { trigger: "resume", key })) !== null;
}

/** Deferred, overdue, and no reminder of it is coming any more. */
async function lostCheckIn(ctx: MutationCtx, opportunity: Opp): Promise<boolean> {
  if (opportunity.agent.stage !== "deferred" || !opportunity.intake || opportunity.agent.takeover) return false;
  for (const row of await openFollowUps(ctx, opportunity)) if (await reminderComing(ctx, row)) return false;
  return true;
}

/**
 * Every opportunity whose next step is the agent's and overdue, a page at a time: read by when it was due, so one
 * waiting since a pause is reached however many others moved after it. A deferred one is here when its check-in was
 * lost, never while it is still coming.
 */
export const pickUp = internalMutation({
  args: { asOf: v.number(), cursor: v.optional(v.string()) },
  handler: async (ctx, args) => {
    const page = await ctx.db
      .query("salesOpportunities")
      .withIndex("by_next_due", (q) => q.eq("nextBy", "sales").lte("nextActionAt", args.asOf))
      .paginate({ cursor: args.cursor ?? null, numItems: 100 });
    for (const row of page.page) {
      const opportunity = view(row);
      if (!opportunity) continue;
      if (wantsWork(opportunity, args.asOf) || (await lostCheckIn(ctx, opportunity))) await pickBackUp(ctx, opportunity, args.asOf);
    }
    if (!page.isDone) await ctx.scheduler.runAfter(0, internal.salesAgent.pickUp, { asOf: args.asOf, cursor: page.continueCursor });
    return null;
  },
});
