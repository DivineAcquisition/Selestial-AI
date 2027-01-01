/**
 * Whether a new company's setup really led somewhere (docs/operations/02-incidents.md, setup_health). None of these
 * crash a page, so no screen reports them: they are read from the records setup itself keeps.
 *
 *   setup_build_failed     the plan started, and preparing the workspace stopped after its tries, or never ran
 *   setup_access_missing   billing accepted the plan, and the company still doesn't have it
 *   setup_no_result        the workspace was built an hour ago, everything finished, and there is nothing to open
 *   setup_draft_failed     a draft setup prepares (services, booking, ...) failed after its tries, or lost its worker
 *   published_form_broken  a booking page is published and its public address can't open it
 *
 * What is left out on purpose: an Owner who stopped or left, work waiting for an answer, a connection or an approval, a
 * plan that doesn't include the work, a payment page still open, and a purchase already with staff (plan_payments).
 *
 * It only reads. Setup's own sweeps do the retrying (setup.sweepAttempts, configure.sweep, activation.sweep), with their
 * own keys and limits; each finding here is past the time those sweeps need.
 */
import type { Doc } from "../../_generated/dataModel";
import type { QueryCtx } from "../../_generated/server";
import { BLOCKED_STATES } from "../activation/schema";
import { isUseful } from "../activation/outputs";
import { accountFor, billingState, verifiedPlan } from "../billing/access";
import { isFullPlan } from "../billing/catalog";
import { BUILD_TRIES } from "../setup/attempt";
import type { Detector, Finding, Related } from "./detectors";

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

/** setup.sweepAttempts asks billing again and picks up a lost build every few minutes, from ten minutes on. */
const CONTINUE_LATE = 30 * MINUTE;
/** configure.sweep runs lost drafts again five minutes after they were due. */
const DRAFT_LATE = 30 * MINUTE;
/** Nothing setup prepares takes this long. */
const RESULT_LATE = HOUR;
/** A setup is looked at for this long after it starts. */
const FOLLOW = 30 * DAY;
const FAILED_WINDOW = 7 * DAY;
const SETUPS = 200;

const ref = (table: string, id: string): Related => ({ table, id });
const open = (company: Doc<"companies"> | null): company is Doc<"companies"> => company !== null && company.closingAt === undefined && company.deletedAt === undefined && company.suspendedAt === undefined;
const DIAGNOSE = "Read this company's setup diagnosis (setupStatus.diagnose; needs the right to open its workspace).";
const DRAFT_WORDS: Record<string, string> = { services: "service drafts", booking: "booking form", agreements: "agreement drafts", standards: "quality standards" };

/** A build the plan should have started: out of tries, or verified and never run. */
function buildFinding(setup: Doc<"companySetups">, company: Doc<"companies">, source: Related, now: number): Finding | null {
  const attempt = setup.attempt;
  if (!attempt || (setup.build && setup.build.requestedAt >= attempt.createdAt)) return null;
  const tries = attempt.tries ?? 0;
  const exhausted = attempt.state === "resume" && tries >= BUILD_TRIES;
  const lost = attempt.state === "verified" && (attempt.verifiedAt ?? attempt.createdAt) < now - CONTINUE_LATE;
  if (!exhausted && !lost) return null;
  return {
    key: `setup_build_failed:${company._id}`,
    kind: "setup_build_failed",
    area: "agents",
    companyId: company._id,
    severity: "high",
    state: "needs_staff",
    title: "The plan started and the workspace wasn't prepared",
    impact: exhausted ? `Preparing it stopped after ${tries} tries. The plan is active and the answers are saved. The Owner is asked to press “Retry setup”; there is nothing more to pay.` : "The plan is confirmed and its build has not run. The answers are saved.",
    nextAction: `${DIAGNOSE} Find the error in the backend logs for setup:continueBuild, fix the cause, then ask the Owner to press Build. Never start a second purchase.`,
    diagnostics: `last step: plan verified${attempt.verifiedAt ? ` ${new Date(attempt.verifiedAt).toISOString()}` : ""}; purchase ${attempt.intentId}; state ${attempt.state}; ${tries} tries`,
    source,
    since: attempt.verifiedAt ?? attempt.createdAt,
    attempts: tries,
  };
}

/** Billing's side says yes and the company's access says no. */
async function accessFinding(ctx: QueryCtx, setup: Doc<"companySetups">, company: Doc<"companies">, source: Related, now: number): Promise<Finding | null> {
  const found = (since: number, detail: string): Finding => ({
    key: `setup_access_missing:${company._id}`,
    kind: "setup_access_missing",
    area: "billing",
    companyId: company._id,
    provider: "autumn",
    severity: "high",
    state: "needs_staff",
    title: "Billing confirmed the plan and the company doesn't have it",
    impact: "The Owner started a plan or trial and setup is still waiting for it, so nothing is being prepared. Their answers are saved.",
    nextAction: "Compare Autumn's record for this company with its billing page, then refresh billing there: that only reads. Never grant a plan by hand, and never ask the Owner to buy again.",
    diagnostics: detail,
    source,
    since,
    attempts: 0,
  });
  const attempt = setup.attempt;
  if (attempt?.state === "open") {
    const intent = await ctx.db.get(attempt.intentId);
    // On a payment page, "done" alone proves nothing until its order is fulfilled; those reads end in plan_payments.
    const accepted = intent !== null && intent.stage === "done" && intent.reconcile === undefined && (!intent.hosted || intent.fulfilledAt !== undefined);
    if (accepted && intent.updatedAt < now - CONTINUE_LATE) return found(intent.updatedAt, `purchase ${intent._id} accepted ${new Date(intent.updatedAt).toISOString()}; plan bought ${attempt.plan}; plan on the company ${verifiedPlan(company) ?? "none"}${intent.trialDays !== undefined ? "; free trial" : ""}`);
  }
  const billing = billingState();
  if (!billing.connected) return null;
  const account = await accountFor(ctx, company._id, billing.env);
  if (account?.plan && account.plan !== verifiedPlan(company)) return found(account.syncedAt, `billing record ${account.plan}, read ${new Date(account.syncedAt).toISOString()}; plan on the company ${verifiedPlan(company) ?? "none"}${account.subscription.trialEndsAt ? "; free trial" : ""}`);
  return null;
}

/** Built, everything settled, and not one thing to open. */
async function resultFinding(ctx: QueryCtx, setup: Doc<"companySetups">, company: Doc<"companies">, source: Related, now: number): Promise<Finding | null> {
  const build = setup.build;
  // Reached once is reached: a draft the Owner deleted later is theirs to make again, not a failure.
  if (!build || setup.milestones.firstUsableAt !== undefined || build.updatedAt > now - RESULT_LATE || !verifiedPlan(company)) return null;
  const drafts = (await ctx.db.query("configOutputs").withIndex("by_company_kind", (q) => q.eq("companyId", company._id)).take(20)).filter((row) => (build.configure as string[]).includes(row.kind));
  const tasks = build.activationId ? await ctx.db.query("activationTasks").withIndex("by_activation", (q) => q.eq("activationId", build.activationId!)).take(40) : [];
  // Still going, waiting on the Owner, or already reported as failed: each has its own place.
  if (drafts.some((row) => row.state !== "done") || drafts.some((row) => row.records.length)) return null;
  if (tasks.some((row) => row.state === "queued" || row.state === "working" || row.state === "failed" || BLOCKED_STATES.includes(row.state) || row.outputs.some(isUseful))) return null;
  // Checks that ran and found nothing to do are a thin first result, worth a look but nobody's emergency.
  const ran = tasks.some((row) => row.state === "completed" || row.state === "ready_for_review");
  // Everything left out by the plan or set aside by the Owner is a choice, not a failure.
  if (tasks.length && !ran) return null;
  return {
    key: `setup_no_result:${company._id}`,
    kind: "setup_no_result",
    area: "agents",
    companyId: company._id,
    severity: ran ? "medium" : "high",
    state: ran ? "investigating" : "needs_staff",
    title: "Setup finished and left nothing to open",
    impact: ran ? "The first work ran and found nothing to prepare, so the Owner has no draft, record or decision to look at." : "The workspace was built and no work was made for it. The Owner sees setup as done with nothing in it.",
    nextAction: `${DIAGNOSE} If chosen work is missing, run activation:repairMissingWork for the company as a dry run and review it first.`,
    diagnostics: `built ${new Date(build.requestedAt).toISOString()}; outcome ${build.outcome}; ${tasks.length} tasks; ${drafts.length} drafts asked for`,
    source,
    since: build.updatedAt,
    attempts: 0,
  };
}

async function draftFinding(ctx: QueryCtx, row: Doc<"configOutputs">, source: Related, now: number): Promise<Finding | null> {
  const failed = row.state === "failed" && row.updatedAt > now - FAILED_WINDOW;
  const lost = (row.state === "queued" || row.state === "working") && row.nextRunAt !== undefined && row.nextRunAt < now - DRAFT_LATE;
  if (!failed && !lost) return null;
  const setup = await ctx.db.query("companySetups").withIndex("by_company", (q) => q.eq("companyId", row.companyId)).first();
  const nothingYet = setup?.milestones.firstUsableAt === undefined;
  const what = DRAFT_WORDS[row.kind] ?? row.kind;
  return {
    key: `setup_draft_failed:${row.companyId}`,
    kind: "setup_draft_failed",
    area: "agents",
    companyId: row.companyId,
    severity: nothingYet ? "high" : "medium",
    state: "needs_staff",
    title: `The ${what} couldn't be prepared`,
    impact: `${failed ? `Preparing it stopped after ${row.attempts} tries, and the Owner was told.` : "It was due and has not run."} ${nothingYet ? "They have nothing to open yet." : "Their other drafts are unaffected."}`,
    nextAction: `${DIAGNOSE} Read the last error, fix the cause, and have the Owner press “Try again” in setup.`,
    diagnostics: `${row.kind} ${row.state}, ${row.attempts} tries${row.lastError ? `; last error: ${row.lastError.slice(0, 200)}` : ""}`,
    source,
    since: failed ? row.updatedAt : row.nextRunAt!,
    attempts: row.attempts,
    plural: (n) => ({ title: `${n} setup drafts couldn't be prepared`, impact: nothingYet ? "The Owner has nothing to open yet." : "The Owner's other drafts are unaffected." }),
  };
}

/** A published page is served from its settings' address and its frozen version (convex/bookingPublic.ts published). */
async function pageFinding(ctx: QueryCtx, page: Doc<"bookingExperiences">, company: Doc<"companies">, source: Related): Promise<Finding | null> {
  // A plan that doesn't open public booking closes the page on purpose.
  if (page.status !== "published" || !isFullPlan(verifiedPlan(company))) return null;
  const settings = await ctx.db.query("bookingSettings").withIndex("by_company", (q) => q.eq("companyId", company._id)).first();
  const why: string[] = [];
  if (!settings?.handle) why.push("the company has no public address");
  else if ((await ctx.db.query("bookingSettings").withIndex("by_handle", (q) => q.eq("handle", settings.handle)).take(2)).length > 1) why.push("two companies share the public address");
  if ((await ctx.db.query("bookingExperiences").withIndex("by_company_slug", (q) => q.eq("companyId", company._id).eq("slug", page.slug)).take(2)).length > 1) why.push("two pages share the address");
  const version =
    page.publishedVersion === undefined
      ? null
      : await ctx.db.query("bookingExperienceVersions").withIndex("by_company_experience_version", (q) => q.eq("companyId", company._id).eq("experienceId", page._id).eq("version", page.publishedVersion!)).first();
  if (!version) why.push("its published version is missing");
  if (!why.length) return null;
  return {
    key: `published_form_broken:${page._id}`,
    kind: "published_form_broken",
    area: "platform",
    companyId: company._id,
    severity: "high",
    state: "needs_staff",
    title: "A published booking page doesn't open",
    impact: "The Owner sees it as live, and customers who follow its link can't book.",
    nextAction: "Open the page's address, find what is missing, and have the Owner publish it again once the cause is fixed.",
    diagnostics: `page ${page._id}: ${why.join("; ")}`,
    source,
    since: page.publishedAt ?? page.updatedAt,
    attempts: 0,
  };
}

export const setupHealth: Detector = {
  check: "setup_health",
  everyMinutes: 10,
  async scan(ctx, now) {
    const out: Related[] = [];
    for (const state of ["open", "verified", "resume"] as const) {
      const rows = await ctx.db.query("companySetups").withIndex("by_attempt_state", (q) => q.eq("attempt.state", state).gte("attempt.createdAt", now - FOLLOW)).order("desc").take(100);
      out.push(...rows.map((row) => ref("companySetups", row._id)));
    }
    const recent = await ctx.db.query("companySetups").withIndex("by_started", (q) => q.gte("milestones.startedAt", now - FOLLOW)).order("desc").take(SETUPS);
    for (const setup of recent) {
      out.push(ref("companySetups", setup._id));
      if (setup.milestones.firstPublishedAt === undefined && setup.build === undefined) continue;
      const pages = await ctx.db.query("bookingExperiences").withIndex("by_company_status", (q) => q.eq("companyId", setup.companyId).eq("status", "published")).take(10);
      out.push(...pages.map((page) => ref("bookingExperiences", page._id)));
    }
    const failed = await ctx.db.query("configOutputs").withIndex("by_state_next", (q) => q.eq("state", "failed")).order("desc").take(100);
    out.push(...failed.map((row) => ref("configOutputs", row._id)));
    for (const state of ["queued", "working"] as const) {
      const late = await ctx.db.query("configOutputs").withIndex("by_state_next", (q) => q.eq("state", state).lt("nextRunAt", now - DRAFT_LATE)).take(50);
      out.push(...late.map((row) => ref("configOutputs", row._id)));
    }
    return out;
  },
  async evaluate(ctx, source, now) {
    if (source.table === "companySetups") {
      const id = ctx.db.normalizeId("companySetups", source.id);
      const setup = id ? await ctx.db.get(id) : null;
      const company = setup ? await ctx.db.get(setup.companyId) : null;
      if (!setup || !open(company)) return null;
      return buildFinding(setup, company, source, now) ?? (await accessFinding(ctx, setup, company, source, now)) ?? (await resultFinding(ctx, setup, company, source, now));
    }
    if (source.table === "configOutputs") {
      const id = ctx.db.normalizeId("configOutputs", source.id);
      const row = id ? await ctx.db.get(id) : null;
      return row && open(await ctx.db.get(row.companyId)) ? draftFinding(ctx, row, source, now) : null;
    }
    if (source.table === "bookingExperiences") {
      const id = ctx.db.normalizeId("bookingExperiences", source.id);
      const page = id ? await ctx.db.get(id) : null;
      const company = page ? await ctx.db.get(page.companyId) : null;
      return page && open(company) ? pageFinding(ctx, page, company, source) : null;
    }
    return null;
  },
};
