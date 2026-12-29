/** One applicant's result in words that can be said back, for chat and for Recruiter's own tools. Says when there is none, and when it is out of date. */
import type { Doc } from "../../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../../_generated/server";
import { sessionOf } from "../forms";
import { matchWords, percentWords, STANDING_WORDS } from "./evaluate";
import { isStale, latestEvaluation, NOT_SCREENED } from "./store";

export async function explained(ctx: QueryCtx | MutationCtx, application: Doc<"applications">): Promise<Record<string, unknown>> {
  const evaluation = await latestEvaluation(ctx, application);
  const session = await sessionOf(ctx, application);
  if (!evaluation) {
    const why = application.redactedAt ? ("removed" as const) : !application.needId ? ("no_role" as const) : !session?.submittedAt ? ("not_submitted" as const) : ("no_rules" as const);
    return { configured: false, words: NOT_SCREENED[why] };
  }
  const stale = isStale(evaluation, application, session);
  const line = (row: (typeof evaluation.results)[number]) => ({ rule: row.label, state: row.state.replace(/_/g, " "), theirAnswer: row.answer || null, needs: row.needs, why: row.why, from: row.source === "form" ? "their application" : row.source === "applicant_link" ? "their answer to our question" : row.source ? `recorded: ${row.source.replace(/_/g, " ")}` : null });
  return {
    configured: true, stale,
    result: STANDING_WORDS[evaluation.standing],
    roleMatch: matchWords(evaluation),
    evidence: evaluation.coverage === null ? null : `${percentWords(evaluation.coverage)}% of the points can be judged from their answers`,
    requirements: evaluation.results.filter((row) => row.use !== "preferred").map(line),
    preferences: evaluation.results.filter((row) => row.use === "preferred").map((row) => ({ ...line(row), points: `${row.earned} of ${row.weight}${row.state === "not_applicable" ? ", left out of the total because it doesn't apply" : ""}` })),
    nextStep: evaluation.nextStep,
    note: `${stale ? "This result is out of date: something changed since. Screen them again before relying on it. " : ""}Requirements come first and points never make up for one. A person decides; this never turns anyone down.`,
  };
}
