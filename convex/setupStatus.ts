/**
 * Where a company stands with setup and its agents' first work: the one read model (lib/setup/status.ts) for the wizard,
 * Home, the team panel and each agent's page, and what an Owner may do from it.
 *
 * Public:   overview, finish, remake
 * Staff:    diagnose (one company, read only), report (measures with their definitions, read only)
 * Internal: migrationPreview (companies made before setup existed, read only)
 *
 * Nothing here publishes, sends, charges or changes a permission.
 */
import { v } from "convex/values";

import type { Doc, Id } from "./_generated/dataModel";
import { internalQuery, type QueryCtx } from "./_generated/server";

import { retryRemade } from "./activation";
import { outdatedTasks } from "./lib/activation/outdated";
import { snapshotOf } from "./lib/activation/snapshot";
import { BLOCKED_STATES } from "./lib/activation/schema";
import { verifiedPlan } from "./lib/billing/access";
import { companyQuery, isClosing, ownerMutation, staffQuery } from "./lib/builders";
import { notFound, userError } from "./lib/errors";
import { byMember, recordEvent } from "./lib/events";
import { verifyOutput, type Viewer } from "./lib/setup/evidence";
import { activeSelection } from "./lib/setup/coverage";
import { agentOfPriority, OUTCOMES, outcomeOf } from "./lib/setup/outcomes";
import { priorityValidator, type Priority } from "./lib/setup/schema";
import { workspaceOn } from "./lib/setup/rollout";
import { setupStatusOf } from "./lib/setup/status";
import { scopeOf, setupOf } from "./setup";

export const overview = companyQuery({
  args: {},
  handler: async (ctx) => {
    const { access } = await scopeOf(ctx, ctx.company);
    return setupStatusOf(ctx, ctx.company, access, { role: ctx.role, member: ctx.member }, Date.now());
  },
});

/**
 * Whether an agent's page should show its first work from setup: setup was built, chose this agent, didn't set it aside,
 * and isn't finished. One row, so every agent page can ask.
 */
export const relevant = companyQuery({
  args: { agent: v.string() },
  handler: async (ctx, args) => {
    if (!workspaceOn(ctx.companyId)) return false;
    const setup = await setupOf(ctx, ctx.companyId);
    // Still inside setup, the page already carries the way back to it.
    if (!setup?.build || setup.status !== "entered" || setup.milestones.completedAt !== undefined || !setup.priority) return false;
    return activeSelection({ priority: setup.priority, secondary: setup.secondary, deferred: setup.deferred }).some((value) => agentOfPriority(value) === args.agent);
  },
});

/**
 * The Owner finishes setup. It is only ever true: every chosen outcome has work that exists now, or the Owner sets it
 * aside here by name. The first outcome can't be set aside, because it is what setup was for. Nothing is deleted, agents
 * keep working, and anything set aside can be taken up again.
 */
export const finish = ownerMutation({
  args: { setAside: v.optional(v.array(priorityValidator)) },
  handler: async (ctx, args) => {
    const setup = await setupOf(ctx, ctx.companyId);
    if (!setup) throw userError("Setup has not been started for this company.");
    if (setup.milestones.completedAt !== undefined) return { completedAt: setup.milestones.completedAt };
    const now = Date.now();
    const { access } = await scopeOf(ctx, ctx.company);
    const status = await setupStatusOf(ctx, ctx.company, access, { role: "owner", member: ctx.member }, now);
    if (!status.owner.built) throw userError("Build your workspace first.");
    const aside = new Set((args.setAside ?? []).map(outcomeOf));
    const primary = setup.priority ? outcomeOf(setup.priority) : null;
    const left = status.owner.unfinished.filter((id) => !aside.has(id) || id === primary);
    if (left.length) {
      const row = status.outcomes.find((item) => item.id === left[0])!;
      throw userError(left[0] === primary ? `${row.agentName} isn't finished yet: ${row.words} You can use your workspace now and finish setup later.` : `${OUTCOMES[left[0]].title} isn't finished yet. Set it aside for later, or finish it first.`);
    }
    const deferred = [...new Set([...(setup.deferred ?? []), ...setup.secondary.filter((value) => aside.has(outcomeOf(value)))])] as Priority[];
    await ctx.db.patch(setup._id, { ...(deferred.length ? { deferred } : {}), milestones: { ...setup.milestones, completedAt: now }, revision: setup.revision + 1, updatedAt: now });
    await recordEvent(ctx, { companyId: ctx.companyId, type: "setup.completed", actor: byMember(ctx), subject: { table: "companies", id: ctx.companyId }, data: { selected: status.counts.agents.chosen, deferred: deferred.length, drafts: status.counts.drafts, published: status.counts.published, decisions: status.counts.decisions, minutes: Math.round((now - setup.milestones.startedAt) / 60_000) } });
    return { completedAt: now };
  },
});

/** What a finished task made was deleted, archived or closed: the Owner asks for it again. Refused while any of it still exists. */
export const remake = ownerMutation({
  args: { taskId: v.id("activationTasks") },
  handler: async (ctx, args) => {
    const task = await ctx.db.get(args.taskId);
    if (!task || task.companyId !== ctx.companyId) notFound();
    const snapshot = await snapshotOf(ctx, ctx.company, Date.now());
    const viewer: Viewer = { role: "owner", member: ctx.member };
    for (const output of task.outputs) if (await verifyOutput(ctx, ctx.company, output, snapshot, viewer)) throw userError("What it made is still there. Open it instead of making another.");
    await retryRemade(ctx, task);
    return null;
  },
});

// ── For Selestial staff ─────────────────────────────────────────────────────────────────────────────

const HOUR = 60 * 60_000;
const STALLED_AFTER = 30 * 60_000;
const STAFF_VIEWER: Viewer = { role: "owner", member: {} };

/**
 * One company's setup, for support: counts, states and times only. No answers, names, message text, amounts or tokens.
 * It reads and never changes anything; each suggested step names the existing, separate tool that would.
 */
export const diagnose = staffQuery({
  args: { companyId: v.id("companies") },
  // Tighter than being staff: it is about one company, so it needs the same right as opening its workspace to look.
  capability: "workspace.view",
  handler: async (ctx, args) => {
    const company = await ctx.db.get(args.companyId);
    if (!company) return null;
    const now = Date.now();
    const setup = await setupOf(ctx, args.companyId);
    const { access } = await scopeOf(ctx, company);
    const status = await setupStatusOf(ctx, company, access, STAFF_VIEWER, now);
    const activation = setup?.build?.activationId ? await ctx.db.get(setup.build.activationId) : null;
    const tasks = activation ? await ctx.db.query("activationTasks").withIndex("by_activation", (q) => q.eq("activationId", activation._id)).take(40) : [];
    const snapshot = await snapshotOf(ctx, company, now);
    const stalled = tasks.filter((task) => (task.state === "working" && (task.leaseUntil ?? 0) < now - 60_000) || (task.state === "queued" && task.nextRunAt < now - STALLED_AFTER));
    const missing: { template: string; output: string }[] = [];
    for (const task of tasks) for (const output of task.outputs) if (!(await verifyOutput(ctx, company, output, snapshot, STAFF_VIEWER))) missing.push({ template: task.template, output: output.kind });
    // Two records of a kind setup makes once: worth a look before anything is prepared again.
    const pages = await ctx.db.query("bookingExperiences").withIndex("by_company_updated", (q) => q.eq("companyId", company._id)).take(50);
    const kinds = pages.filter((row) => row.status === "draft").map((row) => row.kind);
    const roles = await ctx.db.query("hiringNeeds").withIndex("by_company_status", (q) => q.eq("companyId", company._id).eq("status", "draft")).take(50);
    const duplicates = [
      ...(kinds.length > new Set(kinds).size ? [`${kinds.length - new Set(kinds).size} extra draft booking form(s) of the same kind`] : []),
      ...(new Set(roles.map((row) => row.title)).size < roles.length ? [`${roles.length - new Set(roles.map((row) => row.title)).size} draft role(s) with the same title`] : []),
      ...(new Set(tasks.map((task) => task.template)).size < tasks.length ? ["the same first task twice in one batch"] : []),
    ];
    const attempt = setup?.attempt ?? null;
    const unresolved = status.outcomes.filter((row) => row.chosen && !["ready_for_review", "done", "checked", "deferred"].includes(row.stage)).map((row) => ({ outcome: row.id, stage: row.stage, access: row.access.state, issues: row.issues.length }));
    const steps: string[] = [];
    if (!setup) steps.push("No setup record: the Owner can review setup from Home. Nothing needs regenerating.");
    if (status.access.stale || status.access.state === "unknown") steps.push("Billing hasn't been read recently: refresh it from the account's billing page.");
    if (attempt?.state === "open") steps.push("A plan started from setup isn't confirmed yet: it is asked about again every few minutes. Check the purchase before anyone buys again.");
    if (attempt?.state === "resume") steps.push("The plan is paid and nothing was built from it: the Owner presses Build in setup. No second purchase.");
    if (stalled.length) steps.push("Work has stopped reporting: the five-minute sweep retries it. If it repeats, use the support tool “Try failed first work again”.");
    if (missing.length) steps.push("Some results were deleted or archived: only the Owner decides whether to make them again.");
    if (unresolved.some((row) => row.stage === "planned" || row.stage === "no_room")) steps.push("A chosen outcome has no work: run activation:repairMissingWork for this company as a dry run, then review it.");
    return {
      setup: setup ? { state: status.owner.state, step: status.owner.step, revision: setup.revision, startedAt: setup.milestones.startedAt, updatedAt: setup.updatedAt, builtAt: setup.build?.requestedAt ?? null, completedAt: setup.milestones.completedAt ?? null, optedInLater: setup.optedIn === true } : null,
      plan: { state: status.access.state, name: status.access.planName, verifiedAt: status.access.verifiedAt, ageHours: status.access.verifiedAt === null ? null : Math.round((now - status.access.verifiedAt) / HOUR), stale: status.access.stale },
      purchase: attempt ? { state: attempt.state, plan: attempt.plan, startedAt: attempt.createdAt, verifiedAt: attempt.verifiedAt ?? null, tries: attempt.tries ?? 0 } : null,
      selected: status.outcomes.filter((row) => row.chosen).map((row) => row.id),
      unresolved,
      missingOutputs: missing,
      stalled: stalled.map((task) => ({ template: task.template, state: task.state, attempts: task.attempts, sinceMinutes: Math.round((now - task.updatedAt) / 60_000) })),
      outdated: outdatedTasks(tasks, snapshot).map((task) => task.template),
      duplicateRisks: duplicates,
      counts: status.counts,
      steps,
    };
  },
});

const median = (values: number[]) => {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
};
const minutes = (value: number | null) => (value === null ? null : Math.round(value / 6_000) / 10);
/** Each company's records are read, so the window is bounded: the newest setups first. */
const REPORT_MAX = 60;

/**
 * How setup is going, from recorded times and the records that exist now. Every measure carries what it divides by, and
 * a measure with nothing to divide by is null, never zero. A preview, a payment, a queued task or a visit to Home is not
 * counted as a result anywhere here.
 */
export const report = staffQuery({
  args: { days: v.optional(v.number()) },
  handler: async (ctx, args) => {
    const now = Date.now();
    const days = Math.min(Math.max(Math.round(args.days ?? 30), 1), 365);
    const recent = await ctx.db
      .query("companySetups")
      .withIndex("by_started", (q) => q.gte("milestones.startedAt", now - days * 24 * HOUR))
      .order("desc")
      .take(REPORT_MAX * 2);
    const setups = recent.filter((row) => row.optedIn !== true).slice(0, REPORT_MAX);
    const toPreview: number[] = [];
    const toUsable: number[] = [];
    const blockedFor: number[] = [];
    const stoppedAt: Record<string, number> = {};
    let chosen = 0;
    let withWork = 0;
    let paid = 0;
    let paidEmpty = 0;
    let everFailed = 0;
    let recovered = 0;
    for (const setup of setups) {
      const company = await ctx.db.get(setup.companyId);
      if (!company || isClosing(company)) continue;
      const { milestones, preview, attempt } = setup;
      if (preview) toPreview.push(preview.createdAt - milestones.startedAt);
      if (attempt?.verifiedAt !== undefined && milestones.firstUsableAt !== undefined && milestones.firstUsableAt >= attempt.verifiedAt) toUsable.push(milestones.firstUsableAt - attempt.verifiedAt);
      if (!setup.build) stoppedAt[setup.step] = (stoppedAt[setup.step] ?? 0) + 1;
      if (!setup.build) continue;
      const { access } = await scopeOf(ctx, company);
      const status = await setupStatusOf(ctx, company, access, STAFF_VIEWER, now);
      const active = status.outcomes.filter((row) => row.chosen && row.stage !== "deferred");
      chosen += active.length;
      withWork += active.filter((row) => row.evidence.some((item) => item.role !== "finding")).length;
      const plan = verifiedPlan(company);
      if (plan && now - setup.build.requestedAt > HOUR) {
        paid += 1;
        if (!status.outcomes.some((row) => row.evidence.some((item) => item.role !== "finding"))) paidEmpty += 1;
      }
      const tasks = setup.build.activationId ? await ctx.db.query("activationTasks").withIndex("by_activation", (q) => q.eq("activationId", setup.build!.activationId!)).take(40) : [];
      for (const task of tasks) {
        if (BLOCKED_STATES.includes(task.state)) blockedFor.push(now - task.updatedAt);
        if (task.steps.some((step) => step.kind === "failed")) {
          everFailed += 1;
          if (task.state === "ready_for_review" || task.state === "completed") recovered += 1;
        }
      }
    }
    const rate = (part: number, whole: number) => (whole ? Math.round((part / whole) * 1000) / 10 : null);
    return {
      days,
      companies: setups.length,
      truncated: recent.filter((row) => row.optedIn !== true).length > REPORT_MAX,
      measures: {
        firstPreview: { medianMinutes: minutes(median(toPreview)), of: toPreview.length, means: "From setup started to the preview first opened. Companies that opened one." },
        firstUsable: { medianMinutes: minutes(median(toUsable)), of: toUsable.length, means: "From billing confirming a plan bought in setup to the first draft, existing record or decision the Owner could open. Companies with both times." },
        outcomesWithWork: { percent: rate(withWork, chosen), part: withWork, of: chosen, means: "Chosen outcomes, not set aside, with a draft, record or decision that exists now. All such outcomes of companies that built." },
        paidWithNothing: { percent: rate(paidEmpty, paid), part: paidEmpty, of: paid, means: "Companies on a verified plan that built over an hour ago and have nothing to open. Those with a verified plan that built over an hour ago." },
        stoppedBeforeBuild: { byStep: stoppedAt, of: setups.length, means: "Setups with no build yet, by the step they were last on. All setups started in the window." },
        blocked: { medianMinutes: minutes(median(blockedFor)), of: blockedFor.length, means: "How long tasks now waiting on the Owner have waited so far." },
        recovery: { percent: rate(recovered, everFailed), part: recovered, of: everFailed, means: "First tasks with a failed step that went on to finish. All first tasks that had a failed step." },
      },
    };
  },
});

/**
 * Companies made before setup existed, and what is already on record for each: what the Owner would be shown, and
 * nothing else. It writes nothing, starts nothing and suggests no regeneration. One page at a time.
 */
export const migrationPreview = internalQuery({
  args: { cursor: v.optional(v.union(v.string(), v.null())), limit: v.optional(v.number()) },
  handler: async (ctx, args) => {
    const page = await ctx.db.query("companies").paginate({ cursor: args.cursor ?? null, numItems: Math.min(Math.max(args.limit ?? 20, 1), 50) });
    const rows = [];
    for (const company of page.page) {
      if (isClosing(company) || (await setupOf(ctx, company._id))) continue;
      rows.push(await previewRow(ctx, company));
    }
    return { rows, cursor: page.isDone ? null : page.continueCursor, writes: 0 as const };
  },
});

async function previewRow(ctx: QueryCtx, company: Doc<"companies">): Promise<{ companyId: Id<"companies">; plan: string | null; access: string; onRecord: { outcome: string; items: number }[]; wouldShow: string; wouldChange: string[] }> {
  const { access } = await scopeOf(ctx, company);
  const status = await setupStatusOf(ctx, company, access, STAFF_VIEWER, Date.now());
  return {
    companyId: company._id,
    plan: verifiedPlan(company),
    access: status.access.state,
    onRecord: status.onRecord.map((row) => ({ outcome: row.id, items: row.items.length })),
    wouldShow: "Review your company setup",
    // Listed so a reader can see it is empty: opening the review changes no record.
    wouldChange: [],
  };
}

