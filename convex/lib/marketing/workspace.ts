/**
 * Marketing's workspace changes that Chat's tools share with the screens: starting a campaign from the company's
 * records, and handing a question to another agent as a task in its queue.
 */
import type { Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../_generated/server";
import { userError } from "../errors";
import { byMember, recordEvent } from "../events";
import { openTask } from "../taskState";
import { requireWorkspace } from "./access";
import { ownedCampaign, prefilledStages, startVersion } from "./campaigns";
import { newTrackingCode } from "./records";
import { cleanStage } from "./stages";
import { CHANNEL_WORDS, GOAL_WORDS, type Channel, type HandoffAgent } from "./spec";

const DAY = 24 * 60 * 60 * 1000;
type Ctx = QueryCtx | MutationCtx;
const line = (value: string | undefined, max: number) => (value ?? "").replace(/\s+/g, " ").trim().slice(0, max);

/** Shared with Chat's tool: a campaign that starts from the company's records, with its first version. */
export async function createCampaignFor(
  ctx: MutationCtx & { company: Doc<"companies">; companyId: Id<"companies">; member: Doc<"members"> },
  args: { name?: string; goal?: Doc<"marketingCampaigns">["goal"]; serviceKind?: Doc<"marketingCampaigns">["serviceKind"]; channel?: Channel; postalCodes?: string[] },
): Promise<Id<"marketingCampaigns">> {
  requireWorkspace(ctx.company);
  const open = await ctx.db
    .query("marketingCampaigns")
    .withIndex("by_company_updated", (q) => q.eq("companyId", ctx.companyId))
    .take(501);
  if (open.filter((c) => c.state !== "archived").length >= 500) throw userError("Up to 500 campaigns that aren't archived. Archive old ones first.", "limit");
  const now = Date.now();
  const { stages, marks } = await prefilledStages(ctx, ctx.company, { goal: args.goal, serviceKind: args.serviceKind, channel: args.channel }, now);
  if (args.postalCodes?.length) stages.audience = cleanStage("audience", { ...stages.audience, postalCodes: args.postalCodes });
  const name = line(args.name, 120) || [args.goal ? GOAL_WORDS[args.goal] : "New campaign", args.channel ? CHANNEL_WORDS[args.channel].split(" (")[0] : null].filter(Boolean).join(" · ");
  const id = await ctx.db.insert("marketingCampaigns", {
    companyId: ctx.companyId,
    name,
    ...(stages.goal.goal ? { goal: stages.goal.goal } : {}),
    ...(stages.goal.serviceKind ? { serviceKind: stages.goal.serviceKind } : {}),
    ...(stages.channel.channel ? { channel: stages.channel.channel } : {}),
    trackingCode: await newTrackingCode(ctx, ctx.companyId),
    state: "draft",
    platform: { status: "not_launched", source: "none" },
    createdBy: ctx.member._id,
    createdAt: now,
    updatedAt: now,
  });
  await startVersion(ctx, (await ctx.db.get(id))!, stages, marks, { origin: "person", by: ctx.member._id, note: "Started from your records." });
  await recordEvent(ctx, { companyId: ctx.companyId, type: "marketing.campaign_created", actor: byMember(ctx), subject: { table: "marketingCampaigns", id }, data: { channel: stages.channel.channel ?? null, goal: stages.goal.goal ?? null } });
  return id;
}

export const HANDOFF_NAMES: Record<HandoffAgent, string> = { sales: "Sales", dispatch: "Dispatch", retention: "Retention", quality: "Quality", "customer-care": "Customer Care", recruiter: "Recruiter" };

export async function handoffView(ctx: Ctx, row: Doc<"marketingHandoffs">) {
  const task = row.taskId ? await ctx.db.get(row.taskId) : null;
  const fromTask = task && task.companyId === row.companyId ? (task.status === "done" ? "done" : task.status === "cancelled" ? "declined" : task.status === "open" ? "open" : "acknowledged") : row.status;
  return { id: row._id, campaignId: row.campaignId ?? null, to: row.to, toName: HANDOFF_NAMES[row.to as HandoffAgent] ?? row.to, request: row.request, evidence: row.evidence, status: fromTask, result: row.result ?? null, taskId: row.taskId ?? null, createdAt: row.createdAt };
}

/** Shared with Chat: a request to another agent, as a task in its queue and a record here of what became of it. */
export async function handOffFor(
  ctx: MutationCtx & { companyId: Id<"companies">; company: Doc<"companies"> },
  input: { campaignId?: Id<"marketingCampaigns">; to: HandoffAgent; request: string; evidence: string[]; actor: Doc<"marketingHandoffs">["actor"] },
): Promise<Id<"marketingHandoffs">> {
  requireWorkspace(ctx.company);
  if (input.campaignId) await ownedCampaign(ctx, input.campaignId);
  const request = line(input.request, 500);
  if (request.length < 5) throw userError("Say what Marketing is asking for.");
  const evidence = input.evidence.map((e) => line(e, 300)).filter(Boolean).slice(0, 5);
  const now = Date.now();
  const id = await ctx.db.insert("marketingHandoffs", { companyId: ctx.companyId, ...(input.campaignId ? { campaignId: input.campaignId } : {}), to: input.to, request, evidence, status: "open", actor: input.actor, createdAt: now, updatedAt: now });
  const taskId = await openTask(ctx, {
    companyId: ctx.companyId,
    agent: input.to,
    title: line(`Marketing asks: ${request}`, 200),
    nextAction: line(`${request}${evidence.length ? ` Evidence: ${evidence.join(" ")}` : ""}`, 500),
    dueAt: now + 2 * DAY,
    completionCondition: "Answer Marketing's request, or decline it with a reason.",
    key: `marketing-handoff:${id}`,
    actor: input.actor,
  });
  await ctx.db.patch(id, { taskId });
  await recordEvent(ctx, { companyId: ctx.companyId, type: "marketing.handed_off", actor: input.actor, subject: { table: "marketingHandoffs", id }, data: { to: input.to } });
  return id;
}

