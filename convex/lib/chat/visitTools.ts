/**
 * Chat's tools for the schedule: booking, moving and cancelling a visit, its crew, and a client's recurring service. Each
 * is the screen's own function (screens.ts), as the member chatting. They text or email clients and cleaners, so each is
 * approved first: the preview runs the change and undoes it, so nobody approves something that would then be refused.
 */
import type { Doc, Id } from "../../_generated/dataModel";
import { atSiteClock } from "../commercial/facilities";
import { crewAffected } from "../dispatch/displaced";
import { jobAssignments } from "../dispatch/facts";
import { money, payFor } from "../dispatch/pay";
import { planMove } from "../dispatch/reschedule";
import { crewPayOf } from "../dispatch/policy";
import { forVisit } from "../dispatch/residential";
import { dispatchSettings } from "../dispatch/settings";
import { previewCancelled, previewMoved, type ClientNotice } from "../notices/visitChange";
import { loadPlan, previewPlanChange, type PlanView } from "../retention/planChanges";
import { PLAN_CHANGES, type PlanRef } from "../retention/schema";
import { controlOn } from "../recurring/controls";
import { isOwner } from "../roles";
import { clock } from "../time";
import { nameOf, when } from "./describe";
import { type Field, stableHash } from "./fields";
import { localInstant } from "./localDay";
import { choice, ID, rowOf, text } from "./recordTools";
import { attempt, perform, refused, rehearse, type ScreenArgs } from "./screens";
import { quoteInputField, toQuoteInput } from "./serviceTools";
import type { ChatTool, Outcome, ToolCtx } from "./tools";

const NO_AGENT_CHANGES = "The Owner switched off changes from agents in Recurring's settings. Say what you would change, and let a person make it there.";
const MINUTE = 60_000;
const SCHEDULE = { href: "/app/schedule", label: "Open the schedule" };
const TELL = choice("notify sends the client the company's notice. told: they already know. none: say nothing. Ask unless it's plain.", ["notify", "told", "none"]);
const START: Field = { type: "string", max: 16, description: "YYYY-MM-DDTHH:MM on the company's clock." };

const approve = (summary: string, lines: (string | null | false | undefined)[], bound: unknown): Outcome => ({ status: "needs_approval", preview: { summary, lines: lines.filter((line): line is string => Boolean(line)), bindsTo: stableHash(bound) } });

/** A time given as a date alone is not a start: chat's default hour is never booked for anyone. */
function startOf(ctx: ToolCtx, value: unknown): number {
  const given = String(value);
  if (!/[T ]\d{2}:\d{2}$/.test(given)) throw Object.assign(new Error("time"), { data: { message: "Ask what time it starts." } });
  return localInstant(given, ctx.company.timezone);
}

function clientWords(notice: ClientNotice, tell: string): string {
  if (tell === "told") return "The client isn't messaged: they already know.";
  if (tell === "none") return "The client isn't told.";
  return notice.ready && notice.message ? `The client gets this ${notice.channel === "email" ? "email" : "text"}: "${notice.message.body}"` : `The client isn't messaged: ${notice.words}`;
}

// ── Booking ──────────────────────────────────────────────────────────────────────────────────────

async function bookingArgs(ctx: ToolCtx, args: Record<string, unknown>): Promise<{ ok: true; args: ScreenArgs<"bookVisit">; customer: Doc<"customers">; property: Doc<"properties"> } | { ok: false; out: Outcome }> {
  const customer = await rowOf(ctx, "customers", args.customerId);
  if (!customer) return { ok: false, out: refused("No such client in this company. find_records finds one, and add_client adds one.") };
  const properties = (await ctx.db.query("properties").withIndex("by_company_customer", (q) => q.eq("companyId", ctx.company._id).eq("customerId", customer._id)).take(20)).filter((row) => row.status !== "archived");
  const property = args.propertyId ? await rowOf(ctx, "properties", args.propertyId) : properties.length === 1 ? properties[0] : null;
  if (!property) return { ok: false, out: refused(properties.length ? "Ask which property the visit is at." : `${customer.name} has no property on file. Ask for the address, then save_property adds it.`, { properties: properties.map((row) => ({ propertyId: row._id, name: row.label ?? row.address.line1 })) }) };
  const startsAt = startOf(ctx, args.startsAt);
  return {
    ok: true,
    customer,
    property,
    args: {
      customerId: customer._id,
      propertyId: property._id,
      serviceId: args.serviceKey as string,
      startsAt,
      endsAt: startsAt + (args.minutes as number) * MINUTE,
      ...(args.priceDollars !== undefined ? { priceCents: Math.round((args.priceDollars as number) * 100) } : args.quote ? { quoteInput: toQuoteInput(args.quote as Record<string, unknown>) as ScreenArgs<"bookVisit">["quoteInput"] } : {}),
      ...(args.crew !== undefined ? { requiredCrew: args.crew as number } : {}),
      ...(args.instructions ? { instructions: args.instructions as string } : {}),
    },
  };
}

// ── Crew ─────────────────────────────────────────────────────────────────────────────────────────

type CrewChange = { job: Doc<"jobs">; cleaner: Doc<"cleaners">; current: Doc<"assignments"> | null; payCents: number | null; payWords: string; respondBy: number };

async function crewChange(ctx: ToolCtx, args: Record<string, unknown>): Promise<CrewChange | Outcome> {
  const job = await rowOf(ctx, "jobs", args.jobId);
  const cleaner = await rowOf(ctx, "cleaners", args.cleanerId);
  if (!job || !cleaner) return refused("No such visit or cleaner in this company.");
  const assignments = await jobAssignments(ctx, job);
  const current = assignments.find((row) => row.cleanerId === cleaner._id && (row.status === "accepted" || row.status === "offered")) ?? null;
  const rules = await forVisit(ctx, ctx.company, job);
  const hasLead = assignments.some((row) => (row.status === "offered" || row.status === "accepted") && row.role === "lead");
  const pay = args.payDollars !== undefined ? { ok: true as const, payCents: Math.round((args.payDollars as number) * 100), basis: "the amount given" } : payFor(cleaner, job, { rule: crewPayOf(ctx.company), role: hasLead ? "support" : "lead" });
  const now = Date.now();
  // The whole answer window, or until the visit starts; a visit already under way is covered until it ends.
  const respondBy = Math.min(now + dispatchSettings(rules).offerWindowMinutes * MINUTE, job.startsAt > now ? job.startsAt : job.endsAt);
  return { job, cleaner, current, payCents: pay.ok ? pay.payCents : null, payWords: pay.ok ? (isOwner(ctx.role) ? `Pay: ${money(pay.payCents)} (${pay.basis}).` : "Pay: as the Owner set it.") : `${cleaner.name} ${pay.reason}. Give the pay for this visit as payDollars, or have the Owner set their pay.`, respondBy };
}

const CREW_STEP = { offer: "Offer the visit to", take_off: "Take off the visit", cannot_come: "Record that they can't come:" } as const;
type CrewStep = keyof typeof CREW_STEP;

async function crewStep(ctx: ToolCtx, args: Record<string, unknown>, change: CrewChange, go: typeof perform | typeof rehearse) {
  const step = args.change as CrewStep;
  if (step === "offer") return go(ctx, "assignments.offer", { jobId: change.job._id, cleanerId: change.cleaner._id, respondBy: change.respondBy, payCents: change.payCents!, ...(args.allowTightSchedule === true ? { allowTightSchedule: true } : {}) });
  const assignmentId = change.current!._id;
  if (step === "take_off") return go(ctx, "assignments.release", { assignmentId, reason: args.reason as string });
  return go(ctx, "dispatchOps.recordCannotAttend", { assignmentId, reason: args.reason as string });
}

/** What stops the change before it is tried, or null. */
function crewProblem(args: Record<string, unknown>, change: CrewChange): string | null {
  if (args.change === "offer") return change.current ? `${change.cleaner.name} ${change.current.status === "accepted" ? "is already on this visit" : "already has an open offer for it"}.` : change.payCents === null ? change.payWords : null;
  if (!change.current) return `${change.cleaner.name} isn't on this visit.`;
  if (args.change === "cannot_come" && change.current.status !== "accepted") return `${change.cleaner.name} hasn't accepted this visit, so there is no place to give up. take_off withdraws the offer.`;
  return args.reason ? null : "Say why, in a few words: it is kept with the visit.";
}

// ── Recurring service ────────────────────────────────────────────────────────────────────────────

async function planChange(ctx: ToolCtx, args: Record<string, unknown>) {
  const service = ctx.db.normalizeId("servicePlans", String(args.planId));
  const sales = service ? null : ctx.db.normalizeId("recurringPlans", String(args.planId));
  const ref: PlanRef | null = service ? { kind: "service", id: service } : sales ? { kind: "sales", id: sales } : null;
  const plan: PlanView | null = ref ? await loadPlan(ctx, ctx.company._id, ref) : null;
  if (!ref || !plan) return null;
  const job = args.jobId ? await rowOf(ctx, "jobs", args.jobId) : null;
  const input = { change: args.change as (typeof PLAN_CHANGES)[number], from: args.from as string | undefined, until: args.until as string | undefined, jobId: job?._id, cadence: args.cadence as string | undefined, preferred: args.preferred as string | undefined };
  return { ref, plan, input, preview: await previewPlanChange(ctx, ctx.company, plan, input, isOwner(ctx.role)) };
}

export const VISIT_TOOLS: ChatTool[] = [
  {
    name: "book_visit",
    label: "Booking the visit",
    description:
      "Book one visit for a client on file, once the person approves it. Needs the client, a published service's key, the start, how long it takes (quote_service gives the time) and a price: either the answers the service's price needs (quote), or an amount the person gave (priceDollars). Dispatch then finds the crew. For someone still being sold to, use Sales' own quote and booking.",
    kind: "write",
    minimumRole: "office",
    confirm: true,
    wholePreview: true,
    input: {
      type: "object",
      properties: {
        customerId: ID("The client's id."),
        propertyId: ID("The property's id. Leave out when they have only one.", true),
        serviceKey: { type: "string", max: 60, description: "The service's key from list_services." },
        startsAt: START,
        minutes: { type: "number", integer: true, min: 15, max: 1440, description: "How long the visit is booked for." },
        quote: { ...quoteInputField, optional: true } as Field,
        priceDollars: { type: "number", optional: true, min: 0, max: 1_000_000, description: "Only an amount the person gave." },
        crew: { type: "number", optional: true, integer: true, min: 1, max: 12, description: "Cleaners needed, when not the service's usual." },
        instructions: text("For the crew. Never an access code.", 2000),
      },
    },
    preview: (ctx, args) =>
      attempt(async () => {
        const input = await bookingArgs(ctx, args);
        if (!input.ok) return input.out;
        if (input.args.startsAt <= Date.now()) return refused("That time has already passed.");
        const tried = await rehearse(ctx, "bookVisit", input.args);
        if (!tried.ok) return refused(tried.why);
        const made = tried.result;
        const site = await atSiteClock(ctx, ctx.company, { propertyId: input.property._id, startsAt: made.startsAt });
        return approve(
          `Book ${made.service} for ${input.customer.name}, ${when(made.startsAt, ctx.company.timezone)}`,
          [
            `At ${input.property.label ?? input.property.address.line1}, ${when(made.startsAt, ctx.company.timezone)} to ${clock(made.endsAt, ctx.company.timezone)}${site.timezone !== ctx.company.timezone ? ` (${clock(made.startsAt, site.timezone)} at the property)` : ""}.`,
            made.priceCents === null ? "No price: this service couldn't be priced from what is known. Add its answers or an amount first if it should have one." : `Price: ${money(made.priceCents)}${args.priceDollars !== undefined ? ", as given" : ""}.`,
            `Crew: ${made.crew}. Dispatch offers it to eligible cleaners under its permission.`,
            "The client gets the company's usual booking messages, if they are on.",
            args.instructions ? `For the crew: ${String(args.instructions)}` : null,
          ],
          { args: input.args, price: made.priceCents, crew: made.crew },
        );
      }),
    run: (ctx, args) =>
      attempt(async () => {
        const input = await bookingArgs(ctx, args);
        if (!input.ok) return input.out;
        const made = await perform(ctx, "bookVisit", input.args);
        return { status: "done", summary: `Booked ${made.service} for ${input.customer.name} on ${when(made.startsAt, ctx.company.timezone)}`, data: { jobId: made.jobId, price: made.priceCents === null ? "not set" : money(made.priceCents), crewNeeded: made.crew, note: "No cleaner has accepted yet. inspect_visit_staffing shows who can take it." }, record: { kind: "job", id: made.jobId }, link: SCHEDULE };
      }),
  },
  {
    name: "move_visit",
    label: "Moving the visit",
    description: "Move one booked visit to another time, once the person approves it. It keeps its length unless minutes is given. Cleaners who can work the new time are asked again; the client is told as chosen. calendar_find_time finds times that fit.",
    kind: "write",
    minimumRole: "office",
    confirm: true,
    wholePreview: true,
    input: { type: "object", properties: { jobId: ID("The visit's id."), startsAt: START, minutes: { type: "number", optional: true, integer: true, min: 15, max: 1440 }, tellClient: TELL, reason: text("Why it moves, for the record.", 500) } },
    preview: (ctx, args) =>
      attempt(async () => {
        const job = await rowOf(ctx, "jobs", args.jobId);
        if (!job) return refused("No such visit in this company.");
        const startsAt = startOf(ctx, args.startsAt);
        const endsAt = startsAt + (args.minutes !== undefined ? (args.minutes as number) * MINUTE : job.endsAt - job.startsAt);
        const { plan } = await planMove(ctx, ctx.company, job, { startsAt, endsAt });
        const tried = await rehearse(ctx, "calendarMoves.moveVisit", { jobId: job._id, startsAt, endsAt, version: plan.version, notifyCustomer: args.tellClient === "notify", client: args.tellClient as "notify", quiet: [], reason: args.reason as string | undefined });
        if (!tried.ok) return refused(tried.why);
        const notice = await previewMoved(ctx, ctx.company, job, startsAt, { kind: "member", memberId: ctx.member._id });
        const tz = ctx.company.timezone;
        return approve(
          `Move ${await nameOf(ctx, job.customerId)}'s ${job.serviceType} to ${when(startsAt, tz)}`,
          [
            `From ${when(job.startsAt, tz)} to ${when(startsAt, tz)}, until ${clock(endsAt, tz)}.`,
            clientWords(notice, args.tellClient as string),
            ...plan.crew.map((row) => (row.outcome === "asked_again" ? `${row.name} is texted to confirm the new time.` : `${row.name} can't work it (${row.reason}). They are texted, and their place opens again.`)),
            ...plan.offersWithdrawn.map((row) => `${row.name}'s open offer is withdrawn, and they are texted.`),
          ],
          { job: job._id, version: plan.version, startsAt, endsAt, tell: args.tellClient, crew: plan.crew.map((row) => [row.assignmentId, row.outcome]), words: args.tellClient === "notify" ? (notice.message?.body ?? notice.words) : null },
        );
      }),
    run: (ctx, args) =>
      attempt(async () => {
        const job = await rowOf(ctx, "jobs", args.jobId);
        if (!job) return refused("No such visit in this company.");
        const startsAt = startOf(ctx, args.startsAt);
        const endsAt = startsAt + (args.minutes !== undefined ? (args.minutes as number) * MINUTE : job.endsAt - job.startsAt);
        const { plan } = await planMove(ctx, ctx.company, job, { startsAt, endsAt });
        const moved = await perform(ctx, "calendarMoves.moveVisit", { jobId: job._id, startsAt, endsAt, version: plan.version, notifyCustomer: args.tellClient === "notify", client: args.tellClient as "notify", quiet: [], reason: args.reason as string | undefined });
        return { status: "done", summary: `Moved the visit to ${when(startsAt, ctx.company.timezone)}`, data: { jobId: job._id, cleanersAskedAgain: moved.askedAgain, placesOpenAgain: moved.placesReopened, client: moved.customerNotice }, record: { kind: "job", id: job._id }, link: SCHEDULE };
      }),
  },
  {
    name: "cancel_visit",
    label: "Cancelling the visit",
    description: "Cancel one booked visit, once the person approves it. Its cleaners are told and the client is told as chosen. It refunds nothing and changes no invoice: for a client's recurring service, change_recurring_plan skips a visit, pauses or ends it.",
    kind: "write",
    minimumRole: "office",
    confirm: true,
    wholePreview: true,
    input: { type: "object", properties: { jobId: ID("The visit's id."), reason: { type: "string", max: 500, description: "Why, for the record." }, tellClient: TELL } },
    preview: (ctx, args) =>
      attempt(async () => {
        const job = await rowOf(ctx, "jobs", args.jobId);
        if (!job) return refused("No such visit in this company.");
        const tried = await rehearse(ctx, "jobs.cancel", { jobId: job._id, reason: args.reason as string, client: args.tellClient as "notify", expectedStartsAt: job.startsAt });
        if (!tried.ok) return refused(tried.why);
        const notice = await previewCancelled(ctx, ctx.company, job, { kind: "member", memberId: ctx.member._id });
        const crew = await crewAffected(ctx, ctx.company, [job]);
        return approve(
          `Cancel ${await nameOf(ctx, job.customerId)}'s ${job.serviceType} on ${when(job.startsAt, ctx.company.timezone)}`,
          [`Reason kept with it: ${String(args.reason)}`, clientWords(notice, args.tellClient as string), crew.length ? `${crew.length} cleaner${crew.length === 1 ? " is" : "s are"} taken off and told.` : "No cleaner is on it.", "Any invoice stays as it is."],
          { job: job._id, startsAt: job.startsAt, status: job.status, reason: args.reason, tell: args.tellClient, crew: crew.length, words: args.tellClient === "notify" ? (notice.message?.body ?? notice.words) : null },
        );
      }),
    run: (ctx, args) =>
      attempt(async () => {
        const job = await rowOf(ctx, "jobs", args.jobId);
        if (!job) return refused("No such visit in this company.");
        const done = await perform(ctx, "jobs.cancel", { jobId: job._id, reason: args.reason as string, client: args.tellClient as "notify", expectedStartsAt: job.startsAt });
        return { status: "done", summary: `Cancelled the visit on ${when(job.startsAt, ctx.company.timezone)}`, data: { jobId: job._id, client: done.customerNotice, cleanersTold: done.crewTold }, record: { kind: "job", id: job._id }, link: SCHEDULE };
      }),
  },
  {
    name: "change_visit_crew",
    label: "Changing the crew",
    description:
      "Change who is on a visit, once the person approves it: offer it to a named cleaner (they are texted and accept or decline), take a cleaner off (or withdraw their open offer), or record that a cleaner said they can't come, which starts finding cover. This is the person's own step on the schedule, so it works while Dispatch is paused or handling cover itself. inspect_visit_staffing says who is eligible.",
    kind: "write",
    minimumRole: "office",
    confirm: true,
    wholePreview: true,
    input: {
      type: "object",
      properties: {
        jobId: ID("The visit's id."),
        cleanerId: ID("The cleaner's id."),
        change: choice("What to do.", ["offer", "take_off", "cannot_come"]),
        reason: text("Why. Required to take someone off or record that they can't come.", 500),
        payDollars: { type: "number", optional: true, min: 0, max: 100_000, description: "Pay for this visit, only when the person gave it. Left out, it is worked out from the pay on record." },
        allowTightSchedule: { type: "boolean", optional: true, description: "Only when the person says to set aside the time between that cleaner's visits." },
      },
    },
    preview: (ctx, args) =>
      attempt(async () => {
        const change = await crewChange(ctx, args);
        if ("status" in change) return change;
        const problem = crewProblem(args, change);
        if (problem) return refused(problem);
        const tried = await crewStep(ctx, args, change, rehearse);
        if (typeof tried === "object" && tried && "ok" in tried && tried.ok === false) return refused((tried as unknown as { why: string }).why);
        const { job, cleaner, current } = change;
        const step = args.change as CrewStep;
        return approve(
          `${CREW_STEP[step]} ${cleaner.name}`,
          [
            `${job.serviceType} for ${await nameOf(ctx, job.customerId)}, ${when(job.startsAt, ctx.company.timezone)}.`,
            step === "offer" ? `${cleaner.name} is texted the offer now and can answer until ${when(change.respondBy, ctx.company.timezone)}.` : step === "take_off" ? `${cleaner.name} is told, and the place is offered to someone else.` : "Their place opens and cover is looked for at once.",
            step === "offer" && change.payWords,
            args.allowTightSchedule === true && step === "offer" ? "The time usually kept between their visits is set aside." : null,
            step !== "offer" && `Kept with it: ${String(args.reason)}`,
          ],
          { job: job._id, startsAt: job.startsAt, status: job.status, cleaner: cleaner._id, change: step, pay: change.payCents, current: current ? [current._id, current.status] : null, reason: args.reason ?? null, tight: args.allowTightSchedule ?? null },
        );
      }),
    run: (ctx, args) =>
      attempt(async () => {
        const change = await crewChange(ctx, args);
        if ("status" in change) return change;
        const problem = crewProblem(args, change);
        if (problem) return refused(problem);
        await crewStep(ctx, args, change, perform);
        const words = { offer: `Offered the visit to ${change.cleaner.name}`, take_off: `Took ${change.cleaner.name} off the visit`, cannot_come: `Recorded that ${change.cleaner.name} can't come` }[args.change as CrewStep];
        return { status: "done", summary: words, data: { jobId: change.job._id, cleanerId: change.cleaner._id, ...(args.change === "offer" ? { note: "Offered, not accepted: they answer by text." } : {}) }, record: { kind: "job", id: change.job._id }, link: SCHEDULE };
      }),
  },
  {
    name: "change_recurring_plan",
    label: "Changing the recurring service",
    description:
      "Change a client's recurring service, once the person approves what it does to the booked visits: skip a visit, pause or resume the service, pause billing, change how often, or end it. planId comes from get_record on the client. Some changes are then finished by a person, and the result says so.",
    kind: "write",
    minimumRole: "manager",
    confirm: true,
    wholePreview: true,
    input: {
      type: "object",
      properties: {
        planId: ID("The plan's id."),
        change: choice("What to change. To move one visit's time, use move_visit.", PLAN_CHANGES.filter((change) => change !== "reschedule_visit")),
        jobId: ID("For skip_visit: which visit. The next one when left out.", true),
        from: text("First day it applies, YYYY-MM-DD.", 10),
        until: text("The day service starts again, YYYY-MM-DD.", 10),
        cadence: text("For change_cadence: how often, in words.", 80),
        preferred: text("Days or times they prefer.", 200),
        reason: text("Why, in their words.", 500),
      },
    },
    preview: (ctx, args) =>
      attempt(async () => {
        if (!(await controlOn(ctx, ctx.company._id, "agent_actions"))) return refused(NO_AGENT_CHANGES);
        const change = await planChange(ctx, args);
        if (!change) return refused("No such plan in this company. get_record on the client lists its plans.");
        if (change.preview.blocked) return refused(change.preview.blocked);
        return approve(`${change.preview.title} for ${await nameOf(ctx, change.plan.customerId)}`, [change.preview.from && `From ${change.preview.from}${change.preview.until ? ` until ${change.preview.until}` : ""}.`, ...change.preview.consequences.map((row) => row.text), change.preview.needsPerson && "A person finishes this one: it is recorded and waits for them."], { plan: change.ref, input: change.input, state: change.plan.state, shown: [...change.preview.shown].map(String).sort(), lines: change.preview.consequences.map((row) => row.text) });
      }),
    run: (ctx, args) =>
      attempt(async () => {
        // Read again here: it may have been switched off between the question and the yes.
        if (!(await controlOn(ctx, ctx.company._id, "agent_actions"))) return refused(NO_AGENT_CHANGES);
        const change = await planChange(ctx, args);
        if (!change) return refused("No such plan in this company.");
        const done = await perform(ctx, "retentionAgent.requestChange", { plan: change.ref, ...change.input, shown: change.preview.shown as Id<"jobs">[], reason: args.reason as string | undefined });
        if (done.status === "refused" || done.status === "stale") return refused(done.words);
        return { status: done.status === "with_person" ? "proposed" : "done", summary: done.words, data: { state: done.status, caseId: done.caseId }, link: { href: `/app/clients/${change.plan.customerId}`, label: "Open the client" } };
      }),
  },
];
