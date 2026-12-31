/**
 * The permission gate. Every tool call an agent makes passes through here, in one transaction with its
 * execution, and nothing else in the runtime can execute a tool. In order:
 *
 *   1. Lane: the tool belongs to this run's agent (or is a shared internal tool).
 *   2. Stop: global kill switch, company kill switch, agent paused, runtime off for the agent, shared work called off.
 *   2b. Ceiling: a run answering another agent's question only looks things up and replies, and what the person said not
 *      to do ("don't contact them, don't book") is refused, whatever tool it is tried with (collab/restrictions.ts).
 *   3. Input: checked against the tool's own schema, whatever the model was told, with each record id on its own.
 *   4. Once: a call already carried out under the same idempotency key answers with its first result.
 *   5. Authority: the owner's level for the tool's catalog action (lib/authority.ts): person-only, unknown,
 *      unavailable or paused actions are refused; Off is refused and logged.
 *   6. Review: the tool reads the records again and checks what the model chose. It may refuse, or hold for approval.
 *   7. Holds: money over the per-action or per-day limit, a send to someone who is not on the record, and the
 *      daily send cap all hold the call for a person (or refuse it, for the cap).
 *   8. Level: propose creates an approval and pauses the run; execute_and_report executes and posts to the
 *      activity feed; execute executes and logs.
 *
 * Reads run without a level. Internal writes without a catalog action (memory) run and are logged.
 */
import type { Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx } from "../../_generated/server";
import { requestApproval } from "../../lib/approvalQueue";
import { authorityFor } from "../../lib/authority";
import { grantFor } from "../../lib/controls/grants";
import { check, InputError } from "../../lib/chat/fields";
import { fitJson, roomFor } from "../../lib/chat/fit";
import { innerCall } from "./stepWords";
import { recordEvent } from "../../lib/events";
import { actionDef, type Level } from "../../lib/permissionCatalog";
import { aboveCeiling, collabStop } from "../collab/guard";
import { collaborationOff, collaborationOn } from "../collab/settings";
import { bareIds } from "../tools/common";
import { redact, redactText } from "./redact";
import { lentCall, toolFor, USE_AGENT_TOOL } from "./registry";
import type { Decision } from "./schema";
import type { Agent } from "../../lib/statuses";
import { personStopReason } from "./person";
import { bumpUsage, dayOf, forPerson, settingsOf, stopReason } from "./settings";
import { objectiveStopReason } from "../../lib/objectives/guard";
import { authorizesFor, MAX_TOOL_IMAGES, type AgentTool, type Display, type Executed, type Review, type ToolCtx } from "./tool";

const HOUR = 60 * 60_000;
/** How long a proposal waits for a decision. Urgent ones are for work happening soon. */
const DECIDE_WITHIN_MS = 24 * HOUR;
const URGENT_DECIDE_WITHIN_MS = 2 * HOUR;

export type CallAnswer = { content: string; isError: boolean; approvalId?: Id<"approvals">; images?: string[] };

export type StepFields = {
  tool: string;
  callId: string;
  action?: string;
  risk?: AgentTool["risk"];
  decision: Decision;
  level?: string;
  why?: string;
  input?: unknown;
  output?: unknown;
  frozenInput?: string;
  bindsTo?: string;
  idempotencyKey?: string;
  approvalId?: Id<"approvals">;
  amountCents?: number;
  display?: Display[];
  toolAgent?: Agent;
  recipientKey?: string;
};

/** What a step shows on screen, redacted like the rest of the log. Too large to keep whole: not kept. */
function displayJson(display: Display[]): string | undefined {
  const json = redactText(JSON.stringify(display.slice(0, 6)));
  return json.length <= 24_000 ? json : undefined;
}

/** Appends one step to the run's log and returns its id. */
export async function logStep(ctx: MutationCtx, run: Doc<"agentRuns">, fields: StepFields & { kind?: "tool" | "note" }): Promise<Id<"agentRunSteps">> {
  const fresh = (await ctx.db.get(run._id))!;
  const index = fresh.steps;
  await ctx.db.patch(run._id, { steps: index + 1, heartbeatAt: Date.now() });
  return ctx.db.insert("agentRunSteps", {
    companyId: run.companyId,
    runId: run._id,
    agent: run.agent,
    index,
    kind: fields.kind ?? "tool",
    tool: fields.tool,
    callId: fields.callId,
    action: fields.action,
    risk: fields.risk,
    decision: fields.decision,
    level: fields.level,
    why: fields.why,
    input: fields.input === undefined ? undefined : redact(fields.input),
    output: fields.output === undefined ? undefined : redact(fields.output),
    frozenInput: fields.frozenInput,
    ...(fields.bindsTo ? { bindsTo: fields.bindsTo.slice(0, 200) } : {}),
    ...(fields.toolAgent ? { toolAgent: fields.toolAgent } : {}),
    ...(fields.recipientKey ? { recipientKey: fields.recipientKey } : {}),
    idempotencyKey: fields.idempotencyKey,
    approvalId: fields.approvalId,
    amountCents: fields.amountCents,
    ...(fields.display?.length ? { display: displayJson(fields.display) } : {}),
    at: Date.now(),
  });
}

function answer(body: Record<string, unknown>, isError = false, approvalId?: Id<"approvals">, images?: Id<"_storage">[], room?: number): CallAnswer {
  return { content: fitJson(body, room), isError, ...(approvalId ? { approvalId } : {}), ...(images?.length ? { images: images.slice(0, MAX_TOOL_IMAGES) } : {}) };
}


/** The result without what is only for the screen, so the log keeps the result once. */
function outputOf(done: Executed): unknown {
  if (!done.ok) return done;
  const { display: _display, images: _images, ...rest } = done;
  return rest;
}

export function toolCtx(ctx: MutationCtx, company: Doc<"companies">, run: Doc<"agentRuns">, idempotencyKey: string, approvedBy?: Id<"members">): ToolCtx {
  return Object.assign(Object.create(null), ctx, { db: ctx.db, scheduler: ctx.scheduler, storage: ctx.storage, auth: ctx.auth, company, run, idempotencyKey, now: Date.now(), ...(approvedBy ? { approvedBy } : {}) }) as ToolCtx;
}

/** Money an action already moved today through the runtime, for its per-day limit. */
async function movedToday(ctx: MutationCtx, run: Doc<"agentRuns">, action: string, now: number): Promise<number> {
  const since = Date.parse(`${dayOf(now)}T00:00:00Z`);
  const steps = await ctx.db
    .query("agentRunSteps")
    .withIndex("by_company_agent_at", (q) => q.eq("companyId", run.companyId).eq("agent", run.agent).gte("at", since))
    .collect();
  return steps.filter((step) => step.action === action && (step.decision === "executed" || step.decision === "executed_reported")).reduce((sum, step) => sum + (step.amountCents ?? 0), 0);
}

/** Why this call must wait for a person whatever the level, or null. Pure rules over what review found. */
export function holdReason(input: {
  tool: Pick<AgentTool, "risk">;
  review: Review;
  recipientOnRecord: boolean;
  perActionCents?: number;
  perDayCents?: number;
  movedToday: number;
}): string | null {
  if (input.review.propose) return input.review.propose;
  if (input.tool.risk === "money") {
    const amount = input.review.amountCents ?? 0;
    if (input.perActionCents === undefined || input.perDayCents === undefined) return "No money limits are set for this action, so a person approves each one.";
    if (amount > input.perActionCents) return `It is more than the limit per action.`;
    if (input.movedToday + amount > input.perDayCents) return `It would pass today's limit for this action.`;
  }
  // Prompt-injection defense: what a message, email, application or web page says can never widen who hears from
  // the agent. A send to anyone who is not on the record this run works on waits for a person.
  if (input.tool.risk === "external_send" && !input.recipientOnRecord) return "The recipient is not on the record this work is about, so a person checks it first.";
  return null;
}

/** Identical calls (same tool, same input) a run may make before the next is refused as a loop. */
export const REPEAT_LIMIT = 3;
/** Refused repeats after which the run stops. */
export const REPEATS_TO_STOP = 2;
export const REPEATED_WHY = "This exact call was already made several times in this task without progress.";
/** How many of the run's recent steps called this tool with this same input. */
async function identicalCalls(ctx: MutationCtx, run: Doc<"agentRuns">, tool: string, input: unknown): Promise<number> {
  const same = redact(input);
  const recent = await ctx.db
    .query("agentRunSteps")
    .withIndex("by_run_index", (q) => q.eq("runId", run._id))
    .order("desc")
    .take(60);
  return recent.filter((step) => step.tool === tool && step.input === same).length;
}

/** The agent whose tool this is: the run's own agent for its own and shared tools, the lending agent for a borrowed one. */
export function ownerOf(run: Pick<Doc<"agentRuns">, "agent">, tool: Pick<AgentTool, "agent">): Agent {
  return tool.agent === "any" ? run.agent : tool.agent;
}

/**
 * A one-way fingerprint of a recipient (FNV-1a over the trimmed, lower-cased address), so an approval is bound to who
 * it reaches without the step keeping the address itself.
 */
export function recipientKey(recipient: string | undefined): string | undefined {
  const text = recipient?.trim().toLowerCase();
  if (!text) return undefined;
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return `r1:${hash.toString(16).padStart(8, "0")}:${text.length}`;
}

export const SEND_CAP_WHY = "Today's send limit for this agent is reached. It sends again tomorrow.";

/**
 * Why a send would pass a daily send cap, or null. A borrowed send is held to the borrowing agent's cap and to the
 * cap of the agent whose tool it is: a general tool never gets past a limit the specialist is held to.
 */
export async function sendCapReason(ctx: MutationCtx, companyId: Id<"companies">, agents: Agent[], now: number): Promise<string | null> {
  for (const agent of new Set(agents)) {
    const settings = await settingsOf(ctx, companyId, agent);
    if (settings?.dailySendCap === undefined) continue;
    const usage = await ctx.db
      .query("agentDailyUsage")
      .withIndex("by_company_agent_day", (q) => q.eq("companyId", companyId).eq("agent", agent).eq("day", dayOf(now)))
      .unique();
    if ((usage?.sends ?? 0) >= settings.dailySendCap) return agent === agents[0] ? SEND_CAP_WHY : `Today's send limit for the agent whose tool this is is reached. It sends again tomorrow.`;
  }
  return null;
}

/** Counts one executed call, and for a send one allowance from each distinct agent taking part. */
export async function countExecuted(ctx: MutationCtx, run: Doc<"agentRuns">, owner: Agent, send: boolean, now: number): Promise<void> {
  await bumpUsage(ctx, run.companyId, run.agent, now, { executed: 1, ...(send ? { sends: 1 } : {}) });
  if (send && owner !== run.agent) await bumpUsage(ctx, run.companyId, owner, now, { sends: 1, borrowedSends: 1 });
}

export type ActionAuthority =
  | { ok: true; level: Level; perActionCents?: number; perDayCents?: number }
  | { ok: false; decision: Decision; why: string; status: string; level?: Level };

/**
 * The level for a tool's catalog action as the agent whose tool it is holds it, read now. Shared by the gate and by
 * carrying out an approval, so an approval never runs under rules the gate would refuse.
 */
export async function actionAuthority(ctx: ToolCtx, run: Doc<"agentRuns">, tool: AgentTool): Promise<ActionAuthority> {
  if (!tool.action) return { ok: true, level: "execute" };
  const def = actionDef(tool.action);
  // The action belongs to the agent whose tool this is: the run's own, or the one it used it from.
  if (!def || def.agent !== ownerOf(run, tool)) return { ok: false, decision: "refused", why: "That action does not belong to this agent.", status: "refused" };
  const authority = await authorityFor(ctx, run.companyId, tool.action);
  if (authority.kind !== "level") {
    const why = authority.kind === "person_only" ? "Only a person can do this." : authority.kind === "paused" ? "This agent is paused." : authority.kind === "unavailable" ? authority.why : "That action is not allowed.";
    return { ok: false, decision: authority.kind === "paused" ? "blocked" : "refused", why, status: "refused" };
  }
  if (authority.level === "off") return { ok: false, decision: "refused", why: "The owner has this action switched off.", status: "refused", level: "off" };
  return { ok: true, level: authority.level, perActionCents: authority.perActionCents, perDayCents: authority.perDayCents };
}

/** Why work handed over under a contract may not take this action, or null. */
export function outsideContract(run: Pick<Doc<"agentRuns">, "allowedActions">, tool: Pick<AgentTool, "action">): string | null {
  return run.allowedActions && tool.action && !run.allowedActions.includes(tool.action) ? "This work was handed over for a narrower purpose, and this action is not part of it." : null;
}

async function lenderStop(ctx: MutationCtx, company: Doc<"companies">, owner: Agent): Promise<string | null> {
  if (company.pausedAgents.includes(owner)) return "The agent whose tool this is is paused, so its tools are not used by other agents either.";
  if ((await settingsOf(ctx, company._id, owner))?.switchedOff === true) return "The agent whose tool this is is switched off, so its tools are not used by other agents either.";
  return null;
}

/** Why a tool can't be used for this run now: the stops for the run's agent, the person, the objective and the tool's owner. */
export async function stopFor(ctx: MutationCtx, company: Doc<"companies">, run: Doc<"agentRuns">, tool: Pick<AgentTool, "agent">, options: { decided?: boolean } = {}): Promise<string | null> {
  const owner = ownerOf(run, tool);
  return (
    (await stopReason(ctx, company, run.agent, forPerson(run))) ??
    // A borrowed tool's own agent paused or switched off by the Owner: its tools are not used by others either. (Not
    // taking events on its own is no denial: that is the rollout default, not the Owner's choice.)
    (owner !== run.agent ? await lenderStop(ctx, company, owner) : null) ??
    (await personStopReason(ctx, run, owner === run.agent ? [run.agent] : [run.agent, owner])) ??
    (await objectiveStopReason(ctx, run)) ??
    ((await collabStop(ctx, run, options))?.words ?? null)
  );
}

/**
 * One tool call, start to finish. Throws only for a failure inside `execute`; the loop records it and the whole
 * transaction (including any partial write) is undone.
 */
export async function runToolCall(ctx: MutationCtx, runId: Id<"agentRuns">, call: { id: string; name: string; input: unknown }): Promise<CallAnswer> {
  const run = await ctx.db.get(runId);
  if (!run) return answer({ status: "error", why: "The run no longer exists." }, true);
  const company = (await ctx.db.get(run.companyId))!;
  const key = `${run._id}:${call.id}`;

  // 1. The tool: the agent's own, or another agent's it uses (use_agent_tool), which runs from here on exactly as it
  // would for that agent.
  let tool = toolFor(run.agent, call.name);
  if (!tool) {
    await logStep(ctx, run, { tool: call.name, callId: call.id, decision: "invalid", why: "Not one of this agent's tools.", input: call.input });
    return answer({ status: "refused", why: `There is no tool "${call.name}" for this agent.` }, true);
  }
  let rawInput: unknown = call.input;
  if (tool.name === USE_AGENT_TOOL) {
    const lent = lentCall(run.agent, call.input);
    if (!lent.ok) {
      await logStep(ctx, run, { tool: call.name, callId: call.id, decision: "invalid", why: lent.why, input: call.input });
      return answer({ status: "invalid_input", why: lent.why }, true);
    }
    tool = lent.tool;
    rawInput = lent.input;
  }
  const base = { tool: tool.name, callId: call.id, action: tool.action, risk: tool.risk, idempotencyKey: key, toolAgent: ownerOf(run, tool) };

  // 2. Stop. The person a run works for is read again here: removed, or without access to this agent's work (or to
  // the agent whose tool this is), and nothing more is done for them (person.ts).
  const owner = ownerOf(run, tool);
  const stop = await stopFor(ctx, company, run, tool);
  if (stop) {
    await logStep(ctx, run, { ...base, idempotencyKey: undefined, decision: "blocked", why: stop, input: rawInput });
    return answer({ status: "blocked", why: stop }, true);
  }

  // 2b. The run's ceiling, for the tool that would really run: its own, a borrowed one or an app action alike.
  const ceiling = await aboveCeiling(ctx, run, tool, rawInput);
  if (ceiling) {
    await logStep(ctx, run, { ...base, idempotencyKey: undefined, decision: "refused", why: ceiling, input: rawInput });
    return answer({ status: "refused", why: ceiling }, true);
  }

  // 3. Input.
  let input: Record<string, unknown>;
  try {
    input = bareIds(check(tool.input, rawInput) as Record<string, unknown>);
  } catch (error) {
    if (!(error instanceof InputError)) throw error;
    await logStep(ctx, run, { ...base, idempotencyKey: undefined, decision: "invalid", why: error.message, input: rawInput });
    return answer({ status: "invalid_input", why: error.message }, true);
  }

  // 3b. Not the same call over and over. A model that sends one tool the same input again and again is not getting
  // anywhere (a loop): after REPEAT_LIMIT identical calls in this run the next is refused, and a run refused
  // REPEATS_TO_STOP times stops at its next checkpoint with a summary of what it finished (loop.ts).
  if ((await identicalCalls(ctx, run, tool.name, input)) >= REPEAT_LIMIT) {
    await ctx.db.patch(run._id, { repeats: (run.repeats ?? 0) + 1 });
    await logStep(ctx, run, { ...base, idempotencyKey: undefined, decision: "blocked", why: REPEATED_WHY, input });
    return answer({ status: "repeated", why: `${REPEATED_WHY} Use what the earlier calls returned, try a different approach, or finish and say what needs attention.` }, true);
  }

  // 4. Once.
  const earlier = await ctx.db
    .query("agentRunSteps")
    .withIndex("by_company_key", (q) => q.eq("companyId", run.companyId).eq("idempotencyKey", key))
    .first();
  if (earlier && earlier.decision !== "invalid") return answer({ status: "already_done", decision: earlier.decision, result: earlier.output ?? null });

  if (tool.together && !(await collaborationOn(ctx, run.companyId))) {
    const why = (await collaborationOff(ctx, run.companyId)) ?? "This isn't on.";
    await logStep(ctx, run, { ...base, decision: "blocked", why, input });
    return answer({ status: "blocked", why }, true);
  }
  if (tool.available && !(await tool.available(ctx, company))) {
    await logStep(ctx, run, { ...base, decision: "blocked", why: "What this tool needs is not connected.", input });
    return answer({ status: "blocked", why: "What this tool needs is not connected or not switched on." }, true);
  }

  const tctx = toolCtx(ctx, company, run, key);

  if (tool.risk === "read") {
    const done = await tool.execute(tctx, input);
    await logStep(ctx, run, { ...base, decision: "read", input, output: outputOf(done), ...(done.ok ? { display: done.display } : {}) });
    return done.ok ? answer({ status: "ok", summary: done.summary, result: done.result ?? null }, false, undefined, done.images, roomFor(innerCall(tool.name, input).name)) : answer({ status: "not_found", why: done.why }, true);
  }

  // 4b. A run started under a contract (a handoff) takes only the actions the contract lists. Internal writes that
  // name no catalog action (its own memory) stay allowed.
  const contract = outsideContract(run, tool);
  if (contract) {
    const why = contract;
    await logStep(ctx, run, { ...base, decision: "refused", why, input });
    return answer({ status: "refused", why }, true);
  }

  // 5. Authority.
  const authority = await actionAuthority(tctx, run, tool);
  if (!authority.ok) {
    await logStep(ctx, run, { ...base, decision: authority.decision, why: authority.why, input, ...(authority.level ? { level: authority.level } : {}) });
    return answer({ status: authority.status, why: authority.why }, true);
  }
  const { perActionCents, perDayCents } = authority;
  // A standing grant (step 7b) may lift the level to the one the Owner granted, never above the action's ceiling.
  let level = authority.level;

  // 6. Review.
  const review: Review = tool.review ? await tool.review(tctx, input) : { summary: tool.description };
  if (review.refuse) {
    await logStep(ctx, run, { ...base, decision: "refused", why: review.refuse, input });
    return answer({ status: "refused", why: review.refuse }, true);
  }

  // 7. Holds.
  const now = Date.now();
  if (tool.risk === "external_send") {
    const capped = await sendCapReason(ctx, run.companyId, [run.agent, owner], now);
    if (capped) {
      await logStep(ctx, run, { ...base, decision: "refused", level, why: capped, input });
      return answer({ status: "refused", why: capped }, true);
    }
  }
  let hold = holdReason({
    tool,
    review,
    recipientOnRecord: review.recipientOnRecord === true,
    perActionCents,
    perDayCents,
    movedToday: tool.risk === "money" && tool.action ? await movedToday(ctx, run, tool.action, now) : 0,
  });

  // 7b. Standing authority (lib/controls/grants.ts): only where the call waits because of the level, or because nobody
  // asked in chat for an app action the Owner granted. Money, recipients not on the record, limits and a tool's own
  // reason to ask still hold, and a grant never lifts a level above the action's ceiling.
  let granted: Doc<"standingGrants"> | null = null;
  if ((level === "propose" || hold) && tool.action) {
    const reason = hold === null ? "level" : review.grantable && hold === review.propose ? "not_asked" : null;
    if (reason) {
      const answerOf = await grantFor(ctx, { run, company, action: tool.action, risk: tool.risk, input, reason, key, now });
      if (answerOf?.kind === "duplicate") {
        await logStep(ctx, run, { ...base, decision: "refused", level, why: answerOf.why, input });
        return answer({ status: "already_done", why: answerOf.why }, false);
      }
      if (answerOf?.kind === "covered") {
        granted = answerOf.grant;
        level = answerOf.level;
        hold = null;
      }
    }
  }

  // 8. Level.
  if ((level === "propose" || hold) && !tool.action) {
    // An internal write with no catalog action has no approval to wait on: it simply does not happen.
    const why = hold ?? "This needs a person.";
    await logStep(ctx, run, { ...base, decision: "refused", why, input });
    return answer({ status: "refused", why }, true);
  }
  if (level === "propose" || hold) {
    const why = hold ?? "The owner asked to approve this first.";
    const stepId = await logStep(ctx, run, { ...base, decision: "proposed", level, why, input, frozenInput: JSON.stringify(review.frozen ?? input), bindsTo: review.bindsTo, amountCents: review.amountCents, recipientKey: recipientKey(review.recipient) });
    const approvalId = await requestApproval(ctx, {
      companyId: run.companyId,
      action: tool.action!,
      summary: review.summary.slice(0, 1000),
      reason: `${why} ${lastReasoning(run)}`.trim().slice(0, 2000),
      authorizes: authorizesFor(review),
      ifWaiting: "Nothing happens until someone decides. If nobody decides in time, it does not happen.",
      decideBy: now + (review.urgent ? URGENT_DECIDE_WITHIN_MS : DECIDE_WITHIN_MS),
      proposal: { kind: "agent_runtime", runId: run._id, stepId, tool: tool.name, ...(review.urgent ? { urgent: true } : {}), ...(review.ownerOnly || tool.risk === "money" ? { ownerOnly: true } : {}) },
      ...(run.objective ? { objective: { objectiveId: run.objective.objectiveId, revision: run.objective.revision } } : {}),
    });
    await ctx.db.patch(stepId, { approvalId });
    const fresh = (await ctx.db.get(run._id))!;
    await ctx.db.patch(run._id, { waitingOn: [...(fresh.waitingOn ?? []), approvalId] });
    await bumpUsage(ctx, run.companyId, run.agent, now, { proposed: 1 });
    if (review.urgent) await notifyUrgent(ctx, run, approvalId, review.summary);
    return answer({ status: "proposed", approvalId, why, note: "Waiting for a person to decide. Do not try this again or another way; move on or finish." }, false, approvalId);
  }

  const done = await tool.execute(tctx, input);
  if (!done.ok) {
    await logStep(ctx, run, { ...base, decision: "refused", level, why: done.why, input });
    return answer({ status: "not_done", why: done.why }, true);
  }
  const reported = level === "execute_and_report";
  await logStep(ctx, run, { ...base, decision: reported ? "executed_reported" : "executed", level, ...(granted ? { why: `Under the Owner's standing permission: ${granted.note}`.slice(0, 300) } : {}), input, output: outputOf(done), amountCents: review.amountCents, display: done.display });
  await countExecuted(ctx, run, owner, tool.risk === "external_send", now);
  await recordEvent(ctx, {
    companyId: run.companyId,
    type: reported ? "agent_runtime.acted_reported" : "agent_runtime.acted",
    actor: { kind: "agent", agent: run.agent },
    subject: { table: "agentRuns", id: run._id },
    data: { tool: tool.name, action: tool.action ?? null, summary: done.summary.slice(0, 300), report: reported, entityKey: run.entityKey, ...(granted ? { grantId: granted._id } : {}) },
  });
  return answer({ status: "done", summary: done.summary, result: done.result ?? null }, false, undefined, done.images);
}

/** The agent's own words just before this call, as its reasoning summary on the approval card. */
function lastReasoning(run: Doc<"agentRuns">): string {
  try {
    const transcript = JSON.parse(run.transcript) as { role: string; text?: string }[];
    const last = [...transcript].reverse().find((message) => message.role === "assistant" && message.text);
    return last?.text ? `Agent's reasoning: ${last.text.slice(0, 1200)}` : "";
  } catch {
    return "";
  }
}

/** A time-sensitive approval tells the owners at once, through the notices they already receive. */
async function notifyUrgent(ctx: MutationCtx, run: Doc<"agentRuns">, approvalId: Id<"approvals">, summary: string): Promise<void> {
  await recordEvent(ctx, { companyId: run.companyId, type: "agent_runtime.urgent_approval", actor: { kind: "agent", agent: run.agent }, subject: { table: "approvals", id: approvalId }, data: { summary: summary.slice(0, 300) } });
}
