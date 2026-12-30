/**
 * The automatic hiring path, one application at a time (docs/recruiter/15-screening-and-hiring-path.md, "Hiring path").
 *
 * `advance` is the whole of it. It reads the application, its answers, its offer, its onboarding and the Owner's standing
 * permission as they are now, and does the one next thing, or says what holds it and who has to act. It can be run any
 * number of times, by anything: after a form is sent in, an answer corrected, an offer answered, a step finished, a
 * message refused, or on a schedule when an event was missed. Running it again when nothing changed changes nothing.
 *
 * No model runs here and none is needed. It never closes, rejects or ranks anyone: whatever it isn't sure of goes to a
 * person as one task, and the path carries on by itself once that is settled. It reads no score.
 *
 * Offering and activating are the same functions a person's click reaches, with the same checks (offers.ts, handoff.ts).
 * What differs is the authority, and the record says which it was.
 */
import { internal } from "../../../_generated/api";
import type { Doc, Id } from "../../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../../_generated/server";
import { existingPerson } from "../../cleaners/handoff";
import { agreementForWorker } from "../../cleaners/guided";
import { queueCleanerMessage, preferredContactChannel } from "../../cleaners/outbox";
import { cleanerReadiness } from "../../cleaners/records";
import { authorityFor } from "../../authority";
import { reportAction } from "../../controls/report";
import { recordEvent, type Actor } from "../../events";
import { messageByKey } from "../../messaging/outbox";
import { rank } from "../../permissionCatalog";
import { liveTaskByKey, openTask, setTaskState } from "../../taskState";
import { activeApplicationsOf, askPerson, firstName, isActive, RECRUITER, setNextAction, setStage, settleTask, SYSTEM } from "../applications";
import { sessionOf } from "../forms";
import { makeReady, readinessSummary } from "../handoff";
import { issueApplicantLink, revokeApplicationLinks } from "../links";
import { liveOffer } from "../offers";
import { ONBOARDING_CONTACT } from "../onboardingAccess";
import { queueApplicantMessage } from "../outbox";
import { USABLE_CONTACT } from "../schema";
import { evaluate } from "../screening";
import { DAY, HOUR, recruiterSettings } from "../settings";
import { offerEmail, partsFor } from "../words";
import { sendStanding, standingFor } from "./agreement";
import { openingsOf } from "./capacity";
import { askMissing } from "./clarify";
import { ACTIVATE, coveredBy, officeWords, policyFor, policyProblem, STANDING_OFFER, type PolicyProblem } from "./policy";
import { nothingApplied } from "./evaluate";
import { LIVE_ROUTE, type RouteState } from "./schema";
import { syncSearch } from "./search";
import { basisFor, isStale, latestEvaluation, matchOf, screenByRules } from "./store";

type Ctx = QueryCtx | MutationCtx;
type Route = Doc<"hiringRoutes">;
type Who = Route["who"];

const CLARIFY_WAIT = 5 * DAY;
const STALLED_AFTER = 14 * DAY;
const LAST_RUN_EVERY = HOUR / 12;

export async function routeOf(ctx: Ctx, applicationId: Id<"applications">): Promise<Route | null> {
  return ctx.db.query("hiringRoutes").withIndex("by_application", (q) => q.eq("applicationId", applicationId)).first();
}
export const isLive = (route: Pick<Route, "state"> | null): boolean => route !== null && LIVE_ROUTE.includes(route.state);

/** How long after a look was asked for it is checked that it happened. Spread out, so what met once doesn't meet again. */
const followIn = () => 10_000 + Math.random() * 10_000;

/**
 * A look a moment from now, in a change of its own. When many people apply, accept and sign at once, a look can meet others'
 * changes every time it is tried, and the database then gives it up; so shortly after, one small step sees whether it happened
 * and insists if it didn't (convex/hiringPath.ts follow). Before, the next to notice was the five-minute sweep.
 */
export async function lookSoon(ctx: MutationCtx, applicationId: Id<"applications">): Promise<void> {
  await ctx.scheduler.runAfter(0, internal.hiringPath.check, { applicationId });
  await ctx.scheduler.runAfter(followIn(), internal.hiringPath.follow, { applicationId, asked: Date.now() });
}

/** Looks at this application again. For places that only noticed something moved. */
export async function lookAgain(ctx: MutationCtx, applicationId: Id<"applications">): Promise<void> {
  if (isLive(await routeOf(ctx, applicationId))) await lookSoon(ctx, applicationId);
}

/** The same, for a worker whose onboarding moved: their record knows the application they were hired from. */
export async function onboardingMoved(ctx: MutationCtx, cleaner: Pick<Doc<"cleaners">, "hiredFrom" | "status"> | null): Promise<void> {
  if (cleaner?.hiredFrom && cleaner.status === "onboarding") await lookAgain(ctx, cleaner.hiredFrom);
}

// ── Writing where it stands ──────────────────────────────────────────────────────────────────────

type Standing = {
  state: RouteState;
  what: string;
  who: Who;
  blocker?: string;
  code?: string;
  /** When to look again if nothing happens first. */
  checkIn?: number;
  /** One task for a person: the question, and what settles it. */
  task?: { title: string; question: string; done: string; dueIn?: number };
  extra?: Partial<Route>;
};

const BY: Record<Who, "owner" | "applicant" | "recruiter"> = { recruiter: "recruiter", applicant: "applicant", office: "owner", owner: "owner", nobody: "recruiter" };

async function put(ctx: MutationCtx, route: Route, application: Doc<"applications">, next: Standing): Promise<RouteState> {
  const now = Date.now();
  const moved = route.state !== next.state || route.code !== next.code;
  await ctx.db.patch(route._id, {
    ...next.extra,
    state: next.state, what: next.what, who: next.who, blocker: next.blocker, code: next.code,
    checkedAt: now, nextCheckAt: now + (next.checkIn ?? 12 * HOUR), ...(moved || route.what !== next.what ? { updatedAt: now } : {}),
  });
  if (moved) {
    await recordEvent(ctx, { companyId: route.companyId, type: `hiring_path.${next.state}`, actor: RECRUITER, subject: { table: "applications", id: application._id }, data: { from: route.state, ...(next.code ? { code: next.code } : {}), policyId: route.policyId, policyVersion: route.policyVersion } });
  }
  // One question at a time in front of a person. A different one replaces it; none closes it as settled by the facts, never as done by someone.
  const key = `recruiter.route:${application._id}`;
  const open = await liveTaskByKey(ctx, application.companyId, key);
  if (next.task) {
    const dueAt = now + (next.task.dueIn ?? 2 * DAY);
    if (!open) await askPerson(ctx, application, { what: "route", title: next.task.title, question: next.task.question, dueAt, completionCondition: next.task.done });
    else if (open.openQuestion !== next.task.question.slice(0, 1000)) await ctx.db.patch(open._id, { title: next.task.title.slice(0, 200), nextAction: next.task.question.slice(0, 500), openQuestion: next.task.question.slice(0, 1000), completionCondition: next.task.done });
  } else if (open) await setTaskState(ctx, open, "done", { outcome: "Settled by what changed on the record. Nobody closed it by hand.", closedAt: now }, SYSTEM);

  const fresh = (await ctx.db.get(application._id))!;
  if (isActive(fresh) && next.who !== "nobody") {
    const words = next.blocker ? `${next.what} ${next.blocker}` : next.what;
    const unchanged = fresh.nextAction?.what === words && fresh.nextAction.by === BY[next.who];
    if (!unchanged) await setNextAction(ctx, fresh, { what: words, by: BY[next.who], ...(next.task ? { dueAt: now + (next.task.dueIn ?? 2 * DAY) } : {}) });
  }
  await syncSearch(ctx, application._id);
  return next.state;
}

const exception = (code: string, who: Who, what: string, title: string, question: string, done: string): Standing => ({ state: "exception", code, who, what, task: { title, question, done } });

// ── The one next thing ───────────────────────────────────────────────────────────────────────────

/**
 * Puts an application the applicant has just sent in on its role's path, if the Owner approved one that covers it: on the
 * form and rules approved, sent in since. The first step happens in a change of its own, so nothing on the path can ever
 * undo someone's application; if that change is lost, the schedule finds it (convex/hiringPath.ts sweep).
 */
export async function enroll(ctx: MutationCtx, application: Doc<"applications">, need: Doc<"hiringNeeds">): Promise<boolean> {
  const existing = await routeOf(ctx, application._id);
  if (existing) {
    if (isLive(existing)) await lookAgain(ctx, application._id);
    return existing.state !== "manual" && existing.state !== "ended";
  }
  if (application.stage !== "screening") return false;
  const policy = await policyFor(ctx, need);
  if (!policy || !coveredBy(policy, application, await sessionOf(ctx, application))) return false;
  const now = Date.now();
  await ctx.db.insert("hiringRoutes", { companyId: application.companyId, needId: need._id, applicationId: application._id, policyId: policy._id, policyVersion: policy.version, state: "checking", what: "Checking the application against what the role requires.", who: "recruiter", checkedAt: now, nextCheckAt: now, createdAt: now, updatedAt: now });
  await lookSoon(ctx, application._id);
  return true;
}

/**
 * Moves one application along its role's automatic path. `handled` is false when the path isn't this application's: the
 * role has none, or the application came in before it was approved. It then goes the way every application did before.
 */
export async function advance(ctx: MutationCtx, applicationId: Id<"applications">): Promise<{ handled: boolean; state: RouteState | null }> {
  const application = await ctx.db.get(applicationId);
  if (!application) return { handled: false, state: null };
  let route = await routeOf(ctx, applicationId);
  if (route && !LIVE_ROUTE.includes(route.state)) return { handled: route.state !== "manual", state: route.state };
  const need = application.needId ? await ctx.db.get(application.needId) : null;
  const company = await ctx.db.get(application.companyId);
  const applicant = await ctx.db.get(application.applicantId);
  if (!need || !company || !applicant) return { handled: false, state: null };
  const now = Date.now();

  if (!route) {
    if (!(await enroll(ctx, application, need))) return { handled: false, state: null };
    route = (await routeOf(ctx, applicationId))!;
  }
  const at = (next: Standing) => put(ctx, route!, application, next);

  if (!isActive(application)) {
    if (application.closure?.reason === "hired") return { handled: true, state: await at({ state: "activated", what: "Active.", who: "nobody", extra: { activatedAt: route.activatedAt ?? now } }) };
    const state = await at({ state: "ended", what: application.stage === "withdrawn" ? "They withdrew." : "The application was closed.", who: "nobody", code: application.stage });
    await fillSoon(ctx, need._id);
    return { handled: true, state };
  }
  if (application.stage === "onboarding_handoff" || application.stage === "accepted") return { handled: true, state: await onboard(ctx, { route, application, need, company, applicant, now }) };
  if (application.stage === "offer_sent") return { handled: true, state: await watchOffer(ctx, { route, application, need, company, applicant, now }) };
  if (application.stage === "interview") return { handled: true, state: await at({ state: "manual", what: "An interview is being arranged, so a person has this one.", who: "nobody", code: "interview" }) };
  if (application.stage !== "screening" && application.stage !== "decision_pending") return { handled: false, state: route.state };
  return { handled: true, state: await decide(ctx, { route, application, need, company, applicant, now }) };
}

/**
 * Whether another applicant here gave the same email or phone. `possibleDuplicateOf` is set when someone starts, from the
 * address they started with; what they type on the form comes later, and one person must not take two openings with it.
 */
async function sharesContact(ctx: Ctx, applicant: Doc<"applicants">): Promise<boolean> {
  const { companyId, email, phone } = applicant;
  const rows = [
    ...(email ? await ctx.db.query("applicants").withIndex("by_company_email", (q) => q.eq("companyId", companyId).eq("email", email)).take(2) : []),
    ...(phone ? await ctx.db.query("applicants").withIndex("by_company_phone", (q) => q.eq("companyId", companyId).eq("phone", phone)).take(2) : []),
  ];
  return rows.some((row) => row._id !== applicant._id);
}

type Loaded = { route: Route; application: Doc<"applications">; need: Doc<"hiringNeeds">; company: Doc<"companies">; applicant: Doc<"applicants">; now: number };

/** Before any offer: every reason to stop, in order, then the offer. */
async function decide(ctx: MutationCtx, x: Loaded): Promise<RouteState> {
  const { application, need, company, applicant, now } = x;
  let { route } = x;
  const who = applicant.name ?? "This applicant";
  const at = (next: Standing) => put(ctx, route, application, next);
  const cleared = (code: string) => route.cleared?.some((row) => row.code === code) ?? false;

  if (application.withPersonSince !== undefined) return at({ state: "exception", code: "with_person", who: "office", what: "Someone on your team has this applicant.", blocker: "Recruiter carries on when it is handed back." });
  if (route.pausedAt !== undefined) return at({ state: "exception", code: "paused", who: "office", what: "Paused for this applicant.", blocker: "Resume the path when you're ready. Everything is checked again first." });
  // An offer that couldn't go is not tried again by the clock: a person settles why, then resumes it (convex/hiringPath.ts resume).
  if (route.code === "delivery") {
    await ctx.db.patch(route._id, { checkedAt: now, nextCheckAt: now + 12 * HOUR });
    return route.state;
  }
  if (application.hold) return at({ state: "exception", code: "hold", who: "office", what: "On hold.", blocker: application.hold.missing ? `Waiting for: ${application.hold.missing}.` : application.hold.reason });

  const policy = await policyFor(ctx, need);
  const session = await sessionOf(ctx, application);
  if (!policy || !coveredBy(policy, application, session)) return at(exception("not_covered", "owner", "The role's hiring path changed after they applied, so it doesn't cover them.", `Decide on ${who} for ${need.title}`, `${who} applied under an earlier version of this role's hiring path. Nothing was offered. Decide the next step yourself: interview, offer, hold or decline.`, "A person decided what happens to this applicant"));
  if (policy._id !== route.policyId) {
    await ctx.db.patch(route._id, { policyId: policy._id, policyVersion: policy.version });
    route = (await ctx.db.get(route._id))!;
  }
  // For the screen that says when this last ran. Not at every look: everyone applying at once would wait on this one row.
  if (now - (policy.lastRunAt ?? 0) >= LAST_RUN_EVERY) await ctx.db.patch(policy._id, { lastRunAt: now });
  const problem = await policyProblem(ctx, company, need, policy, "offer", now);
  // Not given for offers at all: an interview is skipped, and each offer is still a person's.
  const byHand = problem?.code === "not_given";
  if (problem && !byHand) {
    // One question about the role however many are waiting on it, and none at all when someone here turned it off themselves.
    await askAboutPath(ctx, need, problem);
    // Someone in line keeps their place: when the path is on again, the line moves in the same order.
    if (route.state === "capacity") return at({ state: "capacity", code: `policy_${problem.code}`, who: "owner", what: "Meets every requirement. In line for an opening.", blocker: `${problem.words} Nothing more is offered until that's settled.`, checkIn: DAY });
    return at({ state: "exception", code: `policy_${problem.code}`, who: "owner", what: problem.words, blocker: problem.kind === "stale" ? "Nothing more is offered until an Owner reviews the role's hiring path and approves it again." : "Nothing more is offered while it's off.", checkIn: DAY });
  }

  // The person: someone we can't be sure of, or can't write to, is never offered work by code.
  if (applicant.doNotContact) return at(exception("do_not_contact", "office", "They asked not to be contacted.", `${who} asked not to be contacted`, `${who} asked not to be contacted, so nothing is sent. Close the application, or record that they changed their mind.`, "The application was closed, or contact was allowed again"));
  if (!USABLE_CONTACT.includes(application.contact.status) || !application.contact.address || application.contact.bouncedAt !== undefined) return at({ ...exception("contact", "office", "There is no address that reaches them.", `Find a way to reach ${who}`, `Everything else can go on once there is an email address that reaches ${who}.`, "There is an address that reaches them, or the application was closed") });
  if ((applicant.possibleDuplicateOf || (await sharesContact(ctx, applicant))) && !cleared("duplicate")) return at(exception("duplicate", "office", "They may already be on file.", `Is ${who} already on file?`, `Someone with the same name, email or phone is already on file. Check they are a different person before an offer goes out.`, "A person confirmed who this is"));
  // By every address they have used here, not only the one they gave last: starting under one and typing another on the form
  // must not hide a worker already on file. A restriction found under any of them counts.
  const phone = applicant.phone ? `+${applicant.phone}` : undefined;
  const addresses = [...new Set([application.contact.address, applicant.email, ...application.contact.evidence.map((entry) => entry.address)].filter((address): address is string => Boolean(address)).map((address) => address.toLowerCase()))];
  let returning: Doc<"cleaners"> | null = null;
  for (const address of addresses) {
    const found = await existingPerson(ctx, company._id, address, phone);
    if (found && (!returning || (found.rehireRestriction && !returning.rehireRestriction))) returning = found;
  }
  if (returning) {
    const restricted = Boolean(returning.rehireRestriction);
    return at(exception(restricted ? "restricted" : "returning", "owner", restricted ? "There is a rehire restriction on their record." : "They have worked with you before.", `${who} has a worker record already`, `${who} matches ${returning.name}, who is already in your records${restricted ? " with a rehire restriction" : ""}. Recruiter doesn't rehire anyone by itself. Decide the next step yourself.`, "A person decided what happens to this applicant"));
  }
  const elsewhere = (await activeApplicationsOf(ctx, company._id, applicant._id)).find((row) => row._id !== application._id && (row.stage === "offer_sent" || row.stage === "accepted" || row.stage === "onboarding_handoff"));
  if (elsewhere && !cleared("other_role")) return at(exception("other_role", "owner", "They already have an offer or are starting in another role.", `${who} is already being hired for another role`, `Decide whether ${who} should have both roles. Nothing was offered for ${need.title}.`, "A person decided about the second role"));
  if (application.questionSince !== undefined) return at({ state: "exception", code: "question", who: "office", what: `${who} wrote with a question.`, blocker: "Answer it, and Recruiter carries on." });

  // The answers: the approved rules on what they sent in, read again if anything was learned since.
  let evaluation = await latestEvaluation(ctx, application);
  if (!evaluation || isStale(evaluation, application, session) || evaluation.rubricVersion !== policy.rubricVersion) {
    const screened = await screenByRules(ctx, application._id, { trigger: "submitted", actor: RECRUITER });
    evaluation = screened.ok ? screened.evaluation : null;
  }
  if (!evaluation || evaluation.rubricVersion !== policy.rubricVersion) return at(exception("not_screened", "office", "It couldn't be screened by the role's approved rules.", `Review ${who} for ${need.title}`, "This application couldn't be screened by the rules you approved, so nothing was offered. Review it yourself.", "A person decided what happens to this applicant"));
  const match = matchOf(evaluation);
  const review = (code: string, what: string) => at(exception(code, "office", what, `Review ${who} for ${need.title}`, `${what} ${evaluation!.nextStep} Nobody is turned down by Recruiter: you decide.`, "The answer was corrected, or a person decided"));
  // The role's own published requirements and the form's gates hold here too, on the answers as they stand now.
  const basis = await basisFor(ctx, application);
  const own = "why" in basis ? null : evaluate(need, basis.known.answers, application.facts, application.contact.address, basis.fields);
  if (match.requirement === "unmet" || !own || own.results.some((row) => row.fixed && row.outcome === "does_not_meet")) return review("mismatch", "Something the role requires isn't met.");
  if (match.results.some((row) => row.state === "conflicting")) return review("conflict", "Two sources disagree about an answer.");
  if (own.contradictions.length && !cleared("contradiction")) return review("contradiction", own.contradictions.join(" "));
  if (match.requirement === "none") return review("no_requirements", "The role requires nothing, so there is nothing to offer on.");
  if (match.notAsked.length) return review("not_asked", "The application didn't ask everything the role requires.");
  if (nothingApplied(match)) return review("nothing_applied", "Nothing the role requires could be checked.");
  if (match.requirement === "review") return review("person_check", "The role leaves something to a person.");
  if (match.requirement === "unknown") return missing(ctx, { ...x, route }, evaluation);
  if (match.requirement !== "met") return review("unclear", "The result isn't clear.");

  const extra: Partial<Route> = { evaluationId: evaluation._id, eligibleAt: route.eligibleAt ?? now };
  if (byHand) return at({ state: "waiting_owner", code: "offer_by_hand", who: "owner", what: `${who} meets every requirement. Make the offer.`, extra, task: { title: `Offer ${who} the ${need.title} role`, question: `${who} meets every requirement. This role's path leaves each offer to you: draft it and approve sending it.`, done: "The offer was sent, or a person decided otherwise" } });

  // A place. Whoever has waited longest goes first; nobody is passed over for how many points they have.
  const { left, byPolicy } = await openingsOf(ctx, need, now, application._id);
  const places = Math.min(left, policy.seats - byPolicy);
  const eligibleAt = extra.eligibleAt!;
  const ahead = (
    await ctx.db
      .query("hiringRoutes")
      .withIndex("by_company_need_state", (q) => q.eq("companyId", company._id).eq("needId", need._id).eq("state", "capacity").lt("eligibleAt", eligibleAt))
      .take(Math.max(0, places))
  ).filter((row) => row._id !== route._id).length;
  if (places - ahead <= 0) {
    const state = await at({ state: "capacity", who: "recruiter", what: left <= 0 ? "Meets every requirement. Every opening is offered or filled." : policy.seats - byPolicy <= 0 ? "Meets every requirement. The hiring path has brought in as many people as you allowed." : "Meets every requirement. Others are ahead in line.", blocker: "They're offered the next place that opens, in the order they became eligible.", extra, checkIn: DAY });
    // A place is open and someone else is ahead for it: they go now, not at the next look.
    if (places > 0) await fillSoon(ctx, need._id);
    return state;
  }
  return offer(ctx, { ...x, route }, policy, extra);
}

async function missing(ctx: MutationCtx, x: Loaded, evaluation: Doc<"matchEvaluations">): Promise<RouteState> {
  const { route, application, need, applicant, now } = x;
  const who = applicant.name ?? "This applicant";
  const labels = evaluation.results.filter((row) => row.state === "unknown" && row.use === "required").map((row) => row.label).join("; ");
  if (route.clarifiedAt === undefined) {
    const asked = await askMissing(ctx, application, RECRUITER);
    if (asked.outcome === "sent") return put(ctx, route, application, { state: "needs_information", who: "applicant", what: `Asked about: ${labels}.`, checkIn: CLARIFY_WAIT, extra: { clarifiedAt: now } });
    if (asked.outcome === "proposed") return put(ctx, route, application, { state: "needs_information", code: "ask_approval", who: "office", what: `Approve asking about: ${labels}.` });
    return put(ctx, route, application, exception("cannot_ask", "office", `Missing: ${labels}.`, `Ask ${who} what's missing`, `Recruiter couldn't ask: ${asked.detail} Missing for ${need.title}: ${labels}. Ask them yourself and record the answer.`, "The answer was recorded, or a person decided"));
  }
  if (now < route.clarifiedAt + CLARIFY_WAIT) return put(ctx, route, application, { state: "needs_information", who: "applicant", what: `Asked about: ${labels}.`, checkIn: route.clarifiedAt + CLARIFY_WAIT - now });
  // Asked once and not answered. Not answering is not a no, and nobody is asked again by code.
  return put(ctx, route, application, exception("no_answer", "office", `They haven't answered about: ${labels}.`, `${who} hasn't answered`, `Recruiter asked ${who} about ${labels} and has had no answer. Not answering is not a no. Reach them another way, hold them, or decide.`, "The answer was recorded, or a person decided"));
}

/** Takes an opening and sends the approved offer, in one change. Exactly the terms the Owner approved, and nothing read from the role since. */
async function offer(ctx: MutationCtx, x: Loaded, policy: Doc<"hiringPolicies">, extra: Partial<Route>): Promise<RouteState> {
  const { route, application, need, company, applicant, now } = x;
  const who = applicant.name ?? "The applicant";
  const already = await liveOffer(ctx, application);
  if (already) return put(ctx, route, application, exception("offer_exists", "owner", "An offer is already being prepared by hand.", `Finish ${who}'s offer`, `There is already an offer for ${who} that hasn't gone out. Send it or withdraw it.`, "That offer was sent or withdrawn"));
  const settings = recruiterSettings(company);
  const expiresAt = now + settings.offerTtlDays * DAY;
  // An earlier offer's link can never open this one: it is closed first, so a new one is always made.
  await revokeApplicationLinks(ctx, application, "A new offer replaced it.", RECRUITER, "hiring-offer");
  const offerId = await ctx.db.insert("hiringOffers", { companyId: company._id, applicationId: application._id, needId: need._id, terms: policy.terms, status: "sent", policy: { policyId: policy._id, version: policy.version }, sentAt: now, expiresAt, agreement: { status: "not_started" }, createdAt: now });
  const authority = { authority: "standing", policyId: policy._id, policyVersion: policy.version };
  await recordEvent(ctx, { companyId: company._id, type: "offer.drafted", actor: RECRUITER, subject: { table: "hiringOffers", id: offerId }, data: { applicationId: application._id, ...authority } });
  const pending = application.stage === "decision_pending" ? application : await setStage(ctx, application, "decision_pending", RECRUITER, { nextAction: { what: "Send the approved offer", by: "recruiter" } });
  const link = await issueApplicantLink(ctx, { application: pending, purpose: "hiring-offer", expiresAt, actor: RECRUITER });
  const email = offerEmail(partsFor(company, settings.fromName, applicant, policy.terms.role));
  const message = await queueApplicantMessage(ctx, { company, application: pending, applicant, purpose: "hiring_offer", channel: "email", subject: email.subject, body: email.body, link, dedupeKey: `offer:${offerId}`, actor: RECRUITER });
  if (message.status === "not_sent") {
    // Nothing was promised, so the place is free again and a person sees why.
    await takeBack(ctx, offerId, pending, "The offer could not be sent.");
    return put(ctx, route, (await ctx.db.get(application._id))!, exception("delivery", "office", "The offer couldn't be sent.", `The offer to ${who} couldn't be sent`, `${message.problem ?? "It could not be sent."} Nothing was sent and no opening is held. Fix that and resume the path for ${who}, or send the offer yourself.`, "The offer can be sent, or a person decided"));
  }
  await recordEvent(ctx, { companyId: company._id, type: "offer.sent", actor: RECRUITER, subject: { table: "hiringOffers", id: offerId }, data: { applicationId: application._id, ...authority } });
  await setStage(ctx, pending, "offer_sent", RECRUITER, { nextAction: { what: "Accept or decline the offer", by: "applicant", dueAt: expiresAt } });
  // The review a person would have done is no longer needed. Settled by the path, never as if someone did it.
  for (const what of ["review", "decision"]) await settleTask(ctx, application, what, "They met every requirement, and the offer you approved for the role was sent under its hiring path.", SYSTEM);
  const level = await authorityFor(ctx, company._id, STANDING_OFFER);
  if (level.kind === "level") await reportAction(ctx, { companyId: company._id, agent: "recruiter", action: STANDING_OFFER, level: level.level, subject: { table: "hiringOffers", id: offerId }, ref: offerId, stage: "queued", kind: "standing_offer", data: { applicationId: application._id } });
  return put(ctx, route, application, { state: "offer_sending", who: "recruiter", what: "The offer is with the email service.", checkIn: HOUR, extra: { ...extra, offerId } });
}

/** An offer that never went, or that ran out: it is ended, its link closed and the opening free, once. */
async function takeBack(ctx: MutationCtx, offerId: Id<"hiringOffers">, application: Doc<"applications">, why: string, status: "withdrawn" | "expired" = "withdrawn"): Promise<void> {
  const row = await ctx.db.get(offerId);
  if (!row || row.status !== "sent") return;
  await ctx.db.patch(offerId, { status });
  await revokeApplicationLinks(ctx, application, why, RECRUITER, "hiring-offer");
  await recordEvent(ctx, { companyId: row.companyId, type: `offer.${status}`, actor: RECRUITER, subject: { table: "hiringOffers", id: offerId }, data: { applicationId: application._id, ...(row.policy ? { authority: "standing", policyId: row.policy.policyId, policyVersion: row.policy.version } : {}) } });
  await fillSoon(ctx, row.needId);
}

/** While an offer is out: what became of its email, and its last day. Turning the path off never takes a sent offer back. */
async function watchOffer(ctx: MutationCtx, x: Loaded): Promise<RouteState> {
  const { route, application, need, company, applicant, now } = x;
  const who = applicant.name ?? "The applicant";
  const current = await liveOffer(ctx, application);
  const at = (next: Standing) => put(ctx, route, application, next);
  if (!current || current.status !== "sent") return at(exception("offer_missing", "owner", "There is no open offer.", `Check ${who}'s offer`, "The application says an offer is out, and there isn't one that can be answered.", "The offer or the application was corrected"));
  if (current.expiresAt !== undefined && now >= current.expiresAt) {
    await takeBack(ctx, current._id, application, "The offer's last day passed.", "expired");
    await setStage(ctx, application, "decision_pending", RECRUITER, { nextAction: { what: "They didn't answer the offer in time. Reach them, or close the application.", by: "owner", dueAt: now + 2 * DAY } });
    return put(ctx, route, (await ctx.db.get(application._id))!, { state: "ended", code: "offer_expired", who: "nobody", what: "The offer's last day passed without an answer." });
  }
  const message = await messageByKey(ctx, company._id, `offer:${current._id}`);
  if (message?.status === "not_sent" && current.policy) {
    // Refused as it was about to go (an opt-out, changed pay, the path turned off). They never saw it.
    await takeBack(ctx, current._id, application, "The offer was stopped before it went.");
    const back = await setStage(ctx, application, "decision_pending", RECRUITER, { nextAction: undefined });
    const fresh = (await ctx.db.get(route._id))!;
    // Stopped by the path itself being off or out of date: it goes on when that's settled. Anything else waits for a person.
    const off = await policyProblem(ctx, company, need, (await ctx.db.get(current.policy.policyId))!, "deliver", now);
    return put(ctx, fresh, back, exception(off ? `policy_${off.code}` : "delivery", "owner", "The offer was stopped before it went.", `The offer to ${who} didn't go`, `${message.problem ?? "It was stopped."} ${who} never saw it, and no opening is held. Settle that and resume the path for ${who}, or decide yourself.`, "The path was resumed for them, or a person decided"));
  }
  const paused = current.policy ? await policyProblem(ctx, company, need, (await ctx.db.get(current.policy.policyId))!, "offer", now) : null;
  const stands = paused ? "The hiring path is off now, but this offer can still be accepted until its last day." : undefined;
  const soon = current.expiresAt !== undefined ? Math.min(HOUR * 12, current.expiresAt - now) : HOUR * 12;
  if (message && (message.status === "failed" || message.status === "unconfirmed")) {
    // The delivery itself already has its one task (delivery.ts). The place stays held: it may have arrived, and the link works.
    return at({ state: "exception", code: "delivery", who: "office", what: message.status === "unconfirmed" ? "It isn't known whether the offer arrived." : "The offer email didn't go through.", blocker: "Their opening is held until the offer's last day. Check with them before anything else is sent.", checkIn: soon });
  }
  if (!message || message.status === "queued" || message.status === "held" || message.status === "sending") return at({ state: "offer_sending", who: "recruiter", what: message?.status === "held" ? "The offer waits for sending hours." : "The offer is with the email service.", checkIn: HOUR });
  return at({ state: "awaiting_acceptance", who: "applicant", what: message.status === "delivered" ? "The offer arrived. Waiting for their answer." : "The offer was sent. Waiting for their answer.", blocker: stands, checkIn: soon });
}

// ── Onboarding and activation ────────────────────────────────────────────────────────────────────

async function onboard(ctx: MutationCtx, x: Loaded): Promise<RouteState> {
  const { route, application, need, company, applicant, now } = x;
  const at = (next: Standing) => put(ctx, route, application, next);
  const handoff = await ctx.db.query("onboardingHandoffs").withIndex("by_company_application", (q) => q.eq("companyId", company._id).eq("applicationId", application._id)).first();
  const cleaner = handoff ? await ctx.db.get(handoff.cleanerId) : null;
  const who = cleaner?.name ?? applicant.name ?? "The new cleaner";
  if (!handoff || !cleaner || cleaner.companyId !== company._id) return at(exception("no_handoff", "owner", "Their onboarding hasn't started.", `Start ${who}'s onboarding`, `${who} accepted, and their onboarding didn't open. Open it from their application.`, "Their onboarding is open"));
  const extra = { handoffId: handoff._id };
  if (handoff.status === "complete" && cleaner.status === "ready") return at({ state: "activated", who: "nobody", what: "Active.", extra: { ...extra, activatedAt: route.activatedAt ?? now } });
  if (handoff.status === "cancelled") return at({ state: "ended", who: "nobody", code: "cancelled", what: "Their onboarding was cancelled.", extra });
  if (cleaner.rehireRestriction) return at({ ...exception("restricted", "owner", "There is a rehire restriction on their record.", `Decide about ${who}`, `${who} has a rehire restriction. Recruiter never sets one aside: decide in Onboarding & Readiness.`, "An Owner decided"), extra });
  if (cleaner.status !== "onboarding") return at({ ...exception("engagement", "owner", `Their engagement is ${cleaner.status}.`, `Check ${who}'s engagement`, `${who} is ${cleaner.status}, so Recruiter does nothing more here. Someone who was paused or suspended is never made active by it.`, "An Owner decided"), extra });
  if (route.pausedAt !== undefined || application.withPersonSince !== undefined) return at({ state: "exception", code: "paused", who: "office", what: "Paused for this person.", blocker: "Their onboarding link still works. Resume when you're ready.", extra });

  const summary = await readinessSummary(ctx, company, handoff, cleaner, now);
  if (summary.stillNeeded.length) {
    const { office, theirs } = await whoIsNext(ctx, company, handoff, cleaner, now);
    const late = now - handoff.createdAt > STALLED_AFTER;
    if (office.length) return at({ state: "needs_verification", who: "office", code: `verify:${office.map((row) => row.key).join(",")}`, what: `Your office has something to do: ${office.map((row) => row.label).join(", ")}.`, blocker: theirs.length ? `${firstName(who) ?? who} still has: ${theirs.join(", ")}.` : "Recruiter carries on by itself once it's recorded.", extra, checkIn: HOUR, task: { title: `Check ${who}'s onboarding`, question: office.map((row) => `${row.label}: ${row.words}`).join(" "), done: `Recorded: ${office.map((row) => row.label).join(", ")}` } });
    if (late) return at({ ...exception("stalled", "owner", `They accepted and haven't finished: ${theirs.join(", ")}.`, `${who} hasn't finished onboarding`, `${who} accepted more than two weeks ago and still has: ${theirs.join(", ")}. Their place is still theirs. Reach them, or decide.`, "They finished, or a person decided"), extra });
    return at({ state: "onboarding", who: "applicant", what: `They have ${theirs.length === 1 ? "one step" : `${theirs.length} steps`} left: ${theirs.join(", ")}.`, extra, checkIn: HOUR });
  }
  // The role's own work: ready in general isn't ready for this role if one of its services has something open.
  for (const service of need.serviceTypes) {
    const { readiness } = await cleanerReadiness(ctx, company, cleaner, now, { name: service, skills: [] });
    if (readiness.blockers.length) return at({ ...exception("service", "owner", `Not cleared for ${service.replace(/_/g, " ")} work yet.`, `${who} isn't cleared for ${need.title}`, `Everything general is done. For ${service.replace(/_/g, " ")} work they still need: ${readiness.blockers.map((row) => row.label).join(", ")}.`, "The requirement was met or changed"), extra });
  }
  const policy = await policyFor(ctx, need);
  // The approval has to be one that covers this person, as for an offer: one given after they applied says it adds nobody.
  const covered = policy ? coveredBy(policy, application, await sessionOf(ctx, application)) : false;
  const problem = !policy
    ? { code: "ended", kind: "stopped" as const, words: "The role's hiring path was ended." }
    : !covered
      ? { code: "not_covered", kind: "stopped" as const, words: "The role's hiring path was approved again after they applied, so it doesn't cover them." }
      : await policyProblem(ctx, company, need, policy, "activate", now);
  const { left } = await openingsOf(ctx, need, now, application._id);
  const over = left <= 0 ? { code: "over", kind: "stopped" as const, words: "The role has fewer openings now than people starting." } : null;
  const stopped = problem ?? over;
  if (!policy || stopped) {
    return at({ state: "waiting_owner", who: "owner", code: `ready_${stopped?.code ?? "review"}`, what: `${who} is ready for work.`, blocker: stopped && stopped.code !== "not_given" ? `${stopped.words} You approve this one.` : undefined, extra, task: { title: `Approve ${who} as ready`, question: `Everything ${who} needs before work is done.${stopped && stopped.code !== "not_given" ? ` ${stopped.words}` : ""} Approve their readiness so Dispatch can consider them.`, done: "An Owner approved their readiness, or decided otherwise" } });
  }
  await makeReady(ctx, { company, handoff, cleaner, summary, by: { kind: "policy", policy } });
  const level = await authorityFor(ctx, company._id, ACTIVATE);
  if (level.kind === "level") await reportAction(ctx, { companyId: company._id, agent: "recruiter", action: ACTIVATE, level: level.level, subject: { table: "cleaners", id: cleaner._id }, ref: handoff._id, stage: "completed", kind: "activation", data: { applicationId: application._id } });
  await welcome(ctx, company, handoff, (await ctx.db.get(cleaner._id))!);
  return put(ctx, (await ctx.db.get(route._id))!, (await ctx.db.get(application._id))!, { state: "activated", who: "nobody", what: "Active. Dispatch can consider them for visits that fit.", extra: { ...extra, activatedAt: now } });
}

/** What is left before work, by who has to do it. An upload waiting to be checked is the office's; a step sent back is theirs. */
async function whoIsNext(ctx: MutationCtx, company: Doc<"companies">, handoff: Doc<"onboardingHandoffs">, cleaner: Doc<"cleaners">, now: number): Promise<{ office: { key: string; label: string; words: string }[]; theirs: string[] }> {
  const { readiness, definitions, onboarding } = await cleanerReadiness(ctx, company, cleaner, now);
  const office: { key: string; label: string; words: string }[] = [];
  const theirs: string[] = [];
  for (const view of readiness.blockers) {
    const def = definitions.find((row) => row.key === view.key);
    const words = (def ? officeWords(def) : null) ?? "Someone in your office checks it.";
    if (view.kind === "agreement") {
      let agreement = await agreementForWorker(ctx, company, cleaner, onboarding);
      let why: string | null = null;
      if (!agreement) {
        // Signed ahead for the role: Recruiter sends it. Anything the approval doesn't cover is the office's, with the reason.
        const sent = await sendStanding(ctx, company, handoff);
        if (sent.state === "sent") agreement = await agreementForWorker(ctx, company, cleaner, onboarding);
        else if (sent.state === "no" && (await standingFor(ctx, { _id: handoff.needId, companyId: company._id }))) why = sent.words;
      }
      const waitingOnThem = agreement?.request && agreement.signer && !agreement.signer.signature;
      const onItsWay = agreement?.agreement.standing !== undefined && agreement.agreement.workflow === "sent" && !agreement.signer;
      if (waitingOnThem || onItsWay) theirs.push(view.label);
      else office.push({ key: view.key, label: view.label, words: agreement?.signer?.signature ? "They signed. Sign it for the company." : `${why ? `${why} ` : ""}Prepare their agreement and send it to them to sign.` });
    } else if (view.state === "submitted" || view.state === "awaiting_review") office.push({ key: view.key, label: view.label, words });
    else if (view.state !== "needs_changes" && view.kind !== "availability" && view.kind !== "service_areas" && def && !def.cleanerCompletes) office.push({ key: view.key, label: view.label, words });
    else theirs.push(view.label);
  }
  // Kept on the hiring record and nowhere on the worker's: only a person can record those.
  for (const row of handoff.requirements) if (row.status === "outstanding" && !readiness.requirements.some((view) => view.key === row.key)) office.push({ key: row.key, label: row.label, words: "Someone in your office records it." });
  return { office, theirs };
}

/** One welcome, where the company allows Recruiter to write to new cleaners and they agreed to be written to. Failing to send it undoes nothing. */
async function welcome(ctx: MutationCtx, company: Doc<"companies">, handoff: Doc<"onboardingHandoffs">, cleaner: Doc<"cleaners">): Promise<void> {
  const authority = await authorityFor(ctx, company._id, ONBOARDING_CONTACT);
  if (authority.kind !== "level" || rank(authority.level) <= rank("propose")) return;
  const channel = await preferredContactChannel(ctx, cleaner, ["email", "sms"]);
  if (!channel) return;
  const first = firstName(cleaner.name);
  await queueCleanerMessage(ctx, {
    company, cleaner, channel, purpose: "worker_welcome", agent: "recruiter", actor: RECRUITER,
    subject: `You're all set with ${company.name}`,
    body: `${company.name}: ${first ? `Welcome, ${first}. ` : "Welcome. "}Everything we needed before your first job is done. We'll offer you visits that fit the days, hours and areas you gave us. Being set up isn't a promise of a particular amount of work.${channel === "sms" ? " Reply STOP to opt out." : ""}`,
    dedupeKey: `recruiter.welcome:${handoff._id}`,
  });
}

// ── The role's one question ──────────────────────────────────────────────────────────────────────

const pathKey = (needId: Id<"hiringNeeds">) => `recruiter.path:${needId}`;

/** A permission that ran out or no longer matches the role opens one task for the role, once, whoever finds it. */
export async function askAboutPath(ctx: MutationCtx, need: Doc<"hiringNeeds">, problem: PolicyProblem): Promise<void> {
  if (problem.kind !== "stale") return;
  const key = pathKey(need._id);
  if (await liveTaskByKey(ctx, need.companyId, key)) return;
  const now = Date.now();
  const question = `${problem.words} Applicants who meet every requirement are waiting, and nothing more is offered. Review the hiring path for ${need.title} and approve it again, or go back to interviews.`;
  const taskId = await openTask(ctx, { companyId: need.companyId, agent: "recruiter", title: `Review the hiring path for ${need.title}`.slice(0, 200), nextAction: question.slice(0, 500), dueAt: now + DAY, completionCondition: "An Owner approved the hiring path again, or went back to interviews", about: { table: "hiringNeeds", id: need._id }, key, actor: RECRUITER });
  await setTaskState(ctx, (await ctx.db.get(taskId))!, "needs_decision", { openQuestion: question.slice(0, 1000), dueAt: now + DAY, withPersonSince: now }, RECRUITER);
}

export async function settlePath(ctx: MutationCtx, need: Pick<Doc<"hiringNeeds">, "_id" | "companyId">, outcome: string, actor: Actor): Promise<void> {
  const task = await liveTaskByKey(ctx, need.companyId, pathKey(need._id));
  if (task) await setTaskState(ctx, task, "done", { outcome, closedAt: Date.now() }, actor);
}

// ── The line for an opening ──────────────────────────────────────────────────────────────────────

/**
 * An opening may have come free: whoever is first in line is looked at, in a change of their own. And once more shortly
 * after, insisting: nothing on a record would show that this one was lost, and the line would wait for its next look.
 */
export async function fillSoon(ctx: MutationCtx, needId: Id<"hiringNeeds">): Promise<void> {
  await ctx.scheduler.runAfter(0, internal.hiringPath.fill, { needId });
  await ctx.scheduler.runAfter(followIn(), internal.hiringPath.insist, { needId });
}

/** Everyone still on a role's path is looked at again: something about the role, its permission or the company's switch changed. */
export async function recheckRole(ctx: MutationCtx, need: Pick<Doc<"hiringNeeds">, "_id" | "companyId">): Promise<void> {
  // A role that never had a path has nobody on one.
  const any = await ctx.db.query("hiringPolicies").withIndex("by_company_need_version", (q) => q.eq("companyId", need.companyId).eq("needId", need._id)).first();
  if (any) await ctx.scheduler.runAfter(0, internal.hiringPath.recheck, { needId: need._id });
}

/** A person took the application off the path: what they decided stands, and nothing more happens by itself. */
export async function leaveRoute(ctx: MutationCtx, application: Doc<"applications">, words: string, code = "person"): Promise<void> {
  const route = await routeOf(ctx, application._id);
  if (!route || !isLive(route)) return;
  const now = Date.now();
  await ctx.db.patch(route._id, { state: "manual", what: words, who: "nobody", code, blocker: undefined, checkedAt: now, updatedAt: now });
  const task = await liveTaskByKey(ctx, application.companyId, `recruiter.route:${application._id}`);
  if (task) await setTaskState(ctx, task, "done", { outcome: words.slice(0, 1000), closedAt: now }, SYSTEM);
  await recordEvent(ctx, { companyId: application.companyId, type: "hiring_path.manual", actor: SYSTEM, subject: { table: "applications", id: application._id }, data: { from: route.state, code } });
  await syncSearch(ctx, application._id);
}
