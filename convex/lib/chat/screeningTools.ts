/**
 * Screening and the hiring path in conversation, in Company Chat and in Recruiter's own chat (which reaches these through
 * look_up and prepare_draft). They are the functions the screens call, with the same checks and the same numbers:
 *
 *  - reading: who matches, why someone's result is what it is, a role's rules, what a change would do, where people stop
 *    filling in the application, a role's hiring path, and where Dispatch is short of people;
 *  - drafting: a role's rules, and a saved list. Neither reaches anyone;
 *  - asking applicants for what is missing, after the person approves the exact people and words.
 *
 * Approving a role's rules or its hiring path isn't here: the Owner does that on the role, looking at all of it. There is
 * no tool that declines anyone by a score, and none that acts on a score at all.
 */
import type { Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx } from "../../_generated/server";
import type { MemberAccess } from "../builders";
import { userError } from "../errors";
import { isActive } from "../recruiter/applications";
import { WEEKDAYS } from "../recruiter/formDefinition";
import { askMissing, questionFor } from "../recruiter/match/clarify";
import { uncoveredShifts } from "../recruiter/match/coverage";
import { applyChanges, type RuleChange } from "../recruiter/match/edit";
import { matchWords, STANDING_WORDS } from "../recruiter/match/evaluate";
import { explained } from "../recruiter/match/explain";
import { filterHref, filterWords } from "../recruiter/match/link";
import { PATH_WORDS } from "../recruiter/match/policy";
import { NEXT, PENDING, ROUTE_STATES, type ApplicantFilter, type Sort } from "../recruiter/match/schema";
import { checkFilter, isReady, PRESETS, presetBy, scanAll, searchState, shortlist, type SearchRow } from "../recruiter/match/search";
import { describeRubric, draftFromTemplate, questionDropOff, rubricWords, saveRubricDraft, simulateChange } from "../recruiter/match/setup";
import { STANDINGS } from "../recruiter/match/shapes";
import { matchingAvailable, matchingOn, rubricOf, rubricVersion } from "../recruiter/match/store";
import { TEMPLATE_KEYS } from "../recruiter/match/templates";
import { clockWords } from "../recruiter/match/rules";
import { STAGES } from "../recruiter/schema";
import { describePath } from "../../hiringPath";
import { stableHash, type Field } from "./fields";
import type { ChatTool, Outcome, ToolCtx } from "./tools";

const refused = (why: string, data?: Record<string, unknown>): Outcome => ({ status: "refused", why, data });
const asMember = (ctx: ToolCtx) => ({ ...ctx, companyId: ctx.company._id }) as unknown as MutationCtx & MemberAccess;
const roleHref = (needId: Id<"hiringNeeds">, section: "screening" | "path") => `/app/agents/recruiter/hiring-setup?role=${needId}&section=${section}#roles`;

const ROLE: Field = { type: "string", optional: true, max: 120, description: "The role's title or id. Leave out when the company has one open role." };
const DAYS: Field = { type: "array", optional: true, maxItems: 7, items: { type: "string", enum: WEEKDAYS } };
const TIME = (description: string): Field => ({ type: "string", optional: true, max: 5, description: `${description} 24-hour clock on the company's own time, like 10:00 or 15:30.` });

/** The one role someone means, or what to say when it isn't clear. Never a guess between two. */
async function roleOf(ctx: ToolCtx, said: unknown): Promise<{ need: Doc<"hiringNeeds"> } | { why: string }> {
  if (typeof said === "string") {
    const id = ctx.db.normalizeId("hiringNeeds", said.trim());
    const byId = id ? await ctx.db.get(id) : null;
    if (byId && byId.companyId === ctx.company._id) return { need: byId };
  }
  const roles: Doc<"hiringNeeds">[] = [];
  for (const status of ["open", "draft", "paused"] as const) roles.push(...(await ctx.db.query("hiringNeeds").withIndex("by_company_status", (q) => q.eq("companyId", ctx.company._id).eq("status", status)).take(100)));
  if (typeof said === "string" && said.trim()) {
    const words = said.trim().toLowerCase();
    const exact = roles.filter((row) => row.title.toLowerCase() === words);
    const close = exact.length ? exact : roles.filter((row) => row.title.toLowerCase().includes(words) || words.includes(row.title.toLowerCase()));
    if (close.length === 1) return { need: close[0] };
    if (close.length > 1) return { why: `More than one role fits "${said}": ${close.map((row) => `${row.title}, ${row.location} (${row._id})`).join("; ")}. Ask which one.` };
    return { why: `There is no role called "${said}". ${roles.length ? `The roles are: ${roles.map((row) => row.title).join(", ")}.` : "There are no roles yet. Set one up first (save_role_draft)."}` };
  }
  const open = roles.filter((row) => row.status === "open");
  const only = open.length === 1 ? open : roles.length === 1 ? roles : [];
  if (only.length === 1) return { need: only[0] };
  return { why: roles.length ? `Ask which role: ${roles.map((row) => row.title).join(", ")}.` : "There are no roles yet. Set one up first (save_role_draft)." };
}

function minutes(value: unknown, what: string): number | undefined {
  if (value === undefined) return undefined;
  const found = /^([01]?\d|2[0-3]):([0-5]\d)$/.exec(String(value));
  if (!found) throw userError(`${what} must be a time like 10:00.`);
  return Number(found[1]) * 60 + Number(found[2]);
}

const words = (error: unknown) => (error as { data?: { message?: string } }).data?.message;
/** A refusal meant for a person is the answer. Anything else is a fault and stays one. */
async function said(run: () => Promise<Outcome>): Promise<Outcome> {
  try {
    return await run();
  } catch (error) {
    const why = words(error);
    if (!why) throw error;
    return refused(why);
  }
}

const off = (ctx: ToolCtx) => (!matchingAvailable() ? "Screening by rules isn't available on Selestial yet. Recruiter still lists each application's answers and what is missing." : !matchingOn(ctx.company) ? "Screening by rules is off for this company. The Owner turns it on in Recruiter's Playbook, under Roles." : null);

// ── Who matches ──────────────────────────────────────────────────────────────────────────────────

const FILTER_INPUT = {
  view: { type: "string", optional: true, enum: PRESETS.map((row) => row.key), description: "Start from a ready-made list: ready, needs_information, mismatch, hold_due, waitlist, stale (past due), awaiting_acceptance, onboarding, needs_verification, waiting_owner, capacity, activated. ready_to_interview needs readyToInterview instead." } as Field,
  readyToInterview: { type: "boolean", optional: true, description: "Only those meeting every requirement, with nothing missing, at or above the role's own line." } as Field,
  role: ROLE,
  days: { ...DAYS, description: "Weekdays they can work." } as Field,
  daysMatch: { type: "string", optional: true, enum: ["all", "any"], description: "all: every day named (\"both Saturday and Sunday\"). any: at least one (\"Saturday or Sunday\"). Ask if it isn't clear." } as Field,
  from: TIME("The shift's start."),
  to: TIME("The shift's end."),
  minJobsPerWeek: { type: "number", optional: true, min: 0, max: 100 } as Field,
  minExperienceYears: { type: "number", optional: true, min: 0, max: 60 } as Field,
  minScore: { type: "number", optional: true, min: 0, max: 100, description: "Role match of at least this much. Complete results on one role's current rules only." } as Field,
  areas: { type: "array", optional: true, maxItems: 50, items: { type: "string", max: 80 }, description: "Any of these areas they agreed to cover." } as Field,
  results: { type: "array", optional: true, maxItems: 6, items: { type: "string", enum: STANDINGS } } as Field,
  stages: { type: "array", optional: true, maxItems: 14, items: { type: "string", enum: STAGES } } as Field,
  waitingOn: { type: "string", optional: true, enum: NEXT } as Field,
  needs: { type: "array", optional: true, maxItems: 7, items: { type: "string", enum: PENDING } } as Field,
  hiringPath: { type: "array", optional: true, maxItems: 12, items: { type: "string", enum: ROUTE_STATES } } as Field,
  includeClosed: { type: "boolean", optional: true } as Field,
};

/** The filter the page itself uses, from what was asked. Says the interpretation back, so a wrong reading is caught. */
async function filterFrom(ctx: ToolCtx, args: Record<string, unknown>): Promise<{ filter: ApplicantFilter; sort: Sort; need: Doc<"hiringNeeds"> | null; name: string | null } | { why: string }> {
  const needsRole = args.role !== undefined || args.minScore !== undefined || args.readyToInterview === true;
  const found = needsRole ? await roleOf(ctx, args.role) : null;
  if (found && "why" in found) return found;
  const need = found?.need ?? null;
  const preset = presetBy(args.view);
  let base: { filter: ApplicantFilter; sort: Sort; name: string | null } = preset ? { filter: { ...preset.filter } as ApplicantFilter, sort: preset.sort, name: preset.name } : { filter: { open: true }, sort: "newest", name: null };
  if (args.readyToInterview === true && need) {
    const row = await rubricOf(ctx, need);
    const rules = row?.on && row.publishedVersion !== undefined ? await rubricVersion(ctx, need, row.publishedVersion) : null;
    if (!rules) return { why: `${need.title} has no approved screening, so nobody can be listed as ready to interview. Offer to draft it (draft_screening).` };
    base = shortlist(need._id, rules.rubric.threshold, rules.rubric.rules.some((rule) => rule.use === "preferred"), true);
  }
  const from = minutes(args.from, "The start");
  const to = minutes(args.to, "The end");
  const input: ApplicantFilter = {
    ...base.filter,
    ...(need ? { needId: need._id } : {}),
    ...(args.includeClosed === true ? { open: undefined } : {}),
    ...(Array.isArray(args.days) && args.days.length ? { shift: { days: args.days as string[], match: args.daysMatch === "any" ? "any" : "all", ...(from !== undefined || to !== undefined ? { from, to } : {}) } } : {}),
    ...(args.minJobsPerWeek !== undefined ? { jobsMin: args.minJobsPerWeek as number } : {}),
    ...(args.minExperienceYears !== undefined ? { experienceMin: args.minExperienceYears as number } : {}),
    ...(args.minScore !== undefined ? { scoreMin: args.minScore as number } : {}),
    ...(Array.isArray(args.areas) && args.areas.length ? { areas: { values: args.areas as string[], match: "any" } } : {}),
    ...(Array.isArray(args.results) && args.results.length ? { standings: args.results as never } : {}),
    ...(Array.isArray(args.stages) && args.stages.length ? { stages: args.stages as never } : {}),
    ...(args.waitingOn ? { next: [args.waitingOn as never] } : {}),
    ...(Array.isArray(args.needs) && args.needs.length ? { pending: { values: args.needs as never, match: "any" } } : {}),
    ...(Array.isArray(args.hiringPath) && args.hiringPath.length ? { routes: args.hiringPath as never } : {}),
  };
  if ((from === undefined) !== (to === undefined)) return { why: "Ask for both when the shift starts and when it ends." };
  if (from !== undefined && !(Array.isArray(args.days) && args.days.length)) return { why: "Ask which days those hours are for." };
  return { filter: checkFilter(input), sort: base.sort, need, name: base.name };
}

async function person(ctx: ToolCtx, row: SearchRow) {
  const application = (await ctx.db.get(row.applicationId))!;
  const applicant = await ctx.db.get(row.applicantId);
  return {
    applicationId: row.applicationId,
    name: application.redactedAt ? "Details removed" : (applicant?.name ?? "Name not known"),
    stage: row.stage.replace(/_/g, " "),
    result: STANDING_WORDS[row.standing],
    roleMatch: row.low !== undefined && row.high !== undefined ? matchWords({ low: row.low, high: row.high }) : "No score configured",
    next: application.nextAction?.what ?? null,
  };
}

const SHOWN = 25;

const findApplicants: ChatTool = {
  name: "find_applicants",
  label: "Finding applicants",
  description:
    "Find applicants by what they said they can do and how they fit a role: days and hours they can work, jobs a week, areas, experience, role match, what is missing, or a ready-made list. Uses the Applicants page's own filter and gives the exact count, those who can't be ruled in or out because an answer is missing (say this number too, never drop them), the first 25, and a link that opens the same list. \"Both days\" is daysMatch all; \"either day\" is any; ask when it isn't clear. A day alone never means any hours. Offer to save the list (save_applicant_list). Read only.",
  kind: "read", minimumRole: "office", specialist: "recruiter",
  input: { type: "object", properties: FILTER_INPUT },
  run: (ctx, args) =>
    said(async () => {
      const state = await searchState(ctx, ctx.company._id);
      if (!isReady(state) && !matchingOn(ctx.company)) return refused(`${off(ctx)} Until then, list_applicants lists people by stage.`);
      if (!isReady(state)) return refused(`The applicant list is still being prepared (${state?.built ?? 0} so far). Try again in a minute, or open the Applicants page.`);
      const asked = await filterFrom(ctx, args);
      if ("why" in asked) return refused(asked.why);
      const { filter, sort, need } = asked;
      const found = await scanAll(ctx, ctx.company._id, { filter, sort, now: Date.now() });
      const href = filterHref(filter, sort);
      const read = filterWords(filter, { role: need?.title });
      const count = found.exact ? String(found.rows.length) : `At least ${found.rows.length}`;
      return {
        status: "done",
        summary: `${count} applicant${found.rows.length === 1 ? "" : "s"} match${found.rows.length === 1 && found.exact ? "es" : ""}${found.unresolved.length ? `; ${found.unresolved.length} more can't be told yet` : ""}`,
        link: { href, label: "Open this list" },
        data: {
          readAs: read, matching: found.rows.length, exact: found.exact, missingAnswers: found.unresolved.length, lookedAt: found.looked,
          applicants: await Promise.all(found.rows.slice(0, SHOWN).map((row) => person(ctx, row))),
          missing: await Promise.all(found.unresolved.slice(0, 10).map((row) => person(ctx, row))),
          note: `${found.rows.length > SHOWN ? `The first ${SHOWN} are listed; the link opens all of them. ` : ""}Missing answers are people who match everything known about them and left part of this unanswered: offer to ask them. A role match orders a list. It never decides who is interviewed, hired or turned down.`,
        },
      };
    }),
};

const saveList: ChatTool = {
  name: "save_applicant_list",
  label: "Saving the list",
  description: "Save a list of applicants by name, with the same filters as find_applicants, for the person asking. Private to them; a Manager or the Owner shares it from the Applicants page. Saving a list changes nobody's application.",
  kind: "draft", minimumRole: "office", specialist: "recruiter",
  input: { type: "object", properties: { name: { type: "string", max: 60 }, ...FILTER_INPUT } },
  run: (ctx, args) =>
    said(async () => {
      const asked = await filterFrom(ctx, args);
      if ("why" in asked) return refused(asked.why);
      const name = String(args.name).trim();
      const now = Date.now();
      const mine = (await ctx.db.query("applicantViews").withIndex("by_company", (q) => q.eq("companyId", ctx.company._id)).take(1_000)).filter((row) => row.createdBy === ctx.member._id);
      const same = mine.find((row) => row.name.toLowerCase() === name.toLowerCase());
      if (!same && mine.length >= 50) return refused("You have 50 saved lists already. Remove one on the Applicants page first.");
      if (same) await ctx.db.patch(same._id, { filter: asked.filter, sort: asked.sort, updatedAt: now });
      else await ctx.db.insert("applicantViews", { companyId: ctx.company._id, name, filter: asked.filter, sort: asked.sort, shared: false, createdBy: ctx.member._id, byRecruiter: true, createdAt: now, updatedAt: now });
      return { status: "done", summary: `Saved “${name}”`, link: { href: filterHref(asked.filter, asked.sort), label: "Open this list" }, data: { readAs: filterWords(asked.filter, { role: asked.need?.title }), private: true, replaced: Boolean(same) } };
    }),
};

// ── Why ──────────────────────────────────────────────────────────────────────────────────────────

const explain: ChatTool = {
  name: "explain_role_match",
  label: "Checking the result",
  description: "Why an applicant's result is what it is: each requirement with their own answer and where it came from, which preferences earned points and which didn't, what is unknown or disagreed about, and the next step. Use it for \"why is she at 80?\". Give the reasons from this, never your own. Says plainly when no score is configured or the result is out of date.",
  kind: "read", minimumRole: "office", specialist: "recruiter",
  input: { type: "object", properties: { applicationId: { type: "string", max: 64 } } },
  run: async (ctx, args) => {
    const id = ctx.db.normalizeId("applications", String(args.applicationId));
    const application = id ? await ctx.db.get(id) : null;
    if (!application || application.companyId !== ctx.company._id) return refused("There is no such applicant.");
    const applicant = await ctx.db.get(application.applicantId);
    const link = { href: `/app/agents/recruiter/applicants?open=${application._id}`, label: "Open their application" };
    return { status: "done", summary: "Read the result", link, data: { name: application.redactedAt ? null : (applicant?.name ?? null), ...(await explained(ctx, application)) } };
  },
};

// ── A role's rules ───────────────────────────────────────────────────────────────────────────────

const CHANGES: Field = {
  type: "array", maxItems: 12, minItems: 1,
  description: "What to change. do \"set\": use (required, preferred, manual), weight, value (a minimum), days, match, from, to. do \"prefer_days\": some of a rule's required days earn points instead (\"change Sunday to preferred\"). do \"remove\". do \"threshold\": the shortlist's line.",
  items: { type: "object", properties: { do: { type: "string", enum: ["set", "prefer_days", "remove", "threshold"] }, rule: { type: "string", optional: true, max: 160, description: "The rule's key or name from read_screening." }, use: { type: "string", optional: true, enum: ["required", "preferred", "manual"] }, weight: { type: "number", optional: true, integer: true, min: 1, max: 100 }, value: { type: "number", optional: true, min: 0, max: 10_000 }, days: DAYS, match: { type: "string", optional: true, enum: ["all", "any"] }, from: TIME("The shift's start."), to: TIME("The shift's end."), label: { type: "string", optional: true, max: 160 }, ask: { type: "string", optional: true, max: 400 } } },
};

function changesFrom(input: unknown): RuleChange[] {
  return (input as Record<string, unknown>[]).map((row): RuleChange => {
    if (row.do === "threshold") return { do: "threshold", value: Number(row.value ?? NaN) };
    if (!row.rule) throw userError("Name the rule to change.");
    const rule = String(row.rule);
    if (row.do === "remove") return { do: "remove", rule };
    if (row.do === "prefer_days") return { do: "prefer_days", rule, days: (row.days as string[] | undefined) ?? [], ...(row.weight !== undefined ? { weight: Number(row.weight) } : {}) };
    const from = minutes(row.from, "The start");
    const to = minutes(row.to, "The end");
    return { do: "set", rule, ...(row.use ? { use: row.use as "required" } : {}), ...(row.weight !== undefined ? { weight: Number(row.weight) } : {}), ...(row.value !== undefined ? { value: Number(row.value) } : {}), ...(row.days ? { days: row.days as string[] } : {}), ...(row.match ? { match: row.match as "all" } : {}), ...(from !== undefined ? { from } : {}), ...(to !== undefined ? { to } : {}), ...(row.label ? { label: String(row.label) } : {}), ...(row.ask ? { ask: String(row.ask) } : {}) };
  });
}

const readScreening: ChatTool = {
  name: "read_screening",
  label: "Reading the role's screening",
  description: "A role's screening: the draft and the approved rules, which questions they read, problems to fix, what approving would change, and four worked examples. Read it before changing anything, and pass its revision.",
  kind: "read", minimumRole: "office", specialist: "recruiter",
  input: { type: "object", properties: { role: ROLE } },
  run: async (ctx, args) => {
    const found = await roleOf(ctx, args.role);
    if ("why" in found) return refused(found.why);
    const { need } = found;
    const shown = await describeRubric(ctx, ctx.company, need);
    const link = { href: roleHref(need._id, "screening"), label: "Open the role's screening" };
    if (!shown.rubric) return { status: "done", summary: "No screening yet", link, data: { role: need.title, needId: need._id, blocked: off(ctx), rules: [], questions: shown.questions.map((row) => row.label), note: "No score configured. Applicants are listed with their answers and what is missing. draft_screening starts one." } };
    const { rubric } = shown;
    return {
      status: "done", summary: `Read ${need.title}'s screening`, link,
      data: {
        role: need.title, needId: need._id, blocked: off(ctx), revision: rubric.draftRevision, inUse: rubric.on, approvedVersion: rubric.publishedVersion, waitingForApproval: rubric.differs,
        draft: rubric.draft.rules.map((rule) => ({ key: rule.key, rule: rubricWords({ ...rubric.draft, rules: [rule] })[0], asksWhenMissing: rule.ask })),
        line: rubric.draft.threshold, problems: rubric.problems.map((row) => ({ rule: row.rule, problem: row.words, fix: row.fix })), approvingWould: rubric.changes, questionsAdded: rubric.adds, sameApplicationFor: rubric.alsoFor, inProgress: rubric.inProgress,
        examples: rubric.examples.map((row) => ({ who: row.title, result: row.standingWords, roleMatch: matchWords(row.match) })),
        note: "Only the Owner approves, on the role itself, looking at all of it. People who already applied keep the rules they applied under.",
      },
    };
  },
};

const draftScreening: ChatTool = {
  name: "draft_screening",
  label: "Drafting the screening",
  description:
    "Draft a role's screening from a template with the shift you were told: turnover (short-term rentals), recurring_residential, evening_commercial, lead_cleaner. Adds the questions the rules need to the application's draft. Nothing is published and nobody is screened until the Owner approves it on the role. Ask only for what changes who qualifies: every day or any of the days, and the hours. Use the company's own time zone and the role's own areas. Prior experience is preferred unless they said required. Never invent a car, own supplies, or an age. Replaces the current draft.",
  kind: "draft", minimumRole: "manager", specialist: "recruiter",
  input: { type: "object", properties: { role: ROLE, template: { type: "string", enum: TEMPLATE_KEYS }, days: { type: "array", minItems: 1, maxItems: 7, items: { type: "string", enum: WEEKDAYS } }, daysMatch: { type: "string", enum: ["all", "any"], description: "all: they must work every day named. any: one of them is enough." }, from: TIME("The shift's start."), to: TIME("The shift's end."), jobsPerWeek: { type: "number", optional: true, integer: true, min: 1, max: 60 }, equipment: { type: "string", optional: true, enum: ["company", "worker", "mixed", "not_said"], description: "Who supplies the equipment, if they said." }, experience: { type: "string", optional: true, enum: ["preferred", "required"] }, revision: { type: "number", optional: true, integer: true, min: 0, description: "The draft's revision from read_screening, when there is one." } } },
  run: (ctx, args) =>
    said(async () => {
      const blocked = off(ctx);
      if (blocked) return refused(blocked);
      const found = await roleOf(ctx, args.role);
      if ("why" in found) return refused(found.why);
      const { need } = found;
      const current = await rubricOf(ctx, need);
      if (current && args.revision === undefined) return refused("This role already has a draft. Read it first (read_screening), then change it (change_screening) or pass its revision to start over.");
      const from = minutes(args.from, "The start") ?? null;
      const to = minutes(args.to, "The end") ?? null;
      const saved = await draftFromTemplate(asMember(ctx), need, { template: args.template as (typeof TEMPLATE_KEYS)[number], shift: { days: args.days as string[], match: args.daysMatch as "all" | "any", from, to }, ...(args.jobsPerWeek !== undefined ? { jobsPerWeek: args.jobsPerWeek as number } : {}), ...(args.equipment ? { equipment: args.equipment as "company" } : {}), ...(args.experience ? { experience: args.experience as "preferred" } : {}) }, { by: "recruiter", expectedRevision: (args.revision as number | undefined) ?? 0 });
      if (!saved.ok) return refused(saved.why);
      return {
        status: "done", summary: `Drafted ${need.title}'s screening`, link: { href: roleHref(need._id, "screening"), label: "Review and approve it" },
        data: { revision: saved.revision, rules: saved.changes, questionsAdded: saved.added, problems: saved.problems.map((row) => row.words), areas: need.coverageAreas, timeZone: ctx.company.timezone, hoursChecked: from !== null, needs: "The Owner reviews and approves it on the role. Until then nothing changes for applicants.", ...(from === null ? { askAbout: "Only days are checked, because no hours were given. Ask which hours the shift runs." } : {}) },
      };
    }),
};

const simulate: ChatTool = {
  name: "preview_screening_change",
  label: "Working out what it changes",
  description: "What a change to a role's rules would do, without changing anything: the rules before and after, how recent applicants' results would differ, and when it would take effect. Use it for \"change Sunday to preferred, what changes?\". Then offer to save the draft (change_screening).",
  kind: "read", minimumRole: "manager", specialist: "recruiter",
  input: { type: "object", properties: { role: ROLE, changes: CHANGES } },
  run: (ctx, args) =>
    said(async () => {
      const found = await roleOf(ctx, args.role);
      if ("why" in found) return refused(found.why);
      const row = await rubricOf(ctx, found.need);
      if (!row) return refused("This role has no screening yet. Offer to draft it (draft_screening).");
      const next = applyChanges(row.draft, changesFrom(args.changes));
      const told = (await simulateChange(ctx, ctx.company, found.need, next.rubric))!;
      const by = (counts: Record<string, number>) => Object.fromEntries(Object.entries(counts).filter(([, count]) => count > 0).map(([key, count]) => [STANDING_WORDS[key as keyof typeof STANDING_WORDS], count]));
      return {
        status: "done", summary: "Nothing was changed", link: { href: roleHref(found.need._id, "screening"), label: "Open the role's screening" },
        data: { nothingChanged: true, wouldChange: told.changes, ...(next.reshared ? { points: "The points no longer added up to 100, so they were shared out again in the same proportions. Say the new points." } : {}), rulesAfter: rubricWords(next.rubric), problems: told.problems.map((problem) => ({ problem: problem.words, fix: problem.fix })), recentApplicants: told.looked, exact: !told.more, resultsNow: by(told.before), resultsAfter: by(told.after), resultsThatDiffer: told.changedCount, takesEffect: told.effective, revision: row.draftRevision },
      };
    }),
};

const change: ChatTool = {
  name: "change_screening",
  label: "Saving the screening draft",
  description: "Save changes to a role's screening draft, exactly as preview_screening_change showed. The approved rules stay in use until the Owner approves the draft on the role. Pass the revision you read.",
  kind: "draft", minimumRole: "manager", specialist: "recruiter",
  input: { type: "object", properties: { role: ROLE, changes: CHANGES, revision: { type: "number", integer: true, min: 1 } } },
  run: (ctx, args) =>
    said(async () => {
      const blocked = off(ctx);
      if (blocked) return refused(blocked);
      const found = await roleOf(ctx, args.role);
      if ("why" in found) return refused(found.why);
      const row = await rubricOf(ctx, found.need);
      if (!row) return refused("This role has no screening yet. Offer to draft it (draft_screening).");
      const next = applyChanges(row.draft, changesFrom(args.changes));
      const saved = await saveRubricDraft(asMember(ctx), found.need, next.rubric, { by: "recruiter", expectedRevision: args.revision as number });
      if (!saved.ok) return refused(saved.why);
      return { status: "done", summary: `Saved ${found.need.title}'s screening draft`, link: { href: roleHref(found.need._id, "screening"), label: "Review and approve it" }, data: { revision: saved.revision, changed: saved.changes, problems: saved.problems.map((problem) => problem.words), needs: "The Owner approves it on the role. Until then the approved rules stay in use." } };
    }),
};

const dropOff: ChatTool = {
  name: "application_drop_off",
  label: "Seeing where people stop",
  description: "Where people stop on a role's application: how many started and finished the version in use, and which question each unfinished one stopped at. Use it for \"we keep getting incomplete applications\". Suggest rewording or making optional the question most stop at, as a draft for review. Counts only.",
  kind: "read", minimumRole: "manager", specialist: "recruiter",
  input: { type: "object", properties: { role: ROLE } },
  run: async (ctx, args) => {
    const found = await roleOf(ctx, args.role);
    if ("why" in found) return refused(found.why);
    const told = await questionDropOff(ctx, found.need);
    return { status: "done", summary: `${told.unfinished} unfinished, ${told.submitted} sent in`, link: { href: "/app/agents/recruiter/setup", label: "Open the application" }, data: { role: found.need.title, sentIn: told.submitted, unfinished: told.unfinished, stoppedAt: told.questions.slice(0, 10).map((row) => ({ question: row.label, people: row.stopped, required: row.required })), exact: !told.more, note: "People still filling it in are counted as unfinished. This says where they stopped, not why." } };
  },
};

// ── Asking for what is missing ───────────────────────────────────────────────────────────────────

const ASK_MAX = 50;

/** Who would be asked and who wouldn't, from the same list the person was shown. */
export async function toAsk(ctx: ToolCtx, args: Record<string, unknown>): Promise<{ include: { application: Doc<"applications">; name: string; question: string; fields: string[] }[]; exclude: { name: string; why: string }[]; more: number; binds: string } | { why: string }> {
  const asked = await filterFrom(ctx, { ...args, daysMatch: args.daysMatch ?? "all" });
  if ("why" in asked) return asked;
  const found = await scanAll(ctx, ctx.company._id, { filter: asked.filter, sort: asked.sort, now: Date.now() });
  // Everyone the filter can't rule in or out, plus those it matched who still have something missing.
  const rows = [...found.unresolved, ...found.rows.filter((row) => row.pending.includes("missing_answer"))];
  const about = Array.isArray(args.about) ? (args.about as string[]) : null;
  const include: { application: Doc<"applications">; name: string; question: string; fields: string[] }[] = [];
  const exclude: { name: string; why: string }[] = [];
  let more = 0;
  for (const row of rows) {
    const application = await ctx.db.get(row.applicationId);
    if (!application || !isActive(application) || application.redactedAt) continue;
    const applicant = await ctx.db.get(application.applicantId);
    const name = applicant?.name ?? "Name not known";
    const question = await questionFor(ctx, application);
    if (!question) {
      if (row.requirement !== "none") exclude.push({ name, why: "Nothing they were asked is missing." });
      else exclude.push({ name, why: application.submittedAt ? "Their role has no approved screening, so there is no approved question to ask." : "They haven't sent in their application." });
      continue;
    }
    if (about && !question.fields.some((key) => about.includes(key))) continue;
    const no = applicant?.doNotContact ? "They asked not to be contacted." : application.contact.bouncedAt !== undefined || !application.contact.address ? "There is no address that reaches them." : application.withPersonSince !== undefined ? "Someone on your team has them." : application.hold ? "They are on hold." : application.nextAction?.by === "applicant" ? "They have already been asked." : null;
    if (no) exclude.push({ name, why: no });
    else if (include.length >= ASK_MAX) more += 1;
    else include.push({ application, name, question: question.question, fields: question.fields });
  }
  const binds = await Promise.all(include.map(async (row) => `${row.application._id}:${(await ctx.db.query("applicationSearch").withIndex("by_application", (q) => q.eq("applicationId", row.application._id)).first())?.rev ?? 0}:${row.question}`));
  return { include, exclude, more, binds: stableHash(binds.sort()) };
}

export const ASK_INPUT: Record<string, Field> = { role: ROLE, days: FILTER_INPUT.days, from: FILTER_INPUT.from, to: FILTER_INPUT.to, results: FILTER_INPUT.results, stages: FILTER_INPUT.stages };
const LISTED = 10;
export const askLines = (told: Exclude<Awaited<ReturnType<typeof toAsk>>, { why: string }>): string[] => [
  `To: ${told.include.slice(0, LISTED).map((row) => row.name).join(", ")}${told.include.length > LISTED ? ` and ${told.include.length - LISTED} more` : ""}`,
  ...[...new Set(told.include.map((row) => row.question))].slice(0, 4).map((question) => `Asks: ${question.replace(/\n/g, " ")}`),
  "One email each, with their own link to answer. Nobody is asked the same thing twice.",
  ...(told.exclude.length ? [`Left out: ${told.exclude.slice(0, LISTED).map((row) => `${row.name} (${row.why.replace(/\.$/, "").toLowerCase()})`).join("; ")}${told.exclude.length > LISTED ? ` and ${told.exclude.length - LISTED} more` : ""}`] : []),
  ...(told.more ? [`${told.more} more can be asked after these.`] : []),
];

const ask: ChatTool = {
  name: "ask_for_missing_answers",
  label: "Asking for what's missing",
  description: "Email applicants the approved question for whatever is missing from their application, each with their own link to answer it. Use it for \"ask everyone missing Sunday hours\": pass the role, day and hours. The person sees exactly who, who is left out and why, and the words, and approves. Never asks someone twice for the same thing.",
  kind: "write", minimumRole: "manager", specialist: "recruiter", confirm: true,
  input: { type: "object", properties: ASK_INPUT },
  preview: (ctx, args) =>
    said(async () => {
      const told = await toAsk(ctx, args);
      if ("why" in told) return refused(told.why);
      if (!told.include.length) return refused(told.exclude.length ? `Nobody to ask now. ${told.exclude.slice(0, 5).map((row) => `${row.name}: ${row.why}`).join(" ")}` : "Nobody is missing that.");
      return { status: "needs_approval", preview: { summary: `Ask ${told.include.length} applicant${told.include.length === 1 ? "" : "s"} for what's missing`, lines: askLines(told), bindsTo: told.binds } };
    }),
  run: (ctx, args) =>
    said(async () => {
      const told = await toAsk(ctx, args);
      if ("why" in told) return refused(told.why);
      let sent = 0;
      const not: { name: string; why: string }[] = [];
      for (const row of told.include) {
        const done = await askMissing(ctx, (await ctx.db.get(row.application._id))!, { kind: "member", memberId: ctx.member._id });
        if (done.outcome === "sent") sent += 1;
        else not.push({ name: row.name, why: done.detail });
      }
      return { status: "done", summary: `Asked ${sent} applicant${sent === 1 ? "" : "s"}`, link: { href: filterHref({ open: true, next: ["applicant"] }), label: "See who you're waiting on" }, data: { handedToEmail: sent, notAsked: not, leftOut: told.exclude, note: "Handed to the email service. It isn't known yet whether each arrived." } };
    }),
};

// ── The hiring path, and where people are needed ─────────────────────────────────────────────────

const path: ChatTool = {
  name: "read_hiring_path",
  label: "Reading the hiring path",
  description: "Whether a role interviews first, or sends the Owner's approved offer to everyone who meets every requirement, and whether new cleaners become active by themselves: who approved it, for how many people and until when, what stops it now, and how many people are at each point. Only the Owner approves, changes or turns it on, on the role itself; give them the link.",
  kind: "read", minimumRole: "manager", specialist: "recruiter",
  input: { type: "object", properties: { role: ROLE } },
  run: async (ctx, args) => {
    const found = await roleOf(ctx, args.role);
    if ("why" in found) return refused(found.why);
    const told = await describePath(ctx, ctx.company, found.need, ctx.role === "owner");
    const counts = told.policy ? Object.fromEntries(Object.entries(told.policy.counts).filter(([, count]) => count > 0).map(([state, count]) => [state.replace(/_/g, " "), count])) : null;
    return {
      status: "done", summary: told.pathName, link: { href: roleHref(found.need._id, "path"), label: "Open the role's hiring path" },
      data: {
        role: found.need.title, path: told.pathName, means: PATH_WORDS[told.path].words, openings: { total: told.openings.openings, hired: told.openings.hired, offered: told.openings.offered, left: told.openings.left },
        approval: told.policy ? { by: told.policy.approvedBy, covers: told.policy.words, until: new Date(told.policy.until).toISOString().slice(0, 10), status: told.policy.status, stoppedBy: told.policy.problem?.words ?? null } : null,
        people: counts, available: told.available, companyOn: told.companyOn,
        choices: Object.values(PATH_WORDS).map((row) => `${row.name}: ${row.words}`),
        note: "You can't approve or turn on a hiring path from chat. The Owner does it on the role, where every term is shown.",
      },
    };
  },
};

const coverage: ChatTool = {
  name: "shifts_needing_people",
  label: "Asking Dispatch where people are needed",
  description: "Dispatch's own count of upcoming visits that still have no cleaner, by weekday, time of day and kind of work. Use it for \"ask Dispatch which shifts need coverage\" before setting up a role's days and hours. Counts only: no customer, address or price. If Dispatch has no visits on record, say so; never guess a need.",
  kind: "read", minimumRole: "manager", specialist: "recruiter",
  input: { type: "object", properties: { days: { type: "number", optional: true, integer: true, min: 1, max: 60, description: "How many days ahead. 28 when left out." } } },
  run: async (ctx, args) => {
    const days = (args.days as number | undefined) ?? 28;
    const told = await uncoveredShifts(ctx, ctx.company, days, Date.now());
    if (told.visits === 0) return { status: "done", summary: "Dispatch has no upcoming visits on record", data: { visits: 0, days, note: "There is nothing to read a need from. Ask the person which days and hours they need covered." } };
    return { status: "done", summary: `${told.needed} of ${told.visits}${told.more ? "+" : ""} upcoming visits have no cleaner yet`, data: { days, upcomingVisits: told.visits, exact: !told.more, withoutACleaner: told.needed, ofThoseWithAnOfferOut: told.offersOut, where: told.slots.map((slot) => ({ day: slot.day, time: slot.time, work: slot.work, visits: slot.visits, between: `${clockWords(slot.earliest)} and ${clockWords(slot.latest)}` })), note: "As Dispatch's records stand now. An offer that is out may still be accepted." } };
  },
};

export const SCREENING_TOOLS: ChatTool[] = [findApplicants, saveList, explain, readScreening, draftScreening, simulate, change, dropOff, ask, path, coverage];
