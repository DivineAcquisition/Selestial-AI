/**
 * Objectives from an agent's own chat (docs/objectives/00-architecture.md): the same records and engine as Company
 * Chat. Proposing shows the plan card in the chat; its Start button, pressed by the person, starts it. Pausing,
 * resuming and cancelling wait for the person's approval of the exact effects.
 *
 * Only a run a person asked for in their own chat may use these, as that person, with their current role. A run an
 * objective started (or any work nobody asked for) can't propose, change or control objectives, so an objective can
 * never widen its own scope.
 */
import type { Doc } from "../../_generated/dataModel";
import type { MutationCtx } from "../../_generated/server";
import { controlObjective, controlPreview, prepareObjective, readable } from "../../lib/objectives/engine";
import { explainForChat, listForChat } from "../../lib/objectives/explain";
import { CONTROL_INPUT, controlFrom, PLAN_DESCRIPTION, PLAN_INPUT, READ_INPUT, requestFrom } from "../../lib/objectives/toolInput";
import { roleOf } from "../../lib/roles";
import { startOfDate } from "../../lib/time";
import { stableHash } from "../../lib/chat/fields";
import { defineTool, type ToolCtx } from "../runtime/tool";

async function personAccess(ctx: ToolCtx): Promise<{ ok: true; access: { member: Doc<"members">; role: ReturnType<typeof roleOf>; company: Doc<"companies">; companyId: Doc<"companies">["_id"] } } | { ok: false; why: string }> {
  if (ctx.run.objective) return { ok: false, why: "Work started for an objective can't propose or change objectives. Tell the owner what you'd change instead." };
  const memberId = ctx.approvedBy ?? ctx.run.requestedBy?.memberId;
  if (!memberId || (!ctx.approvedBy && ctx.run.requestedBy?.via !== "person")) return { ok: false, why: "Only a person, in their own chat with you, can set or change objectives." };
  const member = await ctx.db.get(memberId);
  if (!member || member.companyId !== ctx.company._id || member.status !== "active") return { ok: false, why: "The person who asked no longer has access." };
  return { ok: true, access: { member, role: roleOf(member.role), company: ctx.company, companyId: ctx.company._id } };
}

async function checkedControl(ctx: MutationCtx & ToolCtx, input: Record<string, unknown>) {
  const who = await personAccess(ctx);
  if (!who.ok) return who;
  const parsed = controlFrom(input);
  const id = ctx.db.normalizeId("objectives", parsed.objectiveId);
  const objective = id ? await readable(ctx, who.access, id) : null;
  if (!objective) return { ok: false as const, why: "That objective isn't available." };
  const until = parsed.untilDate ? startOfDate(parsed.untilDate, ctx.company.timezone) : undefined;
  return { ok: true as const, access: who.access, objective, action: parsed.action, until };
}

export const OBJECTIVE_AGENT_TOOLS = [
  defineTool({
    name: "propose_objective",
    agent: "any",
    description: PLAN_DESCRIPTION,
    input: PLAN_INPUT,
    risk: "internal_write",
    async execute(ctx, input) {
      const who = await personAccess(ctx);
      if (!who.ok) return { ok: false, why: who.why };
      const prepared = await prepareObjective(ctx, who.access, requestFrom(input, `agent:${ctx.run._id}:${stableHash(input)}`));
      if (!prepared.ok) return { ok: false, why: prepared.alternative ? `${prepared.why} ${prepared.alternative}` : prepared.why };
      return {
        ok: true,
        summary: prepared.reused ? "This plan is already prepared." : "Prepared the plan for the person to review.",
        result: { objectiveId: prepared.objectiveId, revision: prepared.revision, note: "The card in the chat shows the plan. Ask the person to review it and press Start objective. It has not started." },
        display: [{ kind: "objective", objectiveId: prepared.objectiveId, revision: prepared.revision }],
      };
    },
  }),
  defineTool({
    name: "read_objectives",
    agent: "any",
    description: "List the open objectives, or explain one from its records (progress, health and why, what's waiting on the owner, recent activity). Reading changes nothing.",
    input: READ_INPUT,
    risk: "read",
    async execute(ctx, input) {
      const who = await personAccess(ctx);
      if (!who.ok) return { ok: false, why: who.why };
      if (typeof input.objectiveId === "string" && input.objectiveId) {
        const id = ctx.db.normalizeId("objectives", input.objectiveId);
        const explained = id ? await explainForChat(ctx, who.access, id) : null;
        if (!explained) return { ok: false, why: "That objective isn't available." };
        return { ok: true, summary: `${explained.title}: ${explained.health}`, result: explained, display: [{ kind: "objective", objectiveId: explained.objectiveId, revision: 0 }] };
      }
      const rows = await listForChat(ctx, who.access);
      return { ok: true, summary: rows.length ? `${rows.length} open objectives` : "No open objectives", result: { objectives: rows } };
    },
  }),
  defineTool({
    name: "control_objective",
    agent: "any",
    description: "Pause, resume or cancel an objective. The person approves the exact effects first. Cancelling never cancels bookings, interviews, offers, hiring or employment.",
    input: CONTROL_INPUT,
    risk: "internal_write",
    async review(ctx, input) {
      const checked = await checkedControl(ctx, input);
      if (!checked.ok) return { summary: "Change an objective", refuse: checked.why };
      return {
        summary: `${checked.action[0].toUpperCase()}${checked.action.slice(1)} "${checked.objective.title}": ${controlPreview(checked.objective, checked.action, checked.until).join(" ")}`,
        propose: "The person approves changes to an objective.",
        bindsTo: stableHash({ id: checked.objective._id, action: checked.action, until: checked.until ?? null, lifecycle: checked.objective.lifecycle, token: checked.objective.workToken }),
      };
    },
    async execute(ctx, input) {
      const checked = await checkedControl(ctx, input);
      if (!checked.ok) return { ok: false, why: checked.why };
      try {
        const result = await controlObjective(ctx, checked.access, { objectiveId: checked.objective._id, action: checked.action, until: checked.until });
        return { ok: true, summary: `"${checked.objective.title}" is ${result.lifecycle}.`, display: [{ kind: "objective", objectiveId: checked.objective._id, revision: 0 }] };
      } catch (error) {
        const data = (error as { data?: { message?: string } }).data;
        return { ok: false, why: data?.message ?? "It couldn't be changed." };
      }
    },
  }),
];
