/**
 * Company setup: the owner's guided start. It keeps where they are and what they chose; what it learns
 * about the company goes to the record that owns it (lib/setup/schema.ts), so nothing here goes stale.
 *
 * Only an Owner changes setup. Managers and Office staff can read the company's context, and are never
 * sent through setup. A company made before setup existed has no setup row and is never forced into one.
 */
import { v } from "convex/values";

import type { Doc, Id } from "./_generated/dataModel";
import { internalAction, internalMutation, type MutationCtx, type QueryCtx } from "./_generated/server";
import { internal } from "./_generated/api";
import { isTimezone } from "./lib/availability";
import { companyQuery, ownerMutation, type MemberAccess } from "./lib/builders";
import { userError } from "./lib/errors";
import { byMember, recordEvent } from "./lib/events";
import { isOwner } from "./lib/roles";
import { verifiedPlan } from "./lib/billing/access";
import { AGENT_IDS, isFullPlan, PLANS, type AgentId } from "./lib/billing/catalog";
import { accessContextFor, eligiblePlanFor, entitlementsOf } from "./lib/billing/entitlements";
import { buildable, outcomeAccess, outcomeOf, selectable, OUTCOMES, type OutcomeAccess } from "./lib/setup/outcomes";
import { fulfilledOf, resolveOutcomes } from "./lib/activation/outcomes";
import { previewFor } from "./lib/setup/preview";
import { activeSecondary, coverageOf, coverageWords, type Coverage, type FullPlanId } from "./lib/setup/coverage";
import { ATTEMPT_MS, BUILD_TRIES, NOT_SENT, selectionOf, setupInputsKey, UNDER_WAY } from "./lib/setup/attempt";
import { accessFor } from "./lib/activation/work";
import { cardCheckRequired } from "./billingCardCheck";
import { accountFor, billingState } from "./lib/billing/access";
import { operateOffer } from "./lib/billing/operateOffer";
import { APPROVED_INCLUDED_CREDITS } from "./lib/billing/catalog";
import { startPlanChangeFor } from "./billing";
import { roleOf } from "./lib/roles";
import { roomState } from "./lib/activation/followOn";
import { teachFromWebsite } from "./setupWebsite";
import { CATEGORY_CHOICES, FACTS, factsOf, isFactKey, stateFact } from "./lib/setup/facts";
import { checkedNeed } from "./hiringNeeds";
import { engagementFromFacts, UNCONFIRMED_PROVENANCE } from "./lib/recruiter/roleDefinition";
import { allowedQuestions, checkAnswer, contextFor, isKnownStep, QUESTIONS, UNSURE, KEPT_ANSWERS, normalizeStep, progress, stepsFor, unanswered, type Known } from "./lib/setup/path";
import { buildPlan, buildSentence, fromCard, fromTask, leadHeadline, missingConnections, ordered, planSummary, summarize, type BuildItem } from "./lib/setup/build";
import { pageOffered } from "./lib/billing/hostedPurchase";
import { proposalFrom } from "./lib/setup/proposal";
import { workspaceOn } from "./lib/setup/rollout";
import { safeSetupPath, setupDestination } from "./lib/setup/routes";
import { snapshotOf } from "./lib/activation/snapshot";
import { MAX_BATCH_TASKS, planFor, type Snapshot } from "./lib/activation/plan";
import { extendActivation, retryTask, startActivation } from "./activation";
import { outdatedTasks } from "./lib/activation/outdated";
import { cardsOf, queueForSetup, requeueChanged, requeueKind } from "./configure";
import { outputKindValidator } from "./lib/configure/schema";
import { servicesToPrepare } from "./lib/configure/catalog";
import { draftOf, normalizeSpec } from "./lib/services/store";
import type { Priority } from "./lib/setup/schema";
import { agentReadiness } from "./lib/setup/readiness";
import { agentMessagesSince, firstDecisionAt, firstWork as firstWorkOf } from "./lib/setup/firstWork";
import { factValueValidator, methodValidator, priorityValidator } from "./lib/setup/schema";
import { businessSettingsOf } from "./lib/settings/business";
import { text } from "./lib/text";
import { createExperience } from "./bookingExperiences";
import { createAgreement } from "./lib/agreements/store";
import { experienceKindValidator } from "./lib/booking/definition";
import { createDraft, writeDraft } from "./lib/services/workflow";
import { wakeActivation } from "./lib/activation/wake";
import { TEMPLATES } from "./lib/services/templates";
import { appliesTo, effectiveStatus, onboardingOf } from "./lib/recruiter/onboarding";

const STALE = "Your setup was changed somewhere else, on another tab or device. Nothing was lost: load the latest, then check it and continue.";

export async function setupOf(ctx: QueryCtx | MutationCtx, companyId: Id<"companies">): Promise<Doc<"companySetups"> | null> {
  return ctx.db
    .query("companySetups")
    .withIndex("by_company", (q) => q.eq("companyId", companyId))
    .first();
}

/** Starts setup for a company. Called once when the company is created; asking again finds the same row. */
export async function startSetup(ctx: MutationCtx, companyId: Id<"companies">): Promise<Id<"companySetups">> {
  const existing = await setupOf(ctx, companyId);
  if (existing) return existing._id;
  const now = Date.now();
  return ctx.db.insert("companySetups", { companyId, status: "in_progress", step: "outcome", methods: [], secondary: [], answers: {}, skipped: [], revision: 0, milestones: { startedAt: now }, updatedAt: now });
}

/** What the company already has that answers setup's questions: earlier answers, confirmed facts and records. */
export async function knownOf(ctx: QueryCtx | MutationCtx, company: Doc<"companies">, setup: Doc<"companySetups"> | null): Promise<{ known: Known; snapshot: Snapshot }> {
  const snapshot = await snapshotOf(ctx, company, Date.now());
  const facts: Known["facts"] = {};
  for (const row of await factsOf(ctx, company._id)) if (row.state === "confirmed" && isFactKey(row.key)) facts[row.key] = row.value;
  return {
    snapshot,
    known: {
      answers: setup?.answers ?? {},
      facts,
      records: {
        upcomingJobs: snapshot.dispatch.upcomingJobs,
        readyCleaners: snapshot.dispatch.readyCleaners,
        customers: snapshot.retention.customers,
        completedJobs: snapshot.retention.completedJobs,
        activeServices: snapshot.sales.activeServices,
        openInquiries: snapshot.sales.openInquiries,
        hiringInbox: snapshot.recruiter.inbox,
        openRoles: snapshot.recruiter.openNeeds,
      },
    },
  };
}

/** Whether the company is on Recruiter because its Owner scheduled that move from a larger plan (lib/billing/planMoves.ts). */
async function movedDownToRecruiter(ctx: QueryCtx, companyId: Id<"companies">): Promise<boolean> {
  const row = await ctx.db
    .query("billingIntents")
    .withIndex("by_company_created", (q) => q.eq("companyId", companyId))
    .order("desc")
    .filter((q) => q.and(q.eq(q.field("atRenewal"), true), q.eq(q.field("planId"), "recruiter"), q.eq(q.field("stage"), "done")))
    .first();
  return row !== null;
}

/** Everything the setup screens and the workspace's "continue setup" need, for whoever is asking. */
export const state = companyQuery({
  args: {},
  handler: async (ctx) => {
    const setup = await setupOf(ctx, ctx.companyId);
    const owner = isOwner(ctx.role);
    const facts = await factsOf(ctx, ctx.companyId);
    const settings = businessSettingsOf(ctx.company);
    const known: Record<string, { value: string | string[]; state: "found" | "confirmed"; source: string; sourceRef: string | null; conflict: { value: string | string[]; source: string } | null }> = {};
    for (const row of facts) known[row.key] = { value: row.value, state: row.state, source: row.source, sourceRef: row.sourceRef ?? null, conflict: row.conflict ? { value: row.conflict.value, source: row.conflict.source } : null };
    const view = setup
      ? {
          status: setup.status,
          step: normalizeStep(setup.step),
          methods: setup.methods,
          priority: setup.priority ?? null,
          secondary: setup.secondary,
          deferred: setup.deferred ?? [],
          firstRequest: setup.firstRequest ?? null,
          answers: setup.answers,
          skipped: setup.skipped,
          revision: setup.revision,
          progress: progress({ step: setup.step }),
          steps: stepsFor(),
          contextConfirmed: setup.milestones.contextConfirmedAt !== undefined,
          built: setup.build ? { requestedAt: setup.build.requestedAt, outcome: setup.build.outcome } : null,
          exitedAt: setup.milestones.exitedAt ?? null,
          resumedAt: setup.milestones.resumedAt ?? null,
          handoff: setup.handoff ?? null,
          checklistDismissed: setup.checklistDismissedAt !== undefined,
          completedAt: setup.milestones.completedAt ?? null,
          optedIn: setup.optedIn === true,
        }
      : null;
    const prepared = setup?.prepared ? await preparedView(ctx, ctx.companyId, setup.prepared) : { service: null, agreement: null, booking: null, hiringBrief: null };
    const scope = await scopeOf(ctx, ctx.company);
    // A company on the Recruiter path has its own guided setup (convex/recruiterOnboarding.ts): the general
    // setup is never forced on it, and entering the workspace there never counts as Recruiter being set up.
    const found = await onboardingOf(ctx, ctx.companyId);
    const recruiter = found && appliesTo(found, ctx.company) ? found : null;
    const recruiterStatus = recruiter ? effectiveStatus(recruiter, ctx.company) : null;
    const hasOpenRole = scope.recruiterOnly && !recruiter ? (await ctx.db.query("hiringNeeds").withIndex("by_company_status", (q) => q.eq("companyId", ctx.companyId).eq("status", "open")).first()) !== null : false;
    return {
      prepared,
      /** Only an Owner who has not yet entered the workspace is taken to setup. Nobody else, ever. */
      required: owner && setup?.status === "in_progress" && !recruiter && !scope.recruiterOnly,
      /**
       * The Owner is taken to Recruiter's guided setup: their Recruiter plan is verified and Recruiter isn't set up.
       * A purchase still being confirmed is not (the page says so and waits). Staff are never taken there.
       */
      // A company that chose to move down to Recruiter from a larger plan keeps the workspace it has: it is never forced here.
      // An Owner who came for Recruiter and hasn't chosen how to start it yet ("purchase": no plan) is taken back to its
      // start page, not left in a workspace whose agents are all locked.
      recruiterRequired: owner && (recruiterStatus === "in_progress" || (recruiterStatus === "purchase" && verifiedPlan(ctx.company) === null) || (!recruiter && scope.recruiterOnly && !hasOpenRole && !(owner && (await movedDownToRecruiter(ctx, ctx.companyId))))),
      recruiter: recruiter ? { status: recruiterStatus, stage: recruiter.stage } : null,
      canEdit: owner,
      /** Whether this company gets the rebuilt results and Home section (lib/setup/rollout.ts), or the earlier ones. */
      workspace: workspaceOn(ctx.companyId),
      /** With no setup row: the Owner hid the offer to review their setup on Home. */
      reviewHidden: !setup && ctx.company.setupReviewHiddenAt !== undefined,
      setup: view,
      company: { name: ctx.company.name, timezone: ctx.company.timezone, postalCodes: settings.serviceAreas, hours: settings.hours.length },
      facts: known,
      agents: await agentReadiness(ctx, ctx.company),
      /** What the verified plan opens. Setup offers only these outcomes; `save` refuses the others. */
      scope,
    };
  },
});

/**
 * What the company's plan opens, outcome by outcome, resolved here on the server from the verified plan, bonuses, the
 * release state of each plan and the paused agents (lib/setup/outcomes.ts). Read again by every write and by Build, so
 * a stale tab, a URL or a role switch never widens it. `outcomes` lists the priorities that may be chosen.
 */
export async function scopeOf(ctx: QueryCtx | MutationCtx, company: Doc<"companies">): Promise<{ recruiterOnly: boolean; outcomes: Priority[]; access: OutcomeAccess[] }> {
  const plan = verifiedPlan(company);
  const recruiterOnly = plan !== null && !isFullPlan(plan);
  const context = await accessContextFor(ctx, company);
  const entitlements = entitlementsOf(company, {}, context);
  const proposed: Partial<Record<AgentId, OutcomeAccess["plan"]>> = {};
  for (const agent of AGENT_IDS) {
    const target = eligiblePlanFor(agent, context.releases);
    if (target) proposed[agent] = { id: target, name: PLANS[target].name, monthlyCents: PLANS[target].monthlyCents };
  }
  const access = outcomeAccess(entitlements.agents, company.pausedAgents ?? [], proposed);
  const outcomes = (["sales", "pricing", "booking", ...Object.keys(OUTCOMES).filter((id) => id !== "sales")] as Priority[]).filter((priority) => selectable(access, priority));
  return { recruiterOnly, outcomes, access };
}

/**
 * The questions for the owner's outcome, each with what already answers it (an earlier answer, a confirmed
 * fact, a record), and the record counts behind them. Read only by the setup screens: the gate reads
 * `state` on every page, so the records are counted here instead.
 */
export const questions = companyQuery({
  args: {},
  handler: async (ctx) => {
    const setup = await setupOf(ctx, ctx.companyId);
    if (!setup || !isOwner(ctx.role)) return null;
    const { known } = await knownOf(ctx, ctx.company, setup);
    return {
      priority: setup.priority ?? null,
      questions: contextFor(setup.priority, known).map((row) => ({ id: row.question.id, answeredBy: row.answeredBy })),
      stillNeeded: unanswered(setup.priority, known).map((question) => question.id),
      records: known.records,
    };
  },
});

/**
 * What the Owner's own words suggest, checked against what this company can choose (lib/setup/proposal.ts). It reads the
 * request as saved, writes nothing, and every part waits for the Owner to confirm it through `save`.
 */
export const proposal = companyQuery({
  args: {},
  handler: async (ctx) => {
    if (!isOwner(ctx.role)) return null;
    const setup = await setupOf(ctx, ctx.companyId);
    if (!setup?.firstRequest) return null;
    const { access } = await scopeOf(ctx, ctx.company);
    return proposalFrom(setup.firstRequest, access);
  },
});

/** For a company made before setup existed: the Owner chooses to go through it. It never starts by itself. */
export const begin = ownerMutation({
  args: {},
  handler: async (ctx) => {
    const existing = await setupOf(ctx, ctx.companyId);
    if (existing) return null;
    const id = await startSetup(ctx, ctx.companyId);
    // They are already working in the product, so setup is something they visit, not a gate.
    const now = Date.now();
    await ctx.db.patch(id, { status: "entered", optedIn: true, milestones: { startedAt: now, enteredAt: now } });
    return null;
  },
});

/**
 * Saves the owner's edits on one stage: where they are, what they chose, and any facts they stated. The
 * screen autosaves through this, so it is quiet when nothing changed. Every save names the revision it
 * started from; an older one is refused rather than overwriting a newer save from another tab or device.
 */
export const save = ownerMutation({
  args: {
    expectedRevision: v.number(),
    step: v.string(),
    methods: v.optional(v.array(methodValidator)),
    priority: v.optional(priorityValidator),
    secondary: v.optional(v.array(priorityValidator)),
    /** Chosen outcomes set aside for later. Reversible: saving the list without one takes it up again. */
    deferred: v.optional(v.array(priorityValidator)),
    answers: v.optional(v.record(v.string(), factValueValidator)),
    skip: v.optional(v.string()),
    company: v.optional(v.object({ name: v.optional(v.string()), timezone: v.optional(v.string()) })),
    facts: v.optional(v.record(v.string(), factValueValidator)),
    /** The owner looked at the summary of their company and said it is right. */
    confirmContext: v.optional(v.boolean()),
    /** What they want the team to accomplish first, in their own words. An empty string clears it. */
    firstRequest: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const setup = await setupOf(ctx, ctx.companyId);
    if (!setup) throw userError("Setup has not been started for this company.");
    if (args.expectedRevision !== setup.revision) throw userError(STALE);

    // Everything is checked before anything is written.
    const priority = args.priority ?? setup.priority;
    // Every outcome card can be chosen at once: a selection is never cut short (it was five before December 2026).
    const secondary = [...new Set(args.secondary ?? setup.secondary)].filter((value) => value !== priority).slice(0, 9);
    // Set aside is always one of the other chosen outcomes: the first one is what setup prepares, so it can't be.
    const deferred = [...new Set(args.deferred ?? setup.deferred ?? [])].filter((value) => secondary.includes(value));
    // Checked again here, on the server, from the verified plan: an outcome no plan you can buy today includes (waitlisted,
    // unreleased) can't be chosen at all. One your plan leaves out but a plan on sale includes can be chosen: it waits as
    // "needs <plan>" and is never built until that plan is verified (recruiterUpgrade.test.ts).
    const { access } = await scopeOf(ctx, ctx.company);
    const refused = [...(args.priority !== undefined ? [args.priority] : []), ...(args.secondary ?? [])].find((value) => !selectable(access, value));
    if (refused) throw userError(`${access.find((row) => row.id === outcomeOf(refused))?.words ?? "That isn't available on a plan you can choose today."} Choose another outcome.`);
    // Older screens may still send an earlier step id; it is saved as the stage that now holds it.
    if (!isKnownStep(args.step)) throw userError("That step is not part of your setup.");
    const step = normalizeStep(args.step);
    const allowed = new Set<string>([...allowedQuestions(priority, secondary).filter((question) => !question.fact).map((question) => question.id), ...KEPT_ANSWERS]);
    const answers: Record<string, string | string[]> = { ...setup.answers };
    for (const [id, value] of Object.entries(args.answers ?? {})) {
      if (!allowed.has(id)) throw userError("That question is not part of your setup.");
      answers[id] = Array.isArray(value) ? [...new Set(value)].slice(0, 20).map((item) => text(item, "The answer", 80)) : text(value, "The answer", 80);
    }
    // Counts and amounts are checked on the server, against the question's range and the unit chosen with it. "I'm not
    // sure" is always an answer. An amount whose unit changed is checked again, so a dollar rate never reads as a share.
    for (const question of QUESTIONS) {
      const value = answers[question.id];
      const touched = args.answers?.[question.id] !== undefined || (question.unitFrom !== undefined && args.answers?.[question.unitFrom] !== undefined);
      if (value === undefined || value === UNSURE || !touched) continue;
      const problem = checkAnswer(question, value, answers);
      if (problem) throw userError(problem);
    }
    const stated: [keyof typeof FACTS, string | string[]][] = [];
    for (const [key, value] of Object.entries(args.facts ?? {})) {
      if (!isFactKey(key)) throw userError("That is not something setup records.");
      if (FACTS[key].many !== Array.isArray(value)) throw userError(`${FACTS[key].label} was not given in the right form.`);
      stated.push([key, Array.isArray(value) ? [...new Set(value.map((item) => item.trim()).filter(Boolean))].slice(0, 20).map((item) => text(item, FACTS[key].label, 80)) : value.trim() === "" ? "" : text(value, FACTS[key].label, 300)]);
    }
    const name = args.company?.name !== undefined ? text(args.company.name, "Company name", 160) : undefined;
    const timezone = args.company?.timezone;
    if (timezone !== undefined && !isTimezone(timezone)) throw userError("Choose a time zone from the list.");
    if (args.confirmContext && !(name ?? ctx.company.name).trim()) throw userError("Give your company a name first.");
    const firstRequest = args.firstRequest === undefined ? setup.firstRequest : args.firstRequest.trim() ? text(args.firstRequest, "What you want accomplished", 500) : undefined;

    // The company's name and clock live on the company, where every schedule already reads them.
    const companyChanged = (name !== undefined && name !== ctx.company.name) || (timezone !== undefined && timezone !== ctx.company.timezone);
    if (companyChanged) {
      await ctx.db.patch(ctx.companyId, { ...(name !== undefined ? { name } : {}), ...(timezone !== undefined ? { timezone } : {}), settingsRevision: (ctx.company.settingsRevision ?? 0) + 1 });
      await recordEvent(ctx, { companyId: ctx.companyId, type: "company.updated", actor: byMember(ctx), subject: { table: "companies", id: ctx.companyId } });
    }
    let factsChanged = false;
    for (const [key, value] of stated) {
      const before = await ctx.db
        .query("companyFacts")
        .withIndex("by_company_key", (q) => q.eq("companyId", ctx.companyId).eq("key", key))
        .first();
      await stateFact(ctx, ctx.companyId, ctx.member._id, key, value);
      const after = await ctx.db
        .query("companyFacts")
        .withIndex("by_company_key", (q) => q.eq("companyId", ctx.companyId).eq("key", key))
        .first();
      if (JSON.stringify([before?.value, before?.state]) !== JSON.stringify([after?.value, after?.state])) factsChanged = true;
    }

    const now = Date.now();
    const steps = stepsFor();
    const skipped = args.skip && steps.some((row) => row.id === normalizeStep(args.skip!) && row.optional) ? [...new Set([...setup.skipped, normalizeStep(args.skip)])] : setup.skipped;
    const methods = args.methods ? [...new Set(args.methods)] : setup.methods;
    const firstOutcome = priority !== undefined && setup.milestones.outcomeSelectedAt === undefined;
    // Answers to questions that are no longer on the path are kept: changing outcome back finds them again.
    const next = {
      step,
      methods,
      priority,
      secondary,
      ...(deferred.length || setup.deferred ? { deferred } : {}),
      firstRequest,
      answers,
      skipped,
      milestones: {
        ...setup.milestones,
        ...(args.confirmContext && setup.milestones.contextConfirmedAt === undefined ? { contextConfirmedAt: now } : {}),
        ...(firstOutcome ? { outcomeSelectedAt: now } : {}),
      },
      ...(setup.entry === undefined && methods.length ? { entry: methods.includes("website") ? ("website" as const) : ("manual" as const) } : {}),
    };
    const answersChanged = JSON.stringify(answers) !== JSON.stringify(setup.answers);
    const changed = (Object.keys(next) as (keyof typeof next)[]).some((key) => JSON.stringify(next[key]) !== JSON.stringify(setup[key]));
    if (!changed && !factsChanged && !companyChanged) return { revision: setup.revision };
    await ctx.db.patch(setup._id, { ...next, revision: setup.revision + 1, updatedAt: now });
    // A confirmed answer can unblock first agent work that was waiting for it (lib/activation/wake.ts).
    if (factsChanged) await wakeActivation(ctx, ctx.companyId);
    // After the workspace was built, changed answers update the drafts nobody has edited (configure.ts).
    if (setup.build && (factsChanged || answersChanged)) await requeueChanged(ctx);
    if (firstOutcome) await recordEvent(ctx, { companyId: ctx.companyId, type: "setup.outcome_selected", actor: byMember(ctx), subject: { table: "companies", id: ctx.companyId }, data: { priority: priority ?? "none", entry: next.entry ?? setup.entry ?? "manual" } });
    if (args.confirmContext && setup.milestones.contextConfirmedAt === undefined) {
      await recordEvent(ctx, { companyId: ctx.companyId, type: "setup.context_confirmed", actor: byMember(ctx), subject: { table: "companies", id: ctx.companyId }, data: { priority: priority ?? "none" } });
    }
    return { revision: setup.revision + 1 };
  },
});

// ── Build my workspace ──────────────────────────────────────────────────────────────────────────────

/** The activation templates setup leaves out for this company, beyond what configuration already makes. */
function setupExclusions(outcome: Priority, known: Known): string[] {
  const out: string[] = [];
  // No inquiries yet: Sales doesn't pretend to have leads to follow through on.
  if (known.records.openInquiries === 0) out.push("sales.inquiry_follow_through");
  // The inbox is read only when the owner said applicants email them, or it is already connected.
  const sources = known.answers["hiring.sources"];
  if (outcome === "recruiter" && known.records.hiringInbox === "none" && !(Array.isArray(sources) && sources.includes("email"))) out.push("recruiter.applicant_review");
  return out;
}

/**
 * The one "Build my workspace" action. It coordinates the existing workers and nothing else:
 * business configuration queues the drafts this outcome needs, and activation starts the agents' first
 * internal work. Both already refuse to repeat work that is up to date, running or planned from the same
 * context, so pressing Build twice, refreshing, or building from a second tab prepares nothing twice.
 *
 * It authorizes preparation only. Nothing is published, sent, priced or charged, and no permission changes:
 * anything that would reach a customer or cleaner still goes through the agent's own permission, approval
 * and consent checks at the moment it would happen.
 */
export const build = ownerMutation({
  args: { expectedRevision: v.optional(v.number()) },
  handler: async (ctx, args) => {
    const result = await buildFor(ctx, args);
    // The Owner built it themselves after a payment: that purchase has nothing left to do.
    const setup = (await setupOf(ctx, ctx.companyId))!;
    if (setup.attempt && (setup.attempt.state === "resume" || setup.attempt.state === "verified")) await ctx.db.patch(setup._id, { attempt: { ...setup.attempt, state: "built", closedAt: Date.now(), note: undefined, ...(result.activationId ? { activationId: result.activationId } : {}) } });
    return result;
  },
});

/** The build itself, for the Owner's button and for the one that follows a verified payment (continueBuild): one path, one set of checks. */
async function buildFor(ctx: MutationCtx & MemberAccess, args: { expectedRevision?: number; via?: "purchase" }) {
    const setup = await setupOf(ctx, ctx.companyId);
    if (!setup) throw userError("Setup has not been started for this company.");
    if (args.expectedRevision !== undefined && args.expectedRevision !== setup.revision) throw userError(STALE);
    const outcome = setup.priority;
    if (!outcome) throw userError("Choose what you'd like Selestial to help with first.");
    // A priority saved before the plan changed is not built: it would only prepare locked work.
    // Only work the verified plan opens is built. The rest of the selection stays recorded and is shown as needing a plan.
    const { access } = await scopeOf(ctx, ctx.company);
    if (!buildable(access, outcome)) {
      const row = access.find((item) => item.id === outcomeOf(outcome));
      throw userError(row?.state === "paused" ? `${row.words}` : `${row?.agentName ?? "This outcome"} isn't on your plan yet${row?.plan ? `: it needs ${row.plan.name}` : ""}. Choose an outcome your plan includes to build first, or change your plan.`);
    }
    const { known } = await knownOf(ctx, ctx.company, setup);
    const categories = known.facts["services.categories"];
    // What the Owner set aside, and what the plan doesn't open, stay recorded and are left out of the work.
    const secondary = activeSecondary({ priority: outcome, secondary: setup.secondary, deferred: setup.deferred });
    const plan = buildPlan(outcome, Array.isArray(categories) && categories.length > 0, secondary.filter((value) => buildable(access, value)));
    const inputsKey = setupInputsKey(setup, await factsOf(ctx, ctx.companyId), ctx.company.name);
    const now = Date.now();
    const already = setup.build !== undefined && setup.build.outcome === outcome;

    const queued = await queueForSetup(ctx, ctx.company, ctx.member._id, plan.configure);
    const exclude = [...plan.exclude, ...setupExclusions(outcome, known)];
    // Building again for the same outcome adds to the batch already made (new priorities' work only),
    // whether it is still running or settled; a different outcome starts its own batch.
    const previous = already && setup.build?.activationId ? await ctx.db.get(setup.build.activationId) : null;
    let started: { kind: "started" | "already" | "extended"; activationId: Id<"activations"> } | { kind: "empty" };
    if (previous && previous.status !== "canceled") {
      const added = await extendActivation(ctx, previous._id, secondary, exclude, { replace: true });
      started = { kind: added.length ? "extended" : "already", activationId: previous._id };
    } else {
      started = await startActivation(ctx, { source: "setup", focus: outcome, secondary, exclude, trimBlocked: true });
      // A batch for another outcome is still running: the new outcome's own work is added to it, rather than the new
      // outcome being recorded against work that never includes it (platform review P1-007: no hiring role was ever
      // drafted after switching to Recruiter while the Sales batch ran).
      if (started.kind === "already") {
        const running = await ctx.db.get(started.activationId);
        if (running && running.focus !== outcome) await extendActivation(ctx, running._id, [outcome, ...secondary], exclude);
      }
    }
    const activationId = started.kind === "empty" ? undefined : started.activationId;

    const fresh = (await ctx.db.get(setup._id))!;
    await ctx.db.patch(setup._id, {
      step: "result",
      build: {
        requestedAt: fresh.build?.requestedAt ?? now,
        requestedBy: ctx.member._id,
        outcome,
        configure: [...new Set([...(fresh.build?.outcome === outcome ? fresh.build.configure : []), ...plan.configure])],
        exclude,
        ...(activationId ? { activationId } : (fresh.build?.activationId ? { activationId: fresh.build.activationId } : {})),
        ...(started.kind === "empty" ? { activationNote: "No agent work was needed for this outcome yet." } : {}),
        inputsKey,
        updatedAt: now,
      },
      // The preview turns into real drafts once: the first build after it records the conversion; later builds only
      // add new work to the same batch (above), so a second tab, a refresh or a late checkout return never doubles it.
      ...(fresh.preview && fresh.preview.convertedAt === undefined ? { preview: { ...fresh.preview, convertedAt: now, ...(activationId ? { activationId } : {}) } } : {}),
      milestones: {
        ...fresh.milestones,
        ...(fresh.milestones.contextConfirmedAt === undefined ? { contextConfirmedAt: now } : {}),
        ...(fresh.milestones.buildStartedAt === undefined ? { buildStartedAt: now } : {}),
      },
      revision: fresh.revision + 1,
      updatedAt: now,
    });
    if (setup.milestones.contextConfirmedAt === undefined) await recordEvent(ctx, { companyId: ctx.companyId, type: "setup.context_confirmed", actor: byMember(ctx), subject: { table: "companies", id: ctx.companyId }, data: { priority: outcome } });
    await recordEvent(ctx, {
      companyId: ctx.companyId,
      type: already ? "setup.build_requested_again" : "setup.build_started",
      actor: byMember(ctx),
      subject: { table: "companies", id: ctx.companyId },
      data: { priority: outcome, entry: setup.entry ?? "manual", configure: queued.join(", "), activation: started.kind, selected: 1 + setup.secondary.length, deferred: (setup.deferred ?? []).length, via: args.via ?? "owner", minutes: Math.round((now - setup.milestones.startedAt) / 60_000) },
    });
    // What the Owner's website says becomes drafts to approve, now that there is a workspace to approve them in.
    await teachFromWebsite(ctx, ctx.companyId);
    return { queued, activation: started.kind, activationId: activationId ?? null, revision: fresh.revision + 1 };
}

/** Before Build: the one sentence of what it will prepare, and what it will not do. */
async function buildPreview(ctx: QueryCtx, company: Doc<"companies">, setup: Doc<"companySetups">, outcome: Priority) {
  const { known, snapshot } = await knownOf(ctx, company, setup);
  const categories = known.facts["services.categories"];
  const secondary = activeSecondary({ priority: outcome, secondary: setup.secondary, deferred: setup.deferred });
  const plan = buildPlan(outcome, Array.isArray(categories) && categories.length > 0, secondary);
  const exclude = [...plan.exclude, ...setupExclusions(outcome, known)];
  const tasks = planFor(outcome, secondary, snapshot, MAX_BATCH_TASKS, exclude).filter((t) => t.priority === 1 || t.state === "queued");
  return { plan, sentence: buildSentence(outcome, plan, tasks.map((t) => t.title)), tasks: tasks.map((t) => ({ template: t.template, agent: t.agent, title: t.title, startsBlocked: t.state !== "queued", blocker: t.blocker?.words ?? null })) };
}

/**
 * One picture of everything Build started: the drafts configuration made and the agents' first work, each
 * in one truthful state, with real counts, the result to lead with for the owner's outcome, and the rest.
 */
export const buildStatus = companyQuery({
  args: {},
  handler: async (ctx) => {
    const setup = await setupOf(ctx, ctx.companyId);
    if (!setup || !setup.priority) return null;
    const outcome = setup.priority;
    if (!setup.build) {
      const preview = await buildPreview(ctx, ctx.company, setup, outcome);
      return { started: false as const, outcome, sentence: preview.sentence, tasks: preview.tasks, configure: preview.plan.configure };
    }
    const kinds = setup.build.configure;
    const cards = (await cardsOf(ctx, ctx.company)).filter((card) => (kinds as string[]).includes(card.kind));
    const items: BuildItem[] = [];
    for (const card of cards) {
      const item = fromCard(card);
      if (item) items.push(item);
    }
    const activation = setup.build.activationId ? await ctx.db.get(setup.build.activationId) : null;
    if (activation && activation.companyId === ctx.companyId) {
      const tasks = await ctx.db
        .query("activationTasks")
        .withIndex("by_activation", (q) => q.eq("activationId", activation._id))
        .take(40);
      for (const task of tasks.filter((row) => !row.retired).sort((a, b) => a.priority - b.priority || a.createdAt - b.createdAt)) {
        items.push(fromTask({ id: task._id, template: task.template, agent: task.agent, title: task.title, state: task.state, statusLine: task.statusLine, outputs: task.outputs, blocker: task.blocker ?? null }));
      }
    }
    const { lead, rest } = ordered(outcome, items);
    const { known, snapshot } = await knownOf(ctx, ctx.company, setup);
    const mine = activation && activation.companyId === ctx.companyId ? activation : null;
    const batch = mine ? await ctx.db.query("activationTasks").withIndex("by_activation", (q) => q.eq("activationId", mine._id)).take(40) : [];
    const { access } = await scopeOf(ctx, ctx.company);
    // One answer per requested outcome, from the tasks that exist: asked for is never shown as done.
    const secondary = activeSecondary({ priority: outcome, secondary: setup.secondary, deferred: setup.deferred });
    const planned = planFor(outcome, secondary, snapshot, MAX_BATCH_TASKS, setup.build.exclude).map((row) => ({ template: row.template, state: row.state, blocker: row.blocker ?? null }));
    const room = roomState(batch);
    const outcomes = resolveOutcomes({ focus: outcome, secondary: setup.secondary, deferred: setup.deferred, access, snapshot, tasks: batch.map((task) => ({ template: task.template, state: task.state, blocker: task.blocker ?? null, outputs: task.outputs, statusLine: task.statusLine })), batchFull: room === "open" ? false : room, planned });
    return {
      started: true as const,
      outcome,
      requestedAt: setup.build.requestedAt,
      /** Something it made was made from older answers. Only those drafts are updated, and never one a person edited. */
      outdated: setup.build.outcome !== outcome || cards.some((card) => card.changed) || outdatedTasks(batch, snapshot).length > 0 || (setup.build.inputsKey !== undefined && outcomes.some((row) => row.state === "not_added" && access.find((a) => a.id === row.outcome)?.state === "included" && !mine?.outstanding?.includes(row.priority))),
      /**
       * Additional priorities with work in the batch (a task exists for each). Before December 2026 this listed what the
       * Owner asked for, so an outcome with no task read as included.
       */
      included: fulfilledOf(outcomes).filter((value) => value !== outcome),
      /** Every outcome the Owner asked for, each resolved to ready, working, waiting, not added, set up later or needs a plan. */
      outcomes,
      headline: leadHeadline(outcome, lead),
      counts: summarize(items),
      plan: planSummary(items, missingConnections(outcome, secondary, known.records.hiringInbox)),
      /** The batch's own words about credits and allowances, stored when it started. */
      allowance: activation && activation.companyId === ctx.companyId ? { credits: activation.budget.ceilingCredits, words: activation.budget.allowance } : null,
      lead,
      rest,
      activation: activation ? { id: activation._id, status: activation.status } : null,
      note: setup.build.activationNote ?? null,
    };
  },
});

/** Tries one failed or blocked item of the build again, through the worker that owns it. Finished work is never redone. */
export const retryBuildItem = ownerMutation({
  args: { configureKind: v.optional(outputKindValidator), taskId: v.optional(v.id("activationTasks")) },
  handler: async (ctx, args) => {
    const setup = await setupOf(ctx, ctx.companyId);
    if (!setup?.build) throw userError("Build your workspace first.");
    if (args.configureKind) {
      if (!setup.build.configure.includes(args.configureKind)) throw userError("That isn't part of your workspace build.");
      await requeueKind(ctx, args.configureKind);
    } else if (args.taskId) {
      await retryTask(ctx, args.taskId);
    } else {
      throw userError("Choose what to try again.");
    }
    await recordEvent(ctx, { companyId: ctx.companyId, type: "setup.build_retried", actor: byMember(ctx), subject: { table: "companies", id: ctx.companyId }, data: { item: args.configureKind ?? "agent_task", priority: setup.priority ?? "none" } });
    return null;
  },
});

/**
 * The owner opened a prepared output from setup to review it. Recorded once, as the first review, for the
 * funnel; opening it changes nothing about the output itself.
 */
export const opened = ownerMutation({
  args: { key: v.string() },
  handler: async (ctx, args) => {
    const setup = await setupOf(ctx, ctx.companyId);
    if (!setup || setup.milestones.firstOpenedAt !== undefined) return null;
    const now = Date.now();
    await ctx.db.patch(setup._id, { milestones: { ...setup.milestones, firstOpenedAt: now } });
    await recordEvent(ctx, { companyId: ctx.companyId, type: "setup.first_output_opened", actor: byMember(ctx), subject: { table: "companies", id: ctx.companyId }, data: { item: args.key.slice(0, 60), priority: setup.priority ?? "none", minutes: Math.round((now - setup.milestones.startedAt) / 60_000) } });
    return null;
  },
});

// ── Handoffs, leaving and coming back ───────────────────────────────────────────────────────────────

/**
 * Setup sent the owner to another page (an integration, an import, an approval) and they came back, or the
 * connection finished or failed there. The address must be a page setup allows (lib/setup/routes.ts), so
 * this can never record, or later offer, a link to anywhere else.
 */
export const handoff = ownerMutation({
  args: { href: v.string(), phase: v.union(v.literal("started"), v.literal("returned"), v.literal("completed"), v.literal("failed")) },
  handler: async (ctx, args) => {
    const setup = await setupOf(ctx, ctx.companyId);
    if (!setup) return null;
    const href = safeSetupPath(args.href);
    if (!href) throw userError("That page isn't part of setup.");
    const kind = setupDestination(href) ?? "review";
    const now = Date.now();
    if (args.phase === "started") {
      await ctx.db.patch(setup._id, { handoff: { kind, href, step: normalizeStep(setup.step), at: now } });
    } else if (setup.handoff && setup.handoff.outcome !== args.phase) {
      await ctx.db.patch(setup._id, { handoff: { ...setup.handoff, outcome: args.phase } });
    }
    await recordEvent(ctx, { companyId: ctx.companyId, type: `setup.handoff_${args.phase}`, actor: byMember(ctx), subject: { table: "companies", id: ctx.companyId }, data: { kind, path: href.split("?")[0], step: normalizeStep(setup.step) } });
    return null;
  },
});

/**
 * "Save and exit": the owner opens the workspace now. What they authorized with Build keeps running in
 * the background; if they leave before building, no agent work is started. Nothing is switched on.
 */
export const exit = ownerMutation({
  args: {},
  handler: async (ctx) => {
    const setup = await setupOf(ctx, ctx.companyId);
    if (!setup) return null;
    const now = Date.now();
    await ctx.db.patch(setup._id, { milestones: { ...setup.milestones, exitedAt: now } });
    await recordEvent(ctx, { companyId: ctx.companyId, type: "setup.exited", actor: byMember(ctx), subject: { table: "companies", id: ctx.companyId }, data: { step: normalizeStep(setup.step), built: Boolean(setup.build), priority: setup.priority ?? "none" } });
    await enterWorkspace(ctx, (await setupOf(ctx, ctx.companyId))!);
    return null;
  },
});

/** The owner came back to setup after leaving it. Recorded once per time they left. */
export const resume = ownerMutation({
  args: {},
  handler: async (ctx) => {
    const setup = await setupOf(ctx, ctx.companyId);
    const left = setup?.milestones.exitedAt;
    if (!setup || left === undefined || (setup.milestones.resumedAt ?? 0) > left) return null;
    const now = Date.now();
    await ctx.db.patch(setup._id, { milestones: { ...setup.milestones, resumedAt: now } });
    await recordEvent(ctx, { companyId: ctx.companyId, type: "setup.resumed", actor: byMember(ctx), subject: { table: "companies", id: ctx.companyId }, data: { step: normalizeStep(setup.step), awayMinutes: Math.round((now - left) / 60_000) } });
    return null;
  },
});

/** Brings the Home setup panel back after the owner closed it. */
export const reopen = ownerMutation({
  args: {},
  handler: async (ctx) => {
    const setup = await setupOf(ctx, ctx.companyId);
    if (setup?.checklistDismissedAt !== undefined) await ctx.db.patch(setup._id, { checklistDismissedAt: undefined });
    if (ctx.company.setupReviewHiddenAt !== undefined) await ctx.db.patch(ctx.companyId, { setupReviewHiddenAt: undefined });
    return null;
  },
});

/** "Your first work": what is prepared, waiting, started and still blocked, counted from records now. */
export const firstWork = companyQuery({
  args: {},
  handler: async (ctx) => {
    const setup = await setupOf(ctx, ctx.companyId);
    if (!setup) return null;
    return { ...(await firstWorkOf(ctx, ctx.company, setup)), canDecide: ctx.role === "owner" || ctx.role === "manager" };
  },
});

async function enterWorkspace(ctx: MutationCtx & { companyId: Id<"companies">; member: Doc<"members"> }, setup: Doc<"companySetups">) {
  if (setup.status === "entered") return;
  const now = Date.now();
  // The first decision and the first action are recorded as they happened, if they did, from the records.
  const reviewedAt = setup.milestones.firstReviewedAt ?? (await firstDecisionAt(ctx, ctx.companyId, setup.milestones.startedAt)) ?? undefined;
  const actedAt = setup.milestones.firstActionAt ?? (await agentMessagesSince(ctx, ctx.companyId, setup.milestones.startedAt))[0]?.queuedAt;
  await ctx.db.patch(setup._id, { status: "entered", milestones: { ...setup.milestones, enteredAt: now, ...(reviewedAt !== undefined ? { firstReviewedAt: reviewedAt } : {}), ...(actedAt !== undefined ? { firstActionAt: actedAt } : {}) }, revision: setup.revision + 1, updatedAt: now });
  await recordEvent(ctx, { companyId: ctx.companyId, type: "setup.workspace_entered", actor: byMember(ctx), subject: { table: "companies", id: ctx.companyId }, data: { priority: setup.priority ?? "none", contextConfirmed: setup.milestones.contextConfirmedAt !== undefined, built: Boolean(setup.build) } });
}

/**
 * The owner opens the workspace. Setup stops being a gate from this moment and continues inside the
 * product. Nothing is switched on by this: every agent's authority stays exactly as it was.
 */
export const enter = ownerMutation({
  args: {},
  handler: async (ctx) => {
    const setup = await setupOf(ctx, ctx.companyId);
    if (!setup) return null;
    await enterWorkspace(ctx, setup);
    return null;
  },
});

/**
 * "Yes, use my existing prices": the owner's own first service and its price, as a draft. It starts from
 * Selestial's starting point for what they clean, so the booking form can offer it, and it is saved as
 * the owner's edit, so business configuration keeps it exactly as they wrote it. It is not published:
 * customers see it only after the owner publishes it in Services.
 */
export const saveFirstService = ownerMutation({
  args: { name: v.string(), priceCents: v.number() },
  handler: async (ctx, args) => {
    const setup = await setupOf(ctx, ctx.companyId);
    if (!setup) throw userError("Setup has not been started for this company.");
    const name = text(args.name, "The service name", 80);
    if (!Number.isSafeInteger(args.priceCents) || args.priceCents < 100 || args.priceCents > 1_000_000_00) throw userError("Enter the price in dollars, at least $1.");
    const categories = (await factsOf(ctx, ctx.companyId)).find((row) => row.key === "services.categories" && row.state === "confirmed")?.value;
    const templateId = servicesToPrepare(Array.isArray(categories) ? categories : [], [])[0] ?? "res-standard";
    const template = TEMPLATES.find((row) => row.id === templateId) ?? TEMPLATES[0];
    const existing = setup.prepared?.serviceId ? await ctx.db.get(setup.prepared.serviceId) : null;
    const actor = byMember(ctx);
    const spec = (base: typeof template.spec) => normalizeSpec({ ...base, name, illustrative: false, pricing: { method: "fixed", amountCents: args.priceCents, laborMinutes: base.pricing.method === "fixed" ? base.pricing.laborMinutes : 180 } });
    if (existing && existing.companyId === ctx.companyId && existing.status === "draft") {
      const draft = await draftOf(ctx, ctx.companyId, existing._id);
      if (!draft) throw userError("That draft could not be found. Open it in Services.");
      await writeDraft(ctx, existing, draft, spec(draft.spec), draft.step, actor, "workspace");
      return { serviceId: existing._id, created: false };
    }
    const { serviceId } = await createDraft(ctx, { category: template.category, spec: template.spec, origin: "template", templateId: template.id, via: "workspace", actor });
    const service = (await ctx.db.get(serviceId))!;
    const draft = (await draftOf(ctx, ctx.companyId, serviceId))!;
    // A second revision marks it as the owner's own, so configuration never rewrites it.
    await writeDraft(ctx, service, draft, spec(template.spec), draft.step, actor, "workspace");
    await markPrepared(ctx, setup, { serviceId });
    await recordEvent(ctx, { companyId: ctx.companyId, type: "setup.first_service_entered", actor, subject: { table: "services", id: serviceId } });
    return { serviceId, created: true };
  },
});

// ── Preparing first drafts ──────────────────────────────────────────────────────────────────────
// Setup prepares through the same paths the workspace uses, and only drafts: nothing here is published,
// approved or sent. Each kind is prepared once; asking again opens the same draft.

type Prepared = NonNullable<Doc<"companySetups">["prepared"]>;

async function preparedView(ctx: QueryCtx, companyId: Id<"companies">, prepared: Prepared) {
  const service = prepared.serviceId ? await ctx.db.get(prepared.serviceId) : null;
  const agreement = prepared.agreementId ? await ctx.db.get(prepared.agreementId) : null;
  const booking = prepared.experienceId ? await ctx.db.get(prepared.experienceId) : null;
  const need = prepared.hiringNeedId ? await ctx.db.get(prepared.hiringNeedId) : null;
  const live = await ctx.db
    .query("services")
    .withIndex("by_company_status", (q) => q.eq("companyId", companyId).eq("status", "active"))
    .take(1);
  return {
    service: service ? { id: service._id, name: service.name, status: service.status, href: `/app/services/${service._id}` } : null,
    agreement: agreement ? { id: agreement._id, title: agreement.title, workflow: agreement.workflow, href: `/app/agreements/${agreement._id}` } : null,
    booking: booking ? { id: booking._id, name: booking.name, status: booking.status, href: `/app/agents/sales/booking-forms/${booking._id}`, canTakeBookings: live.length > 0 } : null,
    hiringBrief: need ? { id: need._id, title: need.title, status: need.status, href: "/app/agents/recruiter/hiring-setup#roles" } : null,
  };
}

async function markPrepared(ctx: MutationCtx, setup: Doc<"companySetups">, patch: Partial<Prepared>) {
  const now = Date.now();
  // Not a change to the owner's answers, so the revision stays: an open setup tab is not made stale by it.
  await ctx.db.patch(setup._id, { prepared: { ...(setup.prepared ?? {}), ...patch }, milestones: { ...setup.milestones, ...(setup.milestones.firstArtifactAt === undefined ? { firstArtifactAt: now } : {}) }, updatedAt: now });
}

async function ownSetup(ctx: MutationCtx & { companyId: Id<"companies"> }) {
  const setup = await setupOf(ctx, ctx.companyId);
  if (!setup) throw userError("Setup has not been started for this company.");
  return setup;
}

/** Starts one service from a template, named as the owner's website names it when they choose that. Its template prices stay marked as examples. */
export const prepareService = ownerMutation({
  args: { templateId: v.string(), name: v.optional(v.string()) },
  handler: async (ctx, args) => {
    const template = TEMPLATES.find((row) => row.id === args.templateId);
    if (!template) throw userError("That starting point is not available.");
    const setup = await ownSetup(ctx);
    if (setup.prepared?.serviceId && (await ctx.db.get(setup.prepared.serviceId))) return { serviceId: setup.prepared.serviceId, already: true };
    const name = args.name?.trim() ? text(args.name, "The service name", 80) : template.spec.name;
    const { serviceId } = await createDraft(ctx, { category: template.category, spec: { ...template.spec, name }, origin: "template", templateId: template.id, via: "workspace", actor: byMember(ctx) });
    await markPrepared(ctx, setup, { serviceId });
    return { serviceId, already: false };
  },
});

/** Starts one agreement from Selestial's starting text. It is a draft: nobody has reviewed or approved it. */
export const prepareAgreement = ownerMutation({
  args: { docType: v.union(v.literal("one_time_residential"), v.literal("recurring_residential"), v.literal("office_janitorial"), v.literal("commercial_msa"), v.literal("str_turnover")) },
  handler: async (ctx, args) => {
    const setup = await ownSetup(ctx);
    if (setup.prepared?.agreementId && (await ctx.db.get(setup.prepared.agreementId))) return { agreementId: setup.prepared.agreementId, already: true };
    const agreementId = await createAgreement(ctx, { docType: args.docType, origin: "manual", note: "Prepared during setup" });
    await markPrepared(ctx, setup, { agreementId });
    return { agreementId, already: false };
  },
});

/** Starts one booking page. It can take bookings only once it is published with a live service. */
export const prepareBooking = ownerMutation({
  args: { kind: experienceKindValidator },
  handler: async (ctx, args) => {
    const setup = await ownSetup(ctx);
    const before = setup.prepared?.experienceId ? await ctx.db.get(setup.prepared.experienceId) : null;
    // One they removed is not opened again: they asked for a page, so they get a new one.
    if (before && before.status !== "archived") return { experienceId: before._id, already: true };
    const experienceId = await createExperience(ctx, args.kind);
    await markPrepared(ctx, setup, { experienceId });
    return { experienceId, already: false };
  },
});

/**
 * Prepares a hiring brief from what setup knows (confirmed facts only). It is saved as a draft: it takes no
 * applications and nobody is contacted until the Owner reviews it and opens it. Pay is left for the Owner
 * to approve, as on any role.
 */
export const prepareHiringBrief = ownerMutation({
  args: {},
  handler: async (ctx) => {
    const setup = await ownSetup(ctx);
    if (setup.prepared?.hiringNeedId && (await ctx.db.get(setup.prepared.hiringNeedId))) return { needId: setup.prepared.hiringNeedId, already: true };
    const confirmed = (await factsOf(ctx, ctx.companyId)).filter((fact) => fact.state === "confirmed");
    const value = (key: string) => confirmed.find((fact) => fact.key === key)?.value;
    const list = (key: string) => {
      const found = value(key);
      return Array.isArray(found) ? found : typeof found === "string" && found ? [found] : [];
    };
    const categories = list("services.categories");
    const arrangement = list("workforce.arrangement");
    const location = typeof value("company.location") === "string" && value("company.location") ? (value("company.location") as string) : "To be confirmed";
    const kinds = categories.map((c) => CATEGORY_CHOICES.find((choice) => choice.value === c)?.label.toLowerCase()).filter(Boolean);
    // Both employees and contractors, a subcontractor company, or nothing said: never one employee vacancy by default.
    const known = engagementFromFacts(arrangement);
    if ("ask" in known) throw userError(`${known.ask} Set up your roles in Recruiter › Hiring setup.`);
    const brief = checkedNeed({
      title: categories.length === 1 && categories[0] === "commercial" ? "Commercial cleaner" : "Cleaner",
      responsibilities: `Clean ${kinds.length ? kinds.join(", ") : "clients' homes and businesses"} for ${ctx.company.name}, following each visit's checklist and leaving every place ready for the client.`,
      serviceTypes: categories,
      location,
      requiredAvailability: "To be confirmed: the days and hours you need covered.",
      engagement: known.engagement,
      openings: 1,
    });
    const needId = await ctx.db.insert("hiringNeeds", { companyId: ctx.companyId, ...brief, ...(known.confirmed ? {} : { provenance: UNCONFIRMED_PROVENANCE }), status: "draft", createdBy: ctx.member._id, createdAt: Date.now() });
    await recordEvent(ctx, { companyId: ctx.companyId, type: "hiring_need.prepared", actor: byMember(ctx), subject: { table: "hiringNeeds", id: needId } });
    await markPrepared(ctx, setup, { hiringNeedId: needId });
    return { needId, already: false };
  },
});

// ── Preview and plan (Phase 3: docs/setup/multi-agent-onboarding.md) ─────────────────────────────────────────────
// What the team can prepare, shown before anything is built and before any plan is bought. Made from confirmed
// answers by fixed templates (lib/setup/preview.ts): no model, no paid call, no business record, nothing sent.

/** How long a preview is offered as current before it is shown again from the latest answers. */
const PREVIEW_DAYS = 14;

/** Everything the plan decision needs, resolved on the server: what the selection needs, what the plan covers, and who may buy what. */
async function coverageFor(ctx: QueryCtx | MutationCtx, company: Doc<"companies">, setup: Doc<"companySetups">): Promise<{ coverage: Coverage; access: OutcomeAccess[]; needsPlan: boolean }> {
  const { access } = await scopeOf(ctx, company);
  const context = await accessContextFor(ctx, company);
  const coverage = coverageOf({ priority: setup.priority ?? null, secondary: setup.secondary, deferred: setup.deferred, plan: verifiedPlan(company), bonuses: company.agentBonuses, releases: context.releases });
  // Where no plan is required (local development, the sandbox) everything is already open: nothing to buy.
  const needsPlan = coverage.needed.some((id) => {
    const state = access.find((row) => row.id === id)?.state;
    return state !== "included" && state !== "paused";
  });
  return { coverage, access, needsPlan };
}

/** The private preview for this setup, and the plan its whole selection needs, if the verified plan doesn't cover it. */
export const preview = companyQuery({
  args: {},
  handler: async (ctx) => {
    // The Owner's answers (pay, how a role is engaged) are theirs: other members see nothing here.
    if (roleOf(ctx.member.role) !== "owner") return null;
    const setup = await setupOf(ctx, ctx.companyId);
    if (!setup?.priority) return null;
    const { known, snapshot } = await knownOf(ctx, ctx.company, setup);
    const { coverage, access, needsPlan } = await coverageFor(ctx, ctx.company, setup);
    const content = previewFor({ company: ctx.company.name, priority: setup.priority, secondary: setup.secondary, deferred: setup.deferred, answers: known.answers, facts: known.facts, access, coverage, records: known.records, oneTimeCustomers: snapshot.recurring?.oneTimeCustomers ?? 0 });
    const record = setup.preview && setup.preview.revision === setup.revision && setup.preview.expiresAt > Date.now() ? setup.preview : null;
    const recommended = needsPlan && coverage.recommended ? { id: coverage.recommended.plan, name: coverage.recommended.name, monthlyCents: coverage.recommended.monthlyCents } : null;
    return {
      ...content,
      /** The least expensive plan anyone can buy today that covers every chosen outcome; null when nothing has to be bought, or no single plan does. */
      activate: recommended,
      coverage: { ...coverage, words: coverageWords(coverage), needsPlan },
      /** Whether Build can run now: the verified plan opens the first outcome and its agent isn't paused. */
      ready: buildable(access, setup.priority),
      /** Converted into real drafts already (a build ran after it). */
      converted: setup.preview?.convertedAt !== undefined,
      current: record !== null,
      revision: setup.revision,
    };
  },
});

/**
 * The plan step: each plan that adds something, what it covers and leaves out, and its price and offer, from the same
 * calculation the purchase uses (lib/billing/operateOffer.ts). The exact amount due today, with tax and any proration,
 * is billing's own answer and is shown before the Owner confirms: an upgrade says so here instead of guessing.
 */
export const planReview = companyQuery({
  args: {},
  handler: async (ctx) => {
    if (roleOf(ctx.member.role) !== "owner") return null;
    const setup = await setupOf(ctx, ctx.companyId);
    if (!setup?.priority) return null;
    const { coverage, needsPlan } = await coverageFor(ctx, ctx.company, setup);
    const billing = billingState();
    const account = billing.connected ? await accountFor(ctx, ctx.companyId, billing.env) : null;
    const offer = billing.connected ? await operateOffer(ctx, { companyId: ctx.companyId, env: billing.env, account, now: Date.now() }) : null;
    const upgrading = coverage.current !== null;
    const options = coverage.options.map((option) => {
      const operate = option.plan === "operate" ? offer : null;
      const first = operate?.firstMonthlyCents ?? option.monthlyCents;
      // Launch's trial is the same rule and days as Operate's (lib/billing/trial.ts).
      const trial = offer?.eligibility.trial;
      const trialDays = operate ? operate.trialDays : option.plan === "essentials" && trial?.eligible ? trial.days : null;
      return {
        ...option,
        recommended: coverage.recommended?.plan === option.plan,
        includedCredits: APPROVED_INCLUDED_CREDITS[option.plan],
        firstMonthlyCents: first,
        /** Months at that price before the regular one, when it is an introductory price. */
        discountMonths: operate?.discountMonths ?? null,
        trialDays,
        /** Null for an upgrade: billing works out the proration and shows it before anything is confirmed. */
        dueTodayCents: upgrading ? null : trialDays ? 0 : first,
      };
    });
    return {
      needsPlan,
      state: coverage.state,
      words: coverageWords(coverage),
      current: coverage.current,
      needed: coverage.needed,
      deferred: coverage.deferred,
      unavailable: coverage.unavailable,
      options,
      upgrading,
      billingReady: billing.connected,
      /** The refundable $1.00 authorization every plan start makes, where cards can be checked (convex/billingCardCheck.ts). */
      holdCents: billing.connected && cardCheckRequired(billing.env) ? 100 : null,
      card: account?.card ? { brand: account.card.brand, last4: account.card.last4 } : null,
    };
  },
});

/**
 * The Owner saw the preview for this revision of their answers. Recorded once per revision, with when it stops being
 * offered as current; recording it again for the same revision changes nothing.
 */
export const openPreview = ownerMutation({
  args: {},
  handler: async (ctx) => {
    const setup = await setupOf(ctx, ctx.companyId);
    if (!setup?.priority) return null;
    const now = Date.now();
    if (setup.preview && setup.preview.revision === setup.revision && setup.preview.expiresAt > now && setup.preview.convertedAt === undefined) return setup.preview.revision;
    if (setup.preview?.convertedAt !== undefined && setup.preview.revision === setup.revision) return setup.preview.revision;
    const { coverage, needsPlan } = await coverageFor(ctx, ctx.company, setup);
    const plan = needsPlan ? coverage.recommended : null;
    await ctx.db.patch(setup._id, { preview: { revision: setup.revision, createdAt: now, expiresAt: now + PREVIEW_DAYS * 24 * 60 * 60 * 1000, ...(plan ? { plan: plan.plan } : {}) }, updatedAt: now });
    await recordEvent(ctx, { companyId: ctx.companyId, type: "setup.preview_opened", actor: byMember(ctx), subject: { table: "companies", id: ctx.companyId }, data: { outcome: setup.priority, selected: coverage.needed.length, deferred: coverage.deferred.length, plan: plan?.plan ?? null, coverage: coverage.state } });
    return setup.revision;
  },
});

/**
 * Starts the plan the whole selection needs, from setup: the same purchase as Plan & Usage (billing.startPlanChangeFor:
 * the real price, offer, card check and every rule), returning to setup. Refused when the verified plan already covers
 * the selection, so an entitled Owner is never asked to pay, or to verify a card, again.
 *
 * `plan` names another plan from the comparison. One that leaves out a chosen outcome is refused until the Owner sets
 * that outcome aside: nothing is ever dropped for them. A purchase already under way for the same plan is returned
 * instead of starting a second one, from any tab or device.
 */
export const startPlan = ownerMutation({
  args: { plan: v.optional(v.union(v.literal("essentials"), v.literal("operate"), v.literal("expand"))), expectedRevision: v.optional(v.number()) },
  handler: async (ctx, args): Promise<Id<"billingIntents">> => {
    const setup = await setupOf(ctx, ctx.companyId);
    if (!setup?.priority) throw userError("Choose what you'd like Selestial to help with first.");
    if (args.expectedRevision !== undefined && args.expectedRevision !== setup.revision) throw userError(STALE);
    const { coverage, needsPlan } = await coverageFor(ctx, ctx.company, setup);
    if (!needsPlan || coverage.state === "covered") throw userError("Your plan already includes this. Build your workspace.");
    const option = args.plan ? coverage.options.find((row) => row.plan === args.plan) : coverage.recommended;
    if (!option) throw userError(args.plan ? "That plan can't be bought today, or it adds nothing you chose. Choose one from the list." : `${coverageWords(coverage)}`);
    if (option.leavesOut.length) throw userError(`${option.name} doesn't include ${option.leavesOut.map((id) => OUTCOMES[id].title.toLowerCase()).join(", ")}. Set ${option.leavesOut.length === 1 ? "it" : "them"} aside for later first${coverage.recommended ? `, or choose ${coverage.recommended.name}` : ""}.`);

    const now = Date.now();
    const inputsKey = setupInputsKey(setup, await factsOf(ctx, ctx.companyId), ctx.company.name);
    const earlier = setup.attempt?.state === "open" ? await ctx.db.get(setup.attempt.intentId) : null;
    if (setup.attempt && earlier && earlier.companyId === ctx.companyId && (UNDER_WAY as readonly string[]).includes(earlier.stage)) {
      const sent = !(NOT_SENT as readonly string[]).includes(earlier.stage);
      const stale = !sent && now - earlier.updatedAt > 30 * 60_000;
      if (setup.attempt.plan === option.plan && !stale) {
        // The same purchase, with the answers as they are now: a price already accepted is still the price.
        await ctx.db.patch(setup._id, { attempt: { ...setup.attempt, revision: setup.revision, inputsKey, selection: selectionOf(setup) } });
        return earlier._id;
      }
      if (sent) throw userError("Another plan purchase is already under way. Finish it, or wait for billing to confirm it, before choosing a different plan.");
      if (earlier.dismissedAt === undefined) await ctx.db.patch(earlier._id, { dismissedAt: now });
    }
    const intentId = await startPlanChangeFor(ctx, { plan: option.plan as FullPlanId, from: "setup" });
    // A plan already on its way to a payment page comes back instead of a second one (lib/billing/hostedPurchase.ts). It is
    // only this purchase if it is this plan: setup never waits for, or builds from, a different one.
    const started = await ctx.db.get(intentId);
    if (started?.planId !== option.plan) throw userError("Another plan purchase is already open. Finish it or start over in Plan & Usage before choosing a different plan.");
    const fresh = (await ctx.db.get(setup._id))!;
    await ctx.db.patch(setup._id, {
      preview: { ...(fresh.preview ?? { revision: fresh.revision, createdAt: now, expiresAt: now + PREVIEW_DAYS * 24 * 60 * 60 * 1000 }), plan: option.plan, intentId },
      attempt: { intentId, memberId: ctx.member._id, plan: option.plan, revision: fresh.revision, inputsKey, selection: selectionOf(fresh), returnTo: "setup", state: "open", createdAt: now, expiresAt: now + ATTEMPT_MS },
      updatedAt: now,
    });
    await recordEvent(ctx, { companyId: ctx.companyId, type: "setup.plan_selected", actor: byMember(ctx), subject: { table: "billingIntents", id: intentId }, data: { plan: option.plan, recommended: coverage.recommended?.plan === option.plan, selected: coverage.needed.length, deferred: coverage.deferred.length } });
    return intentId;
  },
});

/**
 * The Owner closed the purchase. Before anything was sent to billing, that ends it: nothing builds from it later. Once
 * it was sent, money may be moving, so it stays open and setup keeps saying it is being confirmed.
 */
export const cancelPlan = ownerMutation({
  args: { intentId: v.id("billingIntents") },
  handler: async (ctx, args): Promise<{ canceled: boolean }> => {
    const setup = await setupOf(ctx, ctx.companyId);
    const intent = await ctx.db.get(args.intentId);
    if (!setup?.attempt || setup.attempt.intentId !== args.intentId || !intent || intent.companyId !== ctx.companyId) return { canceled: false };
    const now = Date.now();
    if (intent.dismissedAt === undefined) await ctx.db.patch(intent._id, { dismissedAt: now });
    if (setup.attempt.state !== "open") return { canceled: false };
    if (!(NOT_SENT as readonly string[]).includes(intent.stage) && intent.stage !== "failed") return { canceled: false };
    await ctx.db.patch(setup._id, { attempt: { ...setup.attempt, state: "canceled", closedAt: now } });
    await recordEvent(ctx, { companyId: ctx.companyId, type: "setup.checkout_abandoned", actor: byMember(ctx), subject: { table: "billingIntents", id: intent._id }, data: { plan: setup.attempt.plan, stage: intent.stage } });
    return { canceled: true };
  },
});

/**
 * Where the plan bought from setup stands, for the plan step and Home, from the purchase's own record: never from the
 * address the browser came back with. Null when nothing was started, or it is finished with.
 */
export const purchase = companyQuery({
  args: {},
  handler: async (ctx) => {
    if (roleOf(ctx.member.role) !== "owner") return null;
    const setup = await setupOf(ctx, ctx.companyId);
    const attempt = setup?.attempt;
    if (!setup || !attempt || attempt.state === "canceled") return null;
    const intent = await ctx.db.get(attempt.intentId);
    if (!intent || intent.companyId !== ctx.companyId) return null;
    const plan = PLANS[attempt.plan as keyof typeof PLANS]?.name ?? attempt.plan;
    const check = intent.stage === "checking_card" && intent.cardCheckId ? await ctx.db.get(intent.cardCheckId) : null;
    const base = {
      intentId: attempt.intentId,
      plan: attempt.plan,
      planName: plan,
      startedAt: attempt.createdAt,
      note: attempt.note ?? null,
      url: null as string | null,
      /** The bank is asking the Owner to approve the card check: only they can, in the purchase itself. */
      approval: check?.status === "authenticating",
      /** Paid on the provider's own page: its dialog follows it from the review to the payment. */
      hosted: intent.hosted !== undefined,
    };
    if (attempt.state === "built") return { ...base, state: "built" as const, words: `${plan} is active.` };
    if (attempt.state === "resume") return { ...base, state: "resume" as const, words: attempt.note ?? `${plan} is active. Build your workspace when you're ready.` };
    if (attempt.state === "verified") return { ...base, state: "building" as const, words: `${plan} is active. We're preparing your workspace.` };
    if (attempt.state === "failed" || (intent.stage === "failed" && !intent.unconfirmed)) return { ...base, state: "failed" as const, words: intent.problem ?? attempt.note ?? "The payment didn't go through. Nothing was charged." };
    if (intent.stage === "card_needed") return { ...base, state: "card" as const, words: intent.problem ?? "Add a card to continue. Nothing has been charged.", url: intent.url ?? null };
    if (intent.stage === "payment_needed") return { ...base, state: "payment" as const, words: "Your payment needs one more step. Nothing changes until billing confirms it.", url: intent.hosted && !pageOffered(intent, Date.now()) ? null : (intent.url ?? null) };
    // A page that was used, with no paid invoice read back yet, is not "received".
    // A free trial with nothing due today: no payment to speak of (lib/billing/hosted.ts trialStartsHere).
    if (intent.hosted?.startsHere && intent.reconcile === undefined && !intent.unconfirmed && (intent.stage === "done" || (intent.stage === "submitting" && !(intent.attempts ?? 0)))) return { ...base, state: "checking" as const, words: `Starting your ${plan} trial. Nothing is due today.` };
    if (intent.stage === "done" && intent.hosted && intent.paidAt === undefined) return { ...base, state: "checking" as const, words: intent.reconcile !== undefined ? "Our team is checking this payment by hand. Please don't pay again." : "Checking your payment. You won't be charged twice." };
    // "Payment received" only on evidence: billing accepted the charge, or its record already shows the plan.
    if (intent.stage === "done") return { ...base, state: "confirming" as const, words: intent.preview && intent.preview.dueNowCents > 0 ? "Payment received. We're confirming your access." : "Billing accepted your plan. We're confirming your access." };
    if (intent.stage === "submitting" || intent.stage === "checking_card" || intent.unconfirmed) return { ...base, state: "checking" as const, words: intent.stage === "checking_card" ? "Checking your card. You aren't charged for this check." : "Checking your payment. You won't be charged twice." };
    return { ...base, state: "review" as const, words: `Review ${plan} before you confirm. Nothing has been charged.` };
  },
});

// ── After a verified payment ────────────────────────────────────────────────────────────────────────

/** Runs the one build a verified setup purchase asked for. A failure is recorded in its own transaction and tried again. */
export const runContinue = internalAction({
  args: { companyId: v.id("companies"), intentId: v.id("billingIntents") },
  handler: async (ctx, args): Promise<void> => {
    try {
      await ctx.runMutation(internal.setup.continueBuild, args);
    } catch (error) {
      const data = (error as { data?: { message?: unknown } }).data;
      await ctx.runMutation(internal.setup.continueFailed, { ...args, problem: data && typeof data.message === "string" ? data.message.slice(0, 200) : "" });
    }
  },
});

/** Builds, and marks the purchase built, in one transaction: a duplicate webhook or a second worker finds it done. */
export const continueBuild = internalMutation({
  args: { companyId: v.id("companies"), intentId: v.id("billingIntents") },
  handler: async (ctx, args) => {
    const setup = await setupOf(ctx, args.companyId);
    const attempt = setup?.attempt;
    if (!setup || !attempt || attempt.intentId !== args.intentId || attempt.state !== "verified") return null;
    const company = await ctx.db.get(args.companyId);
    const member = await ctx.db.get(attempt.memberId);
    const now = Date.now();
    const resume = (note: string) => ctx.db.patch(setup._id, { attempt: { ...attempt, state: "resume", note } });
    if (!company || company.suspendedAt !== undefined) return null;
    if (!member || member.companyId !== args.companyId || member.status !== "active" || roleOf(member.role) !== "owner") {
      await resume("Your plan is active. The person who bought it is no longer an Owner here, so an Owner needs to build the workspace.");
      return null;
    }
    // Read once more at the moment of building: the answers may have changed between the payment and now.
    if (setupInputsKey(setup, await factsOf(ctx, args.companyId), company.name) !== attempt.inputsKey) {
      await resume("Your plan is active. You changed your answers after choosing it, so nothing was built from the older ones. Check them, then build your workspace.");
      return null;
    }
    const result = await buildFor(accessFor(ctx, company, member), { via: "purchase" });
    const fresh = (await setupOf(ctx, args.companyId))!;
    await ctx.db.patch(fresh._id, { attempt: { ...attempt, state: "built", closedAt: now, note: undefined, ...(result.activationId ? { activationId: result.activationId } : {}) } });
    return result.activationId;
  },
});

const CONTINUE_RETRY_MS = [30_000, 5 * 60_000];

export const continueFailed = internalMutation({
  args: { companyId: v.id("companies"), intentId: v.id("billingIntents"), problem: v.string() },
  handler: async (ctx, args) => {
    const setup = await setupOf(ctx, args.companyId);
    const attempt = setup?.attempt;
    if (!setup || !attempt || attempt.intentId !== args.intentId || attempt.state !== "verified") return null;
    const tries = (attempt.tries ?? 0) + 1;
    if (tries < BUILD_TRIES) {
      await ctx.db.patch(setup._id, { attempt: { ...attempt, tries } });
      await ctx.scheduler.runAfter(CONTINUE_RETRY_MS[Math.min(tries - 1, CONTINUE_RETRY_MS.length - 1)], internal.setup.runContinue, { companyId: args.companyId, intentId: args.intentId });
      return null;
    }
    await ctx.db.patch(setup._id, { attempt: { ...attempt, tries, state: "resume", note: `Your plan is active and paid, but preparing your workspace didn't finish${args.problem ? ` (${args.problem.replace(/\.$/, "")})` : ""}. Retry setup: there's nothing more to pay.` } });
    await recordEvent(ctx, { companyId: args.companyId, type: "setup.build_after_payment_failed", actor: { kind: "system" }, subject: { table: "billingIntents", id: args.intentId }, data: { tries } });
    return null;
  },
});

/**
 * Every few minutes: setup purchases that billing hasn't confirmed here yet (a webhook that never came, a closed tab) are
 * asked about again, and a verified one whose worker vanished is picked up. It only reads billing and never charges.
 */
export const sweepAttempts = internalMutation({
  // A paid company that is suspended stays "verified" while it is, so those are read to the end, a page at a time.
  args: { cursor: v.optional(v.string()) },
  handler: async (ctx, args): Promise<{ asked: number; resumed: number }> => {
    const now = Date.now();
    let asked = 0;
    const open =
      args.cursor !== undefined
        ? []
        : await ctx.db
            .query("companySetups")
            .withIndex("by_attempt_state", (q) => q.eq("attempt.state", "open").gte("attempt.createdAt", now - 7 * ATTEMPT_MS))
            .order("desc")
            .take(100);
    for (const setup of open) {
      const intent = await ctx.db.get(setup.attempt!.intentId);
      if (!intent) continue;
      // A review nobody confirmed ends by itself: nothing was sent, so nothing can come of it.
      if ((NOT_SENT as readonly string[]).includes(intent.stage)) {
        if (now - intent.updatedAt > 60 * 60_000) await ctx.db.patch(setup._id, { attempt: { ...setup.attempt!, state: "canceled", closedAt: now, note: "The price you were reviewing expired. Start again to see the current one." } });
        continue;
      }
      // Often in the first hour, then about once an hour: a payment page can be finished long after it was opened.
      const age = now - setup.attempt!.createdAt;
      if (age > 60 * 60_000 && age % (60 * 60_000) > 5 * 60_000) continue;
      await ctx.scheduler.runAfter(0, internal.billing.syncCompany, { companyId: setup.companyId });
      asked += 1;
    }
    const verified = await ctx.db
      .query("companySetups")
      .withIndex("by_attempt_state", (q) => q.eq("attempt.state", "verified"))
      .paginate({ cursor: args.cursor ?? null, numItems: 50 });
    if (!verified.isDone) await ctx.scheduler.runAfter(0, internal.setup.sweepAttempts, { cursor: verified.continueCursor });
    let resumed = 0;
    for (const setup of verified.page) {
      if (now - (setup.attempt!.verifiedAt ?? now) < 10 * 60_000) continue;
      if ((await ctx.db.get(setup.companyId))?.suspendedAt !== undefined) continue;
      await ctx.scheduler.runAfter(0, internal.setup.runContinue, { companyId: setup.companyId, intentId: setup.attempt!.intentId });
      resumed += 1;
    }
    return { asked, resumed };
  },
});
