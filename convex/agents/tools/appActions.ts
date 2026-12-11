/**
 * Selestial's own actions, for agents (the Owner's direction, December 11, 2026: "allow the agents to do what the user
 * is requesting within the app"). Production showed agents answering "I can't" to plain requests (create a booking
 * form, match an application to a role, clear old applicants) because each had only its lane's few tools.
 *
 * `use_app_action` runs any of Company Chat's actions (lib/chat/tools.ts): the same functions, checks and role rules a
 * person's chat uses, so nothing here is a new way to change records.
 *
 * Who decides, through the gate under the agent's catalog action `<agent>.app_action`:
 *  - in agent chat, the person's own request is the go-ahead, as in Company Chat: an action runs as that person, with
 *    their role, when Chat would run it for them without a confirmation;
 *  - an action Chat asks a person to confirm (sending for signature, publishing a reply, a dispatch offer...) becomes an
 *    approval with Chat's own preview;
 *  - work the agent started on its own (an event, a schedule, another agent) always waits for a person;
 *  - while a run carries outside content (an email, an application, a web page) every action waits for a person, so
 *    what someone outside wrote can never make an agent act;
 *  - the Owner can set `<agent>.app_action` to "Ask me first" or off in Agent permissions.
 */
import type { Doc, Id } from "../../_generated/dataModel";
import { roleAllows, ALL_TOOLS, areaBlock, checkInput, specialistBlock, type ChatTool, type Outcome, type ToolCtx as ChatToolCtx } from "../../lib/chat/tools";
import type { Field } from "../../lib/chat/fields";
import type { Role } from "../../lib/roles";
import type { Agent } from "../../lib/statuses";
import { defineTool, type AgentTool, type Executed, type Review, type ToolCtx } from "../runtime/tool";
import { chatCtxFor, ownerOf } from "./workspace";

/**
 * Chat actions not offered: the applicant brief tools work on one Company Chat conversation's applicant files, and
 * hand_to_agent is Company Chat's way to reach an agent (agents use ask_agent). Every other action is offered; the
 * ones that belong to a chat conversation run with the agent's run as their origin (workspace.ts chatCtxFor,
 * lib/chat/origin.ts), so drafts, agreements and research are recorded as the agent's.
 */
const NOT_OFFERED = new Set(["prepare_applicant_brief", "correct_applicant_brief", "hand_to_agent"]);

export const APP_ACTIONS: readonly ChatTool[] = ALL_TOOLS.filter((tool) => (tool.kind === "write" || tool.kind === "draft") && !NOT_OFFERED.has(tool.name));
/**
 * Marketing only drafts: it never publishes, launches or sends (convex/marketingReadOnly.test.ts). Its own campaign
 * draft and content plan start drafting work and nothing more, and each waits for a person's approval first.
 */
export const MARKETING_DRAFTING = new Set(["draft_marketing_campaign", "plan_marketing_content"]);
const DRAFT_ONLY: readonly ChatTool[] = APP_ACTIONS.filter((tool) => tool.kind === "draft" || MARKETING_DRAFTING.has(tool.name));

function signature(tool: ChatTool): string {
  const args = Object.entries(tool.input.properties).map(([key, field]: [string, Field]) => `${key}${field.optional ? "?" : ""}`);
  return `${tool.name}(${args.join(", ")})`;
}

const catalog = (tools: readonly ChatTool[]) => tools.map((tool) => `- ${signature(tool)}${tool.confirm ? " [needs approval]" : ""}: ${tool.description.split(/(?<=\.)\s/)[0].slice(0, 150)}`).join("\n");

type Acting = { member: Doc<"members">; role: Role; requested: boolean };

/** Who the action runs as, and whether a person asked for it: the person whose message the run works on (agentRuns.requestedBy, set by agent chat and Selestial AI), read now with their current role. */
async function actingFor(ctx: ToolCtx): Promise<Acting | null> {
  const memberId = ctx.approvedBy ?? ctx.run.requestedBy?.memberId;
  if (memberId) {
    const member = await ctx.db.get(memberId);
    if (member && member.companyId === ctx.run.companyId && member.status === "active") {
      // Outside content in the run (an email, an application) never stands in for the person's request.
      return { member, role: member.role, requested: Boolean(ctx.run.requestedBy) && !(ctx.run.untrusted?.length ?? 0) };
    }
  }
  const owner = await ownerOf(ctx);
  return owner ? { member: owner, role: "owner", requested: false } : null;
}

function chatCtxOf(ctx: ToolCtx, acting: Acting): ChatToolCtx {
  return chatCtxFor(ctx, acting.member, acting.role);
}

type Prepared = { tool: ChatTool; args: Record<string, unknown>; acting: Acting } | { why: string };

async function prepare(ctx: ToolCtx, tools: readonly ChatTool[], input: Record<string, unknown>): Promise<Prepared> {
  const tool = tools.find((candidate) => candidate.name === input.tool);
  if (!tool) return { why: `There is no action "${String(input.tool)}" here.` };
  let raw: unknown = {};
  if (typeof input.arguments === "string" && input.arguments.trim()) {
    try {
      raw = JSON.parse(input.arguments);
    } catch {
      return { why: "arguments is not valid JSON." };
    }
  }
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return { why: "arguments must be a JSON object." };
  let args: Record<string, unknown>;
  try {
    args = checkInput(tool, raw);
  } catch (error) {
    return { why: `${signature(tool)}: ${error instanceof Error ? error.message : "the arguments don't fit."}` };
  }
  const acting = await actingFor(ctx);
  if (!acting) return { why: "The company has no Owner on record." };
  if (!roleAllows(acting.role, tool.minimumRole)) return { why: `Only ${tool.minimumRole === "owner" ? "the Owner" : "a manager or the Owner"} can do this, and ${acting.member.name || "the person asking"} is ${acting.role === "office" ? "office staff" : `a ${acting.role}`}.` };
  const blocked = specialistBlock(ctx.company, tool) ?? areaBlock(acting.member, acting.role, tool);
  if (blocked) return { why: blocked };
  return { tool, args, acting };
}

function executed(outcome: Outcome): Executed {
  switch (outcome.status) {
    case "done":
    case "proposed":
      return { ok: true, summary: outcome.summary.slice(0, 300), result: { ...outcome.data, ...(outcome.link ? { link: outcome.link.href } : {}), ...(outcome.record ? { record: outcome.record } : {}) } };
    case "refused":
    case "unavailable":
      return { ok: false, why: outcome.why };
    case "needs_approval":
      return { ok: false, why: `This needs approval first: ${outcome.preview.summary}` };
    case "deferred":
      return { ok: false, why: "That one only runs in Company Chat." };
  }
}

export function appActionTool(agent: Agent): AgentTool {
  const tools = agent === "marketing" ? DRAFT_ONLY : APP_ACTIONS;
  return defineTool({
    name: "use_app_action",
    agent,
    description: `Do things in Selestial beyond your own tools, as Company Chat would for the person asking: create and edit records, drafts, booking forms, hiring needs, offers, tasks and more. In chat, what the person asked for runs at once; anything marked [needs approval], and anything you start on your own, goes to a person first. Pick one and pass its arguments as a JSON object.\n${catalog(tools)}`,
    risk: "internal_write",
    action: `${agent}.app_action`,
    input: {
      type: "object",
      properties: {
        tool: { type: "string", enum: tools.map((tool) => tool.name) },
        arguments: { type: "string", max: 6000, optional: true, description: "The arguments as a JSON object." },
      },
    },
    async review(ctx, input): Promise<Review> {
      const prepared = await prepare(ctx, tools, input);
      if ("why" in prepared) return { summary: `Use ${String(input.tool)}`, refuse: prepared.why };
      const { tool, args, acting } = prepared;
      let summary = `${tool.label}: ${signature(tool)}`;
      let bindsTo: string | undefined;
      if (tool.confirm && tool.preview) {
        const preview = await tool.preview(chatCtxOf(ctx, acting), args);
        if (preview.status === "refused" || preview.status === "unavailable") return { summary, refuse: preview.why };
        if (preview.status === "needs_approval") {
          summary = [preview.preview.summary, ...preview.preview.lines].join(" · ");
          // The approval is of this preview: once what it would change differs, it no longer applies (runtime/approvals.ts).
          bindsTo = preview.preview.bindsTo;
        }
      }
      const ownerOnly = tool.minimumRole === "owner";
      if (tool.confirm) return { summary: summary.slice(0, 900), propose: "Company Chat asks a person to confirm this, so a person approves it.", ownerOnly, ...(bindsTo ? { bindsTo } : {}) };
      if (!acting.requested) return { summary: summary.slice(0, 900), propose: "Nobody asked for this in chat, so a person approves it first.", ownerOnly };
      return { summary: summary.slice(0, 900) };
    },
    async execute(ctx, input) {
      const prepared = await prepare(ctx, tools, input);
      if ("why" in prepared) return { ok: false, why: prepared.why };
      return executed(await prepared.tool.run(chatCtxOf(ctx, prepared.acting), prepared.args));
    },
  });
}
