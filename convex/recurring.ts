/**
 * Recurring: reading every repeating client in one place (docs/recurring/00-architecture.md).
 *
 * Lists come from the index (lib/recurring/project.ts), which says when each row was last worked out. One plan is read from its
 * own record. Nothing here books, bills or charges: a page that is opened, refreshed or left open changes nothing.
 *
 * What a plan costs is shown to whoever already sees it in Clients. What the company takes in, what is owed and how a charge
 * went is Revenue's, and is left out here, not hidden on the page, for anyone without it (lib/finance/authority.ts).
 */
import { paginationOptsValidator, type PaginationResult } from "convex/server";
import { v } from "convex/values";

import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import type { QueryCtx } from "./_generated/server";
import { owned } from "./lib/access";
import { companyMutation, companyQuery, managerMutation, type MemberAccess } from "./lib/builders";
import { projectSalesPlan, projectServicePlan } from "./lib/calendar/projections";
import { userError } from "./lib/errors";
import { byMember, recordEvent } from "./lib/events";
import { holds } from "./lib/finance/authority";
import { hydrateVisits, VISIT_SCAN } from "./lib/overview/visits";
import { controlOn, recurringOn, requireControl } from "./lib/recurring/controls";
import { expectedDays, markPlan, totalsOf } from "./lib/recurring/project";
import { collectValidator, frequencyValidator, issueCodeValidator, planStateValidator } from "./lib/recurring/schema";
import { loadPlan, termsOf, type PlanRef } from "./lib/recurring/sources";
import { isManager, isOwner } from "./lib/roles";
import { addDays, localInstant } from "./lib/sales/cadence";
import { todayIn, versionsOf } from "./lib/sales/plans";
import { businessSettingsOf } from "./lib/settings/business";
import { text } from "./lib/text";

type Ctx = QueryCtx & MemberAccess;
const DAY = 86_400_000;

const seesMoney = (ctx: Ctx) => holds(ctx, "read");

/** Whether Recurring is here for this person, and what they may do in it. Asked by the sidebar, so it is small. */
export const access = companyQuery({
  args: {},
  handler: async (ctx) => {
    const off = { on: false as const };
    if (!recurringOn() || !(await controlOn(ctx, ctx.companyId, "visible"))) return off;
    const built = await ctx.db
      .query("recurringOperations")
      .withIndex("by_company_kind", (q) => q.eq("companyId", ctx.companyId).eq("kind", "rebuild"))
      .order("desc")
      .first();
    return {
      on: true as const,
      /** The list is made once from the plans a company already has. Until then a page says so, and never shows zero. */
      list: !built ? ("none" as const) : built.state === "done" ? ("ready" as const) : built.state === "running" ? ("making" as const) : ("failed" as const),
      made: built?.done ?? 0,
      can: {
        manage: isManager(ctx.role),
        money: seesMoney(ctx),
        settings: isOwner(ctx.role),
        create: isManager(ctx.role) && (await controlOn(ctx, ctx.companyId, "create")),
        memberships: await controlOn(ctx, ctx.companyId, "memberships"),
      },
    };
  },
});

/** Makes the company's list, or makes it again. It reads plans and writes the list; no plan, visit or invoice is changed. */
export const prepare = managerMutation({
  args: { again: v.optional(v.boolean()) },
  handler: async (ctx, args) => {
    await requireControl(ctx, ctx.companyId, "visible");
    const last = await ctx.db
      .query("recurringOperations")
      .withIndex("by_company_kind", (q) => q.eq("companyId", ctx.companyId).eq("kind", "rebuild"))
      .order("desc")
      .first();
    if (last?.state === "running" || (last?.state === "done" && !args.again)) return { operationId: last._id, started: false };
    const now = Date.now();
    const operationId = await ctx.db.insert("recurringOperations", { companyId: ctx.companyId, key: `rebuild:${last ? last._id : "first"}`, kind: "rebuild", state: "running", stage: "service", done: 0, problems: [], by: byMember(ctx), startedAt: now, updatedAt: now });
    await ctx.scheduler.runAfter(0, internal.recurringSweep.rebuild, { operationId });
    return { operationId, started: true };
  },
});

// ── The overview ────────────────────────────────────────────────────────────────────────────────────

export const overview = companyQuery({
  args: { asOf: v.number() },
  handler: async (ctx, args) => {
    await requireControl(ctx, ctx.companyId, "visible");
    const money = seesMoney(ctx);
    const totals = await totalsOf(ctx, ctx.companyId);
    const visits = await ctx.db
      .query("jobs")
      .withIndex("by_company_recurring_start", (q) => q.eq("companyId", ctx.companyId).eq("recurring.on", true).gte("startsAt", args.asOf).lt("startsAt", args.asOf + 7 * DAY))
      .take(VISIT_SCAN + 1);
    return {
      // A person limited to some branches has no company-wide count: it would say how much there is elsewhere.
      plans: ctx.member.scope ? null : { running: totals.running, paused: totals.paused, pending: totals.pending, ended: totals.ended, attention: money ? totals.attention : totals.attentionWork },
      visits: { count: Math.min(visits.filter((job) => job.status !== "cancelled").length, VISIT_SCAN), more: visits.length > VISIT_SCAN },
      money: money ? { monthlyCents: totals.monthlyCents, pausedCents: totals.pausedMonthlyCents, pendingCents: totals.pendingMonthlyCents, visitsMonthCents: totals.visitsMonthCents, currency: "usd" as const } : null,
    };
  },
});

const issueView = async (ctx: Ctx, row: Doc<"recurringIssues">) => {
  const plan = await ctx.db
    .query("recurringPlanIndex")
    .withIndex("by_ref", (q) => q.eq("ref", row.ref))
    .unique();
  return {
    id: row._id,
    ref: row.ref,
    code: row.code,
    money: row.money,
    urgency: row.urgency,
    client: plan?.client ?? "A client",
    address: plan?.address ?? "",
    facts: row.facts ?? null,
    jobId: row.jobId ?? null,
    invoiceId: row.invoiceId ?? null,
    owner: row.ownerId ? ((await ctx.db.get(row.ownerId))?.name ?? null) : null,
    ownerId: row.ownerId ?? null,
    since: row.firstSeenAt,
    timezone: plan?.timezone ?? ctx.company.timezone,
  };
};

const URGENCY = { now: 0, soon: 1, later: 2 } as const;

/** What needs a person, the most pressing first. Plans are counted apart from things: one plan can have three. */
export const issues = companyQuery({
  args: { code: v.optional(issueCodeValidator), limit: v.optional(v.number()) },
  handler: async (ctx, args) => {
    await requireControl(ctx, ctx.companyId, "visible");
    const rows: Doc<"recurringIssues">[] = [];
    for (const money of seesMoney(ctx) ? [false, true] : [false])
      rows.push(
        ...(await ctx.db
          .query("recurringIssues")
          .withIndex("by_company_money_status", (q) => q.eq("companyId", ctx.companyId).eq("money", money).eq("status", "open"))
          .take(400)),
      );
    const kinds = new Map<string, number>();
    for (const row of rows) kinds.set(row.code, (kinds.get(row.code) ?? 0) + 1);
    const shown = rows.filter((row) => !args.code || row.code === args.code).sort((a, b) => URGENCY[a.urgency] - URGENCY[b.urgency] || a.firstSeenAt - b.firstSeenAt);
    const limit = Math.min(Math.max(args.limit ?? 30, 1), 100);
    return {
      rows: await Promise.all(shown.slice(0, limit).map((row) => issueView(ctx, row))),
      plans: new Set(rows.map((row) => row.ref)).size,
      things: rows.length,
      more: shown.length > limit || rows.length >= 400,
      kinds: [...kinds].map(([code, count]) => ({ code: code as Doc<"recurringIssues">["code"], count })),
    };
  },
});

async function openIssue(ctx: Ctx, issueId: Id<"recurringIssues">) {
  const row = await owned(ctx, issueId);
  if (row.money && !seesMoney(ctx)) throw userError("Not found.", "not_found");
  if (row.status !== "open") throw userError("Somebody has already settled this.");
  return row;
}

export const takeIssue = companyMutation({
  args: { issueId: v.id("recurringIssues"), memberId: v.union(v.id("members"), v.null()) },
  handler: async (ctx, args) => {
    const row = await openIssue(ctx, args.issueId);
    if (args.memberId) {
      const member = await owned(ctx, args.memberId);
      if (member.status !== "active") throw userError("Choose someone on the team now.");
    }
    await ctx.db.patch(row._id, { ownerId: args.memberId ?? undefined });
    await recordEvent(ctx, { companyId: ctx.companyId, type: "recurring.issue_assigned", actor: byMember(ctx), subject: { table: "customers", id: row.customerId }, data: { code: row.code, ref: row.ref } });
    return null;
  },
});

/** Sets one thing aside, with why. It is about this visit, day or invoice only: the next one is asked about again. */
export const setIssueAside = managerMutation({
  args: { issueId: v.id("recurringIssues"), reason: v.string() },
  handler: async (ctx, args) => {
    const row = await openIssue(ctx, args.issueId);
    // Whether a bank took money is found out, never waved through.
    if (row.code === "payment_unknown") throw userError("This clears by itself once the bank's answer is known. Check the payment in Revenue.");
    await ctx.db.patch(row._id, { status: "set_aside", settledAt: Date.now(), settledBy: byMember(ctx), reason: text(args.reason, "The reason", 300) });
    await recordEvent(ctx, { companyId: ctx.companyId, type: "recurring.issue_set_aside", actor: byMember(ctx), subject: { table: "customers", id: row.customerId }, data: { code: row.code, ref: row.ref } });
    await markPlan(ctx, ctx.companyId, row.ref as PlanRef);
    return null;
  },
});

// ── The plans ───────────────────────────────────────────────────────────────────────────────────────

const planRow = (ctx: Ctx, row: Doc<"recurringPlanIndex">) => {
  const money = seesMoney(ctx);
  return {
    ref: row.ref,
    customerId: row.customerId,
    propertyId: row.propertyId,
    client: row.client,
    address: row.address,
    service: row.service,
    workKind: row.workKind,
    state: row.state,
    held: row.held,
    frequency: row.frequencyWords,
    cents: row.cents,
    unit: row.unit,
    basis: row.basis,
    collect: row.collect,
    nextAt: row.nextAt ?? null,
    nextJobId: row.nextJobId ?? null,
    startsOn: row.startsOn,
    lastDay: row.lastDay ?? null,
    pausedFrom: row.pausedFrom ?? null,
    pausedUntil: row.pausedUntil ?? null,
    cleaners: row.cleaners,
    assigned: row.assigned,
    timezone: row.timezone,
    issues: row.issues + (money ? row.moneyIssues : 0),
    // The first thing is never about money unless money is all there is (lib/recurring/project.ts).
    topIssue: row.issues > 0 || money ? (row.topIssue ?? null) : null,
    worked: row.projectedAt,
  };
};

const EMPTY = { page: [], isDone: true, continueCursor: "" };

/** One row for each plan at a property, a page at a time. The next visit first, or by name. */
export const plans = companyQuery({
  args: {
    paginationOpts: paginationOptsValidator,
    search: v.optional(v.string()),
    state: v.optional(planStateValidator),
    attention: v.optional(v.boolean()),
    frequency: v.optional(frequencyValidator),
    collect: v.optional(collectValidator),
    assigned: v.optional(v.boolean()),
    workKind: v.optional(v.string()),
    customerId: v.optional(v.id("customers")),
    sort: v.optional(v.union(v.literal("next"), v.literal("name"))),
  },
  handler: async (ctx, args): Promise<PaginationResult<ReturnType<typeof planRow>>> => {
    await requireControl(ctx, ctx.companyId, "visible");
    const opts = { ...args.paginationOpts, numItems: Math.min(args.paginationOpts.numItems, 50), maximumRowsRead: 1500 };
    const money = seesMoney(ctx);
    const search = args.search?.trim().slice(0, 100);
    if (search) {
      const found = await ctx.db
        .query("recurringPlanIndex")
        .withSearchIndex("search_text", (q) => {
          let out = q.search("searchText", search).eq("companyId", ctx.companyId);
          if (args.state) out = out.eq("state", args.state);
          if (args.frequency) out = out.eq("frequency", args.frequency);
          if (args.collect) out = out.eq("collect", args.collect);
          if (args.attention) out = out.eq("attention", true);
          if (args.assigned !== undefined) out = out.eq("assigned", args.assigned);
          if (args.workKind) out = out.eq("workKind", args.workKind);
          return out;
        })
        .paginate(opts);
      return { ...found, page: found.page.filter((row) => (!args.attention || money || row.issues > 0) && (!args.customerId || row.customerId === args.customerId)).map((row) => planRow(ctx, row)) };
    }
    if (args.customerId) {
      const customer = await ctx.db.get(args.customerId);
      if (!customer || customer.companyId !== ctx.companyId) return EMPTY;
    }
    const base = args.customerId
      ? ctx.db.query("recurringPlanIndex").withIndex("by_company_customer", (q) => q.eq("companyId", ctx.companyId).eq("customerId", args.customerId!))
      : args.attention
        ? ctx.db.query("recurringPlanIndex").withIndex("by_company_attention_next", (q) => q.eq("companyId", ctx.companyId).eq("attention", true))
        : args.state
          ? ctx.db.query("recurringPlanIndex").withIndex("by_company_state_next", (q) => q.eq("companyId", ctx.companyId).eq("state", args.state!))
          : args.sort === "name"
            ? ctx.db.query("recurringPlanIndex").withIndex("by_company_name", (q) => q.eq("companyId", ctx.companyId))
            : ctx.db.query("recurringPlanIndex").withIndex("by_company_next", (q) => q.eq("companyId", ctx.companyId));
    const page = await base
      .filter((q) =>
        q.and(
          ...(args.state && (args.attention || args.customerId) ? [q.eq(q.field("state"), args.state)] : []),
          ...(args.attention && args.customerId ? [q.eq(q.field("attention"), true)] : []),
          // What is only about money isn't shown as something to look into to someone who can't look into it.
          ...(args.attention && !money ? [q.gt(q.field("issues"), 0)] : []),
          ...(args.frequency ? [q.eq(q.field("frequency"), args.frequency)] : []),
          ...(args.collect ? [q.eq(q.field("collect"), args.collect)] : []),
          ...(args.assigned !== undefined ? [q.eq(q.field("assigned"), args.assigned)] : []),
          ...(args.workKind ? [q.eq(q.field("workKind"), args.workKind)] : []),
          true,
        ),
      )
      .paginate(opts);
    return { ...page, page: page.page.map((row) => planRow(ctx, row)) };
  },
});

async function opened(ctx: Ctx, ref: string) {
  await requireControl(ctx, ctx.companyId, "visible");
  const found = await loadPlan(ctx, ctx.companyId, ref);
  // Someone else's, one that is gone and a mistyped one all say the same.
  if (!found || !(await ctx.db.get(found.plan.propertyId))) throw userError("Not found.", "not_found");
  return { found, terms: await termsOf(ctx, found, ctx.company) };
}

/** One plan, from its own record. */
export const plan = companyQuery({
  args: { ref: v.string() },
  handler: async (ctx, args) => {
    const { found, terms } = await opened(ctx, args.ref);
    const money = seesMoney(ctx);
    const [customer, property, row] = await Promise.all([
      ctx.db.get(terms.customerId),
      ctx.db.get(terms.propertyId),
      ctx.db
        .query("recurringPlanIndex")
        .withIndex("by_ref", (q) => q.eq("ref", terms.ref))
        .unique(),
    ]);
    const agreement = terms.agreementId ? await ctx.db.get(terms.agreementId) : null;
    const contract = terms.contractId ? await ctx.db.get(terms.contractId) : null;
    const cleaners = (await Promise.all(terms.preferredCleanerIds.slice(0, 5).map((id) => ctx.db.get(id)))).flatMap((one) => (one ? [one.name] : []));
    const open = await ctx.db
      .query("recurringIssues")
      .withIndex("by_ref_status", (q) => q.eq("ref", terms.ref).eq("status", "open"))
      .take(30);
    const waiting = found.source === "sales" ? (await ctx.db.query("recurringPlanVersions").withIndex("by_plan_version", (q) => q.eq("planId", found.plan._id)).take(100)).filter((one) => one.state === "pending") : [];
    const others = await ctx.db
      .query("recurringPlanIndex")
      .withIndex("by_company_customer", (q) => q.eq("companyId", ctx.companyId).eq("customerId", terms.customerId))
      .take(20);
    return {
      ref: terms.ref,
      source: terms.source,
      planId: terms.planId as string,
      customerId: terms.customerId,
      propertyId: terms.propertyId,
      client: customer?.name ?? "A client",
      address: property ? { label: property.label ?? null, line1: property.address.line1, city: property.address.city } : null,
      workKind: property?.kind ?? "home",
      service: terms.service,
      state: terms.state,
      held: terms.held,
      frequency: terms.frequencyWords,
      onRequest: terms.frequency === "on_request",
      startsOn: terms.startsOn,
      lastDay: terms.lastDay,
      pause: terms.pause,
      startMinute: terms.startMinute,
      arrivalWindowMinutes: terms.arrivalWindowMinutes,
      durationMinutes: terms.durationMinutes,
      crew: terms.crew,
      basis: terms.basis,
      collect: terms.collect,
      cents: terms.cents,
      unit: terms.unit,
      timezone: terms.timezone,
      version: terms.version,
      revision: terms.revision,
      scopeNote: found.source === "service" ? found.plan.scopeNote : "",
      preferred: cleaners,
      agreement: agreement && agreement.companyId === ctx.companyId ? { id: agreement._id, title: agreement.title, signed: agreement.workflow === "signed" } : null,
      contract: contract ? { id: contract._id, title: contract.title } : null,
      next: row?.nextAt ? { at: row.nextAt, jobId: row.nextJobId!, cleaners: row.cleaners, covered: row.assigned } : null,
      lastAt: row?.lastAt ?? null,
      issues: await Promise.all(open.filter((one) => money || !one.money).map((one) => issueView(ctx, one))),
      waiting: waiting.map((one) => ({ version: one.version, from: one.effectiveFrom, cents: one.visitPriceCents })),
      others: others.filter((one) => one.ref !== terms.ref && one.state !== "ended").map((one) => ({ ref: one.ref, service: one.service, address: one.address })),
      can: { manage: isManager(ctx.role), change: found.source === "service" ? isManager(ctx.role) : true, money },
      worked: row?.projectedAt ?? null,
    };
  },
});

type PlanVisit = { key: string; jobId: Id<"jobs"> | null; visitId: string | null; day: string; seriesDay: string; startsAt: number; endsAt: number; status: "booked" | "in_progress" | "completed" | "cancelled" | "skipped" | "paused" | "undecided" | "expected"; moved: boolean; words: string | null; crew: string[]; required: number; accepted: number; asked: boolean };

/** A plan's visits: booked, done, skipped, and the days its rules give after the last one that is booked, said to be only expected. */
export const planVisits = companyQuery({
  args: { ref: v.string() },
  handler: async (ctx, args) => {
    const { found, terms } = await opened(ctx, args.ref);
    const now = Date.now();
    const today = todayIn(terms.timezone, now);
    const jobs: { job: Doc<"jobs">; day: string; visitId: string | null; note: string | null }[] = [];
    const out: PlanVisit[] = [];
    const at = (day: string) => localInstant(day, terms.startMinute, terms.timezone);
    if (found.source === "service") {
      const near = (order: "asc" | "desc") =>
        ctx.db
          .query("jobs")
          .withIndex("by_company_plan", (q) => (order === "asc" ? q.eq("companyId", ctx.companyId).eq("planId", found.plan._id).gte("startsAt", now) : q.eq("companyId", ctx.companyId).eq("planId", found.plan._id).lt("startsAt", now)))
          .order(order)
          .take(order === "asc" ? 60 : 20);
      for (const job of [...(await near("desc")).reverse(), ...(await near("asc"))]) jobs.push({ job, day: job.planDate ?? todayIn(terms.timezone, job.startsAt), visitId: null, note: job.cancelReason ?? null });
    } else {
      const past = await ctx.db
        .query("planVisits")
        .withIndex("by_plan_date", (q) => q.eq("planId", found.plan._id).lt("date", today))
        .order("desc")
        .take(20);
      const ahead = await ctx.db
        .query("planVisits")
        .withIndex("by_plan_date", (q) => q.eq("planId", found.plan._id).gte("date", today))
        .take(120);
      for (const row of [...past.reverse(), ...ahead]) {
        if (row.state === "cancelled" && row.exception?.startsWith("Replaced")) continue;
        const job = row.jobId ? await ctx.db.get(row.jobId) : null;
        if (job) jobs.push({ job, day: row.date, visitId: row._id, note: row.exception ?? null });
        else out.push({ key: row._id, jobId: null, visitId: row._id, day: row.date, seriesDay: row.date, startsAt: at(row.date), endsAt: at(row.date) + terms.durationMinutes * 60_000, status: row.state === "exception" ? "undecided" : row.exception === "Paused" ? "paused" : "skipped", moved: false, words: row.exception ?? null, crew: [], required: terms.crew, accepted: 0, asked: false });
      }
    }
    const shown = new Map((await hydrateVisits(ctx, jobs.map((row) => row.job))).map((visit) => [visit.jobId as string, visit]));
    for (const { job, day, visitId, note } of jobs) {
      const visit = shown.get(job._id)!;
      const on = todayIn(terms.timezone, job.startsAt);
      const paused = job.status === "cancelled" && /paused/i.test(note ?? job.cancelReason ?? "");
      const skipped = job.skipped || /^Skipped/.test(job.cancelReason ?? "");
      out.push({
        key: job._id,
        jobId: job._id,
        visitId,
        day: on,
        seriesDay: day,
        startsAt: job.startsAt,
        endsAt: job.endsAt,
        status: job.status === "scheduled" ? "booked" : job.status === "cancelled" ? (paused ? "paused" : skipped ? "skipped" : "cancelled") : job.status,
        // The day it was for and the day it is on are two facts. Moving one visit never moves the series.
        moved: on !== day || (job.scheduleRevision ?? 0) > 0,
        words: job.status === "cancelled" ? (job.cancelReason ?? null) : null,
        crew: visit.crew,
        required: visit.requiredCrew,
        accepted: visit.acceptedCrew,
        asked: visit.state === "awaiting_acceptance",
      });
    }
    // After what is booked: never shown as a visit, because nothing has been booked and nobody has been asked.
    const through = addDays(today, 120);
    const taken = new Set(out.flatMap((row) => [row.seriesDay, row.day]));
    const closed = new Set(businessSettingsOf(ctx.company).hours.length ? [0, 1, 2, 3, 4, 5, 6].filter((day) => !businessSettingsOf(ctx.company).hours.some((row) => row.weekday === day)) : []);
    const expected = found.source === "service" ? projectServicePlan(found.plan, today, through, terms.timezone, taken) : projectSalesPlan(found.plan, await versionsOf(ctx, found.plan._id), today, through, closed, taken);
    for (const row of expected.slice(0, 12)) out.push({ key: `expected:${row.date}`, jobId: null, visitId: null, day: row.date, seriesDay: row.date, startsAt: row.startsAt, endsAt: row.endsAt, status: "expected", moved: false, words: null, crew: [], required: terms.crew, accepted: 0, asked: false });
    out.sort((a, b) => a.startsAt - b.startsAt);
    return { today, ahead: out.filter((row) => row.day >= today), behind: out.filter((row) => row.day < today).reverse(), bookedThrough: terms.bookedThrough, timezone: terms.timezone };
  },
});

const ACTIVITY = /^(plan\.|recurring_plan\.|recurring\.|membership\.)/;

/** Who changed what on a plan, and what the client was told about it with how far that got. Never an access note or a card. */
export const planActivity = companyQuery({
  args: { ref: v.string() },
  handler: async (ctx, args) => {
    const { found, terms } = await opened(ctx, args.ref);
    const money = seesMoney(ctx);
    const read = (subjectId: string) =>
      ctx.db
        .query("events")
        .withIndex("by_company_subject_at", (q) => q.eq("companyId", ctx.companyId).eq("subjectId", subjectId))
        .order("desc")
        .take(200);
    const own = found.source === "sales" ? await read(found.plan._id) : [];
    const theirs = (await read(terms.customerId)).filter((event) => event.data?.planId === terms.planId || event.data?.ref === terms.ref);
    // A Clients plan's older history is on the client without saying which plan. It is this one's only when there is just one.
    const alone = found.source === "service" && (await ctx.db.query("servicePlans").withIndex("by_company_customer", (q) => q.eq("companyId", ctx.companyId).eq("customerId", terms.customerId)).take(2)).length === 1;
    const older = alone ? (await read(terms.customerId)).filter((event) => event.type.startsWith("plan.") && event.data?.planId === undefined) : [];
    const names = new Map<string, string>();
    const who = async (event: Doc<"events">) => {
      const actor = event.actor;
      if (actor.kind !== "member") return actor.kind === "agent" ? "An agent" : actor.kind === "customer" ? "The client" : "Selestial";
      if (!names.has(actor.memberId)) names.set(actor.memberId, (await ctx.db.get(actor.memberId))?.name ?? "Someone on the team");
      return names.get(actor.memberId)!;
    };
    const events = [...own, ...theirs, ...older].filter((event) => ACTIVITY.test(event.type)).sort((a, b) => b.at - a.at).slice(0, 40);
    const notices = await ctx.db
      .query("noticeObligations")
      .withIndex("by_company_plan", (q) => q.eq("companyId", ctx.companyId).eq("planRef", `${found.source === "service" ? "servicePlans" : "recurringPlans"}:${terms.planId}`))
      .order("desc")
      .take(20);
    return {
      events: await Promise.all(
        events.map(async (event) => ({
          id: event._id,
          type: event.type,
          at: event.at,
          who: await who(event),
          facts: Object.fromEntries(Object.entries(event.data ?? {}).filter(([key]) => ["from", "until", "day", "date", "lastDate", "visits", "cancelled", "made", "reason", "effectiveFrom", "code", "units", "version"].includes(key) || (money && key === "amountCents"))) as Record<string, string | number | boolean | null>,
        })),
      ),
      notices: notices.map((row) => ({ id: row._id, rule: row.rule, state: row.state, why: row.why ?? null, at: row.createdAt })),
    };
  },
});

// ── The visits ──────────────────────────────────────────────────────────────────────────────────────

/** Recurring visits between two moments, a page at a time: the same records as Calendar and Dispatch, read the same way. */
export const visits = companyQuery({
  args: { paginationOpts: paginationOptsValidator, from: v.number(), to: v.number(), only: v.optional(v.union(v.literal("open"), v.literal("all"))) },
  handler: async (ctx, args) => {
    await requireControl(ctx, ctx.companyId, "visible");
    if (args.to - args.from > 45 * DAY || args.to <= args.from) throw userError("Choose up to 45 days.");
    const page = await ctx.db
      .query("jobs")
      .withIndex("by_company_recurring_start", (q) => q.eq("companyId", ctx.companyId).eq("recurring.on", true).gte("startsAt", args.from).lt("startsAt", args.to))
      .filter((q) => q.neq(q.field("status"), "cancelled"))
      .paginate({ ...args.paginationOpts, numItems: Math.min(args.paginationOpts.numItems, 60), maximumRowsRead: 1000 });
    const seen = await hydrateVisits(ctx, page.page);
    const byId = new Map(page.page.map((job) => [job._id as string, job]));
    return {
      ...page,
      page: seen
        .filter((visit) => args.only !== "open" || ["needs_coverage", "partly_staffed", "awaiting_acceptance"].includes(visit.state))
        .map((visit) => {
          const job = byId.get(visit.jobId)!;
          return { ...visit, ref: job.recurring!.ref, arrivalWindowMinutes: job.arrivalWindowMinutes ?? 0, held: job.migration?.held ?? false, moved: (job.scheduleRevision ?? 0) > 0, kind: job.recovery ? ("correction" as const) : ("visit" as const) };
        }),
    };
  },
});

/** Days a plan could not book that wait for a person. They have no visit, so a list of visits would leave them out. */
export const undecidedDays = companyQuery({
  args: {},
  handler: async (ctx) => {
    await requireControl(ctx, ctx.companyId, "visible");
    const rows = await ctx.db
      .query("planVisits")
      .withIndex("by_company_state", (q) => q.eq("companyId", ctx.companyId).eq("state", "exception").gte("date", todayIn(ctx.company.timezone)))
      .take(100);
    return Promise.all(
      rows.map(async (row) => {
        const index = await ctx.db
          .query("recurringPlanIndex")
          .withIndex("by_ref", (q) => q.eq("ref", `sales:${row.planId}`))
          .unique();
        return { visitId: row._id, ref: `sales:${row.planId}`, day: row.date, words: row.exception ?? "", client: index?.client ?? "A client", address: index?.address ?? "" };
      }),
    );
  },
});

/** The next days a plan's rules give from a day, whether or not they are booked: what a preview of a schedule shows. */
export const nextDays = companyQuery({
  args: { ref: v.string(), from: v.string() },
  handler: async (ctx, args) => {
    const { found } = await opened(ctx, args.ref);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(args.from)) throw userError("Choose a day.");
    return (await expectedDays(ctx, found, ctx.company, args.from, addDays(args.from, 120))).slice(0, 6);
  },
});
