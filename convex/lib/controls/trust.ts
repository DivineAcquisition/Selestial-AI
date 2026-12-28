/**
 * What agents learn from the decisions people make about their work, and when to offer to stop asking
 * (docs/agents/runtime.md, "Learning from decisions").
 *
 *  - `decisionLessons`: before an agent works, how its recent proposals were received and why people said no, read from
 *    the company's own approvals. It changes how the agent writes and what it proposes; never what it may do.
 *  - `earnedTrust`: an action an Owner or Manager keeps approving exactly as proposed. Only the Owner can act on it: an
 *    agent never raises its own permission, and one "no" starts the count again.
 *
 * Both are read from the approvals every time, so there is nothing to keep in step and nothing to forget.
 */
import { redactText } from "../../agents/runtime/redact";
import type { Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../_generated/server";
import { AGENT_PROFILES } from "../departments";
import { ACTIONS, actionDef, rank } from "../permissionCatalog";
import type { Agent } from "../statuses";
import { permissionRows, refusal, snapshotOf } from "./policy";

type Ctx = QueryCtx | MutationCtx;
const DAY = 86_400_000;

/** Only recent decisions say what the company wants now. */
export const TRUST_WINDOW_DAYS = 60;
/** This many approved in a row, as proposed, before offering to stop asking. */
export const TRUST_STREAK = 8;
/** The most decisions of each kind read, and reasons shown to an agent. */
const READ = 200;
const REASONS = 8;

/** What people decided lately, newest first. Expired ones are left out: nobody decided them. */
async function decided(ctx: Ctx, companyId: Id<"companies">, now: number): Promise<Doc<"approvals">[]> {
  const rows: Doc<"approvals">[] = [];
  for (const status of ["approved", "changed", "skipped"] as const) {
    rows.push(
      ...(await ctx.db
        .query("approvals")
        .withIndex("by_company_status_decideBy", (q) => q.eq("companyId", companyId).eq("status", status).gt("decideBy", now - TRUST_WINDOW_DAYS * DAY))
        .order("desc")
        .take(READ)),
    );
  }
  return rows.filter((row) => row.decidedBy !== undefined && row.decidedAt !== undefined && row.decidedAt > now - TRUST_WINDOW_DAYS * DAY).sort((a, b) => b.decidedAt! - a.decidedAt!);
}

function byAction(rows: Doc<"approvals">[]): Map<string, Doc<"approvals">[]> {
  const out = new Map<string, Doc<"approvals">[]>();
  for (const row of rows) out.set(row.action, [...(out.get(row.action) ?? []), row]);
  return out;
}

export const LESSONS_RULE = "How people here decided your recent proposals. Follow the pattern: write it the way they approve, and don't propose again what they turn down. Each reason was about one piece of work, so use it only where it fits, and never repeat one, or mention another customer, in a message.";

/** Lines for the agent's prompt, or none when nobody has decided anything of its lately. */
export async function decisionLessons(ctx: Ctx, companyId: Id<"companies">, agent: Agent, now: number): Promise<string[]> {
  const rows = (await decided(ctx, companyId, now)).filter((row) => row.agent === agent);
  if (!rows.length) return [];
  const lines = [LESSONS_RULE];
  for (const [action, list] of byAction(rows)) {
    const label = actionDef(action)?.label ?? action;
    const approved = list.filter((row) => row.status === "approved").length;
    lines.push(`[decisions] ${label}: ${approved} of the last ${list.length} approved as proposed.`);
  }
  let reasons = 0;
  for (const row of rows) {
    if (row.status === "approved" || !row.note?.trim()) continue;
    lines.push(`[decision · ${row.status === "changed" ? "done their own way" : "declined"}] ${actionDef(row.action)?.label ?? row.action}: ${redactText(row.note.trim()).slice(0, 240)}`);
    if (++reasons >= REASONS) break;
  }
  return lines;
}

export type EarnedTrust = { action: string; agent: Agent; agentName: string; label: string; approvedInARow: number };

/**
 * Actions still set to Ask me first whose last TRUST_STREAK or more decisions were all "yes", unchanged, and went
 * through. Never one that moves money, or that no permission can raise.
 */
export async function earnedTrust(ctx: Ctx, company: Doc<"companies">, now: number): Promise<EarnedTrust[]> {
  const candidates = byAction(await decided(ctx, company._id, now));
  if (![...candidates.values()].some((list) => list.length >= TRUST_STREAK)) return [];
  const settings = await permissionRows(ctx, company._id);
  const out: EarnedTrust[] = [];
  for (const def of ACTIONS) {
    const row = settings.get(def.key);
    // The Owner's own choice of Ask me first is respected: only what was decided since it was made counts.
    const list = candidates.get(def.key)?.filter((decision) => decision.decidedAt! > (row?.updatedAt ?? 0));
    const snap = snapshotOf(def, row);
    if (!list || snap.level !== "propose" || def.money || rank(def.ceiling) <= rank("propose")) continue;
    if (refusal(def, { ...snap, level: "execute_and_report" }, now)) continue;
    const stop = list.findIndex((decision) => decision.status !== "approved" || decision.carriedOut?.ok === false);
    const streak = stop < 0 ? list.length : stop;
    if (streak >= TRUST_STREAK) out.push({ action: def.key, agent: def.agent, agentName: AGENT_PROFILES[def.agent].name, label: def.label, approvedInARow: streak });
  }
  return out.sort((a, b) => b.approvedInARow - a.approvedInARow);
}
