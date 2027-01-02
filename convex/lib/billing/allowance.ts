/**
 * Selestial-paid allowances: AI work the company is promised for free, kept narrow and auditable instead of
 * being a way around billing.
 *
 * The one allowance today is the free initial Recruiter setup. A company with a verified plan that includes
 * Recruiter prepares its first role, its application form and its contractor-agreement wording in the Recruiter
 * setup workspace (lib/chat/recruiterSetupTools.ts) without spending Selestial Credits. It is bounded on every
 * side, so it can never become unlimited free generation:
 *
 *   - only setup work: an answer in the Recruiter setup conversation (chat origin "recruiter_setup"), or a run in
 *     Recruiter's own chat that a person asked for and whose every tool call was a setup action (the Owner's
 *     decision of December 10, 2026; agents/tools/configuration.ts isSetupRun). Never Company Chat's other work,
 *     and never work an agent started on its own. Both draw on the same cap: it is one allowance, not two;
 *   - only the standard model (task chat_response_standard) or one agent run (task agent_run); a higher-cost model
 *     is billed as usual;
 *   - only with a verified plan that includes Recruiter, read from Autumn's record (no plan, no allowance);
 *   - a fixed number of answers per company, for the life of the company and the billing environment, counted
 *     in the same mutation that opens the work (Convex mutations are serializable, so two requests can never
 *     both take the last one), and given back if the answer fails or is stopped;
 *   - every answer it pays for is an aiExecutions row marked `allowance`, with what it would have cost, so staff
 *     and the Owner can see exactly what was free and why.
 *
 * When the allowance is used up, setup answers are charged like any Recruiter work. Nothing else changes.
 */
import type { Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx } from "../../_generated/server";
import { agentVerdict, verifiedPlan } from "./access";
import type { AutumnEnv } from "./autumn";

/**
 * The terms, approved by the Owner on December 8, 2026: 40 free setup answers per company, enough for one guided
 * setup (role, application form, agreement wording, a round of corrections) with room to spare. Changing the cap or the version applies to companies that have not used the allowance yet; a row keeps
 * the cap it started with.
 */
export const RECRUITER_SETUP_ALLOWANCE = { answers: 40, version: "2026-12-08.1" } as const;

export type AllowanceKind = Doc<"billingAllowances">["kind"];

export type AllowanceUse = { ok: true; used: number; cap: number } | { ok: false; reason: "not_applicable" | "used_up" };

async function rowFor(ctx: Pick<MutationCtx, "db">, companyId: Id<"companies">, env: AutumnEnv, kind: AllowanceKind) {
  return ctx.db
    .query("billingAllowances")
    .withIndex("by_company_env_kind", (q) => q.eq("companyId", companyId).eq("env", env).eq("kind", kind))
    .unique();
}

/** Whether the free Recruiter setup allowance can pay for this work; takes one unit when it can. */
export async function takeRecruiterSetupAllowance(ctx: MutationCtx, input: { company: Doc<"companies">; env: AutumnEnv; task: string; now: number }): Promise<AllowanceUse> {
  if (input.task !== "chat_response_standard" && input.task !== "agent_run") return { ok: false, reason: "not_applicable" };
  // A verified plan that includes Recruiter, from Autumn's record. Before the first sync there is none, so nothing is free.
  if (!verifiedPlan(input.company) || !agentVerdict(input.company, "recruiter").ok) return { ok: false, reason: "not_applicable" };
  const row = await rowFor(ctx, input.company._id, input.env, "recruiter_setup");
  const cap = row?.cap ?? RECRUITER_SETUP_ALLOWANCE.answers;
  const used = row?.used ?? 0;
  if (used >= cap) return { ok: false, reason: "used_up" };
  if (row) await ctx.db.patch(row._id, { used: used + 1, updatedAt: input.now });
  else await ctx.db.insert("billingAllowances", { companyId: input.company._id, env: input.env, kind: "recruiter_setup", version: RECRUITER_SETUP_ALLOWANCE.version, used: 1, cap, firstUsedAt: input.now, updatedAt: input.now });
  return { ok: true, used: used + 1, cap };
}

/** Gives one unit back: the free answer failed or was stopped, so it did not use the allowance. */
export async function returnAllowance(ctx: MutationCtx, execution: Pick<Doc<"aiExecutions">, "companyId" | "env" | "allowance">, now: number): Promise<void> {
  // Prospector's own credits are given back where they were set aside (lib/prospector/wallet/ledger.ts).
  if (!execution.allowance || execution.allowance === "prospector_wallet") return;
  const row = await rowFor(ctx, execution.companyId, execution.env, execution.allowance);
  if (row && row.used > 0) await ctx.db.patch(row._id, { used: row.used - 1, updatedAt: now });
}

/** What the Owner sees: how much of the free setup is left. Null before it was ever used. */
export async function allowanceLeft(ctx: Pick<MutationCtx, "db">, companyId: Id<"companies">, env: AutumnEnv): Promise<{ used: number; cap: number }> {
  const row = await rowFor(ctx, companyId, env, "recruiter_setup");
  return { used: row?.used ?? 0, cap: row?.cap ?? RECRUITER_SETUP_ALLOWANCE.answers };
}
