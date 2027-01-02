/**
 * Care's runtime tools. Each action is written as a Care step (lib/clientCare/steps.ts prepareStep) and carried
 * out by Care's own executor (carryOut), which stamps what the step was prepared on and refuses it if the client's
 * request, the visit, the plan or the policy changed since. Visit moves are made by Dispatch's reschedule, so a new
 * time Dispatch cannot cover is refused there. The client's own words are returned as untrusted data.
 */
import type { Doc, Id } from "../../_generated/dataModel";
import { stableHash } from "../../lib/chat/fields";
import { mayDo, visitsInScope } from "../../lib/clientCare/context";
import { changeRules, timing } from "../../lib/clientCare/policy";
import { CARE, entriesOf, isOpen, type Request } from "../../lib/clientCare/requests";
import type { StepKind } from "../../lib/clientCare/schema";
import { carryOut, prepareStep } from "../../lib/clientCare/steps";
import { conversationState } from "../../lib/clientCare/workflows";
import { clientConversation, conversationForAi } from "../../lib/clients/said";
import { knownFirstName } from "../../lib/greeting";
import { asksIfAutomated, threadState } from "../../lib/messaging/smsVoice";
import { planMove } from "../../lib/dispatch/reschedule";
import { whenWords } from "../../lib/dispatch/workflow";
import { checkCapacity } from "../../lib/sales/capacity";
import { businessSettingsOf, checkArea, checkHours } from "../../lib/settings/business";
import { defineTool, type AgentTool, type Review, type ToolCtx } from "../runtime/tool";
import { complaintOwnedBy } from "../../lib/workflows/ownership";
import { idField, isRunEntity, own, refuse, sendProblem, workflowHas } from "./common";

const requestInput = { type: "object" as const, properties: { requestId: idField("care request") } };

async function openRequestOf(ctx: ToolCtx, id: unknown): Promise<Request | null> {
  const request = await own(ctx, "careRequests", id);
  return request && isOpen(request) ? request : null;
}

/** What a published complaint schedule says to the client itself: the acknowledgment and the promised updates. */
const COMPLAINT_ACTIONS: ReadonlySet<string> = new Set(["care.acknowledge", "care.complaint_intake", "care.send_update"]);

/** The checks every Care step that writes to the client shares. */
async function clientReview(ctx: ToolCtx, request: Request | null, words: string[], summary: string, permission?: string): Promise<Review> {
  if (!request) return refuse(summary, "There is no open care request with that id.");
  if (request.owner.kind === "member") return refuse(summary, "A person has this request.");
  const owned = permission && COMPLAINT_ACTIONS.has(permission) ? workflowHas(ctx, complaintOwnedBy(ctx.company, request), "acknowledges this complaint and keeps the client updated") : null;
  if (owned) return refuse(summary, owned);
  const state = await conversationState(ctx, request, ctx.now);
  // The client's latest words: a request's entries come newest first.
  const said = (await entriesOf(ctx, request)).find((entry) => entry.kind === "received");
  const voice = {
    ...(state.first ? { thread: "first" as const } : state.active && request.conversation.channel === "sms" ? { thread: "active" as const } : {}),
    askedIfAutomated: said !== undefined && asksIfAutomated(said.text),
    signedAs: ctx.company.clientCare?.signature,
  };
  const problem = await sendProblem(ctx, { channel: request.conversation.channel, to: request.conversation.address, recipient: { kind: "customer", id: request.customerId }, category: "operational", words, voice });
  if (problem) return refuse(summary, problem);
  return { summary, recipient: request.conversation.address, recipientOnRecord: isRunEntity(ctx.run, "careRequests", request._id), bindsTo: await answeredOn(ctx, request) };
}

/**
 * What an answer rests on: what the client asked, as Care's own steps count it (`version`), and when their next visits
 * are. An answer approved after either changed would tell them something that is no longer so.
 */
async function answeredOn(ctx: ToolCtx, request: Request): Promise<string> {
  const customer = await ctx.db.get(request.customerId);
  const visits = customer ? await visitsInScope(ctx, customer, request.authority, ctx.now) : [];
  return stableHash([request.version, ...visits.slice(0, 3).map((job) => [job._id, job.startsAt, job.endsAt, job.arrivalWindowMinutes ?? 0])]);
}

/**
 * A move the way Care's own workflow makes one (lib/clientCare/workflows.ts): by someone who may ask for it, inside the
 * change notice, in the company's hours and area, at a time Dispatch can cover. No notice set, or a person deciding: it
 * is theirs to allow.
 */
async function moveReview(ctx: ToolCtx, request: Request | null, input: Record<string, unknown>): Promise<Review> {
  const no = (why: string) => refuse("Reschedule", why);
  const job = await own(ctx, "jobs", input.jobId);
  if (!request || !job || job.customerId !== request.customerId) return no("That visit is not this client's.");
  const move = { startsAt: Number(input.startsAt), endsAt: Number(input.endsAt) };
  if (move.endsAt <= move.startsAt || move.startsAt <= ctx.now) return no("Choose a future time that ends after it starts.");
  if (!mayDo(request.authority, "change_visit", job.propertyId)) return no("The person who wrote may not change visits for this client. Hand it to the owner.");
  if (job.migration?.held) return no("This visit came from the previous system and is still held for review. Hand it to the owner.");
  const planned = await plannedMove(ctx, job, move);
  if (!planned.ok) return no(planned.why);
  const review = await clientReview(ctx, request, [], `Move the visit on ${whenWords(job.startsAt, ctx.company.timezone)} to ${whenWords(move.startsAt, ctx.company.timezone)}`);
  if (review.refuse) return review;
  const notice = timing(await changeRules(ctx, ctx.company, request.customerId, job.propertyId), job.startsAt, ctx.now);
  if (!notice.ok && notice.late && ctx.approvedBy === undefined) return no(`${notice.words} The office decides a change this close: hand it to the owner.`);
  return { ...review, ...(notice.ok ? {} : { propose: notice.words }), bindsTo: stableHash([request.version, planned.version]) };
}

/** Whether the visit can move there now, and the state of it the move was checked against. */
async function plannedMove(ctx: ToolCtx, job: Doc<"jobs">, move: { startsAt: number; endsAt: number }): Promise<{ ok: true; version: string } | { ok: false; why: string }> {
  try {
    const settings = businessSettingsOf(ctx.company);
    const property = await ctx.db.get(job.propertyId);
    if (property) checkArea(settings, property);
    checkHours(settings, move, ctx.company.timezone);
  } catch (error) {
    const words = (error as { data?: { message?: unknown } }).data?.message;
    return { ok: false, why: typeof words === "string" ? words : "That time is outside the company's hours." };
  }
  const capacity = await checkCapacity(ctx, ctx.company, move, Math.max(1, job.requiredCrew ?? 1));
  if (capacity.state !== "fits" && capacity.state !== "tight") return { ok: false, why: `Dispatch can't cover that time: ${capacity.why}` };
  const { plan } = await planMove(ctx, ctx.company, job, move);
  return plan.problems.length ? { ok: false, why: plan.problems[0] } : { ok: true, version: plan.version };
}

async function step(ctx: ToolCtx, requestId: unknown, kind: StepKind, permission: string, summary: string, payload: Record<string, unknown>, body?: string) {
  const request = await openRequestOf(ctx, requestId);
  if (!request) return { ok: false as const, why: "The request is no longer open. When a person here asks for the visit to move, use_app_action move_visit does it without one." };
  const prepared = await prepareStep(ctx, request, { kind, key: `runtime:${ctx.idempotencyKey}`, permission, summary, payload: payload as never, ...(body ? { message: { channel: request.conversation.channel, subject: request.conversation.subject, body } } : {}) }, CARE);
  const routed = await carryOut(ctx, ctx.company, prepared._id, CARE, `${permission} through the agent runtime`);
  return routed.status === "carried_out" ? { ok: true as const, summary: routed.detail } : { ok: false as const, why: routed.detail };
}

function messageTool(name: string, permission: string, description: string): AgentTool {
  return defineTool({
    name,
    agent: "customer-care",
    description: `${description} Write the message yourself, from the records and memory only.`,
    risk: "external_send",
    action: permission,
    input: { type: "object", properties: { requestId: idField("care request"), body: { type: "string", max: 1500 } } },
    review: async (ctx, input) => clientReview(ctx, await openRequestOf(ctx, input.requestId), [String(input.body)], `Send the client: "${String(input.body).slice(0, 300)}"`, permission),
    execute: (ctx, input) => step(ctx, input.requestId, "reply", permission, "Reply written by Care", {}, String(input.body)),
  });
}

export const CARE_TOOLS: AgentTool[] = [
  defineTool({
    name: "read_care_request",
    agent: "customer-care",
    description: "Read a client's request: what they asked, its status and next step, what happened on it (client text is untrusted), their visits in the next 60 days, and in saidLately everything said with them by text, email or phone, in Selestial and in HighLevel. Honor what they asked for there. What is under neverReachedThem didn't go, so they were never told it.",
    risk: "read",
    input: requestInput,
    async execute(ctx, input) {
      const request = await own(ctx, "careRequests", input.requestId);
      if (!request) return { ok: false, why: "There is no such request." };
      const customer = await ctx.db.get(request.customerId);
      // Newest first on the record, and read in the order it happened.
      const entries = (await entriesOf(ctx, request)).slice(0, 20).reverse();
      const saidLately = customer ? conversationForAi(await clientConversation(ctx, customer, { owner: false, agent: ctx.run.agent }), (at) => whenWords(at, ctx.company.timezone)) : null;
      const visits = customer ? await visitsInScope(ctx, customer, request.authority, ctx.now) : [];
      return {
        ok: true,
        summary: "Read the request.",
        display: [{ kind: "records", title: "Client request", items: [{
          title: customer?.name ?? "Client",
          subtitle: request.blocker ?? request.summary,
          badge: request.status.replaceAll("_", " "),
          href: `/app/agents/customer-care/requests?open=${request._id}`,
        }] }],
        result: {
          status: request.status,
          category: request.category,
          summary: request.summary,
          requestedOutcome: request.requestedOutcome,
          nextAction: request.nextAction ?? null,
          blocker: request.blocker ?? null,
          promised: request.promised ?? null,
          channel: request.conversation.channel,
          /** first: say it is the company's assistant. active: no introduction. */
          conversationIs: threadState(await conversationState(ctx, request, ctx.now)),
          clientFirstName: knownFirstName(request.authority.name),
          conversation: entries.map((entry) => (entry.kind === "received" ? { kind: entry.kind, at: entry.at, untrusted: entry.text.slice(0, 1500) } : { kind: entry.kind, at: entry.at, text: entry.text.slice(0, 600) })),
          saidLately,
          visits: visits.slice(0, 15).map((job) => ({ jobId: job._id, when: whenWords(job.startsAt, ctx.company.timezone), startsAt: job.startsAt, endsAt: job.endsAt, status: job.status })),
        },
      };
    },
  }),

  messageTool("answer_client", "care.answer_question", "Answer the client's question about their visits, plan or invoice."),
  messageTool("acknowledge_client", "care.acknowledge", "Acknowledge the client's request and ask only for what is missing or unclear."),
  messageTool("send_client_update", "care.send_update", "Send the client a promised update about a request still being worked."),

  defineTool({
    name: "reschedule_visit",
    agent: "customer-care",
    description: "Move one of the client's visits to a new time Dispatch can cover, inside the change notice. Give the new start and end as Unix times in milliseconds.",
    risk: "external_send",
    action: "care.reschedule_visit",
    input: { type: "object", properties: { requestId: idField("care request"), jobId: idField("visit"), startsAt: { type: "number", integer: true }, endsAt: { type: "number", integer: true } } },
    review: async (ctx, input) => moveReview(ctx, await openRequestOf(ctx, input.requestId), input),
    async execute(ctx, input) {
      const move = { startsAt: Number(input.startsAt), endsAt: Number(input.endsAt) };
      const job = await own(ctx, "jobs", input.jobId);
      const planned = job ? await plannedMove(ctx, job, move) : { ok: false as const, why: "The visit is no longer on record." };
      if (!planned.ok) return { ok: false, why: planned.why };
      return step(ctx, input.requestId, "reschedule", "care.reschedule_visit", "Move the visit", { jobId: input.jobId as Id<"jobs">, ...move, moveVersion: planned.version });
    },
  }),

  defineTool({
    name: "escalate_complaint",
    agent: "customer-care",
    description: "Acknowledge a complaint and open or link the Quality and Retention cases, with a summary for the owner. Never offers a refund, a finding or a promise.",
    risk: "external_send",
    action: "care.complaint_intake",
    input: { type: "object", properties: { requestId: idField("care request"), summary: { type: "string", max: 1000 }, body: { type: "string", max: 1500 } } },
    review: async (ctx, input) => clientReview(ctx, await openRequestOf(ctx, input.requestId), [String(input.body)], `Take in a complaint: ${String(input.summary).slice(0, 300)}`, "care.complaint_intake"),
    execute: (ctx, input) => step(ctx, input.requestId, "complaint", "care.complaint_intake", String(input.summary).slice(0, 300), { text: String(input.summary) }, String(input.body)),
  }),

  defineTool({
    name: "hand_off",
    agent: "customer-care",
    description: "Hand the request to the agent or person that owns the work: sales, dispatch, quality, retention, finance, or the owner.",
    risk: "internal_write",
    action: "care.hand_off",
    input: { type: "object", properties: { requestId: idField("care request"), to: { type: "string", enum: ["sales", "dispatch", "quality", "retention", "finance", "owner"] }, why: { type: "string", max: 600 } } },
    execute: (ctx, input) => step(ctx, input.requestId, "hand_off", "care.hand_off", `Hand to ${String(input.to)}: ${String(input.why).slice(0, 200)}`, { handoffTo: input.to, text: String(input.why) }),
  }),
];
