/**
 * Care: a client asks to move a visit, and Care coordinates it to a confirmed time (docs/presenter/scenarios-care-quality.md).
 *
 * A fresh visit a few days out is booked through the product for one of Juniper's clients, and the office records
 * that the cleaner accepted it (the cleaner's own answer, recorded by a member, as the product lets the office do).
 * The client then texts the company's number asking to move it. Care reads the text, checks the record, the change
 * notice in Care's Playbook and Dispatch's capacity, and texts back open times. The client answers "2". Moving a visit
 * is an "Ask me first" action: the move waits in Approvals for the presenter. Once approved, the visit moves (same
 * service and price), the client gets the confirmation, and the cleaner is asked again for the new time through
 * her offer link, which she accepts. Every outside event goes through its real door: an inbound text as the
 * texting provider delivers it, and the cleaner's link page with the token her simulated text carried.
 */
import { api, internal } from "../../../_generated/api";
import type { Id } from "../../../_generated/dataModel";
import { userError } from "../../errors";
import { addLocalDays, atLocalMinute, startOfLocalDay } from "../../time";
import { CLEANERS, CLIENTS, payOf, priceOf, serviceOf, type ClientSeed } from "../dataset";
import type { Kit, Scenario } from "../kit";

/**
 * Clients the scenario uses, in turn: each start takes the first who has never written to Care in this run. None of
 * them is in another scenario's story (Sales' pipeline has Maya Patel and Wei Zhang; Dispatch has Olivia Hart).
 */
const ROTATION = ["Jasmine Cole", "Henry Abbott", "Isabel Ortega", "Ryan Delacroix", "Gabriel Santos", "Noah Fischer", "Chris & Pat Morales", "Marcus & Elena Park"] as const;
/** Everyday texts from clients outside the rotation, sent when a run is ready (`afterReady`). */
const BACKGROUND_TEXTS: readonly (readonly [string, string])[] = [
  ["Hill Country Stays (Kai Moreno)", "Hi! At turnover do you restock coffee pods and toilet paper, or should I leave supplies in the hall closet?"],
  ["Bluebird Bakery", "Thanks for last night, the kitchen floor looked great. Could the crew also wipe the display glass next time?"],
  ["Riverside Law Group", "Quick question: about what time does the crew usually arrive? Our office manager would like to say hello."],
];
const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const VISIT_MINUTE = 13 * 60;
const HOUR = 3_600_000;

/** Juniper's change notice, as its service terms state it. Care's Playbook carries it. */
export const CARE_NOTICE_HOURS = 24;

/** Care's Playbook: Juniper's change notice. Saved through Care Setup, as the Owner would, only when it differs. */
export async function ensureCarePolicy(kit: Kit): Promise<boolean> {
  const setup = await kit.ctx.runQuery(api.clientCare.setup, { companyId: kit.companyId });
  if (setup.settings.policy.changeNoticeHours === CARE_NOTICE_HOURS) return false;
  await kit.ctx.runMutation(api.clientCare.saveSetup, { companyId: kit.companyId, expectedRevision: setup.settings.revision, settings: { policy: { changeNoticeHours: CARE_NOTICE_HOURS, source: "Juniper service terms: 24 hours' notice to move or skip a visit" } } });
  return true;
}

/**
 * A time on the company's clock `days` after today (the real today, not the day the demo was reset, which may be
 * earlier): the client's message names weekdays, which are read from today.
 */
function fromToday(kit: Kit, days: number, minute: number): number {
  return atLocalMinute(addLocalDays(startOfLocalDay(Date.now(), kit.timezone), days, kit.timezone), minute, kit.timezone);
}

function weekdayOf(kit: Kit, days: number): number {
  return new Date(fromToday(kit, days, 12 * 60)).getUTCDay();
}

async function progress(kit: Kit) {
  const found = await kit.ctx.runQuery(internal.presenterCare.progress, { companyId: kit.companyId, jobId: kit.refs.jobId as Id<"jobs"> });
  if (!found) throw new Error("The scenario's visit is gone. Restart the scenario.");
  return found;
}

/** The first client in turn with no Care history in this run, and a day 2 to 5 days out (Monday to Friday, with the next day open too) they have no visit on. */
async function pickClientAndDay(kit: Kit): Promise<{ client: ClientSeed; customerId: Id<"customers">; propertyId: Id<"properties">; day: number }> {
  for (const name of ROTATION) {
    const client = CLIENTS.find((row) => row.name === name)!;
    const { customerId, propertyId } = await kit.customer(name);
    const calendar = await kit.ctx.runQuery(internal.presenterCare.clientCalendar, { companyId: kit.companyId, customerId, from: fromToday(kit, 0, 0), to: fromToday(kit, 8, 0) });
    if (calendar.careRequests > 0) continue;
    for (let day = 2; day <= 5; day += 1) {
      const weekday = weekdayOf(kit, day);
      if (weekday === 0 || weekday === 6) continue;
      const busy = calendar.visits.some((visit) => visit.startsAt < fromToday(kit, day + 2, 0) && visit.endsAt > fromToday(kit, day, 0));
      if (!busy) return { client, customerId, propertyId, day };
    }
  }
  throw userError("Every client the Care scenario uses has already written to Care in this run. Reset the demo to show it again.");
}

/**
 * The cleaner on the visit: whoever Dispatch offered it to, or else the cleaner Dispatch proposes (or ranks first),
 * offered by the office. The office then records her yes, as the product lets a member record a cleaner's answer.
 */
export async function staffVisit(kit: Kit, jobId: Id<"jobs">, startsAt: number, fallbackPay: number): Promise<string> {
  let crew = await kit.ctx.runQuery(internal.presenter.jobCrew, { companyId: kit.companyId, jobId });
  let offered = crew.find((row) => row.status === "offered");
  if (!offered && !crew.some((row) => row.status === "accepted")) {
    const found = await kit.ctx.runQuery(api.dispatch.candidates, { companyId: kit.companyId, jobId });
    const pick = found.candidates.find((row) => row.cleanerId === found.proposedCleanerId) ?? found.candidates[0];
    if (!pick) throw userError("No cleaner is free for the scenario's visit. Reset the demo, then start the scenario again.");
    await kit.ctx.runMutation(api.assignments.offer, { companyId: kit.companyId, jobId, cleanerId: pick.cleanerId, respondBy: Math.min(Date.now() + 2 * HOUR, startsAt - 5 * 60_000), payCents: pick.pay?.payCents ?? fallbackPay });
    crew = await kit.ctx.runQuery(internal.presenter.jobCrew, { companyId: kit.companyId, jobId });
    offered = crew.find((row) => row.status === "offered");
  }
  if (offered) await kit.ctx.runMutation(api.assignments.recordAnswer, { companyId: kit.companyId, assignmentId: offered.assignmentId, answer: "accepted" });
  const accepted = (await kit.ctx.runQuery(internal.presenter.jobCrew, { companyId: kit.companyId, jobId })).find((row) => row.status === "accepted");
  if (!accepted) throw userError("No cleaner could take the Care scenario's visit. Reset the demo, then start the scenario again.");
  return accepted.name;
}

/**
 * Started again before the earlier attempt finished: its client's request, still open, is closed through Care's
 * own Close, as a person would close it. That withdraws anything it still had waiting (an approval, a question to
 * the client), so the earlier client is not reminded later. Its visit and messages stay as they were.
 */
async function closeEarlierAttempt(kit: Kit): Promise<string> {
  const jobId = await kit.ctx.runQuery(internal.presenterCare.earlierVisit, { companyId: kit.companyId });
  if (!jobId) return "";
  const earlier = await kit.ctx.runQuery(internal.presenterCare.progress, { companyId: kit.companyId, jobId });
  const request = earlier?.request;
  if (!request || request.status === "resolved" || request.status === "closed_no_action") return "";
  await kit.ctx.runMutation(api.clientCare.close, { companyId: kit.companyId, requestId: request.requestId as Id<"careRequests">, reason: "The presenter started the Care scenario again; this attempt was set aside." });
  return "Closed the earlier attempt's open request. ";
}

export const careScenario: Scenario = {
  id: "care",
  title: "Care: a client moves a visit",
  summary: "A client texts to move a visit; Care offers open times, the Owner approves the move, the client and the cleaner confirm.",
  agents: ["Care", "Dispatch"],
  seed: async (kit) => ({ carePlaybook: (await ensureCarePolicy(kit)) ? 1 : 0 }),
  // Clients' everyday texts, answered by Care live once the agents run, so Care → Requests and the client's
  // conversation are not empty at the start of a demo. None of these clients is in the scenario's rotation.
  afterReady: async (kit) => {
    for (const [name, body] of BACKGROUND_TEXTS) {
      const client = CLIENTS.find((row) => row.name === name);
      if (client) await kit.text(client.phone, body, name);
    }
    return { careConversations: BACKGROUND_TEXTS.length };
  },
  setup: async (kit) => {
    await ensureCarePolicy(kit);
    const tidied = await closeEarlierAttempt(kit);
    // Moving a visit starts at "Ask me first" (the Owner's decision of November 25, 2026). The scenario shows that approval.
    await kit.ctx.runMutation(api.permissions.set, { companyId: kit.companyId, action: "care.reschedule_visit", level: "propose" });
    const { client, customerId, propertyId, day } = await pickClientAndDay(kit);
    const service = serviceOf(client);
    const startsAt = fromToday(kit, day, VISIT_MINUTE);
    const jobId = await kit.ctx.runMutation(api.jobs.create, {
      companyId: kit.companyId,
      customerId,
      propertyId,
      serviceType: service.name,
      scope: `${client.bedrooms} bed, ${client.bathrooms} bath ${service.name.toLowerCase()}`,
      requiredSkills: service.skills,
      priceCents: priceOf(client),
      startsAt,
      endsAt: fromToday(kit, day, VISIT_MINUTE + service.minutes),
    });
    kit.remember("jobId", jobId);
    kit.remember("client", client.name);
    kit.remember("clientPhone", client.phone);
    kit.remember("weekday", WEEKDAYS[weekdayOf(kit, day)]);
    kit.remember("nextWeekday", WEEKDAYS[weekdayOf(kit, day + 1)]);
    const cleaner = await staffVisit(kit, jobId, startsAt, payOf(CLEANERS[client.usual], priceOf(client), service.minutes));
    kit.remember("cleaner", cleaner);
    return `${tidied}Booked ${client.name}'s ${service.name.toLowerCase()} for ${kit.refs.weekday} at 1:00 PM. ${cleaner} has accepted it (her yes recorded by the office). Care's Playbook asks for ${CARE_NOTICE_HOURS} hours' notice to move a visit.`;
  },
  steps: [
    {
      key: "asked",
      title: "The client texts to move her visit",
      who: "external",
      explain: "Simulates the client texting Juniper's number: can the visit move to the next day?",
      open: () => "/app/agents/customer-care/requests",
      run: async (kit) => {
        const first = kit.refs.client.split(" ")[0];
        const body = `Hi, it's ${first}. Can we move ${kit.refs.weekday}'s cleaning to ${kit.refs.nextWeekday}? Something came up at work.`;
        await kit.text(kit.refs.clientPhone, body, kit.refs.client);
        return `${kit.refs.client} texted Juniper (simulated): "${body}"`;
      },
    },
    {
      key: "options",
      title: "Care checks the record and texts back open times",
      who: "agent",
      explain: "Care reads the text, finds the visit, checks the 24-hour notice and Dispatch's capacity, and offers two open times. Nothing has moved.",
      open: () => "/app/agents/customer-care/requests",
      done: async (kit) => {
        const state = await progress(kit);
        if (state.request?.pending?.kind !== "choose_time") return false;
        const sent = await kit.lastSent(kit.refs.clientPhone, / open\. (?:Either|Does that) work/);
        if (!sent) return false;
        const options = state.request.pending.options;
        // Prefer the second time (the demo's "2 please"), but pick one the cleaner can still work, so the story is
        // "same cleaner, new time" and Dispatch does not need to find someone else.
        const order = [1, 0, 2].filter((index) => index < options.length);
        let pick = order[0];
        for (const index of order) {
          const startsAt = options[index].startsAt;
          if (startsAt === null) continue;
          if (await kit.ctx.runQuery(internal.presenterCare.moveKeepsCrew, { companyId: kit.companyId, jobId: kit.refs.jobId as Id<"jobs">, startsAt })) {
            pick = index;
            break;
          }
        }
        const chosen = options[pick];
        kit.remember("choice", String(pick + 1));
        kit.remember("newTime", chosen.label);
        if (chosen.startsAt !== null) kit.remember("newStartsAt", String(chosen.startsAt));
        kit.note(`Care texted ${kit.refs.client}: "${sent.body}"`);
        return true;
      },
    },
    {
      key: "chosen",
      title: "The client picks a time",
      who: "external",
      explain: "Simulates the client answering Care's text with the number of the time she wants.",
      run: async (kit) => {
        if (!kit.refs.choice) throw new Error("Care has not offered times yet.");
        await kit.text(kit.refs.clientPhone, `${kit.refs.choice} please`, kit.refs.client);
        return `${kit.refs.client} answered "${kit.refs.choice} please" (simulated): ${kit.refs.newTime}.`;
      },
    },
    {
      key: "approve",
      title: "Approve the move",
      who: "presenter",
      explain: "Moving a visit is set to Ask me first. Open Approvals, check Care's summary (same service and price, the new time), and approve it.",
      open: () => "/app/approvals",
      done: async (kit) => {
        const state = await progress(kit);
        return kit.refs.newStartsAt !== undefined && state.job.startsAt === Number(kit.refs.newStartsAt);
      },
    },
    {
      key: "confirmed",
      title: "The visit moves; the client is told and the cleaner is asked again",
      who: "agent",
      explain: "The move re-checks capacity, moves the visit at the same price, texts the client the confirmation, and asks the cleaner to accept the new time.",
      open: (refs) => (refs.jobId ? `/app/schedule?open=job:${refs.jobId}` : null),
      done: async (kit) => {
        const confirmation = await kit.lastSent(kit.refs.clientPhone, /moved to/);
        if (!confirmation) return false;
        kit.note(`Care texted ${kit.refs.client}: "${confirmation.body}"`);
        return true;
      },
    },
    {
      key: "offered",
      title: "A cleaner is asked for the new time",
      who: "presenter",
      explain:
        "Normally passes on its own: the cleaner who had the visit is asked again for the new time. If she can no longer make it, Dispatch reopens the place and asks you before offering someone else. Open Approvals and approve Dispatch's offer.",
      open: () => "/app/approvals",
      done: async (kit) => {
        const crew = await kit.ctx.runQuery(internal.presenter.jobCrew, { companyId: kit.companyId, jobId: kit.refs.jobId as Id<"jobs"> });
        return crew.some((row) => row.status === "offered" || row.status === "accepted");
      },
    },
    {
      key: "recrewed",
      title: "The cleaner accepts the new time",
      who: "external",
      explain: "Simulates the cleaner tapping Accept on the new offer link in her text.",
      run: async (kit) => {
        const crew = await kit.ctx.runQuery(internal.presenter.jobCrew, { companyId: kit.companyId, jobId: kit.refs.jobId as Id<"jobs"> });
        if (crew.some((row) => row.status === "accepted")) return "The cleaner already holds the new time.";
        for (const row of crew.filter((entry) => entry.status === "offered")) {
          if (!row.phone) continue;
          const token = await kit.linkToken(row.phone, "/c/offer/");
          if (!token) continue;
          const answer = await kit.ctx.runMutation(api.links.acceptOffer, { token });
          if (answer.status !== "accepted") continue;
          return `${row.name} tapped Accept on the offer for ${kit.refs.newTime} (simulated).`;
        }
        throw new Error("The new offer text has not gone out yet. Wait a moment, then advance again.");
      },
    },
    {
      key: "resolved",
      title: "Confirmed at the new time",
      who: "agent",
      explain: "The visit is staffed at the new time and Care's request is resolved, with every message in the client's thread.",
      open: (refs) => (refs.jobId ? `/app/schedule?open=job:${refs.jobId}` : null),
      done: async (kit) => {
        const state = await progress(kit);
        const staffed = state.crew.some((row) => row.status === "accepted" && row.jobStartsAt === state.job.startsAt);
        return staffed && state.request?.status === "resolved";
      },
    },
  ],
};
