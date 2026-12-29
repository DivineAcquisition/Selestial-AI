/**
 * The company's notices under load, over the app's own server functions (docs/notifications/03-test-report.md):
 *
 *   npx vitest run --config tests/stress/notifications.config.ts                 this alone, without building the website
 *   npx vitest run --config tests/stress/vitest.config.ts notifications          with the rest of the stress suite
 *
 * Ten made-up companies in five time zones, two branches each, a hundred visits each, and every pair of them sharing the
 * same clients' phone numbers and addresses, so a message under the wrong name would be caught. Each visit follows a script:
 * reminded, moved, moved back, cancelled, stopped, late, late twice, arrived, reported, with every kind of phone. What each
 * client should have been sent is worked out separately (./notificationsModel.ts) and compared, message by message.
 *
 * Time is held and moved by the test, so two days pass in about a minute and every run of a seed is the same run. Nothing
 * leaves the machine: tests/networkGuard.ts refuses it, and the providers are the mock ones.
 *
 *   NOTICE_SEEDS=11,42   other seeds         NOTICE_VISITS=20   fewer visits for each company (10 is the smallest)
 */
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { api, internal } from "../../convex/_generated/api";
import type { Doc, Id } from "../../convex/_generated/dataModel";
import { addSuppression } from "../../convex/lib/compliance/permissions";
import { recordDeparture, reportDelay, checkIn, submitCompletion } from "../../convex/lib/dispatch/live";
import { mockEmails, mockNotices } from "../../convex/lib/messaging/email";
import { mockOutbox, resetMockProvider, setMockOutage } from "../../convex/lib/messaging/provider";
import { addMember, company, readyMessaging, start, type T } from "../harness";
import { dice, expected, REACH, SCRIPTS, type Level, type Range, type Reach, type Script, type Told } from "./notificationsModel";

/** The machine's own clock, kept before the tests hold time. */
const clock = performance.now.bind(performance);
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const SEEDS = (process.env.NOTICE_SEEDS ?? "1,7919,104729,1299709").split(",").map(Number);
const VISITS = Math.max(10, Number(process.env.NOTICE_VISITS ?? 100));
const COMPANIES = 10;
const BATCH = 50;
/** One failing case is worth more than a thousand: what to run to see only it. */
const REPORT = process.env.NOTICE_REPORT;

/** Five zones, each with two companies. The two in a pair have the same clients, by name, number and address. */
const PLACES = [
  { timezone: "America/New_York", region: "NY", postal: "10001" },
  { timezone: "America/Chicago", region: "IL", postal: "60601" },
  { timezone: "America/Denver", region: "CO", postal: "80202" },
  { timezone: "America/Phoenix", region: "AZ", postal: "85003" },
  { timezone: "America/Los_Angeles", region: "CA", postal: "90012" },
] as const;
const NAMES = ["Cedar Lane Cleaning", "Harbor and Pine Home Care", "Juniper Street Maids", "Blue Finch Cleaning", "Oakmoor Home Services", "Tidewater Clean Co", "Marigold House Cleaning", "Northgate Cleaning", "Saltbox Home Care", "Willow and Wren Cleaning"];
const LEVELS: Level[] = ["propose", "execute", "execute_and_report", "off"];

type As = ReturnType<T["withIdentity"]>;
type Company = { index: number; id: Id<"companies">; name: string; as: As; manager: As; level: Level; timezone: string; branches: Id<"branches">[]; crew: { id: Id<"cleaners">; phone: string }[] };
type Visit = {
  n: number;
  company: Company;
  jobId: Id<"jobs">;
  assignmentId: Id<"assignments">;
  customerId: Id<"customers">;
  crewPhone: string;
  phone: string | null;
  email: string | null;
  script: Script;
  reach: Reach;
  reportBeforeMorning: boolean;
  /** Each start this visit has had, and since when. */
  times: { since: number; startsAt: number }[];
  cancelledAt: number | null;
  stoppedAt: number | null;
  arrivedAt: number | null;
  told: Told;
};
type Step = { at: number; visit: Visit | null; what: string; run: () => Promise<unknown> };

/** A wall-clock time in a zone, worked out here from the zone's own offset that day and not with the product's helpers. */
function atLocalMinute(date: string, minute: number, timezone: string): number {
  const guess = Date.parse(`${date}T00:00:00Z`) + minute * MINUTE;
  const parts = Object.fromEntries(new Intl.DateTimeFormat("en-US", { timeZone: timezone, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" }).formatToParts(new Date(guess)).map((part) => [part.type, part.value]));
  return guess - (Date.parse(`${parts.year}-${parts.month}-${parts.day}T${parts.hour}:${parts.minute}:00Z`) - guess);
}

const flush = async (t: T) => {
  for (let i = 0; i < 3; i += 1) {
    await vi.advanceTimersByTimeAsync(1);
    await t.finishInProgressScheduledFunctions();
  }
};
const share = (sorted: number[], p: number) => sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * p))] ?? 0;

/** The made-up companies, their people and their visits, all on the same Wednesday. */
async function world(seed: number) {
  const t = start();
  const roll = dice(seed);
  const companies: Company[] = [];
  // Monday noon, UTC. The visits are on Wednesday, March 3, 2027.
  for (let index = 0; index < COMPANIES; index += 1) {
    const place = PLACES[index % PLACES.length]!;
    const name = NAMES[index]!;
    const { as, companyId } = await company(t, `owner-${index}`, name);
    await readyMessaging(t, companyId, name);
    const manager = await addMember(t, as, companyId, `manager-${index}`, "manager");
    const level = LEVELS[(index + (seed === 1 ? 0 : roll.int(4))) % 4]!;
    await as.mutation(api.permissions.set, { companyId, action: "dispatch.notify_running_late", level });
    const made = await t.run(async (ctx) => {
      await ctx.db.patch(companyId, { timezone: place.timezone });
      const member = (await ctx.db.query("members").withIndex("by_company", (q) => q.eq("companyId", companyId)).first())!;
      const branches: Id<"branches">[] = [];
      for (const branch of ["North", "South"]) branches.push(await ctx.db.insert("branches", { companyId, name: branch, nameKey: branch.toLowerCase(), main: branch === "North", status: "active", createdBy: member._id, createdAt: Date.now(), updatedAt: Date.now() }));
      const on = { enabled: true };
      await ctx.db.insert("noticeSettings", { companyId, state: "on", rules: { reminder_day_before: on, reminder_morning: on, reminder_arrival: on, on_the_way: on, arrived: on, running_late: on, visit_summary: on, report_approved: on }, revision: 1, updatedAt: Date.now(), updatedBy: member._id });
      const crew: { id: Id<"cleaners">; phone: string }[] = [];
      // One for each visit: nobody can be at two at once.
      for (let n = 0; n < VISITS; n += 1) {
        const phone = `+1555${String(200 + index)}${String(5000 + n)}`;
        const id = await ctx.db.insert("cleaners", { companyId, name: `Alex ${n}`, engagement: "contractor", status: "ready", phone, skills: [], serviceAreas: [place.postal], createdAt: Date.now() } as never);
        await ctx.db.insert("contactPermissions", { companyId, recipient: { kind: "cleaner", id }, channel: "sms", category: "operational", status: "granted", source: "onboarding", evidence: "Signed onboarding form.", recordedBy: { kind: "member", memberId: member._id }, at: Date.now() } as never);
        crew.push({ id: id as Id<"cleaners">, phone });
      }
      return { branches, crew };
    });
    companies.push({ index, id: companyId, name, as, manager, level, timezone: place.timezone, ...made });
  }

  const visits: Visit[] = [];
  const reaches = Object.keys(REACH) as Reach[];
  for (const c of companies) {
    const place = PLACES[c.index % PLACES.length]!;
    // Each pair draws the same clients, so their numbers and addresses are the same in both companies.
    const pair = dice(seed * 31 + (c.index % PLACES.length));
    const own = dice(seed * 131 + c.index);
    const rows = Array.from({ length: VISITS }, (_, n) => {
      // The baseline walks every script with every kind of phone; the seeds draw.
      const reach = seed === 1 ? reaches[n % reaches.length]! : (pair.next() < 0.45 ? "good" : pair.pick(reaches));
      const script = seed === 1 ? SCRIPTS[(Math.floor(n / reaches.length) + n + c.index) % SCRIPTS.length]! : own.pick(SCRIPTS);
      const { tail, email } = REACH[reach];
      const digits = String(n).padStart(4, "0");
      const phone = tail === "none" ? null : tail === null ? `+1${600 + (c.index % PLACES.length)}555${1000 + n}` : `+1${600 + (c.index % PLACES.length)}${200 + n}${tail}`;
      return { n, reach, script, phone, email: email ? `client${digits}@pair${c.index % PLACES.length}.example` : null, hour: 12 + own.int(3), reportBeforeMorning: own.next() < 0.5 };
    });
    const made = await t.run(async (ctx) => {
      const member = (await ctx.db.query("members").withIndex("by_company", (q) => q.eq("companyId", c.id)).first())!;
      const out: { jobId: Id<"jobs">; assignmentId: Id<"assignments">; customerId: Id<"customers"> }[] = [];
      for (const row of rows) {
        const branchId = c.branches[row.n % 2]!;
        const customerId = await ctx.db.insert("customers", { companyId: c.id, name: `Maya ${String.fromCharCode(65 + (row.n % 26))}. ${row.n}`, kind: "home", status: "active", branchId, ...(row.phone ? { phone: row.phone } : {}), ...(row.email ? { email: row.email } : {}), createdAt: Date.now() } as never);
        for (const channel of ["sms", "email"] as const) if (channel === "sms" ? row.phone : row.email) await ctx.db.insert("contactPermissions", { companyId: c.id, recipient: { kind: "customer", id: customerId }, channel, category: "operational", status: "granted", source: "web_form", evidence: "Agreed on the booking form.", recordedBy: { kind: "member", memberId: member._id }, at: Date.now() } as never);
        const propertyId = await ctx.db.insert("properties", { companyId: c.id, customerId, kind: "home", status: "active", branchId, address: { line1: `${100 + row.n} Juniper Ave`, city: "Fernhollow", region: place.region, postalCode: place.postal }, accessInstructions: `Gate code ${7000 + row.n}`, createdAt: Date.now() } as never);
        const startsAt = atLocalMinute("2027-03-03", row.hour * 60, c.timezone);
        const jobId = await ctx.db.insert("jobs", { companyId: c.id, customerId, propertyId, serviceType: "Standard clean", scope: "As booked", requiredSkills: [], startsAt, endsAt: startsAt + 2 * HOUR, arrivalWindowMinutes: 30, priceCents: 18_000, status: "scheduled", createdAt: Date.now() });
        const cleaner = c.crew[row.n % c.crew.length]!;
        const assignmentId = await ctx.db.insert("assignments", { companyId: c.id, jobId, cleanerId: cleaner.id, status: "accepted", scope: "As booked", payCents: 9100, offeredAt: Date.now(), respondBy: Date.now(), respondedAt: Date.now(), role: "lead", jobStartsAt: startsAt });
        out.push({ jobId, assignmentId, customerId: customerId as Id<"customers"> });
      }
      return out;
    });
    rows.forEach((row, i) => {
      const startsAt = atLocalMinute("2027-03-03", row.hour * 60, c.timezone);
      visits.push({ n: row.n, company: c, ...made[i]!, crewPhone: c.crew[row.n % c.crew.length]!.phone, phone: row.phone, email: row.email, script: row.script, reach: row.reach, reportBeforeMorning: row.reportBeforeMorning, times: [{ since: 0, startsAt }], cancelledAt: null, stoppedAt: null, arrivedAt: null, told: expected(row.script, row.reach, c.level, row) });
    });
  }
  return { t, companies, visits, roll };
}

/** Everything that will be done to the visits, in time order. `asked` counts each question of whether to tell somebody something. */
function plan(t: T, visits: Visit[], roll: ReturnType<typeof dice>, count: { asked: number; duplicates: number; replays: number }) {
  const steps: Step[] = [];
  const DISPATCH = { kind: "agent", agent: "dispatch" } as const;
  for (const visit of visits) {
    const { company: c, jobId } = visit;
    const S = visit.times[0]!.startsAt;
    const add = (at: number, what: string, run: () => Promise<unknown>, times = 1) => {
      for (let i = 0; i < times; i += 1) {
        steps.push({ at, visit, what, run });
        count.asked += 1;
        if (i > 0) count.duplicates += 1;
      }
    };
    const look = (at: number, times = 2) => add(at, "remind", () => t.mutation(internal.notices.remind, { jobId }), times);
    const move = (at: number, by: number, times = 1) =>
      add(
        at,
        "move",
        async () => {
          const job = (await t.run((ctx) => ctx.db.get(jobId)))!;
          if (job.status !== "scheduled") return;
          const to = { startsAt: S + by, endsAt: S + by + 2 * HOUR };
          if (job.startsAt === to.startsAt) return;
          const preview = await c.as.query(api.jobs.reschedulePreview, { companyId: c.id, jobId, ...to });
          await c.as.mutation(api.jobs.reschedule, { companyId: c.id, jobId, ...to, version: preview.version, client: "notify" });
          visit.times.push({ since: Date.now(), startsAt: to.startsAt });
        },
        times,
      );
    const cancel = (at: number, times = 2) =>
      add(at, "cancel", async () => {
        await (roll.next() < 0.5 ? c.as : c.manager).mutation(api.jobs.cancel, { companyId: c.id, jobId, reason: "Client asked", client: "notify" });
        visit.cancelledAt ??= Date.now();
      }, times);
    const stop = (at: number) =>
      add(at, "stop", async () => {
        if (!visit.phone) return;
        await t.run((ctx) => addSuppression(ctx, { companyId: c.id, channel: "sms", address: visit.phone!, scope: "all", reason: "stop_keyword", at: Date.now(), actor: { kind: "system" } }));
        visit.stoppedAt ??= Date.now();
      });
    /** The provider's report for everything it still owes one on, ten times, as webhooks repeat themselves. */
    const report = (at: number) =>
      add(at, "report", async () => {
        const rows = (await t.run((ctx) => ctx.db.query("messages").withIndex("by_company_job", (q) => q.eq("companyId", c.id).eq("jobId", jobId)).collect())).filter((row) => row.status === "sent" && row.providerMessageId);
        for (const row of rows)
          for (let i = 0; i < 10; i += 1) {
            count.replays += i > 0 ? 1 : 0;
            await t.mutation(internal.messaging.receipt, { provider: row.provider!, eventId: `evt-${row._id}`, providerMessageId: row.providerMessageId!, outcome: "delivered" });
          }
      });

    if (visit.script === "race") {
      const at = S - 24 * HOUR;
      look(at, 2);
      move(at, HOUR);
      cancel(at, 2);
      stop(at);
      continue;
    }
    look(S - 24 * HOUR);
    // Asked again by a later round, as the sweep does all day: the answer is still no.
    look(S - 23.5 * HOUR);
    if (visit.reach === "slowReport") report(visit.reportBeforeMorning ? S - 18 * HOUR : S + 5 * HOUR);
    if (visit.script === "moved") move(S - 20 * HOUR, HOUR, 2);
    if (visit.script === "movedBack") {
      move(S - 20 * HOUR, HOUR);
      move(S - 19 * HOUR, 0);
    }
    // Eleven at night, on the client's clock.
    const night = atLocalMinute("2027-03-02", 23 * 60, c.timezone);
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

    const { assignmentId } = visit;
    const by = async <R>(work: Parameters<T["run"]>[0]) => t.run(work) as Promise<R>;
    const late = visit.script !== "plain";
    let arrives = S + 5 * MINUTE;
    if (!late) add(S - 30 * MINUTE, "depart", () => by((ctx) => recordDeparture(ctx, assignmentId, { etaMinutes: 25 }, DISPATCH, "link")), 2);
    if (late) {
      add(S + 5 * MINUTE, "late", () => by((ctx) => reportDelay(ctx, assignmentId, { etaMinutes: 60, reason: "Traffic" }, DISPATCH)), 2);
      arrives = S + 65 * MINUTE;
      if (visit.script === "lateTwice") {
        add(S + 8 * MINUTE, "late", () => by((ctx) => reportDelay(ctx, assignmentId, { etaMinutes: 90, reason: "Still stuck" }, DISPATCH)));
        arrives = S + 98 * MINUTE;
      }
      if (visit.script === "lateThenArrives") arrives = S + 9 * MINUTE;
      else if (c.level === "propose") {
        // Two people read the same words and press at once.
        const approve = (as: As) => async () => {
          const row = (await t.run((ctx) => ctx.db.query("noticeObligations").withIndex("by_company_job", (q) => q.eq("companyId", c.id).eq("jobId", jobId)).collect())).find((one) => one.state === "awaiting_approval");
          if (row) await as.mutation(api.notices.approve, { companyId: c.id, obligationId: row._id, seen: row.updatedAt });
        };
        add(S + 11 * MINUTE, "approve", approve(c.as));
        add(S + 11 * MINUTE, "approve", approve(c.manager));
      }
    }
    add(arrives, "arrive", async () => {
      await by((ctx) => checkIn(ctx, assignmentId, {}, DISPATCH));
      visit.arrivedAt ??= Date.now();
    }, 2);
    add(arrives + 2 * HOUR, "submit", () => by((ctx) => submitCompletion(ctx, assignmentId, { incomplete: false }, DISPATCH)));
    add(arrives + 2 * HOUR + 10 * MINUTE, "review", () => c.as.mutation(api.jobs.reviewCompletion, { companyId: c.id, jobId, decision: "close" }), 2);
  }
  return steps.sort((a, b) => a.at - b.at);
}

const within = (n: number, [low, high]: Range) => n >= low && n <= high;

async function run(seed: number) {
  const began = clock();
  const { t, companies, visits, roll } = await world(seed);
  const count = { asked: 0, duplicates: 0, replays: 0 };
  const steps = plan(t, visits, roll, count);
  const built = clock();
  const took: number[] = [];
  const refused: Record<string, number> = {};
  const unexpected: string[] = [];
  let most = 0;
  // One outage of the texting provider, for twenty minutes, while people keep working. It starts with the first arrivals.
  const outage = { from: atLocalMinute("2027-03-03", 12 * 60 + 2, "America/New_York"), until: atLocalMinute("2027-03-03", 12 * 60 + 22, "America/New_York") };
  let down = false;
  const sweeps = async () => {
    await t.mutation(internal.messaging.sweepStuck, {});
    await flush(t);
  };
  let swept = Date.now();
  const goTo = async (at: number) => {
    while (Date.now() < at) {
      const next = Math.min(at, swept + 30 * MINUTE);
      await vi.advanceTimersByTimeAsync(Math.max(0, next - Date.now()));
      await t.finishInProgressScheduledFunctions();
      if (Date.now() >= swept + 30 * MINUTE) {
        swept = Date.now();
        await sweeps();
      }
    }
  };
  for (let i = 0; i < steps.length; ) {
    const at = Math.max(steps[i]!.at, Date.now());
    if (!down && process.env.NOTICE_OUTAGE !== "off" && at >= outage.from && at < outage.until) {
      await goTo(outage.from);
      setMockOutage((down = true));
    }
    if (down && at >= outage.until) {
      await goTo(outage.until);
      setMockOutage((down = false));
    }
    await goTo(at);
    const batch: Step[] = [];
    while (i < steps.length && batch.length < BATCH && steps[i]!.at <= at) batch.push(steps[i++]!);
    most = Math.max(most, batch.length);
    await Promise.all(
      batch.map(async (step) => {
        const from = clock();
        try {
          await step.run();
        } catch (error) {
          // A person told "somebody just did that" is right. Anything else is a fault.
          const words = error instanceof Error ? error.message : String(error);
          refused[step.what] = (refused[step.what] ?? 0) + 1;
          if (!/already|can't be|cannot|no longer|changed since|closed|been cancelled|was cancelled|not waiting|conflict|finished|is completed|only a scheduled visit|only a visit that is underway/i.test(words)) unexpected.push(`${step.what} on ${step.visit?.script}: ${words.slice(0, 200)}`);
        }
        took.push(clock() - from);
      }),
    );
    await flush(t);
  }
  const worked = clock();
  const drainFrom = Date.now();
  // Everything still owed goes or is given up on: a day passes with nothing new asked.
  for (let i = 0; i < 48; i += 1) await goTo(Date.now() + 30 * MINUTE);
  const drained = clock();

  const rows = await t.run(async (ctx) => ({
    messages: await ctx.db.query("messages").collect(),
    obligations: await ctx.db.query("noticeObligations").collect(),
    tasks: await ctx.db.query("tasks").collect(),
    jobs: await ctx.db.query("jobs").collect(),
  }));
  return { t, companies, visits, steps: steps.length, count, took: took.sort((a, b) => a - b), refused, unexpected, most, rows, drainFrom, outage, ms: { build: built - began, work: worked - built, drain: drained - worked } };
}

/** Every rule that must never break, each as the list of what broke it, with the visit to look at. */
function check(seed: number, r: Awaited<ReturnType<typeof run>>) {
  const bad: Record<string, string[]> = { ledger: [], twice: [], wrongCompany: [], afterStop: [], staleTime: [], afterCancel: [], untrueLate: [], quietHours: [], leaks: [], stuck: [], tasks: [], unmetSilently: [], keys: [], crew: [] };
  const byId = new Map(r.rows.messages.map((row) => [row._id as string, row]));
  const obligations = new Map(r.rows.obligations.map((row) => [row._id as string, row]));
  const visitOf = new Map(r.visits.map((visit) => [visit.jobId as string, visit]));
  const companyOf = new Map(r.companies.map((c) => [c.id as string, c]));
  /** What a provider really took, from the providers' own records. A replay of the same key is the same message. */
  type Taken = { message: Doc<"messages">; channel: "sms" | "email"; to: string; body: string };
  const taken: Taken[] = [];
  const seen = new Map<string, number>();
  for (const row of [...mockOutbox.map((one) => ({ key: one.idempotencyKey, to: one.to, body: one.body, channel: "sms" as const, ok: one.result === "accepted" })), ...mockEmails.map((one) => ({ key: one.idempotencyKey, to: one.to, body: `${one.subject}\n${one.text}`, channel: "email" as const, ok: one.result === "accepted" }))]) {
    if (!row.ok) continue;
    seen.set(row.key, (seen.get(row.key) ?? 0) + 1);
    const message = byId.get(row.key);
    if (!message) bad.twice!.push(`a ${row.channel} no message row asked for`);
    else taken.push({ message, channel: row.channel, to: row.to, body: row.body });
  }
  for (const [key, n] of seen) if (n > 1) bad.twice!.push(`message ${key} was taken ${n} times`);

  const where = (visit: Visit) => `seed ${seed}, company ${visit.company.index} (${visit.company.level}), visit ${visit.n}: ${visit.script} / ${visit.reach}`;
  const got = new Map<string, Record<string, { sms: number; email: number }>>();
  for (const one of taken) {
    const { message } = one;
    const c = companyOf.get(message.companyId as string)!;
    const visit = message.jobId ? visitOf.get(message.jobId as string) : undefined;
    // The words carry their own company's name and nobody else's, and go to that company's own client or cleaner.
    if (!one.body.includes(c.name) || r.companies.some((other) => other.id !== c.id && one.body.includes(other.name))) bad.wrongCompany!.push(`${c.name}: ${one.body.slice(0, 80)}`);
    if (/Gate code|\$\d|\b9100\b|undefined|\{[a-z_]+\}/.test(one.body)) bad.leaks!.push(one.body.slice(0, 120));
    if (!visit) continue;
    if (visit.company.id !== message.companyId) bad.wrongCompany!.push(where(visit));
    const at = message.attemptedAt ?? message.queuedAt;
    const client = message.customerId !== undefined;
    if (one.to !== (client ? (one.channel === "sms" ? visit.phone : visit.email) : visit.crewPhone)) bad.wrongCompany!.push(`${where(visit)}: sent to someone else`);
    if (!client) continue;
    const rule = obligations.get((message.obligationId as string) ?? "")?.rule;
    if (!rule) continue;
    const mine = got.get(visit.jobId) ?? {};
    (mine[rule] ??= { sms: 0, email: 0 })[one.channel] += 1;
    got.set(visit.jobId, mine);
    if (one.channel === "sms" && visit.stoppedAt !== null && at > visit.stoppedAt) bad.afterStop!.push(`${where(visit)}: ${rule}`);
    const start = [...visit.times].reverse().find((time) => time.since <= at)!.startsAt;
    if (message.visitAt !== undefined && message.visitAt !== start && !visit.times.some((time) => Math.abs(time.since - at) <= 5 && time.startsAt === message.visitAt)) bad.staleTime!.push(`${where(visit)}: ${rule} named another time`);
    if (visit.cancelledAt !== null && at > visit.cancelledAt && rule !== "visit_cancelled") bad.afterCancel!.push(`${where(visit)}: ${rule}`);
    if ((rule === "running_late" || rule === "on_the_way" || rule.startsWith("reminder")) && visit.arrivedAt !== null && at > visit.arrivedAt) bad.untrueLate!.push(`${where(visit)}: ${rule}`);
    const hour = Number(new Intl.DateTimeFormat("en-US", { timeZone: visit.company.timezone, hour: "numeric", hourCycle: "h23" }).format(new Date(at)));
    if (one.channel === "sms" && (hour < 8 || hour >= 21)) bad.quietHours!.push(`${where(visit)}: ${rule} at ${hour}:00`);
  }

  // The separate record against what was really taken. An outage may cost a text about the moment it covers, never add one.
  const open = (visit: Visit) => r.rows.tasks.filter((task) => task.about?.id === visit.jobId && task.status !== "done" && task.status !== "cancelled" && /^Tell /.test(task.title));
  let compared = 0;
  let lostToOutage = 0;
  let replacedInOutage = 0;
  for (const visit of r.visits) {
    const mine = got.get(visit.jobId) ?? {};
    for (const rule of new Set([...Object.keys(visit.told.client), ...Object.keys(mine)])) {
      const want = visit.told.client[rule] ?? {};
      const have = mine[rule] ?? { sms: 0, email: 0 };
      compared += 1;
      // A text tried three times while the provider was down, and given up on: it definitely didn't go, so the notice's email
      // may stand in for it, or a person does. It is counted, and it never excuses a second one.
      const gaveUp = r.rows.messages.filter((row) => row.jobId === visit.jobId && row.customerId && row.status === "failed" && /had a problem on its side/.test(row.problem ?? "") && obligations.get((row.obligationId as string) ?? "")?.rule === rule).length;
      if (gaveUp) {
        lostToOutage += gaveUp;
        if (have.sms + have.email > (want.sms?.[1] ?? 0) + (want.email?.[1] ?? 0)) bad.ledger!.push(`${where(visit)}: ${rule} more often than wanted, after the outage`);
        continue;
      }
      // One still waiting for the provider when newer news came (another time, or the cleaner at the door) was dropped, not
      // sent as well: one fewer message, by the channel it would have ended on. Only a text planned in the outage counts.
      const replaced = r.rows.messages.filter((row) => row.jobId === visit.jobId && row.customerId && row.queuedAt >= r.outage.from && row.queuedAt < r.outage.until && row.status === "not_sent" && row.refusal === "overtaken" && obligations.get((row.obligationId as string) ?? "")?.rule === rule).length;
      replacedInOutage += replaced;
      for (const channel of ["sms", "email"] as const) {
        const wanted = want[channel] ?? [0, 0];
        const range: Range = [Math.max(0, wanted[0] - replaced), wanted[1]];
        if (!within(have[channel], range)) bad.ledger!.push(`${where(visit)}: ${rule} by ${channel}, wanted ${range.join("–")}, had ${have[channel]}`);
      }
    }
    const left = open(visit).length;
    if (!within(left, visit.told.tasks)) bad.tasks!.push(`${where(visit)}: ${left} to-dos, wanted ${visit.told.tasks.join("–")} (${open(visit).map((task) => task.title.replace(/Maya .*? \d+/, "them")).join("; ")})`);
    for (const rule of visit.told.must) {
      const reached = (mine[rule]?.sms ?? 0) + (mine[rule]?.email ?? 0);
      const asked = r.rows.obligations.some((row) => row.jobId === visit.jobId && row.rule === rule);
      if (visit.cancelledAt !== null || rule !== "visit_cancelled") if (asked && !reached && !left) bad.unmetSilently!.push(`${where(visit)}: ${rule}`);
    }
    // One word to the cleaner for a cancellation they had accepted, and one that their report was approved.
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
  return { bad, taken: taken.length, compared, lostToOutage, replacedInOutage };
}

describe("notices under load", () => {
  /** Workers that died after the provider said yes. */
  const lost = { n: 0 };
  const kept: Record<string, string | undefined> = {};
  const ENV = { ACTION_LINK_SECRET: "test-only-secret-for-action-links-0123456789", MESSAGING_PROVIDER: "mock", EMAIL_PROVIDER: "mock", APP_ORIGIN: "https://app.selestial.test", LINK_ORIGIN: "https://link.selestial.test", VISIT_NOTICES: "on" };
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(Date.UTC(2027, 2, 1, 18, 0));
    for (const [key, value] of Object.entries(ENV)) {
      kept[key] = process.env[key];
      process.env[key] = value;
    }
    resetMockProvider();
    mockEmails.length = 0;
    mockNotices.length = 0;
    // The worker dying between the provider's yes and writing it down is part of the run, hundreds of times. Only that one
    // is left out of the output, and it is counted; any other error is printed as always.
    lost.n = 0;
    const say = console.error;
    vi.spyOn(console, "error").mockImplementation((...args: unknown[]) => {
      if (args.some((arg) => String(arg).includes("mock: accepted, then the connection timed out"))) lost.n += 1;
      else say(...args);
    });
  });
  afterEach(() => {
    vi.restoreAllMocks();
    vi.useRealTimers();
    resetMockProvider();
    mockEmails.length = 0;
    mockNotices.length = 0;
    for (const key of Object.keys(ENV)) {
      if (kept[key] === undefined) delete process.env[key];
      else process.env[key] = kept[key];
    }
  });

  it.each(SEEDS)("seed %i: every client told what they should be, once, by the right company", async (seed) => {
    const r = await run(seed);
    const { bad, taken, compared, lostToOutage, replacedInOutage } = check(seed, r);
    // From planned to handed over, for what could go at once: not a text waiting for eight in the morning, or for the outage to end.
    const waits = r.rows.messages.filter((row) => row.obligationId && row.firstAttemptedAt !== undefined && row.firstAttemptedAt - row.queuedAt < 30 * MINUTE).map((row) => row.firstAttemptedAt! - row.queuedAt).sort((a, b) => a - b);
    const retried = r.rows.messages.filter((row) => row.attempts > 1).length;
    const dead = r.rows.obligations.filter((row) => row.state === "blocked" || row.state === "failed" || row.state === "unknown").length;
    const late = r.rows.messages.filter((row) => row.channel === "sms" && row.queuedAt >= r.outage.from && row.queuedAt < r.outage.until && row.sentAt !== undefined).map((row) => row.sentAt! - r.outage.until);
    const metrics = {
      seed,
      companies: r.companies.length,
      branches: r.companies.length * 2,
      visits: r.visits.length,
      decisions: r.count.asked,
      duplicates: r.count.duplicates,
      reportReplays: r.count.replays,
      mostAtOnce: r.most,
      obligations: r.rows.obligations.length,
      messages: r.rows.messages.length,
      takenByProviders: taken,
      comparedWithLedger: compared,
      seconds: { build: +(r.ms.build / 1000).toFixed(1), work: +(r.ms.work / 1000).toFixed(1), drain: +(r.ms.drain / 1000).toFixed(1) },
      decisionsPerSecond: +(r.count.asked / (r.ms.work / 1000)).toFixed(1),
      stepMs: { p50: +share(r.took, 0.5).toFixed(1), p95: +share(r.took, 0.95).toFixed(1), p99: +share(r.took, 0.99).toFixed(1) },
      simulatedQueueLagMs: { p50: share(waits, 0.5), p95: share(waits, 0.95), p99: share(waits, 0.99) },
      backlogClearedMinutesAfterOutage: late.length ? +(Math.max(...late) / MINUTE).toFixed(1) : 0,
      retried,
      givenUpDuringOutage: lostToOutage,
      replacedByNewerNewsDuringOutage: replacedInOutage,
      workersLostAfterAcceptance: lost.n,
      deadLetters: dead,
      refusedAsAlreadyDone: r.refused,
      broken: Object.fromEntries(Object.entries(bad).map(([rule, found]) => [rule, found.length])),
      unexpected: r.unexpected.length,
    };
    console.log(JSON.stringify(metrics, null, 1));
    if (REPORT) {
      mkdirSync(path.dirname(REPORT), { recursive: true });
      writeFileSync(REPORT.replace(/\.json$/, `-${seed}.json`), JSON.stringify({ ...metrics, unexpectedWords: [...new Set(r.unexpected)].slice(0, 20), found: Object.fromEntries(Object.entries(bad).map(([rule, found]) => [rule, found.slice(0, 40)])) }, null, 2));
    }
    expect(r.unexpected.slice(0, 5), "nothing failed that should have worked").toEqual([]);
    for (const [rule, found] of Object.entries(bad)) expect(found.slice(0, 5), `${rule} (${found.length})`).toEqual([]);
    if (VISITS >= 100) {
      expect(r.visits.length).toBeGreaterThanOrEqual(1000);
      expect(r.count.asked).toBeGreaterThanOrEqual(10_000);
      expect(r.count.duplicates).toBeGreaterThanOrEqual(100);
      expect(r.most).toBe(BATCH);
    }
  });
});
