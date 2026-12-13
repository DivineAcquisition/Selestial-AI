/**
 * Recruiter objective: "get N cleaners ready". Counts distinct cleaners who became ready after the objective
 * started and match its scope (service area overlaps the confirmed postal codes, weekly windows cover enough
 * weekdays). Readiness is the shared readiness function (lib/cleaners/readiness.ts) plus the person-set "ready"
 * status: pending paperwork, an interview or a signed offer alone never count. Anyone ready at the start is the
 * baseline. A counted cleaner who later stops being ready is reconciled out, with the reason kept.
 *
 * Any newly ready cleaner in scope counts, however they were added (owner decision D7); evidence says whether they
 * came through Recruiter hiring.
 */
import type { Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../_generated/server";
import { companyCleaners, companyFacts, readinessOf } from "../cleaners/records";

export const RECRUITER_KIND = "recruiter.ready_cleaners";
export const RECRUITER_METRIC = { key: "ready_cleaners", version: "ready-cleaners-2026-12-12", unit: "cleaners" } as const;

/** Actions a Recruiter objective may use. Declining applicants and sending offers are never among them. */
export const RECRUITER_ACTIONS = [
  "recruiter.acknowledge_and_collect",
  "recruiter.answer_questions",
  "recruiter.send_invitation",
  "recruiter.follow_up",
  "recruiter.run_interview",
  "recruiter.interview_reminder",
  "recruiter.onboarding_reminder",
  // Propose-only in the catalog: marking a cleaner ready always comes to a person.
  "recruiter.advance_candidate",
] as const;

export const RECRUITER_WITH_YOU = ["Hiring decisions and sending offers.", "Marking a new cleaner ready for work."];

export type CleanerFact = {
  id: string;
  name: string;
  ready: boolean;
  zips: string[];
  weekdays: number[];
  /** Came through a Recruiter onboarding handoff. */
  viaRecruiter: boolean;
  /** When their engagement status last changed (the moment a person marked them ready), when known. */
  changedAt?: number;
};

export type RecruiterScope = { zips: string[]; minWeekdays: number };

export function normalizeZip(zip: string): string {
  return zip.trim().slice(0, 5);
}

/** Distinct Monday–Friday days covered by weekly windows (weekday 0 is Sunday). */
export function weekdaysCovered(weekdays: number[]): number {
  return new Set(weekdays.filter((day) => day >= 1 && day <= 5)).size;
}

export function inScope(fact: Pick<CleanerFact, "zips" | "weekdays">, scope: RecruiterScope): { ok: true } | { ok: false; why: string } {
  const zips = new Set(scope.zips.map(normalizeZip));
  if (zips.size > 0 && !fact.zips.some((zip) => zips.has(normalizeZip(zip)))) return { ok: false, why: "Works outside the chosen area." };
  if (scope.minWeekdays > 0 && weekdaysCovered(fact.weekdays) < scope.minWeekdays) {
    return { ok: false, why: `Available on fewer than ${scope.minWeekdays} weekdays.` };
  }
  return { ok: true };
}

export type Measure = {
  /** Ready and in scope now. */
  readyInScope: CleanerFact[];
  /** Ready now but outside the scope, with why. */
  outOfScope: { fact: CleanerFact; why: string }[];
  /** Not ready yet but in scope (the pipeline). */
  pipeline: CleanerFact[];
};

export function measure(facts: CleanerFact[], scope: RecruiterScope): Measure {
  const out: Measure = { readyInScope: [], outOfScope: [], pipeline: [] };
  for (const fact of facts) {
    const fit = inScope(fact, scope);
    if (fact.ready) {
      if (fit.ok) out.readyInScope.push(fact);
      else out.outOfScope.push({ fact, why: fit.why });
    } else if (fit.ok) out.pipeline.push(fact);
  }
  return out;
}

/** The count against target: ready in scope now and not in the baseline. */
export function newlyReady(m: Measure, baselineIds: readonly string[]): CleanerFact[] {
  const base = new Set(baselineIds);
  return m.readyInScope.filter((fact) => !base.has(fact.id));
}

/** Reads every non-ended cleaner of the company with what the measure needs. Bounded by the directory cap. */
export async function cleanerFacts(ctx: QueryCtx | MutationCtx, company: Doc<"companies">, now: number): Promise<CleanerFact[]> {
  const cleaners = await companyCleaners(ctx, company._id, false);
  const facts = await companyFacts(ctx, company);
  const handoffs = await ctx.db
    .query("onboardingHandoffs")
    .withIndex("by_company_status", (q) => q.eq("companyId", company._id))
    .take(2000);
  const viaRecruiter = new Set<string>(handoffs.filter((row) => row.status !== "cancelled").map((row) => row.cleanerId as string));
  return cleaners.map((cleaner) => {
    const state = readinessOf(cleaner, facts, company, now);
    return {
      id: cleaner._id as string,
      name: cleaner.name,
      ready: cleaner.status === "ready" && state.state === "ready",
      zips: cleaner.serviceAreas,
      weekdays: (facts.windows.get(cleaner._id) ?? []).map((row) => row.weekday),
      viaRecruiter: viaRecruiter.has(cleaner._id as string),
      ...(cleaner.statusChangedAt !== undefined ? { changedAt: cleaner.statusChangedAt } : {}),
    };
  });
}

/** Postal codes of the role, when the objective reuses one. */
export async function needZips(ctx: QueryCtx | MutationCtx, companyId: Id<"companies">, needId: Id<"hiringNeeds">): Promise<string[] | null> {
  const need = await ctx.db.get(needId);
  if (!need || need.companyId !== companyId) return null;
  return need.coverageAreas.map(normalizeZip);
}
