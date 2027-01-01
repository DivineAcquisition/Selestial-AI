/**
 * The Cleaners workspace: the directory with its operational overview, who is free in a window, adding and
 * importing workers with a duplicate check, and a worker's profile (docs/cleaners/00-architecture.md).
 *
 * Pay and sensitive personnel details never leave this file for a role that may not see them: the
 * directory carries none, and the profile's pay and notes are read by their own Owner- or Manager-only
 * functions.
 */
import { v } from "convex/values";

import type { Doc, Id } from "./_generated/dataModel";
import type { QueryCtx } from "./_generated/server";
import { owned } from "./lib/access";
import { companyQuery, managerMutation, managerQuery, type MemberAccess } from "./lib/builders";
import { attentionFor, conflictsOf, sortAttention, weekSummary, type AttentionItem } from "./lib/cleaners/attention";
import { matchesFor, WHY_WORDS, type Match } from "./lib/cleaners/duplicates";
import { applyTemplate, createWorker, ENGAGEMENT_WORDS, STATUS_WORDS } from "./lib/cleaners/enroll";
import { companyCleaners, companyFacts, DIRECTORY_CAP, initialsOf, readinessOf } from "./lib/cleaners/records";
import { engagementValidator } from "./lib/cleaners/schema";
import { whoIsFree } from "./lib/cleaners/free";
import { commitmentsBetween, companyTime, nameClients, nameCommitments } from "./lib/cleaners/schedule";
import { dayAnswer } from "./lib/cleaners/week";
import { cleanersSettings, DAY } from "./lib/cleaners/settings";
import { userError } from "./lib/errors";
import { byMember, recordEvent } from "./lib/events";
import { isManager, isOwner } from "./lib/roles";
import { tags } from "./lib/text";
import { clock, dayName } from "./lib/time";
import { addLocalDays, atLocalMinute, startOfLocalDay } from "./lib/time";
import { localParts } from "./lib/availability";
import { fileUrl } from "./lib/files/intake";

const plural = (count: number, one: string, many = `${one}s`) => `${count} ${count === 1 ? one : many}`;

/** One line about an open follow-up, for an attention item. */
function followUpWords(row: Doc<"followUps">, timezone: string): string {
  const agent = row.agent === "recruiter" ? "Recruiter" : "Dispatch";
  if (row.status === "awaiting_approval") return `${agent} prepared a reminder. It waits for your approval.`;
  if (row.status === "sent" && row.lastSentAt) return `${agent} sent reminder ${row.attempt} on ${dayName(row.lastSentAt, timezone)}. The next check is ${dayName(row.dueAt, timezone)}.`;
  return `${agent} will send a reminder ${dayName(row.dueAt, timezone)} at ${clock(row.dueAt, timezone)}, if it is still needed then.`;
}

/** What each overview number counts, shown beside it. */
export const OVERVIEW_DEFINITIONS = {
  ready: "Active, with every requirement for work met. Free time is still checked for each job.",
  onboarding: "Not active yet: finishing onboarding, or waiting for a person to make them active.",
  attention: "Have at least one verified item below to review, fix or confirm.",
  working: "Have accepted work on a visit today. Not working today does not mean free.",
} as const;

async function photoUrl(ctx: QueryCtx, cleaner: Doc<"cleaners">): Promise<string | null> {
  return cleaner.photoStorageId ? await fileUrl(ctx, cleaner.photoStorageId) : null;
}

export const directory = companyQuery({
  args: { asOf: v.number(), includeEnded: v.optional(v.boolean()) },
  handler: async (ctx, args) => {
    const company = ctx.company;
    const tz = company.timezone;
    const settings = cleanersSettings(company);
    const now = args.asOf;
    const today = startOfLocalDay(now, tz);
    const tomorrow = addLocalDays(today, 1, tz);
    const horizon = addLocalDays(today, 14, tz);

    const cleaners = await companyCleaners(ctx, ctx.companyId, args.includeEnded ?? false);
    const facts = await companyFacts(ctx, company);
    // Labels are named only where this screen shows them: a cleaner's next visit, and every visit of a cleaner
    // with a conflict (a conflict's words name the other visit too).
    const commitments = await commitmentsBetween(ctx, company, today, horizon, "later");
    const customerNames = new Map<string, string | null>();
    const time = await companyTime(ctx, company, now);
    const claims = await ctx.db
      .query("skillClaims")
      .withIndex("by_company_status", (q) => q.eq("companyId", ctx.companyId).eq("status", "claimed"))
      .take(1000);
    const memberships = (
      await ctx.db
        .query("crewMemberships")
        .withIndex("by_company_cleaner", (q) => q.eq("companyId", ctx.companyId))
        .take(5000)
    ).filter((row) => row.to === undefined);
    const crews = new Map<string, Doc<"crews">>();
    for (const row of memberships) if (!crews.has(row.crewId)) {
      const crew = await ctx.db.get(row.crewId);
      if (crew && crew.status === "active") crews.set(row.crewId, crew);
    }
    const crewsOf = new Map<string, { crewId: Id<"crews">; name: string; role: Doc<"crewMemberships">["role"]; kind: Doc<"crews">["kind"] }[]>();
    for (const row of memberships) {
      const crew = crews.get(row.crewId);
      if (!crew) continue;
      const list = crewsOf.get(row.cleanerId) ?? [];
      list.push({ crewId: row.crewId, name: crew.name, role: row.role, kind: crew.kind });
      crewsOf.set(row.cleanerId, list);
    }
    const claimsOf = new Map<string, number>();
    for (const row of claims) claimsOf.set(row.cleanerId, (claimsOf.get(row.cleanerId) ?? 0) + 1);
    const photos = new Map<string, string | null>();
    await Promise.all(cleaners.map(async (cleaner) => photos.set(cleaner._id, await photoUrl(ctx, cleaner))));
    const subcontractors = await ctx.db
      .query("subcontractors")
      .withIndex("by_company_status", (q) => q.eq("companyId", ctx.companyId))
      .take(200);
    const subName = new Map(subcontractors.map((row) => [row._id as string, row.name]));

    // What Selestial is already doing, so an attention item says it instead of leaving the owner to guess.
    const followUps = new Map<string, Doc<"followUps">[]>();
    for (const status of ["scheduled", "awaiting_approval", "sent"] as const) {
      const open = await ctx.db
        .query("followUps")
        .withIndex("by_company_status", (q) => q.eq("companyId", ctx.companyId).eq("status", status))
        .take(1000);
      for (const row of open) followUps.set(row.cleanerId, [...(followUps.get(row.cleanerId) ?? []), row]);
    }
    // Check-ins that ran out without a reply and went to a person.
    const unanswered = new Map<string, Doc<"followUps">>();
    for (const row of await ctx.db
      .query("followUps")
      .withIndex("by_company_status", (q) => q.eq("companyId", ctx.companyId).eq("status", "stopped"))
      .order("desc")
      .take(500)) {
      if (row.topic === "idle_check_in" && row.taskId && now - row.updatedAt < 30 * 86_400_000 && !unanswered.has(row.cleanerId)) unanswered.set(row.cleanerId, row);
    }
    // Coaching and disputes are for Owners and Managers.
    const coaching = new Map<string, { drafts: number; followUpsDue: { title: string; at: number }[]; openDisputes: number }>();
    if (isManager(ctx.role)) {
      const entry = (id: string) => coaching.get(id) ?? (coaching.set(id, { drafts: 0, followUpsDue: [], openDisputes: 0 }), coaching.get(id)!);
      for (const status of ["draft", "awaiting_review"] as const) {
        for (const row of await ctx.db.query("coachingNotes").withIndex("by_company_status", (q) => q.eq("companyId", ctx.companyId).eq("status", status)).take(500)) entry(row.cleanerId).drafts += 1;
      }
      for (const row of await ctx.db.query("coachingNotes").withIndex("by_company_status", (q) => q.eq("companyId", ctx.companyId).eq("status", "active")).take(1000)) {
        if (row.followUpAt !== undefined && row.followUpAt <= now) entry(row.cleanerId).followUpsDue.push({ title: row.title, at: row.followUpAt });
      }
      for (const row of await ctx.db.query("recordDisputes").withIndex("by_company_cleaner", (q) => q.eq("companyId", ctx.companyId)).take(2000)) {
        if (row.status === "open") entry(row.cleanerId).openDisputes += 1;
      }
    }
    // Each cleaner's next visit is named below. Read together: one after another, 400 cleaners waited a second for it.
    const nextClients = new Set([...commitments.values()].flatMap((held) => held.filter((row) => row.status === "accepted" && row.endsAt > now).sort((a, b) => a.startsAt - b.startsAt).slice(0, 1)).flatMap((row) => (row.unnamed ? [row.unnamed.customerId] : [])));
    await nameClients(ctx, nextClients, customerNames);
    const attention: AttentionItem[] = [];
    const rows = [];
    for (const cleaner of cleaners) {
      const ready = readinessOf(cleaner, facts, company, now);
      const windows = (facts.windows.get(cleaner._id) ?? []).map((row) => ({ weekday: row.weekday, startMinute: row.startMinute, endMinute: row.endMinute }));
      const held = (commitments.get(cleaner._id) ?? []).sort((a, b) => a.startsAt - b.startsAt);
      const own = time.get(cleaner._id) ?? { absences: [], extraAvailable: [] };
      let conflicts = conflictsOf({ commitments: held, absences: own.absences, windows, extraAvailable: own.extraAvailable, timezone: tz });
      if (conflicts.length > 0) {
        await nameCommitments(ctx, company, held, customerNames);
        conflicts = conflictsOf({ commitments: held, absences: own.absences, windows, extraAvailable: own.extraAvailable, timezone: tz });
      }
      const items = attentionFor({
        cleaner: { id: cleaner._id, name: cleaner.name, status: cleaner.status, phone: cleaner.phone, email: cleaner.email, hasPay: Boolean(cleaner.pay) || cleaner.engagement === "subcontractor", availabilityConfirmedAt: cleaner.availabilityConfirmedAt, createdAt: cleaner.createdAt },
        readiness: ready,
        weeklyWindows: windows.length,
        conflicts,
        skillClaims: claimsOf.get(cleaner._id) ?? 0,
        now,
        timezone: tz,
        settings,
        viewerIsOwner: isOwner(ctx.role),
        performance: coaching.get(cleaner._id),
        checkIn: cleaner.checkIn ? { answer: cleaner.checkIn.answer, at: cleaner.checkIn.at } : null,
        checkInsUnanswered: unanswered.has(cleaner._id) ? { attempts: unanswered.get(cleaner._id)!.attempt, at: unanswered.get(cleaner._id)!.updatedAt } : null,
      });
      for (const item of items) {
        const topic = item.kind === "missing_requirements" ? "onboarding" : item.kind === "availability_unconfirmed" ? "availability" : null;
        // A check-in in progress is said on the profile; once unanswered it is its own item above.
        const row = topic ? followUps.get(cleaner._id)?.find((entry) => entry.topic === topic) : undefined;
        if (row) item.selestial = followUpWords(row, tz);
      }
      attention.push(...items);
      const next = held.find((row) => row.status === "accepted" && row.endsAt > now) ?? null;
      if (next) await nameCommitments(ctx, company, [next], customerNames);
      const offered = held.filter((row) => row.status === "offered" && row.startsAt > now).length;
      const workingToday = held.some((row) => row.status === "accepted" && row.startsAt >= today && row.startsAt < tomorrow);
      const firstOpen = ready.requirements.find((view) => !view.met && view.effect === "blocks_assignments") ?? ready.requirements.find((view) => !view.met) ?? null;
      rows.push({
        cleanerId: cleaner._id,
        name: cleaner.name,
        initials: initialsOf(cleaner.name),
        photoUrl: photos.get(cleaner._id) ?? null,
        engagement: cleaner.engagement,
        engagementWords: ENGAGEMENT_WORDS[cleaner.engagement],
        subcontractor: cleaner.subcontractorId ? { id: cleaner.subcontractorId, name: subName.get(cleaner.subcontractorId) ?? "Subcontractor" } : null,
        status: cleaner.status,
        statusWords: STATUS_WORDS[cleaner.status],
        readiness: { state: ready.state, summary: ready.summary, nextStep: ready.nextStep, blockers: ready.blockers.map((view) => view.label), progress: ready.progress, payoutReady: ready.payoutReady },
        /** The first requirement still open, for the onboarding-stage filter. Null when every one is met. */
        stage: firstOpen ? { key: firstOpen.key, label: firstOpen.label } : null,
        serviceAreas: cleaner.serviceAreas,
        skills: cleaner.skills,
        crews: crewsOf.get(cleaner._id) ?? [],
        week: weekSummary(windows),
        next: next ? { jobId: next.jobId, startsAt: next.startsAt, label: next.label } : null,
        offersWaiting: offered,
        workingToday,
        attention: items.length,
        hasPhone: Boolean(cleaner.phone),
        /** Something is open that they do themselves, so a reminder has something to say. Sending checks again. */
        remindable: isManager(ctx.role) && !cleaner.migration?.held && (cleaner.status === "onboarding" || cleaner.status === "ready") && Boolean(cleaner.phone || cleaner.email) && ready.requirements.some((view) => !view.met && view.cleanerCompletes && (view.state === "not_started" || view.state === "needs_changes" || view.state === "expired")),
        createdAt: cleaner.createdAt,
      });
    }
    rows.sort((a, b) => a.name.localeCompare(b.name));
    const attentionCleaners = new Set(attention.map((item) => item.cleanerId));
    const active = rows.filter((row) => row.status !== "ended");
    return {
      overview: {
        ready: { count: active.filter((row) => row.readiness.state === "ready").length, definition: OVERVIEW_DEFINITIONS.ready },
        onboarding: { count: active.filter((row) => row.status === "onboarding").length, definition: OVERVIEW_DEFINITIONS.onboarding },
        attention: { count: attentionCleaners.size, definition: OVERVIEW_DEFINITIONS.attention },
        working: { count: active.filter((row) => row.workingToday).length, definition: OVERVIEW_DEFINITIONS.working },
        total: active.length,
      },
      attention: sortAttention(attention),
      rows,
      filters: {
        crews: [...crews.values()].filter((crew) => crew.kind === "permanent").map((crew) => ({ id: crew._id, name: crew.name })),
        areas: [...new Set(rows.flatMap((row) => row.serviceAreas))].sort(),
        skills: [...new Set(rows.flatMap((row) => row.skills))].sort(),
        subcontractors: subcontractors.filter((row) => row.status !== "ended").map((row) => ({ id: row._id, name: row.name })),
        stages: facts.definitions.map((def) => ({ key: def.key, label: def.label })),
      },
      capped: cleaners.length >= DIRECTORY_CAP,
    };
  },
});

/**
 * Seven days from `from`, person by person: working, asked, free, away, a clash, or no hours given (lib/cleaners/week.ts).
 * Active people only. `ready` says whether they can be offered work at all: free time alone never makes someone ready.
 */
export const week = companyQuery({
  args: { from: v.number(), asOf: v.number() },
  handler: async (ctx, args) => {
    const company = ctx.company;
    const tz = company.timezone;
    const first = startOfLocalDay(args.from, tz);
    const starts = Array.from({ length: 8 }, (_, index) => addLocalDays(first, index, tz));
    const weekdays = starts.slice(0, 7).map((start) => localParts(start + DAY / 2, tz).weekday);
    const cleaners = (await companyCleaners(ctx, ctx.companyId)).filter((row) => row.status === "ready");
    const facts = await companyFacts(ctx, company);
    const commitments = await commitmentsBetween(ctx, company, first, starts[7], "later");
    const time = await companyTime(ctx, company, first);
    const names = new Map<string, string | null>();
    // The same few start and end times repeat across a team, so each is worked out once a day.
    const minutes = new Map<string, number>();
    const minuteAt = (day: number, minute: number) => {
      const key = `${day}:${minute}`;
      const known = minutes.get(key) ?? atLocalMinute(starts[day], minute, tz);
      minutes.set(key, known);
      return known;
    };
    const photos = new Map<string, string | null>();
    await Promise.all(cleaners.map(async (cleaner) => photos.set(cleaner._id, await photoUrl(ctx, cleaner))));
    const rows = [];
    for (const cleaner of cleaners) {
      const windows = (facts.windows.get(cleaner._id) ?? []).map((row) => ({ weekday: row.weekday, startMinute: row.startMinute, endMinute: row.endMinute }));
      const held = commitments.get(cleaner._id) ?? [];
      const own = time.get(cleaner._id) ?? { absences: [], extraAvailable: [] };
      let conflicts = conflictsOf({ commitments: held, absences: own.absences, windows, extraAvailable: own.extraAvailable, timezone: tz });
      if (conflicts.length > 0) {
        await nameCommitments(ctx, company, held, names);
        conflicts = conflictsOf({ commitments: held, absences: own.absences, windows, extraAvailable: own.extraAvailable, timezone: tz });
      }
      const ready = readinessOf(cleaner, facts, company, args.asOf);
      rows.push({
        cleanerId: cleaner._id,
        name: cleaner.name,
        initials: initialsOf(cleaner.name),
        photoUrl: photos.get(cleaner._id) ?? null,
        ready: ready.eligible,
        days: weekdays.map((weekday, index) =>
          dayAnswer({
            day: { startsAt: starts[index], endsAt: starts[index + 1] },
            hours: windows.filter((row) => row.weekday === weekday).map((row) => ({ startsAt: minuteAt(index, row.startMinute), endsAt: minuteAt(index, row.endMinute) })),
            extraAvailable: own.extraAvailable,
            absences: own.absences,
            held,
            conflicts,
          }),
        ),
      });
    }
    rows.sort((a, b) => a.name.localeCompare(b.name));
    return { days: starts.slice(0, 7), rows, capped: cleaners.length >= DIRECTORY_CAP };
  },
});

/**
 * Who can work in a window, cleaner by cleaner, with the reason for each who cannot. It answers only for
 * time: it says nothing about a particular job's skills or area, which Dispatch checks per job.
 */
export const availableIn = companyQuery({
  args: { from: v.number(), to: v.number() },
  handler: async (ctx, args) => {
    if (!(args.to > args.from) || args.to - args.from > 14 * DAY) throw userError("Choose a window of up to two weeks, with the end after the start.");
    return (await whoIsFree(ctx, ctx.company, { startsAt: args.from, endsAt: args.to })).map((row) => ({ cleanerId: row.cleanerId, available: row.available, reason: row.reason }));
  },
});

// ── Adding workers ───────────────────────────────────────────────────────────────────────────────

const personValidator = v.object({
  name: v.string(),
  engagement: engagementValidator,
  email: v.optional(v.string()),
  phone: v.optional(v.string()),
  skills: v.optional(v.array(v.string())),
  serviceAreas: v.optional(v.array(v.string())),
  subcontractorId: v.optional(v.id("subcontractors")),
});

async function existingPeople(ctx: QueryCtx & MemberAccess) {
  const all = await companyCleaners(ctx, ctx.companyId, true);
  return all.map((row) => ({ id: row._id as string, name: row.name, email: row.email, phone: row.phone, status: row.status }));
}

function matchWords(match: Match): string {
  return match.why.map((why) => WHY_WORDS[why]).join(", ");
}

/** People already in the record who may be this one. Checked as the add form is filled in. */
export const possibleDuplicates = managerQuery({
  args: { name: v.string(), email: v.optional(v.string()), phone: v.optional(v.string()) },
  handler: async (ctx, args) => {
    if (!args.name.trim() && !args.email?.trim() && !args.phone?.trim()) return [];
    const people = await existingPeople(ctx);
    return matchesFor(args, people).map((match) => ({ cleanerId: match.id as Id<"cleaners">, name: match.name, why: matchWords(match), strong: match.strong, status: people.find((row) => row.id === match.id)?.status ?? null }));
  },
});

/**
 * Adds one worker with the company's onboarding template. A possible duplicate is refused unless the person
 * says it is a different person, with a reason, so two records for one person are never made by accident.
 */
export const add = managerMutation({
  args: {
    person: personValidator,
    /** Weekly hours the worker said they can work, on the company's clock. */
    windows: v.optional(v.array(v.object({ weekday: v.number(), startMinute: v.number(), endMinute: v.number() }))),
    notDuplicateBecause: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const people = await existingPeople(ctx);
    const matches = matchesFor(args.person, people);
    if (matches.length > 0 && !args.notDuplicateBecause?.trim()) {
      throw userError(`${matches[0].name} is already in the record (${matchWords(matches[0])}). Open them instead, or say why this is a different person.`);
    }
    const cleanerId = await createWorker(ctx, ctx.company, args.person, byMember(ctx), { template: true, source: "added" });
    if (matches.length > 0) {
      await recordEvent(ctx, { companyId: ctx.companyId, type: "cleaner.duplicate_overridden", actor: byMember(ctx), subject: { table: "cleaners", id: cleanerId }, data: { similarTo: matches[0].id, reason: args.notDuplicateBecause!.trim().slice(0, 300) } });
    }
    if (args.windows?.length) {
      for (const window of args.windows) {
        const whole = [window.weekday, window.startMinute, window.endMinute].every(Number.isInteger);
        if (!whole || window.weekday < 0 || window.weekday > 6 || window.startMinute < 0 || window.endMinute > 1440 || window.startMinute >= window.endMinute) throw userError("Each window needs a day of the week and a start time before its end time.");
        await ctx.db.insert("availabilityWindows", { companyId: ctx.companyId, cleanerId, ...window });
      }
      await recordEvent(ctx, { companyId: ctx.companyId, type: "cleaner.availability_set", actor: byMember(ctx), subject: { table: "cleaners", id: cleanerId }, data: { windows: args.windows.length } });
    }
    return { cleanerId };
  },
});

const importRowValidator = v.object({
  name: v.string(),
  engagement: v.optional(v.string()),
  email: v.optional(v.string()),
  phone: v.optional(v.string()),
  skills: v.optional(v.string()),
  serviceAreas: v.optional(v.string()),
  subcontractor: v.optional(v.string()),
});
type ImportRow = typeof importRowValidator.type;

const ENGAGEMENT_ALIASES: Record<string, "employee" | "contractor" | "subcontractor"> = {
  employee: "employee",
  w2: "employee",
  "w-2": "employee",
  staff: "employee",
  contractor: "contractor",
  "independent contractor": "contractor",
  "1099": "contractor",
  subcontractor: "subcontractor",
  sub: "subcontractor",
  "subcontractor worker": "subcontractor",
};

const split = (value: string | undefined) => (value ?? "").split(/[;,|]/).map((part) => part.trim()).filter(Boolean);

type Checked = {
  index: number;
  name: string;
  engagement: "employee" | "contractor" | "subcontractor" | null;
  subcontractorId: Id<"subcontractors"> | null;
  problems: string[];
  matches: { cleanerId: string; name: string; why: string; strong: boolean }[];
  /** Earlier rows in the same file that look like the same person. */
  sameAsRow: number | null;
};

async function checkRows(ctx: QueryCtx & MemberAccess, rows: ImportRow[]): Promise<Checked[]> {
  if (rows.length > 500) throw userError("Import up to 500 people at a time.");
  const people = await existingPeople(ctx);
  const subs = await ctx.db
    .query("subcontractors")
    .withIndex("by_company_status", (q) => q.eq("companyId", ctx.companyId))
    .take(200);
  const seen: { index: number; name: string; email?: string; phone?: string }[] = [];
  return rows.map((row, index) => {
    const problems: string[] = [];
    const name = row.name.trim();
    if (!name) problems.push("No name.");
    const engagement = row.engagement?.trim() ? (ENGAGEMENT_ALIASES[row.engagement.trim().toLowerCase()] ?? null) : "contractor";
    if (!engagement) problems.push(`"${row.engagement}" is not a relationship type. Use employee, contractor or subcontractor.`);
    let subcontractorId: Id<"subcontractors"> | null = null;
    if (row.subcontractor?.trim()) {
      const found = subs.find((sub) => sub.name.trim().toLowerCase() === row.subcontractor!.trim().toLowerCase() && sub.status !== "ended");
      if (!found) problems.push(`No subcontractor company named "${row.subcontractor.trim()}". Add it first.`);
      else subcontractorId = found._id;
    }
    if (engagement === "subcontractor" && !row.subcontractor?.trim()) problems.push("A subcontractor worker needs their subcontractor company.");
    if (engagement && engagement !== "subcontractor" && row.subcontractor?.trim()) problems.push("Only subcontractor workers work through a subcontractor company.");
    if (row.email?.trim() && !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(row.email.trim())) problems.push("The email is not valid.");
    try {
      tags(split(row.skills), "Skills");
      tags(split(row.serviceAreas), "Service areas", 200);
    } catch {
      problems.push("Too many skills or areas, or one is too long.");
    }
    const matches = matchesFor({ name, email: row.email, phone: row.phone }, people).map((match) => ({ cleanerId: match.id, name: match.name, why: matchWords(match), strong: match.strong }));
    const inFile = matchesFor({ name, email: row.email, phone: row.phone }, seen.map((other) => ({ id: String(other.index), ...other })));
    seen.push({ index, name, email: row.email, phone: row.phone });
    return { index, name, engagement, subcontractorId, problems, matches, sameAsRow: inFile.length > 0 ? Number(inFile[0].id) : null };
  });
}

/** What an import would do, row by row, before anything is written. */
export const checkImport = managerQuery({
  args: { rows: v.array(importRowValidator) },
  handler: async (ctx, args) => checkRows(ctx, args.rows),
});

/**
 * Writes the rows a person chose to add. Every row is checked again here: a row with a problem is never
 * written, and a row that now matches someone is added only when the person said to add it anyway.
 */
export const importRows = managerMutation({
  args: { rows: v.array(importRowValidator), addAnyway: v.array(v.number()), skip: v.array(v.number()) },
  handler: async (ctx, args) => {
    const checked = await checkRows(ctx, args.rows);
    const added: Id<"cleaners">[] = [];
    const skipped: { index: number; why: string }[] = [];
    for (const row of checked) {
      const source = args.rows[row.index];
      if (args.skip.includes(row.index)) {
        skipped.push({ index: row.index, why: "You chose to skip it." });
        continue;
      }
      if (row.problems.length > 0 || !row.engagement) {
        skipped.push({ index: row.index, why: row.problems.join(" ") || "It could not be read." });
        continue;
      }
      if ((row.matches.length > 0 || row.sameAsRow !== null) && !args.addAnyway.includes(row.index)) {
        skipped.push({ index: row.index, why: row.matches.length > 0 ? `May be ${row.matches[0].name} (${row.matches[0].why}).` : `Looks like row ${row.sameAsRow! + 1} in the same file.` });
        continue;
      }
      const cleanerId = await createWorker(
        ctx,
        ctx.company,
        { name: row.name, engagement: row.engagement, email: source.email?.trim() || undefined, phone: source.phone?.trim() || undefined, skills: split(source.skills), serviceAreas: split(source.serviceAreas), subcontractorId: row.subcontractorId ?? undefined },
        byMember(ctx),
        { template: true, source: "imported" },
      );
      added.push(cleanerId);
    }
    await recordEvent(ctx, { companyId: ctx.companyId, type: "cleaner.import_finished", actor: byMember(ctx), subject: { table: "companies", id: ctx.companyId }, data: { added: added.length, skipped: skipped.length } });
    return { added: added.length, skipped, summary: `${plural(added.length, "person", "people")} added${skipped.length ? `, ${skipped.length} not added` : ""}.` };
  },
});

/** Gives existing workers the template's requirements they do not have yet (for example after the Owner adds one). */
export const applyTemplateTo = managerMutation({
  args: { cleanerIds: v.array(v.id("cleaners")), keys: v.optional(v.array(v.string())) },
  handler: async (ctx, args) => {
    if (args.cleanerIds.length > 200) throw userError("Apply to up to 200 people at a time.");
    let added = 0;
    for (const id of args.cleanerIds) {
      const cleaner = await owned(ctx, id);
      if (cleaner.status === "ended") continue;
      added += await applyTemplate(ctx, ctx.company, cleaner, byMember(ctx), args.keys);
    }
    return { added };
  },
});
