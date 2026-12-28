/**
 * Learning from approvals: when a person keeps approving the same kind of work exactly as an agent wrote it, asking
 * again teaches nobody anything. After a run of clean approvals the Owner is offered, once, to let the agent do it on
 * its own (docs/foundation/07-agent-controls.md).
 *
 * An offer changes nothing by itself: the level moves only when the Owner says yes, through the same policy change
 * Agent Controls makes. Every other hold stays after it (prices the rules did not produce, someone not on the record,
 * send limits, opt-outs, quiet hours). Never offered: money, what a person decides every time, declining an
 * applicant, and anything already switched off.
 */
import type { Doc } from "../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../_generated/server";
import { ACTIONS, rank, type ActionDef, type Level } from "../permissionCatalog";
import type { Agent } from "../statuses";
import { capabilityOf } from "./capabilities";
import { permissionRows, refusal, snapshotOf } from "./policy";

/** Clean approvals in a row before the first offer. */
export const EARNED_AFTER = 5;
/** And before the next one, once the Owner chose to keep being asked. */
export const EARNED_AGAIN_AFTER = 20;

/** Decided under counsel's caution or on a person's own judgment, so a run of yeses is no reason to stop asking. */
const NEVER_OFFERED = new Set(["recruiter.decline_fixed_requirement"]);

export type EarnedOffer = { action: string; agent: Agent; label: string; approvals: number; to: Level };

function offerable(def: ActionDef): boolean {
  return def.outsider && !def.money && !NEVER_OFFERED.has(def.key) && rank(def.standard) > rank("propose") && rank(def.ceiling) > rank("propose") && capabilityOf(def.key).implemented;
}

/** What each agent has earned the Owner's offer to do without asking, from the decisions on record. */
export async function earnedOffers(ctx: QueryCtx | MutationCtx, company: Doc<"companies">, now: number): Promise<EarnedOffer[]> {
  const rows = await permissionRows(ctx, company._id);
  const offers: EarnedOffer[] = [];
  for (const def of ACTIONS) {
    if (!offerable(def) || company.pausedAgents.includes(def.agent)) continue;
    const row = rows.get(def.key);
    const snap = snapshotOf(def, row);
    const to = rank(def.standard) > rank(def.ceiling) ? def.ceiling : def.standard;
    if (snap.level !== "propose" || refusal(def, { level: to }, now)) continue;
    const needed = row?.keepAskingAt !== undefined ? EARNED_AGAIN_AFTER : EARNED_AFTER;
    // Only decisions made since the Owner last set this: choosing Ask me first again starts the count again.
    const since = Math.max(row?.updatedAt ?? 0, row?.keepAskingAt ?? 0);
    let clean = 0;
    for await (const approval of ctx.db
      .query("approvals")
      .withIndex("by_company_action_created", (q) => q.eq("companyId", company._id).eq("action", def.key).gt("createdAt", since))
      .order("desc")) {
      if (approval.status === "pending" || approval.status === "expired") continue;
      // Changed or skipped: the agent didn't have it right, so the run ends there.
      if (approval.status !== "approved") break;
      clean += 1;
      if (clean >= needed) break;
    }
    if (clean >= needed) offers.push({ action: def.key, agent: def.agent, label: def.label, approvals: clean, to });
  }
  return offers;
}
