/**
 * Preparing a role's screening. The Screening section of the role, Recruiter's own chat and Company Chat all come through
 * here, so a draft made anywhere is checked the same, saved the same and approved the same: by an Owner, on the exact
 * rules and application they were shown.
 *
 * A role that shares its application with others, or has none of its own, gets a copy to change, so adding a question for
 * turnovers never changes what office cleaners are asked.
 */
import type { Doc, Id } from "../../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../../_generated/server";
import { insertForm, publishDefinition, writeDraft } from "../../../applicationForms";
import { sha256 } from "../../agreements/hash";
import type { MemberAccess } from "../../builders";
import { userError } from "../../errors";
import { byMember, recordEvent } from "../../events";
import { canonical } from "../../services/store";
import { isActive } from "../applications";
import { WEEKDAYS, type FormDefinition } from "../formDefinition";
import { fieldsFor, missingRequired, visibleFields, type Field } from "../form";
import { companyForms, formForApplication, formForNeed, sessionOf } from "../forms";
import type { Answer, Answers } from "../schema";
import { evaluateMatch, standingOf, STANDING_WORDS, type Known, type Match } from "./evaluate";
import { recheckRole } from "./route";
import { checkRubric, expectation, hoursEntry, parseHours, readableFields, rubricChanges, ruleWords, unreadable, type Problem, type Readable } from "./rules";
import { RUBRIC_VERSION, type Rubric, type Rule, type Standing } from "./shapes";
import { evidenceOf, knownFrom, rubricHash, rubricOf, rubricVersion } from "./store";
import { fromTemplate, withQuestions, type TemplateInput, type TemplateKey } from "./templates";

type Ctx = QueryCtx | MutationCtx;
type MemberCtx = MutationCtx & MemberAccess;
export type DraftInput = TemplateInput extends infer T ? Omit<T & { template: TemplateKey }, "areas"> : never;

export const STALE_SCREENING = "This role's screening, application or details changed after you opened it, so nothing was approved. Look at the latest, then approve that.";
const CONFLICT = "Someone changed this role's screening after you opened it. Your changes weren't saved, so nothing of theirs was lost.";

/** The application this role's rules are being written for: its own draft, the copy being prepared, or what applicants see now. */
async function workingForm(ctx: Ctx, need: Doc<"hiringNeeds">, row: Doc<"screeningRubrics"> | null): Promise<{ form: Doc<"applicationForms"> | null; definition: FormDefinition }> {
  for (const id of [row?.formId, need.formId]) {
    const form = id ? await ctx.db.get(id) : null;
    if (form && form.companyId === need.companyId && form.archivedAt === undefined) return { form, definition: form.draft };
  }
  return { form: null, definition: (await formForNeed(ctx, need)).definition };
}

/** Other roles that answer this form. A form nobody else uses can be changed for this role alone. */
async function sharedWith(ctx: Ctx, need: Doc<"hiringNeeds">, formId: Id<"applicationForms">): Promise<string[]> {
  const out: string[] = [];
  const fallback = (await companyForms(ctx, need.companyId)).find((form) => form.isDefault && form.publishedVersion !== undefined && form.archivedAt === undefined);
  for (const status of ["draft", "open", "paused"] as const) {
    for (const other of await ctx.db.query("hiringNeeds").withIndex("by_company_status", (q) => q.eq("companyId", need.companyId).eq("status", status)).take(200)) {
      if (other._id !== need._id && (other.formId === formId || (!other.formId && fallback?._id === formId))) out.push(other.title);
    }
  }
  return out;
}

const bindingOf = (need: Doc<"hiringNeeds">, row: Doc<"screeningRubrics">, form: Doc<"applicationForms"> | null, definition: FormDefinition) =>
  sha256(canonical({ action: "approve_screening", companyId: need.companyId, needId: need._id, needRev: need.rev ?? 0, areas: need.coverageAreas, questions: need.questions, criteria: need.criteria, rubric: row.draft, draftRevision: row.draftRevision, formId: form?._id ?? null, formRevision: form?.draftRevision ?? null, form: definition }));

/** Everything about a role's screening as it stands: the draft, what it reads, what is wrong with it, what it changes, and examples. */
export async function describeRubric(ctx: Ctx, company: Doc<"companies">, need: Doc<"hiringNeeds">) {
  const row = await rubricOf(ctx, need);
  const { form, definition } = await workingForm(ctx, need, row);
  const fields = fieldsFor(definition, need, company.name);
  const readable = readableFields(fields);
  const published = row?.publishedVersion !== undefined ? await rubricVersion(ctx, need, row.publishedVersion) : null;
  const live = await formForNeed(ctx, need);
  const liveKeys = new Set(fieldsFor(live.definition, need).map((field) => field.key));
  const base = {
    questions: readable.map((field) => ({ key: field.key, label: field.label, kind: field.kind, options: field.options, required: field.required, weighable: field.weighable, conditional: field.showIf ? `Only when an earlier answer is "${field.showIf.equals}"` : null })),
    unread: fields.filter((field) => field.kind !== "statement" && unreadable(field) !== null).map((field) => field.label),
    form: form ? { id: form._id, name: form.name, ownDraft: form.draftDiffers || form.publishedVersion === undefined } : null,
    company: { equipment: need.equipment ?? null },
  };
  if (!row) return { ...base, rubric: null };
  const { rubric, problems } = safeCheck(row.draft, { fields, criteria: need.criteria });
  const started = await ctx.db.query("applications").withIndex("by_company_need", (q) => q.eq("companyId", need.companyId).eq("needId", need._id)).order("desc").take(500);
  return {
    ...base,
    rubric: {
      draft: rubric,
      draftRevision: row.draftRevision,
      draftBy: row.draftBy,
      savedAt: row.draftSavedAt,
      on: row.on,
      publishedVersion: row.publishedVersion ?? null,
      published: published?.rubric ?? null,
      approvedAt: published?.approvedAt ?? null,
      approvedBy: published ? ((await ctx.db.get(published.approvedBy))?.name ?? "A former member") : null,
      differs: !published || rubricHash(published.rubric) !== rubricHash(rubric) || Boolean(form && (form.draftDiffers || need.formId !== form._id)),
      problems,
      words: Object.fromEntries(rubric.rules.map((rule) => [rule.key, expectation(rule.test)])),
      changes: rubricChanges(published?.rubric ?? null, rubric),
      /** Questions applicants would start being asked. */
      adds: fields.filter((field) => !liveKeys.has(field.key)).map((field) => field.label),
      alsoFor: form ? await sharedWith(ctx, need, form._id) : [],
      /** People already filling in the application: they keep the form and rules they started on. */
      inProgress: started.filter((application) => application.stage === "application_started" || application.stage === "invited").length,
      examples: examplesFor(rubric, fields, readable),
      hash: bindingOf(need, { ...row, draft: rubric }, form, definition),
    },
  };
}

/** A stored draft with wording that is no longer allowed still opens: it shows the reason instead of failing the page. */
function safeCheck(draft: Rubric, against: Parameters<typeof checkRubric>[1]): { rubric: Rubric; problems: Problem[] } {
  try {
    return checkRubric(draft, against);
  } catch (error) {
    return { rubric: draft, problems: [{ code: "unsafe", rule: null, words: (error as { data?: { message?: string } }).data?.message ?? "A rule here can't be used.", fix: "Change or remove it." }] };
  }
}

type SaveBy = { by: "person" | "recruiter"; expectedRevision?: number };
export type Saved = { ok: true; revision: number; problems: Problem[]; added: string[]; changes: string[] } | { ok: false; conflict: true; why: string };

async function write(ctx: MemberCtx, need: Doc<"hiringNeeds">, row: Doc<"screeningRubrics"> | null, rubric: Rubric, by: SaveBy["by"], formId?: Id<"applicationForms">): Promise<number> {
  const now = Date.now();
  if (row) {
    if (canonical(row.draft) === canonical(rubric) && (formId === undefined || formId === row.formId)) return row.draftRevision;
    await ctx.db.patch(row._id, { draft: rubric, draftRevision: row.draftRevision + 1, draftSavedAt: now, draftSavedBy: ctx.member._id, draftBy: by, ...(formId ? { formId } : {}), updatedAt: now });
    return row.draftRevision + 1;
  }
  await ctx.db.insert("screeningRubrics", { companyId: need.companyId, needId: need._id, draft: rubric, draftRevision: 1, draftSavedAt: now, draftSavedBy: ctx.member._id, draftBy: by, ...(formId ? { formId } : {}), on: false, createdAt: now, updatedAt: now });
  return 1;
}

/** Adds the questions the rules need to the application's draft, on a copy when the form isn't this role's alone. */
async function prepareForm(ctx: MemberCtx, need: Doc<"hiringNeeds">, row: Doc<"screeningRubrics"> | null, questions: Parameters<typeof withQuestions>[1]): Promise<{ formId?: Id<"applicationForms">; added: string[]; definition: FormDefinition }> {
  const { form, definition } = await workingForm(ctx, need, row);
  const next = withQuestions(definition, questions);
  if (next.added.length === 0) return { ...(form ? { formId: form._id } : {}), added: [], definition };
  const own = form && (await sharedWith(ctx, need, form._id)).length === 0 && !form.isDefault;
  if (form && own) {
    const saved = await writeDraft(ctx, form, next.definition, form.draftRevision);
    if (!saved.ok) throw userError("Someone saved this application at the same moment. Nothing was overwritten. Try again.");
    return { formId: form._id, added: next.added, definition: next.definition };
  }
  const formId = await insertForm(ctx, { name: `${need.title || "New role"} application`.slice(0, 80), template: form?.template ?? "classic", draft: next.definition });
  return { formId, added: next.added, definition: next.definition };
}

export async function draftFromTemplate(ctx: MemberCtx, need: Doc<"hiringNeeds">, input: DraftInput, options: SaveBy): Promise<Saved> {
  if (need.status === "closed") throw userError("That role is closed.");
  const row = await rubricOf(ctx, need);
  if (options.expectedRevision !== undefined && (row?.draftRevision ?? 0) !== options.expectedRevision) return { ok: false, conflict: true, why: CONFLICT };
  const days = WEEKDAYS.filter((day) => input.shift.days.includes(day));
  if (days.length === 0 || days.length !== new Set(input.shift.days).size) throw userError("Name the days of the week the shift needs.");
  if ((input.shift.from === null) !== (input.shift.to === null)) throw userError("Give both when the shift starts and when it ends, or neither.");
  if (input.jobsPerWeek !== undefined && (!Number.isInteger(input.jobsPerWeek) || input.jobsPerWeek < 1 || input.jobsPerWeek > 60)) throw userError("Jobs a week must be a whole number from 1 to 60.");
  const { template, ...rest } = input;
  const made = fromTemplate(template, { ...rest, shift: { ...rest.shift, days: [...days] }, areas: need.coverageAreas });
  const prepared = await prepareForm(ctx, need, row, made.questions);
  const { rubric, problems } = checkRubric(made.rubric, { fields: fieldsFor(prepared.definition, need), criteria: need.criteria });
  const revision = await write(ctx, need, row, rubric, options.by, prepared.formId);
  await recordEvent(ctx, { companyId: ctx.companyId, type: "screening_rules.drafted", actor: byMember(ctx), subject: { table: "hiringNeeds", id: need._id }, data: { template, revision, by: options.by } });
  return { ok: true, revision, problems, added: prepared.added, changes: rubricChanges(null, rubric) };
}

export async function saveRubricDraft(ctx: MemberCtx, need: Doc<"hiringNeeds">, input: Rubric, options: SaveBy): Promise<Saved> {
  if (need.status === "closed") throw userError("That role is closed.");
  const row = await rubricOf(ctx, need);
  if (options.expectedRevision !== undefined && (row?.draftRevision ?? 0) !== options.expectedRevision) return { ok: false, conflict: true, why: CONFLICT };
  const { definition } = await workingForm(ctx, need, row);
  const { rubric, problems } = checkRubric(input, { fields: fieldsFor(definition, need), criteria: need.criteria });
  const changes = rubricChanges(row?.draft ?? null, rubric);
  const revision = await write(ctx, need, row, rubric, options.by);
  return { ok: true, revision, problems, added: [], changes };
}

/** Publishes exactly what was shown, or nothing. New applicants are asked its questions and screened by its rules from then on. */
export async function approveRubric(ctx: MemberCtx, need: Doc<"hiringNeeds">, hash: string): Promise<{ version: number; formVersion: number | null }> {
  if (need.status === "closed") throw userError("That role is closed.");
  const row = await rubricOf(ctx, need);
  if (!row) throw userError("There is no screening to approve yet.");
  const { form, definition } = await workingForm(ctx, need, row);
  const { rubric, problems } = checkRubric(row.draft, { fields: fieldsFor(definition, need), criteria: need.criteria });
  if (bindingOf(need, { ...row, draft: rubric }, form, definition) !== hash) throw userError(STALE_SCREENING);
  if (problems.length) throw userError(`Not ready to approve: ${problems[0].words} ${problems[0].fix}`);
  let pin = (await formForNeed(ctx, need)).pin;
  if (form) {
    const version = form.publishedVersion !== undefined && !form.draftDiffers ? form.publishedVersion : (await publishDefinition(ctx, form, definition, "Published with the role's screening.")).version;
    if (need.formId !== form._id) await ctx.db.patch(need._id, { formId: form._id });
    pin = { formId: form._id, version };
  }
  const latest = await ctx.db.query("screeningRubricVersions").withIndex("by_company_need_version", (q) => q.eq("companyId", need.companyId).eq("needId", need._id)).order("desc").first();
  const published = row.publishedVersion !== undefined ? await rubricVersion(ctx, need, row.publishedVersion) : null;
  const now = Date.now();
  // Approving the same rules beside the same application again changes nothing, however many times it is pressed.
  if (published && row.on && published.hash === rubricHash(rubric) && canonical(published.form) === canonical(pin)) return { version: published.version, formVersion: pin?.version ?? null };
  const version = (latest?.version ?? 0) + 1;
  await ctx.db.insert("screeningRubricVersions", { companyId: need.companyId, needId: need._id, version, rubric, hash: rubricHash(rubric), form: pin, approvedBy: ctx.member._id, approvedAt: now });
  await ctx.db.patch(row._id, { draft: rubric, publishedVersion: version, publishedAt: now, on: true, formId: undefined, updatedAt: now });
  await recordEvent(ctx, { companyId: ctx.companyId, type: "screening_rules.approved", actor: byMember(ctx), subject: { table: "hiringNeeds", id: need._id }, data: { version, rules: rubric.rules.length, formVersion: pin?.version ?? null } });
  await recheckRole(ctx, need);
  return { version, formVersion: pin?.version ?? null };
}

// ── What it would say ────────────────────────────────────────────────────────────────────────────

const nothing = (answers: Answers): Known => ({ answers, sources: {}, conflicts: {}, checks: {} });

/** An answer that meets this rule, on top of what meets the ones before it. */
function meeting(rule: Rule, field: Readable, before: Answer | undefined): Answer | undefined {
  const { test } = rule;
  const list = Array.isArray(before) ? before : [];
  switch (test.kind) {
    case "one_of":
      return field.kind === "yes_no" ? test.values[0] === "Yes" : test.values[0];
    case "at_least":
      return Math.max(typeof before === "number" ? before : 0, test.value);
    case "includes":
      return [...new Set([...list, ...(test.match === "all" ? test.values : test.values.slice(0, test.atLeast ?? 1))])];
    case "hours": {
      const days = test.match === "all" ? test.days : test.days.slice(0, test.atLeast ?? 1);
      // One stretch a day, wide enough for every rule on it. An overnight one stays beside the day's own.
      const day = (entry: string) => entry.slice(0, -12);
      const wide = new Map(list.map((entry) => [day(entry), entry]));
      const more: string[] = [];
      for (const name of days) {
        const had = wide.get(name) ? parseHours(wide.get(name)!) : null;
        if (!had) wide.set(name, hoursEntry(name, test.from, test.to));
        else if (had.to > had.from && test.to > test.from) wide.set(name, hoursEntry(name, Math.min(had.from, test.from), Math.max(had.to, test.to)));
        else more.push(hoursEntry(name, test.from, test.to));
      }
      return [...new Set([...wide.values(), ...more])];
    }
    case "by_date":
      return test.date;
    case "person_reviews":
      return field.kind === "yes_no" ? true : field.kind === "number" ? 1 : field.kind === "date" ? "2027-01-04" : field.kind === "hours" ? ["Monday 09:00-17:00"] : field.kind === "multi" ? field.options.slice(0, 1) : field.options[0];
  }
}

/** An answer that doesn't. */
function failing(rule: Rule, field: Readable): Answer | undefined {
  const { test } = rule;
  switch (test.kind) {
    case "one_of": {
      if (field.kind === "yes_no") return test.values[0] !== "Yes";
      return field.options.find((option) => !test.values.includes(option));
    }
    case "at_least":
      return test.value > 0 ? Math.max(0, test.value - 1) : undefined;
    case "includes": {
      const other = field.options.filter((option) => !test.values.includes(option));
      return test.match === "all" ? field.options.filter((option) => option !== test.values[0]) : other;
    }
    case "hours": {
      const other = WEEKDAYS.find((day) => !test.days.includes(day)) ?? test.days[0];
      return [hoursEntry(other, 7 * 60, 7 * 60 + 30)];
    }
    case "by_date":
      return "2099-12-31";
    case "person_reviews":
      return undefined;
  }
}

export type Example = { key: "complete" | "partial" | "conflicting" | "unmet"; title: string; standing: Standing; standingWords: string; match: Match };

/** Four made-up applicants, screened by the real code: everything met, something missing, two sources disagreeing, and a requirement not met. */
export function examplesFor(rubric: Rubric, fields: Field[], readable: Readable[] = readableFields(fields)): Example[] {
  const by = new Map(readable.map((field) => [field.key, field]));
  const best: Answers = {};
  for (const rule of rubric.rules) {
    if (rule.onlyIf) {
      const parent = by.get(rule.onlyIf.field);
      if (parent && best[parent.key] === undefined) best[parent.key] = parent.kind === "yes_no" ? rule.onlyIf.equals === "Yes" : parent.kind === "multi" ? [rule.onlyIf.equals] : rule.onlyIf.equals;
    }
    const field = by.get(rule.field);
    const value = field ? meeting(rule, field, best[rule.field] as Answer | undefined) : undefined;
    if (value !== undefined) best[rule.field] = value;
  }
  // Conditions on the questions themselves, so a conditional one is shown in the examples.
  for (const field of fields) if (field.showIf && best[field.key] !== undefined && best[field.showIf.key] === undefined) best[field.showIf.key] = field.showIf.equals === "Yes" ? true : field.showIf.equals === "No" ? false : field.showIf.equals;
  const made = (key: Example["key"], title: string, known: Known): Example => {
    const match = evaluateMatch(rubric, fields, known);
    const standing = standingOf(match);
    return { key, title, standing, standingWords: STANDING_WORDS[standing], match };
  };
  const out = [made("complete", "Answers everything, and all of it fits", nothing(best))];
  const without = rubric.rules.find((rule) => rule.use === "preferred" && !rubric.rules.some((other) => other !== rule && other.field === rule.field && other.use === "required")) ?? rubric.rules.find((rule) => rule.use !== "manual");
  if (without) {
    const partial = { ...best };
    delete partial[without.field];
    out.push(made("partial", `Leaves out: ${without.label}`, nothing(partial)));
  }
  const required = rubric.rules.find((rule) => rule.use === "required" && by.has(rule.field) && failing(rule, by.get(rule.field)!) !== undefined);
  if (required) {
    const other = failing(required, by.get(required.field)!)!;
    out.push(made("conflicting", `Says one thing on the application and another on the phone about: ${required.label}`, { ...nothing(best), conflicts: { [required.field]: { submitted: best[required.field] as Answer, recorded: other, source: "phone" } } }));
    out.push(made("unmet", `Doesn't meet: ${required.label}`, nothing({ ...best, [required.field]: other })));
  }
  return out;
}

const SIMULATED = 200;

/** The approved rules and a draft, on the same recent applications. Reads only: nobody's result, stage or message changes. */
export async function simulateChange(ctx: Ctx, company: Doc<"companies">, need: Doc<"hiringNeeds">, proposed?: Rubric) {
  const row = await rubricOf(ctx, need);
  const { definition } = await workingForm(ctx, need, row);
  const fields = fieldsFor(definition, need, company.name);
  const draft = proposed ?? row?.draft;
  if (!draft) return null;
  const { rubric, problems } = safeCheck(draft, { fields, criteria: need.criteria });
  const published = row?.publishedVersion !== undefined ? await rubricVersion(ctx, need, row.publishedVersion) : null;
  const count = () => Object.fromEntries(Object.keys(STANDING_WORDS).map((key) => [key, 0])) as Record<Standing, number>;
  const [before, after] = [count(), count()];
  const changed: { applicationId: Id<"applications">; before: string; after: string; from: string; to: string }[] = [];
  let looked = 0;
  const applications = await ctx.db.query("applications").withIndex("by_company_need", (q) => q.eq("companyId", need.companyId).eq("needId", need._id)).order("desc").take(SIMULATED * 3);
  for (const application of applications) {
    if (looked >= SIMULATED) break;
    if (!isActive(application) || application.redactedAt || application.submittedAt === undefined) continue;
    const session = await sessionOf(ctx, application);
    if (!session?.submittedAt) continue;
    looked += 1;
    const asked = fieldsFor((await formForApplication(ctx, need, session)).definition, need);
    const known = knownFrom(session, await evidenceOf(ctx, application));
    const now = published ? evaluateMatch(published.rubric, asked, known) : null;
    const next = evaluateMatch(rubric, asked, known);
    const [from, to] = [now ? standingOf(now) : ("not_scored" as const), standingOf(next)];
    before[from] += 1;
    after[to] += 1;
    if (from !== to || now?.low !== next.low || now?.high !== next.high) changed.push({ applicationId: application._id, before: STANDING_WORDS[from], after: STANDING_WORDS[to], from: now && now.low !== null ? `${Math.floor(now.low)}–${Math.floor(now.high!)}` : "none", to: next.low !== null ? `${Math.floor(next.low)}–${Math.floor(next.high!)}` : "none" });
  }
  return {
    looked, more: applications.length === SIMULATED * 3, before, after, changed: changed.slice(0, 25), changedCount: changed.length,
    changes: rubricChanges(published?.rubric ?? null, rubric), problems,
    examples: examplesFor(rubric, fields),
    effective: "New applicants, from when you approve it. People who already applied, or started, keep the rules they started on.",
  };
}

/** For each question, how many unfinished applicants reached it and stopped there. */
export async function questionDropOff(ctx: Ctx, need: Doc<"hiringNeeds">) {
  const { definition, pin } = await formForNeed(ctx, need);
  const order = fieldsFor(definition, need);
  const stopped = new Map<string, number>();
  let unfinished = 0;
  let submitted = 0;
  const rows = await ctx.db.query("applications").withIndex("by_company_need", (q) => q.eq("companyId", need.companyId).eq("needId", need._id)).order("desc").take(1_000);
  for (const application of rows) {
    if (application.redactedAt || application.formStartedAt === undefined) continue;
    const session = await sessionOf(ctx, application);
    // Only people on the version applicants see now: an older question isn't there to reword.
    if (!session || session.form?.formId !== pin?.formId || session.form?.version !== pin?.version) continue;
    if (session.submittedAt) {
      submitted += 1;
      continue;
    }
    unfinished += 1;
    const next = missingRequired(order, session.answers)[0] ?? visibleFields(order, session.answers).find((field) => session.answers[field.key] === undefined && field.kind !== "statement");
    if (next) stopped.set(next.key, (stopped.get(next.key) ?? 0) + 1);
  }
  return { submitted, unfinished, counted: rows.length, more: rows.length === 1_000, questions: order.filter((field) => stopped.has(field.key)).map((field) => ({ key: field.key, label: field.label, required: field.required, stopped: stopped.get(field.key)! })).sort((a, b) => b.stopped - a.stopped) };
}

export const rubricWords = (rubric: Rubric): string[] => rubric.rules.map(ruleWords);
export const emptyRubric = (): Rubric => ({ version: RUBRIC_VERSION, template: "own", equipment: "not_said", threshold: 80, rules: [] });
