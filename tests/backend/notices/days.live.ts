/**
 * Two days of visits for several companies at once, on a real Convex backend with its own scheduler, clocked jobs and
 * conflict retries, and compared afterwards with a separate record of what each person should have been sent
 * (tests/stress/notificationsModel.ts). What was sent is read from the providers' side, not from the product.
 *
 * People act through the product's own functions: Owners and Managers signed in, cleaners through their private links,
 * STOP and delivery reports as signed webhooks. Everything is asked at least twice, much of it at the same instant. In the
 * middle the texting service goes down for twenty minutes, and the backend itself is killed while it is sending.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { api, internal } from "../../../convex/_generated/api";
import type { Doc, Id } from "../../../convex/_generated/dataModel";
import type { T } from "../../harness";
import { dice, expected, REACH, SCRIPTS, type Level, type Range, type Reach, type Script, type Told } from "../../stress/notificationsModel";
import { spawn } from "node:child_process";
import { NAME } from "./container";
import type { Handed } from "./providers";
import { HOUR, line, live, MINUTE, sleep, type Live } from "./world";

const SEEDS = (process.env.NOTICE_SEEDS ?? "1").split(",").map(Number);
const VISITS = Math.min(45, Math.max(8, Number(process.env.NOTICE_VISITS ?? 24)));
const AT_ONCE = Number(process.env.NOTICE_AT_ONCE ?? 24);
const REPORT = process.env.NOTICE_REPORT;
if (REPORT) mkdirSync(REPORT, { recursive: true });

/** Two companies in each place. The two have the same clients, by number and address, and the same cleaners. */
const PLACES = [
  { timezone: "America/New_York", region: "NY", postal: "10001" },
  { timezone: "America/Los_Angeles", region: "CA", postal: "90012" },
] as const;
const NAMES = ["Cedar Lane Cleaning", "Harbor and Pine Home Care", "Juniper Street Maids", "Blue Finch Cleaning"];
const LEVELS: Level[] = ["propose", "execute", "execute_and_report", "off"];

type As = ReturnType<T["withIdentity"]>;
type Company = { index: number; id: Id<"companies">; name: string; as: As; manager: As; level: Level; timezone: string; smsNumber: string };
/** When something was asked and when it was answered: it took effect somewhere between. */
type Span = { from: number; to: number };
type Visit = {
  n: number;
  company: Company;
  jobId: Id<"jobs">;
  assignmentId: Id<"assignments">;
  token: string;
  crewPhone: string;
  phone: string | null;
  email: string | null;
  script: Script;
  reach: Reach;
  reportBeforeMorning: boolean;
  times: (Span & { startsAt: number })[];
  cancelled: Span | null;
  stopped: Span | null;
  arrived: Span | null;
  told: Told;
};
type Step = { at: number; visit: Visit; what: string; run: () => Promise<unknown> };

const share = (sorted: number[], p: number) => sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * p))] ?? 0;
/** A wall-clock time in a zone, from the zone's own offset that day and not with the product's helpers. */
function atLocal(date: string, hour: number, timezone: string): number {
  const guess = Date.parse(`${date}T00:00:00Z`) + hour * HOUR;
  const parts = Object.fromEntries(new Intl.DateTimeFormat("en-US", { timeZone: timezone, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" }).formatToParts(new Date(guess)).map((part) => [part.type, part.value]));
  return guess - (Date.parse(`${parts.year}-${parts.month}-${parts.day}T${parts.hour}:${parts.minute}:00Z`) - guess);
}
/** So many at a time, each as soon as there is room. */
async function crowd<A>(items: A[], width: number, work: (item: A) => Promise<unknown>) {
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(width, items.length) }, async () => {
    while (next < items.length) await work(items[next++]!);
  }));
}

async function world(w: Live, seed: number, S: number) {
  const roll = dice(seed);
  const companies: Company[] = [];
  for (let index = 0; index < PLACES.length * 2; index += 1) {
    const place = PLACES[index % PLACES.length]!;
    const who = `nstress-${seed}-${index}`;
    const c = await w.company(who, NAMES[index]!, { timezone: place.timezone });
    await w.inside("mutation", "branches", { companyId: c.companyId, names: ["North", "South"] });
    const manager = await w.member(c.as, c.companyId, `${who}-manager`, "manager");
    const level = LEVELS[(index + (seed === 1 ? 0 : roll.int(4))) % 4]!;
    await c.as.mutation(api.permissions.set, { companyId: c.companyId, action: "dispatch.notify_running_late", level });
    const on = { enabled: true };
    await w.inside("mutation", "choose", { companyId: c.companyId, state: "on", rules: { reminder_day_before: on, reminder_morning: on, reminder_arrival: on, on_the_way: on, arrived: on, running_late: on, visit_summary: on, report_approved: on } });
    companies.push({ index, id: c.companyId, name: c.name, as: c.as, manager, level, timezone: c.timezone, smsNumber: c.smsNumber });
  }
  const reaches = Object.keys(REACH) as Reach[];
  const visits: Visit[] = [];
  await Promise.all(companies.map(async (c) => {
    const place = c.index % PLACES.length;
    const pair = dice(seed * 31 + place);
    const own = dice(seed * 131 + c.index);
    const rows = Array.from({ length: VISITS }, (_, n) => {
      const reach = seed === 1 ? reaches[n % reaches.length]! : (pair.next() < 0.45 ? "good" : pair.pick(reaches));
      const script = seed === 1 ? SCRIPTS[(Math.floor(n / reaches.length) * 3 + n + c.index) % SCRIPTS.length]! : own.pick(SCRIPTS);
      const { tail, email } = REACH[reach];
      return { n, reach, script, ...reachOf(place, n, tail, email), crewPhone: crewPhone(n), reportBeforeMorning: own.next() < 0.5 };
    });
    const made: { jobId: Id<"jobs">; assignmentId: Id<"assignments">; token: string }[] = [];
    for (let i = 0; i < rows.length; i += 15)
      made.push(...(await w.inside<typeof made>("mutation", "visits", { companyId: c.id, place: { region: PLACES[place]!.region, postal: PLACES[place]!.postal }, rows: rows.slice(i, i + 15).map((row) => ({ n: row.n, name: `Maya ${String.fromCharCode(65 + (row.n % 26))}. ${row.n}`, phone: row.phone, email: row.email, crewPhone: row.crewPhone, startsAt: S })) })));
    rows.forEach((row, i) => visits.push({ company: c, ...made[i]!, n: row.n, crewPhone: row.crewPhone, phone: row.phone, email: row.email, script: row.script, reach: row.reach, reportBeforeMorning: row.reportBeforeMorning, times: [{ from: 0, to: 0, startsAt: S }], cancelled: null, stopped: null, arrived: null, told: expected(row.script, row.reach, c.level, { ...row, lostAnswersSettled: true }) }));
  }));
  return { companies, visits, roll };
}
const crewPhone = (n: number) => `+1555200${5000 + n}`;
const reachOf = (place: number, n: number, tail: string | null, email: boolean) => ({ phone: tail === "none" ? null : tail === null ? `+1${600 + place}555${1000 + n}` : `+1${600 + place}${200 + n}${tail}`, email: email ? `c${n}@p${place}.test` : null });
function plan(w: Live, visits: Visit[], roll: ReturnType<typeof dice>, count: { asked: number; duplicates: number }) {
  const steps: Step[] = [];
  const { t, now } = w;
  const during = async (work: () => Promise<unknown>): Promise<Span> => {
    const from = now();
    await work();
    return { from, to: now() };
  };
  for (const visit of visits) {
    const { company: c, jobId, token } = visit;
    const S = visit.times[0]!.startsAt;
    const add = (at: number, what: string, run: () => Promise<unknown>, times = 1) => {
      for (let i = 0; i < times; i += 1) {
        steps.push({ at, visit, what, run });
        count.asked += 1;
        if (i > 0) count.duplicates += 1;
      }
    };
    /** Besides the backend's own round every five minutes, which looks at the same visits at the same moment. */
    const look = (at: number, times = 2) => add(at, "remind", () => t.mutation(internal.notices.remind, { jobId }), times);
    const move = (at: number, by: number, times = 1) =>
      add(at, "move", async () => {
        const job = (await c.as.query(api.jobs.get, { companyId: c.id, jobId })).job;
        if (job.status !== "scheduled") return;
        const to = { startsAt: S + by, endsAt: S + by + 2 * HOUR };
        if (job.startsAt === to.startsAt) return;
        const preview = await c.as.query(api.jobs.reschedulePreview, { companyId: c.id, jobId, ...to });
        const span = await during(() => c.as.mutation(api.jobs.reschedule, { companyId: c.id, jobId, ...to, version: preview.version, client: "notify" }));
        visit.times.push({ ...span, startsAt: to.startsAt });
      }, times);
    const cancel = (at: number, times = 2) =>
      add(at, "cancel", async () => {
        const span = await during(() => (roll.next() < 0.5 ? c.as : c.manager).mutation(api.jobs.cancel, { companyId: c.id, jobId, reason: "Client asked", client: "notify" }));
        visit.cancelled ??= span;
      }, times);
    /** STOP from their phone to this company's number, delivered three times. The other company's number isn't told. */
    const stop = (at: number) =>
      add(at, "stop", async () => {
        if (visit.phone) visit.stopped ??= await during(() => w.out.textIn(visit.phone!, c.smsNumber, "STOP", 3));
      });
    const report = (at: number) =>
      add(at, "report", async () => {
        const mine = w.out.owed.filter((row) => row.to === visit.phone && row.from === c.smsNumber);
        for (const row of mine) w.out.owed.splice(w.out.owed.indexOf(row), 1);
        await Promise.all(mine.map((row) => w.out.report(row, 10)));
      });

    if (visit.script === "race") {
      const at = S - 24 * HOUR;
      look(at);
      move(at, HOUR);
      cancel(at);
      stop(at);
      continue;
    }
    look(S - 24 * HOUR);
    look(S - 23.5 * HOUR);
    if (visit.reach === "slowReport") report(visit.reportBeforeMorning ? S - 18 * HOUR : S + 5 * HOUR);
    if (visit.script === "moved") move(S - 20 * HOUR, HOUR, 2);
    if (visit.script === "movedBack") {
      move(S - 20 * HOUR, HOUR);
      move(S - 19 * HOUR, 0);
    }
    const day = new Date(S - 24 * HOUR).toISOString().slice(0, 10);
    const night = atLocal(day, 23, c.timezone);
    if (visit.script === "movedTwiceAtNight") {
      move(night, HOUR);
      move(night + 20 * MINUTE, 2 * HOUR);
    }
    if (visit.script === "cancelled") cancel(S - 20 * HOUR);
    if (visit.script === "cancelledAtNight" || visit.script === "stopAtNight") cancel(night);
    if (visit.script === "stopAtNight") stop(night + 5 * HOUR);
    if (visit.script.startsWith("cancelled") || visit.script === "stopAtNight") {
      look(S - 4 * HOUR);
      look(S - HOUR);
      continue;
    }
    const later = visit.script === "moved" ? HOUR : visit.script === "movedTwiceAtNight" ? 2 * HOUR : 0;
    look(S + later - 4 * HOUR);
    look(S + later - HOUR);
    if (visit.script.startsWith("moved")) continue;

    // The day itself, from the cleaner's own page. Each button is pressed twice.
    const late = visit.script !== "plain";
    let arrives = S + 5 * MINUTE;
    if (!late) add(S - 30 * MINUTE, "depart", () => t.mutation(api.links.onMyWayJob, { token, etaMinutes: 25 }), 2);
    if (late) {
      add(S + 5 * MINUTE, "late", () => t.mutation(api.links.reportDelayJob, { token, etaMinutes: 60, reason: "Traffic" }), 2);
      arrives = S + 65 * MINUTE;
      if (visit.script === "lateTwice") {
        add(S + 9 * MINUTE, "late", () => t.mutation(api.links.reportDelayJob, { token, etaMinutes: 90, reason: "Still stuck" }));
        arrives = S + 98 * MINUTE;
      }
      if (visit.script === "lateThenArrives") arrives = S + 11 * MINUTE;
      else if (c.level === "propose") {
        const approve = (as: As) => async () => {
          const row = (await w.rows(c.id, "noticeObligations")).find((one) => one.jobId === jobId && one.state === "awaiting_approval");
          if (row) await as.mutation(api.notices.approve, { companyId: c.id, obligationId: row._id, seen: row.updatedAt });
        };
        add(S + 13 * MINUTE, "approve", approve(c.as));
        add(S + 13 * MINUTE, "approve", approve(c.manager));
      }
    }
    add(arrives, "arrive", async () => {
      const span = await during(() => t.mutation(api.links.checkInJob, { token }));
      visit.arrived ??= span;
    }, 2);
    add(arrives + 2 * HOUR, "submit", () => t.mutation(api.links.submitJob, { token, incomplete: false }));
    add(arrives + 2 * HOUR + 10 * MINUTE, "review", () => c.as.mutation(api.jobs.reviewCompletion, { companyId: c.id, jobId, decision: "close" }), 2);
  }
  return steps.sort((a, b) => a.at - b.at);
}

async function run(w: Live, seed: number) {
  const began = Date.now();
  // The visits are at one moment everywhere: 3 PM in New York, noon in Los Angeles, two days on. Four hours before is morning in both.
  const S = Math.ceil(w.now() / (24 * HOUR)) * 24 * HOUR + 24 * HOUR + 20 * HOUR;
  const { companies, visits, roll } = await world(w, seed, S);
  await w.allow([...new Set(visits.flatMap((visit) => [visit.phone, visit.email, visit.crewPhone]).filter((one) => one !== null))]);
  const count = { asked: 0, duplicates: 0 };
  const steps = plan(w, visits, roll, count);
  const built = Date.now();
  const took: Record<string, number[]> = {};
  const refused: Record<string, number> = {};
  const unexpected: string[] = [];
  let most = 0;
  // Down from the first arrivals for twenty minutes, on the backend's clock.
  const outage = { from: S + 4 * MINUTE, until: S + 24 * MINUTE };
  const killAt = S - 20 * HOUR;
  const downAsNeeded = (at: number) => (w.out.state.down = process.env.NOTICE_OUTAGE !== "off" && at >= outage.from && at < outage.until);
  let killed = 0;
  for (let i = 0; i < steps.length; ) {
    const { at } = steps[i]!;
    if (at >= outage.until && w.out.state.down) {
      await w.until(outage.until);
      downAsNeeded(outage.until);
    }
    await w.until(at);
    downAsNeeded(at);
    const batch: Step[] = [];
    while (i < steps.length && steps[i]!.at <= at) batch.push(steps[i++]!);
    most = Math.max(most, Math.min(batch.length, AT_ONCE));
    const work = crowd(batch, AT_ONCE, async (step) => {
      const from = Date.now();
      try {
        await step.run();
      } catch (error) {
        // A person told "somebody just did that" is right. Anything else is a fault.
        const words = (error as { data?: { message?: string } }).data?.message ?? (error as Error).message;
        refused[step.what] = (refused[step.what] ?? 0) + 1;
        if (!/already|can't be|cannot|no longer|changed since|closed|been cancelled|was cancelled|not waiting|conflict|finished|is completed|only a scheduled visit|only a visit that is underway/i.test(words)) unexpected.push(`${step.what} on ${step.visit.script}: ${words.slice(0, 220)}`);
      }
      (took[step.what] ??= []).push(Date.now() - from);
    });
    // Killed outright while people are pressing and texts are leaving, not asked to stop.
    if (at === killAt && process.env.NOTICE_KILL !== "off") {
      await sleep(250);
      spawn("docker", ["kill", NAME], { stdio: "ignore" }).on("exit", () => spawn("docker", ["start", NAME], { stdio: "ignore" }));
      killed += 1;
    }
    await work;
    await w.settled();
  }
  const worked = Date.now();
  const lastAt = w.now();
  await w.until(lastAt + 20 * HOUR);
  const drained = Date.now();
  const rows = { messages: [] as Doc<"messages">[], obligations: [] as Doc<"noticeObligations">[], tasks: [] as Doc<"tasks">[] };
  for (const c of companies) {
    rows.messages.push(...(await w.rows(c.id, "messages")));
    rows.obligations.push(...(await w.rows(c.id, "noticeObligations")));
    rows.tasks.push(...(await w.rows(c.id, "tasks")));
  }
  return { companies, visits, count, took, refused, unexpected, most, rows, outage, killed, S, failed: (await w.pending()).failed, seconds: { build: (built - began) / 1000, work: (worked - built) / 1000, drain: (drained - worked) / 1000 } };
}

const within = (n: number, [low, high]: Range) => n >= low && n <= high;

/** Every rule that must never break, each as the list of what broke it, with the visit to look at. */
function check(w: Live, seed: number, r: Awaited<ReturnType<typeof run>>) {
  const bad: Record<string, string[]> = { ledger: [], twice: [], wrongCompany: [], afterStop: [], staleTime: [], afterCancel: [], untrueLate: [], quietHours: [], leaks: [], stuck: [], tasks: [], unmetSilently: [], keys: [], crew: [], webhooks: [], elsewhere: [] };
  const mineOnly = new Set(r.companies.map((c) => c.id as string));
  const byId = new Map(r.rows.messages.map((row) => [row._id as string, row]));
  const obligations = new Map(r.rows.obligations.map((row) => [row._id as string, row]));
  const visitOf = new Map(r.visits.map((visit) => [visit.jobId as string, visit]));
  const companyOf = new Map(r.companies.map((c) => [c.id as string, c]));
  const where = (visit: Visit) => `seed ${seed}, company ${visit.company.index} (${visit.company.level}), visit ${visit.n}: ${visit.script} / ${visit.reach}`;
  const seen = new Map<string, number>();
  const taken: (Handed & { message: Doc<"messages"> })[] = [];
  const numbers = new Set(r.companies.map((c) => c.smsNumber));
  for (const row of w.out.handed) {
    if (row.result !== "taken") continue;
    const message = byId.get(row.key);
    if (!message) {
      if (numbers.has(row.from)) bad.twice!.push(`a ${row.channel} no message row asked for`);
      continue;
    }
    seen.set(row.key, (seen.get(row.key) ?? 0) + 1);
    taken.push({ ...row, message });
  }
  for (const [key, n] of seen) if (n > 1) bad.twice!.push(`message ${key} was taken ${n} times`);

  const got = new Map<string, Record<string, { sms: number; email: number }>>();
  for (const one of taken) {
    const { message } = one;
    const c = companyOf.get(message.companyId as string)!;
    const visit = message.jobId ? visitOf.get(message.jobId as string) : undefined;
    const words = `${one.subject}\n${one.body}\n${one.html}`;
    if (!words.includes(c.name) || r.companies.some((other) => other.id !== c.id && words.includes(other.name))) bad.wrongCompany!.push(`${c.name}: ${one.body.slice(0, 80)}`);
    if (one.channel === "sms" && one.from !== c.smsNumber) bad.wrongCompany!.push(`${c.name}: a text from another company's number`);
    if (/Gate code|\$\d|\b9100\b|undefined|\{[a-z_]+\}/.test(one.body)) bad.leaks!.push(one.body.slice(0, 120));
    if (one.channel === "sms" && /Powered by Selestial/i.test(one.body)) bad.leaks!.push(`a badge in a text: ${one.body.slice(0, 80)}`);
    if (!visit) continue;
    if (!mineOnly.has(message.companyId) || visit.company.id !== message.companyId) bad.wrongCompany!.push(where(visit));
    const at = message.attemptedAt ?? message.queuedAt;
    const client = message.customerId !== undefined;
    if (one.to !== (client ? (one.channel === "sms" ? visit.phone : visit.email) : visit.crewPhone)) bad.wrongCompany!.push(`${where(visit)}: sent to someone else`);
    if (!client) continue;
    const rule = obligations.get((message.obligationId as string) ?? "")?.rule;
    if (!rule) continue;
    const mine = got.get(visit.jobId) ?? {};
    (mine[rule] ??= { sms: 0, email: 0 })[one.channel] += 1;
    got.set(visit.jobId, mine);
    if (one.channel === "sms" && visit.stopped && at > visit.stopped.to) bad.afterStop!.push(`${where(visit)}: ${rule}`);
    // The time it was at when the message left, or either of two while a move was being made.
    if (message.visitAt !== undefined) {
      const settledAt = [...visit.times].reverse().find((time) => time.to <= at)!;
      const possible = [settledAt, ...visit.times.filter((time) => time.from <= at && at <= time.to)].map((time) => time.startsAt);
      if (!possible.includes(message.visitAt)) bad.staleTime!.push(`${where(visit)}: ${rule} named another time`);
    }
    if (visit.cancelled && at > visit.cancelled.to && rule !== "visit_cancelled") bad.afterCancel!.push(`${where(visit)}: ${rule}`);
    if ((rule === "running_late" || rule === "on_the_way" || rule.startsWith("reminder")) && visit.arrived && at > visit.arrived.to) bad.untrueLate!.push(`${where(visit)}: ${rule}`);
    const hour = Number(new Intl.DateTimeFormat("en-US", { timeZone: visit.company.timezone, hour: "numeric", hourCycle: "h23" }).format(new Date(one.at)));
    if (one.channel === "sms" && (hour < 8 || hour >= 21)) bad.quietHours!.push(`${where(visit)}: ${rule} at ${hour}:00`);
  }

  const open = (visit: Visit) => r.rows.tasks.filter((task) => task.about?.id === visit.jobId && task.status !== "done" && task.status !== "cancelled" && /^Tell /.test(task.title));
  let compared = 0;
  let lostToOutage = 0;
  let replacedInOutage = 0;
  for (const visit of r.visits) {
    const mine = got.get(visit.jobId) ?? {};
    const of = (rule: string) => r.rows.messages.filter((row) => row.jobId === visit.jobId && row.customerId && obligations.get((row.obligationId as string) ?? "")?.rule === rule);
    for (const rule of new Set([...Object.keys(visit.told.client), ...Object.keys(mine)])) {
      const want = visit.told.client[rule] ?? {};
      const have = mine[rule] ?? { sms: 0, email: 0 };
      compared += 1;
      const gaveUp = of(rule).filter((row) => row.status === "failed" && /had a problem on its side/.test(row.problem ?? "")).length;
      if (gaveUp) {
        lostToOutage += gaveUp;
        if (have.sms + have.email > (want.sms?.[1] ?? 0) + (want.email?.[1] ?? 0)) bad.ledger!.push(`${where(visit)}: ${rule} more often than wanted, after the outage`);
        continue;
      }
      const replaced = of(rule).filter((row) => row.queuedAt >= r.outage.from && row.queuedAt < r.outage.until && row.status === "not_sent" && row.refusal === "overtaken").length;
      replacedInOutage += replaced;
      for (const channel of ["sms", "email"] as const) {
        const wanted = want[channel] ?? [0, 0];
        const range: Range = [Math.max(0, wanted[0] - replaced), wanted[1]];
        if (!within(have[channel], range)) bad.ledger!.push(`${where(visit)}: ${rule} by ${channel}, wanted ${range.join("–")}, had ${have[channel]} [${of(rule).map((row) => `${row.channel} ${row.status} ${row.refusal ?? ""} ${(row.problem ?? "").slice(0, 60)}`).join("; ")}] (${r.rows.obligations.filter((row) => row.jobId === visit.jobId && row.rule === rule).map((row) => `${row.state} ${row.code ?? ""}`).join("; ")})`);
      }
    }
    const left = open(visit).length;
    if (!within(left, visit.told.tasks)) bad.tasks!.push(`${where(visit)}: ${left} to-dos, wanted ${visit.told.tasks.join("–")} (${open(visit).map((task) => task.title.replace(/Maya .*? \d+/, "them")).join("; ")})`);
    for (const rule of visit.told.must) {
      const reached = (mine[rule]?.sms ?? 0) + (mine[rule]?.email ?? 0);
      const asked = r.rows.obligations.some((row) => row.jobId === visit.jobId && row.rule === rule);
      if ((visit.cancelled || rule !== "visit_cancelled") && asked && !reached && !left) bad.unmetSilently!.push(`${where(visit)}: ${rule}`);
    }
    const crew = taken.filter((one) => one.message.jobId === visit.jobId && one.message.cleanerId);
    const ended = crew.filter((one) => one.message.purpose === "assignment_ended" || /don't travel/.test(one.body)).length;
    if (visit.script.startsWith("cancelled") && ended !== 1) bad.crew!.push(`${where(visit)}: told ${ended} times not to travel`);
    const approved = crew.filter((one) => one.body.includes("approved your report")).length;
    if ((visit.script === "plain" || visit.script.startsWith("late")) !== (approved === 1)) bad.crew!.push(`${where(visit)}: told ${approved} times their report is approved`);
  }
  const keys = r.rows.obligations.map((row) => `${row.companyId}:${row.key}`);
  if (new Set(keys).size !== keys.length) bad.keys!.push(`${keys.length - new Set(keys).size} obligations were made twice`);
  for (const row of r.rows.messages) if (row.status === "queued" || row.status === "sending") bad.stuck!.push(`${row.purpose} still ${row.status}: ${row.problem ?? ""}`);
  for (const row of r.rows.obligations) if (row.state === "pending" || row.state === "awaiting_approval") bad.stuck!.push(`${row.rule} still ${row.state}`);
  bad.webhooks!.push(...w.out.state.refusedWebhooks);
  bad.elsewhere!.push(...w.out.unread);
  return { bad, taken: taken.length, compared, lostToOutage, replacedInOutage };
}

describe("two days of visits on a real backend", () => {
  let w: Live;
  beforeAll(async () => {
    w = await live();
  });
  afterAll(() => w.close());

  it.each(SEEDS)("seed %i: every client told what they should be, once, by the right company", async (seed) => {
    const r = await run(w, seed);
    const { bad, taken, compared, lostToOutage, replacedInOutage } = check(w, seed, r);
    const waits = r.rows.messages.filter((row) => row.obligationId && row.firstAttemptedAt !== undefined && row.firstAttemptedAt - row.queuedAt < MINUTE).map((row) => row.firstAttemptedAt! - row.queuedAt).sort((a, b) => a - b);
    const all = Object.values(r.took).flat().sort((a, b) => a - b);
    const ms = (sorted: number[]) => ({ n: sorted.length, p50: share(sorted, 0.5), p95: share(sorted, 0.95), p99: share(sorted, 0.99), max: sorted.at(-1) ?? 0 });
    const broken = Object.fromEntries(Object.entries(bad).filter(([, list]) => list.length));
    const metrics = {
      seed, companies: r.companies.length, visits: r.visits.length, asked: r.count.asked, duplicates: r.count.duplicates, mostAtOnce: r.most,
      obligations: r.rows.obligations.length, messages: r.rows.messages.length, takenByProviders: taken, comparedWithLedger: compared,
      webhooks: w.out.state.webhooks, webhookRetries: w.out.state.webhookRetries, restarts: w.jumps.n, killedWhileWorking: r.killed, droppedCalls: line.dropped, busyCalls: line.busy,
      lostToOutage, replacedInOutage, seconds: r.seconds, stepMs: ms(all), byStep: Object.fromEntries(Object.entries(r.took).map(([what, list]) => [what, ms(list.sort((a, b) => a - b))])),
      queuedToHandedMs: ms(waits), states: tally(r.rows.obligations.map((row) => row.state)), refused: r.refused, functionsThatFailed: tally(r.failed.map((row) => row.slice(0, 160))),
      broken: Object.fromEntries(Object.entries(bad).map(([name, list]) => [name, list.length])),
    };
    console.log(JSON.stringify(metrics));
    if (REPORT) writeFileSync(path.join(REPORT, `days-${seed}.json`), JSON.stringify({ metrics, bad, unexpected: r.unexpected, handed: w.out.handed.length }, null, 1));
    expect(r.unexpected.slice(0, 10)).toEqual([]);
    expect(Object.fromEntries(Object.entries(broken).map(([name, list]) => [name, list.slice(0, 6)]))).toEqual({});
  });
});
const tally = (rows: string[]) => rows.reduce<Record<string, number>>((all, row) => ({ ...all, [row]: (all[row] ?? 0) + 1 }), {});
