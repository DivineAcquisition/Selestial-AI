/**
 * The Test run for "Cover a cleaner callout" (docs/workflows/03-callout-cover.md §Test run). A virtual clock walks
 * a fictional visit through the cover sequence and records every step. It decides with the functions the live
 * sequence uses: the eligibility rules and ranking (lib/dispatch/eligibility.ts), the owner's rule
 * (lib/dispatch/coverRule.ts: window, asks, deadlines, the words of the alert and of Care's draft), the offer
 * text (lib/dispatch/sms.ts) and the quiet-hours clock. convex/workflowsOakStreet.test.ts runs the same visit
 * through the real functions and checks both tell the same story.
 *
 * Nothing here reads or writes a record, sends, schedules, charges or calls a model: it is a pure function of
 * the scenario. Links are shown as "[secure link]", never a real token.
 */
import { askLimit, attemptsLeft, careUpdateDraft, coverAttempts, exhaustedWords, inCoverWindow, outcomeWords, respondByFor, type PinnedRule } from "../dispatch/coverRule";
import { DISPATCH_RULES, rankCleaners, type CleanerFacts, type Ended, type JobFacts } from "../dispatch/eligibility";
import { confirmedSms, offerSms } from "../dispatch/sms";
import { countSegments } from "../messagingBilling/segments";
import { rateCardAt } from "../messagingBilling/rates";
import { quietUntil } from "../messaging/policy";
import { toRule, type CalloutSettings } from "./callout";

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
/** A link as long as a real one, for counting segments. The preview shows "[secure link]" instead. */
const SAMPLE_LINK = `https://selestial.io/c/offer/${"x".repeat(43)}`;

export type Level = "off" | "propose" | "execute_and_report" | "execute";

export type SimCleaner = {
  id: string;
  name: string;
  /** Their facts for this visit, as Dispatch would read them. `endedForJob` is worked out as the run goes. */
  facts: Omit<CleanerFacts, "id" | "name" | "endedForJob">;
  /**
   * What they do when asked: answer so many minutes after the text reaches them, or, with `afterDeadline`, so many
   * minutes after their offer has already expired. Absent: they never answer.
   */
  answer?: { kind: "accept" | "decline"; afterMinutes: number; afterDeadline?: boolean };
};

export type Scenario = {
  key: string;
  title: string;
  /** What this case tests, for the owner. */
  about: string;
  company: { name: string; timezone: string; senderReady: boolean; quietHours?: { start: string; end: string; appliesToOperational: boolean } };
  levels: { cover: Level; urgentHire: Level; broadcast: Level };
  broadcast: { enabled: boolean; size: number };
  job: { startsAt: number; endsAt: number; serviceType: string; customerName: string; street: string; city: string; postalCode: string; requiredSkills: string[]; payCents: number };
  /** The confirmed cleaner drops out. `again` reports the same drop-out a second time. */
  drop: { at: number; cleanerName: string; again?: number };
  cleaners: SimCleaner[];
  /** A person assigns someone by hand at this time. */
  manual?: { at: number; cleanerName: string };
  /** When cover is set to Ask me first: the owner approves each proposal this many minutes after it is raised, or never. */
  approveAfterMinutes?: number | null;
  /** What a correct run ends in, for this case. */
  expect: Outcome["kind"][];
};

export type TraceEntry = {
  at: number;
  /** The step on the map this belongs to. */
  step: "lost" | "regular" | "find" | "approve" | "offer" | "wait" | "covered" | "care" | "you" | "hire" | "stopped" | "held" | "unresolved";
  title: string;
  detail?: string;
  /** What the person receiving it would read, with the link shown as "[secure link]". */
  message?: { to: string; channel: "sms"; body: string; segments: number };
  tone?: "neutral" | "good" | "warn" | "bad";
};

export type Outcome = {
  kind: "covered" | "unresolved" | "with_person" | "stopped" | "regular";
  /** One sentence the owner reads. */
  words: string;
};

export type Run = {
  scenario: string;
  title: string;
  trace: TraceEntry[];
  outcome: Outcome;
  /** Rules a run must never break. Each one broken is listed. */
  broken: string[];
  passed: boolean;
  texts: number;
  segments: number;
  /** Estimated messaging cost in cents, rounded up, at the rate card in force. Test runs themselves cost nothing. */
  costCents: number;
};

type SimAssignment = {
  cleanerId: string;
  status: "offered" | "accepted" | "declined" | "expired" | "cancelled";
  endCause?: "sending_blocked" | "job_covered" | "undelivered";
  offeredAt: number;
  sentAt: number | null;
  respondBy: number;
  coverageRequestId: string;
};

const REQUEST = "request";

function messageOf(to: string, body: string): NonNullable<TraceEntry["message"]> {
  return { to, channel: "sms", body: body.replace("{link}", "[secure link]"), segments: countSegments(body.replace("{link}", SAMPLE_LINK)).segments };
}

function ended(rows: SimAssignment[], cleanerId: string): Ended | null {
  const mine = rows.filter((row) => row.cleanerId === cleanerId);
  if (mine.some((row) => row.status === "declined")) return "declined";
  if (mine.some((row) => row.status === "expired")) return "expired";
  if (mine.some((row) => row.status === "cancelled" && row.endCause === "undelivered")) return "unreachable";
  return null;
}

/**
 * Runs one scenario against a draft. The draft's settings become the rule the lost place is covered under, as
 * publishing would make them.
 */
export function simulate(settings: CalloutSettings, scenario: Scenario): Run {
  const tz = scenario.company.timezone;
  const company = { name: scenario.company.name, timezone: tz };
  const jobRecord = { startsAt: scenario.job.startsAt, endsAt: scenario.job.endsAt, serviceType: scenario.job.serviceType, arrivalWindowMinutes: 0, requiredCrew: 1 };
  const property = { address: { line1: scenario.job.street, city: scenario.job.city, region: "", postalCode: scenario.job.postalCode } };
  const rule: PinnedRule = { ...toRule(settings), revision: -1 };
  const trace: TraceEntry[] = [];
  const rows: SimAssignment[] = [];
  const broken: string[] = [];
  const log = (entry: TraceEntry) => trace.push(entry);
  const name = (id: string) => scenario.cleaners.find((row) => row.id === id)?.name ?? "A cleaner";
  // Under the rule, someone who has cleaned this home comes first, as in coverJob.
  const jobFacts: JobFacts = { span: { startsAt: scenario.job.startsAt, endsAt: scenario.job.endsAt }, requiredSkills: scenario.job.requiredSkills, postalCode: scenario.job.postalCode, timezone: tz, travelBufferMinutes: 30, ...(inCoverWindow(rule, scenario.drop.at, scenario.job.startsAt) ? { preferSameHome: true } : {}) };
  let texts = 0;
  let segments = 0;
  const text = (to: string, body: string) => {
    const message = messageOf(to, body);
    texts += 1;
    segments += message.segments;
    return message;
  };
  const finish = (outcome: Outcome): Run => {
    // In time order (a late answer is noted when the run ends); entries at the same moment keep the order they happened in.
    trace.sort((a, b) => a.at - b.at);
    // Rules every run must keep, whatever the case.
    const offered = rows.map((row) => row.cleanerId);
    if (new Set(offered).size !== offered.length) broken.push("A cleaner was asked twice for the same place.");
    if (settings.maxAttempts !== null && coverAttempts(rows, new Set([REQUEST])).length > settings.maxAttempts) {
      broken.push(`More than ${settings.maxAttempts} cleaners were asked.`);
    }
    if (rows.some((row) => row.respondBy > scenario.job.startsAt)) broken.push("An offer was open past the visit's start.");
    const cares = trace.filter((row) => row.step === "care");
    if (cares.length > 1) broken.push("Care was asked for the customer's update more than once.");
    if (cares.length > 0 && (!settings.careUpdate || outcome.kind !== "covered")) broken.push("Care was asked for an update without confirmed cover.");
    const coveredAt = trace.find((row) => row.step === "covered" || row.step === "stopped")?.at;
    if (coveredAt !== undefined && rows.some((row) => row.offeredAt > coveredAt)) broken.push("A cleaner was asked after the place was filled.");
    if (!scenario.expect.includes(outcome.kind)) broken.push(`Expected the run to end ${scenario.expect.join(" or ")}, but it ended ${outcome.kind}.`);
    const card = rateCardAt(scenario.drop.at);
    return { scenario: scenario.key, title: scenario.title, trace, outcome, broken, passed: broken.length === 0, texts, segments, costCents: Math.ceil((segments * card.rates.sms_out) / 100) };
  };

  // 1. The drop-out. One coverage request per lost place: a repeat report of the same drop-out finds it.
  let now = scenario.drop.at;
  log({ at: now, step: "lost", title: `${scenario.drop.cleanerName} dropped out`, detail: `The ${scenario.job.serviceType.toLowerCase()} at ${scenario.job.street} on ${whenWords(scenario.job.startsAt, tz)} has an open place. Its time stays as the customer booked it.`, tone: "warn" });
  if (scenario.drop.again !== undefined) {
    log({ at: scenario.drop.again, step: "lost", title: "The same drop-out was reported again", detail: "It found the cover already under way and started nothing new.", tone: "neutral" });
  }
  if (!inCoverWindow(rule, now, scenario.job.startsAt)) {
    log({ at: now, step: "regular", title: "Offered like any open visit", detail: `The drop-out came more than ${settings.withinHours} hours before the visit, so Dispatch offers it at its regular offer window, with no limit on asks.`, tone: "neutral" });
    return finish({ kind: "regular", words: "Earlier than your callout window: Dispatch offers the visit like any open one." });
  }

  const manualAt = scenario.manual?.at ?? Number.POSITIVE_INFINITY;
  const lateAnswers: { at: number; cleanerId: string }[] = [];
  let sendingBlocked = false;
  // Several cleaners at once, as the live sequence does when the owner allows it (never while each offer needs approval).
  const broadcastOn = scenario.broadcast.enabled && scenario.levels.cover !== "propose" && (scenario.levels.broadcast === "execute" || scenario.levels.broadcast === "execute_and_report");
  const answerAt = (row: SimAssignment): number => {
    const answer = scenario.cleaners.find((cleaner) => cleaner.id === row.cleanerId)?.answer;
    if (!answer || row.sentAt === null) return Number.POSITIVE_INFINITY;
    return answer.afterDeadline ? row.respondBy + 1 + answer.afterMinutes * MINUTE : row.sentAt + answer.afterMinutes * MINUTE;
  };

  /** Dispatch looks at the visit, as it does after every change: offers up to what is allowed, or alerts the owner. */
  const decide = (round: number): Outcome | null => {
    if (now >= scenario.job.startsAt) {
      log({ at: now, step: "you", title: "The visit's start time came with no cleaner", detail: "It comes to you to decide.", tone: "bad" });
      return { kind: "unresolved", words: "The visit started with nobody on it." };
    }
    if (scenario.levels.cover === "off") {
      log({ at: now, step: "you", title: "Comes to you", detail: "Dispatch isn't allowed to find cover (Permissions › Find cover for a visit is Off).", tone: "warn" });
      return { kind: "with_person", words: "Finding cover is switched off for Dispatch, so the visit came to you." };
    }
    const facts: CleanerFacts[] = scenario.cleaners.map((row) => ({ ...row.facts, id: row.id, name: row.name, endedForJob: ended(rows, row.id) }));
    const { candidates, excluded } = rankCleaners(facts, jobFacts, DISPATCH_RULES);
    const asked = coverAttempts(rows, new Set([REQUEST]));
    const left = attemptsLeft(askLimit([rule]), asked.length, 0);
    const openCount = rows.filter((row) => row.status === "offered").length;
    let wanted = broadcastOn ? Math.min(candidates.length, scenario.broadcast.size) - openCount : 1 - openCount;
    if (left !== null) wanted = Math.min(wanted, left);
    const offeredIds = new Set(rows.map((row) => row.cleanerId));
    const picks = candidates.filter((row) => !offeredIds.has(row.cleanerId) && row.pay.ok).slice(0, Math.max(0, wanted));
    if (round === 0) {
      log({
        at: now,
        step: "find",
        title: candidates.length === 0 ? "Nobody eligible is free" : `${candidates.length} eligible ${candidates.length === 1 ? "cleaner" : "cleaners"}, best first`,
        detail: candidates.length ? candidates.map((row) => {
                const home = row.priorVisitsAtProperty ?? row.priorVisitsForCustomer;
                return `${row.name}: ${home > 0 ? `cleaned this home ${home} ${home === 1 ? "time" : "times"}` : "new to this home"}`;
              }).join("; ") + "." : excluded.map((row) => `${row.name} ${row.reason}`).join("; ") + ".",
        tone: candidates.length ? "neutral" : "warn",
      });
    }
    if (picks.length === 0) {
      if (openCount > 0) return null;
      const exhausted = left === 0 && asked.length > 0;
      const decideBy = whenWords(Math.max(scenario.job.startsAt, now), tz);
      const words = exhausted
        ? exhaustedWords({ asked: asked.map((id) => ({ name: name(id), outcome: outcomeWords(rows.filter((row) => row.cleanerId === id).slice(-1)[0]) })), maxAttempts: settings.maxAttempts!, decideBy })
        : `Nobody else can be asked. Assign a cleaner yourself by ${decideBy}. The visit keeps its time; nothing was moved.`;
      log({ at: now, step: "you", title: exhausted ? `Alerted you: ${asked.length} asked, none took it` : "Alerted you: nobody left to ask", detail: words, tone: "bad" });
      if (scenario.levels.urgentHire === "execute" || scenario.levels.urgentHire === "execute_and_report") {
        log({ at: now, step: "hire", title: "Asked Recruiter for an urgent hire", detail: "Recruiter looks for someone who can be made ready in time, or says nobody can.", tone: "neutral" });
      }
      return { kind: "unresolved", words: exhausted ? `${asked.length} cleaners were asked and none took it, so you were alerted with each one and the deadline.` : "Nobody eligible could be asked, so you were alerted." };
    }

    for (const next of picks) {
      let at = now;
      if (scenario.levels.cover === "propose") {
        log({ at, step: "approve", title: `Asked you first: offer cover to ${next.name}?`, detail: "Your permission for finding cover is Ask me first.", tone: "neutral" });
        if (scenario.approveAfterMinutes === null || scenario.approveAfterMinutes === undefined) {
          log({ at, step: "held", title: "Waiting for your decision", detail: "Nothing is offered until you approve. A proposal nobody decides is never treated as approved.", tone: "warn" });
          return { kind: "with_person", words: "Waiting for your approval before anyone is asked." };
        }
        at += scenario.approveAfterMinutes * MINUTE;
        now = at;
        log({ at, step: "approve", title: "You approved", tone: "good" });
      }

      // The offer. Its text goes now, or when quiet hours end if the company applies them to work texts.
      let respondBy = respondByFor(at, settings.offerMinutes, scenario.job, false);
      const row: SimAssignment = { cleanerId: next.cleanerId, status: "offered", offeredAt: at, sentAt: at, respondBy, coverageRequestId: REQUEST };
      rows.push(row);
      const payCents = next.pay.ok ? next.pay.payCents : scenario.job.payCents;
      if (!scenario.company.senderReady) {
        sendingBlocked = true;
        row.sentAt = null;
        log({ at, step: "offer", title: `Offer to ${next.name} recorded, but its text was refused`, detail: "Your texting sender isn't ready, which stops every text. One task tells you texts aren't going out.", tone: "bad" });
        continue;
      }
      const quiet = scenario.company.quietHours;
      const until = quiet && quiet.appliesToOperational ? quietUntil(at, tz, quiet) : null;
      if (until !== null) {
        // The cleaner gets the whole window from when the text actually goes, up to the visit's start.
        row.sentAt = until;
        respondBy = Math.min(until + settings.offerMinutes * MINUTE, scenario.job.startsAt);
        row.respondBy = respondBy;
        const message = text(next.name, offerSms({ company, job: jobRecord, property, assignment: { payCents, respondBy, role: "lead" }, backup: true }));
        log({ at, step: "offer", title: `Offer to ${next.name} held for quiet hours`, detail: `Your quiet hours apply to work texts, so it goes at ${clockWords(until, tz)}. ${next.name} still gets the full ${settings.offerMinutes} minutes.`, tone: "neutral" });
        log({ at: until, step: "offer", title: `Texted ${next.name}`, detail: `Answer due ${clockWords(respondBy, tz)}.`, message, tone: "neutral" });
        continue;
      }
      const body = offerSms({ company, job: jobRecord, property, assignment: { payCents, respondBy, role: "lead" }, backup: true });
      log({ at, step: "offer", title: `Texted ${next.name}`, detail: `Answer due ${clockWords(respondBy, tz)}.`, message: text(next.name, body), tone: "neutral" });
    }
    return null;
  };

  /** Ends the run when the place is filled: every other open offer is withdrawn, as the live acceptance does. */
  const withdrawOthers = (keep: SimAssignment | null) => {
    for (const row of rows) {
      if (row === keep || row.status !== "offered") continue;
      row.status = "cancelled";
      row.endCause = "job_covered";
      log({ at: now, step: "wait", title: `${name(row.cleanerId)}'s offer was withdrawn`, detail: "The place was filled, so the offer's link closed and they were told.", tone: "neutral" });
    }
  };

  for (let round = 0; round < 200; round += 1) {
    const decided = decide(round);
    if (decided) return finish(decided);
    const open = rows.filter((row) => row.status === "offered");
    if (open.length === 0) {
      broken.push("Dispatch neither asked anyone nor alerted you.");
      return finish({ kind: "unresolved", words: "The run stopped without an answer." });
    }
    // Wait for the first thing to happen: an answer in time, a deadline, or a person filling the place by hand.
    type Next = { at: number; kind: "answer" | "deadline"; row: SimAssignment } | { at: number; kind: "manual" };
    const events: Next[] = [];
    for (const row of open) {
      const answer = answerAt(row);
      if (answer <= row.respondBy) events.push({ at: answer, kind: "answer", row });
      else {
        events.push({ at: row.respondBy + 1, kind: "deadline", row });
        if (answer !== Number.POSITIVE_INFINITY && !lateAnswers.some((late) => late.cleanerId === row.cleanerId)) lateAnswers.push({ at: answer, cleanerId: row.cleanerId });
      }
    }
    if (manualAt !== Number.POSITIVE_INFINITY) events.push({ at: manualAt, kind: "manual" });
    const event = events.sort((a, b) => a.at - b.at)[0];
    now = event.at;
    if (event.kind === "manual") {
      log({ at: now, step: "stopped", title: `You assigned ${scenario.manual!.cleanerName} yourself`, detail: "Every open offer was withdrawn and its link closed. Dispatch stopped.", tone: "good" });
      withdrawOthers(null);
      return finish({ kind: "stopped", words: "You filled the place yourself, so Dispatch stopped and sent nothing more." });
    }
    const row = event.row;
    const cleaner = scenario.cleaners.find((entry) => entry.id === row.cleanerId)!;
    if (event.kind === "answer") {
      if (cleaner.answer!.kind === "decline") {
        row.status = "declined";
        log({ at: now, step: "wait", title: `${cleaner.name} declined`, detail: "Dispatch moves on at once.", tone: "neutral" });
        continue;
      }
      row.status = "accepted";
      const confirm = text(cleaner.name, confirmedSms({ company, job: jobRecord }));
      log({ at: now, step: "covered", title: `${cleaner.name} accepted`, detail: "Checked again at that moment: still free, still eligible, and the place still open. The visit is fully staffed.", message: confirm, tone: "good" });
      text(cleaner.name, `${company.name}: your checklist for this visit. Tick each one off as you go: {link}`);
      withdrawOthers(row);
      if (settings.careUpdate) {
        const draft = careUpdateDraft({ customerFirstName: scenario.job.customerName.split(" ")[0], when: whenWords(scenario.job.startsAt, tz), cleanerFirstName: cleaner.name.split(" ")[0], companyName: company.name });
        log({ at: now, step: "care", title: "Care drafted an update for the customer", detail: `Waiting for your review in Care's queue. Nothing is sent until a person sends it. Draft: "${draft}"`, tone: "neutral" });
      }
      for (const late of lateAnswers) {
        log({ at: late.at, step: "wait", title: `${name(late.cleanerId)} answered after the deadline`, detail: "Not counted: the offer had expired and its link was closed.", tone: "neutral" });
      }
      return finish({ kind: "covered", words: `${cleaner.name} took the visit at the same time${settings.careUpdate ? ", and Care's update for the customer is waiting for your review" : ""}.` });
    }
    // The deadline passed with no answer.
    if (sendingBlocked) {
      row.status = "cancelled";
      row.endCause = "sending_blocked";
      log({ at: now, step: "you", title: "Comes to you: Dispatch's texts aren't going out", detail: "The offer was never texted, so it ended without counting against anyone. Dispatch asks nobody else until sending is fixed, so it doesn't burn through your team.", tone: "bad" });
      return finish({ kind: "with_person", words: "Your texting isn't ready, so nobody was asked and the visit came to you." });
    }
    row.status = "expired";
    log({ at: now, step: "wait", title: `${cleaner.name} didn't answer in time`, detail: "The offer expired and its link closed.", tone: "neutral" });
  }
  broken.push("The run did not finish.");
  return finish({ kind: "unresolved", words: "The run did not finish." });
}

/** The most a run under these settings can take before it either covers the place or alerts the owner. */
export function longestWait(settings: CalloutSettings, eligible: number): number {
  const asks = settings.maxAttempts === null ? eligible : Math.min(eligible, settings.maxAttempts);
  return asks * settings.offerMinutes * MINUTE;
}

export function whenWords(at: number, timezone: string): string {
  return new Intl.DateTimeFormat("en-US", { timeZone: timezone, weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }).format(new Date(at));
}

export function clockWords(at: number, timezone: string): string {
  return new Intl.DateTimeFormat("en-US", { timeZone: timezone, hour: "numeric", minute: "2-digit" }).format(new Date(at));
}

export { HOUR, MINUTE };
