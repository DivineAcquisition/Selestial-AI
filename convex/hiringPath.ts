/**
 * A role's hiring path (docs/recruiter/15-screening-and-hiring-path.md): interview first, or an approved offer to everyone
 * who meets every requirement, with or without the Owner's last look before a new cleaner can work.
 *
 * The Owner's approval names exactly what they were shown and is two permissions, given one at a time. Turning it off
 * stops the next offer and the next activation at once; it takes nothing back that someone was already promised. What
 * moves an application is lib/recruiter/match/route.ts, always from the records as they are; the schedule here only makes
 * sure nobody is forgotten when an event is missed or a run is cut short.
 */
import { v } from "convex/values";

import type { Doc } from "./_generated/dataModel";
import { internal } from "./_generated/api";
import { internalAction, internalMutation, type MutationCtx, type QueryCtx } from "./_generated/server";
import { steady } from "./agents/runtime/steady";
import { owned } from "./lib/access";
import { authorityFor } from "./lib/authority";
import { agentVerdict } from "./lib/billing/access";
import { areaBuilders } from "./lib/builders";
import { applyPolicy, permissionRows, snapshotOf } from "./lib/controls/policy";
import { userError } from "./lib/errors";
import { byMember, recordEvent } from "./lib/events";
import { actionDef, rank } from "./lib/permissionCatalog";
import { isActive, SYSTEM } from "./lib/recruiter/applications";
import { openingsOf } from "./lib/recruiter/match/capacity";
import { ACTIVATE, autoHiringAvailable, autoHiringOn, PATH_WORDS, POLICY_DAYS, policyFor, policyProblem, policyWords, proposePolicy, STANDING_OFFER, untilFrom, type Asked } from "./lib/recruiter/match/policy";
import { advance, askAboutPath, isLive, lookAgain, recheckRole, routeOf, settlePath } from "./lib/recruiter/match/route";
import { LIVE_ROUTE, pathValidator, ROUTE_STATES, type RouteState } from "./lib/recruiter/match/schema";
import { matchingAvailable, matchingOn, rubricInForce, rubricOf } from "./lib/recruiter/match/store";
import { HOUR } from "./lib/recruiter/settings";
import { text } from "./lib/text";

const { companyQuery, managerMutation, managerQuery, ownerMutation } = areaBuilders("recruiting");

type Ctx = QueryCtx | MutationCtx;

export const askedValidator = {
  path: pathValidator,
  startConditions: v.string(),
  expectations: v.string(),
  seats: v.number(),
  days: v.number(),
  maySendOffer: v.optional(v.boolean()),
};

const COUNT_CAP = 500;

/** People on this role's path by where they are. Exact up to `COUNT_CAP` in each place, and says when there are more. */
async function countsFor(ctx: Ctx, need: Doc<"hiringNeeds">): Promise<{ counts: Record<RouteState, number>; more: boolean; checkedAt: number | null; nextCheckAt: number | null }> {
  const counts = Object.fromEntries(ROUTE_STATES.map((state) => [state, 0])) as Record<RouteState, number>;
  let more = false;
  let checkedAt: number | null = null;
  let nextCheckAt: number | null = null;
  for (const state of ROUTE_STATES) {
    const rows = await ctx.db.query("hiringRoutes").withIndex("by_company_need_state", (q) => q.eq("companyId", need.companyId).eq("needId", need._id).eq("state", state)).take(COUNT_CAP);
    counts[state] = rows.length;
    if (rows.length === COUNT_CAP) more = true;
    for (const row of rows) {
      checkedAt = Math.max(checkedAt ?? 0, row.checkedAt);
      if (LIVE_ROUTE.includes(row.state)) nextCheckAt = Math.min(nextCheckAt ?? Infinity, row.nextCheckAt);
    }
  }
  return { counts, more, checkedAt, nextCheckAt };
}

const levelOf = async (ctx: Ctx, company: Doc<"companies">, action: string) => {
  const authority = await authorityFor(ctx, company._id, action);
  return authority.kind === "level" ? { on: rank(authority.level) > rank("propose"), words: null } : { on: false, words: authority.kind === "paused" ? "Paused." : authority.kind === "unavailable" ? authority.why : "Off." };
};

/** Everything about a role's path: what is approved, by whom and until when, what stops it now, and how many are where. The one place every screen and chat reads it. */
export async function describePath(ctx: Ctx, company: Doc<"companies">, need: Doc<"hiringNeeds">, showPay: boolean) {
  const now = Date.now();
  const policy = await policyFor(ctx, need);
  const problem = policy ? await policyProblem(ctx, company, need, policy, policy.maySendOffer ? "offer" : "activate", now) : null;
  const seats = await openingsOf(ctx, need, now);
  const running = policy ? await countsFor(ctx, need) : null;
  const earlier = await ctx.db.query("hiringPolicies").withIndex("by_company_need_version", (q) => q.eq("companyId", need.companyId).eq("needId", need._id)).order("desc").take(10);
  const names = new Map<string, string>();
  for (const row of earlier) for (const id of [row.approvedBy, row.endedBy, row.pausedBy]) if (id && !names.has(id)) names.set(id, (await ctx.db.get(id))?.name ?? "A former member");
  return {
    available: autoHiringAvailable(),
    companyOn: autoHiringOn(company),
    screeningOn: matchingOn(company),
    path: policy?.path ?? ("interview_review" as const),
    pathName: PATH_WORDS[policy?.path ?? "interview_review"].name,
    suggested: company.recruiter?.newRolePath ?? null,
    openings: seats,
    policy: policy
      ? {
          policyId: policy._id, version: policy.version, status: policy.status, words: policyWords(policy, showPay), terms: { ...policy.terms, pay: showPay ? policy.terms.pay : null }, seats: policy.seats, used: seats.byPolicy,
          maySendOffer: policy.maySendOffer, mayActivate: policy.mayActivate, rubricVersion: policy.rubricVersion, approvedBy: names.get(policy.approvedBy)!, approvedAt: policy.approvedAt, from: policy.from, until: policy.until,
          pausedBy: policy.pausedBy ? names.get(policy.pausedBy)! : null, pauseReason: policy.pauseReason ?? null, lastRunAt: policy.lastRunAt ?? null,
          /** What stops it now, whatever the switch says. */
          problem: problem && problem.code !== "not_given" ? problem : null,
          permissions: { offer: await levelOf(ctx, company, STANDING_OFFER), activate: await levelOf(ctx, company, ACTIVATE) },
          counts: running!.counts, more: running!.more, checkedAt: running!.checkedAt, nextCheckAt: running!.nextCheckAt,
        }
      : null,
    history: earlier.map((row) => ({ version: row.version, path: PATH_WORDS[row.path].name, status: row.status, approvedBy: names.get(row.approvedBy)!, approvedAt: row.approvedAt, until: row.until, endedAt: row.endedAt ?? null, endedBy: row.endedBy ? names.get(row.endedBy)! : null, endReason: row.endReason ?? null })),
  };
}

export const forRole = companyQuery({
  args: { needId: v.id("hiringNeeds") },
  handler: async (ctx, args) => {
    const need = await owned(ctx, args.needId);
    return { ...(await describePath(ctx, ctx.company, need, ctx.role === "owner")), paths: PATH_WORDS, days: POLICY_DAYS, canApprove: ctx.role === "owner", canPause: ctx.role === "owner" || ctx.role === "manager" };
  },
});

/** The company's switches and what each open role uses, for Recruiter's settings. The same record the role itself shows. */
export const company = companyQuery({
  args: {},
  handler: async (ctx) => {
    const roles = [];
    for (const status of ["open", "paused", "draft"] as const) {
      for (const need of await ctx.db.query("hiringNeeds").withIndex("by_company_status", (q) => q.eq("companyId", ctx.companyId).eq("status", status)).take(50)) {
        const policy = await policyFor(ctx, need);
        const rules = await rubricOf(ctx, need);
        roles.push({ needId: need._id, title: need.title, path: policy?.path ?? ("interview_review" as const), pathName: PATH_WORDS[policy?.path ?? "interview_review"].name, paused: policy?.status === "paused", screening: rules?.on === true });
      }
    }
    return { screening: { available: matchingAvailable(), on: matchingOn(ctx.company) }, hiring: { available: autoHiringAvailable(), on: autoHiringOn(ctx.company) }, newRolePath: ctx.company.recruiter?.newRolePath ?? ("interview_review" as const), paths: PATH_WORDS, roles };
  },
});

/** The policy a new approval takes over from, when the people already on its path can carry on under the new one: the same rules and the same application. */
async function carriesOver(ctx: Ctx, need: Doc<"hiringNeeds">, binding: { rubricVersion: number; form: Doc<"hiringPolicies">["form"] }): Promise<Doc<"hiringPolicies"> | null> {
  const before = await policyFor(ctx, need);
  return before && before.rubricVersion === binding.rubricVersion && before.form?.formId === binding.form?.formId && before.form?.version === binding.form?.version ? before : null;
}

/** Exactly what approving would allow, what stops it, and what the office still does for each person. Changes nothing. */
export async function previewPath(ctx: Ctx, company: Doc<"companies">, need: Doc<"hiringNeeds">, asked: Asked) {
  const now = Date.now();
  const proposed = await proposePolicy(ctx, company, need, asked, now);
  const before = proposed.binding ? await carriesOver(ctx, need, proposed.binding) : null;
  const waiting = before ? (await countsFor(ctx, need)).counts : null;
  const continues = waiting ? LIVE_ROUTE.reduce((sum, state) => sum + waiting[state], 0) : 0;
  const rules = await rubricInForce(ctx, company, need);
  return {
    ...proposed,
    /** What someone has to meet to get this offer, in the words the Owner approved. */
    requires: rules?.rubric.rules.filter((rule) => rule.use === "required").map((rule) => rule.label) ?? [],
    name: PATH_WORDS[asked.path].name,
    words: PATH_WORDS[asked.path].words,
    until: untilFrom(now, asked.days),
    continues,
    /** Everyone who applied before is left where they are. */
    from: before ? "People already on this role's path carry on under what you approve now. Nobody else who applied before is added." : "Only people who apply after you approve it. Nobody who already applied is added.",
    allows: proposed.binding
      ? [
          proposed.binding.maySendOffer ? "Send this exact offer to each applicant who meets every requirement, one opening each" : "Send no offers. Each one stays yours to send",
          proposed.binding.mayActivate ? "Make them active for Dispatch once every check needed for work is done" : "Bring each person to you, ready, for your approval before they can work",
        ]
      : ["Nothing by itself. You interview, offer and approve each person"],
  };
}

export const preview = managerQuery({
  args: { needId: v.id("hiringNeeds"), ...askedValidator },
  handler: async (ctx, args) => {
    const { needId, ...asked } = args;
    const shown = await previewPath(ctx, ctx.company, await owned(ctx, needId), asked);
    return { ...shown, binding: shown.binding ? { ...shown.binding, terms: { ...shown.binding.terms, pay: ctx.role === "owner" ? shown.binding.terms.pay : null } } : null };
  },
});

function assertMayAutomate(company: Doc<"companies">) {
  if (!autoHiringAvailable()) throw userError("Automatic hiring isn't available on Selestial yet.", "not_allowed");
  if (!autoHiringOn(company)) throw userError("Automatic hiring is off for your company. The Owner turns it on in Recruiter's settings.", "not_allowed");
  const verdict = agentVerdict(company, "recruiter");
  if (!verdict.ok) throw userError(verdict.message, "not_allowed");
}

/** Ends the permission in force, for a new one or for interviews. Offers already sent stay open. */
async function endPolicy(ctx: MutationCtx, policy: Doc<"hiringPolicies">, status: "replaced" | "revoked", by: Doc<"members">, reason: string) {
  await ctx.db.patch(policy._id, { status, endedAt: Date.now(), endedBy: by._id, endReason: reason });
}

/**
 * The Owner approves exactly what the preview showed. `sendOffers` and `activate` are the two permissions, each said
 * outright: what is asked for here must be what the preview named, or nothing is approved.
 */
export const approve = ownerMutation({
  args: { needId: v.id("hiringNeeds"), ...askedValidator, hash: v.string(), sendOffers: v.boolean(), activate: v.boolean() },
  handler: async (ctx, args) => {
    assertMayAutomate(ctx.company);
    const { needId, hash, sendOffers, activate, ...asked } = args;
    const need = await owned(ctx, needId);
    if (asked.path === "interview_review") throw userError("The interview path needs no approval. Use “Go back to interviews”.");
    const now = Date.now();
    const inForce = await policyFor(ctx, need);
    if (inForce?.status === "active" && inForce.hash === hash) return { version: inForce.version, until: inForce.until };
    const proposed = await proposePolicy(ctx, ctx.company, need, asked, now);
    if (proposed.blockers.length) throw userError(proposed.blockers[0].words);
    if (!proposed.binding || proposed.hash !== hash) throw userError("The role changed after you opened this, so nothing was approved. Look at the latest, then approve that.");
    const { days, ...binding } = proposed.binding;
    if (sendOffers !== binding.maySendOffer || activate !== binding.mayActivate) throw userError("Say yes to each permission this path needs, or choose another path.");
    if (!sendOffers && !activate) throw userError("This path would do nothing by itself. Choose another, or keep interviews.");
    const before = await policyFor(ctx, need);
    const carried = await carriesOver(ctx, need, binding);
    const latest = await ctx.db.query("hiringPolicies").withIndex("by_company_need_version", (q) => q.eq("companyId", ctx.companyId).eq("needId", need._id)).order("desc").first();
    if (before) await endPolicy(ctx, before, "replaced", ctx.member, "A newer approval took its place.");
    const version = (latest?.version ?? 0) + 1;
    const policyId = await ctx.db.insert("hiringPolicies", { companyId: ctx.companyId, needId: need._id, version, ...binding, status: "active", from: carried?.from ?? now, until: untilFrom(now, days), hash, approvedBy: ctx.member._id, approvedAt: now });
    // The company's own settings for the two actions, so Agent Controls shows them and turning either down there stops this too.
    const rows = await permissionRows(ctx, ctx.companyId);
    const permissions = [...(sendOffers ? [STANDING_OFFER] : []), ...(activate ? [ACTIVATE] : [])]
      .map((action) => snapshotOf(actionDef(action)!, rows.get(action)))
      .filter((snap) => rank(snap.level) <= rank("propose"))
      .map((snap) => ({ ...snap, level: "execute_and_report" as const, until: undefined }));
    if (permissions.length) await applyPolicy(ctx, ctx.company, { kind: "permission", summary: `Hiring path approved for ${need.title}`, permissions, by: ctx.member._id, actor: byMember(ctx) });
    await recordEvent(ctx, { companyId: ctx.companyId, type: "hiring_path.approved", actor: byMember(ctx), subject: { table: "hiringNeeds", id: need._id }, data: { policyId, version, path: binding.path, sendOffers, activate, seats: binding.seats, rubricVersion: binding.rubricVersion, until: untilFrom(now, days) } });
    await settlePath(ctx, need, `${ctx.member.name} approved the hiring path again.`, byMember(ctx));
    await recheckRole(ctx, need);
    return { version, until: untilFrom(now, days) };
  },
});

/** Back to interviews. Offers already sent can still be accepted; the next one is yours. */
export const interviewsAgain = ownerMutation({
  args: { needId: v.id("hiringNeeds"), reason: v.optional(v.string()) },
  handler: async (ctx, args) => {
    const need = await owned(ctx, args.needId);
    const policy = await policyFor(ctx, need);
    if (!policy) return null;
    await endPolicy(ctx, policy, "revoked", ctx.member, args.reason?.trim().slice(0, 300) || "Went back to interviews.");
    await recordEvent(ctx, { companyId: ctx.companyId, type: "hiring_path.revoked", actor: byMember(ctx), subject: { table: "hiringNeeds", id: need._id }, data: { policyId: policy._id, version: policy.version } });
    await settlePath(ctx, need, `${ctx.member.name} went back to interviews.`, byMember(ctx));
    await recheckRole(ctx, need);
    return null;
  },
});

/** Stops the next offer and the next activation for this role, at once. A Manager may stop it; only the Owner starts it again. */
export const pause = managerMutation({
  args: { needId: v.id("hiringNeeds"), reason: v.optional(v.string()) },
  handler: async (ctx, args) => {
    const need = await owned(ctx, args.needId);
    const policy = await policyFor(ctx, need);
    if (!policy || policy.status !== "active") return null;
    await ctx.db.patch(policy._id, { status: "paused", pausedAt: Date.now(), pausedBy: ctx.member._id, pauseReason: args.reason?.trim().slice(0, 300) || undefined });
    await recordEvent(ctx, { companyId: ctx.companyId, type: "hiring_path.paused", actor: byMember(ctx), subject: { table: "hiringNeeds", id: need._id }, data: { policyId: policy._id, version: policy.version } });
    await recheckRole(ctx, need);
    return null;
  },
});

export const resume = ownerMutation({
  args: { needId: v.id("hiringNeeds") },
  handler: async (ctx, args) => {
    assertMayAutomate(ctx.company);
    const need = await owned(ctx, args.needId);
    const policy = await policyFor(ctx, need);
    if (!policy || policy.status !== "paused") return null;
    const problem = await policyProblem(ctx, ctx.company, need, { ...policy, status: "active" }, policy.maySendOffer ? "offer" : "activate", Date.now());
    if (problem?.kind === "stale") throw userError(`${problem.words} Review the hiring path and approve it again.`);
    await ctx.db.patch(policy._id, { status: "active", pausedAt: undefined, pausedBy: undefined, pauseReason: undefined });
    await recordEvent(ctx, { companyId: ctx.companyId, type: "hiring_path.resumed", actor: byMember(ctx), subject: { table: "hiringNeeds", id: need._id }, data: { policyId: policy._id, version: policy.version } });
    await recheckRole(ctx, need);
    return null;
  },
});

/** The company's own switch. Off stops every role's path at once; each role's approval is kept, and nothing sent is taken back. */
export const setCompany = ownerMutation({
  args: { on: v.boolean() },
  handler: async (ctx, args) => {
    if (args.on && !autoHiringAvailable()) throw userError("Automatic hiring isn't available on Selestial yet.", "not_allowed");
    if (args.on && !matchingOn(ctx.company)) throw userError("Turn on screening by rules first. Offers are only ever made on requirements you approved.");
    await ctx.db.patch(ctx.companyId, { recruiter: { ...(ctx.company.recruiter ?? {}), autoHiring: args.on } });
    await recordEvent(ctx, { companyId: ctx.companyId, type: "company.recruiter_settings_changed", actor: byMember(ctx), subject: { table: "companies", id: ctx.companyId }, data: { autoHiring: args.on } });
    await ctx.scheduler.runAfter(0, internal.hiringPath.recheckCompany, { companyId: ctx.companyId });
    return null;
  },
});

/** The path offered first when a new role is set up. A starting choice only: each role still needs its own approval. */
export const setNewRolePath = ownerMutation({
  args: { path: pathValidator },
  handler: async (ctx, args) => {
    await ctx.db.patch(ctx.companyId, { recruiter: { ...(ctx.company.recruiter ?? {}), newRolePath: args.path } });
    await recordEvent(ctx, { companyId: ctx.companyId, type: "company.recruiter_settings_changed", actor: byMember(ctx), subject: { table: "companies", id: ctx.companyId }, data: { newRolePath: args.path } });
    return null;
  },
});

// ── One applicant ────────────────────────────────────────────────────────────────────────────────

/** Stops the path for one applicant and nobody else. Their links keep working. */
export const pauseApplicant = managerMutation({
  args: { applicationId: v.id("applications") },
  handler: async (ctx, args) => {
    const application = await owned(ctx, args.applicationId);
    const route = await routeOf(ctx, application._id);
    if (!route || !isLive(route)) throw userError("This applicant isn't on an automatic path.");
    if (route.pausedAt !== undefined) return null;
    await ctx.db.patch(route._id, { pausedAt: Date.now(), pausedBy: ctx.member._id });
    await recordEvent(ctx, { companyId: ctx.companyId, type: "hiring_path.applicant_paused", actor: byMember(ctx), subject: { table: "applications", id: application._id } });
    await lookAgain(ctx, application._id);
    return null;
  },
});

/** What a person can look at and let go on. Never a requirement that isn't met, a person's own check, or a rehire restriction. */
const CLEARABLE = ["contradiction", "duplicate", "other_role"] as const;

/** Carries on for one applicant after a person settled what held it. `cleared` names the one thing they looked at; everything else is checked again. */
export const resumeApplicant = managerMutation({
  args: { applicationId: v.id("applications"), cleared: v.optional(v.union(v.literal("contradiction"), v.literal("duplicate"), v.literal("other_role"))), reason: v.optional(v.string()) },
  handler: async (ctx, args) => {
    const application = await owned(ctx, args.applicationId);
    if (!isActive(application)) throw userError("This application has ended.");
    const route = await routeOf(ctx, application._id);
    if (!route || !isLive(route)) throw userError("This applicant isn't on an automatic path.");
    if (args.cleared && (route.code !== args.cleared || !CLEARABLE.includes(args.cleared))) throw userError("That isn't what is holding this applicant now. Look at the latest.");
    if (args.cleared === "other_role" && ctx.role !== "owner") throw userError("Only the Owner can hire someone for a second role.", "not_allowed");
    const reason = args.cleared ? text(args.reason ?? "", "What you checked", 300) : undefined;
    const now = Date.now();
    await ctx.db.patch(route._id, {
      pausedAt: undefined, pausedBy: undefined,
      // A refused email is tried once more because a person said so. The clock never does that.
      ...(route.code === "delivery" ? { code: undefined, state: "checking" as const } : {}),
      ...(args.cleared ? { cleared: [...(route.cleared ?? []), { code: args.cleared, by: ctx.member._id, at: now, reason: reason! }] } : {}),
      nextCheckAt: now,
    });
    await recordEvent(ctx, { companyId: ctx.companyId, type: "hiring_path.applicant_resumed", actor: byMember(ctx), subject: { table: "applications", id: application._id }, data: args.cleared ? { cleared: args.cleared } : {} });
    await lookAgain(ctx, application._id);
    return null;
  },
});

// ── What the server does by itself ───────────────────────────────────────────────────────────────

/** One look at one application. Safe to run any number of times, in any order. */
export const check = internalMutation({
  args: { applicationId: v.id("applications") },
  handler: async (ctx, args) => {
    await advance(ctx, args.applicationId);
    return null;
  },
});

/** Whether a look that was asked for has happened. Every look says when it was made (route.ts `put`), so one that is older than the asking was lost. */
export const follow = internalMutation({
  args: { applicationId: v.id("applications"), asked: v.number() },
  handler: async (ctx, args): Promise<boolean> => {
    const route = await routeOf(ctx, args.applicationId);
    if (!route || !isLive(route) || route.checkedAt > args.asked) return false;
    await ctx.scheduler.runAfter(0, internal.hiringPath.insist, { applicationId: args.applicationId });
    return true;
  },
});

/** One look, or the next in line, asked for until it is taken: a few times over half a minute (agents/runtime/steady.ts). After that it is the sweep's. */
export const insist = internalAction({
  args: { applicationId: v.optional(v.id("applications")), needId: v.optional(v.id("hiringNeeds")) },
  handler: async (ctx, { applicationId, needId }): Promise<null> => {
    if (applicationId) await steady(() => ctx.runMutation(internal.hiringPath.check, { applicationId }));
    if (needId) await steady(() => ctx.runMutation(internal.hiringPath.fill, { needId }));
    return null;
  },
});

/** Whoever is first in line for this role is looked at. If they moved on, so may the next. */
export const fill = internalMutation({
  args: { needId: v.id("hiringNeeds") },
  handler: async (ctx, args) => {
    const need = await ctx.db.get(args.needId);
    if (!need) return null;
    const first = await ctx.db.query("hiringRoutes").withIndex("by_company_need_state", (q) => q.eq("companyId", need.companyId).eq("needId", need._id).eq("state", "capacity")).first();
    if (!first) return null;
    const { state } = await advance(ctx, first.applicationId);
    if (state !== "capacity") await ctx.scheduler.runAfter(0, internal.hiringPath.fill, args);
    return null;
  },
});

const RECHECK = 100;

/** Everyone still on one role's path, each in a change of their own and in the order they became eligible. A state with more people than fit in one run is paged through. */
export const recheck = internalMutation({
  args: { needId: v.id("hiringNeeds"), state: v.optional(v.string()), cursor: v.optional(v.string()) },
  handler: async (ctx, args) => {
    const need = await ctx.db.get(args.needId);
    if (!need) return null;
    const from = args.state ? LIVE_ROUTE.indexOf(args.state as RouteState) : 0;
    if (from < 0) return null;
    const inState = (state: RouteState) => ctx.db.query("hiringRoutes").withIndex("by_company_need_state", (q) => q.eq("companyId", need.companyId).eq("needId", need._id).eq("state", state));
    const look = (rows: Doc<"hiringRoutes">[]) => Promise.all(rows.map((row) => ctx.scheduler.runAfter(0, internal.hiringPath.check, { applicationId: row.applicationId })));
    let left = RECHECK;
    let at = from;
    if (args.cursor !== undefined) {
      const page = await inState(LIVE_ROUTE[from]).paginate({ numItems: RECHECK, cursor: args.cursor || null });
      await look(page.page);
      if (!page.isDone) {
        await ctx.scheduler.runAfter(0, internal.hiringPath.recheck, { needId: need._id, state: LIVE_ROUTE[from], cursor: page.continueCursor });
        return null;
      }
      left -= page.page.length;
      at += 1;
    }
    for (; at < LIVE_ROUTE.length; at += 1) {
      const rows = await inState(LIVE_ROUTE[at]).take(left + 1);
      if (rows.length > left) {
        await ctx.scheduler.runAfter(0, internal.hiringPath.recheck, { needId: need._id, state: LIVE_ROUTE[at], cursor: "" });
        return null;
      }
      await look(rows);
      left -= rows.length;
    }
    return null;
  },
});

export const recheckCompany = internalMutation({
  args: { companyId: v.id("companies") },
  handler: async (ctx, args) => {
    for (const status of ["active", "paused"] as const) {
      for (const policy of await ctx.db.query("hiringPolicies").withIndex("by_company_status", (q) => q.eq("companyId", args.companyId).eq("status", status)).take(200)) {
        await ctx.scheduler.runAfter(0, internal.hiringPath.recheck, { needId: policy.needId });
      }
    }
    return null;
  },
});

const SWEEP = 200;

/**
 * Looks for applications whose next look has come, and for permissions that ran out. An event that never arrived, or a run
 * that was cut short, is picked up here. Each is put off an hour as it is handed out, so one that keeps failing is tried
 * again without holding up the rest.
 */
export const sweep = internalMutation({
  args: {},
  handler: async (ctx) => {
    const now = Date.now();
    let left = SWEEP;
    for (const state of LIVE_ROUTE) {
      if (left <= 0) break;
      const due = await ctx.db.query("hiringRoutes").withIndex("by_state_check", (q) => q.eq("state", state).lte("nextCheckAt", now)).take(left);
      for (const row of due) {
        await ctx.db.patch(row._id, { nextCheckAt: now + HOUR });
        await ctx.scheduler.runAfter(0, internal.hiringPath.check, { applicationId: row.applicationId });
      }
      left -= due.length;
    }
    for (const policy of await ctx.db.query("hiringPolicies").withIndex("by_status", (q) => q.eq("status", "active")).take(SWEEP)) {
      const need = await ctx.db.get(policy.needId);
      const company = await ctx.db.get(policy.companyId);
      if (!need || !company || need.status === "closed") continue;
      const problem = await policyProblem(ctx, company, need, policy, policy.maySendOffer ? "offer" : "activate", now);
      if (problem?.kind === "stale") await askAboutPath(ctx, need, problem);
      else if (!problem) await settlePath(ctx, need, "The hiring path covers the role again.", SYSTEM);
    }
    return null;
  },
});
