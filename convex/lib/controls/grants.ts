/**
 * Standing authority (agent autonomy brief, workstream 2): what an Owner lets one agent do without asking, narrowly and
 * revocably, on top of Agent Controls.
 *
 * The gate asks `grantFor` only when a call would otherwise wait for a person because of the level (Ask me first) or,
 * for use_app_action, because nobody asked in chat. Everything else still holds: a money action, a send to someone not
 * on the record, a limit, a tool's own reason to ask, an untrusted message in the run, a person-only action, the
 * action's ceiling. A grant can only narrow:
 *
 *   effective = Owner's grant ∩ grant scope (agent, action, Selestial action, objective, hours, counts, expiry)
 *             ∩ the grantor still an active Owner ∩ everything the gate already checked (plan, pause, run contract)
 *
 * Each use is counted once per gate call, and once per business effect: two runs that would create the same follow-up
 * about the same record get one, because Convex runs each gate call as one serializable transaction.
 */
import type { Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../_generated/server";
import { actionDef, rank, type Level } from "../permissionCatalog";

/**
 * Selestial actions a grant may cover through use_app_action: internal work that changes no customer's or worker's
 * experience, moves no money and sends nothing. Others keep asking.
 */
export const GRANTABLE_APP_TOOLS: Record<string, { words: string; effect: (input: Record<string, unknown>) => string | null }> = {
  create_task: {
    words: "Create a task for a follow-up",
    effect: (input) => {
      const about = refOf(input.about);
      return about ? `task:${String(input.agent ?? "")}:${about.table}:${about.id}` : null;
    },
  },
  save_draft: { words: "Save a draft document", effect: (input) => (typeof input.title === "string" ? `draft:${input.title.trim().toLowerCase().slice(0, 120)}` : null) },
};

function refOf(value: unknown): { table: string; id: string } | null {
  if (!value || typeof value !== "object") return null;
  const v = value as Record<string, unknown>;
  return typeof v.table === "string" && typeof v.id === "string" ? { table: v.table, id: v.id } : null;
}

/** The Selestial action and arguments a use_app_action call names, read the same way the tool reads them. */
export function appCall(input: Record<string, unknown>): { tool: string; args: Record<string, unknown> } | null {
  if (typeof input.tool !== "string") return null;
  let args: unknown = {};
  if (typeof input.arguments === "string" && input.arguments.trim()) {
    try {
      args = JSON.parse(input.arguments);
    } catch {
      return null;
    }
  }
  return args && typeof args === "object" && !Array.isArray(args) ? { tool: input.tool, args: args as Record<string, unknown> } : null;
}

/** Whether an action may be granted at all, and why not. */
export function grantable(action: string, appTool?: string): { ok: true } | { ok: false; why: string } {
  const def = actionDef(action);
  if (!def) return { ok: false, why: "That isn't an agent action." };
  if (def.money) return { ok: false, why: "Money never runs on a standing grant: it keeps its own limits and approvals." };
  if (def.ceiling === "propose") return { ok: false, why: "A person decides this every time." };
  if (action.endsWith(".app_action")) {
    if (!appTool || !GRANTABLE_APP_TOOLS[appTool]) return { ok: false, why: "Choose one internal Selestial action; a standing grant never covers every action at once." };
    return { ok: true };
  }
  if (def.outsider) return { ok: false, why: "Work a customer, cleaner or applicant sees isn't covered by standing grants yet. Raise its level in Agent Controls instead." };
  return { ok: true };
}

export type GrantAsk = {
  run: Doc<"agentRuns">;
  company: Doc<"companies">;
  action: string;
  risk: string;
  input: Record<string, unknown>;
  /** Why the call would wait: the level, or the app action's "nobody asked". Other holds never reach here. */
  reason: "level" | "not_asked";
  key: string;
  now: number;
};

export type GrantAnswer = { kind: "covered"; grant: Doc<"standingGrants">; level: Level } | { kind: "duplicate"; why: string } | null;

/** The grant that lets this call run without asking, recorded as used; or null (it waits as before). */
export async function grantFor(ctx: MutationCtx, ask: GrantAsk): Promise<GrantAnswer> {
  if (ask.risk === "money") return null;
  // Outside content in the run never stands in for the Owner's instruction about which record to touch.
  if (ask.run.untrusted?.length) return null;
  const app = ask.action.endsWith(".app_action") ? appCall(ask.input) : null;
  if (ask.action.endsWith(".app_action") && !app) return null;
  if (!grantable(ask.action, app?.tool).ok) return null;
  const def = actionDef(ask.action)!;
  const rows = await ctx.db
    .query("standingGrants")
    .withIndex("by_company_agent_action", (q) => q.eq("companyId", ask.company._id).eq("agent", def.agent).eq("action", ask.action))
    .take(50);
  const day = localDay(ask.now, ask.company.timezone);
  for (const grant of rows) {
    if (!(await live(ctx, grant, ask.company, ask.now))) continue;
    if ((grant.appTool ?? null) !== (app?.tool ?? null)) continue;
    if (grant.objectiveId && ask.run.objective?.objectiveId !== grant.objectiveId) continue;
    if (rank(grant.level) > rank(def.ceiling)) continue;
    if (ask.reason === "not_asked" && !app) continue;
    if (grant.hours && !withinHours(ask.now, ask.company.timezone, grant.hours)) continue;
    // Counted once per call: a retried call under the same key finds its own use.
    const same = await ctx.db
      .query("standingGrantUses")
      .withIndex("by_company_key", (q) => q.eq("companyId", ask.company._id).eq("key", `call:${ask.key}`))
      .first();
    if (same) return { kind: "covered", grant, level: grant.level };
    // Once per business effect: the same follow-up about the same record is made once, whichever run asks.
    const effect = app ? GRANTABLE_APP_TOOLS[app.tool].effect(app.args) : null;
    if (effect) {
      const done = await ctx.db
        .query("standingGrantUses")
        .withIndex("by_company_key", (q) => q.eq("companyId", ask.company._id).eq("key", `effect:${grant._id}:${effect}`))
        .first();
      if (done) return { kind: "duplicate", why: "This was already done under the standing permission for the same record." };
    }
    const today = await ctx.db
      .query("standingGrantUses")
      .withIndex("by_grant_day", (q) => q.eq("grantId", grant._id).eq("day", day))
      .take(grant.perDay + 1);
    if (today.filter((u) => u.key.startsWith("call:")).length >= grant.perDay) continue;
    if (grant.total !== undefined && grant.used >= grant.total) continue;
    const use = { companyId: ask.company._id, grantId: grant._id, day, runId: ask.run._id, at: ask.now };
    await ctx.db.insert("standingGrantUses", { ...use, key: `call:${ask.key}` });
    if (effect) await ctx.db.insert("standingGrantUses", { ...use, key: `effect:${grant._id}:${effect}` });
    await ctx.db.patch(grant._id, { used: grant.used + 1, updatedAt: ask.now });
    return { kind: "covered", grant, level: grant.level };
  }
  return null;
}

/** In force now: not revoked, not expired, not paused, and its Owner still an active Owner of this company. */
export async function live(ctx: QueryCtx | MutationCtx, grant: Doc<"standingGrants">, company: Doc<"companies">, now: number): Promise<boolean> {
  if (grant.revokedAt !== undefined || grant.expiresAt <= now || (grant.pausedUntil !== undefined && grant.pausedUntil > now)) return false;
  const owner = await ctx.db.get(grant.createdBy);
  return Boolean(owner && owner.companyId === company._id && owner.status === "active" && owner.role === "owner");
}

/** The company-local calendar day, YYYY-MM-DD. */
function localDay(at: number, timezone: string): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: timezone, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(at));
}

function withinHours(now: number, timezone: string, hours: { startMinute: number; endMinute: number }): boolean {
  const parts = new Intl.DateTimeFormat("en-US", { timeZone: timezone, hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(new Date(now));
  const minute = Number(parts.find((p) => p.type === "hour")!.value) * 60 + Number(parts.find((p) => p.type === "minute")!.value);
  return hours.startMinute <= hours.endMinute ? minute >= hours.startMinute && minute < hours.endMinute : minute >= hours.startMinute || minute < hours.endMinute;
}

export const STATE_WORDS = (grant: Doc<"standingGrants">, now: number): string =>
  grant.revokedAt !== undefined ? "Revoked" : grant.expiresAt <= now ? "Expired" : grant.pausedUntil !== undefined && grant.pausedUntil > now ? "Paused" : grant.total !== undefined && grant.used >= grant.total ? "Used up" : "Active";

export type GrantId = Id<"standingGrants">;
