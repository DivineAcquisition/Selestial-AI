/** Reads the facts the eligibility rules need from the shared record. Nothing here decides anything. */
import type { Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../_generated/server";
import type { Span } from "../availability";
import { siteStaffing } from "../commercial/facilities";
import type { CleanerFacts, Ended, JobFacts } from "./eligibility";
import { nextRole } from "./crew";
import { CREW_PAY_DEFAULT, payFor, type CrewPay } from "./pay";
import { crewPayOf, dispatchPolicy } from "./policy";
import { forVisit } from "./residential";
import { dispatchSettings } from "./settings";
import { driveBetween, pointOf } from "./travel";
import { localParts } from "../availability";
import { cleanerReadiness, companyFacts, readinessOf, rulesFor, type CompanyFacts } from "../cleaners/records";
import { supplyGap } from "../cleaners/onboarding";
import { exceptionSpan } from "../cleaners/schedule";
import { cleanerJobberSpans, jobberVisitsAround, type JobberVisit } from "../jobber/busy";

type Db = QueryCtx | MutationCtx;

export async function jobAssignments(ctx: Db, job: Doc<"jobs">): Promise<Doc<"assignments">[]> {
  return ctx.db
    .query("assignments")
    .withIndex("by_company_job", (q) => q.eq("companyId", job.companyId).eq("jobId", job._id))
    .take(200);
}

export async function jobFacts(ctx: Db, company: Doc<"companies">, job: Doc<"jobs">): Promise<JobFacts> {
  const property = await ctx.db.get(job.propertyId);
  const plan = job.planId ? await ctx.db.get(job.planId) : null;
  const preferred = [...(job.preferredCleanerIds ?? []), ...(plan?.preferredCleanerIds ?? [])];
  const site = await siteStaffing(ctx, job);
  const rules = await forVisit(ctx, company, job);
  return {
    ...(preferred.length ? { preferredCleanerIds: [...new Set(preferred.map(String))] } : {}),
    span: { startsAt: job.startsAt, endsAt: job.endsAt },
    requiredSkills: site ? [...new Set([...job.requiredSkills, ...site.skills])] : job.requiredSkills,
    ...(site && (site.regular.length || site.backup.length) ? { siteTeam: { regular: site.regular, backup: site.backup } } : {}),
    ...(property?.kind === "office" || property?.kind === "commercial" ? { splitShifts: true } : {}),
    postalCode: property?.address.postalCode.trim().toUpperCase() ?? "",
    timezone: company.timezone,
    travelBufferMinutes: dispatchSettings(rules).travelBufferMinutes,
    ...(dispatchPolicy(rules).driveTime ? { driveTime: true } : {}),
  };
}

const DAY = 24 * 60 * 60 * 1000;

/**
 * The times this cleaner is already holding around `around`: every other job they have an offer on or have
 * accepted that starts from two days before it to a day after (a job is at most a day long, so this holds every
 * overlap, the time kept between jobs and the same day's other visits). Read by the job's start, so a long
 * history never hides a current visit (platform review P2-040: the oldest 500 were read, and a finished
 * visit's assignment stays accepted). Rows from before the start was kept are read as they were.
 */
export async function heldSpans(
  ctx: Db,
  companyId: Id<"companies">,
  cleanerId: Id<"cleaners">,
  exceptJob: Id<"jobs">,
  around: Span,
  statuses: readonly ("offered" | "accepted")[] = ["offered", "accepted"],
): Promise<(Span & { propertyId: Id<"properties"> })[]> {
  const spans: (Span & { propertyId: Id<"properties"> })[] = [];
  for (const status of statuses) {
    const near = await ctx.db
      .query("assignments")
      .withIndex("by_company_cleaner_status_start", (q) =>
        q.eq("companyId", companyId).eq("cleanerId", cleanerId).eq("status", status).gte("jobStartsAt", around.startsAt - 2 * DAY).lte("jobStartsAt", around.endsAt + DAY),
      )
      .take(500);
    const unknown = await ctx.db
      .query("assignments")
      .withIndex("by_company_cleaner_status_start", (q) => q.eq("companyId", companyId).eq("cleanerId", cleanerId).eq("status", status).eq("jobStartsAt", undefined))
      .take(500);
    for (const row of [...near, ...unknown]) {
      if (row.jobId === exceptJob) continue;
      const job = await ctx.db.get(row.jobId);
      if (job && (job.status === "scheduled" || job.status === "in_progress")) spans.push({ startsAt: job.startsAt, endsAt: job.endsAt, propertyId: job.propertyId });
    }
  }
  return spans;
}

/** Calendar's own events (training, inspections, meetings…) around a job, read once for every cleaner. */
export async function calendarEventsAround(ctx: Db, job: Pick<Doc<"jobs">, "companyId" | "startsAt" | "endsAt">): Promise<Doc<"calendarEvents">[]> {
  const out: Doc<"calendarEvents">[] = [];
  // Unavailable time runs up to 31 days; other events at most a day.
  for await (const row of ctx.db.query("calendarEvents").withIndex("by_company_start", (q) => q.eq("companyId", job.companyId).gte("startsAt", job.startsAt - 32 * DAY).lt("startsAt", job.endsAt))) {
    if (row.status !== "cancelled" && row.endsAt > job.startsAt) out.push(row);
  }
  return out;
}

/** The Calendar events this cleaner is on during the job (platform review P2-041: Calendar held them, Dispatch did not). */
export function cleanerEvents(events: Doc<"calendarEvents">[], cleanerId: Id<"cleaners">): { startsAt: number; endsAt: number; kind: Doc<"calendarEvents">["kind"] }[] {
  return events.filter((row) => row.cleanerIds.includes(cleanerId) || row.leadCleanerId === cleanerId).map((row) => ({ startsAt: row.startsAt, endsAt: row.endsAt, kind: row.kind }));
}

export type JobHistory = {
  /** Visits for this customer each cleaner accepted before. */
  prior: Map<string, number>;
  /** Of those, the visits at this job's property. */
  atProperty?: Map<string, number>;
  /** Cleaners already ruled out for this visit at this time. */
  ended: Map<string, Ended>;
  /** Cleaners a person said, as a standing rule, not to propose for this customer. */
  avoided?: Set<string>;
  /** The Owner's crew pay rule and the role the next offer would carry, so a candidate's pay is the pay they would be offered. */
  crewPay: { rule: CrewPay; role: "lead" | "support" };
};

/**
 * What already happened around this job: who has cleaned for the customer, and who was already asked.
 * An answer about an earlier time does not count once the job has moved.
 */
export async function jobHistory(ctx: Db, job: Doc<"jobs">, assignments: Doc<"assignments">[], skipped: Id<"cleaners">[] = []): Promise<JobHistory> {
  const ended = new Map<string, Ended>();
  for (const cleanerId of skipped) ended.set(cleanerId, "skipped");
  for (const row of assignments) {
    if ((row.jobStartsAt ?? job.startsAt) !== job.startsAt) continue;
    if (row.status === "declined") ended.set(row.cleanerId, "declined");
    else if (row.status === "expired") ended.set(row.cleanerId, "expired");
    else if (row.status === "cancelled" && row.endCause === "released") ended.set(row.cleanerId, "released");
    else if (row.status === "cancelled" && row.endCause === "dropped") ended.set(row.cleanerId, "dropped");
    else if (row.status === "cancelled" && row.endCause === "no_show") ended.set(row.cleanerId, "no_show");
    else if (row.status === "cancelled" && row.endCause === "undelivered") ended.set(row.cleanerId, "unreachable");
  }

  const prior = new Map<string, number>();
  const atProperty = new Map<string, number>();
  const others = await ctx.db
    .query("jobs")
    .withIndex("by_company_customer", (q) => q.eq("companyId", job.companyId).eq("customerId", job.customerId))
    .order("desc")
    .take(100);
  for (const other of others) {
    if (other._id === job._id || other.status === "cancelled") continue;
    for (const row of await jobAssignments(ctx, other)) {
      if (row.status !== "accepted") continue;
      prior.set(row.cleanerId, (prior.get(row.cleanerId) ?? 0) + 1);
      if (other.propertyId === job.propertyId) atProperty.set(row.cleanerId, (atProperty.get(row.cleanerId) ?? 0) + 1);
    }
  }
  const rules = await ctx.db
    .query("approvalRules")
    .withIndex("by_company_customer", (q) => q.eq("companyId", job.companyId).eq("customerId", job.customerId))
    .take(200);
  const avoided = new Set<string>(rules.filter((row) => row.kind === "avoid_cleaner_for_customer").map((row) => row.cleanerId));
  const company = await ctx.db.get(job.companyId);
  return { prior, atProperty, ended, avoided, crewPay: { rule: company ? crewPayOf(company) : CREW_PAY_DEFAULT, role: nextRole(assignments) } };
}

/**
 * Readiness for this job: its service and skills, judged at the job's start, so a document that lapses before
 * then counts as lapsed. `notTakingWork` is set when their own engagement is active but they take no work, such
 * as a worker whose subcontractor company's working relationship has ended.
 */
export async function jobReadiness(ctx: Db, job: Doc<"jobs">, cleaner: Doc<"cleaners">, known?: { company: Doc<"companies">; facts: CompanyFacts }): Promise<{ blockers: string[]; notTakingWork: string | null }> {
  const company = known?.company ?? (await ctx.db.get(job.companyId));
  if (!company) return { blockers: [], notTakingWork: null };
  const service = { name: job.serviceType, skills: job.requiredSkills };
  const at = Math.max(job.startsAt, Date.now());
  const base = known ? { readiness: readinessOf(cleaner, known.facts, company, at, service), rows: known.facts.requirements.get(cleaner._id) ?? [], ...rulesFor(cleaner, known.facts.versions) } : await cleanerReadiness(ctx, company, cleaner, at, service);
  const readiness = base.readiness;
  const supplier = cleaner.status === "ready" && readiness.state === "not_active" && cleaner.subcontractorId ? await ctx.db.get(cleaner.subcontractorId) : null;
  // Supplies for this visit, by the company's rule: a completed checklist is not the same as having what
  // this visit needs. Advisory companies are only told; "required for the visit" holds the visit back.
  const supplies: string[] = [];
  if (base.onboarding.content.supplies.rule === "required_for_visit") {
    const keys = base.definitions.filter((def) => def.kind === "equipment" && def.providedBy !== "crew").map((def) => def.key);
    const answers = base.rows.find((row) => keys.includes(row.key))?.evidence?.supplies;
    const gap = supplyGap(base.onboarding.content, answers, job.serviceType, job.requiredSkills);
    if (gap.length) supplies.push(`supplies for this visit (${gap.join(", ")})`);
  }
  return {
    blockers: [...readiness.blockers.map((view) => view.label), ...supplies],
    notTakingWork: supplier ? `works through ${supplier.name}, whose working relationship with you has ended` : null,
  };
}

/** Why this cleaner cannot take this job now, by their standing and requirements, or null. Read again when an offer is accepted. */
export async function standingProblem(ctx: Db, job: Doc<"jobs">, cleaner: Doc<"cleaners">, known?: { company: Doc<"companies">; facts: CompanyFacts }): Promise<string | null> {
  if (cleaner.status !== "ready") return "is not marked ready for work";
  const { blockers, notTakingWork } = await jobReadiness(ctx, job, cleaner, known);
  if (notTakingWork) return notTakingWork;
  if (blockers.length > 0) return `has not met what is needed before work: ${blockers.map((label) => label.toLowerCase()).join(", ")}`;
  return null;
}

export async function exceptionsAround(ctx: Db, job: Doc<"jobs">, cleanerId: Id<"cleaners">, timezone: string): Promise<{ off: Span[]; extra: Span[] }> {
  const day = localParts(job.startsAt, timezone).day;
  const rows = await ctx.db
    .query("availabilityExceptions")
    .withIndex("by_company_cleaner_date", (q) => q.eq("companyId", job.companyId).eq("cleanerId", cleanerId).gte("date", day).lte("date", localParts(job.endsAt, timezone).day))
    .take(20);
  return { off: rows.filter((row) => row.kind === "unavailable").map((row) => exceptionSpan(row, timezone)), extra: rows.filter((row) => row.kind === "available").map((row) => exceptionSpan(row, timezone)) };
}

/** Jobber visits around a job, read once for every cleaner: a cleaner Jobber has there can't be offered it. */
export async function jobberAround(ctx: Db, job: Pick<Doc<"jobs">, "companyId" | "startsAt" | "endsAt">): Promise<JobberVisit[]> {
  return (await jobberVisitsAround(ctx, job.companyId, job.startsAt, job.endsAt)).visits;
}

export async function cleanerFacts(ctx: Db, job: Doc<"jobs">, cleaner: Doc<"cleaners">, history: JobHistory, known?: { company: Doc<"companies">; facts: CompanyFacts; events?: Doc<"calendarEvents">[]; jobber?: JobberVisit[] }): Promise<CleanerFacts> {
  const windows = await ctx.db
    .query("availabilityWindows")
    .withIndex("by_company_cleaner", (q) => q.eq("companyId", job.companyId).eq("cleanerId", cleaner._id))
    .take(100);
  const timeOff = await ctx.db
    .query("timeOff")
    .withIndex("by_company_cleaner_end", (q) => q.eq("companyId", job.companyId).eq("cleanerId", cleaner._id).gt("endsAt", job.startsAt))
    .take(200);
  const company = known?.company ?? (await ctx.db.get(job.companyId));
  // The other jobs around this one, with the drive to each only for a company that keeps it.
  const drives = company !== null && dispatchPolicy(await forVisit(ctx, company, job)).driveTime;
  const here = drives ? pointOf(await ctx.db.get(job.propertyId)) : null;
  const held: CleanerFacts["held"] = [];
  for (const { propertyId, ...span } of await heldSpans(ctx, job.companyId, cleaner._id, job._id, { startsAt: job.startsAt, endsAt: job.endsAt })) {
    if (propertyId === job.propertyId) held.push({ ...span, samePlace: true });
    else held.push(drives ? { ...span, driveMinutes: await driveBetween(ctx, job.companyId, pointOf(await ctx.db.get(propertyId)), here) } : span);
  }
  return {
    id: cleaner._id,
    name: cleaner.name,
    status: cleaner.status,
    skills: cleaner.skills,
    serviceAreas: cleaner.serviceAreas,
    windows: windows.map((row) => ({ weekday: row.weekday, startMinute: row.startMinute, endMinute: row.endMinute })),
    timeOff: timeOff.map((row) => ({ startsAt: row.startsAt, endsAt: row.endsAt })),
    held,
    events: [...cleanerEvents(known?.events ?? (await calendarEventsAround(ctx, job)), cleaner._id), ...cleanerJobberSpans(known?.jobber ?? (await jobberAround(ctx, job)), cleaner._id)],
    ...(await jobReadiness(ctx, job, cleaner, known)),
    ...(await (async () => {
      const timezone = company?.timezone ?? "UTC";
      const around = await exceptionsAround(ctx, job, cleaner._id, timezone);
      return { exceptionsOff: around.off, extraAvailable: around.extra };
    })()),
    endedForJob: history.ended.get(cleaner._id) ?? null,
    avoidedForCustomer: history.avoided?.has(cleaner._id) ?? false,
    priorVisitsForCustomer: history.prior.get(cleaner._id) ?? 0,
    priorVisitsAtProperty: history.atProperty?.get(cleaner._id) ?? 0,
    pay: payFor(cleaner, job, history.crewPay),
  };
}

/** How many cleaners are looked at in full for one visit. Each takes several reads. */
const LOOKED_AT = 200;

/**
 * The cleaners marked ready for work, with their facts for this job. On a team larger than can be looked at in full,
 * those with the skills and the area come first, so nobody who could take the visit is left out for being hired later.
 */
export async function readyCleanerFacts(ctx: Db, job: Doc<"jobs">, history: JobHistory) {
  const ready: Doc<"cleaners">[] = [];
  for await (const row of ctx.db.query("cleaners").withIndex("by_company_status", (q) => q.eq("companyId", job.companyId).eq("status", "ready"))) ready.push(row);
  let cleaners = ready;
  if (ready.length > LOOKED_AT) {
    const area = (await ctx.db.get(job.propertyId))?.address.postalCode.trim().toUpperCase() ?? "";
    const fits = (row: Doc<"cleaners">) => row.serviceAreas.includes(area) && job.requiredSkills.every((skill) => row.skills.includes(skill));
    cleaners = [...ready.filter(fits), ...ready.filter((row) => !fits(row))].slice(0, LOOKED_AT);
  }
  // The company's requirement records are read once for every cleaner, not once each.
  const company = (await ctx.db.get(job.companyId))!;
  const known = { company, facts: await companyFacts(ctx, company), events: await calendarEventsAround(ctx, job), jobber: await jobberAround(ctx, job) };
  const facts = await Promise.all(cleaners.map((cleaner) => cleanerFacts(ctx, job, cleaner, history, known)));
  return { cleaners, facts };
}
