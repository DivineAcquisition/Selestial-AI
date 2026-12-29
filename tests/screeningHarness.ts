/**
 * Shared by the tests of screening by rules and the hiring path: an invented company hiring two people for weekend
 * turnovers in its East service area, set up through the same functions the screens call. Nothing here reaches anyone:
 * email, texts and the inbox are the in-memory stand-ins of tests/recruiterHarness.ts.
 */
import { vi } from "vitest";

import { api, internal } from "../convex/_generated/api";
import type { Id } from "../convex/_generated/dataModel";
import type { Answers } from "../convex/lib/recruiter/schema";
import { addMember, company, start } from "./harness";
import { DEFAULT_FREQUENCY, writeProfile } from "../convex/lib/compliance/profile";
import { emailsTo, flush, recruiterTestEnv } from "./recruiterHarness";

const SECRET = "test-only-server-secret-0123456789";
const TAX_KEY = btoa(String.fromCharCode(...Array.from({ length: 32 }, (_, i) => (i * 7 + 3) % 256)));

/** Both switches on, as a deployment that offers both would have them. Returns what to undo. */
export function screeningTestEnv() {
  const undo = recruiterTestEnv();
  process.env.RECRUITER_SCREENING = "on";
  process.env.RECRUITER_AUTO_HIRING = "on";
  process.env.PUBLIC_FORM_SECRET = SECRET;
  process.env.TAX_ID_KEY = TAX_KEY;
  return () => {
    undo();
    for (const name of ["RECRUITER_SCREENING", "RECRUITER_AUTO_HIRING", "PUBLIC_FORM_SECRET", "TAX_ID_KEY"]) delete process.env[name];
  };
}

export const TURNOVER = {
  title: "Turnover Cleaner",
  responsibilities: "Turn over short-term rentals between guests, from our checklist.",
  location: "Austin, TX",
  coverageAreas: ["EAST"],
  requiredAvailability: "Saturday and Sunday, 10am to 3pm.",
  serviceTypes: ["short_term_rental"],
  engagement: "contractor" as const,
  openings: 2,
  questions: [],
  criteria: [],
};
export const WEEKEND = { days: ["Saturday", "Sunday"], match: "all" as const, from: 600, to: 900 };

/** Meets everything: both days, the area, same-day work, and every preference except more jobs a week. */
export const FITS: Answers = {
  fullName: "Dana Reyes", phone: "5125550199", city: "Austin", experienceYears: 3, availableDays: ["Saturday", "Sunday"], hoursPerWeek: 20, serviceAreas: ["EAST"],
  availableHours: ["Saturday 09:00-16:00", "Sunday 09:00-16:00"], jobsPerWeek: 2, "f.same_day": true, "f.turnover_tasks": ["Short-term rental or hotel turnovers"], "f.turnover_training": true,
};

export type Options = { limits?: boolean; openings?: number; need?: Partial<typeof TURNOVER>; subject?: string; name?: string; handle?: string; /** A company already made another way, such as by the browser journeys. */ owner?: Awaited<ReturnType<typeof company>> };

/** A company with an open role anyone can apply to. No rules and no path yet. */
export async function hiring(options: Options = {}) {
  const t = start(options.limits);
  return { ...(await hiringCompany(t, options)) };
}

export async function hiringCompany(t: ReturnType<typeof start>, options: Options = {}) {
  const { as, companyId } = options.owner ?? (await company(t, options.subject ?? "owner-a", options.name ?? "Alpha Cleaning"));
  await t.run(async (ctx) => {
    if (!options.owner) await ctx.db.patch(companyId, { plan: "recruiter" });
    await writeProfile(ctx, companyId, { messaging: { senderName: options.name ?? "Alpha Cleaning", smsNumber: "+15125550100", emailFromAddress: "hiring@mail.selestial.test", registration: { status: "approved", updatedAt: Date.now(), updatedBy: "staff" }, quietHours: null, frequency: DEFAULT_FREQUENCY } });
  });
  const handle = options.handle ?? "alpha";
  await t.run((ctx) => ctx.db.insert("bookingSettings", { companyId, handle, profile: { displayName: options.name ?? "Alpha Cleaning", brandColor: "#1f5fbf", accentColor: "#1f5fbf" }, scheduling: { mode: "capacity", noticeHours: 24, horizonDays: 45, slotMinutes: 60, holdMinutes: 15, defaultWindowMinutes: 60 }, paymentPolicies: [], agreements: [], revision: 1, updatedAt: Date.now() }));
  const needId = await as.mutation(api.hiringNeeds.create, { companyId, ...TURNOVER, ...(options.openings ? { openings: options.openings } : {}), ...options.need });
  await as.mutation(api.hiringNeeds.setCompensation, { companyId, needId, pay: { kind: "share", shareBps: 4500 } });
  await as.mutation(api.hiringNeeds.setPublicApply, { companyId, needId, publicApply: true });
  const inbox = `hiring@${handle}.test`;
  await as.mutation(api.recruiter.connectMailbox, { companyId, provider: "mock", address: inbox, processFrom: Date.now() });
  const slug = (await t.run((ctx) => ctx.db.get(needId)))!.slug!;
  let visitor = 0;

  let phones = 0;
  /** Opens the public page and starts, as a stranger does. Returns their private link token and application. */
  const begin = async (email: string, name = "Dana Reyes") => {
    const started = (await t.mutation(api.applyPublic.start, { secret: SECRET, handle, slug, name, email, website: "", visitorKey: `v${(visitor += 1)}` })) as { token?: string; checkEmail?: string; refused?: string };
    if (!started.token) throw new Error(started.refused ?? started.checkEmail ?? "not started");
    // Theirs by the address they typed: others may have applied in the same moment.
    const applicationId = (await t.run(async (ctx) => {
      const person = (await ctx.db.query("applicants").withIndex("by_company_email", (q) => q.eq("companyId", companyId).eq("email", email)).order("desc").first())!;
      return ctx.db.query("applications").withIndex("by_company_applicant", (q) => q.eq("companyId", companyId).eq("applicantId", person._id)).order("desc").first();
    }))!._id;
    return { token: started.token, applicationId };
  };
  /** The whole application, sent in. `answers` over what fits; `without` leaves questions blank. */
  const apply = async (email: string, answers: Answers = {}, options: { without?: string[]; name?: string } = {}) => {
    // A phone of their own, however many apply in the same moment: a shared one is a likely duplicate to the hiring path.
    const own = (phones += 1);
    const { token, applicationId } = await begin(email, options.name ?? "Dana Reyes");
    const all: Answers = { ...FITS, ...(options.name ? { fullName: options.name } : {}), email, phone: `512555${String(1000 + own).slice(-4)}`, ...answers };
    for (const key of options.without ?? []) delete all[key];
    await t.mutation(api.applicantPages.submit, { token, answers: all, attested: true });
    return { token, applicationId, email };
  };
  const settle = async () => {
    if (vi.isFakeTimers()) return flush(t);
    for (let step = 0; step < 6; step += 1) {
      await t.finishInProgressScheduledFunctions();
      await new Promise((resolve) => setTimeout(resolve, 5));
    }
  };
  const detail = (applicationId: Id<"applications">) => as.query(api.applications.get, { companyId, applicationId });
  const manager = () => addMember(t, as, companyId, `${options.subject ?? "owner-a"}-manager`, "manager");
  const office = () => addMember(t, as, companyId, `${options.subject ?? "owner-a"}-office`, "office");
  return { t, as, companyId, needId, slug, handle, begin, apply, settle, detail, manager, office };
}
export type Hiring = Awaited<ReturnType<typeof hiring>>;

/** The Owner turns screening on, drafts it from the turnover template and approves exactly what is shown. */
export async function screened(s: Hiring, more: { jobsPerWeek?: number; shift?: typeof WEEKEND | { days: string[]; match: "any"; from: number; to: number } } = {}) {
  await s.as.mutation(api.screeningRules.setCompany, { companyId: s.companyId, on: true });
  await s.as.mutation(api.screeningRules.start, { companyId: s.companyId, needId: s.needId, template: "turnover", shift: more.shift ?? WEEKEND, ...(more.jobsPerWeek ? { jobsPerWeek: more.jobsPerWeek } : {}), equipment: "company" });
  return approveScreening(s);
}
export async function approveScreening(s: Hiring) {
  const shown = await s.as.query(api.screeningRules.forRole, { companyId: s.companyId, needId: s.needId });
  return s.as.mutation(api.screeningRules.approve, { companyId: s.companyId, needId: s.needId, hash: shown.rubric!.hash });
}

export const ASKED = { startConditions: "After onboarding is complete.", expectations: "Saturday and Sunday turnovers, 10am to 3pm.", days: 90 };
export type Mode = "skip_interview_review" | "skip_interview_auto";

/** The Owner turns automatic hiring on and approves this role's path, as previewed. */
export async function onPath(s: Hiring, path: Mode = "skip_interview_auto", more: { seats?: number; days?: number } = {}) {
  await s.as.mutation(api.hiringPath.setCompany, { companyId: s.companyId, on: true });
  return approvePath(s, path, more);
}
export async function approvePath(s: Hiring, path: Mode = "skip_interview_auto", more: { seats?: number; days?: number } = {}) {
  const asked = { path, ...ASKED, seats: more.seats ?? 2, days: more.days ?? ASKED.days };
  const shown = await s.as.query(api.hiringPath.preview, { companyId: s.companyId, needId: s.needId, ...asked });
  if (shown.blockers.length || !shown.hash) throw new Error(JSON.stringify(shown.blockers));
  const done = await s.as.mutation(api.hiringPath.approve, { companyId: s.companyId, needId: s.needId, ...asked, hash: shown.hash, sendOffers: true, activate: path === "skip_interview_auto" });
  await s.settle();
  return done;
}

/** Onboarding where the new cleaner finishes every step needed before work. The agreement is kept, and doesn't hold work. */
export async function selfServeOnboarding(s: Hiring) {
  const rows = await s.as.query(api.requirements.template, { companyId: s.companyId });
  const row = rows.definitions.find((def: { key: string }) => def.key === "agreement")!;
  await s.as.mutation(api.requirements.saveDefinition, { companyId: s.companyId, key: "agreement", label: row.label, description: row.description, kind: row.kind, effect: "informational", appliesTo: row.appliesTo, reviewer: row.reviewer, forServices: [], cleanerCompletes: row.cleanerCompletes });
}

/** What the role and the company's records don't say about the contractor agreement: the Owner's to answer. */
export const AGREEMENT_ANSWERS = { governingState: "TX", payFrequency: "Weekly", setsOwnSchedule: true, ownEquipment: false, equipmentIssued: ["Checklist binder"], returnDays: 7 };

/** The Owner reads the role's working agreement and signs it ahead, as previewed. */
export async function signAhead(s: Hiring, typedName = "Olive Owner") {
  const target = { companyId: s.companyId, needId: s.needId };
  const { fields } = await s.as.query(api.hiringAgreement.preview, { ...target, answers: {} });
  const answers = Object.fromEntries(Object.entries(AGREEMENT_ANSWERS).filter(([key]) => fields.some((field) => field.key === key)));
  const shown = await s.as.query(api.hiringAgreement.preview, { ...target, answers });
  if (shown.problems.length || !shown.hash) throw new Error(JSON.stringify(shown.problems));
  const done = await s.as.mutation(api.hiringAgreement.approve, { ...target, answers, hash: shown.hash, typedName, agreed: true });
  await s.settle();
  return { ...done, shown, answers };
}

/** The new worker reads their agreement on their page and signs it as themselves. */
export async function signAsWorker(s: Hiring, token: string, typedName = "Dana Reyes") {
  const { agreement } = (await s.t.query(api.cleanerOnboarding.view, { token, asOf: Date.now() }))!;
  const done = await s.t.mutation(api.cleanerOnboarding.signAgreement, { token, typedName, hash: agreement!.hash!, agreed: true });
  await s.settle();
  return done;
}

export const offerToken = (email: string) => {
  for (const message of [...emailsTo(email)].reverse()) {
    const found = message.text.match(/\/c\/hiring-offer\/([A-Za-z0-9_.-]+)/);
    if (found) return found[1];
  }
  throw new Error(`no offer link was emailed to ${email}`);
};
export const clarifyToken = (email: string) => {
  for (const message of [...emailsTo(email)].reverse()) {
    const found = message.text.match(/\/c\/clarify\/([A-Za-z0-9_.-]+)/);
    if (found) return found[1];
  }
  throw new Error(`no question was emailed to ${email}`);
};

/** Accepts the emailed offer, as the applicant. Returns their onboarding link's token. */
export async function accept(s: Hiring, email: string, onboardingEmailConsent = true): Promise<string> {
  const done = await s.t.mutation(api.applicantPages.acceptOffer, { token: offerToken(email), onboardingEmailConsent });
  await s.settle();
  return done.onboardingUrl!.split("/c/portal/")[1];
}

export const routeState = async (s: Hiring, applicationId: Id<"applications">) => (await s.t.run((ctx) => ctx.db.query("hiringRoutes").withIndex("by_application", (q) => q.eq("applicationId", applicationId)).first())) ?? null;

/** What the deployment does by itself on its schedule. */
export async function sweep(s: Pick<Hiring, "t" | "settle">) {
  await s.t.mutation(internal.hiringPath.sweep, {});
  await s.settle();
}

export type Seeded = { index: number; saturday: boolean; sunday: boolean; jobs: number | null; score: "complete" | "partial" | "none" };

/**
 * Many submitted applications written straight to the records, with the same shapes the form writes, then screened by the
 * real rules and copied by the real builder. For questions about size; the form itself is exercised one at a time.
 */
export async function seed(s: Pick<Hiring, "t" | "companyId" | "needId">, count: number, make: (index: number) => { answers: Answers; stage?: "screening" | "decision_pending" | "interview"; name?: string }, options: { screen?: boolean; chunk?: number } = {}): Promise<Id<"applications">[]> {
  const ids: Id<"applications">[] = [];
  const chunk = options.chunk ?? 200;
  const rubric = await s.t.run(async (ctx) => (await ctx.db.query("screeningRubrics").withIndex("by_company_need", (q) => q.eq("companyId", s.companyId).eq("needId", s.needId)).first())?.publishedVersion);
  const form = await s.t.run(async (ctx) => {
    const need = (await ctx.db.get(s.needId))!;
    const row = need.formId ? await ctx.db.get(need.formId) : null;
    return row?.publishedVersion !== undefined ? { formId: row._id, version: row.publishedVersion } : undefined;
  });
  const start = Date.now() - count * 1000;
  for (let from = 0; from < count; from += chunk) {
    ids.push(
      ...(await s.t.run(async (ctx) => {
        const made: Id<"applications">[] = [];
        for (let index = from; index < Math.min(count, from + chunk); index += 1) {
          const { answers, stage, name } = make(index);
          const at = start + index * 1000;
          const email = `p${index}@seed.test`;
          const applicantId = await ctx.db.insert("applicants", { companyId: s.companyId, name: name ?? `Person ${index}`, email, createdAt: at });
          const applicationId = await ctx.db.insert("applications", { companyId: s.companyId, applicantId, needId: s.needId, source: "website", appliedAt: at, stage: stage ?? "screening", contact: { status: "direct", address: email, evidence: [] }, facts: [], followUpsSent: 0, formStartedAt: at, submittedAt: at, nextAction: { what: "Decide the next step", by: "owner", dueAt: at + 86_400_000 }, createdAt: at });
          await ctx.db.insert("formSessions", { companyId: s.companyId, applicationId, answers, ...(form ? { form } : {}), ...(rubric !== undefined ? { rubric } : {}), startedAt: at, savedAt: at, submittedAt: at });
          made.push(applicationId);
        }
        return made;
      })),
    );
  }
  if (options.screen !== false) {
    const { screenByRules } = await import("../convex/lib/recruiter/match/store");
    for (let from = 0; from < ids.length; from += 50) await s.t.run(async (ctx) => { for (const id of ids.slice(from, from + 50)) await screenByRules(ctx, id, { trigger: "submitted", actor: { kind: "system" } }); });
  }
  return ids;
}

/** Builds the search copy from the start, the way the deployment does, a batch at a time: after records were written straight in. */
export async function buildSearch(s: Pick<Hiring, "t" | "companyId">) {
  await s.t.run(async (ctx) => {
    const state = await ctx.db.query("applicationSearchState").withIndex("by_company", (q) => q.eq("companyId", s.companyId)).first();
    if (state) await ctx.db.delete(state._id);
  });
  const { buildStep } = await import("../convex/lib/recruiter/match/search");
  for (let step = 0; step < 1_000; step += 1) if ((await s.t.run((ctx) => buildStep(ctx, s.companyId))).ready) return step + 1;
  throw new Error("the search copy never finished");
}
