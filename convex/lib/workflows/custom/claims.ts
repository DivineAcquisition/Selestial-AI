/**
 * Which records a company's own workflows are looking after, for the paths that do the same work by themselves
 * (docs/workflows/14-workspace-build.md, "One owner for each action"). While a workflow has a record's reminders, the
 * Playbook's reminders for that record stand aside, and so do the agent's own tools; every other record is untouched.
 *
 * A finished or stopped run keeps the record: its owner said how many reminders there are, and a person decides what
 * comes next. Work that has to happen whatever became of the run (finding cover, handing a prospect over) is only kept
 * while the run is open.
 */
import type { Doc } from "../../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../../_generated/server";
import { workflowsOn } from "../../dispatch/coverRule";
import type { Owned } from "../ownership";
import { OPEN_RUNS } from "./schema";

type Ctx = QueryCtx | MutationCtx;
export type Claim = "application.reminders" | "quote.follow_up" | "proposal.follow_up" | "inquiry.follow_up" | "cover.search" | "visit.client_updates" | "client.check_in" | "prospect.hand_off";

const WHILE_OPEN: readonly string[] = ["cover.search", "prospect.hand_off"];

/** Whether this run has this work for its record now. */
export const keeps = (run: Pick<Doc<"customWorkflowRuns">, "status" | "claims">, claim: string): boolean => run.status !== "skipped" && run.claims.includes(claim) && (!WHILE_OPEN.includes(claim) || OPEN_RUNS.includes(run.status));

/** The run that has this work for this record, or null. A company that never published its own workflow is asked nothing more than its own row. */
export async function claimedRun(ctx: Ctx, company: Pick<Doc<"companies">, "_id" | "workflows" | "customWorkflows">, recordId: string, claim: Claim): Promise<Doc<"customWorkflowRuns"> | null> {
  if (!company.customWorkflows || !workflowsOn(company)) return null;
  const runs = await ctx.db
    .query("customWorkflowRuns")
    .withIndex("by_company_record", (q) => q.eq("companyId", company._id).eq("recordId", recordId))
    .order("desc")
    .take(30);
  return runs.find((run) => keeps(run, claim)) ?? null;
}

/** The same, as the runtime's tools and the older paths are told it. */
export const ownerOf = async (ctx: Ctx, run: Doc<"customWorkflowRuns">): Promise<Owned> => ({ workflow: (await ctx.db.get(run.workflowId))?.name ?? "Your workflow", revision: run.revision });

export async function claimedBy(ctx: Ctx, company: Pick<Doc<"companies">, "_id" | "workflows" | "customWorkflows">, recordId: string | undefined, claim: Claim): Promise<Owned | null> {
  if (!recordId) return null;
  const run = await claimedRun(ctx, company, recordId, claim);
  if (!run) return null;
  return ownerOf(ctx, run);
}
