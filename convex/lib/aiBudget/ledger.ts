/**
 * The one place a paid AI call is allowed, and the one place its cost is counted. Everything here runs inside a mutation,
 * so two calls racing for the last of a company's room are put in order by the database: the second reads what the first
 * set aside (docs/economics/11-ai-ceiling.md). Nothing here reaches a network.
 *
 *   reserve   checks who pays, the stops, the month and the limit, and sets the most it can cost aside
 *   claim     the one permission to send; `reserve` can claim at once when the send follows straight away
 *   settle    the provider said what it used: that is counted and the rest comes back
 *   leave     nobody knows what it cost: everything still possible stays set aside
 *   release   it was never sent, or the provider turned it away before starting
 */
import type { Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../_generated/server";
import { countAtOnce } from "./backfill";
import { accountFor, billingState } from "../billing/access";
import { isComplimentaryAutumnPlan, isFreeAutumnPlan } from "../billing/catalog";
import type { Used } from "./settle";
import type { AttemptState, IncidentKind } from "./schema";
import { admit, dayOf, effectiveLimit, exposureOf, forecastExhaustion, LEAST_USEFUL_MICROS, liableMonths, monthBounds, monthOf, discretionaryAllowance, planLimit, PLATFORM_LIMITS_MICROS, resumesOn, rollingSettled, stageOf, type DenyReason, type PlatformWork, type RoomState, type WorkClass } from "./policy";

type Period = Doc<"aiBudgetPeriods">;
type Attempt = Doc<"aiSpendAttempts">;

/** Who pays. A company is named by its id or by the credit charge the work belongs to; the server finds the rest. */
export type Payer = { companyId: Id<"companies"> } | { executionId: Id<"aiExecutions"> } | { platform: PlatformWork };
export type Owner = { owner: string; companyId?: Id<"companies">; plan?: string; since: number };

const safe = (value: number): number => {
  if (!Number.isSafeInteger(value) || value < 0) throw new Error("An AI budget amount must be a whole, non-negative number.");
  return value;
};
const plus = (map: Record<string, number>, key: string, micros: number): Record<string, number> => ({ ...map, [key]: (map[key] ?? 0) + micros });

/**
 * The company a workspace's spending counts towards. Someone's second and third workspaces count with their first
 * (companies.budgetRootId, written when a workspace is made), so making another one makes no new room.
 */
export async function budgetRoot(ctx: QueryCtx | MutationCtx, companyId: Id<"companies">): Promise<Doc<"companies"> | null> {
  const company = await ctx.db.get(companyId);
  if (!company) return null;
  if (!company.budgetRootId || company.budgetRootId === company._id) return company;
  // The first workspace may have been deleted. Its month still stands under its own id, so the id is what counts.
  return (await ctx.db.get(company.budgetRootId)) ?? { ...company, _id: company.budgetRootId };
}

export async function ownerOf(ctx: QueryCtx | MutationCtx, payer: Payer): Promise<Owner | null> {
  if ("platform" in payer) return payer.platform in PLATFORM_LIMITS_MICROS ? { owner: `platform:${payer.platform}`, since: 0 } : null;
  const companyId = "companyId" in payer ? payer.companyId : (await ctx.db.get(payer.executionId))?.companyId;
  if (!companyId) return null;
  const root = await budgetRoot(ctx, companyId);
  return root ? { owner: `company:${root._id}`, companyId: root._id, ...(root.plan ? { plan: root.plan } : {}), since: root.createdAt } : null;
}

export const periodOf = (ctx: QueryCtx | MutationCtx, owner: string, month: string): Promise<Period | null> =>
  ctx.db
    .query("aiBudgetPeriods")
    .withIndex("by_owner_month", (q) => q.eq("owner", owner).eq("month", month))
    .unique();

const limitRow = (ctx: QueryCtx | MutationCtx, scope: string) =>
  ctx.db
    .query("aiBudgetLimits")
    .withIndex("by_scope", (q) => q.eq("scope", scope))
    .unique();

/** The limit in force for this owner, and whether the 30-day limit applies too. */
export async function limitFor(ctx: QueryCtx | MutationCtx, owner: Owner): Promise<{ micros: number; rolling: boolean }> {
  if (owner.owner.startsWith("platform:")) return { micros: effectiveLimit([PLATFORM_LIMITS_MICROS[owner.owner.slice(9) as PlatformWork] ?? 0]), rolling: false };
  const own = await limitRow(ctx, owner.owner);
  // Workspaces that share one room have the room of the widest plan among them.
  const shares = planLimit(owner.plan) !== null && owner.companyId ? await ctx.db.query("companies").withIndex("by_budget_root", (q) => q.eq("budgetRootId", owner.companyId)).take(50) : [];
  const held = shares.find((company) => company.plan && planLimit(company.plan) === null)?.plan ?? owner.plan;
  const plan = held ? await limitRow(ctx, `plan:${held}`) : null;
  const offer = owner.companyId ? await offerLimit(ctx, owner.companyId) : null;
  return { micros: effectiveLimit([planLimit(held), own?.limitMicros, plan?.limitMicros, offer?.limitMicros]), rolling: own?.rolling === true || plan?.rolling === true || offer?.rolling === true };
}

export const OFFER_SCOPES = ["offer:trial", "offer:free", "offer:partner"] as const;
/**
 * The limit for months that bring in nothing: a trial, Recruiter Free, Founding Partner. When the company starts to pay, only
 * the limit changes. What it has used stays counted, so a trial never hands over a fresh month.
 */
async function offerLimit(ctx: QueryCtx | MutationCtx, companyId: Id<"companies">): Promise<Doc<"aiBudgetLimits"> | null> {
  const [trial, free, partner] = await Promise.all(OFFER_SCOPES.map((scope) => limitRow(ctx, scope)));
  if (!trial && !free && !partner) return null;
  const billing = billingState();
  const account = billing.connected ? await accountFor(ctx, companyId, billing.env) : null;
  if (!account) return null;
  if ((account.subscription.trialEndsAt ?? 0) > Date.now()) return trial ?? null;
  if (isFreeAutumnPlan(account.autumnPlanId)) return free ?? null;
  return isComplimentaryAutumnPlan(account.autumnPlanId) ? (partner ?? null) : null;
}

/** The stop in force for this call, if there is one. */
export async function stopFor(ctx: QueryCtx | MutationCtx, input: { companyId?: Id<"companies">; provider?: string; model?: string }): Promise<Doc<"aiBudgetStops"> | null> {
  const scopes = ["all", ...(input.provider ? [`provider:${input.provider}`] : []), ...(input.provider && input.model ? [`model:${input.provider}:${input.model}`] : []), ...(input.companyId ? [`company:${input.companyId}`] : [])];
  for (const scope of scopes) {
    const row = await ctx.db
      .query("aiBudgetStops")
      .withIndex("by_scope_ended", (q) => q.eq("scope", scope).eq("endedAt", undefined))
      .first();
    if (row) return row;
  }
  return null;
}

// ── A month ─────────────────────────────────────────────────────────────────────────────────────

/** When the ceiling began here. The first call it ever sees writes it down. */
async function startedAt(ctx: MutationCtx, now: number): Promise<number> {
  const row = await ctx.db.query("aiBudgetStart").first();
  if (row) return row.at;
  await ctx.db.insert("aiBudgetStart", { at: now });
  return now;
}

/**
 * This owner's month, made if it is the first call in it. A month that began before the ceiling did isn't empty: work done
 * earlier in it was paid for too, so it is added up first (backfill.ts) and nothing starts until it has been.
 */
async function openPeriod(ctx: MutationCtx, owner: Owner, month: string, now: number): Promise<Period> {
  const found = await periodOf(ctx, owner.owner, month);
  if (found) return found;
  const began = await startedAt(ctx, now);
  const { from } = monthBounds(month);
  const before = owner.companyId !== undefined && from < began && owner.since < began;
  const id = await ctx.db.insert("aiBudgetPeriods", {
    owner: owner.owner,
    ...(owner.companyId ? { companyId: owner.companyId } : {}),
    month,
    state: before ? "counting" : "open",
    settledMicros: 0,
    openMicros: 0,
    unresolvedMicros: 0,
    adjustmentMicros: 0,
    broughtMicros: 0,
    mirroredMicros: 0,
    refundedMicros: 0,
    byAgent: {},
    byProvider: {},
    byDay: {},
    calls: 0,
    stage: 0,
    ...(before ? { counting: { source: 0, cursor: null, until: began, unknown: 0 } } : {}),
    openedAt: now,
    updatedAt: now,
  });
  const period = (await ctx.db.get(id))!;
  return before ? countAtOnce(ctx, period, now) : period;
}

// ── Incidents ───────────────────────────────────────────────────────────────────────────────────

export type NewIncident = { kind: IncidentKind; owner: string; companyId?: Id<"companies">; month: string; condition: string; severity: "info" | "warning" | "urgent"; title: string; detail: string; next: string; amountMicros?: number };

/** Writes down something staff should see, once per company, month and condition. Seeing it again only counts it. */
export async function raise(ctx: MutationCtx, input: NewIncident, now: number): Promise<void> {
  const key = `${input.kind}:${input.owner}:${input.month}:${input.condition}`.slice(0, 300);
  const row = await ctx.db
    .query("aiBudgetIncidents")
    .withIndex("by_key", (q) => q.eq("key", key))
    .unique();
  const { kind, owner, companyId, month, severity, title, detail, next, amountMicros } = input;
  const facts = { kind, owner, ...(companyId ? { companyId } : {}), month, severity, title, detail, next, ...(amountMicros !== undefined ? { amountMicros } : {}) };
  if (row) {
    await ctx.db.patch(row._id, { count: row.count + 1, lastAt: now, detail: facts.detail, severity: facts.severity, ...(facts.amountMicros !== undefined ? { amountMicros: facts.amountMicros } : {}), ...(row.state === "resolved" ? { state: "open" as const, resolvedAt: undefined, resolvedBy: undefined, resolution: undefined } : {}) });
    return;
  }
  await ctx.db.insert("aiBudgetIncidents", { ...facts, key, count: 1, state: "open", firstAt: now, lastAt: now });
}

/** The system switches a stop on. Only a person switches one off. */
export async function systemStop(ctx: MutationCtx, scope: string, reason: string, now: number): Promise<void> {
  const on = await ctx.db
    .query("aiBudgetStops")
    .withIndex("by_scope_ended", (q) => q.eq("scope", scope).eq("endedAt", undefined))
    .first();
  if (!on) await ctx.db.insert("aiBudgetStops", { scope, reason: reason.slice(0, 400), startedBy: "system", at: now });
}

// ── The life of one send ────────────────────────────────────────────────────────────────────────

export type ReserveInput = {
  payer: Payer;
  key: string;
  task: string;
  /** Never send this work again while an earlier send of it may have reached the provider. */
  once?: boolean;
  /** Claim the one send in the same step, because it follows at once. */
  claim?: boolean;
  agent: string;
  what: string;
  work: WorkClass;
  provider: string;
  model: string;
  fingerprint: string;
  tariff: string;
  boundMicros: number;
  /** How long it may run. Past this with no answer, its cost is taken as unknown. */
  leaseMs: number;
};
export type Reserved = { ok: true; attemptId: Id<"aiSpendAttempts"> } | { ok: false; reason: DenyReason; detail?: string };

export async function reserve(ctx: MutationCtx, input: ReserveInput, now: number): Promise<Reserved> {
  const bound = safe(input.boundMicros);
  const owner = await ownerOf(ctx, input.payer);
  if (!owner) return { ok: false, reason: "unavailable", detail: "No company to charge this to." };
  const stop = await stopFor(ctx, { companyId: owner.companyId, provider: input.provider, model: input.model });
  if (stop) return { ok: false, reason: "stopped", detail: stop.scope };

  const same = await ctx.db
    .query("aiSpendAttempts")
    .withIndex("by_key", (q) => q.eq("key", input.key))
    .first();
  if (same) return { ok: false, reason: "duplicate" };
  if (input.once) {
    const earlier = await ctx.db
      .query("aiSpendAttempts")
      .withIndex("by_task", (q) => q.eq("task", input.task))
      .take(100);
    if (earlier.some((row) => row.state !== "released")) return { ok: false, reason: "duplicate" };
  }

  const months = liableMonths(now, input.leaseMs);
  const { micros: limit, rolling } = await limitFor(ctx, owner);
  const periods: Period[] = [];
  for (const month of months) {
    const period = await openPeriod(ctx, owner, month, now);
    if (period.state !== "open") return { ok: false, reason: "reconciling", detail: period.state };
    periods.push(period);
  }
  let recent: number | null = null;
  if (rolling) {
    const { from } = monthBounds(monthOf(now));
    const last = await periodOf(ctx, owner.owner, monthOf(from - 1));
    recent = rollingSettled([periods[0]!.byDay, last?.byDay ?? {}], now) + (last?.unresolvedMicros ?? 0) + (last?.openMicros ?? 0);
  }
  for (const [index, period] of periods.entries()) {
    const verdict = admit({ exposure: period, chargeMicros: bound, limit, work: input.work, now, rolling: index === 0 ? recent : null });
    if (!verdict.ok) return { ok: false, reason: verdict.reason };
  }

  for (const period of periods) await ctx.db.patch(period._id, { openMicros: period.openMicros + bound, calls: period.calls + 1, updatedAt: now });
  const attemptId = await ctx.db.insert("aiSpendAttempts", {
    owner: owner.owner,
    ...(owner.companyId ? { companyId: owner.companyId } : {}),
    months,
    key: input.key,
    task: input.task,
    agent: input.agent.slice(0, 60),
    what: input.what.slice(0, 100),
    work: input.work,
    provider: input.provider,
    model: input.model,
    fingerprint: input.fingerprint,
    tariff: input.tariff,
    reservedMicros: bound,
    heldMicros: bound,
    state: input.claim ? "dispatched" : "reserved",
    leaseUntil: now + input.leaseMs,
    ...("executionId" in input.payer ? { executionId: input.payer.executionId } : {}),
    at: now,
  });
  return { ok: true, attemptId };
}

/** The one permission to send. Asking twice, or after a stop, is refused; whoever is refused must not send. */
export async function claim(ctx: MutationCtx, attemptId: Id<"aiSpendAttempts">, now: number): Promise<boolean> {
  const row = await ctx.db.get(attemptId);
  if (!row || row.state !== "reserved" || row.leaseUntil <= now) return false;
  if (await stopFor(ctx, { companyId: row.companyId, provider: row.provider, model: row.model })) return false;
  await ctx.db.patch(row._id, { state: "dispatched" });
  return true;
}

const pending = (state: AttemptState) => state === "reserved" || state === "dispatched" || state === "unresolved";

/** Takes what an attempt holds out of its months, and puts what it cost in. Called once per attempt: its state guards it. */
async function close(ctx: MutationCtx, row: Attempt, micros: number, now: number): Promise<void> {
  const bucket = row.state === "unresolved" ? "unresolvedMicros" : "openMicros";
  for (const [index, month] of row.months.entries()) {
    const period = (await periodOf(ctx, row.owner, month))!;
    const settledMicros = period.settledMicros + micros;
    const next = { ...period, [bucket]: period[bucket] - row.heldMicros, settledMicros };
    const day = month === monthOf(row.at) ? dayOf(row.at) : `${month}-01`;
    const { micros: limit } = await limitFor(ctx, { owner: row.owner, ...(row.companyId ? { companyId: row.companyId, plan: (await ctx.db.get(row.companyId))?.plan } : {}), since: 0 });
    const stage = stageOf(exposureOf(next), limit);
    await ctx.db.patch(period._id, {
      [bucket]: next[bucket],
      settledMicros,
      ...(micros
        ? {
            byAgent: plus(period.byAgent, row.agent, micros),
            byProvider: plus(period.byProvider, row.provider, micros),
            byDay: plus(period.byDay, day, micros),
          }
        : {}),
      ...(index > 0 ? { mirroredMicros: period.mirroredMicros + micros } : {}),
      stage: Math.max(stage, period.stage),
      updatedAt: now,
    });
    if (stage >= 8_500 && stage > period.stage) {
      const forecast = forecastExhaustion(settledMicros, exposureOf(next), limit, now);
      await raise(
        ctx,
        {
          kind: "stage",
          owner: row.owner,
          ...(row.companyId ? { companyId: row.companyId } : {}),
          month,
          condition: String(stage),
          severity: stage >= 9_500 ? "urgent" : "warning",
          title: `${stage / 100}% of the month's AI room is used`,
          detail: forecast === null ? "At the pace so far it lasts the month." : `At the pace so far it runs out on ${dayOf(forecast)}.`,
          next: "Open the company in Platform Economics and look at its most expensive work.",
          amountMicros: exposureOf(next),
        },
        now,
      );
    }
  }
}

export type SettleInput = { attemptId: Id<"aiSpendAttempts">; micros: number; evidence: string; used?: Partial<Used> & { seconds?: number; characters?: number }; requestId?: string };

/**
 * Counts a verified cost, once. A repeated, late or out-of-order answer changes nothing after the first. A cost above what
 * was allowed is counted in full, and that model stops until a person has looked, because the way its limit is worked out is wrong.
 */
export async function settle(ctx: MutationCtx, input: SettleInput, now: number): Promise<"settled" | "already" | "missing"> {
  const micros = safe(input.micros);
  const row = await ctx.db.get(input.attemptId);
  if (!row) return "missing";
  if (row.state === "settled") return "already";
  if (row.state === "released") {
    // It was let go as never billed, and now has a cost. The cost is real, so it is counted and someone is told.
    for (const [index, month] of row.months.entries()) {
      const period = (await periodOf(ctx, row.owner, month))!;
      await ctx.db.patch(period._id, { settledMicros: period.settledMicros + micros, byAgent: plus(period.byAgent, row.agent, micros), byProvider: plus(period.byProvider, row.provider, micros), byDay: plus(period.byDay, dayOf(row.at), micros), ...(index > 0 ? { mirroredMicros: period.mirroredMicros + micros } : {}), updatedAt: now });
    }
  } else await close(ctx, row, micros, now);
  const { inputTokens, outputTokens, cacheReadTokens, cacheWriteTokens, seconds, characters } = input.used ?? {};
  const used = Object.fromEntries(Object.entries({ inputTokens, outputTokens, cacheReadTokens, cacheWriteTokens, seconds, characters }).filter(([, value]) => value !== undefined));
  await ctx.db.patch(row._id, { state: "settled", settledMicros: micros, heldMicros: 0, evidence: input.evidence.slice(0, 200), endedAt: now, ...(Object.keys(used).length ? { used } : {}), ...(input.requestId ? { requestId: input.requestId.slice(0, 100) } : {}) });
  if (micros > row.reservedMicros || row.state === "released") {
    const over = row.state === "released";
    await systemStop(ctx, `model:${row.provider}:${row.model}`, over ? "A call taken as never billed was billed." : "A call cost more than the most it was allowed to.", now);
    await raise(
      ctx,
      {
        kind: "overrun",
        owner: row.owner,
        ...(row.companyId ? { companyId: row.companyId } : {}),
        month: row.months[0]!,
        condition: `${row.provider}:${row.model}`,
        severity: "urgent",
        title: over ? "A provider billed a call it had turned away" : "A provider billed more than was allowed",
        detail: `${row.provider} ${row.model}: allowed ${row.reservedMicros}, billed ${micros} (millionths of a dollar). The model is stopped for every company and the whole cost is counted.`,
        next: "Find out why the limit was too low, correct it, then switch the model back on.",
        amountMicros: Math.max(0, micros - row.reservedMicros),
      },
      now,
    );
  }
  return "settled";
}

/**
 * Counts the cost of a piece of work that finished long after it was sent, such as a clip: its one send is found by the work's
 * own name. Without a cost nothing changes, and everything set aside stays so.
 */
export async function settleTask(ctx: MutationCtx, task: string, cost: { micros: number; used?: SettleInput["used"] } | null, evidence: string, now: number): Promise<void> {
  if (!cost) return;
  const rows = await ctx.db
    .query("aiSpendAttempts")
    .withIndex("by_task", (q) => q.eq("task", task))
    .take(20);
  const open = rows.filter((row) => row.state === "unresolved" || row.state === "dispatched");
  if (open.length === 1) await settle(ctx, { attemptId: open[0]!._id, micros: cost.micros, evidence, ...(cost.used ? { used: cost.used } : {}) }, now);
}

/** Nobody knows what it cost. Everything it may still cost stays set aside; `atMost` lowers that when part of it is known. */
export async function leave(ctx: MutationCtx, attemptId: Id<"aiSpendAttempts">, input: { why: string; atMostMicros?: number; requestId?: string }, now: number): Promise<void> {
  const row = await ctx.db.get(attemptId);
  if (!row || (row.state !== "dispatched" && row.state !== "reserved")) return;
  const heldMicros = input.atMostMicros === undefined ? row.heldMicros : Math.min(row.heldMicros, safe(input.atMostMicros));
  for (const month of row.months) {
    const period = (await periodOf(ctx, row.owner, month))!;
    await ctx.db.patch(period._id, { openMicros: period.openMicros - row.heldMicros, unresolvedMicros: period.unresolvedMicros + heldMicros, updatedAt: now });
  }
  await ctx.db.patch(row._id, { state: "unresolved", heldMicros, evidence: input.why.slice(0, 200), endedAt: now, ...(input.requestId ? { requestId: input.requestId.slice(0, 100) } : {}) });
}

/** Nothing was billed: it was never sent, or the provider's own answer proves it was turned away. */
export async function release(ctx: MutationCtx, attemptId: Id<"aiSpendAttempts">, evidence: string, now: number): Promise<void> {
  const row = await ctx.db.get(attemptId);
  if (!row || !pending(row.state)) return;
  await close(ctx, row, 0, now);
  await ctx.db.patch(row._id, { state: "released", heldMicros: 0, evidence: evidence.slice(0, 200), endedAt: now });
}

/** Sends that never reported back. Reserved ones were never sent and come back; sent ones may have been billed and don't. */
export async function sweepLeases(ctx: MutationCtx, now: number, limit = 100): Promise<{ left: number; released: number }> {
  let left = 0;
  let released = 0;
  for (const state of ["dispatched", "reserved"] as const) {
    const rows = await ctx.db
      .query("aiSpendAttempts")
      .withIndex("by_state_lease", (q) => q.eq("state", state).lte("leaseUntil", now))
      .take(limit);
    for (const row of rows) {
      if (state === "dispatched") {
        await leave(ctx, row._id, { why: "lease_ended" }, now);
        left += 1;
      } else {
        await release(ctx, row._id, "never_sent", now);
        released += 1;
      }
    }
  }
  return { left, released };
}

// ── Reading it ──────────────────────────────────────────────────────────────────────────────────

/**
 * Whether a company has any room, before anything is held or charged for a piece of work. It allows nothing: only `reserve`
 * does. A month nobody has opened yet has room, and `reserve` still counts what came before it.
 */
export async function hasRoom(ctx: QueryCtx | MutationCtx, companyId: Id<"companies">, now: number): Promise<{ ok: true } | { ok: false; reason: DenyReason }> {
  const owner = await ownerOf(ctx, { companyId });
  if (!owner) return { ok: false, reason: "unavailable" };
  if (await stopFor(ctx, { companyId: owner.companyId })) return { ok: false, reason: "stopped" };
  const period = await periodOf(ctx, owner.owner, monthOf(now));
  if (!period) return { ok: true };
  if (period.state === "held") return { ok: false, reason: "reconciling" };
  const { micros } = await limitFor(ctx, owner);
  return exposureOf(period) - period.openMicros + LEAST_USEFUL_MICROS > micros ? { ok: false, reason: "exhausted" } : { ok: true };
}

/** Whether work nobody asked for may start: only while it keeps to its own share of the month (policy.ts discretionaryAllowance). */
export async function hasDiscretionaryRoom(ctx: QueryCtx | MutationCtx, companyId: Id<"companies">, now: number): Promise<boolean> {
  if (!(await hasRoom(ctx, companyId, now)).ok) return false;
  const owner = await ownerOf(ctx, { companyId });
  const period = owner ? await periodOf(ctx, owner.owner, monthOf(now)) : null;
  if (!owner || !period) return true;
  return exposureOf(period) + LEAST_USEFUL_MICROS <= discretionaryAllowance((await limitFor(ctx, owner)).micros, now);
}

/** The company's month in words a person can use. No amounts leave here. */
export async function roomFor(ctx: QueryCtx | MutationCtx, companyId: Id<"companies">, now: number): Promise<{ state: RoomState; words: string | null; resumesOn: string }> {
  const answer = await hasRoom(ctx, companyId, now);
  const day = resumesOn(now);
  if (!answer.ok) {
    const used = answer.reason === "exhausted";
    return { state: used ? "used" : "paused", words: used ? `New AI work opens again on ${day}. More credits don't change this limit. Everything that doesn't use AI keeps working.` : "Selestial is checking something, so new AI work waits. Everything that doesn't use AI keeps working.", resumesOn: day };
  }
  const owner = await ownerOf(ctx, { companyId });
  const period = owner ? await periodOf(ctx, owner.owner, monthOf(now)) : null;
  if (!owner || !period || stageOf(exposureOf(period), (await limitFor(ctx, owner)).micros) < 8_500) return { state: "open", words: null, resumesOn: day };
  return { state: "low", words: `This company has used most of its AI work for the month. When it runs out, new AI work waits until ${day}. More credits don't change this limit.`, resumesOn: day };
}

/**
 * What one credit's work costs at the least, on an ordinary mix with every efficiency change on (lib/economics). SIMULATED.
 * Used only to refuse a pack that plainly couldn't be spent, so it leans low.
 */
export const CREDIT_COSTS_AT_LEAST_MICROS = 10_000;

/**
 * Why a credit pack isn't sold now, or null when it may be. Credits that can't be spent this month aren't sold, by hand or
 * by themselves: not when the month is used or nearly, and not when the credits a company already holds and this pack
 * together need more room than is left.
 */
export async function packsHeld(ctx: QueryCtx | MutationCtx, companyId: Id<"companies">, now: number, credits = 0): Promise<string | null> {
  const room = await roomFor(ctx, companyId, now);
  if (room.state === "open") {
    if (credits <= 0) return null;
    const owner = await ownerOf(ctx, { companyId });
    if (!owner) return null;
    const period = await periodOf(ctx, owner.owner, monthOf(now));
    const left = (await limitFor(ctx, owner)).micros - (period ? exposureOf(period) : 0);
    if (credits * CREDIT_COSTS_AT_LEAST_MICROS <= left) return null;
    return `This company can't use ${credits.toLocaleString("en-US")} more credits before ${room.resumesOn}, because a month includes a set amount of AI work. Choose a smaller amount, or buy this one then. Nothing was charged.`;
  }
  return `Extra credits couldn't be used right now, so they aren't for sale until ${room.resumesOn}. ${room.state === "low" ? "This company has used most of its AI work for the month." : room.state === "used" ? "This company has used its AI work for the month." : "AI work is paused while Selestial checks something."} Nothing was charged, and credits you already have are kept.`;
}
