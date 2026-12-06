/**
 * Settings › Plan & usage › Impact: what the company's AI team completed, the estimated equivalent human effort,
 * and what the company paid Selestial (docs/impact/00-architecture.md). The Owner only, like the rest of Plan &
 * usage. Nothing here reads provider costs or Selestial's margins: those are staff-only (convex/economics.ts), and
 * this file's responses are built field by field so none can leak in.
 *
 * The collector reads evidence already in Selestial's records in index order, a bounded batch at a time, and
 * writes each eligible business task once (lib/impact/collect.ts). It runs on a schedule, resumes where it
 * stopped, and keeps going until every source is read up to the present, so a first run backfills history.
 */
import { paginationOptsValidator } from "convex/server";
import { v } from "convex/values";

import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import { internalMutation, type MutationCtx, type QueryCtx } from "./_generated/server";
import { accountFor, billingState, verifiedPlan } from "./lib/billing/access";
import { agentReleased, AGENT_CATALOG, companyIncludesAgent, planIncludesFeature, type AgentId } from "./lib/billing/catalog";
import { areaBuilders, type MemberAccess } from "./lib/builders";
import { userError } from "./lib/errors";
import { byMember, recordEvent } from "./lib/events";
import { dayOf, fromAcceptance, fromBooking, fromEvent, fromExecution, fromMessage, fromReport, recordWork, voidWork, type WorkItem } from "./lib/impact/collect";
import { checkOverrides, estimate, MAX_MINUTES, MAX_RATE_CENTS, resolve, type Overrides } from "./lib/impact/estimate";
import { billingCycles, customRange, last30, PERIOD_KINDS, type Period, type PeriodKind } from "./lib/impact/periods";
import { AGENT_WORDS, EXCLUDED_V1, IMPACT_AGENTS, REGISTRY_VERSION, registry, ROLE_INFO, ROLES, taskById, type ImpactAgent } from "./lib/impact/registry";
import { IMPACT_SOURCES, type ImpactSource } from "./lib/impact/schema";
import { reconcile, type Spending } from "./lib/impact/spending";

/** Reporting area (convex/lib/areas.ts): every company function here is refused to a member whose areas leave it out. */
const { ownerMutation, ownerQuery } = areaBuilders("reporting");

const MINUTE = 60_000;
const DAY = 86_400_000;
/** Rows read from one source in one run. */
const BATCH = 100;
/** Records newer than this are left for the next run, so one arriving a little late is never skipped. */
const SETTLE_MS = 5 * MINUTE;
/** A report reads at most this many ledger rows for a period's partial first and last days. */
const EDGE_CAP = 4000;
/** The Owner's "Refresh" runs the collector at most this often. */
const REFRESH_MS = 2 * MINUTE;

type Ctx = QueryCtx & MemberAccess;

// ── The collector ─────────────────────────────────────────────────────────────────────────────────────

/** Every company, a page at a time: each gets its own run so one busy company never holds up the others. */
export const kick = internalMutation({
  args: { cursor: v.optional(v.union(v.string(), v.null())) },
  handler: async (ctx, args) => {
    const page = await ctx.db.query("companies").paginate({ cursor: args.cursor ?? null, numItems: 50 });
    page.page.forEach((company, i) => void ctx.scheduler.runAfter(i * 200, internal.impact.sweepCompany, { companyId: company._id }));
    if (!page.isDone) await ctx.scheduler.runAfter(15_000, internal.impact.kick, { cursor: page.continueCursor });
  },
});

type Read = { values: number[]; items: { item: WorkItem | null; voidKey?: { taskType: string; businessKey: string } }[] };

async function readSource(ctx: MutationCtx, company: Doc<"companies">, source: ImpactSource, cursor: number, until: number, env: string | null): Promise<Read> {
  const companyId = company._id;
  const out: Read = { values: [], items: [] };
  if (source === "messages") {
    const rows = await ctx.db
      .query("messages")
      .withIndex("by_company_delivered", (q) => q.eq("companyId", companyId).gte("deliveredAt", cursor).lte("deliveredAt", until))
      .take(BATCH);
    for (const row of rows) {
      out.values.push(row.deliveredAt!);
      const mapped = fromMessage(row);
      if (!mapped) continue;
      if (mapped.item && !mapped.item.subject) mapped.item.subject = await subjectOf(ctx, row);
      out.items.push(mapped.item ? { item: mapped.item } : { item: null, voidKey: { taskType: mapped.task.id, businessKey: `message:${row._id}` } });
    }
  } else if (source === "executions") {
    const rows = await ctx.db
      .query("aiExecutions")
      .withIndex("by_company_updated", (q) => q.eq("companyId", companyId).gte("updatedAt", cursor).lte("updatedAt", until))
      .take(BATCH);
    for (const row of rows) {
      out.values.push(row.updatedAt);
      const mapped = fromExecution(row, env);
      if (mapped?.item) out.items.push({ item: mapped.item });
    }
  } else if (source === "assignments_accepted") {
    const rows = await ctx.db
      .query("assignments")
      .withIndex("by_company_responded", (q) => q.eq("companyId", companyId).gte("respondedAt", cursor).lte("respondedAt", until))
      .take(BATCH);
    for (const row of rows) {
      out.values.push(row.respondedAt!);
      const item = fromAcceptance(row);
      if (item) out.items.push({ item: { ...item, subject: await jobSubject(ctx, row.jobId) } });
    }
  } else if (source === "assignments_reported") {
    const rows = await ctx.db
      .query("assignments")
      .withIndex("by_company_reported", (q) => q.eq("companyId", companyId).gte("completion.submittedAt", cursor).lte("completion.submittedAt", until))
      .take(BATCH);
    for (const row of rows) {
      out.values.push(row.completion!.submittedAt);
      const item = fromReport(row);
      if (item) out.items.push({ item: { ...item, subject: await jobSubject(ctx, row.jobId) } });
    }
  } else if (source === "bookings") {
    const rows = await ctx.db
      .query("bookings")
      .withIndex("by_company_status", (q) => q.eq("companyId", companyId).eq("status", "confirmed").gte("updatedAt", cursor).lte("updatedAt", until))
      .take(BATCH);
    for (const row of rows) {
      out.values.push(row.updatedAt);
      const item = fromBooking(row);
      if (item) out.items.push({ item: { ...item, subject: await customerSubject(ctx, row.customerId) } });
    }
  } else {
    const rows = await ctx.db
      .query("events")
      .withIndex("by_company_at", (q) => q.eq("companyId", companyId).gte("at", cursor).lte("at", until))
      .take(BATCH);
    for (const row of rows) {
      out.values.push(row.at);
      const item = fromEvent(row);
      if (item) out.items.push({ item: { ...item, subject: await applicantSubject(ctx, row) } });
    }
  }
  return out;
}

async function subjectOf(ctx: MutationCtx, row: Doc<"messages">): Promise<WorkItem["subject"]> {
  if (row.customerId) return customerSubject(ctx, row.customerId);
  if (row.applicantId) {
    const applicant = await ctx.db.get(row.applicantId);
    return applicant?.name ? { kind: "applicant", label: applicant.name } : { kind: "applicant", label: "An applicant" };
  }
  if (row.cleanerId) {
    const cleaner = await ctx.db.get(row.cleanerId);
    return cleaner ? { kind: "cleaner", label: cleaner.name } : undefined;
  }
  return undefined;
}

async function customerSubject(ctx: MutationCtx, customerId: Id<"customers">): Promise<WorkItem["subject"]> {
  const customer = await ctx.db.get(customerId);
  return customer ? { kind: "customer", label: customer.name } : undefined;
}

async function jobSubject(ctx: MutationCtx, jobId: Id<"jobs">): Promise<WorkItem["subject"]> {
  const job = await ctx.db.get(jobId);
  if (!job) return undefined;
  const customer = await ctx.db.get(job.customerId);
  return { kind: "visit", label: customer ? `Visit for ${customer.name}` : "A visit" };
}

async function applicantSubject(ctx: MutationCtx, row: Doc<"events">): Promise<WorkItem["subject"]> {
  const interview = await ctx.db.get(row.subjectId as Id<"interviews">).catch(() => null);
  const application = interview && "applicationId" in interview ? await ctx.db.get(interview.applicationId) : null;
  const applicant = application ? await ctx.db.get(application.applicantId) : null;
  return { kind: "applicant", label: applicant?.name ?? "An applicant" };
}

/**
 * One run for one company: a batch from each source, from where the last run stopped. A source that filled its
 * batch isn't caught up yet, and the company is run again straight away, so a backfill finishes on its own.
 */
export const sweepCompany = internalMutation({
  args: { companyId: v.id("companies") },
  handler: async (ctx, args) => {
    const company = await ctx.db.get(args.companyId);
    if (!company) return;
    const now = Date.now();
    const until = now - SETTLE_MS;
    const state = billingState();
    const env = state.connected ? state.env : null;
    const coverage = await ctx.db
      .query("impactCoverage")
      .withIndex("by_company", (q) => q.eq("companyId", company._id))
      .unique();
    const sources = { ...(coverage?.sources ?? {}) };
    let more = false;
    for (const source of IMPACT_SOURCES) {
      const at = sources[source]?.cursor ?? 0;
      if (at > until) continue;
      const read = await readSource(ctx, company, source, at, until, env);
      for (const entry of read.items) {
        if (entry.item) await recordWork(ctx, company._id, entry.item, now);
        else if (entry.voidKey) await voidWork(ctx, company._id, entry.voidKey.taskType, entry.voidKey.businessKey, now);
      }
      const full = read.values.length === BATCH;
      const last = read.values.length ? Math.max(...read.values) : until;
      // A batch whose every row shares the cursor's own instant would never move; step past it.
      const next = full ? (last === at ? at + 1 : last) : until;
      sources[source] = { cursor: next, caughtUp: !full, firstAt: sources[source]?.firstAt ?? (read.values.length ? Math.min(...read.values) : undefined) };
      if (full) more = true;
    }
    if (coverage) await ctx.db.patch(coverage._id, { sources, lastRunAt: now, running: more });
    else await ctx.db.insert("impactCoverage", { companyId: company._id, sources, lastRunAt: now, running: more });
    if (more) await ctx.scheduler.runAfter(1000, internal.impact.sweepCompany, { companyId: company._id });
  },
});

/** The Owner asked for the latest: run the collector now, unless it ran a moment ago. */
export const refresh = ownerMutation({
  args: {},
  handler: async (ctx) => {
    const coverage = await ctx.db
      .query("impactCoverage")
      .withIndex("by_company", (q) => q.eq("companyId", ctx.companyId))
      .unique();
    if (coverage && (coverage.running || Date.now() - coverage.lastRunAt < REFRESH_MS)) return { started: false };
    await ctx.scheduler.runAfter(0, internal.impact.sweepCompany, { companyId: ctx.companyId });
    return { started: true };
  },
});

// ── Reading the ledger ────────────────────────────────────────────────────────────────────────────────

const dayStart = (day: string) => Date.parse(`${day}T00:00:00Z`);

/**
 * Totals per task for [from, to): whole UTC days from the daily totals, the partial first and last days from the
 * ledger itself. Says when the edges held more rows than it reads, instead of returning a short total.
 */
async function countsFor(ctx: Ctx, from: number, to: number): Promise<{ counts: Record<string, number>; truncated: boolean }> {
  const counts: Record<string, number> = {};
  let truncated = false;
  const add = (task: string, n: number) => (counts[task] = (counts[task] ?? 0) + n);
  const firstFull = Math.ceil(from / DAY) * DAY;
  const lastFullEnd = Math.floor(to / DAY) * DAY;
  const edges: [number, number][] = firstFull >= lastFullEnd ? [[from, to]] : [[from, firstFull], [lastFullEnd, to]];
  for (const [a, b] of edges) {
    if (b <= a) continue;
    const rows = await ctx.db
      .query("impactWork")
      .withIndex("by_company_completed", (q) => q.eq("companyId", ctx.companyId).gte("completedAt", a).lt("completedAt", b))
      .take(EDGE_CAP + 1);
    if (rows.length > EDGE_CAP) truncated = true;
    for (const row of rows.slice(0, EDGE_CAP)) if (row.voidedAt === undefined) add(row.taskType, row.quantity);
  }
  if (firstFull < lastFullEnd) {
    const days = await ctx.db
      .query("impactDaily")
      .withIndex("by_company_day", (q) => q.eq("companyId", ctx.companyId).gte("day", dayOf(firstFull)).lt("day", dayOf(lastFullEnd)))
      .take(400);
    for (const day of days) if (dayStart(day.day) >= firstFull && dayStart(day.day) < lastFullEnd) for (const [task, n] of Object.entries(day.counts)) add(task, n);
  }
  return { counts, truncated };
}

async function assumptionSets(ctx: Ctx) {
  return ctx.db
    .query("impactAssumptions")
    .withIndex("by_company_version", (q) => q.eq("companyId", ctx.companyId))
    .order("desc")
    .take(50);
}

const overridesOf = (row: Doc<"impactAssumptions"> | undefined): Overrides => (row ? { minutes: row.minutes, rates: row.rates } : {});

const overridesValidator = v.object({ minutes: v.optional(v.record(v.string(), v.number())), rates: v.optional(v.record(v.string(), v.number())) });

function choosePeriod(kind: PeriodKind, account: Doc<"billingAccounts"> | null, company: Doc<"companies">, now: number, custom: { from?: string; to?: string }): { period: Period; cycles: { current: Period; previous: Period } | null; notice: string | null } {
  const end = account?.subscription.periodEnd ?? account?.credits?.nextResetAt ?? null;
  const cycles = end ? billingCycles(end, now) : null;
  if (kind === "custom") {
    const range = customRange(custom.from ?? "", custom.to ?? "", company.timezone, now);
    if ("problem" in range) throw userError(range.problem);
    return { period: range, cycles, notice: null };
  }
  if (kind === "current_cycle" || kind === "previous_cycle") {
    if (cycles) return { period: kind === "current_cycle" ? cycles.current : cycles.previous, cycles, notice: null };
    return { period: last30(now, company.timezone), cycles, notice: "There's no billing cycle on record, so this shows the last 30 days." };
  }
  return { period: last30(now, company.timezone), cycles, notice: null };
}

async function spendingFor(ctx: Ctx, account: Doc<"billingAccounts"> | null, period: Period): Promise<Spending> {
  const state = billingState();
  if (!state.connected) return reconcile({ connected: false, account: null, topUps: [], charges: [], chargesTruncated: false, retention: [], from: period.from, to: period.to });
  const topUps = (
    await ctx.db
      .query("messagingTopUps")
      .withIndex("by_company_created", (q) => q.eq("companyId", ctx.companyId))
      .order("desc")
      .take(200)
  ).filter((row) => row.env === state.env);
  const charges = await ctx.db
    .query("messagingCharges")
    .withIndex("by_company_created", (q) => q.eq("companyId", ctx.companyId).gte("createdAt", period.from - DAY).lt("createdAt", period.to))
    .take(5001);
  const offers = (
    await ctx.db
      .query("retentionOffers")
      .withIndex("by_company_accepted", (q) => q.eq("companyId", ctx.companyId))
      .order("desc")
      .take(20)
  ).filter((row) => row.env === state.env);
  return reconcile({
    connected: true,
    account,
    topUps: topUps.map((row) => ({ invoiceId: row.invoiceId, cents: row.cents, amount: row.amount, status: row.status, clawedBack: row.clawedBack, updatedAt: row.updatedAt })),
    charges: charges
      .slice(0, 5000)
      .filter((row) => row.env === state.env)
      .map((row) => ({ kind: row.kind, state: row.state, amount: row.amount, createdAt: row.createdAt, capturedAt: row.capturedAt })),
    chargesTruncated: charges.length > 5000,
    retention: offers.flatMap((row) => row.invoices.map((invoice) => ({ invoiceId: invoice.invoiceId, discountCents: invoice.discountCents, refundedCents: invoice.refundedCents, at: invoice.at }))),
    from: period.from,
    to: period.to,
  });
}

/** Whether the company has an agent today: on its plan and released. Work from before a change is still shown. */
function hasAgentNow(company: Doc<"companies">, agent: ImpactAgent): boolean {
  const plan = verifiedPlan(company);
  if (agent === "chat" || agent === "services") return true;
  if (agent === "studio") return planIncludesFeature(plan, "creative_studio");
  return agent in AGENT_CATALOG && agentReleased(agent as AgentId) && companyIncludesAgent(plan, company.agentBonuses, agent as AgentId);
}

/** At most three things worth doing, from the account's actual state. Never a generic upsell. */
async function nextSteps(ctx: Ctx): Promise<{ id: string; title: string; detail: string; href: string }[]> {
  const steps: { id: string; title: string; detail: string; href: string }[] = [];
  const now = Date.now();
  if (hasAgentNow(ctx.company, "recruiter")) {
    const inboxes = await ctx.db
      .query("mailboxConnections")
      .withIndex("by_company", (q) => q.eq("companyId", ctx.companyId))
      .take(10);
    const broken = inboxes.find((row) => row.status === "expired" || row.status === "error");
    if (broken) steps.push({ id: "inbox", title: "Finish connecting your hiring inbox", detail: `${broken.address} stopped syncing, so Recruiter can't read new applicants.`, href: "/app/agents/recruiter/setup" });
    const slots = await ctx.db
      .query("interviewSlots")
      .withIndex("by_company_start", (q) => q.eq("companyId", ctx.companyId).gte("startsAt", now))
      .take(50);
    if (!slots.some((slot) => slot.status === "open")) steps.push({ id: "interviews", title: "Add interview availability", detail: "No open interview times are ahead, so applicants can't book one themselves.", href: "/app/agents/recruiter/interviews" });
  }
  if (hasAgentNow(ctx.company, "dispatch")) {
    const cleaners = await ctx.db
      .query("cleaners")
      .withIndex("by_company_status", (q) => q.eq("companyId", ctx.companyId).eq("status", "ready"))
      .take(1);
    if (cleaners.length) {
      const windows = await ctx.db
        .query("availabilityWindows")
        .withIndex("by_company_cleaner", (q) => q.eq("companyId", ctx.companyId))
        .first();
      if (!windows) steps.push({ id: "availability", title: "Set your cleaners' availability", detail: "Dispatch offers visits only to cleaners whose working hours it knows.", href: "/app/cleaners" });
    }
  }
  const blocked = await ctx.db
    .query("activationTasks")
    .withIndex("by_company_state_updated", (q) => q.eq("companyId", ctx.companyId).eq("state", "waiting_connection"))
    .first();
  if (blocked) steps.push({ id: "blocked", title: "Resolve a blocked agent task", detail: `${blocked.title} is waiting for a connection.`, href: "/app/first-work" });
  return steps.slice(0, 3);
}

/**
 * The Owner's Impact report for one period. `recalculate` uses the current assumptions instead of the ones in
 * force at the end of the period; `whatIf` tries other minutes or rates without saving them. Both are labelled.
 */
export const view = ownerQuery({
  args: {
    period: v.union(...PERIOD_KINDS.map((kind) => v.literal(kind))),
    from: v.optional(v.string()),
    to: v.optional(v.string()),
    recalculate: v.optional(v.boolean()),
    whatIf: v.optional(overridesValidator),
  },
  handler: async (ctx, args) => {
    const now = Date.now();
    const state = billingState();
    const account = state.connected ? await accountFor(ctx, ctx.companyId, state.env) : null;
    const { period, cycles, notice } = choosePeriod(args.period, account, ctx.company, now, { from: args.from, to: args.to });
    const coverage = await ctx.db
      .query("impactCoverage")
      .withIndex("by_company", (q) => q.eq("companyId", ctx.companyId))
      .unique();
    const { counts, truncated } = await countsFor(ctx, period.from, period.to);

    // Assumptions: the version in force at the end of the period, the current one, or a what-if on top of the current one.
    const sets = await assumptionSets(ctx);
    const current = sets[0];
    const inForce = sets.find((row) => row.effectiveAt <= period.to);
    const mode: "in_force" | "current" | "what_if" = args.whatIf ? "what_if" : args.recalculate ? "current" : "in_force";
    const base = mode === "in_force" ? inForce : current;
    const merged: Overrides = mode === "what_if" ? { minutes: { ...overridesOf(current).minutes, ...args.whatIf?.minutes }, rates: { ...overridesOf(current).rates, ...args.whatIf?.rates } } : overridesOf(base);
    if (mode === "what_if") {
      const checked = checkOverrides(REGISTRY_VERSION, merged);
      if (!checked.ok) throw userError(checked.problem);
    }
    const resolved = resolve(base?.registryVersion ?? REGISTRY_VERSION, merged);
    const totals = estimate(counts, resolved);

    // Coverage: how far each source is read, and whether the read reaches the end of this period.
    const sources = IMPACT_SOURCES.map((source) => coverage?.sources[source]);
    const readThrough = sources.every(Boolean) ? Math.min(...sources.map((row) => row!.cursor)) : null;
    const backfilling = !coverage || sources.some((row) => !row || !row.caughtUp) || coverage.running === true;
    const workComplete = !backfilling && readThrough !== null && readThrough >= Math.min(period.to, now - SETTLE_MS - MINUTE) && !truncated;

    // Agents with work in the period, each with its tasks.
    const agents = IMPACT_AGENTS.flatMap((agent) => {
      const tasks = totals.tasks.filter((row) => row.task.agent === agent);
      if (!tasks.length) return [];
      return [
        {
          agent,
          name: AGENT_WORDS[agent].name,
          avatar: AGENT_WORDS[agent].avatar,
          page: AGENT_WORDS[agent].page,
          hasAgentNow: hasAgentNow(ctx.company, agent),
          hours: Math.round((tasks.reduce((sum, row) => sum + row.quantity * row.minutes, 0) / 60) * 10) / 10,
          laborCents: tasks.reduce((sum, row) => sum + row.laborCents, 0),
          tasks: tasks.map((row) => ({
            id: row.task.id,
            label: row.task.label,
            kind: row.task.kind,
            quantity: row.quantity,
            minutes: row.minutes,
            hours: row.hours,
            laborCents: row.laborCents,
            includedIn: row.task.includedIn ? (taskById(row.task.includedIn)?.label ?? null) : null,
          })),
        },
      ];
    });

    const spending = await spendingFor(ctx, account, period);
    // The comparison: estimated labor against what was paid. Suppressed, with the reason, when either side is incomplete.
    let comparison: { basis: "attributed" | "cash"; laborCents: number; costCents: number; differenceCents: number } | { suppressed: string } | null = null;
    if (totals.quantity === 0) comparison = null;
    else if (!spending.available) comparison = { suppressed: spending.why };
    else if (!workComplete) comparison = { suppressed: "Selestial is still counting this period's work, so a difference would understate it." };
    else if (spending.attributed.missing.includes("Invoices before the oldest one kept")) comparison = { suppressed: "Billing's copy doesn't reach back to the start of this period, so what you paid can't be totalled." };
    else {
      const basis = spending.comparisonBasis;
      const costCents = basis === "attributed" ? spending.attributed.totalCents! : spending.payments.totalCents;
      comparison = { basis, laborCents: totals.laborCents, costCents, differenceCents: totals.laborCents - costCents };
    }

    const tasks = registry(resolved.registryVersion);
    return {
      period: { kind: period.kind, from: period.from, to: period.to, partial: period.partial, basis: period.basis, timezone: ctx.company.timezone, notice },
      cycles: cycles ? { current: { from: cycles.current.from, to: cycles.current.to }, previous: { from: cycles.previous.from, to: cycles.previous.to } } : null,
      coverage: { readThrough, backfilling, complete: workComplete, lastRunAt: coverage?.lastRunAt ?? null, truncated },
      overview: { quantity: totals.quantity, outcomes: totals.tasks.filter((row) => row.task.kind === "outcome").reduce((sum, row) => sum + row.quantity, 0), hours: totals.quantity ? totals.hours : null, laborCents: totals.quantity ? totals.laborCents : null },
      agents,
      spending,
      comparison,
      assumptions: {
        mode,
        version: mode === "what_if" ? null : (base?.version ?? null),
        effectiveAt: mode === "what_if" ? null : (base?.effectiveAt ?? null),
        currentVersion: current?.version ?? null,
        /** A newer version than the one in force for this period: offer to recalculate with it, labelled. */
        newerExists: mode === "in_force" && current !== undefined && current.version !== inForce?.version,
        registryVersion: resolved.registryVersion,
        rates: ROLES.map((role) => ({ role, label: ROLE_INFO[role].label, cents: resolved.rates[role], defaultCents: ROLE_INFO[role].defaultCents, rationale: ROLE_INFO[role].rationale, source: ROLE_INFO[role].source })),
        /** What the Owner pays now (their latest saved rates, or the cited median until they enter theirs), for the "what you pay" card. */
        pay: ROLES.map((role) => ({ role, label: ROLE_INFO[role].payLabel, cents: current?.rates[role] ?? ROLE_INFO[role].defaultCents, entered: current?.rates[role] !== undefined && current.rates[role] !== ROLE_INFO[role].defaultCents, defaultCents: ROLE_INFO[role].defaultCents, source: ROLE_INFO[role].source, used: totals.tasks.some((row) => row.task.role === role && row.quantity > 0) })),
        tasks: tasks.map((task) => ({ id: task.id, agent: task.agent, agentName: AGENT_WORDS[task.agent].name, label: task.label, kind: task.kind, minutes: resolved.minutes[task.id], defaultMinutes: task.minutes, role: task.role, rationale: task.rationale, eligible: task.eligible, countedOnce: task.countedOnce, includedIn: task.includedIn ? (taskById(task.includedIn)?.label ?? null) : null, editable: task.editable, reviewIncluded: task.reviewIncluded })),
        excluded: EXCLUDED_V1,
        limits: { maxMinutes: MAX_MINUTES, maxRateCents: MAX_RATE_CENTS },
        history: sets.slice(0, 10).map((row) => ({ version: row.version, effectiveAt: row.effectiveAt, note: row.note ?? null })),
      },
      nextSteps: await nextSteps(ctx),
    };
  },
});

/** The work behind the totals, newest first, a page at a time. Effort is shown at the current assumptions. */
export const activity = ownerQuery({
  args: { from: v.number(), to: v.number(), agent: v.optional(v.string()), paginationOpts: paginationOptsValidator },
  handler: async (ctx, args) => {
    const sets = await assumptionSets(ctx);
    const resolved = resolve(sets[0]?.registryVersion ?? REGISTRY_VERSION, overridesOf(sets[0]));
    const query = args.agent
      ? ctx.db.query("impactWork").withIndex("by_company_agent_completed", (q) => q.eq("companyId", ctx.companyId).eq("agent", args.agent!).gte("completedAt", args.from).lt("completedAt", args.to))
      : ctx.db.query("impactWork").withIndex("by_company_completed", (q) => q.eq("companyId", ctx.companyId).gte("completedAt", args.from).lt("completedAt", args.to));
    const page = await query
      .order("desc")
      .filter((q) => q.eq(q.field("voidedAt"), undefined))
      .paginate(args.paginationOpts);
    return {
      ...page,
      page: page.page.map((row) => {
        const task = taskById(row.taskType, row.registryVersion);
        const minutes = (resolved.minutes[row.taskType] ?? 0) * row.quantity;
        return {
          id: row._id,
          completedAt: row.completedAt,
          agent: row.agent,
          agentName: AGENT_WORDS[row.agent as ImpactAgent]?.name ?? row.agent,
          what: row.quantity > 1 ? `${row.what} (${row.quantity})` : row.what,
          kind: task?.kind ?? "activity",
          subject: row.subject?.label ?? null,
          minutes: task?.includedIn ? null : minutes,
          includedIn: task?.includedIn ? (taskById(task.includedIn)?.label ?? null) : null,
          path: row.path ?? null,
        };
      }),
    };
  },
});

/**
 * What the Owner pays their staff per hour. Saved as a new version that keeps the latest minutes, so changing
 * pay never touches anything else, and earlier versions stay for past periods.
 */
export const savePay = ownerMutation({
  args: { rates: v.record(v.string(), v.number()) },
  handler: async (ctx, args) => {
    const last = await ctx.db
      .query("impactAssumptions")
      .withIndex("by_company_version", (q) => q.eq("companyId", ctx.companyId))
      .order("desc")
      .first();
    const rates = { ...(last?.rates ?? {}), ...args.rates };
    const minutes = last?.minutes ?? {};
    const checked = checkOverrides(REGISTRY_VERSION, { minutes, rates });
    if (!checked.ok) throw userError(checked.problem);
    const version = (last?.version ?? 0) + 1;
    await ctx.db.insert("impactAssumptions", { companyId: ctx.companyId, version, registryVersion: REGISTRY_VERSION, minutes, rates, effectiveAt: Date.now(), createdBy: ctx.member._id, note: "What you pay your staff" });
    await recordEvent(ctx, { companyId: ctx.companyId, type: "impact.assumptions_saved", actor: byMember(ctx), subject: { table: "companies", id: ctx.companyId }, data: { version } });
    return { version };
  },
});

/** Saves the Owner's minutes and rates as a new version. Earlier versions stay, so past reports can be made again. */
export const saveAssumptions = ownerMutation({
  args: { minutes: v.record(v.string(), v.number()), rates: v.record(v.string(), v.number()), note: v.optional(v.string()) },
  handler: async (ctx, args) => {
    const checked = checkOverrides(REGISTRY_VERSION, args);
    if (!checked.ok) throw userError(checked.problem);
    const last = await ctx.db
      .query("impactAssumptions")
      .withIndex("by_company_version", (q) => q.eq("companyId", ctx.companyId))
      .order("desc")
      .first();
    const now = Date.now();
    const version = (last?.version ?? 0) + 1;
    await ctx.db.insert("impactAssumptions", { companyId: ctx.companyId, version, registryVersion: REGISTRY_VERSION, minutes: args.minutes, rates: args.rates, effectiveAt: now, createdBy: ctx.member._id, note: args.note?.trim().slice(0, 200) || undefined });
    await recordEvent(ctx, { companyId: ctx.companyId, type: "impact.assumptions_saved", actor: byMember(ctx), subject: { table: "companies", id: ctx.companyId }, data: { version } });
    return { version };
  },
});
