/**
 * Conflicts between objectives (phase 6), checked whenever a plan card is built, so before a draft is saved, started
 * or changed:
 *
 *  - A duplicate blocks: one active or paused objective per measure. Two would steer the same agent on the same
 *    records and double-count nothing but attention. Hiring objectives are duplicates when they share a hiring role or
 *    any ZIP code. The person changes the existing one instead, or stops it first.
 *  - A tension is said plainly but doesn't block: more demand (Marketing, Prospector, Sales) while visit coverage is
 *    under its standard or Dispatch already sees a staffing shortage. The existing Dispatch → Recruiter handoff stays
 *    the only staffing path; nothing here opens a second one.
 *
 * Titles of revenue objectives are never shown here: the person planning may not be the Owner (decision D18).
 */
import type { Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../_generated/server";
import { openShortage } from "./dispatch";
import { isMoney } from "./visibility";

type Ctx = QueryCtx | MutationCtx;
export type ConflictNeed = { kind: "locked"; words: string; href?: string } | { kind: "note"; words: string; href?: string };

const DEMAND = new Set(["marketing.campaign_bookings", "prospector.walkthroughs", "sales.net_recurring"]);

type Scope = { kind: string; needId?: Id<"hiringNeeds">; zips?: string[] };

/** Whether two plans measure the same thing. Pure. */
export function duplicates(a: Scope, b: Scope): boolean {
  if (a.kind !== b.kind) return false;
  if (a.kind !== "recruiter.ready_cleaners") return true;
  if (a.needId && b.needId && a.needId === b.needId) return true;
  const zips = new Set(a.zips ?? []);
  return (b.zips ?? []).some((zip) => zips.has(zip));
}

const name = (objective: Pick<Doc<"objectives">, "title" | "metric">) => (isMoney(objective) ? "a revenue objective" : `“${objective.title}”`);

export async function conflictsFor(ctx: Ctx, companyId: Id<"companies">, scope: Scope, self?: Id<"objectives">): Promise<ConflictNeed[]> {
  const others: Doc<"objectives">[] = [];
  for (const state of ["active", "paused"] as const) {
    others.push(
      ...(await ctx.db
        .query("objectives")
        .withIndex("by_company_state_updated", (q) => q.eq("companyId", companyId).eq("state", state))
        .take(50)),
    );
  }
  const needs: ConflictNeed[] = [];
  for (const other of others) {
    if (other._id === self) continue;
    if (other.kind === scope.kind) {
      const revision = await ctx.db
        .query("objectiveRevisions")
        .withIndex("by_objective_revision", (q) => q.eq("objectiveId", other._id).eq("revision", other.revision))
        .first();
      if (!revision || !duplicates(scope, revision.scope as Scope)) continue;
      needs.push({ kind: "locked", words: `${name(other)} already measures this and is ${other.state}. Change that one, or stop it first, so two objectives don't steer the same work.`, href: `/app/objectives/${other._id}` });
    } else if (DEMAND.has(scope.kind) && other.kind === "dispatch.coverage" && other.state === "active" && (other.health === "behind" || other.health === "at_risk")) {
      needs.push({ kind: "note", words: `Visit coverage is under its standard right now (${name(other)}). More bookings add visits to cover; Dispatch and its staffing handoff to Recruiter stay on it.`, href: `/app/objectives/${other._id}` });
    }
  }
  if (DEMAND.has(scope.kind) && !needs.some((need) => need.kind === "note")) {
    const shortage = await openShortage(ctx, companyId);
    if (shortage) needs.push({ kind: "note", words: `Dispatch already sees a staffing shortage (${shortage.title}). More bookings add visits to cover; any staffing request goes through Dispatch's usual handoff to Recruiter.`, href: "/app/agents/dispatch" });
  }
  return needs;
}
