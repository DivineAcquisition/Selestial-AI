/**
 * The one approval queue (brief, sections 2 and 7). An agent on Propose prepares an action and its
 * reason; a person approves, changes or skips it. Owners and Managers decide. Agents cannot: there is no
 * public function that creates or decides an approval on an agent's word.
 */
import { ConvexError, v } from "convex/values";

import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import { internalMutation, type MutationCtx } from "./_generated/server";
import { AGENT_AREAS } from "./agents/runtime/person";
import { owned } from "./lib/access";
import { refuseChange } from "./lib/areas";
import { requestApproval } from "./lib/approvalQueue";
import { decisionNote, needsOneByOne, reasonsFor, type DecisionReason } from "./lib/approvalReasons";
import { keepAvoidRule } from "./approvalRules";
import { managerMutation, managerQuery, type MemberAccess } from "./lib/builders";
import { departmentOf } from "./lib/departments";
import { actionDef } from "./lib/permissionCatalog";
import type { UserErrorData } from "./lib/errors";
import { afterDecision, afterExpiry, type CarriedOut } from "./lib/dispatch/workflow";
import { isOwner } from "./lib/roles";
import { afterMarketingDecision, afterMarketingExpiry, isMarketingProposal, marketingOwnerOnly } from "./lib/marketing/execution";
import { afterSalesDecision, afterSalesExpiry } from "./bookings";
import { afterAgentDecision, afterAgentExpiry, isAgentProposal } from "./lib/sales/agentApprovals";
import { afterPlanDecision, afterPlanExpiry } from "./plans";
import { afterProposalDecision } from "./proposals";
import { decided as workflowDecided } from "./lib/workflows/custom/runner";
import { afterRecruiterDecision, afterRecruiterExpiry, isRecruiterProposal } from "./lib/recruiter/approvals";
import { afterFollowUpDecision, afterFollowUpExpiry } from "./lib/cleaners/followUps";
import { afterRetentionDecision, afterRetentionExpiry, isRetentionProposal, ownerOnly } from "./lib/retention/approvals";
import { afterQualityDecision, afterQualityExpiry, isQualityProposal } from "./lib/quality/approvals";
import { afterCareDecision, afterCareExpiry, isCareProposal } from "./lib/clientCare/approvals";
import { afterProspectorDecision, afterProspectorExpiry, isProspectorProposal } from "./lib/prospector/approvals";
import { afterJobberDecision, afterJobberExpiry, isJobberProposal } from "./jobberActions";
import { afterRuntimeDecision, afterRuntimeExpiry, isRuntimeProposal } from "./agents/runtime/approvals";
import { userError } from "./lib/errors";
import { mayDecide } from "./lib/controls/readiness";
import { earnedTrust } from "./lib/controls/trust";
import { byMember, recordEvent } from "./lib/events";
import { approvalStatusValidator } from "./lib/statuses";
import { optionalText } from "./lib/text";
import { aboutValidator, proposalValidator } from "./schema";

export { requestApproval } from "./lib/approvalQueue";

export const request = internalMutation({
  args: {
    companyId: v.id("companies"),
    action: v.string(),
    summary: v.string(),
    reason: v.string(),
    decideBy: v.number(),
    authorizes: v.optional(v.string()),
    ifWaiting: v.optional(v.string()),
    proposal: v.optional(proposalValidator),
    about: v.optional(aboutValidator),
    taskId: v.optional(v.id("tasks")),
    suggestedReasons: v.optional(v.object({ skip: v.optional(v.array(v.object({ code: v.string(), label: v.string() }))), change: v.optional(v.array(v.object({ code: v.string(), label: v.string() }))) })),
  },
  handler: async (ctx, args) => requestApproval(ctx, args),
});

export const list = managerQuery({
  args: { status: v.optional(approvalStatusValidator) },
  handler: async (ctx, args) =>
    ctx.db
      .query("approvals")
      .withIndex("by_company_status_decideBy", (q) => q.eq("companyId", ctx.companyId).eq("status", args.status ?? "pending"))
      .take(200),
});

/** Work an agent still asks about though the last several were all approved as proposed. The Owner may let it stop asking (permissions.set). */
export const trusted = managerQuery({
  args: { asOf: v.number() },
  handler: async (ctx, args) => earnedTrust(ctx, ctx.company, args.asOf),
});

export const get = managerQuery({
  args: { approvalId: v.id("approvals") },
  handler: async (ctx, args) => owned(ctx, args.approvalId),
});

/**
 * approved: do it as proposed. changed: the person does it their way, and says how. skipped: do not do it.
 * A proposal that carries its action as data is carried out here, in the same step, after every check is
 * run again. The answer says whether it was carried out, and why not if it was not. A proposal without
 * one is a recommendation: deciding records the decision and a person carries it out.
 */
export const decide = managerMutation({
  anyArea: true,
  args: {
    approvalId: v.id("approvals"),
    decision: v.union(v.literal("approved"), v.literal("changed"), v.literal("skipped")),
    /** One of the reasons offered for this proposal (reasonsFor). The note then adds to it. */
    reasonCode: v.optional(v.string()),
    note: v.optional(v.string()),
    /** Keep the reason as a standing rule. Only a reason that offers one (its `remember` words) can be kept. */
    remember: v.optional(v.boolean()),
  },
  handler: async (ctx, args): Promise<{ carriedOut: CarriedOut | null }> => {
    const approval = await owned(ctx, args.approvalId);
    const checked = await checkDecision(ctx, approval, args);
    return applyDecision(ctx, approval, args, checked);
  },
});

type DecisionInput = { decision: "approved" | "changed" | "skipped"; reasonCode?: string; note?: string; remember?: boolean };

/**
 * One decision made from another screen (the Inbox's inline drafts), with exactly the rules `decide` applies. A
 * refusal throws, so the caller's whole change is undone with it.
 */
export async function decideOne(ctx: MutationCtx & MemberAccess, approvalId: Id<"approvals">, args: DecisionInput): Promise<{ carriedOut: CarriedOut | null }> {
  const approval = await owned(ctx, approvalId);
  const checked = await checkDecision(ctx, approval, args);
  return applyDecision(ctx, approval, args, checked);
}
type Checked = { reason: DecisionReason | null; note: string | undefined };

/**
 * Every rule that can refuse a decision, run before anything is written. A refusal here leaves the
 * approval and everything around it exactly as it was, so a batch can turn one item away and go on.
 */
async function checkDecision(ctx: MutationCtx & MemberAccess, approval: Doc<"approvals">, args: DecisionInput): Promise<Checked> {
  if (approval.status !== "pending") throw userError(`This was already ${approval.status}.`);
  // Deciding is doing: the agent's work has to be in the areas the Owner gave this person.
  refuseChange(ctx.member, ctx.role, AGENT_AREAS[approval.agent]);
  // Who decides is the Owner's routing for this action (Agent Controls). It never lets anyone past an owner-only rule below.
  const routed = await mayDecide(ctx, ctx.company, approval.action, ctx.member);
  if (!routed.ok) throw userError(routed.words, "not_allowed");
  const owner = ownerDecides(approval, args.decision);
  if (owner && !isOwner(ctx.role)) throw userError(owner);
  const words = optionalText(args.note, "The note", 2000);
  let reason: DecisionReason | null = null;
  if (args.reasonCode !== undefined) {
    if (args.decision === "approved") throw userError("Approving takes no reason.");
    const offered = reasonsFor(approval)[args.decision === "changed" ? "change" : "skip"];
    reason = offered.find((row) => row.code === args.reasonCode) ?? null;
    if (!reason) throw userError("Choose one of the reasons offered, or write your own.");
  }
  const note = decisionNote(reason, words);
  if (args.decision === "changed" && !note) throw userError("Say what to change.");
  if (args.remember && !reason?.remember) throw userError("That reason cannot be kept as a standing rule.");
  return { reason, note };
}

/** Why only the Owner may make this decision, or null. */
function ownerDecides(approval: Doc<"approvals">, decision: DecisionInput["decision"]): string | null {
  // Prices are the Owner's: a changed price, a recurring price change and custom proposal rates wait for them.
  const kind = approval.proposal?.kind;
  if (kind === "sales_price_override" || kind === "plan_change" || kind === "proposal_rates") return "Only the Owner decides price changes.";
  // An agent's message naming a price the rules did not produce, and anything that moves money, wait for the Owner too.
  if (approval.proposal?.kind === "agent_runtime" && approval.proposal.ownerOnly) return "Only the Owner decides prices and money the agent proposed.";
  if (kind === "retention_action" && ownerOnly(approval) && decision === "approved") return "Only the Owner approves refunds and compensation above the limit.";
  // The first-email review is the Owner's one check on Prospector's writing (docs/prospector/01-decisions.md, decision 7).
  if (approval.proposal?.kind === "prospector_outreach" && approval.proposal.firstReview) return "Only the Owner reviews Prospector's first email.";
  // Ad spend is the Owner's: turning a campaign on, back on, or to a new budget (docs/marketing/02-execution.md).
  if (marketingOwnerOnly(approval) && decision === "approved") return "Only the Owner approves ad spending.";
  return null;
}

async function applyDecision(ctx: MutationCtx & MemberAccess, approval: Doc<"approvals">, args: DecisionInput, { reason, note }: Checked): Promise<{ carriedOut: CarriedOut | null }> {
  const kind = approval.proposal?.kind;
  // The rule is in place before the agent looks again below, so its next proposal already follows it.
  if (args.remember && note && approval.proposal?.kind === "offer_assignment") await keepAvoidRule(ctx, approval, approval.proposal, note);
  const decided = { status: args.decision, decidedBy: ctx.member._id, decidedAt: Date.now(), note, ...(reason ? { reasonCode: reason.code } : {}) };
  await ctx.db.patch(approval._id, decided);
  await recordEvent(ctx, { companyId: ctx.companyId, type: `approval.${args.decision}`, actor: byMember(ctx), subject: { table: "approvals", id: approval._id }, data: { action: approval.action, ...(reason ? { reasonCode: reason.code } : {}) } });
  const decidedApproval = { ...approval, ...decided };
  // Each agent carries out its own proposals. Whichever it is, every check runs again at this moment.
  if (approval.proposal?.kind === "send_cleaner_follow_up") {
    const result = await afterFollowUpDecision(ctx, decidedApproval, args.decision, byMember(ctx));
    const carriedOut = { ok: result.ok, detail: result.detail, at: Date.now() };
    await ctx.db.patch(approval._id, { carriedOut });
    return { carriedOut };
  }
  if (isRuntimeProposal(approval)) return { carriedOut: await afterRuntimeDecision(ctx, decidedApproval, args.decision, byMember(ctx)) };
  if (isRecruiterProposal(approval)) return { carriedOut: await afterRecruiterDecision(ctx, decidedApproval, args.decision, byMember(ctx)) };
  if (isAgentProposal(approval)) return { carriedOut: await afterAgentDecision(ctx, decidedApproval, args.decision, byMember(ctx)) };
  if (isRetentionProposal(approval)) return { carriedOut: await afterRetentionDecision(ctx, decidedApproval, args.decision, byMember(ctx)) };
  if (isQualityProposal(approval)) return { carriedOut: await afterQualityDecision(ctx, decidedApproval, args.decision, byMember(ctx)) };
  if (isCareProposal(approval)) return { carriedOut: await afterCareDecision(ctx, decidedApproval, args.decision, byMember(ctx)) };
  if (isProspectorProposal(approval)) return { carriedOut: await afterProspectorDecision(ctx, decidedApproval, args.decision, byMember(ctx)) };
  if (isJobberProposal(approval)) return { carriedOut: await afterJobberDecision(ctx, decidedApproval, args.decision, byMember(ctx)) };
  if (isMarketingProposal(approval)) return { carriedOut: await afterMarketingDecision(ctx, decidedApproval, args.decision, byMember(ctx)) };
  // A step of the company's own workflow: what was shown is what goes, if nothing about the record has changed since.
  if (kind === "workflow_step") {
    const carriedOut = await workflowDecided(ctx, decidedApproval, args.decision, ctx.member);
    await ctx.db.patch(approval._id, { carriedOut });
    return { carriedOut };
  }
  if (kind === "sales_payment_link" || kind === "sales_price_override" || kind === "plan_change" || kind === "proposal_rates") {
    const carriedOut = kind === "plan_change" ? await afterPlanDecision(ctx, decidedApproval, args.decision) : kind === "proposal_rates" ? await afterProposalDecision(ctx, decidedApproval, args.decision) : await afterSalesDecision(ctx, decidedApproval, args.decision);
    await ctx.db.patch(approval._id, { carriedOut });
    return { carriedOut };
  }
  return { carriedOut: await afterDecision(ctx, decidedApproval, args.decision, byMember(ctx)) };
}

const MAX_BATCH = 10;

export type BatchResult = { id: Id<"approvals">; ok: boolean; message?: string; carriedOut?: CarriedOut | null };

/**
 * Deciding up to ten approvals in one step, each with every check its own decision runs. One that is
 * refused (already decided, not this person's, needs reading one by one) is reported and the rest go on.
 */
export const decideMany = managerMutation({
  anyArea: true,
  args: {
    approvalIds: v.array(v.id("approvals")),
    decision: v.union(v.literal("approved"), v.literal("skipped")),
    reasonCode: v.optional(v.string()),
    note: v.optional(v.string()),
  },
  handler: async (ctx, args): Promise<BatchResult[]> => {
    if (args.approvalIds.length > MAX_BATCH) throw userError(`Decide at most ${MAX_BATCH} at a time.`);
    const out: BatchResult[] = [];
    for (const id of new Set(args.approvalIds)) {
      const approval = await ctx.db.get(id);
      if (!approval || approval.companyId !== ctx.companyId) {
        out.push({ id, ok: false, message: "This approval no longer exists." });
        continue;
      }
      if (args.decision === "approved" && needsOneByOne(approval)) {
        out.push({ id, ok: false, message: "This one needs to be reviewed on its own." });
        continue;
      }
      const input = { decision: args.decision, reasonCode: args.reasonCode, note: args.note };
      let checked: Checked;
      try {
        checked = await checkDecision(ctx, approval, input);
      } catch (caught) {
        if (!(caught instanceof ConvexError)) throw caught;
        out.push({ id, ok: false, message: (caught.data as UserErrorData).message });
        continue;
      }
      // Past the checks nothing is caught: a failure while carrying one out undoes the whole batch, never half of one.
      const { carriedOut } = await applyDecision(ctx, approval, input, checked);
      out.push({ id, ok: true, carriedOut });
    }
    return out;
  },
});

export type QueueGroup = {
  key: string;
  department: string;
  agent: Doc<"approvals">["agent"];
  actionLabel: string;
  count: number;
  earliestDeadline: number;
  overdue: number;
  samples: string[];
  ids: Id<"approvals">[];
  /** "review": prices, money above the limit or hiring outcomes, read one by one. */
  risk: "routine" | "review";
  canDecide: boolean;
  /** Why this person cannot decide these, when they cannot. */
  notYours: string | null;
  /** Skip reasons every approval in the group offers. */
  skipReasons: DecisionReason[];
};

const SUMMARY_LIMIT = 2000;

/** The whole pending queue in groups, by department and kind of action, read from the approvals alone so it stays cheap at any size. */
export const queueSummary = managerQuery({
  args: { asOf: v.number() },
  handler: async (ctx, args): Promise<{ total: number; overdue: number; groups: QueueGroup[]; truncated: boolean }> => {
    const pending = await ctx.db
      .query("approvals")
      .withIndex("by_company_status_decideBy", (q) => q.eq("companyId", ctx.companyId).eq("status", "pending"))
      .take(SUMMARY_LIMIT + 1);
    const truncated = pending.length > SUMMARY_LIMIT;
    const rows = pending.slice(0, SUMMARY_LIMIT);
    const routing = new Map<string, Awaited<ReturnType<typeof mayDecide>>>();
    const groups = new Map<string, QueueGroup>();
    for (const approval of rows) {
      const risk = needsOneByOne(approval) ? "review" : "routine";
      const key = `${approval.action}:${risk}`;
      if (!routing.has(approval.action)) routing.set(approval.action, await mayDecide(ctx, ctx.company, approval.action, ctx.member));
      const routed = routing.get(approval.action)!;
      const owner = ownerDecides(approval, "approved");
      const notYours = !routed.ok ? routed.words : owner && !isOwner(ctx.role) ? owner : null;
      const skip = reasonsFor(approval).skip.filter((reason) => !reason.suggested).map(({ code, label }) => ({ code, label }));
      let group = groups.get(key);
      if (!group) {
        group = { key, department: departmentOf(approval.agent).name, agent: approval.agent, actionLabel: actionDef(approval.action)?.label ?? approval.action, count: 0, earliestDeadline: approval.decideBy, overdue: 0, samples: [], ids: [], risk, canDecide: true, notYours: null, skipReasons: skip };
        groups.set(key, group);
      }
      group.count += 1;
      group.ids.push(approval._id);
      group.earliestDeadline = Math.min(group.earliestDeadline, approval.decideBy);
      if (approval.decideBy <= args.asOf) group.overdue += 1;
      if (group.samples.length < 5) group.samples.push(approval.summary);
      if (notYours) {
        group.canDecide = false;
        group.notYours = notYours;
      }
      group.skipReasons = group.skipReasons.filter((reason) => skip.some((row) => row.code === reason.code));
    }
    const list = [...groups.values()].sort((a, b) => a.department.localeCompare(b.department) || b.count - a.count || a.actionLabel.localeCompare(b.actionLabel));
    return { total: rows.length, overdue: list.reduce((sum, group) => sum + group.overdue, 0), groups: list, truncated };
  },
});

/**
 * Run on a schedule: a proposal nobody decided in time expires. It is never treated as approved. Each is a step of its own:
 * one whose follow-through fails is tried again by itself, where its failure is recorded for staff, and stops nobody else's.
 */
export const expireDue = internalMutation({
  args: { cursor: v.optional(v.string()), now: v.optional(v.number()) },
  handler: async (ctx, args): Promise<number> => {
    // The first page's time, carried through: Convex refuses a cursor once the range it was given for has moved.
    const now = args.now ?? Date.now();
    const page = await ctx.db
      .query("approvals")
      .withIndex("by_status_decideBy", (q) => q.eq("status", "pending").lt("decideBy", now))
      .paginate({ numItems: 100, cursor: args.cursor ?? null });
    for (const { _id: approvalId } of page.page) {
      try {
        await ctx.runMutation(internal.approvals.expireOne, { approvalId });
      } catch {
        await ctx.scheduler.runAfter(0, internal.approvals.expireOne, { approvalId });
      }
    }
    if (!page.isDone) await ctx.scheduler.runAfter(0, internal.approvals.expireDue, { cursor: page.continueCursor, now });
    return page.page.length;
  },
});

export const expireOne = internalMutation({
  args: { approvalId: v.id("approvals") },
  handler: async (ctx, args): Promise<void> => {
    const approval = await ctx.db.get(args.approvalId);
    if (!approval || approval.status !== "pending" || approval.decideBy >= Date.now()) return;
    await ctx.db.patch(approval._id, { status: "expired" });
    await recordEvent(ctx, { companyId: approval.companyId, type: "approval.expired", actor: { kind: "system" }, subject: { table: "approvals", id: approval._id }, data: { action: approval.action } });
    if (isRuntimeProposal(approval)) await afterRuntimeExpiry(ctx, { ...approval, status: "expired" });
    else if (approval.proposal?.kind === "send_cleaner_follow_up") await afterFollowUpExpiry(ctx, { ...approval, status: "expired" });
    else if (isRecruiterProposal(approval)) await afterRecruiterExpiry(ctx, { ...approval, status: "expired" });
    else if (approval.proposal?.kind === "sales_payment_link" || approval.proposal?.kind === "sales_price_override") await afterSalesExpiry(ctx, approval);
    else if (approval.proposal?.kind === "plan_change") await afterPlanExpiry(ctx, approval);
    else if (isAgentProposal(approval)) await afterAgentExpiry(ctx, { ...approval, status: "expired" });
    else if (isRetentionProposal(approval)) await afterRetentionExpiry(ctx, { ...approval, status: "expired" });
    else if (isQualityProposal(approval)) await afterQualityExpiry(ctx, { ...approval, status: "expired" });
    else if (isCareProposal(approval)) await afterCareExpiry(ctx, { ...approval, status: "expired" });
    else if (isProspectorProposal(approval)) await afterProspectorExpiry(ctx, { ...approval, status: "expired" });
    else if (isJobberProposal(approval)) await afterJobberExpiry(ctx, { ...approval, status: "expired" });
    else if (isMarketingProposal(approval)) await afterMarketingExpiry(ctx, { ...approval, status: "expired" });
    else if (approval.proposal?.kind === "workflow_step") await workflowDecided(ctx, { ...approval, status: "expired" }, "expired", null);
    else await afterExpiry(ctx, { ...approval, status: "expired" });
  },
});
