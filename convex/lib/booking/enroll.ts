/**
 * Turning a paid booking into a running plan, once (docs/booking/00-architecture.md, section 14). It writes the same
 * `servicePlans` row a manager's form does, in the same transaction as the first visit, from the quote and the words the
 * customer agreed to: nothing here is chosen by the browser, and no manager's function is called for it.
 *
 * The first visit is on the plan, with its day of the series, before the plan books ahead. The scheduler skips a day that
 * already has a visit, so the first one is never made twice.
 */
import { internal } from "../../_generated/api";
import type { Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx } from "../../_generated/server";
import { localParts } from "../availability";
import { refreshClient } from "../clients/directory";
import { recordEvent } from "../events";
import type { Schedule } from "../services/spec";
import { openTask } from "../taskState";
import { funnel } from "./funnel";
import { dayOfMonth, firstRenewal } from "./repeat";
import { autopayOffer, type Loaded } from "./session";

const SYSTEM = { kind: "system" } as const;

export async function startPlan(
  ctx: MutationCtx,
  session: Doc<"bookingSessions">,
  L: Loaded,
  input: { customerId: Id<"customers">; propertyId: Id<"properties">; notes: string },
): Promise<Id<"servicePlans">> {
  if (session.planId) return session.planId;
  const quote = session.quote!;
  const plan = quote.plan!;
  const time = session.schedule!;
  const now = Date.now();
  const minute = localParts(time.startsAt, L.company.timezone).minute;
  const agreed = await autopayOffer(ctx, L, quote, time.date);
  const card = plan.collect === "card" ? await authorizationOf(ctx, session) : null;
  // They agreed to a saved card and paid, but Stripe kept none: the plan they bought still runs, paid by link.
  const collect = plan.collect === "card" && card?.status === "active" ? "card" : "link";
  const renewal = firstRenewal(plan, time.date);
  const firstDiffers = !plan.firstKey && plan.kind === "per_visit" && (quote.totalCents !== plan.laterCents || quote.elapsedMinutes !== plan.elapsedMinutes);
  const planId = await ctx.db.insert("servicePlans", {
    companyId: session.companyId,
    customerId: input.customerId,
    propertyId: input.propertyId,
    serviceId: plan.serviceId,
    kind: "recurring",
    state: "active",
    cadence: plan.schedule as Schedule,
    startsOn: time.date,
    startTime: `${String(Math.floor(minute / 60)).padStart(2, "0")}:${String(minute % 60).padStart(2, "0")}`,
    durationMinutes: Math.max(15, plan.elapsedMinutes),
    arrivalWindowMinutes: plan.windowMinutes,
    crewSize: plan.crew,
    quoteInput: plan.input,
    priceCents: plan.visitCents,
    // Only a first visit of the same service: a cancelled deep clean isn't made again by the plan.
    firstVisit: firstDiffers ? { priceCents: quote.totalCents, durationMinutes: Math.max(15, quote.elapsedMinutes), note: "" } : null,
    scopeNote: input.notes.slice(0, 1000),
    preferredCleanerIds: [],
    billing: {
      kind: plan.kind,
      cents: plan.laterCents,
      collect,
      ...(renewal ? { nextOn: renewal, anchorDay: dayOfMonth(time.date) } : {}),
      ...(agreed ? { words: agreed.words } : {}),
      agreedAt: session.autopay?.at ?? now,
      sessionId: session._id,
    },
    skipped: [],
    revision: 1,
    createdBy: SYSTEM,
    createdAt: now,
    updatedAt: now,
  });
  if (card) await ctx.db.patch(card._id, { scope: { kind: "plan", sessionId: session._id, planId }, updatedAt: now });
  await ctx.db.patch(session._id, { planId, updatedAt: now });
  await recordEvent(ctx, { companyId: session.companyId, type: "plan.started", actor: SYSTEM, subject: { table: "customers", id: input.customerId }, data: { source: "booking", billing: plan.kind } });
  if (!session.test) await funnel(ctx, session, "plan_activated", { amountCents: plan.laterCents });
  if (plan.collect === "card" && collect === "link") {
    await openTask(ctx, {
      companyId: session.companyId,
      agent: "sales",
      title: "A new plan has no saved card",
      nextAction: "The customer paid and their plan is running, but Stripe didn't keep the card. Each later amount is invoiced and paid by link. Tell the customer, or agree another way to pay.",
      dueAt: now + 24 * 60 * 60_000,
      completionCondition: "The customer knows how later amounts are paid.",
      about: { table: "customers", id: input.customerId },
      key: `plan-card:${planId}`,
      actor: SYSTEM,
    });
  }
  // Its next visits, in a step of its own: a day that can't be booked never undoes a booking that was paid for.
  await ctx.scheduler.runAfter(0, internal.servicePlans.bookPlan, { planId });
  await refreshClient(ctx, input.customerId);
  return planId;
}

async function authorizationOf(ctx: MutationCtx, session: Doc<"bookingSessions">): Promise<Doc<"paymentAuthorizations"> | null> {
  const rows = await ctx.db
    .query("paymentAuthorizations")
    .withIndex("by_company_session", (q) => q.eq("companyId", session.companyId).eq("scope.sessionId", session._id))
    .take(20);
  return rows.find((row) => row.scope.kind === "plan" && row.status === "active") ?? null;
}
