/**
 * The Owner's standing permission for one role's hiring path. It is given once, by the Owner, for exactly what they were
 * shown: the role, the pay and terms, the rules, the application, the onboarding, how many people and until when. It is
 * two permissions, never one: sending the approved offer, and making a ready worker active.
 *
 * It ends by itself. If anything it names changes, if the Owner who gave it is no longer an Owner, if Recruiter is paused,
 * if either permission is turned down in Agent Controls, or on its last day, nothing more is offered or activated until an
 * Owner approves again. What was already promised stands: an offer someone can accept stays open, and nobody accepted is
 * undone.
 *
 * A person's own offers and approvals are untouched by any of this (lib/recruiter/offers.ts, handoff.ts).
 */
import type { Doc, Id } from "../../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../../_generated/server";
import { sha256 } from "../../agreements/hash";
import { authorityFor } from "../../authority";
import { agreementTypeFor, companyDefinitions, companyOnboarding } from "../../cleaners/records";
import { resolveFor, type Definition } from "../../cleaners/settings";
import { linksConfigured } from "../../dispatch/links";
import { managedRepliesReady } from "../../email/managed";
import { emailProvider } from "../../messaging/email";
import { rank } from "../../permissionCatalog";
import { highlevelEmailProvider } from "../../quo/route";
import { canonical } from "../../services/store";
import { formForNeed, type FormPin } from "../forms";
import { payWords } from "../offers";
import { DECLINE_FIXED } from "../decisions";
import { DAY, recruiterSettings } from "../settings";
import { standingFor, standingProblem } from "./agreement";
import { openingsOf } from "./capacity";
import type { Path } from "./schema";
import { matchingAvailable, matchingOn, rubricHash, rubricInForce } from "./store";

type Ctx = QueryCtx | MutationCtx;

export const STANDING_OFFER = "recruiter.send_standing_offer";
export const ACTIVATE = "recruiter.activate_worker";

/**
 * The deployment's switch for the automatic path, apart from screening's own. Selestial's published Privacy Policy and
 * Security Overview say no agent decides who is hired; they would have to change first (docs/recruiter/15, "Release").
 */
export const autoHiringAvailable = () => matchingAvailable() && process.env.RECRUITER_AUTO_HIRING === "on";
export const autoHiringOn = (company: Pick<Doc<"companies">, "recruiter">) => autoHiringAvailable() && matchingOn(company) && company.recruiter?.autoHiring === true;

export const PATH_WORDS: Record<Path, { name: string; words: string }> = {
  interview_review: { name: "Interview and review", words: "You interview, approve each offer and approve readiness." },
  skip_interview_review: { name: "Skip interview, review activation", words: "Recruiter sends your approved offer to applicants who meet every requirement. You approve each new cleaner before they can work." },
  skip_interview_auto: { name: "Skip interview, activate automatically", words: "Recruiter sends your approved offer to applicants who meet every requirement, and makes them active once every check needed for work is done." },
};

/** The newest permission for a role that hasn't been replaced or taken back. It may be paused, or no longer hold. */
export async function policyFor(ctx: Ctx, need: Pick<Doc<"hiringNeeds">, "_id" | "companyId">): Promise<Doc<"hiringPolicies"> | null> {
  const latest = await ctx.db
    .query("hiringPolicies")
    .withIndex("by_company_need_version", (q) => q.eq("companyId", need.companyId).eq("needId", need._id))
    .order("desc")
    .first();
  return latest && (latest.status === "active" || latest.status === "paused") ? latest : null;
}

// ── What a permission is bound to ────────────────────────────────────────────────────────────────

/** `maySendOffer: false` skips the interview and still leaves each offer for a person to send. */
export type Asked = { path: Path; startConditions: string; expectations: string; seats: number; days: number; maySendOffer?: boolean };
export type Binding = Pick<Doc<"hiringPolicies">, "path" | "maySendOffer" | "mayActivate" | "terms" | "rubricVersion" | "rubricHash" | "form" | "onboardingVersion" | "onboardingHash" | "agreementType" | "agreement" | "seats"> & { days: number };

/** The parts read from the role and its records as they are now. The same parts are read again before every step. */
async function currentParts(ctx: Ctx, company: Doc<"companies">, need: Doc<"hiringNeeds">) {
  const rules = await rubricInForce(ctx, company, need);
  const { pin } = await formForNeed(ctx, need);
  const onboarding = await companyOnboarding(ctx, company._id);
  // What a new worker of this kind has to finish before work, as the company has it set now.
  const steps = (await companyDefinitions(ctx, company)).filter((row) => row.appliesTo.includes(need.engagement)).map((row) => resolveFor(row, need.engagement)).map((row) => ({ key: row.key, kind: row.kind, effect: row.effect, reviewer: row.reviewer, byWorker: row.cleanerCompletes, officeReview: row.officeReview ?? false, services: row.forServices, days: row.validForDays ?? null }));
  return { rules, form: pin as FormPin | null, onboardingVersion: onboarding.version, onboardingHash: sha256(canonical(steps)), agreementType: agreementTypeFor({ kind: "agreement" }, need.engagement, onboarding) ?? "*", standing: await standingFor(ctx, need) };
}

/** `replaces`: the permission in force when this was shown. Pressing Approve twice is one approval; approving again later is a new one. */
export const bindingHash = (binding: Binding, replaces: number) => sha256(canonical({ ...binding, replaces }));

export type Blocker = { code: string; words: string; href?: string };

/** What an owner sees before approving: what it covers, what stops it, what the office still does, and the exact hash it binds. */
export async function proposePolicy(ctx: Ctx, company: Doc<"companies">, need: Doc<"hiringNeeds">, asked: Asked, now: number): Promise<{ binding: Binding | null; hash: string | null; blockers: Blocker[]; office: OfficeStep[]; notes: string[] }> {
  const parts = await currentParts(ctx, company, need);
  const blockers: Blocker[] = [];
  const add = (code: string, words: string, href?: string) => blockers.push({ code, words, ...(href ? { href } : {}) });
  const skips = asked.path !== "interview_review";
  const rolePage = "/app/agents/recruiter/hiring-setup#roles";
  if (skips) {
    if (!autoHiringAvailable()) add("unavailable", "Automatic hiring isn't available on Selestial yet.");
    else if (!autoHiringOn(company)) add("company_off", "Automatic hiring is off for your company. Turn it on in Recruiter's settings first.", "/app/agents/recruiter/hiring-setup#rules");
    if (company.pausedAgents.includes("recruiter")) add("paused", "Recruiter is paused.");
    if (need.status !== "open") add("role_closed", `${need.title} is ${need.status}. Open it first.`, rolePage);
    if (!need.compensation) add("no_pay", "There is no approved pay for this role, so no offer can say what it pays.", rolePage);
    if (!parts.rules) add("no_rules", "This role has no approved screening. Recruiter only offers on requirements you approved.", rolePage);
    else {
      const rules = parts.rules.rubric.rules;
      if (!rules.some((rule) => rule.use === "required")) add("no_requirements", "Nothing is required yet. With no requirement, everyone who applies would get an offer.", rolePage);
      if (parts.rules.form?.formId !== parts.form?.formId || parts.rules.form?.version !== parts.form?.version) add("form_changed", "The application changed after its screening was approved. Review and approve the screening again.", rolePage);
      // Something the role leaves to a person, that the approved rules don't cover, can't be skipped quietly.
      for (const criterion of need.criteria) {
        if (criterion.test.kind === "person_reviews" && !rules.some((rule) => rule.field === criterion.field)) add("person_criterion", `"${criterion.label}" is set for a person to judge. Cover it in the role's screening, or remove it.`, rolePage);
      }
      const manual = rules.filter((rule) => rule.use === "manual");
      if (manual.length) add("manual_rule", `A person checks ${manual.map((rule) => `"${rule.label}"`).join(", ")} for every applicant, so nobody would get an offer without you. Make ${manual.length === 1 ? "it" : "them"} a requirement an answer can meet, or keep the interview path.`, rolePage);
    }
    const cannotSend = await sendingProblem(ctx, company);
    if (cannotSend) add("cannot_send", cannotSend, "/app/agents/recruiter/hiring-setup");
    const decline = await authorityFor(ctx, company._id, DECLINE_FIXED);
    const fixed = need.criteria.filter((criterion) => criterion.fixed);
    if (fixed.length && decline.kind === "level" && rank(decline.level) > rank("propose")) add("automatic_decline", `Recruiter may turn applicants down by itself on ${fixed.map((row) => `"${row.label}"`).join(", ")}. On this path a mismatch comes to you instead, so the two disagree. Set “Decline an applicant…” to Ask me first, or keep the interview path.`, "/app/settings/agents?agent=recruiter");
    const { left } = await openingsOf(ctx, need, now);
    if (!Number.isInteger(asked.seats) || asked.seats < 1) add("seats", "Say how many people it may bring in, one or more.");
    else if (asked.seats > need.openings) add("seats", `The role has ${need.openings} opening${need.openings === 1 ? "" : "s"}. It can't bring in ${asked.seats}.`);
    if (left === 0) add("full", "Every opening is already offered or filled. Add openings first.", rolePage);
    if (!Number.isInteger(asked.days) || asked.days < 1 || asked.days > 365) add("days", "Choose how long it lasts, from 1 day to a year.");
  }
  // Signed ahead and still good: Recruiter prepares, sends and signs it, so the office has nothing to do about it.
  const ahead = parts.standing && !(await standingProblem(ctx, company, need, parts.standing, "prepare", now)) ? parts.standing : null;
  const office = skips ? (await officeSteps(ctx, company, need.engagement)).filter((step) => step.kind !== "agreement" || !ahead) : [];
  const notes: string[] = [];
  if (skips) {
    if (!asked.startConditions.trim()) notes.push("The offer won't say when they start.");
    if (!asked.expectations.trim()) notes.push("The offer won't say what you expect of them.");
    if (office.length) notes.push(`${office.length === 1 ? "One step needs" : `${office.length} steps need`} your office for each person. Recruiter waits there and carries on by itself afterwards.`);
  }
  if (!skips || !need.compensation || !parts.rules) {
    return { binding: null, hash: null, blockers, office, notes };
  }
  const binding: Binding = {
    path: asked.path,
    maySendOffer: asked.maySendOffer !== false,
    mayActivate: asked.path === "skip_interview_auto",
    terms: { role: need.title, engagement: need.engagement, pay: need.compensation.pay, startConditions: asked.startConditions.trim().slice(0, 2000), expectations: asked.expectations.trim().slice(0, 2000) },
    rubricVersion: parts.rules.version,
    rubricHash: rubricHash(parts.rules.rubric),
    form: parts.form,
    onboardingVersion: parts.onboardingVersion,
    onboardingHash: parts.onboardingHash,
    agreementType: parts.agreementType,
    ...(ahead ? { agreement: { standingId: ahead._id, version: ahead.version } } : {}),
    seats: asked.seats,
    days: asked.days,
  };
  return { binding, hash: bindingHash(binding, (await policyFor(ctx, need))?.version ?? 0), blockers, office, notes };
}

/** Why no offer email could go for anyone at this company now, or null. Each applicant's own message is checked again when it is made. */
async function sendingProblem(ctx: Ctx, company: Doc<"companies">): Promise<string | null> {
  if (!linksConfigured()) return "Applicant links aren't set up, so an offer couldn't be answered.";
  const settings = recruiterSettings(company);
  if (!settings.replyTo && !(await managedRepliesReady(ctx, company._id))) return "No reply address is set, so an applicant's reply would reach nobody. Turn on business email in Settings › Email & texting, or connect a hiring inbox first.";
  const mailbox = (await ctx.db.query("mailboxConnections").withIndex("by_company", (q) => q.eq("companyId", company._id)).take(20)).some((row) => row.provider === "gmail" && row.canSend && row.status === "connected");
  if (!mailbox && !emailProvider() && !(await highlevelEmailProvider(ctx, company._id, undefined))) return "Email isn't connected, so no offer could be sent.";
  return null;
}

export type OfficeStep = { key: string; kind: Definition["kind"]; label: string; words: string };

/** The steps every new worker of this kind needs from the office before they can work. Told to the Owner before they approve. */
export async function officeSteps(ctx: Ctx, company: Doc<"companies">, engagement: "contractor" | "employee"): Promise<OfficeStep[]> {
  const out: OfficeStep[] = [];
  for (const def of (await companyDefinitions(ctx, company)).filter((row) => row.appliesTo.includes(engagement)).map((row) => resolveFor(row, engagement))) {
    if (def.effect !== "blocks_assignments" || def.forServices.length) continue;
    const words = officeWords(def);
    if (words) out.push({ key: def.key, kind: def.kind, label: def.label, words });
  }
  return out;
}

export function officeWords(def: Pick<Definition, "kind" | "officeReview" | "cleanerCompletes" | "label">): string | null {
  if (def.kind === "availability" || def.kind === "service_areas") return null;
  if (def.kind === "agreement") return "You prepare and send their agreement, and sign it for the company after they do.";
  if (def.kind === "document") return "Someone in your office checks the document. An upload alone doesn't count.";
  if (def.officeReview) return "Someone in your office checks it after they finish.";
  if (!def.cleanerCompletes) return "Someone in your office records it.";
  return null;
}

// ── Whether it still holds ───────────────────────────────────────────────────────────────────────

export type Step = "offer" | "deliver" | "activate";
/** `stale`: something it names changed, so it needs approving again. `stopped`: someone or something has it off for now. */
export type PolicyProblem = { code: string; kind: "stale" | "stopped"; words: string };

/**
 * Why this permission doesn't cover the step now, or null. Asked before an offer is made, again as its email goes, and
 * again in the change that makes a worker active. Anything unclear is a no.
 */
export async function policyProblem(ctx: Ctx, company: Doc<"companies">, need: Doc<"hiringNeeds">, policy: Doc<"hiringPolicies">, step: Step, now: number): Promise<PolicyProblem | null> {
  const stop = (code: string, words: string): PolicyProblem => ({ code, kind: "stopped", words });
  const stale = (code: string, words: string): PolicyProblem => ({ code, kind: "stale", words });
  if (policy.companyId !== company._id || policy.needId !== need._id) return stop("other_role", "This permission is for another role.");
  if (company.suspendedAt !== undefined || company.closingAt !== undefined) return stop("company_closed", "This company's account isn't active.");
  if (!autoHiringOn(company)) return stop("company_off", "Automatic hiring is off for the company.");
  if (policy.status === "paused") return stop("paused_role", "The role's hiring path is paused.");
  if (policy.status !== "active") return stop("ended", "The role's hiring path was ended or replaced.");
  if (now >= policy.until) return stale("expired", "The role's hiring path reached its last day.");
  const owner = await ctx.db.get(policy.approvedBy);
  if (!owner || owner.companyId !== company._id || owner.status !== "active" || owner.role !== "owner") return stale("approver", "The Owner who approved this path is no longer an Owner here.");
  if (step === "activate" ? !policy.mayActivate : !policy.maySendOffer) return stop("not_given", step === "activate" ? "This path leaves activation to the Owner." : "This path doesn't cover sending offers.");
  const authority = await authorityFor(ctx, company._id, step === "activate" ? ACTIVATE : STANDING_OFFER, now);
  if (authority.kind === "paused") return stop("agent_paused", authority.by === "stop" ? "All agents are stopped." : "Recruiter is paused.");
  if (authority.kind !== "level") return stop("not_entitled", authority.kind === "unavailable" ? authority.why : "Recruiter may not do this.");
  if (rank(authority.level) <= rank("propose")) return stop("permission_off", `“${step === "activate" ? "Make a new cleaner active" : "Send your approved offer"}” isn't on in Agent Controls.`);
  if (need.status !== "open" && step !== "activate") return stop("role_closed", `The role is ${need.status}.`);
  if (step === "activate") return null;
  // An offer goes out only on exactly what was approved. Someone already accepted is judged by the checks for work instead.
  const parts = await currentParts(ctx, company, need);
  if (!need.compensation || canonical(need.compensation.pay) !== canonical(policy.terms.pay)) return stale("pay_changed", "The role's approved pay changed.");
  if (need.engagement !== policy.terms.engagement) return stale("engagement_changed", "The role changed between employee and contractor.");
  if (need.title !== policy.terms.role) return stale("role_renamed", "The role was renamed.");
  if (!parts.rules || parts.rules.version !== policy.rubricVersion || rubricHash(parts.rules.rubric) !== policy.rubricHash) return stale("rules_changed", "The role's screening changed.");
  if (parts.form?.formId !== policy.form?.formId || parts.form?.version !== policy.form?.version) return stale("form_changed", "The role's application changed.");
  if (policy.agreement && parts.standing?._id !== policy.agreement.standingId) return stale("agreement_changed", "The agreement you signed ahead for this role changed or was stopped.");
  if (parts.onboardingVersion !== policy.onboardingVersion || parts.onboardingHash !== policy.onboardingHash || parts.agreementType !== policy.agreementType) return stale("onboarding_changed", "Your onboarding or the agreement new cleaners sign changed.");
  return null;
}

/** Whether an application is one this permission is for: sent in by the applicant after it was approved, on the approved form and rules. */
export function coveredBy(policy: Doc<"hiringPolicies">, application: Doc<"applications">, session: Doc<"formSessions"> | null): boolean {
  return (
    session?.submittedAt !== undefined &&
    session.submittedAt >= policy.from &&
    session.rubric === policy.rubricVersion &&
    session.form?.formId === policy.form?.formId &&
    session.form?.version === policy.form?.version &&
    application.reopenedFrom === undefined
  );
}

/** The permission as a person reads it. */
export function policyWords(policy: Pick<Doc<"hiringPolicies">, "terms" | "seats" | "until" | "maySendOffer" | "mayActivate" | "rubricVersion">, showPay: boolean): string[] {
  return [
    // An offer's pay is the Owner's to see, as on the offers board (platform review P2-034).
    `${policy.terms.engagement === "contractor" ? "Independent contractor" : "Employee"}, ${showPay ? payWords(policy.terms.pay) : "pay shown to the Owner"}`,
    `Up to ${policy.seats} ${policy.seats === 1 ? "person" : "people"}`,
    policy.maySendOffer ? "May send this offer to applicants who meet every requirement" : "May not send offers",
    policy.mayActivate ? "May make them active once every check needed for work is done" : "You approve each person before they can work",
  ];
}

export const POLICY_DAYS = 90;
export const untilFrom = (now: number, days: number) => now + days * DAY;
export type PolicyId = Id<"hiringPolicies">;
