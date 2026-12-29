/**
 * Finding applicants: one search copy of each application, and one way to read it. Every list (the Applicants page, the
 * board, saved views, links, exports, the agent, Company Chat) asks `scan` with the same checked filter, so they can
 * never disagree about who matches.
 *
 * A read walks an index in order, tests every row it passes, and stops when the page is full or it has looked at its
 * share of rows. It then hands back exactly where it stopped. Nothing is ever cut off without saying so: `done` is true
 * only when the whole eligible set has been looked at.
 *
 * Each row answers a filter yes, no or unknown. Someone who never said which hours they work doesn't match "Saturday
 * 10 to 3", and isn't ruled out by it either: they are counted apart, so a person can ask them.
 */
import type { Doc, Id } from "../../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../../_generated/server";
import { userError } from "../../errors";
import { WEEKDAYS } from "../formDefinition";
import { sessionOf } from "../forms";
import { liveInterview } from "../interviews";
import { ACTIVE_STAGES } from "../schema";
import { daysCovered } from "./rules";
import { SEARCH_VERSION, type ApplicantFilter, type Pending, type Sort } from "./schema";
import { evidenceOf, isStale, knownFrom, latestEvaluation } from "./store";

type Ctx = QueryCtx | MutationCtx;
export type SearchRow = Doc<"applicationSearch">;
type RowFields = Omit<SearchRow, "_id" | "_creationTime">;

const FAR = 8_640_000_000_000_000;
const strings = (value: unknown): string[] => (Array.isArray(value) ? value.map(String) : []);

/** Who acts next, as every screen says it. */
export function nextOf(application: Pick<Doc<"applications">, "stage" | "withPersonSince" | "questionSince" | "nextAction">): RowFields["next"] {
  if (!ACTIVE_STAGES.includes(application.stage)) return "nobody";
  if (application.withPersonSince !== undefined || application.nextAction?.by === "owner") return "you";
  if (application.questionSince !== undefined || application.nextAction?.by === "applicant") return "applicant";
  return "recruiter";
}

// ── Building ─────────────────────────────────────────────────────────────────────────────────────

async function rowFor(ctx: Ctx, application: Doc<"applications">): Promise<RowFields> {
  const applicant = await ctx.db.get(application.applicantId);
  const need = application.needId ? await ctx.db.get(application.needId) : null;
  const session = await sessionOf(ctx, application);
  const evaluation = application.redactedAt ? null : await latestEvaluation(ctx, application);
  const current = evaluation && evaluation.needId === application.needId ? evaluation : null;
  const route = await ctx.db.query("hiringRoutes").withIndex("by_application", (q) => q.eq("applicationId", application._id)).first();
  const interview = application.stage === "interview" ? await liveInterview(ctx, application) : null;
  // An unfinished form is never read as answers: only what was submitted, with what was learned since.
  const answers = session?.submittedAt && !application.redactedAt ? knownFrom(session, current ? await evidenceOf(ctx, application) : []).answers : {};
  const hours = strings(answers.availableHours);
  const days = [...new Set([...strings(answers.availableDays), ...hours.map((entry) => entry.slice(0, -12))])].filter((day) => (WEEKDAYS as readonly string[]).includes(day));
  const pending: Pending[] = [];
  if (current?.results.some((row) => row.state === "unknown")) pending.push("missing_answer");
  if (current?.results.some((row) => row.state === "conflicting")) pending.push("conflict");
  if (current?.results.some((row) => row.state === "review")) pending.push("person_check");
  if (application.contact.bouncedAt !== undefined || route?.code === "delivery") pending.push("delivery_problem");
  if (application.questionSince !== undefined) pending.push("reply_waiting");
  const removed = application.redactedAt !== undefined;
  return {
    companyId: application.companyId,
    applicationId: application._id,
    applicantId: application.applicantId,
    needId: application.needId,
    open: ACTIVE_STAGES.includes(application.stage) ? "yes" : "no",
    stage: application.stage,
    next: nextOf(application),
    source: application.source,
    closure: application.closure?.reason,
    appliedAt: application.appliedAt,
    submittedAt: application.submittedAt,
    dueAt: application.nextAction?.dueAt ?? FAR,
    text: removed ? "" : `${applicant?.name ?? ""} ${need?.title ?? application.roleSeen ?? ""}`.toLowerCase().trim(),
    requirement: current?.requirement ?? "none",
    standing: current?.standing ?? "not_scored",
    evaluationId: current?._id,
    rubricVersion: current?.rubricVersion ?? 0,
    score: current?.complete && current.low !== null ? current.low : -1,
    low: current?.low ?? undefined,
    high: current?.high ?? undefined,
    complete: current?.complete ?? false,
    stale: current ? isStale(current, application, session) : false,
    days,
    hours,
    areas: strings(answers.serviceAreas),
    experienceYears: typeof answers.experienceYears === "number" ? answers.experienceYears : undefined,
    jobsPerWeek: typeof answers.jobsPerWeek === "number" ? answers.jobsPerWeek : undefined,
    pending,
    hold: application.hold?.kind,
    holdDueAt: application.hold?.dueAt,
    interviewerId: interview?.interviewerId,
    route: route?.state,
    version: SEARCH_VERSION,
    rev: 0,
    builtAt: 0,
  };
}

const same = (a: SearchRow, b: RowFields) => (Object.keys({ ...a, ...b }) as (keyof RowFields | "_id" | "_creationTime")[]).every((key) => key === "_id" || key === "_creationTime" || key === "builtAt" || key === "rev" || JSON.stringify(a[key]) === JSON.stringify((b as Record<string, unknown>)[key]));

/**
 * Brings one application's search copy in step with its records. Returns whether anything was out of step. A company has
 * a copy only once its Owner turned screening by rules on (convex/screeningRules.ts setCompany); until then this writes nothing.
 */
export async function syncSearch(ctx: MutationCtx, applicationId: Id<"applications">): Promise<boolean> {
  const application = await ctx.db.get(applicationId);
  if (application && !(await searchState(ctx, application.companyId))) return false;
  const existing = await ctx.db.query("applicationSearch").withIndex("by_application", (q) => q.eq("applicationId", applicationId)).first();
  if (!application) {
    if (existing) await ctx.db.delete(existing._id);
    return Boolean(existing);
  }
  const next = await rowFor(ctx, application);
  if (existing && same(existing, next)) return false;
  // Replaced in place, so its position among rows with the same date never moves under someone reading a page.
  if (existing) await ctx.db.replace(existing._id, { ...next, rev: existing.rev + 1, builtAt: Date.now() });
  else await ctx.db.insert("applicationSearch", { ...next, rev: 1, builtAt: Date.now() });
  return true;
}

const BATCH = 100;

export async function searchState(ctx: Ctx, companyId: Id<"companies">): Promise<Doc<"applicationSearchState"> | null> {
  return ctx.db.query("applicationSearchState").withIndex("by_company", (q) => q.eq("companyId", companyId)).first();
}

export const isReady = (state: Doc<"applicationSearchState"> | null) => state?.status === "ready" && state.version === SEARCH_VERSION;

/** Builds the next batch of a company's search copy. Asked for again after a crash, it carries on from where it was. */
export async function buildStep(ctx: MutationCtx, companyId: Id<"companies">): Promise<{ ready: boolean }> {
  let state = await searchState(ctx, companyId);
  const now = Date.now();
  if (isReady(state)) return { ready: true };
  if (!state) state = (await ctx.db.get(await ctx.db.insert("applicationSearchState", { companyId, version: SEARCH_VERSION, status: "building", built: 0, repaired: 0, startedAt: now })))!;
  else if (state.version !== SEARCH_VERSION) {
    await ctx.db.patch(state._id, { version: SEARCH_VERSION, status: "building", cursor: undefined, built: 0, startedAt: now, finishedAt: undefined });
    state = (await ctx.db.get(state._id))!;
  }
  const rows = await ctx.db
    .query("applications")
    .withIndex("by_company", (q) => (state!.cursor === undefined ? q.eq("companyId", companyId) : q.eq("companyId", companyId).gt("_creationTime", state!.cursor)))
    .take(BATCH);
  for (const row of rows) await syncSearch(ctx, row._id);
  const ready = rows.length < BATCH;
  await ctx.db.patch(state._id, { built: state.built + rows.length, ...(rows.length ? { cursor: rows[rows.length - 1]._creationTime } : {}), ...(ready ? { status: "ready" as const, finishedAt: now } : {}) });
  return { ready };
}

/**
 * A steady check that the copy still says what the records say, a batch at a time and round again. Anything a change
 * missed is put right and counted, so a fault shows as a number instead of as a missing applicant.
 */
export async function checkStep(ctx: MutationCtx, state: Doc<"applicationSearchState">): Promise<number> {
  const rows = await ctx.db
    .query("applications")
    .withIndex("by_company", (q) => (state.checkCursor === undefined ? q.eq("companyId", state.companyId) : q.eq("companyId", state.companyId).gt("_creationTime", state.checkCursor)))
    .take(BATCH);
  let repaired = 0;
  for (const row of rows) if (await syncSearch(ctx, row._id)) repaired += 1;
  await ctx.db.patch(state._id, { repaired: state.repaired + repaired, checkCursor: rows.length < BATCH ? undefined : rows[rows.length - 1]._creationTime, checkedAt: Date.now() });
  return repaired;
}

// ── The filter ───────────────────────────────────────────────────────────────────────────────────

const listed = <T>(values: T[] | undefined) => (values?.length ? [...new Set(values)] : undefined);
const count = (value: number | undefined, what: string, max: number) => {
  if (value === undefined) return undefined;
  if (!Number.isFinite(value) || value < 0 || value > max) throw userError(`${what} must be from 0 to ${max}.`);
  return value;
};

/** Tidies a filter, and refuses one that can't be honored as asked instead of quietly dropping part of it. */
export function checkFilter(input: ApplicantFilter): ApplicantFilter {
  const filter: ApplicantFilter = {
    needId: input.needId,
    unmatched: input.unmatched || undefined,
    open: input.open,
    stages: listed(input.stages),
    next: listed(input.next),
    sources: listed(input.sources),
    appliedFrom: input.appliedFrom,
    appliedTo: input.appliedTo,
    requirement: listed(input.requirement),
    standings: listed(input.standings),
    scoreMin: count(input.scoreMin, "The lowest score", 100),
    scoreMax: count(input.scoreMax, "The highest score", 100),
    evidence: input.evidence,
    experienceMin: count(input.experienceMin, "Years of experience", 60),
    jobsMin: count(input.jobsMin, "Jobs a week", 100),
    hold: listed(input.hold),
    holdDueBy: input.holdDueBy,
    overdue: input.overdue || undefined,
    interviewerId: input.interviewerId,
    routes: listed(input.routes),
    stale: input.stale || undefined,
    text: input.text?.trim().toLowerCase().slice(0, 100) || undefined,
  };
  if (input.shift?.days.length) {
    const days = [...new Set(input.shift.days)];
    if (days.some((day) => !(WEEKDAYS as readonly string[]).includes(day))) throw userError("Name days of the week, such as Saturday.");
    const { from, to } = input.shift;
    if ((from === undefined) !== (to === undefined)) throw userError("Give both a start and a finish time, or neither.");
    if (from !== undefined && ([from, to!].some((minute) => !Number.isInteger(minute) || minute < 0 || minute >= 1440) || from === to)) throw userError("Give a start and a finish time that differ.");
    filter.shift = { days, match: input.shift.match, ...(from !== undefined ? { from, to } : {}) };
  }
  if (input.areas?.values.length) filter.areas = { values: [...new Set(input.areas.values.map((area) => area.trim().toUpperCase()).filter(Boolean))].slice(0, 200), match: input.areas.match };
  if (input.pending?.values.length) filter.pending = { values: [...new Set(input.pending.values)], match: input.pending.match };
  if (filter.needId && filter.unmatched) throw userError("Choose a role, or applications with no role. Not both.");
  if ((filter.scoreMin !== undefined || filter.scoreMax !== undefined) && !filter.needId) throw userError("Scores are only compared within one role. Choose the role first.");
  if (filter.scoreMin !== undefined && filter.scoreMax !== undefined && filter.scoreMin > filter.scoreMax) throw userError("The lowest score is above the highest.");
  if (filter.appliedFrom !== undefined && filter.appliedTo !== undefined && filter.appliedFrom > filter.appliedTo) throw userError("The first date is after the last.");
  return Object.fromEntries(Object.entries(filter).filter(([, value]) => value !== undefined)) as ApplicantFilter;
}

export function pendingOf(row: SearchRow, now: number): Pending[] {
  return [...row.pending, ...(row.open === "yes" && row.next === "you" && row.dueAt < now ? (["follow_up_overdue"] as const) : []), ...(row.hold && (row.holdDueAt ?? FAR) <= now ? (["hold_due"] as const) : [])];
}

export type Verdict = "yes" | "no" | "unknown";

/** Whether one row matches. `rubricVersion` is the role's current one: a score by earlier rules is not comparable, so it is unknown. */
export function test(row: SearchRow, filter: ApplicantFilter, now: number, rubricVersion: number): Verdict {
  let unknown = false;
  const no = (condition: boolean) => condition;
  if (no(filter.needId !== undefined && row.needId !== filter.needId)) return "no";
  if (no(filter.unmatched === true && row.needId !== undefined)) return "no";
  if (no(filter.open !== undefined && (row.open === "yes") !== filter.open)) return "no";
  if (no(filter.stages !== undefined && !filter.stages.includes(row.stage))) return "no";
  if (no(filter.next !== undefined && !filter.next.includes(row.next))) return "no";
  if (no(filter.sources !== undefined && !filter.sources.includes(row.source))) return "no";
  if (no(filter.appliedFrom !== undefined && row.appliedAt < filter.appliedFrom)) return "no";
  if (no(filter.appliedTo !== undefined && row.appliedAt > filter.appliedTo)) return "no";
  if (no(filter.requirement !== undefined && !filter.requirement.includes(row.requirement))) return "no";
  if (no(filter.standings !== undefined && !filter.standings.includes(row.standing))) return "no";
  if (no(filter.evidence !== undefined && (filter.evidence === "complete") !== row.complete)) return "no";
  if (no(filter.hold !== undefined && (!row.hold || !filter.hold.includes(row.hold)))) return "no";
  if (no(filter.holdDueBy !== undefined && (!row.hold || (row.holdDueAt ?? FAR) > filter.holdDueBy))) return "no";
  if (no(filter.overdue === true && !(row.open === "yes" && row.next === "you" && row.dueAt < now))) return "no";
  if (no(filter.interviewerId !== undefined && row.interviewerId !== filter.interviewerId)) return "no";
  if (no(filter.routes !== undefined && (!row.route || !filter.routes.includes(row.route)))) return "no";
  if (no(filter.stale === true && !row.stale)) return "no";
  if (no(filter.text !== undefined && !row.text.includes(filter.text))) return "no";
  if (filter.pending) {
    const has = pendingOf(row, now);
    const hits = filter.pending.values.filter((value) => has.includes(value)).length;
    if (filter.pending.match === "all" ? hits < filter.pending.values.length : hits === 0) return "no";
  }
  if (filter.scoreMin !== undefined || filter.scoreMax !== undefined) {
    const [min, max] = [filter.scoreMin ?? 0, filter.scoreMax ?? 100];
    if (row.low === undefined || row.high === undefined || row.rubricVersion !== rubricVersion || row.stale) unknown = true;
    else if (row.complete) {
      if (row.score < min || row.score > max) return "no";
    } else if (row.high < min || row.low > max) return "no";
    else unknown = true;
  }
  if (filter.shift) {
    const { days, match, from, to } = filter.shift;
    if (from !== undefined) {
      // Days alone never say which hours. Without hours, someone who can't do the days is ruled out and anyone else is unknown.
      if (row.hours.length) {
        const free = daysCovered(row.hours, { kind: "hours", days, from, to: to!, match });
        if (match === "all" ? free.length < days.length : free.length === 0) return "no";
      } else if (row.days.length && (match === "all" ? !days.every((day) => row.days.includes(day)) : !days.some((day) => row.days.includes(day)))) return "no";
      else unknown = true;
    } else if (!row.days.length) unknown = true;
    else if (match === "all" ? !days.every((day) => row.days.includes(day)) : !days.some((day) => row.days.includes(day))) return "no";
  }
  if (filter.areas) {
    if (!row.areas.length) unknown = true;
    else if (filter.areas.match === "all" ? !filter.areas.values.every((area) => row.areas.includes(area)) : !filter.areas.values.some((area) => row.areas.includes(area))) return "no";
  }
  if (filter.experienceMin !== undefined) {
    if (row.experienceYears === undefined) unknown = true;
    else if (row.experienceYears < filter.experienceMin) return "no";
  }
  if (filter.jobsMin !== undefined) {
    if (row.jobsPerWeek === undefined) unknown = true;
    else if (row.jobsPerWeek < filter.jobsMin) return "no";
  }
  return unknown ? "unknown" : "yes";
}

// ── Reading ──────────────────────────────────────────────────────────────────────────────────────

/** Where a read stopped: the row's place in the order it was reading. Holds a date or a score and a filing time, never a person. */
export type Cursor = { at: number; filed: number };
export const cursorWords = (cursor: Cursor) => `${cursor.at}~${cursor.filed}`;
export function cursorFrom(value: string | null | undefined): Cursor | null {
  if (!value) return null;
  const [at, filed, extra] = value.split("~").map(Number);
  if (extra !== undefined || !Number.isFinite(at) || !Number.isFinite(filed)) throw userError("That page link isn't valid. Open the list again.");
  return { at, filed };
}

type Order = { rows: (after: Cursor | null, tie: boolean) => AsyncIterable<SearchRow>; at: (row: SearchRow) => number; desc: boolean };

/** The index to walk for this filter: the narrowest one that is already in the order asked for. */
function orderFor(ctx: Ctx, companyId: Id<"companies">, filter: ApplicantFilter, sort: Sort, rubricVersion: number): Order {
  const table = () => ctx.db.query("applicationSearch");
  const only = <T>(values: T[] | undefined) => (values?.length === 1 ? values[0] : undefined);
  // `tie`: the rest of the rows sharing the cursor's date, filed before (or after) it. Then everything past that date.
  /* eslint-disable @typescript-eslint/no-explicit-any -- one range built the same way over several indexes; each index's own fields are named in its call. */
  const walk = (index: string, prefix: [string, unknown][], field: string, desc: boolean, floor?: number): Order => ({
    at: (row) => (row as any)[field],
    desc,
    rows: (after, tie) =>
      (table() as any)
        .withIndex(index, (q: any) => {
          let range = prefix.reduce((r, [name, value]) => r.eq(name, value), q.eq("companyId", companyId));
          if (after && tie) range = range.eq(field, after.at)[desc ? "lt" : "gt"]("_creationTime", after.filed);
          else if (desc) {
            if (floor !== undefined) range = range.gte(field, floor);
            if (after) range = range.lt(field, after.at);
          } else if (after) range = range.gt(field, after.at);
          return range;
        })
        .order(desc ? "desc" : "asc"),
  });
  /* eslint-enable @typescript-eslint/no-explicit-any */
  if (sort === "score") return walk("by_company_need_score", [["needId", filter.needId], ["rubricVersion", rubricVersion]], "score", true, 0);
  if (sort === "due") {
    const hold = only(filter.hold);
    if (hold) return walk("by_company_hold_due", [["hold", hold]], "holdDueAt", false);
    return walk("by_company_open_due", [["open", "yes"]], "dueAt", false);
  }
  const desc = sort === "newest";
  const route = only(filter.routes);
  if (route) return walk("by_company_route_applied", [["route", route]], "appliedAt", desc);
  const stage = only(filter.stages);
  if (stage) return walk("by_company_stage_applied", [["stage", stage]], "appliedAt", desc);
  if (filter.needId) return walk("by_company_need_applied", [["needId", filter.needId]], "appliedAt", desc);
  const standing = only(filter.standings);
  if (standing) return walk("by_company_standing_applied", [["standing", standing]], "appliedAt", desc);
  if (filter.open !== undefined) return walk("by_company_open_applied", [["open", filter.open ? "yes" : "no"]], "appliedAt", desc);
  return walk("by_company_applied", [], "appliedAt", desc);
}

export const currentRubricVersion = async (ctx: Ctx, companyId: Id<"companies">, needId: Id<"hiringNeeds"> | undefined): Promise<number> => {
  if (!needId) return 0;
  const row = await ctx.db.query("screeningRubrics").withIndex("by_company_need", (q) => q.eq("companyId", companyId).eq("needId", needId)).first();
  return row?.publishedVersion ?? 0;
};

export type Scanned = {
  rows: SearchRow[];
  /** Rows looked at that match everything known about them, but leave part of the filter unanswered. */
  unresolved: SearchRow[];
  looked: number;
  /** Where to carry on, or null once everything eligible has been looked at. */
  next: Cursor | null;
  done: boolean;
};

/** The most rows one read looks at. About a third of what Convex allows in one call, leaving room for the rows' own records. */
export const LOOK = 2_000;

/**
 * Walks the eligible applications in order from `after`. Stops once `limit` have matched, at `through` (the end of a page
 * already on screen, so a page keeps its edges while its rows change), or after looking at `look` rows.
 */
export async function scan(ctx: Ctx, companyId: Id<"companies">, input: { filter: ApplicantFilter; sort: Sort; after?: Cursor | null; through?: Cursor | null; limit: number; look?: number; now: number }): Promise<Scanned> {
  const { filter, sort, now } = input;
  if (sort === "score" && !filter.needId) throw userError("Scores are only compared within one role. Choose the role first.");
  const version = await currentRubricVersion(ctx, companyId, filter.needId);
  const order = orderFor(ctx, companyId, filter, sort, version);
  const look = Math.min(input.look ?? LOOK, 8_000);
  const out: Scanned = { rows: [], unresolved: [], looked: 0, next: null, done: false };
  const past = (row: SearchRow, end: Cursor) => {
    const at = order.at(row) ?? FAR;
    if (at !== end.at) return order.desc ? at < end.at : at > end.at;
    return order.desc ? row._creationTime < end.filed : row._creationTime > end.filed;
  };
  const after = input.after ?? null;
  for (const tie of after ? [true, false] : [false]) {
    for await (const row of order.rows(after, tie)) {
      if (input.through && past(row, input.through)) return { ...out, next: input.through, done: false };
      out.looked += 1;
      const verdict = test(row, filter, now, version);
      if (verdict === "yes") out.rows.push(row);
      else if (verdict === "unknown") out.unresolved.push(row);
      if ((!input.through && out.rows.length >= input.limit) || out.looked >= look) return { ...out, next: { at: order.at(row) ?? FAR, filed: row._creationTime }, done: false };
    }
  }
  return { ...out, next: null, done: true };
}

/** Reads on until everyone eligible has been looked at, within what one call may read. `exact` is false when some weren't reached: a count from it is "at least". */
export async function scanAll(ctx: Ctx, companyId: Id<"companies">, input: { filter: ApplicantFilter; sort: Sort; now: number }): Promise<{ rows: SearchRow[]; unresolved: SearchRow[]; looked: number; exact: boolean }> {
  const all = { rows: [] as SearchRow[], unresolved: [] as SearchRow[], looked: 0, exact: false };
  let after: Cursor | null = null;
  for (let part = 0; part < 3 && !all.exact; part += 1) {
    const got: Scanned = await scan(ctx, companyId, { ...input, after, limit: Infinity });
    all.rows.push(...got.rows);
    all.unresolved.push(...got.unresolved);
    all.looked += got.looked;
    all.exact = got.done;
    after = got.next;
  }
  return all;
}

// ── Ready-made views ─────────────────────────────────────────────────────────────────────────────

export const PRESETS = [
  { key: "all", name: "All", filter: { open: true }, sort: "newest" as Sort, words: "Everyone still being worked, whatever their answers." },
  { key: "ready", name: "Ready for review", filter: { open: true, stages: ["screening", "interview", "decision_pending"], standings: ["ready"] }, sort: "newest" as Sort, words: "Every requirement is met and nothing is missing. A person decides what happens next." },
  { key: "needs_information", name: "Needs information", filter: { open: true, standings: ["needs_information", "conflict"] }, sort: "newest" as Sort, words: "An answer is missing, or two sources disagree." },
  { key: "mismatch", name: "Requirement mismatch", filter: { open: true, standings: ["mismatch"] }, sort: "newest" as Sort, words: "A requirement isn’t met. Nobody is turned down because of it: check with them, then decide." },
  { key: "person", name: "A person checks", filter: { open: true, standings: ["person"] }, sort: "newest" as Sort, words: "The role leaves something to a person’s judgment." },
  { key: "hold_due", name: "Hold due", filter: { open: true, hold: ["hold"] }, sort: "due" as Sort, words: "On hold, soonest first." },
  { key: "waitlist", name: "Waitlist", filter: { open: true, hold: ["waitlist"] }, sort: "due" as Sort, words: "Fits, with no place now." },
  { key: "stale", name: "Stale review", filter: { open: true, overdue: true }, sort: "due" as Sort, words: "Waiting on your team past the date it was due." },
  // The hiring path.
  { key: "awaiting_acceptance", name: "Awaiting acceptance", filter: { open: true, routes: ["offer_sending", "awaiting_acceptance"] }, sort: "newest" as Sort, words: "An offer went out under the role’s hiring path." },
  { key: "onboarding", name: "Onboarding in progress", filter: { open: true, routes: ["onboarding"] }, sort: "newest" as Sort, words: "Accepted, with steps of their own to finish." },
  { key: "needs_verification", name: "Needs verification", filter: { open: true, routes: ["needs_verification"] }, sort: "newest" as Sort, words: "Only a check your office does is left." },
  { key: "waiting_owner", name: "Waiting for owner", filter: { open: true, routes: ["waiting_owner", "exception"] }, sort: "newest" as Sort, words: "Ready for work, or stopped on something the approved rules don’t cover." },
  { key: "capacity", name: "Capacity waitlist", filter: { open: true, routes: ["capacity"] }, sort: "oldest" as Sort, words: "Everything is met and every opening is taken. In the order they became eligible." },
  { key: "activated", name: "Activated", filter: { routes: ["activated"] }, sort: "newest" as Sort, words: "Active cleaners who came through a hiring path." },
] satisfies { key: string; name: string; filter: ApplicantFilter; sort: Sort; words: string }[];
export type PresetKey = (typeof PRESETS)[number]["key"];
export const presetBy = (key: unknown) => PRESETS.find((row) => row.key === key);

/** "Ready to interview", or "Meets requirements" for a role that skips interviews: one role, everything known, at or above its line. */
export function shortlist(needId: Id<"hiringNeeds">, threshold: number, scored: boolean, interviews: boolean): { name: string; filter: ApplicantFilter; sort: Sort } {
  return { name: interviews ? "Ready to interview" : "Meets requirements", filter: { needId, open: true, requirement: ["met"], evidence: "complete", ...(scored ? { scoreMin: threshold } : {}) }, sort: scored ? "score" : "newest" };
}

