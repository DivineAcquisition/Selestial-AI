/**
 * Buildings under recurring service: the team that works in each, whether its shifts are covered, and what the site asks for.
 *
 * It is a view of the same property, visits, assignments and tasks every other screen uses. Offers, callouts and acceptance
 * stay Dispatch's: this module never puts anyone on a shift. Everyone in the company reads; Owners and Managers change.
 */
import { v } from "convex/values";

import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import { internalMutation } from "./_generated/server";
import { owned } from "./lib/access";
import { liveTaskByKey, openTask } from "./lib/taskState";
import { entitledBuilders } from "./lib/builders";
import { companyFacts, readinessOf } from "./lib/cleaners/records";
import { contactsOf } from "./lib/clients/directory";
import { agentMayAct } from "./lib/billing/access";
import { commercialVerdict } from "./lib/commercial/access";
import { closureDuring, DEFAULT_ALERT_HOURS, facilityOf, hoursWarning, outsideHours, placeStage, planOfJob, shiftCover, siteTimezone, teamFor, teamPeople, weekMinutes, weekOf, type Facility } from "./lib/commercial/facilities";
import { buildingHistory } from "./lib/commercial/history";
import { shiftBrief, shiftStory, waitingOnYes } from "./lib/commercial/shiftStory";
import { withoutCodes } from "./lib/commercial/walkthrough";
import { jobAssignments, jobHistory } from "./lib/dispatch/facts";
import { offerProblem, personRules, placeOffer } from "./lib/dispatch/offers";
import { payFor } from "./lib/dispatch/pay";
import { dispatchPolicy } from "./lib/dispatch/policy";
import { dispatchSettings } from "./lib/dispatch/settings";
import { candidatesFor, coverJob, withoutCrew } from "./lib/dispatch/workflow";
import { userError } from "./lib/errors";
import { byMember, recordEvent } from "./lib/events";
import { admitFile, fileView } from "./lib/files/intake";
import { isManager, runsBuildings } from "./lib/roles";
import { cadenceLabel, dayNumber, dayString, type Cadence } from "./lib/sales/cadence";
import { optionalText, tags, text } from "./lib/text";
import { deleteStored, freshUpload } from "./lib/uploads";
import { siteUsage } from "./lib/commercial/sites";
import { todayIn, versionsOf } from "./lib/sales/plans";

const { companyQuery, managerMutation } = entitledBuilders({ feature: "commercial_facilities" });

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
/** How far ahead shifts are shown. Recurring visits are made further ahead than this. */
const AHEAD = 14 * DAY;
const MAX_TEAM = 40;
const MAX_FILES = 20;

type Ctx = QueryCtx | MutationCtx;
const isFacility = (property: Doc<"properties">) => property.kind === "office" || property.kind === "commercial";
const nameOf = (property: Doc<"properties">) => property.label?.trim() || property.address.line1;

const jobsBetween = (ctx: Ctx, property: Doc<"properties">, from: number, to: number, limit: number) =>
  ctx.db
    .query("jobs")
    .withIndex("by_company_property_start", (q) => q.eq("companyId", property.companyId).eq("propertyId", property._id).gte("startsAt", from).lt("startsAt", to))
    .take(limit);

const openAlert = async (ctx: Ctx, job: Doc<"jobs">) => {
  const last = await ctx.db
    .query("facilityAlerts")
    .withIndex("by_company_job", (q) => q.eq("companyId", job.companyId).eq("jobId", job._id))
    .order("desc")
    .first();
  return last && last.clearedAt === undefined ? last : null;
};

/** A person reviewed the finished visit: Quality approved it, or someone closed the crew's report after looking at it. */
async function reviewedAt(ctx: Ctx, job: Doc<"jobs">): Promise<number | null> {
  if (job.completionReview?.decision === "closed") return job.completionReview.at;
  if (job.status !== "completed" && !job.completionReportedAt) return null;
  const review = await ctx.db
    .query("qualityReviews")
    .withIndex("by_company_job", (q) => q.eq("companyId", job.companyId).eq("jobId", job._id))
    .order("desc")
    .first();
  return review?.decision?.outcome === "approved" ? review.decision.at : null;
}

/** Cleaners' names, each read once. */
const cleanerNames = (ctx: Ctx) => {
  const known = new Map<string, Promise<string>>();
  return (id: Id<"cleaners">): Promise<string> => {
    const kept = known.get(id) ?? ctx.db.get(id).then((row) => row?.name ?? "A cleaner");
    known.set(id, kept);
    return kept;
  };
};

/** Buildings to show: those with a record here, and those under a commercial contract or recurring plan. */
async function facilityProperties(ctx: Ctx, company: Doc<"companies">) {
  const rows = await ctx.db
    .query("facilities")
    .withIndex("by_company_property", (q) => q.eq("companyId", company._id))
    .take(300);
  const usage = await siteUsage(ctx, company);
  const ids = [...new Set<Id<"properties">>([...usage.active, ...usage.planned, ...rows.map((row) => row.propertyId)])];
  return { ids, usage, records: new Map(rows.map((row) => [row.propertyId as string, row])) };
}

/** Every building, with the next 7 days' cover. The ones that need someone come first. */
export const board = companyQuery({
  supervisor: true,
  args: { asOf: v.number() },
  handler: async (ctx, args) => {
    const verdict = await commercialVerdict(ctx, ctx.company, "commercial_facilities");
    if (!verdict.ok) return { allowed: false as const, why: verdict.words };
    const found = await facilityProperties(ctx, ctx.company);
    const shown = found.ids.slice(0, 150);
    // Seven days from today on the company's clock. A shift goes under its own building's date, so an evening shift in
    // another time zone is on the evening the crew works it.
    const first = todayIn(ctx.company.timezone, args.asOf);
    const days = Array.from({ length: 7 }, (_, index) => dayString(dayNumber(first)! + index));
    const nameOfCleaner = cleanerNames(ctx);
    const yes = await waitingOnYes(ctx, ctx.companyId);
    // Asked for together: one building after another took seconds for a company with many.
    const read = async (id: Id<"properties">) => {
      const property = await ctx.db.get(id);
      if (!property || property.companyId !== ctx.companyId || property.status !== "active") return null;
      const facility = found.records.get(id) ?? null;
      const timezone = siteTimezone(property, ctx.company);
      const customer = await ctx.db.get(property.customerId);
      const shifts = (await jobsBetween(ctx, property, args.asOf - 12 * HOUR, args.asOf + 7 * DAY, 40)).filter((job) => job.status !== "cancelled" && job.endsAt > args.asOf);
      let covered = 0;
      let waiting = 0;
      let short = 0;
      let firstShort: number | null = null;
      let alerted = false;
      const week = [];
      const seen = await Promise.all(
        shifts.map(async (job) => {
          const assignments = await jobAssignments(ctx, job);
          const placed = assignments.flatMap((row) => ((stage) => (stage ? [{ row, stage }] : []))(placeStage(row)));
          const people = await Promise.all(placed.map(async ({ row, stage }) => ({ cleanerId: row.cleanerId, name: await nameOfCleaner(row.cleanerId), stage })));
          return { job, cover: shiftCover(job, assignments), people, brief: await shiftBrief(ctx, ctx.company, job, assignments, yes, nameOfCleaner, args.asOf) };
        }),
      );
      for (const { job, cover, people, brief } of seen) {
        const date = todayIn(timezone, job.startsAt);
        // A shift that began last night and is still running is shown today.
        week.push({ jobId: job._id, date: date < first ? first : date, startsAt: job.startsAt, endsAt: job.endsAt, required: cover.required, open: cover.open, offersOut: cover.offersOut, people, ...brief });
        if (cover.open === 0) covered += 1;
        else {
          if (cover.offersOut >= cover.open) waiting += 1;
          else short += 1;
          firstShort ??= job.startsAt;
          if (await openAlert(ctx, job)) alerted = true;
        }
      }
      const team = facility ? await teamPeople(ctx, ctx.companyId, teamFor(facility, null)) : null;
      const supervisor = facility?.supervisorId ? await ctx.db.get(facility.supervisorId) : null;
      return {
        propertyId: property._id,
        customerId: property.customerId,
        name: nameOf(property),
        address: property.address.line1,
        client: customer?.name ?? "A client",
        city: property.address.city,
        timezone,
        planned: found.usage.planned.has(id),
        next: shifts[0] ? { startsAt: shifts[0].startsAt, endsAt: shifts[0].endsAt } : null,
        shifts: shifts.length,
        covered,
        waiting,
        short,
        firstShort,
        alerted,
        regulars: team?.regular.length ?? 0,
        hasTeam: Boolean(facility?.teams.length),
        supervisor: supervisor?.status === "active" ? supervisor.name : null,
        week,
      };
    };
    const rows = (await Promise.all(shown.map(read))).filter((row) => row !== null);
    rows.sort((a, b) => (a.firstShort ?? Infinity) - (b.firstShort ?? Infinity) || (a.next?.startsAt ?? Infinity) - (b.next?.startsAt ?? Infinity) || a.name.localeCompare(b.name));
    return { allowed: true as const, rows, more: found.ids.length - shown.length, companyTimezone: ctx.company.timezone, days, canManage: runsBuildings(ctx.role) };
  },
});

/** One building: its team, its shifts and what the site asks for. Null when the property isn't an office or commercial site. */
export const view = companyQuery({
  supervisor: true,
  args: { propertyId: v.id("properties"), asOf: v.number() },
  handler: async (ctx, args) => {
    const property = await owned(ctx, args.propertyId);
    if (!isFacility(property)) return null;
    const verdict = await commercialVerdict(ctx, ctx.company, "commercial_facilities");
    if (!verdict.ok) return { allowed: false as const, why: verdict.words };
    const facility = await facilityOf(ctx, ctx.companyId, property._id);
    const timezone = siteTimezone(property, ctx.company);
    const mark = dispatchPolicy(ctx.company).weeklyHoursMark;
    const names = new Map<string, Doc<"cleaners"> | null>();
    const cleaner = async (id: Id<"cleaners">) => {
      if (!names.has(id)) names.set(id, await ctx.db.get(id));
      return names.get(id) ?? null;
    };

    const plans = [];
    let contract: { setupId: Id<"serviceSetups">; siteKey: string; title: string; status: "pending" | "active" } | null = null;
    for (const plan of await ctx.db
      .query("recurringPlans")
      .withIndex("by_company_property", (q) => q.eq("companyId", ctx.companyId).eq("propertyId", property._id))
      .take(20)) {
      if (plan.status !== "active" && plan.status !== "paused") continue;
      const agreed: Doc<"serviceContracts"> | null = !contract && plan.contractId && plan.contractSiteKey ? await ctx.db.get(plan.contractId) : null;
      if (agreed) contract = { setupId: agreed.setupId, siteKey: plan.contractSiteKey!, title: agreed.title, status: agreed.status };
      const version = (await versionsOf(ctx, plan._id)).at(-1);
      plans.push({ id: plan._id, status: plan.status, label: version ? `${cadenceLabel(version.cadence as Cadence)}, ${minuteWords(version.arrivalMinute)}` : "Recurring service" });
    }

    const facts = await companyFacts(ctx, ctx.company);
    const person = async (id: Id<"cleaners">) => {
      const row = await cleaner(id);
      if (!row) return null;
      const readiness = readinessOf(row, facts, ctx.company, args.asOf);
      const missing = (facility?.requiredSkills ?? []).filter((skill) => !row.skills.includes(skill));
      const problem = row.status !== "ready" || readiness.state !== "ready" ? "Not ready for work" : missing.length ? `Needs: ${missing.join(", ")}` : null;
      return { id, name: row.name, problem };
    };
    const people = async (ids: Id<"cleaners">[]) => (await Promise.all(ids.map(person))).filter((row) => row !== null);
    const teams = [];
    for (const team of facility?.teams ?? []) {
      const now = await teamPeople(ctx, ctx.companyId, team);
      teams.push({ planId: team.planId ?? null, crewId: team.crewId ?? null, regularIds: team.regularIds, backupIds: team.backupIds, regular: await people(now.regular), backup: await people(now.backup) });
    }

    const yes = await waitingOnYes(ctx, ctx.companyId);
    const nameOfCleaner = async (id: Id<"cleaners">) => (await cleaner(id))?.name ?? "A cleaner";
    const shifts = [];
    for (const job of await jobsBetween(ctx, property, args.asOf - DAY, args.asOf + AHEAD, 60)) {
      if (job.status === "cancelled") continue;
      const assignments = await jobAssignments(ctx, job);
      const planId = await planOfJob(ctx, job);
      const team = facility ? await teamPeople(ctx, ctx.companyId, teamFor(facility, planId)) : { regular: [], backup: [] };
      const crew = [];
      for (const row of assignments) {
        const stage = placeStage(row);
        if (!stage) continue;
        const upcoming = job.status === "scheduled" && job.startsAt > args.asOf;
        const minutes = upcoming && mark > 0 ? (await weekMinutes(ctx, ctx.company, row.cleanerId, job.startsAt, job._id)) + (job.endsAt - job.startsAt) / 60_000 : 0;
        crew.push({ assignmentId: row._id, cleanerId: row.cleanerId, name: (await cleaner(row.cleanerId))?.name ?? "A cleaner", stage, role: row.role ?? "lead", site: team.regular.includes(row.cleanerId) ? ("regular" as const) : team.backup.includes(row.cleanerId) ? ("backup" as const) : null, hours: hoursWarning(minutes, mark) });
      }
      const closure = closureDuring(facility, job, timezone);
      const alert = await openAlert(ctx, job);
      shifts.push({
        jobId: job._id,
        planId,
        startsAt: job.startsAt,
        endsAt: job.endsAt,
        status: job.status,
        ...shiftCover(job, assignments),
        ...(await shiftBrief(ctx, ctx.company, job, assignments, yes, nameOfCleaner, args.asOf)),
        crew,
        reviewedAt: await reviewedAt(ctx, job),
        closed: closure?.reason ?? null,
        outside: job.status === "scheduled" ? outsideHours(property.details, job, timezone) : null,
        alertedAt: alert?.at ?? null,
      });
    }

    const manage = runsBuildings(ctx.role);
    const contacts = (await contactsOf(ctx, ctx.companyId, property.customerId)).filter((row) => row.status === "active");
    const contact = (id: Id<"clientContacts"> | undefined) => {
      const row = id ? contacts.find((item) => item._id === id) : undefined;
      return row ? { id: row._id, name: row.name, title: row.title ?? null, phone: row.phone ?? null, email: row.email ?? null } : null;
    };
    const members = await ctx.db
      .query("members")
      .withIndex("by_company", (q) => q.eq("companyId", ctx.companyId))
      .take(200);
    const supervisor = members.find((row) => row._id === facility?.supervisorId && row.status === "active");
    const crews = await ctx.db
      .query("crews")
      .withIndex("by_company_status", (q) => q.eq("companyId", ctx.companyId).eq("status", "active"))
      .take(100);
    const ready = manage
      ? await ctx.db
          .query("cleaners")
          .withIndex("by_company_status", (q) => q.eq("companyId", ctx.companyId).eq("status", "ready"))
          .take(200)
      : [];
    return {
      allowed: true as const,
      name: property.label ?? property.address.line1,
      address: [property.address.line1, property.address.city].filter(Boolean).join(", "),
      canManage: manage,
      /** Agents that can work here now: on the company's plan, and not paused. */
      agents: (await Promise.all((["dispatch", "quality", "retention"] as const).map(async (agent) => ({ agent, on: !ctx.company.pausedAgents.includes(agent) && (await agentMayAct(ctx, ctx.company, agent)).ok })))).filter((row) => row.on).map((row) => row.agent),
      /** The building's own details: contacts, rules, who answers for it. A Supervisor reads them. */
      canEditDetails: isManager(ctx.role),
      revision: facility?.revision ?? 0,
      timezone,
      companyTimezone: ctx.company.timezone,
      week: weekOf(args.asOf, ctx.company.timezone),
      billingContact: contact(facility?.billingContactId),
      managerContact: contact(facility?.managerContactId),
      supervisor: supervisor ? { id: supervisor._id, name: supervisor.name } : null,
      alertHours: facility?.alertHours ?? DEFAULT_ALERT_HOURS,
      entryRules: facility?.entryRules ?? null,
      storage: facility?.storage ?? null,
      equipment: facility?.equipment ?? null,
      safety: facility?.safety ?? null,
      requiredSkills: facility?.requiredSkills ?? [],
      closures: facility?.closures ?? [],
      files: await Promise.all((facility?.files ?? []).map(async (row) => ({ storageId: row.storageId, name: row.name, at: row.at, ...(await fileView(ctx, row.storageId)) }))),
      plans,
      /** The service contract this building's recurring plan came from, for its scope of work. */
      contract,
      teams,
      shifts,
      options: manage
        ? {
            contacts: contacts.map((row) => ({ id: row._id, name: row.name })),
            members: members.filter((row) => row.status === "active").map((row) => ({ id: row._id, name: row.name })),
            crews: crews.filter((row) => row.kind === "permanent").map((row) => ({ id: row._id, name: row.name })),
            cleaners: ready.map((row) => ({ id: row._id, name: row.name })).sort((a, b) => a.name.localeCompare(b.name)),
          }
        : null,
    };
  },
});

function minuteWords(minute: number): string {
  const hour = Math.floor(minute / 60) % 24;
  return `${hour % 12 || 12}:${String(minute % 60).padStart(2, "0")} ${hour < 12 ? "AM" : "PM"}`;
}

/**
 * Who could take an open place on a shift, by Dispatch's own rules, and why the building's own people can't. A person
 * then asks one of them (ask), which checks everything again.
 */
export const replacements = companyQuery({
  supervisor: true,
  args: { jobId: v.id("jobs"), asOf: v.number() },
  handler: async (ctx, args) => {
    const job = await owned(ctx, args.jobId);
    const verdict = await commercialVerdict(ctx, ctx.company, "commercial_facilities");
    if (!verdict.ok) return null;
    const found = withoutCrew(await candidatesFor(ctx, ctx.company, job));
    const mark = dispatchPolicy(ctx.company).weeklyHoursMark;
    const facility = await facilityOf(ctx, ctx.companyId, job.propertyId);
    const team = facility ? await teamPeople(ctx, ctx.companyId, teamFor(facility, await planOfJob(ctx, job))) : { regular: [], backup: [] };
    const own = new Set<string>([...team.regular, ...team.backup]);
    const candidates = [];
    for (const row of found.candidates.slice(0, 8)) {
      const minutes = mark > 0 ? (await weekMinutes(ctx, ctx.company, row.cleanerId as Id<"cleaners">, job.startsAt, job._id)) + (job.endsAt - job.startsAt) / 60_000 : 0;
      candidates.push({ cleanerId: row.cleanerId as Id<"cleaners">, name: row.name, site: row.siteRole ?? null, reasons: row.reasons.slice(0, 4), /** Pay is the Owner's to see, as everywhere in Dispatch. */ payCents: ctx.role === "owner" && row.pay.ok ? row.pay.payCents : null, hours: hoursWarning(minutes, mark) });
    }
    /** Everyone Dispatch looked at for this shift, whether they can take it or not. */
    const checked = found.candidates.length + found.excluded.length;
    return { checked, candidates, unavailable: found.excluded.filter((row) => own.has(row.cleanerId) && row.code !== "on_this_job" && row.code !== "offer_out").map((row) => ({ name: row.name, reason: row.reason })) };
  },
});

/** One shift, step by step: who dropped out, who was asked, what waits on a person, and what the crew has done. */
export const work = companyQuery({
  supervisor: true,
  args: { jobId: v.id("jobs"), asOf: v.number() },
  handler: async (ctx, args) => {
    const job = await owned(ctx, args.jobId);
    if (!(await commercialVerdict(ctx, ctx.company, "commercial_facilities")).ok) return null;
    const [property, assignments] = await Promise.all([ctx.db.get(job.propertyId), jobAssignments(ctx, job)]);
    return {
      jobId: job._id,
      startsAt: job.startsAt,
      endsAt: job.endsAt,
      timezone: property ? siteTimezone(property, ctx.company) : ctx.company.timezone,
      ...shiftCover(job, assignments),
      ...(await shiftStory(ctx, ctx.company, job, assignments, cleanerNames(ctx), args.asOf, isManager(ctx.role))),
    };
  },
});

/** What happened at one building lately, by agents and by people, newest first (docs/commercial/04-pages.md). */
export const happened = companyQuery({
  supervisor: true,
  args: { propertyId: v.id("properties"), asOf: v.number() },
  handler: async (ctx, args) => {
    const property = await owned(ctx, args.propertyId);
    if (!isFacility(property) || !(await commercialVerdict(ctx, ctx.company, "commercial_facilities")).ok) return null;
    return { timezone: siteTimezone(property, ctx.company), rows: await buildingHistory(ctx, ctx.company, property, await jobsBetween(ctx, property, args.asOf - AHEAD, args.asOf + AHEAD, 60), cleanerNames(ctx), args.asOf) };
  },
});

/** Why offering this is more than running the building: a closed day, outside the agreed hours, or past the week's mark. */
async function exceptionOf(ctx: MutationCtx, company: Doc<"companies">, job: Doc<"jobs">, cleaner: Doc<"cleaners">): Promise<string | null> {
  const property = (await ctx.db.get(job.propertyId))!;
  const timezone = siteTimezone(property, company);
  const closed = closureDuring(await facilityOf(ctx, company._id, property._id), job, timezone);
  if (closed) return `The building is closed then: ${closed.reason}.`;
  const outside = outsideHours(property.details, job, timezone);
  if (outside) return outside.endsWith(".") ? outside : `${outside}.`;
  const mark = dispatchPolicy(company).weeklyHoursMark;
  const minutes = mark > 0 ? (await weekMinutes(ctx, company, cleaner._id, job.startsAt, job._id)) + (job.endsAt - job.startsAt) / 60_000 : 0;
  return mark > 0 && minutes > mark * 60 ? `It would take ${cleaner.name} past ${mark} hours that week.` : null;
}

/** Offers an open place to one person, at the pay their own rate gives. They have it only when they accept. */
export const ask = managerMutation({
  supervisor: true,
  fullPlan: true,
  args: { jobId: v.id("jobs"), cleanerId: v.id("cleaners") },
  handler: async (ctx, args) => {
    const job = await owned(ctx, args.jobId);
    const cleaner = await owned(ctx, args.cleanerId);
    const assignments = await jobAssignments(ctx, job);
    const history = await jobHistory(ctx, job, assignments);
    const pay = payFor(cleaner, job, history.crewPay);
    if (!pay.ok) throw userError(`${cleaner.name} ${pay.reason}.`);
    const respondBy = Math.min(Date.now() + dispatchSettings(ctx.company).offerWindowMinutes * 60_000, job.startsAt);
    const request = { company: ctx.company, job, cleaner, respondBy, payCents: pay.payCents, rules: personRules(false) };
    const problem = await offerProblem(ctx, request, { assignments, history });
    if (problem) throw userError(problem);
    // What needs a Manager's eye, a Supervisor asks for and doesn't decide.
    const exception = ctx.role === "supervisor" ? await exceptionOf(ctx, ctx.company, job, cleaner) : null;
    if (exception) {
      const key = `shift-exception:${job._id}:${cleaner._id}`;
      if (!(await liveTaskByKey(ctx, ctx.companyId, key)))
        await openTask(ctx, {
          companyId: ctx.companyId,
          agent: "dispatch",
          title: `Decide on ${cleaner.name} for a shift`.slice(0, 200),
          nextAction: `${ctx.member.name} asked to offer it. ${exception} An Owner or Manager offers it from the building's page, or leaves it.`.slice(0, 500),
          dueAt: Math.max(Date.now() + 60 * 60_000, Math.min(job.startsAt, Date.now() + 86_400_000)),
          completionCondition: "The place is offered, or a person decided against it.",
          about: { table: "jobs", id: job._id },
          key,
          actor: byMember(ctx),
        });
      return { respondBy: null, needsManager: `${exception} An Owner or Manager decides on this one, and they have been told.` };
    }
    await placeOffer(ctx, request, byMember(ctx));
    await coverJob(ctx, job._id);
    return { respondBy, needsManager: null };
  },
});

// ── Changes ─────────────────────────────────────────────────────────────────────────────────

const teamValidator = v.object({ planId: v.optional(v.id("recurringPlans")), crewId: v.optional(v.id("crews")), regularIds: v.array(v.id("cleaners")), backupIds: v.array(v.id("cleaners")) });
const STALE = "Someone else saved this building after you opened it. Reload to see their changes, then make yours again.";

function siteNote(value: string | undefined, label: string): string | undefined {
  const note = optionalText(value, label, 1000);
  if (note && withoutCodes(note) !== note) throw userError(`${label} looks like it has a code in it. Put codes in the property's access instructions, which only Owners, Managers and the accepted crew can see.`);
  return note;
}

async function facilityFor(ctx: MutationCtx & { companyId: Id<"companies"> }, propertyId: Id<"properties">, revision: number): Promise<{ property: Doc<"properties">; facility: Facility }> {
  const property = await owned(ctx, propertyId);
  if (!isFacility(property)) throw userError("Building crews are for offices and commercial sites. Change what kind of property this is first.");
  const found = await facilityOf(ctx, ctx.companyId, propertyId);
  if ((found?.revision ?? 0) !== revision) throw userError(STALE);
  if (found) return { property, facility: found };
  const now = Date.now();
  const id = await ctx.db.insert("facilities", { companyId: ctx.companyId, propertyId, revision: 0, requiredSkills: [], closures: [], teams: [], alertHours: DEFAULT_ALERT_HOURS, files: [], createdAt: now, updatedAt: now });
  return { property, facility: (await ctx.db.get(id))! };
}

/** Saves the parts that were edited. Shifts already offered or accepted stay with the people who have them. */
export const save = managerMutation({
  supervisor: true,
  fullPlan: true,
  args: {
    propertyId: v.id("properties"),
    revision: v.number(),
    details: v.optional(
      v.object({
        billingContactId: v.union(v.id("clientContacts"), v.null()),
        managerContactId: v.union(v.id("clientContacts"), v.null()),
        supervisorId: v.union(v.id("members"), v.null()),
        alertHours: v.number(),
        entryRules: v.optional(v.string()),
        storage: v.optional(v.string()),
        equipment: v.optional(v.string()),
        safety: v.optional(v.string()),
        requiredSkills: v.array(v.string()),
      }),
    ),
    closures: v.optional(v.array(v.object({ from: v.string(), to: v.string(), reason: v.string() }))),
    teams: v.optional(v.array(teamValidator)),
  },
  handler: async (ctx, args) => {
    const { property, facility } = await facilityFor(ctx, args.propertyId, args.revision);
    const next: Partial<Facility> = {};
    if (args.details && !isManager(ctx.role)) throw userError("An Owner or Manager changes a building's details.", "not_allowed");
    if (args.details) {
      const d = args.details;
      for (const id of [d.billingContactId, d.managerContactId]) {
        if (id && (await owned(ctx, id)).customerId !== property.customerId) throw userError("That contact belongs to a different client.");
      }
      if (d.supervisorId && (await owned(ctx, d.supervisorId)).status !== "active") throw userError("Choose someone who is active in your company.");
      if (!Number.isInteger(d.alertHours) || d.alertHours < 1 || d.alertHours > 72) throw userError("Choose a warning from 1 to 72 hours before the shift.");
      Object.assign(next, {
        billingContactId: d.billingContactId ?? undefined,
        managerContactId: d.managerContactId ?? undefined,
        supervisorId: d.supervisorId ?? undefined,
        alertHours: d.alertHours,
        entryRules: siteNote(d.entryRules, "Entry rules"),
        storage: siteNote(d.storage, "Storage"),
        equipment: siteNote(d.equipment, "Equipment"),
        safety: siteNote(d.safety, "Safety"),
        requiredSkills: tags(d.requiredSkills, "Skills"),
      });
    }
    if (args.closures) {
      if (args.closures.length > 60) throw userError("Keep up to 60 closures. Remove past ones first.");
      next.closures = args.closures
        .map((row) => {
          if (dayNumber(row.from) === null || dayNumber(row.to) === null || row.to < row.from) throw userError("Each closure needs a first day, and a last day that isn't before it.");
          return { from: row.from, to: row.to, reason: text(row.reason, "Why it is closed", 120) };
        })
        .sort((a, b) => a.from.localeCompare(b.from));
    }
    if (args.teams) {
      const seen = new Set<string>();
      const teams: Facility["teams"] = [];
      for (const team of args.teams) {
        const key = team.planId ?? "site";
        if (seen.has(key)) throw userError("Each schedule can have one team.");
        seen.add(key);
        if (team.planId && (await owned(ctx, team.planId)).propertyId !== property._id) throw userError("That schedule is for a different property.");
        if (team.crewId && (await owned(ctx, team.crewId)).kind !== "permanent") throw userError("Choose a permanent crew.");
        const regularIds = [...new Set(team.regularIds)];
        const backupIds = [...new Set(team.backupIds)].filter((id) => !regularIds.includes(id));
        if (regularIds.length + backupIds.length > MAX_TEAM) throw userError(`A team can have up to ${MAX_TEAM} people.`);
        for (const id of [...regularIds, ...backupIds]) {
          const person = await owned(ctx, id);
          if (person.status === "ended") throw userError(`${person.name}'s engagement has ended.`);
        }
        if (team.crewId || regularIds.length || backupIds.length) teams.push({ ...(team.planId ? { planId: team.planId } : {}), ...(team.crewId ? { crewId: team.crewId } : {}), regularIds, backupIds });
      }
      next.teams = teams;
    }
    const revision = facility.revision + 1;
    await ctx.db.patch(facility._id, { ...next, revision, updatedAt: Date.now() });
    const changed = [args.details ? "details" : null, args.closures ? "closures" : null, args.teams ? "team" : null].filter(Boolean).join(", ");
    await recordEvent(ctx, { companyId: ctx.companyId, type: "facility.updated", actor: byMember(ctx), subject: { table: "facilities", id: facility._id }, data: { propertyId: property._id, changed } });
    return { revision };
  },
});

export const uploadUrl = managerMutation({ fullPlan: true, args: {}, handler: async (ctx) => ctx.storage.generateUploadUrl() });

/** Keeps a floor plan with the building. The office sees it; it is not on the crew's page. */
export const addFile = managerMutation({
  fullPlan: true,
  args: { propertyId: v.id("properties"), revision: v.number(), storageId: v.id("_storage"), name: v.string() },
  handler: async (ctx, args) => {
    const { facility } = await facilityFor(ctx, args.propertyId, args.revision);
    if (facility.files.length >= MAX_FILES) throw userError(`A building can have up to ${MAX_FILES} files. Remove one first.`);
    if (!(await freshUpload(ctx, args.storageId))) throw userError("The file didn't finish uploading. Try again.");
    const admitted = await admitFile(ctx, { storageId: args.storageId, policy: "document", source: "facility.plan", companyId: ctx.companyId, fromLink: false });
    if ("refused" in admitted) throw userError(admitted.refused);
    const revision = facility.revision + 1;
    await ctx.db.patch(facility._id, { files: [...facility.files, { storageId: args.storageId, name: text(args.name, "The file's name", 120), by: ctx.member._id, at: Date.now() }], revision, updatedAt: Date.now() });
    await recordEvent(ctx, { companyId: ctx.companyId, type: "facility.file_added", actor: byMember(ctx), subject: { table: "facilities", id: facility._id }, data: { propertyId: args.propertyId } });
    return { revision };
  },
});

export const removeFile = managerMutation({
  fullPlan: true,
  args: { propertyId: v.id("properties"), revision: v.number(), storageId: v.id("_storage") },
  handler: async (ctx, args) => {
    const { facility } = await facilityFor(ctx, args.propertyId, args.revision);
    const file = facility.files.find((row) => row.storageId === args.storageId);
    if (!file) return { revision: facility.revision };
    const revision = facility.revision + 1;
    await ctx.db.patch(facility._id, { files: facility.files.filter((row) => row !== file), revision, updatedAt: Date.now() });
    await deleteStored(ctx, file.storageId);
    await recordEvent(ctx, { companyId: ctx.companyId, type: "facility.file_removed", actor: byMember(ctx), subject: { table: "facilities", id: facility._id }, data: { propertyId: args.propertyId } });
    return { revision };
  },
});

// ── The warning before a short shift ──────────────────────────────────────────────────────────────

/**
 * Tells people, once, that a building's shift is close and still short. It tells them again only if the shift is covered and
 * then loses someone, or moves. It asks nobody to work: Dispatch goes on looking for cover as it already was.
 */
export async function checkFacility(ctx: MutationCtx, facility: Facility, now: number): Promise<number> {
  const property = await ctx.db.get(facility.propertyId);
  const company = await ctx.db.get(facility.companyId);
  if (!property || !company || !(await commercialVerdict(ctx, company, "commercial_facilities")).ok) return 0;
  let told = 0;
  for (const job of await jobsBetween(ctx, property, now, now + facility.alertHours * HOUR, 20)) {
    if (job.migration?.held) continue;
    const cover = shiftCover(job, await jobAssignments(ctx, job));
    const alert = await openAlert(ctx, job);
    const settled = job.status !== "scheduled" || cover.open === 0 || (alert !== null && alert.startsAt !== job.startsAt);
    if (alert && settled) await ctx.db.patch(alert._id, { clearedAt: now });
    if (job.status !== "scheduled" || cover.open === 0 || (alert && !settled)) continue;
    const alertId = await ctx.db.insert("facilityAlerts", { companyId: company._id, facilityId: facility._id, jobId: job._id, startsAt: job.startsAt, open: cover.open, at: now });
    await recordEvent(ctx, { companyId: company._id, type: "facility.shift_short", actor: { kind: "system" }, subject: { table: "jobs", id: job._id }, data: { alertId, open: cover.open, required: cover.required, propertyId: property._id } });
    told += 1;
  }
  return told;
}

/** Every building, a page at a time. */
export const sweep = internalMutation({
  args: { cursor: v.optional(v.string()) },
  handler: async (ctx, args) => {
    const page = await ctx.db.query("facilities").paginate({ cursor: args.cursor ?? null, numItems: 25 });
    const now = Date.now();
    for (const facility of page.page) await checkFacility(ctx, facility, now);
    if (!page.isDone) await ctx.scheduler.runAfter(0, internal.commercialFacilities.sweep, { cursor: page.continueCursor });
  },
});
