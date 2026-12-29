/**
 * Screening an application by its role's approved rules, kept on the record. Finding a result and acting on it are two
 * things: everything here writes a result (and the search copy of it) and nothing else. No message, task, stage or
 * decision comes from this file.
 *
 * The rules an application is screened by are the ones approved when its applicant started, as with the form. Publishing
 * new rules changes nobody's result; only an Owner's explicit request screens earlier applications again.
 */
import type { Doc, Id } from "../../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../../_generated/server";
import { sha256 } from "../../agreements/hash";
import { recordEvent, type Actor } from "../../events";
import { canonical } from "../../services/store";
import { formForApplication, formForNeed, sessionOf, type FormPin } from "../forms";
import { cleanAnswers, fieldsFor, type Field } from "../form";
import type { Answer, Answers } from "../schema";
import { evaluateMatch, nextStepWords, standingOf, type Known, type Match } from "./evaluate";
import type { EvidenceSource, Rubric } from "./shapes";

type Ctx = QueryCtx | MutationCtx;

/** The deployment's own switch. While it is off no company can turn screening by rules on (docs/recruiter/15, "Release"). */
export const matchingAvailable = () => process.env.RECRUITER_SCREENING === "on";
export const matchingOn = (company: Pick<Doc<"companies">, "recruiter">) => matchingAvailable() && company.recruiter?.screening === true;

export const rubricHash = (rubric: Rubric) => sha256(canonical(rubric as never));

export async function rubricOf(ctx: Ctx, need: Pick<Doc<"hiringNeeds">, "_id" | "companyId">): Promise<Doc<"screeningRubrics"> | null> {
  return ctx.db
    .query("screeningRubrics")
    .withIndex("by_company_need", (q) => q.eq("companyId", need.companyId).eq("needId", need._id))
    .first();
}

export async function rubricVersion(ctx: Ctx, need: Pick<Doc<"hiringNeeds">, "_id" | "companyId">, version: number): Promise<Doc<"screeningRubricVersions"> | null> {
  return ctx.db
    .query("screeningRubricVersions")
    .withIndex("by_company_need_version", (q) => q.eq("companyId", need.companyId).eq("needId", need._id).eq("version", version))
    .unique();
}

/** The rules a new applicant for this role is screened by, or null: the company or the role has them off, or none are approved. */
export async function rubricInForce(ctx: Ctx, company: Pick<Doc<"companies">, "recruiter">, need: Pick<Doc<"hiringNeeds">, "_id" | "companyId">): Promise<Doc<"screeningRubricVersions"> | null> {
  if (!matchingOn(company)) return null;
  const row = await rubricOf(ctx, need);
  return row?.on && row.publishedVersion !== undefined ? rubricVersion(ctx, need, row.publishedVersion) : null;
}

/** What an application's session is pinned to when it starts: the form and the rules, together. */
export async function pinsFor(ctx: Ctx, company: Pick<Doc<"companies">, "recruiter">, need: Doc<"hiringNeeds">, form: FormPin | null): Promise<{ form?: FormPin; rubric?: number }> {
  const rules = await rubricInForce(ctx, company, need);
  return { ...(form ? { form } : {}), ...(rules ? { rubric: rules.version } : {}) };
}

export async function latestEvaluation(ctx: Ctx, application: Pick<Doc<"applications">, "_id" | "companyId">): Promise<Doc<"matchEvaluations"> | null> {
  return ctx.db
    .query("matchEvaluations")
    .withIndex("by_company_application", (q) => q.eq("companyId", application.companyId).eq("applicationId", application._id))
    .order("desc")
    .first();
}

export async function evidenceOf(ctx: Ctx, application: Pick<Doc<"applications">, "_id" | "companyId">): Promise<Doc<"matchEvidence">[]> {
  return ctx.db
    .query("matchEvidence")
    .withIndex("by_company_application", (q) => q.eq("companyId", application.companyId).eq("applicationId", application._id))
    .order("desc")
    .take(300);
}

export const sameAnswer = (a: Answer | undefined, b: Answer | undefined) => {
  const sorted = (value: Answer | undefined) => (Array.isArray(value) ? [...value].sort() : value);
  return JSON.stringify(sorted(a)) === JSON.stringify(sorted(b));
};

/**
 * The answers that stand: what they submitted, with what was learned afterwards beside it. Something they left out is
 * filled in. Something that differs is a conflict until a person says which one stands, and their own answer stays on
 * the record either way.
 */
export function knownFrom(session: Pick<Doc<"formSessions">, "answers" | "submittedAt">, evidence: Doc<"matchEvidence">[]): Known {
  const known: Known = { answers: { ...session.answers } as Answers, sources: {}, conflicts: {}, checks: {} };
  for (const key of Object.keys(session.answers)) known.sources[key] = { source: "form", at: session.submittedAt ?? 0 };
  for (const row of evidence) {
    if (row.replacedAt !== undefined) continue;
    if (row.kind === "check" && row.outcome) known.checks[row.key] = row.outcome;
    if (row.kind !== "answer" || row.value === undefined) continue;
    const submitted = session.answers[row.key] as Answer | undefined;
    const blank = submitted === undefined || (Array.isArray(submitted) && submitted.length === 0) || submitted === "";
    if (blank || row.settled?.stands === "recorded") {
      known.answers[row.key] = row.value;
      known.sources[row.key] = { source: row.source, at: row.at };
    } else if (!sameAnswer(submitted, row.value) && !row.settled) known.conflicts[row.key] = { submitted, recorded: row.value, source: row.source };
  }
  return known;
}

export type Basis = { need: Doc<"hiringNeeds">; session: Doc<"formSessions">; rules: Doc<"screeningRubricVersions">; fields: Field[]; form: FormPin | null; known: Known };

/** Everything one screening reads, or why there is nothing to read. `version` screens by other rules than the pinned ones. */
export async function basisFor(ctx: Ctx, application: Doc<"applications">, version?: number): Promise<Basis | { why: "no_role" | "not_submitted" | "no_rules" | "removed" }> {
  if (application.redactedAt) return { why: "removed" };
  const need = application.needId ? await ctx.db.get(application.needId) : null;
  if (!need || need.companyId !== application.companyId) return { why: "no_role" };
  const session = await sessionOf(ctx, application);
  if (!session?.submittedAt) return { why: "not_submitted" };
  const wanted = version ?? session.rubric;
  const rules = wanted === undefined ? null : await rubricVersion(ctx, need, wanted);
  if (!rules) return { why: "no_rules" };
  const { definition, pin } = await formForApplication(ctx, need, session);
  return { need, session, rules, fields: fieldsFor(definition, need), form: pin, known: knownFrom(session, await evidenceOf(ctx, application)) };
}

export const NOT_SCREENED: Record<"no_role" | "not_submitted" | "no_rules" | "removed", string> = {
  no_role: "This application isn't matched to a role yet, so there are no rules to screen it by. Match it to a role first.",
  not_submitted: "This person hasn't submitted the application, so nothing has been screened. An unfinished form is never scored.",
  no_rules: "No score configured. This application came in before the role had approved screening rules, or the role doesn't use them. The answers are listed as before.",
  removed: "This applicant's details were removed, and the screening with them.",
};

export type Trigger = Doc<"matchEvaluations">["trigger"];

/**
 * Screens one application and keeps the result, once: the same rules on the same answers return the result already on
 * record. Writes no message, task or stage.
 */
export async function screenByRules(
  ctx: MutationCtx,
  applicationId: Id<"applications">,
  input: { trigger: Trigger; actor: Actor; by?: Id<"members">; reason?: string; version?: number },
): Promise<{ ok: true; evaluation: Doc<"matchEvaluations">; repeated: boolean } | { ok: false; why: keyof typeof NOT_SCREENED }> {
  // Read again here, not passed in: the details may have been removed, or the application ended, since this was asked for.
  const application = await ctx.db.get(applicationId);
  if (!application) return { ok: false, why: "removed" };
  const basis = await basisFor(ctx, application, input.version);
  if ("why" in basis) return { ok: false, why: basis.why };
  const { need, session, rules, fields, form, known } = basis;
  const evidenceRev = session.evidenceRev ?? 0;
  const latest = await latestEvaluation(ctx, application);
  if (latest && latest.needId === need._id && latest.rubricVersion === rules.version && latest.evidenceRev === evidenceRev) return { ok: true, evaluation: latest, repeated: true };
  const match = evaluateMatch(rules.rubric, fields, known);
  const at = Date.now();
  const id = await ctx.db.insert("matchEvaluations", {
    companyId: application.companyId,
    applicationId,
    needId: need._id,
    rubricVersion: rules.version,
    form,
    evidenceRev,
    trigger: input.trigger,
    results: match.results,
    requirement: match.requirement,
    standing: standingOf(match),
    points: match.points,
    low: match.low,
    high: match.high,
    coverage: match.coverage,
    complete: match.complete,
    notAsked: match.notAsked,
    nextStep: nextStepWords(match),
    ...(input.reason ? { reason: input.reason.slice(0, 500) } : {}),
    ...(input.by ? { by: input.by } : {}),
    at,
  });
  if (input.version !== undefined && session.rubric !== input.version) await ctx.db.patch(session._id, { rubric: input.version });
  // No answer, name or score text in the event: ids, the version and where it stands.
  await recordEvent(ctx, { companyId: application.companyId, type: "application.matched", actor: input.actor, subject: { table: "applications", id: applicationId }, data: { rubricVersion: rules.version, evidenceRev, trigger: input.trigger, standing: standingOf(match) } });
  return { ok: true, evaluation: (await ctx.db.get(id))!, repeated: false };
}

/** The match a kept result stands for, for code that reads one. */
export const matchOf = (row: Doc<"matchEvaluations">): Match => ({ results: row.results, requirement: row.requirement, points: row.points, low: row.low, high: row.high, coverage: row.coverage, complete: row.complete, notAsked: row.notAsked });

/** The kept result no longer reads the answers or the rules the application stands on. */
export function isStale(evaluation: Pick<Doc<"matchEvaluations">, "evidenceRev" | "rubricVersion" | "needId">, application: Pick<Doc<"applications">, "needId">, session: Pick<Doc<"formSessions">, "evidenceRev" | "rubric"> | null): boolean {
  return evaluation.needId !== application.needId || evaluation.evidenceRev !== (session?.evidenceRev ?? 0) || (session?.rubric !== undefined && evaluation.rubricVersion !== session.rubric);
}

// ── Learning something after they submitted ──────────────────────────────────────────────────────

export type Learned = { kind: "answer"; key: string; value: Answer } | { kind: "check"; key: string; outcome: "met" | "unmet" };

/**
 * Records one thing learned after submitting: an answer someone checked, or what a person found for a rule left to them.
 * What the applicant submitted is never changed. Says why it can't be recorded, if it can't.
 */
export async function recordEvidence(ctx: MutationCtx, application: Doc<"applications">, learned: Learned, input: { source: EvidenceSource; by?: Id<"members">; note?: string }): Promise<{ ok: true; conflict: boolean } | { ok: false; why: string }> {
  const basis = await basisFor(ctx, application);
  if ("why" in basis) return { ok: false, why: NOT_SCREENED[basis.why] };
  let value: Answer | undefined;
  if (learned.kind === "answer") {
    const field = basis.fields.find((row) => row.key === learned.key);
    if (!field) return { ok: false, why: "This role's application doesn't have that question." };
    // The same cleaning the applicant's own answer goes through: only this question's own choices, in its own shape.
    value = cleanAnswers([field], { [field.key]: learned.value })[field.key];
    if (value === undefined || (Array.isArray(value) && value.length === 0)) return { ok: false, why: `That isn't an answer to "${field.label}".` };
  } else if (!basis.rules.rubric.rules.some((rule) => rule.key === learned.key && rule.use === "manual")) return { ok: false, why: "That isn't something this role leaves for a person to check." };
  const now = Date.now();
  const earlier = (await evidenceOf(ctx, application)).filter((row) => row.kind === learned.kind && row.key === learned.key && row.replacedAt === undefined);
  const last = earlier[0];
  // The same thing recorded twice (a double tap, a repeated callback) is one record.
  if (last && !last.settled && (learned.kind === "answer" ? sameAnswer(last.value, value) : last.outcome === learned.outcome) && last.source === input.source) return { ok: true, conflict: learned.kind === "answer" && basis.known.conflicts[learned.key] !== undefined };
  for (const row of earlier) await ctx.db.patch(row._id, { replacedAt: now });
  await ctx.db.insert("matchEvidence", {
    companyId: application.companyId, applicationId: application._id, kind: learned.kind, key: learned.key,
    ...(learned.kind === "answer" ? { value } : { outcome: learned.outcome }),
    source: input.source, ...(input.note?.trim() ? { note: input.note.trim().slice(0, 500) } : {}), ...(input.by ? { by: input.by } : {}), at: now,
  });
  await ctx.db.patch(basis.session._id, { evidenceRev: (basis.session.evidenceRev ?? 0) + 1 });
  const submitted = basis.session.answers[learned.key] as Answer | undefined;
  const blank = submitted === undefined || (Array.isArray(submitted) && submitted.length === 0) || submitted === "";
  return { ok: true, conflict: learned.kind === "answer" && !blank && !sameAnswer(submitted, value) };
}

/** A person says which of two answers stands, and why. Both stay on the record. */
export async function settleConflict(ctx: MutationCtx, application: Doc<"applications">, key: string, stands: "submitted" | "recorded", by: Id<"members">, reason: string): Promise<boolean> {
  const session = await sessionOf(ctx, application);
  const open = (await evidenceOf(ctx, application)).find((row) => row.kind === "answer" && row.key === key && row.replacedAt === undefined && !row.settled);
  if (!session || !open) return false;
  await ctx.db.patch(open._id, { settled: { stands, by, at: Date.now(), reason: reason.slice(0, 500) } });
  await ctx.db.patch(session._id, { evidenceRev: (session.evidenceRev ?? 0) + 1 });
  return true;
}

/** The form a new applicant would answer now, as fields. What a draft rubric is checked against. */
export async function currentFields(ctx: Ctx, need: Doc<"hiringNeeds">): Promise<{ fields: Field[]; pin: FormPin | null }> {
  const { definition, pin } = await formForNeed(ctx, need);
  return { fields: fieldsFor(definition, need), pin };
}
