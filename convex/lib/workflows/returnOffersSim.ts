/**
 * The Test run for "Invite former customers back" (docs/workflows/13-return-offers.md §Test run). A virtual clock walks
 * fictional former customers through Retention's daily look, the offer in Approvals, the wait and the one follow-up,
 * and records every step. It decides with the rules the live path uses: the words (lib/retention/returnOfferRule.ts,
 * the same functions Retention writes with), who is eligible (lib/retention/relationships.ts#reactivationCandidates),
 * the approval every offer waits for (lib/retention/actions.ts#submitAction), the hold an open concern puts on an offer
 * (lib/retention/concerns.ts#openConcernsFor) and what ends the wait (lib/retention/recovery.ts#followUpOffer).
 *
 * Nothing here reads or writes a record, sends, schedules, charges or calls a model: it is a pure function of the
 * scenario. People and numbers are fictional.
 */
import { countSegments } from "../messagingBilling/segments";
import { rateCardAt } from "../messagingBilling/rates";
import { followUpWords, NEVER_OFFERED, offerWords, type ReturnOfferSettings } from "../retention/returnOfferRule";
import { atLocalMinute, startOfDate } from "../time";
import { whenWords } from "./simulate";

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

/** What happens after the daily look, in order. `approve` and `decline` are a person in Approvals. */
export type OfferEvent = { at: number; kind: "approve" | "decline" | "reply" | "completed_visit" | "concern_opened" };

export type OfferScenario = {
  key: string;
  title: string;
  timezone: string;
  company: string;
  customer: { name: string; phone: string };
  lastService: string;
  /** Their last completed service, and why they are a former customer. */
  lastServiceAt: number;
  /** They chose to cancel: Retention leaves them to a person. */
  cancelled?: boolean;
  /** When Retention's daily look runs. */
  lookAt: number;
  events: OfferEvent[];
  /** Days Retention waits for an answer with no follow-up (Retention › Days to wait for a customer). */
  quietDays: number;
  expect: OfferOutcome["kind"][];
};

export type OfferTraceEntry = {
  at: number;
  step: "daily" | "eligible" | "offer" | "approve" | "held" | "wait" | "follow_up" | "returned" | "replied" | "no_answer";
  title: string;
  detail?: string;
  message?: { to: string; channel: "sms"; body: string; segments: number };
  tone?: "neutral" | "good" | "warn" | "bad";
};

export type OfferOutcome = { kind: "not_invited" | "left_to_you" | "declined" | "held" | "replied" | "returned" | "no_answer"; words: string };

export type OfferRun = {
  scenario: string;
  title: string;
  trace: OfferTraceEntry[];
  outcome: OfferOutcome;
  broken: string[];
  passed: boolean;
  texts: number;
  segments: number;
  costCents: number;
};

/** Runs one scenario against a draft, as publishing would make it. */
export function simulateReturnOffer(settings: ReturnOfferSettings, scenario: OfferScenario): OfferRun {
  const tz = scenario.timezone;
  const first = scenario.customer.name.split(" ")[0];
  const trace: OfferTraceEntry[] = [];
  const broken: string[] = [];
  const sent: { at: number; body: string; approved: boolean; kind: "offer" | "follow_up" }[] = [];
  const events = [...scenario.events].sort((a, b) => a.at - b.at);
  const to = `${scenario.customer.name} (${scenario.customer.phone})`;
  const text = (body: string) => ({ to, channel: "sms" as const, body, segments: countSegments(body).segments });
  const look = scenario.lookAt;
  const days = Math.floor((look - scenario.lastServiceAt) / DAY);
  let outcome: OfferOutcome | null = null;

  trace.push({ at: look, step: "daily", title: "Retention looks for former customers", detail: `Once a day. Up to ${settings.perWeek} offers in any seven days.` });
  if (scenario.cancelled) {
    trace.push({ at: look, step: "eligible", title: `${first} chose to cancel`, detail: "Retention leaves them to you, so an offer can answer why they left. Nothing is prepared.", tone: "warn" });
    outcome = { kind: "left_to_you", words: `${first} chose to cancel, so Retention leaves them to you. Nothing is prepared or sent.` };
  } else if (days < settings.afterDays) {
    trace.push({ at: look, step: "eligible", title: `${first}'s last service was ${days} days ago`, detail: `Not yet: this workflow invites people ${settings.afterDays} days after their last service.` });
    outcome = { kind: "not_invited", words: `${first}'s last service was ${days} days ago, under the ${settings.afterDays} days this workflow waits. Nothing is prepared.` };
  }
  if (outcome) return finish(settings, scenario, trace, outcome, sent, broken);

  trace.push({ at: look, step: "eligible", title: `${first} is eligible`, detail: `Last service ${days} days ago. They may be contacted for marketing, with no open concern and no offer in the last 90 days.` });
  const offer = offerWords({ name: scenario.customer.name, company: scenario.company, lastService: scenario.lastService });
  trace.push({ at: look, step: "offer", title: "The return offer is prepared", detail: "In Retention's standard words. No price, discount or anything free.", message: text(offer) });
  trace.push({ at: look, step: "approve", title: "It waits for you in Approvals", detail: "Every offer does, whatever the permission says. Nothing is sent until you approve it.", tone: "warn" });

  // The offer in Approvals: a person decides; a concern opened meanwhile holds it.
  let concern = false;
  let sentAt: number | null = null;
  for (const event of events) {
    if (event.kind === "concern_opened") {
      concern = true;
      continue;
    }
    if (event.kind === "decline") {
      trace.push({ at: event.at, step: "approve", title: "You decline the offer", detail: "Nothing is sent. The case closes.", tone: "good" });
      outcome = { kind: "declined", words: `You declined ${first}'s offer ${whenWords(event.at, tz)}. Nothing was sent.` };
      break;
    }
    if (event.kind === "approve") {
      if (concern) {
        trace.push({ at: event.at, step: "held", title: "The offer is held", detail: `${first} has an open concern. The offer goes back to prepared; submit it again once the concern is resolved.`, tone: "good" });
        outcome = { kind: "held", words: `${first}'s offer was held at approval: a concern is open. Nothing was sent.` };
        break;
      }
      sentAt = event.at;
      sent.push({ at: event.at, body: offer, approved: true, kind: "offer" });
      trace.push({ at: event.at, step: "offer", title: "You approve; the offer is texted", message: text(offer) });
      break;
    }
  }
  if (outcome || sentAt === null) return finish(settings, scenario, trace, outcome ?? { kind: "held", words: `${first}'s offer is still waiting for you in Approvals.` }, sent, broken);

  // The wait, and what ends it.
  let followUpSent = false;
  let waitFrom = sentAt;
  let waitDays = settings.followUpDays ?? scenario.quietDays;
  for (;;) {
    const due = waitFrom + waitDays * DAY;
    trace.push({ at: waitFrom, step: "wait", title: `Waiting for an answer until ${whenWords(due, tz)}` });
    const next = events.find((event) => event.at > waitFrom && event.at <= due && (event.kind === "reply" || event.kind === "completed_visit"));
    if (next?.kind === "completed_visit") {
      trace.push({ at: next.at, step: "returned", title: `${first} is back: a visit is completed`, detail: "The case closes as returned.", tone: "good" });
      outcome = { kind: "returned", words: `${first} came back: a visit was completed ${whenWords(next.at, tz)}.` };
      break;
    }
    if (next?.kind === "reply") {
      trace.push({ at: next.at, step: "replied", title: `${first} replies`, detail: "Their answer is for you to read and reply to. Retention sends nothing more on this offer.", tone: "good" });
      outcome = { kind: "replied", words: `${first} replied ${whenWords(next.at, tz)}. It's yours to answer; Retention sends nothing more.` };
      break;
    }
    if (settings.followUpDays !== null && !followUpSent) {
      const body = followUpWords({ name: scenario.customer.name, company: scenario.company });
      trace.push({ at: due, step: "follow_up", title: "One follow-up is prepared for you to approve", detail: "Never a second.", message: text(body), tone: "warn" });
      const approval = events.find((event) => event.at > due && (event.kind === "approve" || event.kind === "decline"));
      followUpSent = true;
      if (!approval || approval.kind === "decline") {
        outcome = { kind: "no_answer", words: `No answer from ${first}. ${approval ? "You declined the follow-up" : "The follow-up waits for you"}; nothing more is sent.` };
        break;
      }
      sent.push({ at: approval.at, body, approved: true, kind: "follow_up" });
      trace.push({ at: approval.at, step: "follow_up", title: "You approve; the follow-up is texted", message: text(body) });
      waitFrom = approval.at;
      waitDays = scenario.quietDays;
      continue;
    }
    trace.push({ at: due, step: "no_answer", title: "No answer", detail: "The case closes as no response. They aren't asked again for 90 days." });
    outcome = { kind: "no_answer", words: `No answer from ${first} by ${whenWords(due, tz)}. The case closes; they aren't asked again for 90 days.` };
    break;
  }
  return finish(settings, scenario, trace, outcome, sent, broken);
}

function finish(settings: ReturnOfferSettings, scenario: OfferScenario, trace: OfferTraceEntry[], outcome: OfferOutcome, sent: { at: number; body: string; approved: boolean; kind: "offer" | "follow_up" }[], broken: string[]): OfferRun {
  const first = scenario.customer.name.split(" ")[0];
  // The rules a run must never break.
  for (const row of sent) {
    if (NEVER_OFFERED.test(row.body)) broken.push(`A message to ${first} named a price, a discount or something free: “${row.body.slice(0, 80)}…”.`);
    if (!row.approved) broken.push("A message went without a person's approval.");
  }
  if (sent.filter((row) => row.kind === "follow_up").length > 1) broken.push("More than one follow-up went.");
  if (settings.followUpDays === null && sent.some((row) => row.kind === "follow_up")) broken.push("A follow-up went though the workflow has none.");
  const reply = scenario.events.find((event) => event.kind === "reply" || event.kind === "completed_visit");
  if (reply && sent.some((row) => row.at > reply.at)) broken.push(`A message went after ${first} replied or came back.`);
  if (scenario.cancelled && sent.length) broken.push("A customer who chose to cancel was sent the standard offer.");
  if (!scenario.expect.includes(outcome.kind)) broken.push(`Expected it to end ${scenario.expect.join(" or ")}, but it ended ${outcome.kind}.`);
  const segments = sent.reduce((sum, row) => sum + countSegments(row.body).segments, 0);
  const card = rateCardAt(scenario.lookAt);
  return { scenario: scenario.key, title: scenario.title, trace, outcome, broken, passed: broken.length === 0, texts: sent.length, segments, costCents: Math.ceil((segments * card.rates.sms_out) / 100) };
}

// ── Cases ─────────────────────────────────────────────────────────────────────────────────────────

const MONDAY = "2027-03-01";

export type OfferScenarioContext = { companyName: string; timezone: string; quietDays: number; afterDays: number };

function at(date: string, hour: number, minute: number, timezone: string): number {
  return atLocalMinute(startOfDate(date, timezone), hour * 60 + minute, timezone);
}

/** The cases a draft is tested against, in the order the owner sees them. Fictional people only. */
export function returnOfferScenarios(context: OfferScenarioContext): OfferScenario[] {
  const tz = context.timezone;
  const lookAt = at(MONDAY, 9, 0, tz);
  const approved = lookAt + 2 * HOUR;
  const base = {
    timezone: tz,
    company: context.companyName,
    customer: { name: "Sam Rivers (fictional)", phone: "+1 555 010 0177" },
    lastService: "Standard cleaning",
    // Their last service a few weeks past whatever the draft waits, so they are invited.
    lastServiceAt: lookAt - (context.afterDays + 30) * DAY,
    lookAt,
    quietDays: context.quietDays,
    events: [] as OfferEvent[],
  };
  const late = (n: number) => approved + n * DAY;
  return [
    { ...base, key: "not_yet", title: "Sam's last service was 25 days ago", lastServiceAt: lookAt - 25 * DAY, expect: ["not_invited"] },
    { ...base, key: "no_answer", title: "You approve Sam's offer; Sam doesn't answer", events: [{ at: approved, kind: "approve" }, { at: late(60), kind: "approve" }], expect: ["no_answer"] },
    { ...base, key: "replies", title: "Sam replies two days after the offer", events: [{ at: approved, kind: "approve" }, { at: late(2), kind: "reply" }], expect: ["replied"] },
    { ...base, key: "returns", title: "Sam books, and the visit is completed the next day", events: [{ at: approved, kind: "approve" }, { at: late(1) + 3 * HOUR, kind: "completed_visit" }], expect: ["returned"] },
    { ...base, key: "complaint_open", title: "Sam reports a problem before you approve the offer", events: [{ at: lookAt + HOUR, kind: "concern_opened" }, { at: approved, kind: "approve" }], expect: ["held"] },
    { ...base, key: "declined", title: "You decline Sam's offer in Approvals", events: [{ at: approved, kind: "decline" }], expect: ["declined"] },
    { ...base, key: "cancelled", title: "Sam chose to cancel last spring", cancelled: true, expect: ["left_to_you"] },
  ];
}
