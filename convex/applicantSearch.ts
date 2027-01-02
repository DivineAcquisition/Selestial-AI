/**
 * The applicants a person is looking for (docs/recruiter/15-screening-and-hiring-path.md, "Finding applicants"). One
 * checked filter for the Applicants page, the pipeline board, dashboard links, saved views, the agent and Company Chat,
 * answered over everyone who is eligible and a page at a time. A count says when it isn't finished counting.
 *
 * Acting on several people at once acts on exactly the people who were reviewed, as they were when they were reviewed.
 * Anyone who changed since is left out and named. Nobody can be turned down in bulk.
 */
import { v } from "convex/values";

import { api, internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import { internalMutation, type QueryCtx } from "./_generated/server";
import { owned } from "./lib/access";
import { areaBuilders, type MemberAccess } from "./lib/builders";
import { userError } from "./lib/errors";
import { byMember, recordEvent } from "./lib/events";
import { literals } from "./lib/statuses";
import { isActive } from "./lib/recruiter/applications";
import { questionFor } from "./lib/recruiter/match/clarify";
import { matchWords, STANDING_WORDS } from "./lib/recruiter/match/evaluate";
import { applicantFilterValidator, sortValidator, type ApplicantFilter } from "./lib/recruiter/match/schema";
import { buildStep, checkFilter, checkStep, cursorFrom, cursorWords, isReady, LOOK, pendingOf, PRESETS, scan, searchState, shortlist, test, type SearchRow } from "./lib/recruiter/match/search";
import { latestEvaluation, matchingAvailable, matchingOn, rubricOf, rubricVersion } from "./lib/recruiter/match/store";
import { policyFor } from "./lib/recruiter/match/policy";
import { USABLE_CONTACT } from "./lib/recruiter/schema";
import { latestScreening } from "./lib/recruiter/screening";
import { DAY } from "./lib/recruiter/settings";
import { text } from "./lib/text";

const { companyMutation, companyQuery, managerMutation, managerQuery } = areaBuilders("recruiting");

const PAGE = 25;
const PAGE_MAX = 100;

/** A row as a list shows it: enough to decide who to open, and nothing they wrote. */
export async function listRow(ctx: QueryCtx, row: SearchRow, now: number) {
  const application = await ctx.db.get(row.applicationId);
  const applicant = await ctx.db.get(row.applicantId);
  const need = row.needId ? await ctx.db.get(row.needId) : null;
  const removed = application?.redactedAt !== undefined;
  const assignee = application?.hold ? await ctx.db.get(application.hold.assigneeId) : null;
  const scored = row.low !== undefined && row.high !== undefined;
  const checked = row.standing === "not_scored" ? null : await latestEvaluation(ctx, { _id: row.applicationId, companyId: row.companyId });
  return {
    applicationId: row.applicationId,
    rev: row.rev,
    name: removed ? null : (applicant?.name ?? null),
    detailsRemoved: removed,
    needId: row.needId ?? null,
    role: need?.title ?? null,
    roleSeen: application?.roleSeen ?? null,
    stage: row.stage,
    next: row.next,
    source: row.source,
    appliedAt: row.appliedAt,
    submittedAt: row.submittedAt ?? null,
    requirement: row.requirement,
    standing: row.standing,
    standingWords: STANDING_WORDS[row.standing],
    /** What the role requires of them, one mark each, in the role's order. Empty where it has no approved rules or nobody has checked yet. */
    musts: checked ? checked.results.filter((result) => result.use !== "preferred" && result.state !== "not_applicable").slice(0, 8).map((result) => ({ key: result.key, label: result.label, state: result.state })) : [],
    match: scored ? { low: row.low!, high: row.high!, complete: row.complete, words: matchWords({ low: row.low!, high: row.high! }) } : null,
    stale: row.stale,
    rubricVersion: row.rubricVersion || null,
    pending: pendingOf(row, now),
    nextAction: application?.nextAction ?? null,
    hold: application?.hold ? { kind: application.hold.kind, dueAt: application.hold.dueAt, missing: application.hold.missing ?? null, reason: application.hold.reason, assignee: assignee?.name ?? null } : null,
    route: row.route ?? null,
    closure: row.closure ?? null,
    contactStatus: application?.contact.status ?? null,
    bounced: application?.contact.bouncedAt !== undefined,
    withPerson: application?.withPersonSince !== undefined,
    waitingOnReply: application?.questionSince !== undefined,
  };
}

const progress = (state: Doc<"applicationSearchState"> | null) => (isReady(state) ? { ready: true as const } : { ready: false as const, built: state?.built ?? 0 });

/** Whether the list can answer yet, and how far it has got while it can't. Until then the page shows what it always did. */
export const state = companyQuery({
  args: {},
  handler: async (ctx) => {
    // Comes with screening by rules, which each company's Owner turns on. Off: the page is what it was.
    const offered = matchingOn(ctx.company);
    return offered ? { offered, ...progress(await searchState(ctx, ctx.companyId)) } : { offered, ready: false as const, built: 0 };
  },
});

/**
 * One page. `after` is where the page before it ended. `through` is where this one ended when it was first shown: with
 * it, a page already on screen keeps the same edges however the list around it changes, so nobody is shown twice or missed.
 */
export const page = companyQuery({
  args: { filter: applicantFilterValidator, sort: sortValidator, after: v.optional(v.union(v.string(), v.null())), through: v.optional(v.union(v.string(), v.null())), limit: v.optional(v.number()) },
  handler: async (ctx, args) => {
    const filter = await ownFilter(ctx, args.filter);
    const now = Date.now();
    const limit = Math.min(Math.max(1, Math.floor(args.limit ?? PAGE)), PAGE_MAX);
    const found = await scan(ctx, ctx.companyId, { filter, sort: args.sort, after: cursorFrom(args.after), through: cursorFrom(args.through), limit, now });
    return {
      rows: await Promise.all(found.rows.map((row) => listRow(ctx, row, now))),
      next: found.next ? cursorWords(found.next) : null,
      done: found.done,
      looked: found.looked,
      /** Looked at on this page and unclear: they match everything known about them. */
      unresolved: found.unresolved.length,
      search: progress(await searchState(ctx, ctx.companyId)),
    };
  },
});

/** Another company's role, member or view in a filter is "Not found.", like everywhere else. */
async function ownFilter(ctx: QueryCtx & MemberAccess, input: ApplicantFilter): Promise<ApplicantFilter> {
  const filter = checkFilter(input);
  if (filter.needId) await owned(ctx, filter.needId);
  if (filter.interviewerId) await owned(ctx, filter.interviewerId);
  return filter;
}

/**
 * How many match, a stretch at a time: the page adds the stretches up and says "so far" until the last one is in. Split
 * by stage and standing, so the board and the filter's own choices show the same numbers as the list.
 */
export const count = companyQuery({
  args: { filter: applicantFilterValidator, after: v.optional(v.union(v.string(), v.null())) },
  handler: async (ctx, args) => {
    const filter = await ownFilter(ctx, args.filter);
    const found = await scan(ctx, ctx.companyId, { filter, sort: "newest", after: cursorFrom(args.after), limit: Infinity, look: LOOK, now: Date.now() });
    const tally = <K extends string>(pick: (row: SearchRow) => K) => {
      const out: Partial<Record<K, number>> = {};
      for (const row of found.rows) out[pick(row)] = (out[pick(row)] ?? 0) + 1;
      return out;
    };
    return { matched: found.rows.length, unresolved: found.unresolved.length, looked: found.looked, next: found.next ? cursorWords(found.next) : null, done: found.done, stages: tally((row) => row.stage), standings: tally((row) => row.standing), search: progress(await searchState(ctx, ctx.companyId)) };
  },
});

/** Everyone who leaves part of the filter unanswered, to be asked rather than forgotten. A page at a time, like the list. */
export const unresolved = companyQuery({
  args: { filter: applicantFilterValidator, after: v.optional(v.union(v.string(), v.null())) },
  handler: async (ctx, args) => {
    const filter = await ownFilter(ctx, args.filter);
    const now = Date.now();
    const found = await scan(ctx, ctx.companyId, { filter, sort: "newest", after: cursorFrom(args.after), limit: Infinity, look: LOOK, now });
    return { rows: await Promise.all(found.unresolved.slice(0, PAGE_MAX).map((row) => listRow(ctx, row, now))), total: found.unresolved.length, next: found.next ? cursorWords(found.next) : null, done: found.done };
  },
});

/** Submitted applications waiting for a person, longest first, with Recruiter's reading of each. Every one is reachable, however many there are. */
export const review = companyQuery({
  args: { after: v.optional(v.union(v.string(), v.null())), through: v.optional(v.union(v.string(), v.null())) },
  handler: async (ctx, args) => {
    const now = Date.now();
    const found = await scan(ctx, ctx.companyId, { filter: { open: true, stages: ["application_submitted", "screening"] }, sort: "oldest", after: cursorFrom(args.after), through: cursorFrom(args.through), limit: 20, now });
    const rows = [];
    for (const row of found.rows) {
      const application = await ctx.db.get(row.applicationId);
      if (application) rows.push({ ...(await listRow(ctx, row, now)), screening: await latestScreening(ctx, application) });
    }
    return { rows, next: found.next ? cursorWords(found.next) : null, done: found.done };
  },
});

/** The ready-made views with their counts, over everyone open, and this person's own and shared views. */
export const views = companyQuery({
  args: { needId: v.optional(v.id("hiringNeeds")), after: v.optional(v.union(v.string(), v.null())) },
  handler: async (ctx, args) => {
    const need = args.needId ? await owned(ctx, args.needId) : null;
    const now = Date.now();
    const found = await scan(ctx, ctx.companyId, { filter: { ...(need ? { needId: need._id } : {}), open: true }, sort: "newest", after: cursorFrom(args.after), limit: Infinity, look: LOOK, now });
    const counts = Object.fromEntries(PRESETS.map((preset) => [preset.key, 0])) as Record<string, number>;
    for (const row of found.rows) for (const preset of PRESETS) if (preset.key !== "activated" && test(row, preset.filter as ApplicantFilter, now, 0) === "yes") counts[preset.key] += 1;
    const saved = await ctx.db.query("applicantViews").withIndex("by_company", (q) => q.eq("companyId", ctx.companyId)).take(200);
    let ready = null;
    if (need && matchingOn(ctx.company)) {
      const row = await rubricOf(ctx, need);
      const rules = row?.on && row.publishedVersion !== undefined ? await rubricVersion(ctx, need, row.publishedVersion) : null;
      if (rules) ready = { ...shortlist(need._id, rules.rubric.threshold, rules.rubric.rules.some((rule) => rule.use === "preferred"), !(await policyFor(ctx, need))), threshold: rules.rubric.threshold };
    }
    return {
      screening: matchingAvailable() && matchingOn(ctx.company),
      presets: PRESETS.map((preset) => ({ key: preset.key, name: preset.name, words: preset.words, filter: preset.filter as ApplicantFilter, sort: preset.sort, count: preset.key === "activated" ? null : counts[preset.key] })),
      next: found.next ? cursorWords(found.next) : null,
      done: found.done,
      /** For one role with approved screening: everything known, everything met, at or above the Owner's line. It only sorts a list. */
      ready,
      saved: saved
        .filter((row) => row.shared || row.createdBy === ctx.member._id)
        .map((row) => ({ viewId: row._id, name: row.name, filter: row.filter, sort: row.sort, shared: row.shared, mine: row.createdBy === ctx.member._id, byRecruiter: row.byRecruiter === true })),
      canShare: ctx.role === "owner" || ctx.role === "manager",
      search: progress(await searchState(ctx, ctx.companyId)),
    };
  },
});

const VIEWS_MAX = 50;

/** Keeps a filter under a name. Private unless a Manager or the Owner shares it. Words typed into search are never kept. */
export const saveView = companyMutation({
  args: { name: v.string(), filter: applicantFilterValidator, sort: sortValidator, shared: v.optional(v.boolean()) },
  handler: async (ctx, args) => {
    if (args.shared && ctx.role !== "owner" && ctx.role !== "manager") throw userError("Only the Owner or a Manager can share a view with the team.", "not_allowed");
    const filter = await ownFilter(ctx, args.filter);
    delete filter.text;
    if (args.sort === "score" && !filter.needId) throw userError("Scores are only compared within one role. Choose the role first.");
    const name = text(args.name, "The view's name", 60);
    const mine = (await ctx.db.query("applicantViews").withIndex("by_company", (q) => q.eq("companyId", ctx.companyId)).take(1_000)).filter((row) => row.createdBy === ctx.member._id);
    const same = mine.find((row) => row.name.toLowerCase() === name.toLowerCase());
    const now = Date.now();
    if (same) {
      await ctx.db.patch(same._id, { filter, sort: args.sort, shared: args.shared ?? same.shared, updatedAt: now });
      return same._id;
    }
    if (mine.length >= VIEWS_MAX) throw userError(`You can keep up to ${VIEWS_MAX} views. Remove one first.`);
    return ctx.db.insert("applicantViews", { companyId: ctx.companyId, name, filter, sort: args.sort, shared: args.shared ?? false, createdBy: ctx.member._id, createdAt: now, updatedAt: now });
  },
});

export const changeView = companyMutation({
  args: { viewId: v.id("applicantViews"), name: v.optional(v.string()), shared: v.optional(v.boolean()), remove: v.optional(v.boolean()) },
  handler: async (ctx, args) => {
    const row = await owned(ctx, args.viewId);
    const manages = ctx.role === "owner" || ctx.role === "manager";
    // Someone else's private view isn't there as far as anyone else can tell. A shared one is the team's: a Manager may change it.
    if (row.createdBy !== ctx.member._id && !row.shared) throw userError("Not found.", "not_found");
    if (row.createdBy !== ctx.member._id && !manages) throw userError("Only the person who made this view, a Manager or the Owner can change it.", "not_allowed");
    if (args.shared && !manages) throw userError("Only the Owner or a Manager can share a view with the team.", "not_allowed");
    if (args.remove) {
      await ctx.db.delete(row._id);
      return null;
    }
    await ctx.db.patch(row._id, { ...(args.name !== undefined ? { name: text(args.name, "The view's name", 60) } : {}), ...(args.shared !== undefined ? { shared: args.shared } : {}), updatedAt: Date.now() });
    return null;
  },
});

// ── Several people at once ───────────────────────────────────────────────────────────────────────

/** Declining isn't here and can't be added by a filter: each person who is turned down is turned down by someone who opened their application. */
export const BULK = ["ask", "hold", "waitlist", "release", "rescreen"] as const;
export type Bulk = (typeof BULK)[number];
const BULK_MAX = 50;
const picked = v.array(v.object({ applicationId: v.id("applications"), rev: v.number() }));

/** Why this can't be done for one applicant now, or null. The same reasons the action itself gives. */
async function refusal(ctx: QueryCtx & MemberAccess, action: Bulk, application: Doc<"applications">): Promise<string | null> {
  if (!isActive(application)) return "The application has ended.";
  if (application.redactedAt) return "Their details were removed.";
  if (action === "ask") {
    const applicant = await ctx.db.get(application.applicantId);
    if (applicant?.doNotContact) return "They asked not to be contacted.";
    if (!USABLE_CONTACT.includes(application.contact.status) || !application.contact.address || application.contact.bouncedAt !== undefined) return "There is no address that reaches them.";
    if (application.withPersonSince !== undefined) return "Someone on your team has this applicant.";
    if (application.hold) return "They are on hold.";
    if (application.nextAction?.by === "applicant") return "They have already been asked.";
    if (!(await questionFor(ctx, application))) return "Nothing is missing.";
    return null;
  }
  const reviewable = ["screening", "interview", "decision_pending"].includes(application.stage);
  if (action === "hold" || action === "waitlist") {
    if (!reviewable) return "They haven't submitted an application, or an offer is out.";
    return application.hold?.kind === action ? (action === "hold" ? "Already on hold." : "Already on the waitlist.") : null;
  }
  if (action === "release") return application.hold ? null : "They aren't on hold.";
  return application.submittedAt === undefined ? "They haven't submitted an application." : null;
}

/** What acting on these people would do: who is included, who isn't and why, and the exact words each would be sent. Changes nothing. */
export const bulkPreview = managerQuery({
  args: { action: literals(BULK), picked },
  handler: async (ctx, args) => {
    if (args.picked.length === 0) throw userError("Choose at least one applicant.");
    if (args.picked.length > BULK_MAX) throw userError(`Choose up to ${BULK_MAX} at a time.`);
    const included: { applicationId: Id<"applications">; name: string | null; question: string | null }[] = [];
    const excluded: { applicationId: Id<"applications">; name: string | null; why: string }[] = [];
    for (const item of args.picked) {
      const application = await owned(ctx, item.applicationId);
      const name = (await ctx.db.get(application.applicantId))?.name ?? null;
      const why = (await changed(ctx, item)) ?? (await refusal(ctx, args.action, application));
      if (why) excluded.push({ applicationId: application._id, name, why });
      else included.push({ applicationId: application._id, name, question: args.action === "ask" ? ((await questionFor(ctx, application))?.question ?? null) : null });
    }
    return { included, excluded };
  },
});

async function changed(ctx: QueryCtx, item: { applicationId: Id<"applications">; rev: number }): Promise<string | null> {
  const row = await ctx.db.query("applicationSearch").withIndex("by_application", (q) => q.eq("applicationId", item.applicationId)).first();
  return row?.rev === item.rev ? null : "Something about them changed after you looked. Review them again.";
}

/**
 * Does one reviewed action for the people chosen. Each is checked again as they are now and done in a change of its own,
 * so one refusal undoes nothing for the others, and pressing it twice finds everyone already changed.
 */
export const bulkRun = managerMutation({
  args: { action: literals(BULK), picked, reason: v.optional(v.string()), dueAt: v.optional(v.number()), missing: v.optional(v.string()), mayReconnect: v.optional(v.boolean()) },
  handler: async (ctx, args): Promise<{ done: number; skipped: { applicationId: Id<"applications">; why: string }[] }> => {
    if (args.picked.length === 0 || args.picked.length > BULK_MAX) throw userError(`Choose from 1 to ${BULK_MAX} applicants.`);
    if ((args.action === "hold" || args.action === "waitlist") && !args.reason?.trim()) throw userError("Write a short reason. It's kept on each application.");
    const skipped: { applicationId: Id<"applications">; why: string }[] = [];
    let done = 0;
    for (const item of args.picked) {
      const application = await owned(ctx, item.applicationId);
      const why = (await changed(ctx, item)) ?? (await refusal(ctx, args.action, application));
      if (why) {
        skipped.push({ applicationId: application._id, why });
        continue;
      }
      try {
        if (args.action === "ask") {
          const asked: { outcome: string; detail: string } = await ctx.runMutation(api.screeningRules.ask, { companyId: ctx.companyId, applicationId: application._id });
          if (asked.outcome === "refused") {
            skipped.push({ applicationId: application._id, why: asked.detail });
            continue;
          }
        } else if (args.action === "release") await ctx.runMutation(api.applications.releaseHold, { companyId: ctx.companyId, applicationId: application._id });
        else if (args.action === "rescreen") await ctx.runMutation(api.screeningRules.rescreen, { companyId: ctx.companyId, applicationId: application._id, reason: args.reason });
        else {
          await ctx.runMutation(api.applications.decide, {
            companyId: ctx.companyId, applicationId: application._id, decision: "hold", reason: args.reason,
            hold: { dueAt: args.dueAt ?? Date.now() + 7 * DAY, ...(args.missing ? { missing: args.missing } : {}), ...(args.action === "waitlist" ? { waitlist: { scope: "role" as const, mayReconnect: args.mayReconnect === true } } : {}) },
          });
        }
        done += 1;
      } catch (error) {
        skipped.push({ applicationId: application._id, why: (error as { data?: { message?: string } }).data?.message ?? "It couldn't be done." });
      }
    }
    await recordEvent(ctx, { companyId: ctx.companyId, type: "applicants.bulk", actor: byMember(ctx), subject: { table: "companies", id: ctx.companyId }, data: { action: args.action, chosen: args.picked.length, done, skipped: skipped.length } });
    return { done, skipped };
  },
});

// ── Keeping the search copy ──────────────────────────────────────────────────────────────────────

/** Starts building this company's search copy, or carries on. Opening the page asks for it; so does the schedule. */
export const ensure = companyMutation({
  args: {},
  handler: async (ctx) => {
    if (!matchingOn(ctx.company)) return { ready: false };
    if (isReady(await searchState(ctx, ctx.companyId))) return { ready: true };
    await ctx.scheduler.runAfter(0, internal.applicantSearch.build, { companyId: ctx.companyId });
    return { ready: false };
  },
});

export const build = internalMutation({
  args: { companyId: v.id("companies") },
  handler: async (ctx, args) => {
    if (!(await ctx.db.get(args.companyId))) return null;
    if (!(await buildStep(ctx, args.companyId)).ready) await ctx.scheduler.runAfter(0, internal.applicantSearch.build, args);
    return null;
  },
});

/** Checks a batch of each company's copy against the records, and starts any that aren't built. One company per run of its own. */
export const sweep = internalMutation({
  args: {},
  handler: async (ctx) => {
    for (const state of await ctx.db.query("applicationSearchState").withIndex("by_status", (q) => q.eq("status", "building")).take(50)) await ctx.scheduler.runAfter(0, internal.applicantSearch.build, { companyId: state.companyId });
    for (const state of await ctx.db.query("applicationSearchState").withIndex("by_status", (q) => q.eq("status", "ready")).take(500)) await ctx.scheduler.runAfter(0, internal.applicantSearch.check, { stateId: state._id });
    return null;
  },
});

export const check = internalMutation({
  args: { stateId: v.id("applicationSearchState") },
  handler: async (ctx, args) => {
    const state = await ctx.db.get(args.stateId);
    if (!state) return null;
    if (!isReady(state)) await ctx.scheduler.runAfter(0, internal.applicantSearch.build, { companyId: state.companyId });
    else await checkStep(ctx, state);
    return null;
  },
});

