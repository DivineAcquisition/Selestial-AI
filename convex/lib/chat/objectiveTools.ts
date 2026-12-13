/**
 * Company Chat's objective tools (docs/objectives/00-architecture.md). Proposing makes a draft and a plan card in the
 * reply; the card's Start button, never chat text, starts it. Reading explains from records with no side effects.
 * Pausing, resuming and cancelling show their exact effects for the person to approve first.
 */
import type { Id } from "../../_generated/dataModel";
import { controlObjective, controlPreview, prepareObjective, readable } from "../objectives/engine";
import { explainForChat, listForChat } from "../objectives/explain";
import { startOfDate } from "../time";
import { CONTROL_INPUT, controlFrom, PLAN_DESCRIPTION, PLAN_INPUT, READ_INPUT, requestFrom } from "../objectives/toolInput";
import { stableHash } from "./fields";
import type { ChatTool, Outcome, ToolCtx } from "./tools";

const access = (ctx: ToolCtx) => ({ member: ctx.member, role: ctx.role, company: ctx.company, companyId: ctx.company._id });

async function controlCheck(ctx: ToolCtx, args: Record<string, unknown>) {
  const parsed = controlFrom(args);
  const id = ctx.db.normalizeId("objectives", parsed.objectiveId);
  const objective = id ? await readable(ctx, access(ctx), id) : null;
  if (!objective) return { ok: false as const, why: "That objective isn't available." };
  const until = parsed.untilDate ? startOfDate(parsed.untilDate, ctx.company.timezone) : undefined;
  if (parsed.untilDate && (!until || Number.isNaN(until))) return { ok: false as const, why: "Give the date as YYYY-MM-DD." };
  return { ok: true as const, objective, action: parsed.action, until };
}

export const OBJECTIVE_TOOLS: ChatTool[] = [
  {
    name: "propose_objective",
    label: "Preparing the plan",
    description: PLAN_DESCRIPTION,
    input: PLAN_INPUT,
    kind: "draft",
    minimumRole: "manager",
    run: async (ctx, args): Promise<Outcome> => {
      const request = requestFrom(args, `chat:${ctx.conversationId}:${stableHash({ k: args.kind, a: args.amount, m: args.mode, d: args.days ?? args.date, p: args.place, w: args.weekdays, o: args.objectiveId, r: args.reason })}`);
      const prepared = await prepareObjective(ctx, access(ctx), request);
      if (!prepared.ok) return { status: "refused", why: prepared.alternative ? `${prepared.why} ${prepared.alternative}` : prepared.why };
      return {
        status: "done",
        summary: request.objectiveId ? "Prepared the change for review" : prepared.reused ? "This plan is already prepared" : "Prepared the plan for review",
        data: { objectiveId: prepared.objectiveId, revision: prepared.revision, note: "The card shows the plan with its resolved date. Ask the person to review it and press Start objective. Do not say it has started." },
        objective: { objectiveId: prepared.objectiveId, revision: prepared.revision },
      };
    },
  },
  {
    name: "read_objectives",
    label: "Checking objectives",
    description: "List the open objectives, or explain one from its records: progress counted from records, health and why, what's in progress, what's waiting on the person, and recent activity. Use this for \"how's hiring going\", \"why are we behind\" or \"what's next\". Reading changes nothing.",
    input: READ_INPUT,
    kind: "read",
    minimumRole: "manager",
    run: async (ctx, args): Promise<Outcome> => {
      if (typeof args.objectiveId === "string" && args.objectiveId) {
        const id = ctx.db.normalizeId("objectives", args.objectiveId);
        const explained = id ? await explainForChat(ctx, access(ctx), id) : null;
        if (!explained) return { status: "refused", why: "That objective isn't available." };
        return { status: "done", summary: `${explained.title}: ${explained.health}`, data: explained, link: { href: explained.link, label: "Open the objective" }, objective: { objectiveId: explained.objectiveId as Id<"objectives">, revision: 0 } };
      }
      const rows = await listForChat(ctx, access(ctx));
      return { status: "done", summary: rows.length ? `${rows.length} open objective${rows.length === 1 ? "" : "s"}` : "No open objectives", data: { objectives: rows }, link: { href: "/app/objectives", label: "Open objectives" } };
    },
  },
  {
    name: "control_objective",
    label: "Changing the objective",
    description: "Pause, resume or cancel an objective, after the person approves exactly what will stop and what continues. Cancelling an objective never cancels bookings, interviews, offers, hiring or employment. For \"pause until Monday\" give untilDate. To change the target, deadline or scope use propose_objective with objectiveId instead.",
    input: CONTROL_INPUT,
    kind: "write",
    minimumRole: "manager",
    confirm: true,
    preview: async (ctx, args) => {
      const checked = await controlCheck(ctx, args);
      if (!checked.ok) return { status: "refused", why: checked.why };
      return {
        status: "needs_approval",
        preview: {
          summary: `${checked.action[0].toUpperCase()}${checked.action.slice(1)} "${checked.objective.title}"`,
          lines: controlPreview(checked.objective, checked.action, checked.until),
          bindsTo: stableHash({ id: checked.objective._id, action: checked.action, until: checked.until ?? null, lifecycle: checked.objective.lifecycle, token: checked.objective.workToken }),
        },
      };
    },
    run: async (ctx, args): Promise<Outcome> => {
      const checked = await controlCheck(ctx, args);
      if (!checked.ok) return { status: "refused", why: checked.why };
      try {
        const result = await controlObjective(ctx, access(ctx), { objectiveId: checked.objective._id, action: checked.action, until: checked.until });
        return { status: "done", summary: `"${checked.objective.title}" is ${result.lifecycle}`, data: { lifecycle: result.lifecycle }, link: { href: `/app/objectives/${checked.objective._id}`, label: "Open the objective" }, objective: { objectiveId: checked.objective._id, revision: 0 } };
      } catch (error) {
        const data = (error as { data?: { message?: string } }).data;
        return { status: "refused", why: data?.message ?? "It couldn't be changed." };
      }
    },
  },
];
