/**
 * Dispatch's first workflow (brief, section 11): take a job that needs a cleaner to an accepted
 * assignment, and hand it to a person with the open question when that cannot be done.
 *
 * Every step is code. Read the record, filter and rank, check the permission, then propose, offer or
 * escalate. No model is called and no number is guessed. `coverJob` can run any number of times for
 * the same job: it looks at where the job is now and does only what is still missing, so a job never
 * gets two tasks, two proposals or two offers from it. It never throws for an ordinary state, because
 * it runs inside the mutation that changed the job.
 */
import { markJob } from "../recurring/project";
import { briefScope } from "../booking/summary";
import type { Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../_generated/server";
import { countSends, runsAbout, sendsLeft, workingOn } from "../../agents/runtime/unfinished";
import { runForVisitInRange } from "../../agents/triggers/events";
import { requestApproval } from "../approvalQueue";
import { atSiteClock, hoursWarning, weekMinutes } from "../commercial/facilities";
import { authorityFor, UNFINISHED } from "../authority";
import { agentMayAct, planEnded } from "../billing/access";
import { recordEvent, type Actor } from "../events";
import { liveTaskByKey, openTask, setTaskState } from "../taskState";
import { coverOwnedBy } from "../workflows/ownership";
import { jobCoverageRequests, settleCoverage } from "./coverage";
import { askLimit, attemptsLeft, careUpdateDraft, careUpdateKey, coverAttempts, exhaustedWords, inCoverWindow, outcomeWords, respondByFor, ruleForRequest, workflowHeld, workflowsOn, type PinnedRule } from "./coverRule";
import { OPEN_RUNS } from "../workflows/custom/schema";
import { nextRole, requiredCrew, staffing } from "./crew";
import { DISPATCH_RULES, isStaffingGap, rankCleaners, type Candidate, type Excluded } from "./eligibility";
import { jobAssignments, jobFacts, jobHistory, readyCleanerFacts } from "./facts";
import { inOrder } from "./rankingFacts";
import { handOff } from "./handoffs";
import { carryOutQuestion, carryOutReminder } from "./live";
import { exactWindow, lateCover, offerProblem, placeOffer, takesOffers, type OfferKind } from "./offers";
import { money, payFor } from "./pay";
import { crewPayOf, dispatchPolicy } from "./policy";
import { forVisit } from "./residential";
import { dispatchSettings, opensAt, type DispatchSettings } from "./settings";
import { greetingName, knownFirstName } from "../greeting";
import { agentSender } from "../messaging/sender";

export const DISPATCH: Actor = { kind: "agent", agent: "dispatch" };
const SYSTEM: Actor = { kind: "system" };
const MINUTE = 60 * 1000;
const DAY = 24 * 60 * MINUTE;

export const REQUEST_ACCEPTANCE = "dispatch.request_acceptance";
export const REASSIGN = "dispatch.reassign_confirmed_visit";
export const SEND_REPLACEMENT = "dispatch.send_replacement_offer";
export const RUN_BACKUP = "dispatch.run_backup_coverage";
export const BROADCAST = "dispatch.broadcast_offer";
export const URGENT_HIRE = "dispatch.request_urgent_hire";

export type CoverState =
  | "gone"
  /** Imported by a migration and not released yet: Dispatch leaves it alone until the owner releases it. */
  | "held"
  /** The company's plan doesn't include Dispatch (or there is none): nothing is offered to anyone. */
  | "paused"
  | "closed"
  | "covered"
  | "underway"
  | "offer_out"
  | "with_person"
  | "awaiting_decision"
  | "too_late"
  | "too_early"
  | "paused"
  | "off"
  | "no_candidate"
  | "proposed"
  | "offered";

export const coverKey = (jobId: Id<"jobs">) => `dispatch.cover:${jobId}`;

/** A time on the company's clock, in words: Tue, Mar 2, 10:00 AM. */
export function whenWords(at: number, timezone: string): string {
  return new Intl.DateTimeFormat("en-US", { timeZone: timezone, weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }).format(new Date(at));
}

const WITH_YOU = "You are handling this visit yourself and it has no cleaner yet. Offer it to a cleaner, or hand it back to Dispatch.";

/** Every time Dispatch set out to cover a visit, oldest first. */
export async function coverTasks(ctx: QueryCtx | MutationCtx, job: Doc<"jobs">): Promise<Doc<"tasks">[]> {
  return ctx.db
    .query("tasks")
    .withIndex("by_company_key", (q) => q.eq("companyId", job.companyId).eq("key", coverKey(job._id)))
    .take(20);
}

/** Every approval Dispatch has raised for this job, across the cover tasks it has had. */
export async function jobApprovals(ctx: QueryCtx | MutationCtx, job: Doc<"jobs">, known?: Doc<"tasks">[]): Promise<Doc<"approvals">[]> {
  const tasks = known ?? (await coverTasks(ctx, job));
  const out: Doc<"approvals">[] = [];
  for (const task of tasks) {
    out.push(
      ...(await ctx.db
        .query("approvals")
        .withIndex("by_company_task", (q) => q.eq("companyId", job.companyId).eq("taskId", task._id))
        .take(100)),
    );
  }
  return out;
}

function skippedCleaners(approvals: Doc<"approvals">[]): Id<"cleaners">[] {
  const out: Id<"cleaners">[] = [];
  for (const row of approvals) if (row.status === "skipped" && row.proposal?.kind === "offer_assignment") out.push(row.proposal.cleanerId);
  return out;
}

/**
 * Who Dispatch could ask for this job right now, best first, and who it cannot ask with the reason. `ordered: false`
 * for a caller that needs only who qualifies: the weighted order reads each candidate's records, which a whole day of
 * visits in one query has no room for.
 */
export async function candidatesFor(ctx: QueryCtx | MutationCtx, company: Doc<"companies">, job: Doc<"jobs">, { ordered = true }: { ordered?: boolean } = {}) {
  const assignments = await jobAssignments(ctx, job);
  // A cleaner a person agreed not to send to this visit (job.avoidCleanerIds) is passed over like one a person skipped.
  const history = await jobHistory(ctx, job, assignments, [...skippedCleaners(await jobApprovals(ctx, job)), ...(job.avoidCleanerIds ?? [])]);
  const { cleaners, facts } = await readyCleanerFacts(ctx, job, history);
  const jobView = await jobFacts(ctx, company, job);
  const ranked = rankCleaners(facts, jobView, DISPATCH_RULES);
  return { ...ranked, candidates: ordered ? await inOrder(ctx, company, job, ranked.candidates, jobView) : ranked.candidates, cleaners, assignments, history };
}

/**
 * The same answer for a person looking at a job that already has someone on it: a cleaner who accepted
 * this job, or holds an open offer for it, is not someone to ask for its remaining places. They are
 * listed with the others who cannot be asked, and the reason says which it is.
 */
export function withoutCrew<C extends { cleanerId: string; name: string }, E extends { cleanerId: string; name: string; code: string; reason: string }>(found: { candidates: C[]; excluded: E[]; assignments: Doc<"assignments">[] }) {
  const held = new Map<string, "accepted" | "offered">();
  for (const row of found.assignments) if (row.status === "accepted" || (row.status === "offered" && !held.has(row.cleanerId))) held.set(row.cleanerId, row.status);
  const onJob = found.candidates.filter((row) => held.has(row.cleanerId));
  return {
    candidates: found.candidates.filter((row) => !held.has(row.cleanerId)),
    excluded: [
      ...onJob.map((row) => ({ cleanerId: row.cleanerId, name: row.name, code: held.get(row.cleanerId) === "accepted" ? "on_this_job" : "offer_out", reason: held.get(row.cleanerId) === "accepted" ? "has already accepted this visit" : "already has an open offer for this visit" })),
      ...found.excluded.map((row) => ({ cleanerId: row.cleanerId, name: row.name, code: row.code as string, reason: row.reason })),
    ],
  };
}

/**
 * Which permission covers finding a cleaner now. Each is the Owner's to set on its own: a first offer,
 * the next cleaner after a no or no answer, cover for a place whose cleaner dropped out or did not
 * arrive, and replacing a cleaner a person took off a confirmed visit.
 */
export function coverAction(assignments: Doc<"assignments">[], backup = false): string {
  if (backup) return RUN_BACKUP;
  const hadAccepted = assignments.some((row) => row.status === "cancelled" && row.endCause === "released" && row.respondedAt !== undefined);
  if (hadAccepted) return REASSIGN;
  const hadNo = assignments.some((row) => row.status === "declined" || row.status === "expired" || (row.status === "cancelled" && row.endCause === "undelivered"));
  return hadNo ? SEND_REPLACEMENT : REQUEST_ACCEPTANCE;
}

const ACTION_WORDS: Record<string, string> = {
  [REQUEST_ACCEPTANCE]: "request acceptance",
  [REASSIGN]: "reassign a confirmed visit",
  [SEND_REPLACEMENT]: "offer a visit to the next cleaner",
  [RUN_BACKUP]: "find cover for a visit",
};

function offerKindFor(action: string): OfferKind {
  return action === REQUEST_ACCEPTANCE ? "initial" : action === RUN_BACKUP ? "backup" : "replacement";
}

/** The permission that applies to this job as it stands, reading whether a place is waiting for cover. */
export async function currentCoverAction(ctx: QueryCtx | MutationCtx, job: Doc<"jobs">, assignments: Doc<"assignments">[]): Promise<string> {
  const company = await ctx.db.get(job.companyId);
  const requests = await jobCoverageRequests(ctx, job);
  return coverAction(assignments, (company ? coverNow(company, job, requests) : requests.filter(isOpenRequest)).length > 0);
}

/** Dispatch's escalation of a visit's problem to a person (lib/dispatch/tools.ts escalate_dispatch_issue). */
export const issueKey = (jobId: Id<"jobs">) => `dispatch.issue:${jobId}`;

/**
 * Why this check still leaves the visit to Dispatch's own work, in words, or null when it is this check's to finish
 * (agents/runtime/unfinished.ts): no run is on it, and Dispatch asked no person to decide about it. A run is about the
 * visit, or about an assignment on it.
 */
async function leftToRun(ctx: MutationCtx, company: Doc<"companies">, job: Doc<"jobs">, assignments: Doc<"assignments">[], now: number): Promise<string | null> {
  const runs = await runsAbout(ctx, job.companyId, "dispatch", [`jobs:${job._id}`, ...assignments.map((row) => `assignments:${row._id}`)]);
  const run = workingOn(runs, now);
  if (run) return run.status === "waiting_approval" ? "Dispatch has a suggestion for this visit. It waits for your decision in Approvals." : run.status === "waiting_reply" ? "Dispatch asked another agent about this visit, and goes on when it answers." : "Dispatch is working on this visit now.";
  if (await liveTaskByKey(ctx, job.companyId, issueKey(job._id))) return "Dispatch asked you to decide about a problem with this visit. It asks no other cleaner until that is settled.";
  // Booked before it was near enough to look at: its run starts now, while it still needs someone.
  if (!runs.length && (await runForVisitInRange(ctx, company, job))) return "Dispatch is working on this visit now.";
  return null;
}

const isOpenRequest = (row: Doc<"coverageRequests">) => row.status === "open" || row.status === "unresolved";

/**
 * The lost places Dispatch is covering now. A place lost outside the owner's callout window (the rule it was lost
 * under, convex/lib/dispatch/coverRule.ts) is offered like any open visit instead, so it is not among them.
 */
export function coverNow(company: Pick<Doc<"companies">, "workflows">, job: Pick<Doc<"jobs">, "startsAt">, requests: Doc<"coverageRequests">[]): Doc<"coverageRequests">[] {
  return requests.filter((row) => isOpenRequest(row) && inCoverWindow(ruleForRequest(company, row), row.openedAt, job.startsAt));
}

/**
 * Once a lost place is filled and the visit has every cleaner it needs, Care prepares the customer's update, once,
 * for a person to review. Only for a place lost under a rule that asks for it. Nothing is sent from here: the
 * update waits in Care's queue with the exact words, and a person sends it or decides not to.
 */
async function prepareCareUpdates(ctx: MutationCtx, company: Doc<"companies">, job: Doc<"jobs">, assignments: Doc<"assignments">[]) {
  for (const request of await jobCoverageRequests(ctx, job)) {
    if (request.status !== "filled" || request.careUpdateAt !== undefined || !request.filledByAssignmentId) continue;
    const rule = ruleForRequest(company, request);
    if (!rule?.careUpdate || !inCoverWindow(rule, request.openedAt, job.startsAt)) continue;
    const filledBy = assignments.find((row) => row._id === request.filledByAssignmentId && row.status === "accepted");
    if (!filledBy) continue;
    const [customer, cleaner] = await Promise.all([ctx.db.get(job.customerId), ctx.db.get(filledBy.cleanerId)]);
    const site = await atSiteClock(ctx, company, job);
    const draft = careUpdateDraft({
      customerFirstName: greetingName(customer?.name),
      when: `${whenWords(job.startsAt, site.timezone)}${site.zone ? ` ${site.zone}` : ""}`,
      cleanerFirstName: knownFirstName(cleaner?.name),
      companyName: await agentSender(ctx, company),
    });
    await handOff(ctx, {
      companyId: job.companyId,
      to: "customer_care",
      key: careUpdateKey(request._id),
      title: `Tell ${customer?.name ?? "the customer"} their visit is covered`.slice(0, 200),
      question: `${cleaner?.name ?? "A cleaner"} accepted the visit on ${whenWords(job.startsAt, company.timezone)} after the cleaner who had it dropped out. The time is unchanged. Care's draft for ${customer?.name ?? "the customer"}: "${draft}" Review it, then send it from Inbox, or decide not to.`,
      trigger: "A cleaner accepted a visit whose cleaner had dropped out, and the visit is fully staffed again.",
      completionCondition: "The customer has been told, or a person decided not to",
      escalation: "Nothing is sent to the customer until a person sends it.",
      dueAt: job.startsAt,
      about: { table: "jobs", id: job._id },
      actor: DISPATCH,
    });
    await ctx.db.patch(request._id, { careUpdateAt: Date.now() });
    await recordEvent(ctx, { companyId: job.companyId, type: "dispatch.care_update_prepared", actor: DISPATCH, subject: { table: "coverageRequests", id: request._id }, data: { jobId: job._id, assignmentId: filledBy._id, ruleRevision: rule.revision } });
  }
}

function taskDeadline(job: Doc<"jobs">, settings: DispatchSettings, now: number): number {
  const latest = job.startsAt - settings.offerWindowMinutes * MINUTE;
  return latest > now ? latest : job.startsAt;
}

async function closePending(ctx: MutationCtx, approvals: Doc<"approvals">[], cause: string, note: string) {
  for (const approval of approvals) {
    if (approval.status !== "pending") continue;
    await ctx.db.patch(approval._id, { status: "expired", note });
    await recordEvent(ctx, { companyId: approval.companyId, type: "approval.expired", actor: SYSTEM, subject: { table: "approvals", id: approval._id }, data: { action: approval.action, cause } });
  }
}

/** The one task that carries a job's coverage. Opened the first time the job needs a cleaner. */
export async function ensureCoverTask(ctx: MutationCtx, company: Doc<"companies">, job: Doc<"jobs">): Promise<Doc<"tasks">> {
  const customer = await ctx.db.get(job.customerId);
  const title = `Cover the ${job.serviceType} visit for ${customer?.name ?? "a customer"} on ${whenWords(job.startsAt, company.timezone)}`.slice(0, 200);
  const existing = await liveTaskByKey(ctx, job.companyId, coverKey(job._id));
  if (existing) {
    if (existing.title !== title) await ctx.db.patch(existing._id, { title });
    return { ...existing, title };
  }
  const taskId = await openTask(ctx, {
    companyId: job.companyId,
    agent: "dispatch",
    title,
    nextAction: "Find a cleaner for this visit",
    dueAt: taskDeadline(job, dispatchSettings(company), Date.now()),
    completionCondition: requiredCrew(job) === 1 ? "A cleaner accepted the visit" : `All ${requiredCrew(job)} cleaners accepted the visit`,
    about: { table: "jobs", id: job._id },
    key: coverKey(job._id),
    actor: DISPATCH,
  });
  return (await ctx.db.get(taskId))!;
}

/** Recruiter hears about a gap once per area and day, with a job to trace it to. */
async function ensureGapTask(ctx: MutationCtx, company: Doc<"companies">, job: Doc<"jobs">, postalCode: string) {
  const day = new Intl.DateTimeFormat("en-US", { timeZone: company.timezone, weekday: "short", month: "short", day: "numeric" }).format(new Date(job.startsAt));
  const key = `recruiter.staffing_gap:${postalCode || "unknown"}:${day}`;
  if (await liveTaskByKey(ctx, job.companyId, key)) return;
  await openTask(ctx, {
    companyId: job.companyId,
    agent: "recruiter",
    title: `Staffing gap: no cleaner could take a visit in ${postalCode || "an unknown area"} on ${day}`,
    nextAction: "Review who could cover this area and day, and recruit for it if nobody can",
    dueAt: job.startsAt,
    completionCondition: "A ready cleaner can cover this area and day",
    about: { table: "jobs", id: job._id },
    key,
    actor: DISPATCH,
  });
}

function noCandidateWords(excluded: Excluded[]): string {
  if (excluded.length === 0) return "No cleaner is marked ready for work, so nobody can be asked to take this visit. Decide how to cover it.";
  const shown = excluded.slice(0, 6).map((entry) => `${entry.name} ${entry.reason}`);
  const more = excluded.length > shown.length ? ` And ${excluded.length - shown.length} more.` : "";
  return `No cleaner can be asked to take this visit. ${shown.join("; ")}.${more} Decide how to cover it.`;
}

function fitWords(candidate: Candidate, others: number): string {
  const reasons = candidate.reasons;
  const list = reasons.length > 1 ? `${reasons.slice(0, -1).join(", ")} and ${reasons[reasons.length - 1]}` : reasons[0];
  const rest = others === 0 ? "Nobody else is eligible." : `${others} other ${others === 1 ? "cleaner is" : "cleaners are"} also eligible.`;
  // Ordered by the Owner's weights, the proposal says what they came out on.
  const weighed = candidate.rank && others > 0 ? ` First by your weights, among cleaners alike in who knows this customer: ${candidate.rank.parts.map((part) => part.words.charAt(0).toLowerCase() + part.words.slice(1)).join("; ")}.` : "";
  return `${candidate.name} ${list}. ${rest}${weighed}`;
}

/** What a person might hold against this offer, from the same facts that ranked the cleaner: offered first when they skip it. */
export function offerDoubts(candidate: Candidate, next: Candidate | undefined): { code: string; label: string }[] {
  const doubts: { code: string; label: string }[] = [];
  if (next) doubts.push({ code: "ask_next", label: `Ask ${next.name} first instead` });
  if (candidate.otherVisitsThatDay > 0) doubts.push({ code: "busy_day", label: `${candidate.name} already has ${candidate.otherVisitsThatDay} other ${candidate.otherVisitsThatDay === 1 ? "visit" : "visits"} that day` });
  if (candidate.priorVisitsForCustomer === 0 && !candidate.preferred) doubts.push({ code: "new_to_customer", label: `${candidate.name} hasn't cleaned for this customer before` });
  return doubts;
}

/** What was tried for a place that lost its cleaner, what is left, and when a person has to have decided. */
function unresolvedWords(job: Doc<"jobs">, assignments: Doc<"assignments">[], excluded: Excluded[], timezone: string): string {
  const asked = assignments.filter((row) => row.status === "declined" || row.status === "expired" || (row.status === "cancelled" && row.endCause === "undelivered")).length;
  const tried = asked === 0 ? "No other cleaner could be asked." : `${asked} ${asked === 1 ? "cleaner was" : "cleaners were"} asked and none accepted.`;
  const why = excluded.slice(0, 4).map((entry) => `${entry.name} ${entry.reason}`).join("; ");
  return `${tried}${why ? ` ${why}.` : ""} What is left: offer it yourself to a cleaner Dispatch may not ask, move the visit, or ask Recruiter for an urgent hire. Decide by ${whenWords(Math.max(job.startsAt, Date.now()), timezone)}.`;
}

/**
 * Looks at one job and does whatever is still missing to fill every place on it. Safe to run again at
 * any time. A job with two places is covered only when two cleaners have accepted: one acceptance leaves
 * it partially staffed and the work goes on.
 */
export async function coverJob(ctx: MutationCtx, jobId: Id<"jobs">): Promise<CoverState> {
  await markJob(ctx, jobId);
  const job = await ctx.db.get(jobId);
  if (!job) return "gone";
  const own = await ctx.db.get(job.companyId);
  if (!own) return "gone";
  if (job.migration?.held) return "held";
  const company = await forVisit(ctx, own, job);
  const settings = dispatchSettings(company);
  const policy = dispatchPolicy(company);
  const now = Date.now();
  const live = await liveTaskByKey(ctx, job.companyId, coverKey(job._id));
  const requests = await jobCoverageRequests(ctx, job);

  if (job.status === "cancelled" || job.status === "completed") {
    const cancelled = job.status === "cancelled";
    for (const request of requests) await settleCoverage(ctx, request, "cancelled", SYSTEM);
    if (live) {
      await closePending(ctx, await jobApprovals(ctx, job), cancelled ? "job_cancelled" : "job_completed", cancelled ? "The visit was cancelled." : "The visit was completed.");
      await setTaskState(ctx, live, cancelled ? "cancelled" : "done", { outcome: cancelled ? "The visit was cancelled." : "The visit was completed.", closedAt: now, withPersonSince: null }, DISPATCH);
    }
    return "closed";
  }
  // Offering work to cleaners is Dispatch's: a company whose plan doesn't include it (or that never had one, with live
  // billing) gets no offers. A plan that has ended is left to the record-only handling below, which hands the visit to
  // a person and says why.
  if (!(await agentMayAct(ctx, company, "dispatch")).ok && !(await planEnded(ctx, company))) return "paused";

  const assignments = await jobAssignments(ctx, job);
  const staff = staffing(job, assignments);
  const crew = staff.required;
  if (staff.open === 0) {
    for (const request of requests) {
      const by = assignments.find((row) => row.status === "accepted" && row.coverageRequestId === request._id);
      await settleCoverage(ctx, request, "filled", DISPATCH, { filledByAssignmentId: by?._id });
    }
    // Every place is accepted, read in this same step: only now is the cover confirmed to the customer's side.
    await prepareCareUpdates(ctx, company, job, assignments);
    if (live) {
      await closePending(ctx, await jobApprovals(ctx, job), "job_covered", "A cleaner accepted this visit.");
      const names: string[] = [];
      for (const row of assignments.filter((entry) => entry.status === "accepted")) names.push((await ctx.db.get(row.cleanerId))?.name ?? "A cleaner");
      const outcome = crew === 1 ? `${names[0] ?? "A cleaner"} accepted the visit.` : `All ${crew} places are accepted: ${names.join(", ")}.`;
      await setTaskState(ctx, live, "done", { outcome, closedAt: now, withPersonSince: null }, DISPATCH);
    }
    return "covered";
  }

  // From here the job is short at least one cleaner, so it has a task that says where it stands.
  const task = await ensureCoverTask(ctx, company, job);
  const same = { sameStatus: true };
  const short = crew === 1 ? "" : ` ${staff.accepted} of ${crew} places are accepted.`;

  // A crew visit that lost a cleaner is still covered after the rest of the crew checks in, until it would end
  // (platform review P2-024: the cover offer could no longer be accepted, and the visit ran a cleaner short).
  // Once everyone still on it has reported the work done, there is nothing left to come for.
  const onIt = assignments.filter((row) => row.status === "accepted");
  const workReported = onIt.length > 0 && onIt.every((row) => row.completion !== undefined);
  const coverStillWanted = requests.some(isOpenRequest) && now < job.endsAt && !workReported;
  if (job.status === "in_progress" && !coverStillWanted) {
    const question = crew === 1 ? "This visit is underway and has no cleaner on it. Decide what to do." : `This visit is underway and is short ${staff.open} of ${crew} cleaners. Decide what to do.`;
    await setTaskState(ctx, task, "needs_decision", { openQuestion: question, dueAt: job.startsAt }, DISPATCH, same);
    return "underway";
  }

  const offers = assignments.filter((row) => row.status === "offered");
  if (offers.length >= staff.open) {
    const followUpAt = Math.min(...offers.map((row) => row.respondBy));
    await setTaskState(ctx, task, "waiting", { waitingOn: "cleaner", followUpAt, dueAt: job.startsAt }, DISPATCH, same);
    return "offer_out";
  }

  if (task.withPersonSince !== undefined) {
    if (task.status !== "needs_decision") await setTaskState(ctx, task, "needs_decision", { openQuestion: WITH_YOU, dueAt: job.startsAt }, DISPATCH);
    return "with_person";
  }

  // An offer for this visit ended because the company's texts were not going out, and the task that says so is
  // still open: asking again would only record another offer nobody is texted about. Wait until a person closes
  // that task (sending fixed, or the offers made by hand); the next sweep then asks the same cleaners again.
  if (assignments.some((row) => row.status === "cancelled" && row.endCause === "sending_blocked" && (row.jobStartsAt ?? job.startsAt) === job.startsAt) && (await liveTaskByKey(ctx, job.companyId, `dispatch.sending_blocked:${job.companyId}`))) {
    await setTaskState(ctx, task, "needs_decision", { openQuestion: "Dispatch's texts to cleaners are not going out, so nobody has been asked about this visit. Fix sending, or reach a cleaner yourself.", dueAt: job.startsAt }, DISPATCH, same);
    return "with_person";
  }

  // A person offered this visit by hand to someone Dispatch was still asking about. That proposal has nothing left to
  // decide, and it must not stand in for the places still open.
  const onVisit = new Set<string>(assignments.filter((row) => row.status === "offered" || row.status === "accepted").map((row) => row.cleanerId));
  await closePending(ctx, (await jobApprovals(ctx, job)).filter((row) => row.proposal?.kind === "offer_assignment" && onVisit.has(row.proposal.cleanerId)), "cleaner_on_visit", "This cleaner was already asked about this visit.");
  const approvals = await jobApprovals(ctx, job);
  const pending = approvals.filter((row) => row.status === "pending" && row.proposal?.kind === "offer_assignment");
  if (pending.length > 0 && offers.length + pending.length >= staff.open) {
    await setTaskState(ctx, task, "needs_decision", { openQuestion: `${pending[0].summary}?`, dueAt: Math.min(...pending.map((row) => row.decideBy)) }, DISPATCH, same);
    return "awaiting_decision";
  }

  // A place lost outside the owner's callout window is offered like any open visit (convex/lib/dispatch/coverRule.ts).
  const openRequests = coverNow(company, job, requests);
  const backup = openRequests.length > 0;
  // The company's own workflow says when to look for cover. Until its step runs nobody is asked; if it ended without
  // that step, a person decides, so a visit is never left with nobody looking at it.
  const waiting = workflowsOn(company) ? openRequests.filter((row) => row.workflowRunId && !row.workflowSearch) : [];
  if (backup && waiting.length === openRequests.length) {
    const run = await ctx.db.get(waiting[0].workflowRunId!);
    const name = (run ? await ctx.db.get(run.workflowId) : null)?.name ?? "Your workflow";
    if (run && OPEN_RUNS.includes(run.status)) {
      await setTaskState(ctx, task, "open", { nextAction: `“${name}” has this visit. Dispatch asks cleaners when it says so.`, dueAt: taskDeadline(job, settings, now) }, DISPATCH, same);
      return "paused";
    }
    for (const row of waiting) await ctx.db.patch(row._id, { workflowRunId: undefined });
    await setTaskState(ctx, task, "needs_decision", { openQuestion: `“${name}” ended before Dispatch looked for cover${run ? `: ${run.words.replace(/[.]$/, "")}` : ""}. Offer this visit to a cleaner yourself, or hand it back to Dispatch.`.slice(0, 1000), dueAt: job.startsAt, withPersonSince: now }, DISPATCH, same);
    return "with_person";
  }
  const rules: (PinnedRule | null)[] = openRequests.map((row) => ruleForRequest(company, row));
  const ruled = rules.some((rule) => rule !== null);
  // A place that lost its cleaner is still worth covering after the start time, until the job would have ended.
  const lateBackup = backup && lateCover(job, now);
  if (job.startsAt <= now && !lateBackup) {
    await setTaskState(ctx, task, "needs_decision", { openQuestion: `This visit's start time has passed and ${crew === 1 ? "no cleaner accepted it" : `it is short ${staff.open} of ${crew} cleaners`}. Decide what to do with it.`, dueAt: job.startsAt }, DISPATCH, same);
    return "too_late";
  }

  const opens = opensAt(company, job);
  if (now < opens) {
    const days = settings.lookAheadDays;
    await setTaskState(ctx, task, "open", { nextAction: `Find a cleaner once the visit is within ${days} ${days === 1 ? "day" : "days"}`, dueAt: opens }, DISPATCH, same);
    return "too_early";
  }

  if (ruled && workflowHeld(company, "dispatch.callout_cover")) {
    await setTaskState(ctx, task, "open", { nextAction: "“Cover a cleaner callout” is on hold, so Dispatch asks nobody new for this visit. Resume it, or offer the visit to a cleaner yourself.", dueAt: taskDeadline(job, settings, now) }, DISPATCH, same);
    return "paused";
  }

  const action = coverAction(assignments, backup);
  // Cover under a published revision is this sequence's to run (lib/workflows/ownership.ts).
  let authority = await authorityFor(ctx, company._id, action, now, backup ? coverOwnedBy(company, openRequests) : null);
  // Dispatch does this in its own runs. Once none is on this visit and it still has no cleaner, it is finished here.
  const unfinished = authority.kind === "paused" && authority.by === "run";
  if (unfinished) {
    const nextAction = await leftToRun(ctx, company, job, assignments, now);
    if (nextAction !== null) {
      await setTaskState(ctx, task, "open", { nextAction, dueAt: taskDeadline(job, settings, now) }, DISPATCH, same);
      return "paused";
    }
    authority = await authorityFor(ctx, company._id, action, now, UNFINISHED);
  }
  if (authority.kind === "paused") {
    const nextAction =
      authority.by === "stop"
        ? "All agents are stopped. Resume them in Settings, or offer this visit to a cleaner yourself."
        : "Dispatch is paused. Resume Dispatch, or offer this visit to a cleaner yourself.";
    await setTaskState(ctx, task, "open", { nextAction, dueAt: taskDeadline(job, settings, now) }, DISPATCH, same);
    return "paused";
  }
  if (authority.kind === "unavailable") {
    await setTaskState(ctx, task, "needs_decision", { openQuestion: `${authority.why} Offer this visit to a cleaner yourself.`, dueAt: job.startsAt }, DISPATCH, same);
    return "with_person";
  }
  if (authority.kind !== "level" || authority.level === "off") {
    await setTaskState(ctx, task, "needs_decision", { openQuestion: `Dispatch is not allowed to ${ACTION_WORDS[action] ?? "do this"} for this company. Offer this visit to a cleaner yourself.`, dueAt: job.startsAt }, DISPATCH, same);
    return "off";
  }

  // The Owner's daily limit on Dispatch's messages holds for the visits finished here too.
  const sends = unfinished && authority.level !== "propose" ? await sendsLeft(ctx, company._id, "dispatch", now) : Infinity;
  if (sends === 0) {
    await setTaskState(ctx, task, "open", { nextAction: "Dispatch reached today's limit on messages. It asks a cleaner tomorrow, or offer this visit to one yourself.", dueAt: taskDeadline(job, settings, now) }, DISPATCH, same);
    return "paused";
  }

  // As candidatesFor: a cleaner a person agreed not to send to this visit is passed over like one a person skipped.
  const history = await jobHistory(ctx, job, assignments, [...skippedCleaners(approvals), ...(job.avoidCleanerIds ?? [])]);
  const { cleaners, facts } = await readyCleanerFacts(ctx, job, history);
  // Under the owner's callout rule, someone who has cleaned this home comes first (lib/dispatch/coverRule.ts).
  const jobView = { ...(await jobFacts(ctx, company, job)), ...(backup && rules[0] ? { preferSameHome: true } : {}) };
  const ranked = rankCleaners(facts, jobView, DISPATCH_RULES);
  const candidates = await inOrder(ctx, company, job, ranked.candidates, jobView);
  const { excluded } = ranked;
  // A place lost under the owner's rule keeps the cover window in force when it was lost (lib/dispatch/coverRule.ts).
  const windowMinutes = backup ? (rules[0]?.offerMinutes ?? policy.backupOfferWindowMinutes) : settings.offerWindowMinutes;
  const respondBy = respondByFor(now, windowMinutes, job, lateBackup);
  // The owner's rule caps how many different cleaners are asked for these lost places before they are alerted.
  const asked = backup ? coverAttempts(assignments, new Set(openRequests.map((row) => row._id as string))) : [];
  const left = backup ? attemptsLeft(askLimit(rules), asked.length, pending.length) : null;

  // One offer or proposal per open place, unless the Owner allows asking several cleaners at once.
  let wanted = staff.open - offers.length - pending.length;
  if (policy.broadcastEnabled && authority.level !== "propose") {
    const broadcast = await authorityFor(ctx, company._id, BROADCAST);
    if (broadcast.kind === "level" && (broadcast.level === "execute" || broadcast.level === "execute_and_report")) {
      wanted = Math.min(candidates.length, staff.open * policy.broadcastSize) - offers.length;
    }
  }
  if (left !== null) wanted = Math.min(wanted, left);
  wanted = Math.min(wanted, sends);
  const taken = new Set<string>([
    ...assignments.filter((row) => row.status === "offered" || row.status === "accepted").map((row) => row.cleanerId as string),
    ...pending.map((row) => (row.proposal?.kind === "offer_assignment" ? (row.proposal.cleanerId as string) : "")),
  ]);
  const customer = await ctx.db.get(job.customerId);
  const visit = `${customer?.name ?? "a customer"}'s ${job.serviceType} visit on ${whenWords(job.startsAt, company.timezone)}`;
  const eligibleOthers = candidates.filter((row) => !taken.has(row.cleanerId)).length - 1;
  const request = openRequests[0];
  const proposals: { summary: string; decideBy: number }[] = pending.map((row) => ({ summary: row.summary, decideBy: row.decideBy }));
  let offered = 0;
  let proposed = 0;

  for (const candidate of candidates) {
    if (wanted <= 0) break;
    if (taken.has(candidate.cleanerId)) continue;
    const cleaner = cleaners.find((row) => row._id === candidate.cleanerId);
    if (!cleaner || !candidate.pay.ok) continue;
    // Offers placed earlier in this loop may have taken the lead, so the pay is worked out for the role this offer carries.
    const pay = payFor(cleaner, job, { rule: crewPayOf(company), role: nextRole(assignments) });
    if (!pay.ok) continue;
    const payCents = pay.payCents;
    // The ranking and the offer check use the same rules. The check has the last word all the same.
    const problem = await offerProblem(ctx, { company, job, cleaner, respondBy, payCents, rules: DISPATCH_RULES, afterStart: lateBackup }, { assignments, history });
    if (problem !== null) continue;
    taken.add(candidate.cleanerId);
    wanted -= 1;

    if (authority.level === "propose") {
      const latest = job.startsAt - windowMinutes * MINUTE;
      const decideBy = lateBackup ? Math.min(now + windowMinutes * MINUTE, job.endsAt) : latest > now ? Math.min(latest, now + DAY) : job.startsAt;
      const reassigning = action === REASSIGN;
      const overHours = policy.weeklyHoursMark > 0 ? hoursWarning((await weekMinutes(ctx, company, cleaner._id, job.startsAt, job._id)) + (job.endsAt - job.startsAt) / MINUTE, policy.weeklyHoursMark) : null;
      const summary = `${reassigning ? "Reassign" : backup ? "Offer cover for" : "Offer"} ${visit} to ${cleaner.name}`;
      const lead =
        reassigning ? "The cleaner who had accepted this visit is no longer on it. " : backup ? "A cleaner who had accepted this visit is no longer on it. " : action === SEND_REPLACEMENT ? "An earlier offer for this visit ended without an acceptance. " : "";
      await requestApproval(ctx, {
        companyId: job.companyId,
        action,
        summary,
        reason: `${lead}${fitWords(candidate, Math.max(0, eligibleOthers))}${short}${overHours ? ` This would give them ${overHours}.` : ""}`,
        authorizes:
          `Dispatch will offer this visit to ${cleaner.name}: ${briefScope(job.scope).replace(/\.+$/, "")}. Their pay is ${money(payCents)} (${pay.basis}). ` +
          `They get ${windowMinutes} minutes to answer, or until the visit starts if that is sooner. The visit is confirmed only if they accept.`,
        ifWaiting: `The visit stays without a cleaner. This proposal expires ${whenWords(decideBy, company.timezone)}, and the visit then waits for you.`,
        proposal: { kind: "offer_assignment", jobId: job._id, cleanerId: cleaner._id, payCents, respondWithinMinutes: windowMinutes },
        decideBy,
        about: { table: "jobs", id: job._id },
        taskId: task._id,
        suggestedReasons: { skip: offerDoubts(candidate, candidates.find((row) => !taken.has(row.cleanerId))) },
      });
      proposals.push({ summary, decideBy });
      proposed += 1;
      continue;
    }

    const assignmentId = await placeOffer(ctx, { company, job, cleaner, respondBy, payCents, rules: DISPATCH_RULES, afterStart: lateBackup }, DISPATCH, { action }, { kind: offerKindFor(action), coverageRequestId: request?._id, windowMinutes: exactWindow(windowMinutes, (backup && ruled) || company !== own) });
    assignments.push((await ctx.db.get(assignmentId))!);
    if (authority.level === "execute_and_report") {
      await recordEvent(ctx, { companyId: job.companyId, type: "dispatch.reported", actor: DISPATCH, subject: { table: "assignments", id: assignmentId }, data: { action, jobId: job._id, cleanerId: cleaner._id, ref: assignmentId, stage: "queued" } });
    }
    offered += 1;
  }

  if (unfinished) await countSends(ctx, company._id, "dispatch", now, offered);

  const inFlight = offers.length + offered + proposals.length;
  // A place nobody can be asked for is a gap even while another place has an offer out.
  if (wanted > 0 && inFlight < staff.open && isStaffingGap(excluded)) await ensureGapTask(ctx, company, job, jobView.postalCode);

  if (inFlight === 0) {
    let question = noCandidateWords(excluded);
    if (crew > 1) question = `${question.replace(/ Decide how to cover it\.$/, "")}${short} Decide how to cover it.`;
    if (backup) {
      // Cover could not be found. It is marked unresolved, with what was tried and what is left: never quietly dropped.
      const exhausted = left === 0 && asked.length > 0;
      const limit = askLimit(rules);
      let summary = unresolvedWords(job, assignments, excluded, company.timezone);
      if (exhausted && limit !== null) {
        const names = new Map<string, string>();
        for (const id of asked) names.set(id, (cleaners.find((row) => row._id === id) ?? (await ctx.db.get(id as Id<"cleaners">)))?.name ?? "A cleaner");
        const latest = (id: string) => assignments.filter((row) => row.cleanerId === id && openRequests.some((req) => req._id === row.coverageRequestId)).sort((a, b) => b.offeredAt - a.offeredAt)[0];
        summary = exhaustedWords({ asked: asked.map((id) => ({ name: names.get(id)!, outcome: outcomeWords(latest(id)) })), maxAttempts: limit, decideBy: whenWords(Math.max(job.startsAt, now), company.timezone) });
      }
      const wasOpen = openRequests.some((row) => row.status === "open");
      for (const row of openRequests) await settleCoverage(ctx, row, "unresolved", DISPATCH, { summary });
      question = `Cover could not be found for this visit. ${summary}`.slice(0, 1000);
      // Under the owner's rule ("then alert me") the owner hears at once, with each cleaner asked and the deadline.
      if (ruled && wasOpen) {
        await recordEvent(ctx, { companyId: job.companyId, type: "dispatch.cover_alerted", actor: DISPATCH, subject: { table: "coverageRequests", id: openRequests[0]._id }, data: { jobId: job._id, asked: asked.length, reason: exhausted ? "asks_used" : "nobody_eligible" } });
      }
      const urgent = await authorityFor(ctx, company._id, URGENT_HIRE);
      if (urgent.kind === "level" && (urgent.level === "execute" || urgent.level === "execute_and_report")) {
        await handOff(ctx, {
          companyId: job.companyId,
          to: "recruiter",
          key: `recruiter.urgent_hire:${job._id}`,
          title: `Urgent hire: nobody can cover the visit on ${whenWords(job.startsAt, company.timezone)}`,
          question: "Find a cleaner who can be made ready in time for this visit, or say that nobody can",
          trigger: "A cleaner left this visit and no ready cleaner could cover it.",
          completionCondition: "A ready cleaner can take this visit, or the owner is told nobody can",
          escalation: "If nobody is found before the visit starts, the owner decides whether to move or cancel it.",
          dueAt: Math.max(job.startsAt, now),
          about: { table: "jobs", id: job._id },
          actor: DISPATCH,
        });
      }
    }
    await setTaskState(ctx, task, "needs_decision", { openQuestion: question, dueAt: job.startsAt }, DISPATCH, same);
    return "no_candidate";
  }

  if (backup) for (const row of openRequests) await settleCoverage(ctx, row, "open", DISPATCH);

  if (proposals.length > 0) {
    await setTaskState(ctx, task, "needs_decision", { openQuestion: `${proposals[0].summary}?`, dueAt: Math.min(...proposals.map((row) => row.decideBy)) }, DISPATCH, same);
    return proposed > 0 ? "proposed" : "awaiting_decision";
  }
  const out = assignments.filter((row) => row.status === "offered");
  await setTaskState(ctx, task, "waiting", { waitingOn: "cleaner", followUpAt: Math.min(...out.map((row) => row.respondBy)), dueAt: job.startsAt }, DISPATCH, same);
  return offered > 0 ? "offered" : "offer_out";
}

/** A proposal names the work and the pay. Once either changed it is withdrawn, and Dispatch proposes what is true now. */
export async function afterWorkChanged(ctx: MutationCtx, job: Doc<"jobs">): Promise<void> {
  await closePending(ctx, await jobApprovals(ctx, job), "job_changed", "The visit's details changed after this was proposed.");
}

/** A proposal about the old time is withdrawn when a visit moves, and Dispatch looks at the new time. */
export async function afterReschedule(ctx: MutationCtx, job: Doc<"jobs">): Promise<CoverState> {
  await closePending(ctx, await jobApprovals(ctx, job), "job_moved", "The visit was moved to another time.");
  return coverJob(ctx, job._id);
}

/** Puts a job's coverage in a person's hands. Dispatch leaves it alone until it is handed back. */
export async function holdForPerson(ctx: MutationCtx, job: Doc<"jobs">, question: string, actor: Actor): Promise<Doc<"tasks"> | null> {
  const company = await ctx.db.get(job.companyId);
  if (!company) return null;
  const task = await ensureCoverTask(ctx, company, job);
  await setTaskState(ctx, task, "needs_decision", { openQuestion: question, dueAt: job.startsAt, withPersonSince: Date.now() }, actor, { sameStatus: true });
  return task;
}

export type CarriedOut = { ok: boolean; detail: string };

/**
 * What a person's decision on a Dispatch proposal sets in motion. Approved: the offer is made, after
 * every check is run again at this moment. If it can no longer be made, that is recorded and Dispatch
 * looks for the next cleaner. Changed: the visit is the person's. Skipped: that cleaner is not asked
 * for this visit, and Dispatch looks for the next.
 */
export async function afterDecision(ctx: MutationCtx, approval: Doc<"approvals">, decision: "approved" | "changed" | "skipped", decidedBy: Actor): Promise<CarriedOut | null> {
  const proposal = approval.proposal;
  if (proposal?.kind === "send_reminder") return decision === "approved" ? carryOutReminder(ctx, approval, proposal.assignmentId) : null;
  if (proposal?.kind === "ask_cleaner") return decision === "approved" ? carryOutQuestion(ctx, approval, proposal) : null;
  if (!proposal || proposal.kind !== "offer_assignment") return null;
  const job = await ctx.db.get(proposal.jobId);
  const cleaner = await ctx.db.get(proposal.cleanerId);
  const company = await ctx.db.get(approval.companyId);
  const now = Date.now();

  if (decision === "changed") {
    if (job && job.companyId === approval.companyId) {
      await holdForPerson(ctx, job, `You changed Dispatch's proposal to offer this visit to ${cleaner?.name ?? "a cleaner"}. Offer the visit yourself, or hand it back to Dispatch.`, decidedBy);
    }
    return null;
  }
  if (decision === "skipped") {
    if (job) await coverJob(ctx, job._id);
    return null;
  }

  let problem: string | null = null;
  let respondBy = 0;
  let afterStart = false;
  if (!company || !job || !cleaner || job.companyId !== approval.companyId || cleaner.companyId !== approval.companyId) {
    problem = "The visit or the cleaner no longer exists.";
  } else if (company.pausedAgents.includes("dispatch")) {
    problem = "Dispatch is paused, so it made no offer.";
  } else if (staffing(job, await jobAssignments(ctx, job)).open <= (await jobAssignments(ctx, job)).filter((row) => row.status === "offered").length) {
    // Dispatch keeps one offer out per open place. A person may already have asked someone since this was proposed.
    problem = requiredCrew(job) === 1 ? "An offer for this visit is already out to a cleaner." : "An offer is already out for every open place on this visit.";
  } else {
    const pay = payFor(cleaner, job, { rule: crewPayOf(company), role: nextRole(await jobAssignments(ctx, job)) });
    if (!pay.ok) problem = `${cleaner.name} ${pay.reason}.`;
    else if (pay.payCents !== proposal.payCents) problem = `${cleaner.name}'s pay for this visit changed from ${money(proposal.payCents)} to ${money(pay.payCents)} after this was proposed.`;
    else {
      afterStart = approval.action === RUN_BACKUP && lateCover(job, now);
      respondBy = Math.min(now + proposal.respondWithinMinutes * MINUTE, afterStart ? job.endsAt : job.startsAt);
      problem = await offerProblem(ctx, { company, job, cleaner, respondBy, payCents: proposal.payCents, rules: DISPATCH_RULES, afterStart });
    }
  }

  if (problem !== null || !company || !job || !cleaner) {
    const detail = `Not carried out. ${problem ?? ""}`.trim();
    await ctx.db.patch(approval._id, { carriedOut: { ok: false, detail, at: now } });
    await recordEvent(ctx, { companyId: approval.companyId, type: "approval.not_carried_out", actor: DISPATCH, subject: { table: "approvals", id: approval._id }, data: { action: approval.action } });
    if (job) await coverJob(ctx, job._id);
    return { ok: false, detail };
  }

  const coverRequest = (await jobCoverageRequests(ctx, job)).find((row) => row.status === "open" || row.status === "unresolved");
  const assignmentId = await placeOffer(
    ctx,
    { company, job, cleaner, respondBy, payCents: proposal.payCents, rules: DISPATCH_RULES, afterStart },
    DISPATCH,
    { action: approval.action, approvalId: approval._id },
    {
      kind: offerKindFor(approval.action),
      coverageRequestId: approval.action === RUN_BACKUP ? coverRequest?._id : undefined,
      windowMinutes: exactWindow(proposal.respondWithinMinutes, (approval.action === RUN_BACKUP && coverRequest !== undefined && ruleForRequest(company, coverRequest) !== null) || (await forVisit(ctx, company, job)) !== company),
    },
  );
  const detail = `Offered to ${cleaner.name}. Their answer is due ${whenWords(respondBy, company.timezone)}.`;
  await ctx.db.patch(approval._id, { carriedOut: { ok: true, detail, at: now } });
  await recordEvent(ctx, { companyId: approval.companyId, type: "approval.carried_out", actor: DISPATCH, subject: { table: "approvals", id: approval._id }, data: { action: approval.action, assignmentId } });
  await coverJob(ctx, job._id);
  return { ok: true, detail };
}

/** Every place is accepted or has an offer out. One cleaner of two having accepted leaves a place to decide about. */
function nothingToDecide(job: Doc<"jobs">, assignments: Doc<"assignments">[]): boolean {
  const staff = staffing(job, assignments);
  return staff.offersOut >= staff.open;
}

/** Dispatch's runtime tools that offer a visit to a cleaner (agents/tools/dispatch.ts). */
const RUN_OFFERS = ["offer_visit", "offer_replacement", "offer_backup_cover", "offer_after_reassignment"];

/**
 * A person turned down, took over or let lapse an offer Dispatch suggested in its own run. It means what it means for a
 * suggestion made here (afterDecision, afterExpiry): a cleaner who was turned down is not asked for this visit, and a
 * visit a person took over, or nobody decided on, is theirs until they hand it back.
 */
export async function afterRunOffer(ctx: MutationCtx, companyId: Id<"companies">, tool: string, input: string, outcome: "changed" | "skipped" | "expired", by: Actor): Promise<void> {
  if (!RUN_OFFERS.includes(tool)) return;
  const named = JSON.parse(input) as { jobId?: string; cleanerId?: string };
  const jobId = ctx.db.normalizeId("jobs", named.jobId ?? "");
  const cleanerId = ctx.db.normalizeId("cleaners", named.cleanerId ?? "");
  const job = jobId ? await ctx.db.get(jobId) : null;
  const cleaner = cleanerId ? await ctx.db.get(cleanerId) : null;
  if (!job || !cleaner || job.companyId !== companyId || cleaner.companyId !== companyId || !takesOffers(job)) return;
  if (outcome === "skipped") {
    await ctx.db.patch(job._id, { avoidCleanerIds: [...new Set([...(job.avoidCleanerIds ?? []), cleaner._id])] });
    return;
  }
  if (nothingToDecide(job, await jobAssignments(ctx, job))) return;
  await holdForPerson(
    ctx,
    job,
    outcome === "changed"
      ? `You changed Dispatch's proposal to offer this visit to ${cleaner.name}. Offer the visit yourself, or hand it back to Dispatch.`
      : `Nobody decided on offering this visit to ${cleaner.name} before the deadline. Offer the visit yourself, or hand it back to Dispatch.`,
    by,
  );
}

/** A proposal nobody decided in time is never treated as approved. The visit waits for a person. */
export async function afterExpiry(ctx: MutationCtx, approval: Doc<"approvals">) {
  const proposal = approval.proposal;
  if (!proposal || proposal.kind !== "offer_assignment") return;
  const job = await ctx.db.get(proposal.jobId);
  if (!job || !takesOffers(job)) return;
  const assignments = await jobAssignments(ctx, job);
  if (nothingToDecide(job, assignments)) return;
  const cleaner = await ctx.db.get(proposal.cleanerId);
  await holdForPerson(ctx, job, `Nobody decided on offering this visit to ${cleaner?.name ?? "a cleaner"} before the deadline. Offer the visit yourself, or hand it back to Dispatch.`, SYSTEM);
}
