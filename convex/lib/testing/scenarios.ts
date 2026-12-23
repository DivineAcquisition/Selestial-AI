/**
 * The Testing Center's sandbox checks. Each runs the product's own handlers on made-up records inside one transaction
 * that is always undone (convex/testingCenter.ts), so nothing it makes is ever counted, charged, sent or seen, and a
 * mutation can't reach a provider at all: the stages past that point say so instead of passing.
 */
import { internal } from "../../_generated/api";
import type { Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx } from "../../_generated/server";
import { enqueueAgentRun } from "../../agents/runtime/runs";
import { eventsOnByDefault } from "../../agents/runtime/settings";
import { MODEL_BREAKER, modelReady, whoWorks } from "../../agents/runtime/takeover";
import { mayRun } from "../../intelligence/router";
import { authorityFor } from "../authority";
import { addSuppression } from "../compliance/permissions";
import type { CalEvent } from "../demo/booking";
import { heldTooLong, HELD_MS } from "../messaging/heldAge";
import { checkSend } from "../messaging/policy";
import { BREAKER_THRESHOLD, noteOutcome } from "../providerBreaker";
import { STAGES, type StageKey } from "./schema";

export type Stage = { key: StageKey; state: "passed" | "failed" | "not_applicable" | "not_reached"; detail: string };
/** A check that can't run here (no model set, say): blocked, which is neither a pass nor a fault in the product. */
export class CannotRun extends Error {}
class StageFailed extends Error {}

/** Records stages in order. A stage that isn't as expected ends the check there; the rest read "not reached". */
export class Trace {
  readonly stages: Stage[] = [];
  expect(key: StageKey, ok: boolean, detail: string, otherwise: string): void {
    this.stages.push({ key, state: ok ? "passed" : "failed", detail: ok ? detail : otherwise });
    if (!ok) throw new StageFailed(otherwise);
  }
  skip(key: StageKey, detail: string): void {
    this.stages.push({ key, state: "not_applicable", detail });
  }
  finished(): Stage[] {
    return STAGES.map((key) => {
      const mine = this.stages.filter((stage) => stage.key === key);
      return mine.find((stage) => stage.state === "failed") ?? mine.at(-1) ?? { key, state: "not_reached" as const, detail: "The check ended before this." };
    });
  }
}

export type Scenario = { key: string; label: string; proves: string; covers: string[]; run: (ctx: MutationCtx, trace: Trace) => Promise<void> };

const NOT_SENT = "Nothing leaves this check: it runs where no provider can be reached.";
const HOUR = 3_600_000;

async function madeUpCompany(ctx: MutationCtx, name: string): Promise<Doc<"companies">> {
  const id = await ctx.db.insert("companies", { name: `Testing Center ${name}`, timezone: "America/Chicago", pausedAgents: [], createdBy: "testing-center", createdAt: Date.now(), plan: "expand" });
  return (await ctx.db.get(id))!;
}

const dispatchEvent = (ctx: MutationCtx, companyId: Id<"companies">, event: string, record: string) =>
  enqueueAgentRun(ctx, { companyId, agent: "dispatch", trigger: { kind: "event", name: "job.created" }, entityKey: `jobs:${record}`, dedupKey: `event:${event}`, goal: "Testing Center: a visit was booked." });

function booking(uid: string, extra: Partial<CalEvent> = {}): CalEvent {
  const start = Date.now() + 72 * HOUR;
  return { key: `BOOKING_CREATED:${uid}`, trigger: "created", uid, rescheduleUid: null, title: "Testing Center", startTime: start, endTime: start + HOUR / 2, timeZone: "America/Chicago", hostName: null, location: null, meetingUrl: null, attendeeName: "Testing Center", attendeeEmail: "testing-center@example.com", focus: null, occurredAt: Date.now(), eventTypeId: null, organizer: { id: null, username: null, email: null }, otherAttendees: 0, answers: null as never, utm: { utm_source: "testing-center", utm_campaign: "check" }, ...extra };
}

export const SCENARIOS: readonly Scenario[] = [
  {
    key: "cal_booking",
    label: "Cal.com booking to one prospect",
    proves: "A booking, delivered twice and then moved, is one prospect with one current call and its first campaign.",
    covers: ["funnel.cal"],
    run: async (ctx, trace) => {
      const first = booking("testing-center-1");
      const moved = booking("testing-center-2", { key: "BOOKING_RESCHEDULED:testing-center-2", trigger: "rescheduled", rescheduleUid: "testing-center-1" });
      for (const event of [first, first, moved, moved]) await ctx.runMutation(internal.demoBookings.webhookReceived, { event });
      trace.expect("trigger", true, "Four signed-shape deliveries were applied, two of them repeats.", "");
      const people = await ctx.db.query("prospects").withIndex("by_email", (q) => q.eq("email", "testing-center@example.com")).collect();
      trace.expect("eligibility", people.length > 0, "The booking counts as a sales call.", "The booking made no prospect. Check DEMO_CAL_EVENT_TYPE_IDS and DEMO_CAL_ORGANIZERS.");
      trace.skip("approval", "A booking needs no approval.");
      trace.expect("attempt", people.length === 1, "One prospect.", `${people.length} prospects for one person.`);
      const calls = await ctx.db.query("prospectAppointments").withIndex("by_prospect", (q) => q.eq("prospectId", people[0]._id)).collect();
      const live = calls.filter((row) => row.status === "scheduled");
      trace.skip("provider", NOT_SENT);
      trace.skip("delivery", "Cal.com sends the confirmation itself.");
      trace.expect("outcome", live.length === 1 && live[0].providerAppointmentId === "testing-center-2" && people[0].first?.campaign === "check", "One current call, the moved one, and the first campaign kept.", "The moved call isn't the one current call, or the campaign was lost.");
      trace.skip("charge", "Nothing is charged for a booking.");
      trace.expect("dashboard", people[0].stage === "call_rescheduled" && people[0].opportunityStatus === "open", "The pipeline shows it as a moved call, open.", `The pipeline shows ${people[0].stage}.`);
    },
  },
  {
    key: "event_once",
    label: "One event, one agent run",
    proves: "The same event never starts a second run, and a new event about the same record joins the run already working on it.",
    covers: ["dispatch.request_acceptance", "dispatch.run_backup_coverage"],
    run: async (ctx, trace) => {
      const company = await madeUpCompany(ctx, "A");
      if (!(await modelReady(ctx))) throw new CannotRun("No AI model can answer the agents here, so the built-in workflows have the work.");
      if (!eventsOnByDefault()) throw new CannotRun("Agents don't take events by default here (AGENT_EVENTS_DEFAULT is off), so the built-in workflows have the work.");
      const may = await mayRun(ctx, company._id, "dispatch");
      if (!may.ok) throw new CannotRun("Billing is connected here, so a made-up company with no plan can't start agent work.");
      const first = await dispatchEvent(ctx, company._id, "tc-1", "tc-visit");
      trace.expect("trigger", first !== null, "The event reached the agent.", "The event started no run.");
      trace.expect("eligibility", (await whoWorks(ctx, company, "dispatch")) === "runtime", "The agent has this work, not the workflow.", "Both the agent and the workflow could take this.");
      trace.skip("approval", "Approvals are asked inside the run, at the Owner's level.");
      const again = await dispatchEvent(ctx, company._id, "tc-1", "tc-visit");
      const joined = await dispatchEvent(ctx, company._id, "tc-2", "tc-visit");
      const runs = await ctx.db.query("agentRuns").withIndex("by_company_created", (q) => q.eq("companyId", company._id)).collect();
      trace.expect("attempt", again?.outcome === "duplicate" && joined?.outcome === "merged" && runs.length === 1, "The repeat was ignored and the second event joined the same run.", `${runs.length} runs for one record.`);
      trace.skip("provider", NOT_SENT);
      trace.skip("delivery", NOT_SENT);
      trace.expect("outcome", runs[0].status === "queued" && runs[0].dueAt !== undefined, "The run is queued, with the time it is due.", "The run isn't queued.");
      trace.skip("charge", "Credit is held when a run starts working, and charged only if it finishes.");
      trace.expect("dashboard", (runs[0].inbox ?? []).length === 1, "The second event waits in the run.", "The second event was lost.");
    },
  },
  {
    key: "model_down",
    label: "AI model down: the workflow keeps the work",
    proves: "While the model fails for run after run, new work stays with the built-in workflow and no run is started.",
    covers: ["dispatch.request_acceptance"],
    run: async (ctx, trace) => {
      const company = await madeUpCompany(ctx, "B");
      for (let i = 0; i < BREAKER_THRESHOLD; i += 1) await noteOutcome(ctx, MODEL_BREAKER, { ok: false, retryable: true, problem: "Testing Center" }, Date.now());
      trace.expect("trigger", !(await modelReady(ctx)), "Failures in a row are noticed.", "The model still counts as answering after failures in a row.");
      trace.expect("eligibility", (await whoWorks(ctx, company, "dispatch")) === "workflow", "The workflow has the work.", "The agent still claims the work.");
      trace.skip("approval", "Nothing was proposed.");
      trace.expect("attempt", (await dispatchEvent(ctx, company._id, "tc-3", "tc-visit")) === null, "No run was started.", "A run was started that no model can answer.");
      trace.skip("provider", NOT_SENT);
      trace.skip("delivery", NOT_SENT);
      const level = await authorityFor(ctx, company._id, "dispatch.request_acceptance");
      trace.expect("outcome", level.kind !== "paused", "The workflow may act.", "The workflow is standing down for an agent that can't work.");
      trace.skip("charge", "Nothing ran, so nothing is charged.");
      trace.skip("dashboard", "The outage shows as an incident while it lasts.");
    },
  },
  {
    key: "stop_all",
    label: "Stop all agents",
    proves: "The Owner's stop holds the agent and the workflow alike.",
    covers: ["dispatch.request_acceptance", "sales.follow_up"],
    run: async (ctx, trace) => {
      const company = await madeUpCompany(ctx, "C");
      await ctx.db.insert("agentRuntimeCompany", { companyId: company._id, killed: true, updatedAt: Date.now() });
      trace.expect("trigger", true, "The Owner's stop is set.", "");
      trace.expect("eligibility", (await whoWorks(ctx, company, "dispatch")) === "stopped", "Nobody has the work.", "Something still claims the work.");
      const level = await authorityFor(ctx, company._id, "sales.follow_up");
      trace.expect("approval", level.kind === "paused", "Every action reads as paused.", "An action is still allowed under the stop.");
      trace.expect("attempt", (await dispatchEvent(ctx, company._id, "tc-4", "tc-visit")) === null, "An event starts nothing.", "An event started work under the stop.");
      for (const key of ["provider", "delivery", "outcome", "charge", "dashboard"] as const) trace.skip(key, "Nothing ran.");
    },
  },
  {
    key: "opted_out",
    label: "Someone who said STOP",
    proves: "A STOP to one company refuses that company's texts, and says nothing about another company with the same number on file.",
    covers: ["sales.follow_up", "retention.send_case_message", "dispatch.send_reminder", "isolation"],
    run: async (ctx, trace) => {
      const [a, b] = [await madeUpCompany(ctx, "D"), await madeUpCompany(ctx, "E")];
      const to = "+15125550100";
      await addSuppression(ctx, { companyId: a._id, channel: "sms", address: to, scope: "all", reason: "stop_keyword", at: Date.now(), actor: { kind: "system" } } as never);
      trace.expect("trigger", true, "The STOP was recorded.", "");
      const rows = await ctx.db.query("suppressions").withIndex("by_company_at", (q) => q.eq("companyId", b._id)).take(5);
      trace.expect("eligibility", rows.length === 0, "It is on the company it was sent to, and no other.", "The STOP is on another company's record.");
      trace.skip("approval", "No approval can send past a STOP.");
      const answer = await checkSend(ctx, { companyId: a._id, channel: "sms", to, now: Date.now(), category: "operational", origin: "person" } as never);
      trace.expect("attempt", !answer.ok, `Refused: ${answer.ok ? "" : answer.code}.`, "A text to someone who said STOP was allowed.");
      for (const key of ["provider", "delivery", "outcome", "charge", "dashboard"] as const) trace.skip(key, "Nothing was sent.");
    },
  },
  {
    key: "held_expiry",
    label: "A text held too long",
    proves: "A held text past its time is never sent late.",
    covers: ["dispatch.send_reminder"],
    run: async (_ctx, trace) => {
      const now = Date.now();
      trace.expect("trigger", true, "A text has been held since before its limit.", "");
      trace.expect("eligibility", !heldTooLong({ queuedAt: now - HELD_MS + HOUR, holdReason: undefined, refusal: "quiet_hours" }, now), "One still inside its time waits.", "A text inside its time would be closed.");
      trace.skip("approval", "No approval sends a stale text.");
      trace.expect("attempt", heldTooLong({ queuedAt: now - HELD_MS - HOUR, holdReason: undefined, refusal: "quiet_hours" }, now), "One past its time is closed unsent.", "A stale text would still go.");
      for (const key of ["provider", "delivery", "outcome", "charge", "dashboard"] as const) trace.skip(key, "Nothing was sent.");
    },
  },
];

export const scenarioOf = (key: string) => SCENARIOS.find((scenario) => scenario.key === key);
