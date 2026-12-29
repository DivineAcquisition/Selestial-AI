/**
 * The sandbox's three journeys and the shared objective, each a synthetic company in a backend of its own (convex-test) with
 * the model, texting and email stood in for. The stand-ins answer from what they were shown, as in the tests.
 */
import { vi } from "vitest";

import { agentIn, calledBefore, capacityScene, DAY, goalOf, HOUR, lastTools, MINUTE, OWNER_ANSWERS, OWNER_ASKS, play, requestIn, soon, switchOn, team, world, type As, type Shown } from "../collabHarness";
import { flush } from "../dispatchHarness";
import { addMember, company, dispatchCleaner, dispatchJob, dispatchPlace, JOB_START, NOW as MONDAY, start, type T } from "../harness";
import { CUSTOMER_PHONE, qualitySetup } from "../qualityHarness";
import { api, internal } from "../../convex/_generated/api";
import type { Id } from "../../convex/_generated/dataModel";
import type { MockTurn } from "../../convex/agents/runtime/providers/mock";
import { observeCapacity } from "../../convex/intelligence/situations";
import { mockChat } from "../../convex/lib/chat/model";

export type Scene = {
  t: T;
  companyId: Id<"companies">;
  companyName: string;
  timezone: string;
  people: Record<"owner" | "manager" | "office", As>;
  /** What to open, and what to try there: shown on the sandbox's first page. */
  start: { path: string; try: string[] };
  /** The next thing that happens in the story outside the screens, by name. */
  events?: Record<string, () => Promise<unknown>>;
  /** Ids the checks need. */
  ids?: Record<string, string>;
};

const people = async (t: T, owner: As, companyId: Id<"companies">) => ({ owner, manager: await addMember(t, owner, companyId, "manager-m", "manager"), office: await addMember(t, owner, companyId, "office-o", "office") });

async function recurring(): Promise<Scene> {
  const s = await world();
  const { devon } = await team(s);
  capacityScene(s);
  return {
    t: s.t,
    companyId: s.companyId,
    companyName: "Harbor Home Cleaning",
    timezone: "America/New_York",
    people: await people(s.t, s.as, s.companyId),
    start: { path: "/app/chat/agent/new", try: [`Send Sales: ${OWNER_ASKS}`, `When it asks, answer: ${OWNER_ANSWERS}`, "Open the agent conversation under the answer to see each date."] },
    events: {
      // Devon can work the two Fridays after all: the same question now has another answer.
      "devon-free": () => s.t.run(async (ctx) => {
        for (const row of await ctx.db.query("availabilityExceptions").collect()) if (row.cleanerId === devon) await ctx.db.delete(row._id);
      }),
      "devon-away-thursdays": () => s.away(devon, ["2027-03-11", "2027-03-25", "2027-04-01"]),
    },
    ids: { customerId: s.customerId, cleanerId: devon },
  };
}

async function staffing(): Promise<Scene> {
  const t = start();
  const { as, companyId } = await company(t, "owner-a", "Alpha Cleaning");
  await t.run((ctx) => ctx.db.patch(companyId, { plan: "expand" }));
  await switchOn(t, companyId);
  for (const agent of ["dispatch", "recruiter"] as const) await t.run((ctx) => ctx.db.insert("agentRuntimeSettings", { companyId, agent, enabled: true, updatedAt: Date.now() }));
  const place = await dispatchPlace(as, companyId);
  const rosa = await dispatchCleaner(as, companyId, "Rosa");
  const jobs: Id<"jobs">[] = [];
  for (const week of [0, 1]) for (let i = 0; i < 7; i += 1) jobs.push(await dispatchJob(as, companyId, place, { startsAt: JOB_START + week * 7 * DAY, endsAt: JOB_START + week * 7 * DAY + 4 * HOUR }));
  for (const [name, hours] of [["Ana", true], ["Bo", true], ["Cy", false]] as const) {
    const cleanerId = await as.mutation(api.cleaners.create, { companyId, name, engagement: "contractor", serviceAreas: ["78701"], skills: [] });
    if (hours) await as.mutation(api.availability.setWeek, { companyId, cleanerId, windows: [{ weekday: 2, startMinute: 480, endMinute: 960 }] });
  }
  play({
    Recruiter: (shown) => {
      const seen = shown.messages.map((row) => (row.role === "user" ? row.text : "")).join("\n");
      const last = lastTools(shown)[0];
      if (!calledBefore(shown, "assess_staffing")) return { toolCalls: [{ name: "assess_staffing", input: {} }] };
      if (!calledBefore(shown, "reply_to_agent")) {
        const found = last.result as { uncoveredLaborHours: number; readyCleaners: number; maybeLater: { inOnboarding: number; whoSaidWhenTheyWork: number; hoursAWeekTheyStated: number | null }; notKnown: string[] };
        return { toolCalls: [{ name: "reply_to_agent", input: { requestId: requestIn(seen), answer: `${found.readyCleaners} cleaner can work now, and has no more time on those days. ${found.maybeLater.inOnboarding} people are onboarding; ${found.maybeLater.whoSaidWhenTheyWork} said when they work, ${found.maybeLater.hoursAWeekTheyStated ?? 0} hours a week between them, and none can be offered a visit yet.`, findings: [{ metric: "uncoveredLaborHours", value: String(found.uncoveredLaborHours) }], unknowns: found.notKnown, recommendation: "Finish the three people already onboarding before opening a role." } }] };
      }
      return { text: "Reported to Dispatch." };
    },
    Dispatch: () => ({ text: "Noted." }),
  });
  await t.run((ctx) => observeCapacity(ctx, companyId));
  return {
    t,
    companyId,
    companyName: "Alpha Cleaning",
    timezone: "America/Chicago",
    people: await people(t, as, companyId),
    start: { path: "/app/agents/conversations", try: ["Open the shortage: 38 hours, and what Recruiter found.", "Press “One cleaner becomes ready” and see it counted again.", "Press “Someone else fills the gap” and see it close with no recruiting."] },
    events: {
      "one-ready": () => dispatchCleaner(as, companyId, "Ann"),
      "gap-filled": async () => {
        await dispatchCleaner(as, companyId, "Bea");
        await dispatchCleaner(as, companyId, "Cal");
      },
    },
    ids: { cleanerId: rosa, jobId: jobs[0], customerId: place.customerId },
  };
}

async function recovery(): Promise<Scene> {
  const s = await qualitySetup();
  await switchOn(s.t, s.companyId);
  await s.publishCompany();
  const visit = await s.submitted({ scope: "A full clean of the home.\n- Bathroom: Clean the bathroom\n- Kitchen: Wipe kitchen counters", checklist: [{ label: "Clean the bathroom", state: "skipped", skipReason: "Not done" }, { label: "Wipe kitchen counters", state: "done" }], after: 3 });
  await s.as.mutation(api.jobs.reviewCompletion, { companyId: s.companyId, jobId: visit, decision: "close" });
  await flush(s.t);
  play({ Quality: () => ({ text: "Noted." }), Retention: () => ({ text: "Noted." }), "Customer Care": () => ({ text: "Noted." }), Dispatch: () => ({ text: "Noted." }) });
  await s.t.mutation(internal.inbound.telnyx, { eventId: "evt-1", to: s.smsNumber, from: CUSTOMER_PHONE, body: "The bathroom still looks dirty from the last visit", receivedAt: Date.now() });
  await flush(s.t);
  await flush(s.t);
  const correction = async () => (await s.corrections())[0];
  return {
    t: s.t,
    companyId: s.companyId,
    companyName: "Alpha Cleaning",
    timezone: "America/Chicago",
    people: await people(s.t, s.as, s.companyId),
    start: { path: "/app/agents/conversations", try: ["Open the recovery: what the customer reported, what the record shows, what Care promised.", "Press the events in order and watch the three milestones: one never stands in for another."] },
    events: {
      "book-correction": async () => {
        const qcase = (await s.qcases()).find((row) => row.jobId === visit)!;
        const finding = (await s.findings()).find((row) => row.caseId === qcase._id && row.category === "service_miss")!;
        await s.as.mutation(api.quality.reviewFindingAction, { companyId: s.companyId, findingId: finding._id, action: "confirm" });
        await s.as.mutation(api.quality.proposeCorrectionAction, { companyId: s.companyId, caseId: qcase._id, findingIds: [finding._id], areas: ["bathroom"], scope: "targeted", afterPhotos: 1, checklistLabels: ["bathroom"], inspection: false });
        await s.setPay(5000);
        await s.later(11 * MINUTE);
      },
      "crew-done": async () => {
        const jobId = (await correction()).correctionJobId!;
        await s.t.run(async (ctx) => {
          await ctx.db.insert("checklistItems", { companyId: s.companyId, jobId, order: 1, label: "Clean the bathroom", requiresPhoto: false, state: "done" });
          const assignmentId = await ctx.db.insert("assignments", { companyId: s.companyId, jobId, cleanerId: s.cleaners.Rosa, status: "cancelled", scope: "Correction", payCents: 0, offeredAt: Date.now(), respondBy: Date.now() });
          await ctx.db.insert("evidence", { companyId: s.companyId, jobId, assignmentId, cleanerId: s.cleaners.Rosa, kind: "after", storageId: await ctx.storage.store(new Blob(["c"], { type: "image/jpeg" })), clientKey: "c1", uploadedAt: Date.now() });
        });
        await s.finish(jobId);
        await s.later(11 * MINUTE);
      },
      "customer-confirms": async () => {
        const episode = (await s.cases()).find((row) => row.kind === "recovery")!;
        await s.as.mutation(api.retentionAgent.recordAnswer, { companyId: s.companyId, caseId: episode._id, answer: "resolved", note: "They called to say it's fine." });
        await flush(s.t);
      },
    },
    ids: { customerId: s.place.customerId, jobId: visit },
  };
}

const TEAM_QUESTION = "Can we add $10,000 in monthly recurring revenue over 90 days without lowering service quality?";
async function objective(): Promise<Scene> {
  const s = await world();
  await team(s);
  const { objectiveId } = await s.as.mutation(api.objectives.saveDraft, { companyId: s.companyId, request: { kind: "sales.net_recurring" as const, mode: "add" as const, amountCents: 1_000_000, deadline: { kind: "days" as const, days: 90 }, team: true, request: "Add $10,000 in monthly recurring revenue over 90 days without lowering service quality" } as never, requestKey: "grow-1" });
  const look = { name: "look_up", input: { tool: "list_jobs", arguments: JSON.stringify({ from: "2027-03-05", to: "2027-03-05" }) } };
  const says = (answer: string, more: Record<string, unknown> = {}) => (shown: Shown): MockTurn => {
    if (!goalOf(shown).includes("requestId")) return { text: "Noted for the plan." };
    return calledBefore(shown, "reply_to_agent") ? { text: "Sent." } : { toolCalls: [look, { name: "reply_to_agent", input: { requestId: requestIn(goalOf(shown)), answer, ...more } }] };
  };
  play({
    Sales: says("No recurring quote is open yet, so the first weeks go to new inquiries. No unsigned quote counts.", { findings: [{ metric: "weeklyClientsWeCanAdd", value: "20" }], unknowns: ["How many of the quiet inquiries still want a clean."] }),
    Dispatch: says("The two ready cleaners have room for about 8 more weekly clients on Thursdays and Fridays.", { findings: [{ metric: "weeklyClientsWeCanAdd", value: "8" }], recommendation: "Grow in step with new cleaners, not ahead of them." }),
    Recruiter: says("Nobody is onboarding, so more room needs a role you approve first."),
    Quality: says("No complaint is open and no visit is waiting for a correction."),
    Marketing: (shown) => (goalOf(shown).includes("requestId") ? { text: "" } : { text: "Noted." }),
    Retention: says("No regular client has asked to stop."),
  });
  // Started by a person, so its own steps are under way before anything is asked about it.
  await s.as.mutation(api.objectives.start, { companyId: s.companyId, objectiveId, revision: 1 });
  await soon(s.t, MINUTE);
  return {
    t: s.t,
    companyId: s.companyId,
    companyName: "Harbor Home Cleaning",
    timezone: "America/New_York",
    people: await people(s.t, s.as, s.companyId),
    start: { path: "/app/chat", try: [`Ask Selestial AI: ${TEAM_QUESTION} Don't contact anyone or spend anything.`, "The answers come together in a card: what is missing, and where they disagree."] },
    ids: { objectiveId },
  };
}

export const SCENES = { recurring, staffing, recovery, objective };
export type SceneName = keyof typeof SCENES;

/** What Selestial AI does with a message in the sandbox: asks the team. Written before the message is sent to it. */
export function scriptSelestial(objectiveId: string | undefined) {
  mockChat.script = [
    {
      toolCalls: [
        {
          name: "ask_team",
          input: {
            question: TEAM_QUESTION,
            ...(objectiveId ? { objectiveId } : {}),
            parts: [
              { agent: "sales", question: "How many recurring clients could we add in 90 days, from what is open now?" },
              { agent: "dispatch", question: "How many more weekly clients does the schedule have room for?" },
              { agent: "recruiter", question: "Could new cleaners be ready in time if we grow past the room we have?" },
              { agent: "quality", question: "Is service quality steady enough to grow now?" },
              { agent: "retention", question: "Is any regular client at risk of leaving?" },
              { agent: "marketing", question: "What demand could we bring in?", required: false },
            ],
          },
        },
      ],
    },
    { text: "I asked Sales, Dispatch, Recruiter, Quality, Retention and Marketing. Their answers come together below as they arrive. Nothing was started." },
  ];
}

export const setClock = (name: SceneName) => void vi.setSystemTime(name === "staffing" || name === "recovery" ? MONDAY : MONDAY + 2 * HOUR);
export { agentIn, soon };
