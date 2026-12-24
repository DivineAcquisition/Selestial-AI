/**
 * Recruiter onboarding: the rules and the prepared work (docs/recruiter/13-purchase-onboarding.md).
 *
 * The public functions are in convex/recruiterOnboarding.ts. This file holds what they share and what the
 * tests reach directly: when a company's Recruiter plan counts as verified, how prepared work is queued and
 * retried, what each piece of work makes, and the words of the one notice sent when it settles.
 *
 * Nothing here spends the company's AI credits: the application, the agreement and the message previews are
 * built from Selestial's own templates and the Owner's answers. Nothing is sent to anyone, approved or signed.
 */
import type { Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../_generated/server";
import { insertForm } from "../../applicationForms";
import { verifiedPlan } from "../billing/access";
import { companyIncludesAgent, isFullPlan } from "../billing/catalog";
import type { MemberAccess } from "../builders";
import { createAgreement, hasManualEdits, readiness as agreementReadiness, recordAnswers, archive } from "../agreements/store";
import { VARIABLE_BY_KEY, type Terms } from "../agreements/variables";
import { kitFromTemplate } from "../agreements/templates";
import { roleOf } from "../roles";
import { quickApplyForm } from "./formTemplates";
import { roleBlockers } from "./setup";
import { activeOf, ensureSetup, messagePreviews, publicLink, saveApplication, type SetupCtx } from "./setupWork";
import { byMember, recordEvent } from "../events";
import { NO_LINK_ORIGIN } from "../dispatch/links";
import { PREP_KEYS, type PrepKey, type PrepState, type PrepTask } from "./onboardingSchema";

export const LEASE_MS = 2 * 60 * 1000;
export const MAX_ATTEMPTS = 3;
const BACKOFF_MS = 30 * 1000;

/** 30 s, 60 s, 120 s: the wait before attempt n + 1. */
export const backoff = (attempts: number) => BACKOFF_MS * 2 ** Math.max(0, attempts - 1);

/** The company's verified plan includes Recruiter. A checkout return, a URL or a browser value never counts. */
export function recruiterVerified(company: Pick<Doc<"companies">, "plan"> & Partial<Pick<Doc<"companies">, "agentBonuses">>): boolean {
  const plan = verifiedPlan(company);
  return plan !== null && companyIncludesAgent(plan, company.agentBonuses, "recruiter");
}

/** On a full-platform plan Recruiter is inside the company's own setup, so a Recruiter purchase record never leads it. */
export function onFullPlan(company: Pick<Doc<"companies">, "plan">): boolean {
  const plan = verifiedPlan(company);
  return plan !== null && isFullPlan(plan);
}

/**
 * The company's Recruiter onboarding, as it applies now. A record still waiting for a Recruiter purchase doesn't
 * apply once the company is on a full-platform plan (it bought Operate or Expand after visiting the Recruiter page).
 */
export function appliesTo(row: Pick<Doc<"recruiterOnboardings">, "status">, company: Pick<Doc<"companies">, "plan">): boolean {
  return !(row.status === "purchase" && onFullPlan(company));
}

export async function onboardingOf(ctx: QueryCtx, companyId: Id<"companies">): Promise<Doc<"recruiterOnboardings"> | null> {
  return ctx.db
    .query("recruiterOnboardings")
    .withIndex("by_company", (q) => q.eq("companyId", companyId))
    .first();
}

/** The status the record really has: a purchase whose plan billing has since verified is in progress. */
export function effectiveStatus(row: Pick<Doc<"recruiterOnboardings">, "status">, company: Pick<Doc<"companies">, "plan"> & Partial<Pick<Doc<"companies">, "agentBonuses">>): Doc<"recruiterOnboardings">["status"] {
  if (row.status === "purchase" && recruiterVerified(company) && !onFullPlan(company)) return "in_progress";
  return row.status;
}

/** Preparation acts as the Owner who started, or another active Owner if they have gone. */
export async function ownerFor(ctx: QueryCtx, row: { companyId: Id<"companies">; startedBy: Id<"members"> | null }): Promise<Doc<"members"> | null> {
  const started = row.startedBy ? await ctx.db.get(row.startedBy) : null;
  if (started && started.companyId === row.companyId && started.status === "active" && roleOf(started.role) === "owner") return started;
  const members = await ctx.db
    .query("members")
    .withIndex("by_company", (q) => q.eq("companyId", row.companyId))
    .take(200);
  return members.find((m) => m.status === "active" && roleOf(m.role) === "owner") ?? null;
}

/** Adopts what the company already has: the Owner's setup workspace, or its newest role. Never replaces anything. */
export async function adoptExisting(ctx: MutationCtx & MemberAccess): Promise<Id<"recruiterSetups"> | undefined> {
  const mine = await ctx.db
    .query("recruiterSetups")
    .withIndex("by_company_member", (q) => q.eq("companyId", ctx.companyId).eq("createdBy", ctx.member._id))
    .first();
  if (mine?.needId) return mine._id;
  let need: Doc<"hiringNeeds"> | null = null;
  for (const status of ["open", "draft", "paused"] as const) {
    need = await ctx.db
      .query("hiringNeeds")
      .withIndex("by_company_status", (q) => q.eq("companyId", ctx.companyId).eq("status", status))
      .order("desc")
      .first();
    if (need) break;
  }
  if (!need) return mine?._id;
  const setup = mine ?? (await ensureSetup(asSetup(ctx)));
  await ctx.db.patch(setup._id, { needId: need._id, formId: need.formId ?? setup.formId, updatedAt: Date.now() });
  return setup._id;
}

/** Starts (or finds) the company's Recruiter onboarding. Safe to call on every visit. */
export async function beginOnboarding(ctx: MutationCtx & MemberAccess, origin: Doc<"recruiterOnboardings">["origin"], now = Date.now()): Promise<Doc<"recruiterOnboardings"> | null> {
  const verified = recruiterVerified(ctx.company);
  const found = await onboardingOf(ctx, ctx.companyId);
  // A full-platform company has Recruiter inside its own setup: this guided setup is never forced on it.
  const plan = verifiedPlan(ctx.company);
  if (!found && plan !== null && isFullPlan(plan)) return null;
  if (found) {
    if (!appliesTo(found, ctx.company)) return null;
    if (found.status === "purchase" && verified) {
      await ctx.db.patch(found._id, { status: "in_progress", milestones: { ...found.milestones, verifiedAt: now }, revision: found.revision + 1, updatedAt: now });
      await recordEvent(ctx, { companyId: ctx.companyId, type: "recruiter_onboarding.verified", actor: byMember(ctx), subject: { table: "companies", id: ctx.companyId } });
    }
    return (await ctx.db.get(found._id))!;
  }
  const setupId = await adoptExisting(ctx);
  const id = await ctx.db.insert("recruiterOnboardings", {
    companyId: ctx.companyId,
    status: verified ? "in_progress" : "purchase",
    stage: "company",
    startedBy: ctx.member._id,
    origin,
    setupId,
    answers: { later: [] },
    version: 1,
    revision: 1,
    tasks: [],
    milestones: { startedAt: now, ...(verified ? { verifiedAt: now } : {}) },
    updatedAt: now,
  });
  await recordEvent(ctx, { companyId: ctx.companyId, type: "recruiter_onboarding.started", actor: byMember(ctx), subject: { table: "companies", id: ctx.companyId }, data: { origin, verified } });
  return (await ctx.db.get(id))!;
}

// ── Billing confirms a purchase ─────────────────────────────────────────────────────────────────

/**
 * Called by billing sync once Autumn's record has been copied onto the company. A purchase made on the
 * Recruiter path moves into the guided setup here, even if the Owner closed the tab before it was confirmed.
 */
export async function onPlanSynced(ctx: MutationCtx, companyId: Id<"companies">, now = Date.now()) {
  const row = await onboardingOf(ctx, companyId);
  if (!row || row.status !== "purchase") return;
  const company = await ctx.db.get(companyId);
  if (!company || !recruiterVerified(company) || onFullPlan(company)) return;
  await ctx.db.patch(row._id, { status: "in_progress", milestones: { ...row.milestones, verifiedAt: now }, revision: row.revision + 1, updatedAt: now });
  await recordEvent(ctx, { companyId, type: "recruiter_onboarding.verified", actor: { kind: "system" }, subject: { table: "companies", id: companyId }, data: { source: "billing_sync" } });
}

// ── The queue ───────────────────────────────────────────────────────────────────────────────────

const QUEUED_WORDS: Record<PrepKey, string> = {
  application: "Preparing your application",
  agreement: "Preparing your workforce agreement",
  messages: "Preparing your hiring messages",
};

/**
 * Queues every task for `version`. A task already done for this version is left alone, and one running now
 * keeps its lease: it notices the newer version when it finishes and is queued again then.
 */
export function queueAll(tasks: PrepTask[], version: number, now: number): PrepTask[] {
  return PREP_KEYS.map((key) => {
    const task = tasks.find((row) => row.key === key);
    if (task && task.version === version && task.state !== "failed") return task;
    if (task && task.state === "working" && (task.leaseUntil ?? 0) > now) return task;
    return { key, state: "queued" as const, version, attempts: 0, nextAt: now, words: QUEUED_WORDS[key], missing: task?.missing ?? [], updatedAt: now };
  });
}

/** One task by key, queued again now (the Owner pressed Retry). */
export function queueOne(tasks: PrepTask[], key: PrepKey, version: number, now: number): PrepTask[] {
  return tasks.map((task) => (task.key === key ? { ...task, state: "queued" as const, version, attempts: 0, nextAt: now, leaseUntil: undefined, problem: undefined, words: QUEUED_WORDS[key], updatedAt: now } : task));
}

/** The earliest moment the sweep should look at the record again, or undefined when nothing waits. */
export function nextAtOf(tasks: PrepTask[]): number | undefined {
  const times = tasks.flatMap((task) => (task.state === "queued" || task.state === "retrying" ? [task.nextAt ?? 0] : task.state === "working" ? [task.leaseUntil ?? 0] : []));
  return times.length ? Math.min(...times) : undefined;
}

const TERMINAL: readonly PrepState[] = ["ready", "needs_info", "failed"];
/** Every task has finished its work for the current version (successfully or not). */
export function settled(tasks: PrepTask[], version: number): boolean {
  return tasks.length === PREP_KEYS.length && tasks.every((task) => task.version === version && TERMINAL.includes(task.state));
}

/** Claims a task to run it now. Null when it is done, running elsewhere, not due, or for an older version. */
export function claim(tasks: PrepTask[], key: PrepKey, version: number, now: number): PrepTask[] | null {
  const task = tasks.find((row) => row.key === key);
  if (!task || task.version !== version) return null;
  if (task.state === "working" && (task.leaseUntil ?? 0) > now) return null;
  if (task.state !== "queued" && task.state !== "retrying" && task.state !== "working") return null;
  return tasks.map((row) => (row.key === key ? { ...row, state: "working" as const, leaseUntil: now + LEASE_MS, attempts: row.attempts + 1, updatedAt: now } : row));
}

export type Outcome = { state: "ready" | "needs_info"; words: string; missing: string[] };

/** Writes what a run made. A run for an older version is queued again for the current one instead. */
export function finish(tasks: PrepTask[], key: PrepKey, version: number, currentVersion: number, outcome: Outcome, now: number): PrepTask[] {
  return tasks.map((row) => {
    if (row.key !== key) return row;
    if (version !== currentVersion) return { ...row, state: "queued" as const, version: currentVersion, attempts: 0, nextAt: now, leaseUntil: undefined, problem: undefined, updatedAt: now };
    return { ...row, state: outcome.state, words: outcome.words, missing: outcome.missing, leaseUntil: undefined, nextAt: undefined, problem: undefined, updatedAt: now };
  });
}

/** Records a failed run: tried again by itself with a growing wait, then left for the Owner to retry. */
export function fail(tasks: PrepTask[], key: PrepKey, problem: string, now: number): { tasks: PrepTask[]; retryIn: number | null } {
  let retryIn: number | null = null;
  const next = tasks.map((row) => {
    if (row.key !== key) return row;
    if (row.attempts < MAX_ATTEMPTS) {
      retryIn = backoff(row.attempts);
      return { ...row, state: "retrying" as const, nextAt: now + retryIn, leaseUntil: undefined, problem, words: "Trying again shortly", updatedAt: now };
    }
    return { ...row, state: "failed" as const, nextAt: undefined, leaseUntil: undefined, problem, words: "Couldn't be prepared", updatedAt: now };
  });
  return { tasks: next, retryIn };
}

// ── The prepared work ───────────────────────────────────────────────────────────────────────────

export type PrepCtx = MutationCtx & MemberAccess;
const asSetup = (ctx: PrepCtx) => ctx as unknown as SetupCtx;
const VIA = { via: "controls" as const };

/** Questions the application adds to Selestial's short form: getting to jobs and equipment. */
export const APPLICATION_EXTRAS = [
  { label: "Do you have reliable transportation to get to jobs?", kind: "yes_no" as const, required: true },
  { label: "Do you have your own cleaning supplies and equipment?", kind: "yes_no" as const, required: false, help: "Either answer is fine. Tell us what you have." },
];

async function roleOfRow(ctx: PrepCtx, row: Doc<"recruiterOnboardings">) {
  const setup = row.setupId ? await ctx.db.get(row.setupId) : null;
  if (!setup || setup.companyId !== row.companyId) return { setup: null, need: null, form: null };
  const { need, form } = await activeOf(ctx, setup);
  return { setup, need, form };
}

/**
 * The application: Selestial's short form (contact with its own texting permission, location, experience,
 * availability, an optional resume) plus getting to jobs and equipment, branded with the company's colours.
 * Made once. A form the company already had for this role, or any edit the Owner made, is never replaced.
 */
export async function prepareApplication(ctx: PrepCtx, row: Doc<"recruiterOnboardings">): Promise<Outcome> {
  const { setup, need, form } = await roleOfRow(ctx, row);
  if (!setup || !need) return { state: "needs_info", words: "Waiting for the role", missing: ["Tell us about the role you're hiring for."] };
  if (!form) {
    const draft = quickApplyForm();
    draft.copy.intro = "A few quick questions. It takes about three minutes, and your answers are saved as you go.";
    const formId = await insertForm(ctx, { name: `${need.title || "New role"} application`.slice(0, 80), template: "quick_apply", draft });
    await ctx.db.patch(setup._id, { formId, updatedAt: Date.now() });
    const fresh = (await ctx.db.get(setup._id))!;
    const saved = await saveApplication(asSetup(ctx), fresh, APPLICATION_EXTRAS.map((extra) => ({ op: "add_question" as const, ...extra })), VIA);
    if (!saved.ok) throw new Error(saved.why);
  }
  const missing = roleBlockers(need);
  return { state: "ready", words: need.status === "open" ? "Application live" : "Draft prepared", missing };
}

/** The workforce document for the role: contractors get an Independent Contractor Agreement, employees an offer letter. */
export function agreementTypeFor(engagement: Doc<"hiringNeeds">["engagement"]): "contractor_agreement" | "employee_offer" {
  return engagement === "employee" ? "employee_offer" : "contractor_agreement";
}

/**
 * Whether the Owner chose employee or independent contractor for the role. A role drafted through setup starts
 * with a stored default, so there only a recorded choice counts (its provenance names "engagement"). Roles made
 * any other way (the Hiring page, Company Chat's approved role) must name it to be saved at all.
 */
export function engagementChosen(need: Pick<Doc<"hiringNeeds">, "provenance">): boolean {
  return !need.provenance || need.provenance.some((row) => row.field === "engagement");
}

/** How often the person is paid: the schedules an agreement can state as written. Anything else is the Owner's to write in the document. */
export const PAY_FREQUENCIES = { weekly: "Weekly", biweekly: "Every two weeks", semimonthly: "Twice a month", monthly: "Monthly" } as const;
export type PayFrequencyKey = keyof typeof PAY_FREQUENCIES;
export const isPayFrequency = (value: string | undefined): value is PayFrequencyKey => value !== undefined && Object.prototype.hasOwnProperty.call(PAY_FREQUENCIES, value);

/** A governing state the Owner chose: a two-letter code. "Decide later" leaves it unset. Never read from an address. */
export const isStateCode = (value: string | undefined): value is string => value !== undefined && /^[A-Z]{2}$/.test(value);

/**
 * What the Owner chose, written into the document's terms. Only structured answers become terms: the pay the
 * Owner set (cents or basis points, checked on save), a pay schedule from the list, and the governing state
 * they picked. Words the Owner typed are never inserted as a binding clause; they come back as a decision.
 */
export function agreementTerms(company: Pick<Doc<"companies">, "name">, need: Doc<"hiringNeeds">, answers: Doc<"recruiterOnboardings">["answers"]): Terms {
  const terms: Terms = {};
  if (need.title) terms.roleTitle = need.title;
  if (need.location) terms.workLocation = need.location;
  if (need.responsibilities) terms.responsibilities = need.responsibilities;
  if (isStateCode(answers.governingState)) terms.governingState = answers.governingState;
  const pay = need.compensation?.pay;
  if (pay?.kind === "share" && need.engagement === "contractor") {
    terms.payBasis = "share of job price";
    terms.payRateText = `${(pay.shareBps / 100).toFixed(pay.shareBps % 100 ? 2 : 0)}% of the job price`;
  } else if (pay?.kind === "hourly" && need.engagement === "employee") {
    terms.payBasis = "hourly";
    terms.payRateText = `$${(pay.hourlyCents / 100).toFixed(2)} an hour`;
  }
  if (isPayFrequency(answers.payFrequency)) terms.payFrequency = PAY_FREQUENCIES[answers.payFrequency];
  void company;
  return terms;
}

/** What the Owner wrote in their own words that the document leaves for their decision, so it is reviewed rather than inserted. */
export function ownWordsToReview(need: Doc<"hiringNeeds">, answers: Doc<"recruiterOnboardings">["answers"]): string[] {
  const out: string[] = [];
  if (!need.compensation?.pay && answers.payWords?.trim()) out.push("Pay: you described it in your own words. Enter the rate in the document; your words weren't copied into it.");
  if (answers.payFrequency?.trim() && !isPayFrequency(answers.payFrequency)) out.push("Pay schedule: you described it in your own words. Choose a schedule or write it in the document yourself.");
  return out;
}

/** Filled in for each person when they are hired, not a decision the company makes now. */
/** Filled for each person hired, never by the company up front: who they are, when they start, who signs for them. */
const PER_HIRE = new Set(["workerName", "engagementStart", "workerAddress", "workerEmail", "workerPhone", "counterpartySigner"]);

/** The gaps in a prepared agreement, split into what is filled for each hire and what needs the company's decision. */
export function agreementGaps(missing: string[]): { perHire: string[]; decisions: string[] } {
  const label = (key: string) => VARIABLE_BY_KEY.get(key)?.label ?? key;
  return { perHire: missing.filter((key) => PER_HIRE.has(key)).map(label), decisions: missing.filter((key) => !PER_HIRE.has(key)).map(label) };
}

/**
 * The agreement draft. Made once from the company's approved template for that document when it has one,
 * otherwise from Selestial's library. A later run updates the terms only while nobody has edited the words
 * and it is still a draft; an edited or reviewed document is never touched. Never approved, sent or signed.
 */
export async function prepareAgreement(ctx: PrepCtx, row: Doc<"recruiterOnboardings">): Promise<Outcome & { agreementId?: Id<"agreements"> }> {
  const { need } = await roleOfRow(ctx, row);
  if (!need || !need.title) return { state: "needs_info", words: "Waiting for the role", missing: ["Tell us about the role you're hiring for."] };
  return draftRoleAgreement(ctx, need, row.answers, row.agreementId ?? null, "Recruiter setup");
}

/**
 * The agreement draft for one role of the role list (convex/recruiterRoles.ts). `agreementId` is the draft this role
 * already has, if any. The same work as the guided setup's (draftRoleAgreement): no document until the Owner chose
 * employee or contractor, and a draft of another company is never touched.
 */
export function prepareAgreementFor(ctx: PrepCtx, need: Doc<"hiringNeeds">, agreementId: Id<"agreements"> | null, answers: RoleAnswers): Promise<Outcome & { agreementId?: Id<"agreements"> }> {
  return draftRoleAgreement(ctx, need, answers, agreementId, "the role list");
}

/** The answers a role's document is made from, for a role prepared outside the guided setup. */
export type RoleAnswers = Pick<Doc<"recruiterOnboardings">["answers"], "payWords" | "payFrequency" | "governingState">;

/**
 * The role's workforce document, made or brought up to date for exactly this role. Shared by the guided setup
 * and by any role created later, so every role gets the document for its own engagement and its own answers:
 * never a contractor agreement standing in for an offer letter, never another role's document. `existingId` is
 * the document already made for this role, if any; it is reused while it is the right kind, updated only while
 * it is an unedited draft, and set aside (archived) only when it is an unedited draft of the wrong kind.
 */
export async function draftRoleAgreement(ctx: PrepCtx, need: Doc<"hiringNeeds">, answers: RoleAnswers, existingId: Id<"agreements"> | null, from: string): Promise<Outcome & { agreementId?: Id<"agreements"> }> {
  // Never a contractor agreement by default: no document until the Owner chose employee or contractor.
  if (!engagementChosen(need)) return { state: "needs_info", words: "Waiting for your choice: employee or independent contractor", missing: ["Choose whether this role is for employees or independent contractors."] };
  const docType = agreementTypeFor(need.engagement);
  const terms = agreementTerms(ctx.company, need, { later: [], ...answers });
  let agreement = existingId ? await ctx.db.get(existingId) : null;
  if (agreement && agreement.companyId !== need.companyId) agreement = null;
  let kept = false;
  if (agreement && agreement.docType !== docType) {
    // The role changed between contractor and employee. An untouched draft is set aside; an edited one is kept.
    if (agreement.workflow === "draft" && !(await hasManualEdits(ctx, agreement))) await archive(ctx, agreement, `The role changed between contractor and employee during ${from}.`);
    agreement = null;
  }
  if (!agreement) {
    const templates = await ctx.db
      .query("agreementTemplates")
      .withIndex("by_company_doctype", (q) => q.eq("companyId", need.companyId).eq("docType", docType))
      .take(50);
    const template = templates.find((t) => t.docType === docType && t.status === "approved" && t.defaultFor.length > 0) ?? templates.find((t) => t.docType === docType && t.status === "approved");
    const built = template ? await kitFromTemplate(ctx, template) : null;
    const title = `${docType === "employee_offer" ? "Employee Offer Letter" : "Independent Contractor Agreement"}: ${need.title}`.slice(0, 160);
    const agreementId = await createAgreement(ctx, {
      docType,
      title,
      origin: template ? "template" : "manual",
      kit: built?.kit,
      sourceTemplate: template && built ? { kind: "company", key: docType, templateId: template._id, version: built.version } : undefined,
      terms,
      // Governing law is the Owner's choice, asked in setup; a business address is not that choice.
      prefillGoverningState: false,
      note: `Prepared during ${from}. A draft: nothing is approved, sent or signed.`,
    });
    agreement = (await ctx.db.get(agreementId))!;
  } else if (agreement.workflow === "draft" && !(await hasManualEdits(ctx, agreement))) {
    const changed = Object.entries(terms).filter(([key, value]) => JSON.stringify(agreement!.terms[key]) !== JSON.stringify(value));
    if (changed.length) {
      const result = await recordAnswers(ctx, agreement, { baseVersion: agreement.currentVersion, answers: Object.fromEntries(changed), regenerate: true, author: { kind: "system" }, note: `Updated from ${from}` });
      if (!result.ok) kept = true;
      agreement = (await ctx.db.get(agreement._id))!;
    }
  } else kept = true;
  const check = await agreementReadiness(ctx, agreement);
  const gaps = agreementGaps(check.missing);
  const missing = [...gaps.decisions.map((label) => `${label}: needs your decision`), ...ownWordsToReview(need, { later: [], ...answers }), ...(check.unresolved.length && !gaps.decisions.length ? ["Some wording needs your review"] : [])];
  const name = docType === "employee_offer" ? "Offer letter" : "Contractor agreement";
  const words = kept ? `${name} kept as you edited it` : missing.length ? `${name} drafted, a few terms need you` : `${name} drafted, ready for review`;
  return { state: missing.length ? "needs_info" : "ready", words, missing, agreementId: agreement._id };
}

/** The invitation, the reminder and the interview invite, in Recruiter's standard wording or the Owner's own. Nothing is sent. */
export async function prepareMessages(ctx: PrepCtx, row: Doc<"recruiterOnboardings">): Promise<Outcome> {
  const { need, form } = await roleOfRow(ctx, row);
  if (!need) return { state: "needs_info", words: "Waiting for the role", missing: ["Tell us about the role you're hiring for."] };
  const previews = await messagePreviews(ctx, ctx.company, need, form);
  return { state: "ready", words: `${previews.length} hiring messages prepared for your review`, missing: [] };
}

// ── The one notice ──────────────────────────────────────────────────────────────────────────────

/**
 * Whether a person opening the application's public address gets the application: the role is open for public
 * applications (publicLink says so), the form is published, and the address is a real one. A backend with no
 * link address writes a placeholder host that opens nothing, and that is never live.
 */
export function routeVerified(url: string | null, form: Pick<Doc<"applicationForms">, "publishedVersion" | "archivedAt"> | null): boolean {
  return Boolean(url) && !url!.startsWith(NO_LINK_ORIGIN) && Boolean(form && form.publishedVersion !== undefined && form.archivedAt === undefined);
}

/**
 * What the notice may say, read from the records at the moment it is written. "Live" means the route a person
 * would open really works: the address is set, the role is open for public applications, and its form is
 * published. A redirect, a saved stage or a planned email proves none of that.
 */
export async function noticeFacts(ctx: QueryCtx, row: Doc<"recruiterOnboardings">) {
  const company = await ctx.db.get(row.companyId);
  const setup = row.setupId ? await ctx.db.get(row.setupId) : null;
  const { need, form } = setup ? await activeOf(ctx, setup) : { need: null, form: null };
  const link = company ? await publicLink(ctx, company, need) : { url: null };
  const inboxes = await ctx.db.query("mailboxConnections").withIndex("by_company", (q) => q.eq("companyId", row.companyId)).take(20);
  const agreementTask = row.tasks.find((t) => t.key === "agreement");
  let agreement = row.agreementId ? await ctx.db.get(row.agreementId) : null;
  if (agreement && (agreement.companyId !== row.companyId || agreement.archivedAt !== undefined)) agreement = null;
  const live = routeVerified(link.url, form);
  return {
    companyId: row.companyId,
    roleTitle: need?.title?.trim() || null,
    linkLive: live,
    linkUrl: live ? link.url : null,
    agreement: agreement ? (agreement.docType === "employee_offer" ? ("employee" as const) : ("contractor" as const)) : null,
    agreementReady: Boolean(agreement) && (agreementTask?.state === "ready" || agreementTask?.state === "needs_info"),
    agreementId: agreement?._id ?? null,
    /** Why there's no agreement yet, in the Owner's terms: their choice is missing, or preparing it failed. */
    agreementWaiting: agreement ? null : agreementTask?.state === "failed" ? ("failed" as const) : need && !engagementChosen(need) ? ("engagement" as const) : null,
    inboxConnected: inboxes.some((i) => i.status === "connected"),
  };
}

export type NoticeFacts = { roleTitle?: string | null; linkLive: boolean; agreement: "contractor" | "employee" | null; agreementReady: boolean; agreementWaiting?: "engagement" | "failed" | null; inboxConnected: boolean };

/** The notice's words, true to the records: each clause appears only when what it says is so. */
export function readyWords(facts: NoticeFacts): { headline: string; body: string } {
  const parts: string[] = [];
  const doc = facts.agreement === "employee" ? "offer letter" : "contractor agreement";
  const role = facts.roleTitle?.trim();
  if (facts.linkLive && facts.agreement && facts.agreementReady) parts.push(`Your application is ready to share, and your ${doc} draft is ready for review.`);
  else if (facts.linkLive) parts.push("Your application is ready to share.");
  else if (facts.agreement && facts.agreementReady) parts.push(`Your ${doc} draft is ready for review.`);
  if (!facts.agreement && facts.agreementWaiting === "engagement") parts.push("Choose whether the role is for employees or independent contractors, and Recruiter prepares the matching document.");
  else if (!facts.agreement && facts.agreementWaiting === "failed") parts.push("Your agreement couldn't be prepared yet. You can try again from Recruiter.");
  if (!facts.inboxConnected) parts.push("Connect your hiring inbox to collect applicants who contact you by email.");
  if (!parts.length) parts.push("Recruiter's setup has finished. Open Recruiter to see what's ready.");
  const headline = facts.linkLive
    ? role ? `Your ${role} application is live` : "Your application is live"
    : facts.agreement && facts.agreementReady && role ? `Your ${role} ${doc} is ready to review` : "Your Recruiter setup has finished";
  return { headline, body: parts.join(" ") };
}

/** The follow-up when the role's document was finished after the first notice went: one, never more. */
export function documentWords(facts: NoticeFacts): { headline: string; body: string } {
  const doc = facts.agreement === "employee" ? "offer letter" : "contractor agreement";
  const role = facts.roleTitle?.trim();
  return { headline: role ? `Your ${role} ${doc} is ready to review` : `Your ${doc} is ready to review`, body: `Your ${doc} draft is ready for review. Nothing is approved, sent or signed until you choose.` };
}

export type { PrepKey, PrepTask };
