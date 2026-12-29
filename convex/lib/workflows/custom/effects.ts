/**
 * What a step's action does, live. Each one hands the work to the writer its agent already uses, with a key naming
 * this one operation, so asking twice does it once. The writers keep their own rules: whether a message may go to this
 * person now is the outbox's and the sending policy's answer, never this file's.
 *
 * The words are composed here from the record's own details (`wordsFor`), and are what an approval shows and what goes.
 */
import type { Doc, Id } from "../../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../../_generated/server";
import { enqueueAgentRun } from "../../../agents/runtime/runs";
import { arrivalSpoken } from "../../dispatch/sms";
import { signedAs } from "../../messaging/smsVoice";
import { coverJob } from "../../dispatch/workflow";
import { handOff } from "../../dispatch/handoffs";
import type { Actor } from "../../events";
import { knownFirstName } from "../../greeting";
import { agentName, agentSender } from "../../messaging/sender";
import { handOff as handToSales } from "../../prospector/handoff";
import { liveApplicantLink } from "../../recruiter/links";
import { queueApplicantMessage } from "../../recruiter/outbox";
import { recruiterSettings } from "../../recruiter/settings";
import { designedFollowUpEmail, partsFor } from "../../recruiter/words";
import { voiceOf } from "../../sales/actions";
import { KIND_OF_SEGMENT, view, type Opp } from "../../sales/agentOpportunity";
import { ensurePublicId, quoteService, quoteTotal } from "../../sales/agentQuotes";
import { channelFor, queueSalesMessage } from "../../sales/outbox";
import { closer, designedQuoteReminder, shortDate, type Voice } from "../../sales/words";
import type { Agent, HandoffQueue } from "../../statuses";
import { openTask } from "../../taskState";
import { clock, dayName } from "../../time";
import { cleanDesign, compose, LINK, MESSAGE_SPECS, type MergeValues, type MessageKind } from "../messageDesign";
import type { WriteInput, WritingAgent } from "../messageWriter";
import { AGENT_LABELS, RECORD_TYPES, type ActionDef, type RecordKind } from "./catalog";
import { answersSoFar } from "./agentStep";
import type { Loaded } from "./records";
import { operationKey } from "./runs";
import type { StepOf } from "./types";
import { queueClientUpdate } from "./clientMessage";
import { WIN_BACK } from "../../launch/programs";

type Ctx = QueryCtx | MutationCtx;
const HOUR = 3_600_000;
const DAY = 24 * HOUR;

export type Words = NonNullable<NonNullable<Doc<"customWorkflowRuns">["pending"]>["words"]>;
export type AiPart = { line?: string | null; body?: string | null };

/** The permission a person's answer is routed under, when the step itself has none (a question, a task). */
export const RECORD_PERMISSION: Record<RecordKind, string> = {
  application: "recruiter.follow_up",
  quote: "sales.follow_up",
  proposal: "sales.follow_up",
  inquiry: "sales.follow_up",
  visit: "dispatch.request_acceptance",
  cover: "dispatch.run_backup_coverage",
  client: "retention.request_feedback",
  client_request: "care.send_update",
  prospect: "prospector.hand_off",
};

/** Whether AI writes part of this step's message, and which part. */
export function aiPart(step: StepOf<"action">): "line" | "body" | null {
  const mode = cleanDesign(step.message).mode;
  return mode === "personalize" ? "line" : mode === "instructions" ? "body" : null;
}

/** Which way a customer message goes: the owner's choice, or the one the conversation already uses. */
function salesChannel(step: StepOf<"action">, loaded: Loaded, opportunity: Opp | null): "email" | "sms" {
  const chosen = step.inputs?.channel;
  if (chosen === "email" || chosen === "sms") return chosen;
  return opportunity?.agent.channel ?? (loaded.customer ? channelFor(loaded.customer) : "email");
}

/** The details a message's fields are filled from, from the records as they are now. */
async function valuesFor(ctx: Ctx, company: Doc<"companies">, kind: MessageKind, loaded: Loaded): Promise<MergeValues> {
  const values: MergeValues = { "{first_name}": knownFirstName(loaded.customer?.name), "{company}": await agentSender(ctx, company), "{sender}": signedAs(await agentSender(ctx, company), await agentName(ctx, company)) };
  if (kind === "proposal_reminder") {
    const proposal = await ctx.db.get(loaded.id as Id<"proposals">);
    values["{proposal}"] = proposal?.title ?? null;
    values["{valid_until}"] = proposal?.expiresAt ? shortDate(proposal.expiresAt, company.timezone) : null;
  }
  if (kind === "inquiry_follow_up") {
    const row = loaded.opportunity;
    const service = row?.serviceKey ? await ctx.db.query("services").withIndex("by_company_key", (q) => q.eq("companyId", company._id).eq("key", row.serviceKey!)).first() : null;
    values["{service}"] = service?.name ?? null;
  }
  if (loaded.job) {
    values["{service}"] = loaded.job.serviceType;
    values["{visit_day}"] = dayName(loaded.job.startsAt, company.timezone);
    values["{visit_time}"] = clock(loaded.job.startsAt, company.timezone);
    values["{arrival}"] = arrivalSpoken(loaded.job, company.timezone);
  }
  return values;
}

/** The details of a record a message may state, as they are now: only the ones that come from the record itself. */
async function detailsFor(ctx: Ctx, company: Doc<"companies">, kind: MessageKind, loaded: Loaded): Promise<Map<string, string>> {
  const values = await valuesFor(ctx, company, kind, loaded);
  if (kind === "quote_reminder") {
    const quote = await ctx.db.get(loaded.id as Id<"salesQuotes">);
    if (quote) Object.assign(values, { "{service}": quoteService(quote), "{valid_until}": shortDate(quote.expiresAt, company.timezone) });
  }
  const out = new Map<string, string>();
  for (const field of MESSAGE_SPECS[kind].fields) if (field.protected && values[field.token]?.trim()) out.set(field.token, values[field.token]!.trim());
  return out;
}

const says = (words: Words, detail: string | undefined) => detail !== undefined && (words.body.includes(detail) || Boolean(words.subject?.includes(detail)));

/** Which of the record's details these words state. Kept with them, so they can be checked again before they go. */
export async function statedIn(ctx: Ctx, company: Doc<"companies">, action: ActionDef, loaded: Loaded, words: Words): Promise<string[]> {
  if (!action.message) return [];
  return [...(await detailsFor(ctx, company, action.message.kind, loaded))].filter(([, detail]) => says(words, detail)).map(([token]) => token);
}

/** Whether the words still say what the record says: a visit moved since they were written, and its old time is no longer true. */
export async function stillTrue(ctx: Ctx, company: Doc<"companies">, action: ActionDef, loaded: Loaded, words: Words | undefined, states: readonly string[] | undefined): Promise<boolean> {
  if (!words || !states?.length || !action.message) return true;
  const now = await detailsFor(ctx, company, action.message.kind, loaded);
  return states.every((token) => says(words, now.get(token)));
}

/** The exact words of a step's message for this record now, or why there can't be any. */
export async function wordsFor(ctx: Ctx, company: Doc<"companies">, step: StepOf<"action">, action: ActionDef, loaded: Loaded, written: AiPart | null): Promise<{ words: Words } | { problem: string }> {
  const kind = action.message!.kind;
  const part = aiPart(step);
  const byAi = Boolean(part && (written?.line || written?.body));
  if (kind === "application_reminder") {
    const application = loaded.application!;
    const applicant = await ctx.db.get(application.applicantId);
    const need = application.needId ? await ctx.db.get(application.needId) : null;
    if (!applicant || !need) return { problem: "The application isn't matched to a role." };
    const email = designedFollowUpEmail(partsFor(company, recruiterSettings(company).fromName, applicant, need.title), cleanDesign(step.message), written ?? undefined);
    return { words: { subject: email.subject, body: email.body, channel: "email", byAi } };
  }
  const opportunity = loaded.opportunity ? view(loaded.opportunity) : null;
  if (kind === "quote_reminder") {
    const quote = await ctx.db.get(loaded.id as Id<"salesQuotes">);
    if (!quote || !opportunity || !loaded.customer) return { problem: "The quote isn't in a Sales conversation, so there is nobody to write to." };
    const channel = salesChannel(step, loaded, opportunity);
    const voice: Voice = { ...(await voiceOf(ctx, company, opportunity)), channel };
    const one = designedQuoteReminder(loaded.customer.name, voice, { service: quoteService(quote), totalCents: quoteTotal(quote), validUntil: shortDate(quote.expiresAt, company.timezone) }, step.message, written ?? undefined);
    return { words: { subject: one.subject, body: one.body, channel, byAi } };
  }
  if (!loaded.customer) return { problem: "There is no client on this record to write to." };
  const spec = MESSAGE_SPECS[kind];
  const one = compose(step.message, spec, await valuesFor(ctx, company, kind, loaded), written ?? undefined);
  if (kind === "client_update" || kind === "client_check_in") return { words: { subject: one.subject, body: one.body, byAi } };
  const channel = kind === "proposal_reminder" ? "email" : salesChannel(step, loaded, opportunity);
  const voice: Voice = opportunity ? { ...(await voiceOf(ctx, company, opportunity)), channel } : { company: await agentSender(ctx, company), assistant: await agentName(ctx, company), tone: "warm", signature: null, firstContact: false, channel };
  return { words: { subject: one.subject, body: `${one.body}${closer(voice)}`, channel, byAi } };
}

/**
 * What AI is given to write this step's message: approved facts and the owner's own words. Never a price, a link, an
 * address or anything the recipient wrote.
 */
export async function writingFor(ctx: Ctx, company: Doc<"companies">, step: StepOf<"action">, action: ActionDef, loaded: Loaded): Promise<{ agent: WritingAgent; input: WriteInput; approved: string } | null> {
  const part = aiPart(step);
  if (!part || !action.message) return null;
  const design = cleanDesign(step.message);
  const kind = action.message.kind;
  const facts: string[] = [];
  let channel: "email" | "sms" = "email";
  if (kind === "application_reminder") {
    const need = loaded.application?.needId ? await ctx.db.get(loaded.application.needId) : null;
    if (!need) return null;
    facts.push(`Role: ${need.title}`);
    if (need.location) facts.push(`Location: ${need.location}`);
    if (need.responsibilities) facts.push(`What the work is: ${need.responsibilities.slice(0, 600)}`);
    facts.push(loaded.application?.formStartedAt ? "Where they are: they started the application form and have not submitted it." : "Where they are: they have not opened the application form yet.");
  } else {
    const opportunity = loaded.opportunity ? view(loaded.opportunity) : null;
    if (kind === "quote_reminder") {
      const quote = await ctx.db.get(loaded.id as Id<"salesQuotes">);
      if (quote) facts.push(`Service: ${quoteService(quote)}`);
      facts.push("Where they are: they have the quote and haven't answered it yet.");
    }
    if (kind === "proposal_reminder") facts.push(loaded.facts.viewed === true ? "Where they are: they opened the proposal and haven't answered it yet." : "Where they are: they have the proposal and haven't answered it yet.");
    if (kind === "inquiry_follow_up") facts.push("Where they are: they asked about cleaning and haven't answered our last message.");
    if (loaded.job) facts.push(`Service: ${loaded.job.serviceType}`);
    if (opportunity) facts.push(`Kind of work: ${KIND_OF_SEGMENT[loaded.opportunity!.segment].replace(/_/g, " ")}`);
    const wanted = step.inputs?.channel;
    channel = kind === "proposal_reminder" ? "email" : wanted === "sms" || wanted === "best" ? "sms" : kind === "client_update" || kind === "client_check_in" ? "email" : salesChannel(step, loaded, opportunity);
  }
  const input: WriteInput = { kind, part, company: kind === "application_reminder" ? company.name : await agentSender(ctx, company), channel, facts, template: part === "line" ? `${design.body}` : null, instructions: design.instructions ?? null };
  const agent: WritingAgent = action.agent === "recruiter" ? "recruiter" : action.agent === "customer-care" || action.agent === "retention" ? action.agent : "sales";
  return { agent, input, approved: [facts.join("\n"), design.instructions, design.body, design.subject].filter(Boolean).join("\n") };
}

// ── Doing it ───────────────────────────────────────────────────────────────────────────────────────

export type Effect =
  | { kind: "done"; words: string; taskId?: Id<"tasks">; agentRunId?: Id<"agentRuns"> }
  /** An agent works on it and the step waits for the end of that work (agentStep.ts). `own`: this step started it. */
  | { kind: "agent"; words: string; agentRunId: Id<"agentRuns">; own: boolean }
  /** In the outbox. What became of it comes back as the message's own events. */
  | { kind: "message"; message: Doc<"messages"> }
  | { kind: "failed"; words: string };

export type Doer = { company: Doc<"companies">; workflow: Doc<"customWorkflows">; run: Doc<"customWorkflowRuns">; loaded: Loaded; opKey: string; now: number };

const text = (value: unknown) => (typeof value === "string" ? value.trim() : "");
const hours = (value: unknown, preset: number) => (typeof value === "number" && value > 0 ? value : preset);

/** Opens the one task this step gives a person. */
export async function taskFor(ctx: MutationCtx, d: Doer, input: { title: string; note: string; dueAt: number; agent: Agent; actor: Actor; question?: boolean }): Promise<Id<"tasks">> {
  const key = operationKey(d.run._id, d.opKey);
  const live = await ctx.db.query("tasks").withIndex("by_company_key", (q) => q.eq("companyId", d.company._id).eq("key", key)).first();
  if (live) return live._id;
  const taskId = await openTask(ctx, {
    companyId: d.company._id,
    agent: input.agent,
    title: input.title.slice(0, 200),
    nextAction: input.note.slice(0, 500) || input.title.slice(0, 500),
    dueAt: input.dueAt,
    completionCondition: "The person who took it says it is done.",
    ...(d.loaded.about ? { about: d.loaded.about as never } : {}),
    key,
    actor: input.actor,
  });
  await ctx.db.patch(taskId, { trigger: `Your workflow “${d.workflow.name}”, for ${d.loaded.label}`.slice(0, 500), withPersonSince: d.now });
  return taskId;
}

export async function carryOut(ctx: MutationCtx, d: Doer, step: StepOf<"action">, action: ActionDef, words: Words | null, actor: Actor): Promise<Effect> {
  const { company, run, loaded, now } = d;
  const dedupeKey = operationKey(run._id, d.opKey);
  const agent = (action.agent ?? run.agent) as Agent;

  switch (action.key) {
    case "recruiter.email_application_reminder": {
      const application = loaded.application!;
      const applicant = await ctx.db.get(application.applicantId);
      if (!applicant || !words) return { kind: "failed", words: "The applicant's record is gone." };
      const link = await liveApplicantLink(ctx, application, "apply");
      if (!link) return { kind: "failed", words: "The application link has expired or was revoked." };
      return { kind: "message", message: await queueApplicantMessage(ctx, { company, application, applicant, purpose: "application_follow_up", channel: "email", subject: words.subject, body: words.body, link, dedupeKey, actor, workflowRunId: run._id }) };
    }
    case "sales.send_quote_follow_up": {
      const quote = await ctx.db.get(loaded.id as Id<"salesQuotes">);
      const opportunity = loaded.opportunity ? view(loaded.opportunity) : null;
      if (!quote || !opportunity || !loaded.customer || !words) return { kind: "failed", words: "The quote isn't in a Sales conversation, so there is nobody to write to." };
      const open = words.body.includes(LINK) ? await ensurePublicId(ctx, quote) : quote;
      return { kind: "message", message: await queueSalesMessage(ctx, { company, customer: loaded.customer, opportunity, purpose: "sales_follow_up", channel: words.channel ?? "email", subject: words.subject, body: words.body, links: words.body.includes(LINK) ? [{ placeholder: LINK, kind: "quote", id: open._id }] : [], dedupeKey, actor, workflowRunId: run._id }) };
    }
    case "sales.send_proposal_follow_up": {
      if (!loaded.customer || !words) return { kind: "failed", words: "There is no client on this proposal to write to." };
      const opportunity = loaded.opportunity ? view(loaded.opportunity) : null;
      return { kind: "message", message: await queueSalesMessage(ctx, { company, customer: loaded.customer, opportunity, purpose: "sales_follow_up", channel: "email", subject: words.subject, body: words.body, links: words.body.includes(LINK) ? [{ placeholder: LINK, kind: "proposal", id: loaded.id }] : [], dedupeKey, actor, workflowRunId: run._id }) };
    }
    case "sales.send_inquiry_follow_up": {
      const opportunity = loaded.opportunity ? view(loaded.opportunity) : null;
      if (!loaded.customer || !opportunity || !words) return { kind: "failed", words: "There is no contact on this inquiry to write to." };
      return { kind: "message", message: await queueSalesMessage(ctx, { company, customer: loaded.customer, opportunity, purpose: "sales_follow_up", channel: words.channel ?? opportunity.agent.channel, subject: words.subject, body: words.body, links: [], dedupeKey, actor, workflowRunId: run._id }) };
    }
    case "care.message_client":
    case "retention.check_in": {
      if (!loaded.customer || !words) return { kind: "failed", words: "There is no client on this record to write to." };
      if (loaded.customer.conversationHeld) return { kind: "failed", words: "A person is handling this client's conversation, so nothing was sent." };
      const channel = step.inputs?.channel;
      const job = loaded.job;
      // Words that name an upcoming visit's day or time stop being true if it moves while they wait for morning.
      const named = job && job.status === "scheduled" && job.startsAt > now && [dayName(job.startsAt, company.timezone), clock(job.startsAt, company.timezone)].some((part) => words.body.includes(part));
      return {
        kind: "message",
        message: await queueClientUpdate(ctx, {
          company,
          customer: loaded.customer,
          agent: action.key === "care.message_client" ? "customer-care" : "retention",
          channel: channel === "email" || channel === "sms" ? channel : "best",
          subject: words.subject ?? "",
          body: words.body,
          ...(job ? { jobId: job._id, about: { table: "jobs", id: job._id, label: `${job.serviceType}, ${dayName(job.startsAt, company.timezone)}` } } : {}),
          ...(named ? { visitAt: job.startsAt } : {}),
          dedupeKey,
          workflowRunId: run._id,
          marketing: action.key === "retention.check_in" && (await ctx.db.get(run.workflowId))?.templateKey === WIN_BACK,
        }),
      };
    }
    case "dispatch.find_cover": {
      const request = await ctx.db.get(loaded.id as Id<"coverageRequests">);
      if (!request) return { kind: "failed", words: "The cover request is gone." };
      if (request.status === "filled" || request.status === "cancelled") return { kind: "done", words: request.status === "filled" ? "Someone had already accepted it." : "It no longer needs cover." };
      // The step's own numbers stay with this place, as a published callout rule's do (lib/dispatch/coverRule.ts).
      const offerMinutes = Number(step.inputs?.offer_minutes ?? 10);
      const maxAttempts = Number(step.inputs?.max_attempts ?? 5);
      await ctx.db.patch(request._id, { rule: { revision: run.revision, offerMinutes, maxAttempts, careUpdate: false }, workflowSearch: true });
      const state = await coverJob(ctx, request.jobId);
      if (state === "paused" || state === "off" || state === "with_person") return { kind: "failed", words: state === "with_person" ? "A person has this visit, so Dispatch asked nobody." : "Dispatch isn't able to ask cleaners right now." };
      return { kind: "done", words: state === "covered" ? "The visit is covered." : state === "no_candidate" ? "Dispatch found nobody it could ask." : `Dispatch started asking cleaners, up to ${maxAttempts}, with ${offerMinutes} minutes each.` };
    }
    case "prospector.hand_to_sales": {
      const org = await ctx.db.get(loaded.id as Id<"prospectorOrganizations">);
      if (!org) return { kind: "failed", words: "The account is gone." };
      if (org.owner === "sales") return { kind: "done", words: "Sales already has it." };
      const sequence = await ctx.db.query("prospectorSequences").withIndex("by_organization", (q) => q.eq("organizationId", org._id)).order("desc").first();
      if (!sequence) return { kind: "failed", words: "Prospector has no conversation with this business to hand over." };
      const opportunityId = await handToSales(ctx, { sequence, why: `Your workflow “${d.workflow.name}” hands interested businesses to Sales.`, actor, now });
      return opportunityId ? { kind: "done", words: "Handed to Sales with everything Prospector learned." } : { kind: "done", words: "Sales already has it." };
    }
    case "team.open_task": {
      const taskId = await taskFor(ctx, d, { title: text(step.inputs?.title) || "Look at this record", note: text(step.inputs?.note), dueAt: now + hours(step.inputs?.due_hours, 24) * HOUR, agent, actor });
      return { kind: "done", words: `Opened a task: ${text(step.inputs?.title) || "Look at this record"}`, taskId };
    }
    case "team.hand_off": {
      const queue = text(step.inputs?.queue) as HandoffQueue;
      const task = await handOff(ctx, {
        companyId: company._id,
        to: queue,
        key: dedupeKey,
        title: `${loaded.label}: from your workflow “${d.workflow.name}”`,
        question: text(step.inputs?.note) || `Decide what to do about this ${RECORD_TYPES[loaded.kind].label.toLowerCase()}.`,
        trigger: `Your workflow “${d.workflow.name}” reached “${step.title ?? action.label}”.`,
        completionCondition: "The department has decided and carried it out, or said why not.",
        escalation: "If nobody answers in time, it stays at the top of the queue as overdue.",
        dueAt: now + hours(step.inputs?.due_hours, 24) * HOUR,
        ...(loaded.about ? { about: loaded.about as never } : {}),
        actor,
      });
      return { kind: "done", words: `Handed over: ${task.title}`, taskId: task._id };
    }
    case "team.ask_agent": {
      const to = text(step.inputs?.agent) as Agent;
      const waits = step.inputs?.then === "wait";
      const earlier = await answersSoFar(ctx, run);
      const started = await enqueueAgentRun(ctx, {
        companyId: company._id,
        agent: to,
        trigger: { kind: "event", name: "workflow.step" },
        entityKey: loaded.about ? `${loaded.about.table}:${loaded.about.id}` : `${loaded.kind}:${loaded.id}`,
        dedupKey: dedupeKey,
        ...(earlier.length ? { untrusted: earlier } : {}),
        goal: `The company's workflow “${d.workflow.name}” asks you to work on this ${RECORD_TYPES[loaded.kind].label.toLowerCase()}: ${loaded.label} (${loaded.about ? `${loaded.about.table}:${loaded.about.id}` : loaded.id}).\n\nWhat the owner wrote for this step:\n${text(step.inputs?.note)}\n\nWork within your own permissions. Don't change a price, move money or decide anything about hiring.`,
      });
      if (started && waits) return { kind: "agent", words: `${AGENT_LABELS[to]} is working on it.`, agentRunId: started.runId, own: started.outcome === "started" };
      if (started) return { kind: "done", words: `${AGENT_LABELS[to]} was asked to work on it.`, agentRunId: started.runId };
      // The step was to wait for the work, so it can't count as done. Its own rule for a failure decides, and that puts it to a person.
      if (waits && step.onFailure === "person") return { kind: "failed", words: `${AGENT_LABELS[to]} can't take work right now.` };
      // The agent can't take work right now. The request isn't lost: a person gets it.
      const taskId = await taskFor(ctx, d, { title: `${AGENT_LABELS[to]} can't take this now: ${loaded.label}`, note: text(step.inputs?.note), dueAt: now + DAY, agent: to, actor });
      const words = `${AGENT_LABELS[to]} can't take work right now, so a person has a task for it.`;
      return waits ? { kind: "failed", words } : { kind: "done", words, taskId };
    }
    default:
      return { kind: "failed", words: `“${action.label}” isn't something Selestial can do.` };
  }
}
