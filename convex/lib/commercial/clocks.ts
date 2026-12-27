/**
 * Each client request's clock against its contract. Care's request stays the record of the work; this only times it.
 *
 * A clock starts only where a contract has a commitment recorded, copies nothing it can read, and never changes a request.
 * The same change reported twice changes nothing.
 */
import type { Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx } from "../../_generated/server";
import type { Actor } from "../events";
import { OPEN_STATUSES } from "../clientCare/requestStatus";
import { todayIn } from "../sales/plans";
import { liveTaskByKey, openTask, setTaskState } from "../taskState";
import { commercialVerdict } from "./access";
import { standing, type Standing } from "./commitments";
import { facilityOf } from "./facilities";
import { siteServices } from "./feeDrafts";

type Clock = Doc<"commitmentClocks">;
type Request = Doc<"careRequests">;
const SYSTEM: Actor = { kind: "system" };
const MINUTE = 60_000;
const taskKey = (clock: Pick<Clock, "_id">) => `commitment:${clock._id}`;

export const clockOf = (ctx: MutationCtx, requestId: Id<"careRequests">): Promise<Clock | null> =>
  ctx.db
    .query("commitmentClocks")
    .withIndex("by_request", (q) => q.eq("requestId", requestId))
    .unique();

/** The commitment a new request at a site falls under: its contract's, while that site has service. */
async function commitmentFor(ctx: MutationCtx, request: Request): Promise<Doc<"serviceCommitments"> | null> {
  if (!request.propertyId) return null;
  const contracts = await ctx.db
    .query("serviceContracts")
    .withIndex("by_company_customer", (q) => q.eq("companyId", request.companyId).eq("customerId", request.customerId))
    .take(50);
  for (const contract of contracts) {
    const latest = await ctx.db
      .query("serviceCommitments")
      .withIndex("by_company_contract", (q) => q.eq("companyId", request.companyId).eq("contractId", contract._id))
      .order("desc")
      .first();
    // What came before the times were recorded isn't judged by them.
    if (!latest || latest.endedAt !== undefined || latest.createdAt > request.createdAt) continue;
    const today = todayIn(contract.timezone);
    if ((await siteServices(ctx, contract)).some((site) => site.propertyId === request.propertyId && site.service.from <= today && (site.service.to === null || today <= site.service.to))) return latest;
  }
  return null;
}

/** Follows a request that was opened or moved. Called by lib/clientCare/requests.ts after every change. */
export async function followRequest(ctx: MutationCtx, request: Request, why?: string): Promise<void> {
  const open = OPEN_STATUSES.includes(request.status);
  let clock = await clockOf(ctx, request._id);
  const started = !clock;
  const now = Date.now();
  if (!clock) {
    if (!open) return;
    const commitment = await commitmentFor(ctx, request);
    const company = commitment ? await ctx.db.get(request.companyId) : null;
    if (!commitment || !company || !(await commercialVerdict(ctx, company, "commercial_commitments")).ok) return;
    const id = await ctx.db.insert("commitmentClocks", {
      companyId: request.companyId,
      contractId: commitment.contractId,
      commitmentId: commitment._id,
      requestId: request._id,
      propertyId: request.propertyId!,
      urgent: request.urgency === "urgent",
      openedAt: request.createdAt,
      pauses: [],
      closed: false,
      told: [],
      log: [{ at: request.createdAt, text: "The client's request came in" }],
      updatedAt: now,
    });
    clock = (await ctx.db.get(id))!;
  }
  const commitment = (await ctx.db.get(clock.commitmentId))!;
  // What was already late is kept before anything below can move a deadline.
  clock = await settleLate(ctx, clock, commitment, now);
  const pauses = clock.pauses.map((row) => ({ ...row }));
  const log = [...clock.log];
  const say = (text: string) => log.push({ at: now, text });
  const patch: Partial<Clock> = {};
  const urgent = request.urgency === "urgent";
  if (urgent !== clock.urgent) {
    patch.urgent = urgent;
    say(urgent ? "Marked urgent: the urgent times apply" : "No longer urgent: the usual times apply");
  }
  const waiting = pauses.find((row) => row.why === "client" && row.to === undefined);
  const wait = request.status === "waiting_customer" && commitment.pauseForClient;
  if (wait && !waiting) {
    pauses.push({ from: now, why: "client" });
    say("Waiting for the client: the clock stopped");
  } else if (!wait && waiting) {
    waiting.to = now;
    say("No longer waiting for the client: the clock is running");
  }
  if (!open && !clock.closed) {
    patch.closed = true;
    if (request.status === "resolved") {
      patch.resolvedAt = now;
      // Settling it with the client is also an answer to them.
      if (clock.respondedAt === undefined) patch.respondedAt = now;
      pauses.push({ from: now, why: "resolved" });
      say("Resolved");
    } else say("Closed without action");
  } else if (open && clock.closed) {
    patch.closed = false;
    patch.resolvedAt = undefined;
    const rest = pauses.find((row) => row.why === "resolved" && row.to === undefined);
    if (rest) rest.to = now;
    patch.told = clock.told.filter((row) => !row.startsWith("resolve"));
    say(`Reopened${why ? `: ${why}` : ""}. The time it was resolved doesn't count`);
  }
  // A new clock always needs its first look set, though nothing has happened on it yet.
  if (log.length === clock.log.length && !started) return;
  await ctx.db.patch(clock._id, { ...patch, pauses, log: log.slice(-80), updatedAt: now });
  await lookAgain(ctx, (await ctx.db.get(clock._id))!, commitment, now);
}

/** The client was answered: a message went, or a person spoke to them. Only the first answer counts. */
export async function noteResponse(ctx: MutationCtx, requestId: Id<"careRequests">, answer: { at: number; words: string; automatic: boolean }): Promise<boolean> {
  const found = await clockOf(ctx, requestId);
  if (!found || found.respondedAt !== undefined) return false;
  const commitment = (await ctx.db.get(found.commitmentId))!;
  if (answer.automatic && !commitment.automaticCounts) return false;
  const now = Date.now();
  const at = Math.max(found.openedAt, Math.min(answer.at, now));
  // Judged by when they were answered, which can be earlier than when it was written down.
  const clock = await settleLate(ctx, found, commitment, at);
  await ctx.db.patch(clock._id, { respondedAt: at, log: [...clock.log, { at, text: answer.words.slice(0, 300) }].slice(-80), updatedAt: now });
  await lookAgain(ctx, (await ctx.db.get(clock._id))!, commitment, now);
  return true;
}

async function settleLate(ctx: MutationCtx, clock: Clock, commitment: Doc<"serviceCommitments">, now: number): Promise<Clock> {
  const at = standing(clock, commitment, now);
  const patch: Partial<Clock> = {};
  const log = [...clock.log];
  const missed = (which: Standing) => which.state === "missed" || which.state === "late";
  if (missed(at.respond) && !clock.respondLate) {
    patch.respondLate = true;
    log.push({ at: at.respond.due ?? now, text: "The time to respond passed" });
  }
  if (missed(at.resolve) && !clock.resolveLate) {
    patch.resolveLate = true;
    log.push({ at: at.resolve.due ?? now, text: "The time to resolve passed" });
  }
  if (!Object.keys(patch).length) return clock;
  await ctx.db.patch(clock._id, { ...patch, log: log.slice(-80), updatedAt: now });
  return (await ctx.db.get(clock._id))!;
}

const NEXT = { respond: "Answer the client", resolve: "Settle the request" } as const;

/** Tells the company once before each deadline and once after it, as one task, and sets when to look next. */
export async function lookAgain(ctx: MutationCtx, found: Clock, commitment: Doc<"serviceCommitments">, now: number): Promise<void> {
  const clock = await settleLate(ctx, found, commitment, now);
  const at = standing(clock, commitment, now);
  const times: number[] = [];
  const told = [...clock.told];
  let news: { which: "respond" | "resolve"; late: boolean; due: number } | null = null;
  for (const which of ["respond", "resolve"] as const) {
    const { due, state } = at[which];
    if (state === "missed") {
      if (!told.includes(`${which}:late`)) {
        told.push(`${which}:warn`, `${which}:late`);
        news = { which, late: true, due: due ?? now };
      }
    } else if (state === "running" && due !== null) {
      const warn = due - commitment.warnMinutes * MINUTE;
      if (warn > now) times.push(warn);
      else if (!told.includes(`${which}:warn`)) {
        told.push(`${which}:warn`);
        news ??= { which, late: false, due };
      }
      times.push(due + 1);
    }
  }
  await ctx.db.patch(clock._id, { told: [...new Set(told)], nextCheckAt: times.length ? Math.min(...times) : undefined });
  const live = await liveTaskByKey(ctx, clock.companyId, taskKey(clock));
  const waiting = (["respond", "resolve"] as const).some((which) => at[which].state === "missed" || (at[which].state === "running" && told.includes(`${which}:warn`)));
  if (!waiting) {
    if (live) await setTaskState(ctx, live, "done", { outcome: clock.closed ? "The request is closed." : "The client was answered." }, SYSTEM);
    return;
  }
  if (!news) return;
  const request = await ctx.db.get(clock.requestId);
  const property = await ctx.db.get(clock.propertyId);
  const customer = request ? await ctx.db.get(request.customerId) : null;
  const facility = property ? await facilityOf(ctx, clock.companyId, property._id) : null;
  const person = facility?.supervisorId ? await ctx.db.get(facility.supervisorId) : null;
  const when = new Date(news.due).toLocaleString("en-US", { timeZone: commitment.timezone, weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
  const next = `${person?.status === "active" ? `${person.name} answers for this building. ` : ""}${NEXT[news.which]} in Care, then record it there. The contract promises it by ${when}.`;
  if (live) {
    await setTaskState(ctx, live, "open", { nextAction: next, dueAt: Math.max(news.due, now) }, SYSTEM, { sameStatus: true });
    return;
  }
  await openTask(ctx, {
    companyId: clock.companyId,
    agent: "customer-care",
    title: `${news.late ? "Overdue" : "Due soon"} for ${customer?.name ?? "a client"}: ${news.which === "respond" ? "first response" : "resolution"}`.slice(0, 200),
    nextAction: next,
    dueAt: Math.max(news.due, now),
    completionCondition: news.which === "respond" ? "The client was answered, and it is recorded." : "The request is resolved, and it is recorded.",
    about: { table: "careRequests", id: clock.requestId },
    key: taskKey(clock),
    actor: SYSTEM,
  });
}
