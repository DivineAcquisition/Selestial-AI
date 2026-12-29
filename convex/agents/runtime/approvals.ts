/**
 * What a person's decision on a runtime proposal sets in motion (called from convex/approvals.ts).
 *
 *   approved: the frozen input is carried out exactly once, with the same policy the gate applies, read again at this
 *             moment: the exact tool it was proposed with (its agent, action and risk), the kill switches, both agents'
 *             pauses and runtime switches, the person, the objective, the plan, a handoff's contract, the action's level
 *             (an approval satisfies Ask me first once; it never overrides Off, a pause or an unavailable action), what
 *             the tool needs connected, both agents' daily send caps, the input schema, and the tool's own review with
 *             the preview, recipient and amount the person saw. A STOP that arrived meanwhile still refuses it.
 *             The idempotency key is the approval's, so approving twice, or a retry, never does it twice.
 *   changed / skipped / expired: it never runs. A skip with a reason is remembered, so the agent learns from it.
 *
 * Either way the run is told what happened and resumes once nothing else is pending.
 */
import type { Doc } from "../../_generated/dataModel";
import type { MutationCtx } from "../../_generated/server";
import { agentVerdict } from "../../lib/billing/access";
import { check, InputError } from "../../lib/chat/fields";
import { afterRunOffer } from "../../lib/dispatch/workflow";
import { recordEvent, type Actor } from "../../lib/events";
import { remember } from "../memory/store";
import { actionAuthority, countExecuted, logStep, outsideContract, ownerOf, recipientKey, sendCapReason, stopFor, toolCtx } from "./gate";
import type { AgentTool } from "./tool";
import { salesSettings } from "../../lib/sales/settings";
import { anyToolFor, toolFor } from "./registry";
import { noteDecision } from "./runs";

export type CarriedOut = { ok: boolean; detail: string };

/** Why an approved preview was not carried out: what it would change is no longer what the person saw. */
export const STALE_APPROVAL = "This was changed after the approval was asked for, so nothing was changed, to keep the newer edits. Ask again to see the new preview.";
/** The same, for a message or an offer: what it says, or what it answers, is no longer how things stand. */
export const STALE_SEND = "What this rests on changed after the approval was asked for (a newer message, a visit that moved, or a new price), so nothing was sent. Ask again to see it as it is now.";
/** Why an approval was not carried out: the person it would reach is not the one the approval was asked for. */
export const RECIPIENT_CHANGED = "The recipient changed after the approval was asked for, so nothing was sent. Ask again to see who it goes to now.";
/** Why an approval was not carried out: the tool it names is not the one it was proposed with (a registry change). */
export const TOOL_CHANGED = "The tool this was proposed with has changed since it was asked for, so nothing was done. Ask again to see it as it is now.";

/**
 * The tool a proposed step named: the step's tool agent's own tool of that name. A step from before the tool agent was
 * kept resolves as it always did (the run's own tool, else one it borrows); the caller then checks its action and risk.
 */
function proposedTool(run: Doc<"agentRuns">, step: Doc<"agentRunSteps">, name: string): AgentTool | undefined {
  if (step.toolAgent === undefined) return anyToolFor(run.agent, name);
  const tool = toolFor(step.toolAgent, name);
  if (!tool) return undefined;
  // A shared tool belongs to the run's own agent; another agent's tool must really be that agent's.
  if (tool.agent === "any") return step.toolAgent === run.agent ? tool : undefined;
  return tool.agent === step.toolAgent ? tool : undefined;
}

export function isRuntimeProposal(approval: Pick<Doc<"approvals">, "proposal">): boolean {
  return approval.proposal?.kind === "agent_runtime";
}

async function settleStep(ctx: MutationCtx, step: Doc<"agentRunSteps">, fields: Partial<Doc<"agentRunSteps">>) {
  // The unredacted copy is kept only while it waits.
  await ctx.db.patch(step._id, { ...fields, frozenInput: undefined });
}

export async function afterRuntimeDecision(ctx: MutationCtx, approval: Doc<"approvals">, decision: "approved" | "changed" | "skipped", decidedBy: Actor): Promise<CarriedOut | null> {
  const proposal = approval.proposal;
  if (proposal?.kind !== "agent_runtime") return null;
  const step = await ctx.db.get(proposal.stepId);
  const run = await ctx.db.get(proposal.runId);
  if (!step || !run || step.runId !== run._id || run.companyId !== approval.companyId) return save(ctx, approval, { ok: false, detail: "The agent's work this belonged to no longer exists." });
  if (step.decision !== "proposed" || step.frozenInput === undefined) return save(ctx, approval, { ok: false, detail: "This was already handled." });

  if (decision !== "approved") {
    await afterRunOffer(ctx, run.companyId, proposal.tool, step.frozenInput, decision, decidedBy);
    await settleStep(ctx, step, { decision: "refused", why: decision === "changed" ? `A person did it their way: ${approval.note ?? ""}`.trim() : `A person said no${approval.note ? `: ${approval.note}` : "."}` });
    if (approval.note) {
      await remember(ctx, { companyId: run.companyId, scope: "entity", entityKey: run.entityKey, agent: run.agent, kind: "rejection", text: `The owner ${decision === "changed" ? "changed" : "declined"} "${approval.summary}": ${approval.note}`, source: "approval", runId: run._id });
    }
    await noteDecision(ctx, run._id, approval._id, decision === "changed" ? `A person chose to do "${approval.summary}" their own way${approval.note ? `: ${approval.note}` : ""}. Do not do it yourself.` : `A person declined "${approval.summary}"${approval.note ? `: ${approval.note}` : ""}. Do not try it again another way.`);
    return save(ctx, approval, { ok: false, detail: decision === "changed" ? "A person is doing it their way." : "Not done, as decided." });
  }

  const company = (await ctx.db.get(run.companyId))!;
  const refuse = async (detail: string) => {
    await settleStep(ctx, step, { decision: "refused", why: `Approved, but not carried out: ${detail}` });
    await noteDecision(ctx, run._id, approval._id, `"${approval.summary}" was approved but could not be carried out: ${detail}`);
    return save(ctx, approval, { ok: false, detail });
  };
  // The exact tool the proposal was made with: the agent whose tool it was, by name. A registry change can never swap
  // in a same-named tool of another agent; an older step that doesn't name the agent must still match on action and risk.
  const tool = proposedTool(run, step, proposal.tool);
  if (!tool) return refuse("The tool is no longer available.");
  if (tool.action !== step.action || tool.risk !== step.risk) return refuse(TOOL_CHANGED);
  const owner = ownerOf(run, tool);
  // Who the work is for is read again too: approving a step for someone who has since left does not do it for them.
  // The kill switches, both agents' pauses and runtime switches, the person and the objective, as the gate reads them.
  const stop = await stopFor(ctx, company, run, tool);
  if (stop) return refuse(stop);
  // The plan, checked again as the run's own checkpoint does: an approval made under a plan the company has since
  // left (a downgrade, a lapsed trial) carries out nothing. Prospector is sold apart and checks its own allowance.
  if (run.agent !== "prospector") {
    const verdict = agentVerdict(company, run.agent);
    if (!verdict.ok) return refuse(verdict.message);
  }
  let input: Record<string, unknown>;
  try {
    input = check(tool.input, JSON.parse(step.frozenInput)) as Record<string, unknown>;
  } catch (error) {
    if (error instanceof InputError || error instanceof SyntaxError) return refuse("What was proposed is no longer valid.");
    throw error;
  }
  const key = `approval:${approval._id}`;
  const already = await ctx.db
    .query("agentRunSteps")
    .withIndex("by_company_key", (q) => q.eq("companyId", run.companyId).eq("idempotencyKey", key))
    .first();
  if (already) return save(ctx, approval, { ok: true, detail: "Already carried out." });

  const tctx = toolCtx(ctx, company, run, key, decidedBy.kind === "member" ? decidedBy.memberId : undefined);
  // The same policy the gate applies, read now: a handoff's contract, the action's owner and level (an approval
  // satisfies Ask me first once; it never overrides Off, a pause, an unavailable action or a plan that left), what the
  // tool needs connected, and today's send caps of both agents.
  const contract = outsideContract(run, tool);
  if (contract) return refuse(contract);
  const authority = await actionAuthority(tctx, run, tool);
  if (!authority.ok) return refuse(authority.why);
  if (tool.available && !(await tool.available(ctx, company))) return refuse("What this tool needs is not connected or not switched on.");
  const now = Date.now();
  if (tool.risk === "external_send") {
    const capped = await sendCapReason(ctx, run.companyId, [run.agent, owner], now);
    if (capped) return refuse(capped);
  }
  if (tool.review) {
    const review = await tool.review(tctx, input);
    // The person approved the hold; only what can never happen stops it now.
    if (review.refuse) return refuse(review.refuse);
    // An approved preview applies only while what it would change is what the person saw.
    if (step.bindsTo !== undefined && review.bindsTo !== undefined && review.bindsTo.slice(0, 200) !== step.bindsTo) return refuse(tool.risk === "external_send" ? STALE_SEND : STALE_APPROVAL);
    // And only to the recipient and amount the person saw.
    if (step.recipientKey !== undefined && recipientKey(review.recipient) !== step.recipientKey) return refuse(RECIPIENT_CHANGED);
    if (step.amountCents !== undefined && review.amountCents !== undefined && review.amountCents !== step.amountCents) return refuse(STALE_APPROVAL);
  }
  const done = await tool.execute(tctx, input);
  if (!done.ok) return refuse(done.why);
  // The Owner approving one of Sales's messages is their first look at its work (tools/sales.ts holds every message
  // until then, as lib/sales/actions.ts routeAction does): after it, Sales follows its levels.
  if (run.agent === "sales" && proposal.ownerOnly && salesSettings(company).firstBatchDecidedAt === null) {
    await ctx.db.patch(company._id, { sales: { ...company.sales, firstBatchDecidedAt: Date.now() } });
  }
  await settleStep(ctx, step, { why: "Approved by a person." });
  await logStep(ctx, run, { tool: tool.name, callId: step.callId ?? "approval", action: tool.action, risk: tool.risk, decision: "executed", level: "approved", input, output: done, idempotencyKey: key, approvalId: approval._id, amountCents: step.amountCents, toolAgent: owner });
  await countExecuted(ctx, run, owner, tool.risk === "external_send", now);
  await recordEvent(ctx, { companyId: run.companyId, type: "agent_runtime.approved_done", actor: decidedBy, subject: { table: "agentRuns", id: run._id }, data: { tool: tool.name, approvalId: approval._id } });
  await noteDecision(ctx, run._id, approval._id, `A person approved "${approval.summary}" and it was carried out: ${done.summary}`);
  return save(ctx, approval, { ok: true, detail: done.summary });
}

/**
 * A person stopped the run (agent chat's Stop, or deleting the chat), or Selestial staff cancelled it (`by` null,
 * convex/agentHealth.ts). What it left waiting for a decision is withdrawn with it, so nobody can approve it afterwards
 * and have it happen anyway. What the run already did stays done.
 */
export async function withdrawRunProposals(ctx: MutationCtx, run: Doc<"agentRuns">, by: Doc<"members"> | null, words: string): Promise<number> {
  let withdrawn = 0;
  for (const approvalId of run.waitingOn ?? []) {
    const approval = await ctx.db.get(approvalId);
    if (!approval || approval.companyId !== run.companyId || approval.status !== "pending" || approval.proposal?.kind !== "agent_runtime") continue;
    const now = Date.now();
    await ctx.db.patch(approval._id, { status: "skipped", ...(by ? { decidedBy: by._id } : {}), decidedAt: now, note: words, carriedOut: { ok: false, detail: words, at: now } });
    const step = await ctx.db.get(approval.proposal.stepId);
    if (step && step.runId === run._id && step.decision === "proposed") await settleStep(ctx, step, { decision: "refused", why: words });
    await recordEvent(ctx, { companyId: run.companyId, type: "approval.withdrawn", actor: by ? { kind: "member", memberId: by._id } : { kind: "system" }, subject: { table: "approvals", id: approval._id }, data: { action: approval.action, runId: run._id } });
    withdrawn++;
  }
  if (run.waitingOn?.length) await ctx.db.patch(run._id, { waitingOn: [] });
  return withdrawn;
}

export async function afterRuntimeExpiry(ctx: MutationCtx, approval: Doc<"approvals">): Promise<void> {
  const proposal = approval.proposal;
  if (proposal?.kind !== "agent_runtime") return;
  const step = await ctx.db.get(proposal.stepId);
  if (step && step.decision === "proposed") {
    if (step.frozenInput !== undefined) await afterRunOffer(ctx, step.companyId, proposal.tool, step.frozenInput, "expired", { kind: "system" });
    await settleStep(ctx, step, { decision: "refused", why: "Nobody decided in time, so it did not happen." });
  }
  await noteDecision(ctx, proposal.runId, approval._id, `Nobody decided on "${approval.summary}" in time, so it did not happen.`);
}

async function save(ctx: MutationCtx, approval: Doc<"approvals">, carried: CarriedOut): Promise<CarriedOut> {
  await ctx.db.patch(approval._id, { carriedOut: { ...carried, at: Date.now() } });
  return carried;
}
