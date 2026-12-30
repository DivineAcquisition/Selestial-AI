/**
 * Every moment of a visit at once, in real time: people whose visit is tomorrow, in an hour, now, and overdue, for several
 * companies, with everything asked twice and much of it in the same instant. It needs neither a clock that moves nor a
 * provider, so it is the one that runs on the hosted sandbox:
 *
 *   NOTICE_TARGET=sandbox npx vitest run --config tests/backend/notices/vitest.config.ts moments
 *
 * There, nothing can leave: the backend's own guard refuses every address before its mock provider is asked. So what is
 * checked is that everything owed was planned once, for the right company, was refused, and ended with a person asked where it
 * matters. On this machine the same visits are also delivered, by the stand-ins.
 *
 * It stops before making anything if a request or a message could leave the backend, makes only its own companies, and removes
 * them. The sandbox also passes on to production what reaches its web address for somebody there (MOVED_TO). That is left as it
 * is, and never touched: everything here goes through signed-in and private functions, and the web address is never asked.
 */
import { writeFileSync } from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { api, internal } from "../../../convex/_generated/api";
import type { Doc, Id } from "../../../convex/_generated/dataModel";
import { DESK, front, PHONE } from "./front";
import { hosted, SANDBOX } from "./target";
import { HOUR, line, live, MINUTE, sleep, type Live } from "./world";

const EACH = Number(process.env.NOTICE_EACH ?? 3);
const NAMES = ["Cedar Lane Cleaning", "Harbor and Pine Home Care", "Juniper Street Maids", "Blue Finch Cleaning"];
const LEVELS = ["propose", "execute", "off", "execute_and_report"] as const;

/** What is done to a visit, when it starts from now, and what its client is owed. */
type Case = { name: string; startsIn: number; owed: Record<string, 1>; critical?: string };
const CASES: Case[] = [
  { name: "tomorrow", startsIn: 23.8 * HOUR, owed: { reminder_day_before: 1 } },
  { name: "moved", startsIn: 23.8 * HOUR, owed: { visit_moved: 1 }, critical: "visit_moved" },
  { name: "cancelled", startsIn: 23.8 * HOUR, owed: { visit_cancelled: 1 }, critical: "visit_cancelled" },
  { name: "race", startsIn: 23.8 * HOUR, owed: { visit_cancelled: 1 }, critical: "visit_cancelled" },
  { name: "stopped", startsIn: 23.8 * HOUR, owed: { visit_cancelled: 1 }, critical: "visit_cancelled" },
  { name: "soon", startsIn: 55 * MINUTE, owed: { reminder_arrival: 1 } },
  { name: "leaving", startsIn: 25 * MINUTE, owed: { on_the_way: 1 } },
  { name: "late", startsIn: -40 * MINUTE, owed: { running_late: 1 }, critical: "running_late" },
];
type As = Awaited<ReturnType<Live["company"]>>["as"];
type Company = { index: number; id: Id<"companies">; name: string; as: As; manager: As; level: (typeof LEVELS)[number]; smsNumber: string };
type Visit = { company: Company; kind: Case; n: number; jobId: Id<"jobs">; assignmentId: Id<"assignments">; token: string; phone: string; email: string | null; startsAt: number };

/** Nine in the morning to eight in the evening somewhere: a zone where a text may go now, so what is checked is not the night. */
function awake(): string {
  const zones = ["America/New_York", "America/Los_Angeles", "Pacific/Honolulu", "Pacific/Auckland", "Asia/Tokyo", "Asia/Kolkata", "Europe/Berlin"];
  return zones.find((zone) => { const hour = Number(new Intl.DateTimeFormat("en-US", { timeZone: zone, hour: "numeric", hourCycle: "h23" }).format(new Date(w.now()))); return hour >= 10 && hour < 18; }) ?? "America/New_York";
}

let w: Live;
const companies: Company[] = [];
const visits: Visit[] = [];
const run = Date.now().toString(36);
/** Whether this run turned the sandbox's switch on, and so has to turn it off. */
let switched = false;
const spent: Record<string, number[]> = {};
const timed = async <R>(what: string, work: () => Promise<R>): Promise<R> => {
  const from = Date.now();
  try {
    return await work();
  } finally {
    (spent[what] ??= []).push(Date.now() - from);
  }
};
/** "Somebody just did that" is a right answer to the second press. Anything else is a fault. */
const faults: string[] = [];
const pressed = async (what: string, work: () => Promise<unknown>) =>
  timed(what, work).catch((error: unknown) => {
    const words = (error as { data?: { message?: string } }).data?.message ?? (error as Error).message;
    if (!/already|can't be|cannot|no longer|changed since|closed|cancelled|not waiting|conflict|finished|only a scheduled visit|only a visit that is underway/i.test(words)) faults.push(`${what}: ${words.slice(0, 220)}`);
  });

/** This run's own messages at rest: none on its way, twice in a row. */
async function atRest() {
  if (!hosted) return void (await w.settled());
  for (let calm = 0, i = 0; calm < 3; i += 1) {
    if (i > 200) throw new Error("Its own messages never came to rest.");
    await sleep(1000);
    const moving = (await Promise.all(companies.map((c) => w.rows(c.id, "messages")))).flat().filter((row) => row.status === "queued" || row.status === "sending").length;
    calm = moving ? 0 : calm + 1;
  }
}

/** Removes a company and everything it has, and says what is left. */
async function remove(id: Id<"companies">, tables: string[]) {
  for (const table of tables) for (let more = true; more; ) ({ more } = await w.inside<{ more: boolean }>("mutation", "clear", { companyId: id, table }));
  // What was still scheduled for it may have written something since.
  let again = 0;
  for (const table of tables) again += (await w.inside<{ gone: number }>("mutation", "clear", { companyId: id, table })).gone;
  let left = 0;
  for (const table of tables) left += (await w.inside<{ gone: number }>("mutation", "clear", { companyId: id, table })).gone;
  if (!left) await w.inside("mutation", "clearCompany", { companyId: id });
  return { again, left };
}

beforeAll(async () => {
  w = await live();
  if (hosted) {
    // Asked of the code that is about to be used, before anything is made. Counts only: what is listed is never read out.
    const open = await w.inside<{ hosts: number; others: number; recipients: number; liveAi: boolean }>("query", "openings");
    if (open.others || open.recipients) throw new Error(`Nothing was made: ${open.others} outside hosts are allowed besides Stripe's, and ${open.recipients} recipients are listed.`);
    const { backend } = await w.t.query(internal.noticesSmoke.preflight, {});
    if (backend !== SANDBOX) throw new Error(`Nothing was made: this is ${backend}.`);
    const others = await w.inside<{ id: string }[]>("query", "leftBehind", {});
    if (others.length) throw new Error(`Nothing was made: ${others.length} companies of an earlier run are still there.`);
  }
  // The sandbox has them switched off; they are on for as long as this runs, and every other company there has chosen nothing.
  if (hosted) {
    switched = true;
    await w.release(true);
  }
  const timezone = awake();
  for (let index = 0; index < NAMES.length; index += 1) {
    const who = `nstress-${run}-${index}`;
    const c = await w.company(who, NAMES[index]!, { timezone });
    const manager = await w.member(c.as, c.companyId, `${who}-manager`, "manager");
    const level = LEVELS[index]!;
    await c.as.mutation(api.permissions.set, { companyId: c.companyId, action: "dispatch.notify_running_late", level });
    const on = { enabled: true };
    await w.inside("mutation", "choose", { companyId: c.companyId, state: "on", rules: { reminder_day_before: on, reminder_arrival: on, on_the_way: on, arrived: on, running_late: on, visit_summary: on, report_approved: on } });
    companies.push({ index, id: c.companyId, name: c.name, as: c.as, manager, level, smsNumber: c.smsNumber });
  }
  await Promise.all(companies.map(async (company) => {
    const rows = CASES.flatMap((kind, k) => Array.from({ length: EACH }, (_, i) => {
      const n = k * EACH + i;
      // The same people in every company, by number and address. Half have an email as well.
      // One of the late ones can't take texts and has no email: somebody has to ring them, here as on the sandbox.
      const unreachable = kind.name === "late" && i === 0;
      return { kind, n, phone: unreachable ? `+1617556${"0001"}` : `+1617555${2000 + n}`, email: !unreachable && n % 2 ? `m${n}@moments.test` : null, startsAt: Math.round((w.now() + kind.startsIn) / MINUTE) * MINUTE };
    }));
    const made: { jobId: Id<"jobs">; assignmentId: Id<"assignments">; token: string }[] = [];
    for (let i = 0; i < rows.length; i += 12) made.push(...(await w.inside<typeof made>("mutation", "visits", { companyId: company.id, place: { region: "MA", postal: "02108" }, rows: rows.slice(i, i + 12).map(({ n, phone, email, startsAt }) => ({ n, name: `Maya ${n}`, phone, email, crewPhone: `+1555202${1000 + n}`, startsAt, bookedAt: w.now() - 72 * HOUR })) })));
    rows.forEach((row, i) => visits.push({ company, ...row, ...made[i]! }));
  }));
  if (!hosted) await w.allow([...new Set(visits.flatMap((visit) => [visit.phone, ...(visit.email ? [visit.email] : []), `+1555202${1000 + visit.n}`]))]);
});
afterAll(async () => {
  try {
    if (hosted) {
      if (switched) await w.release(false);
      const tables = await w.inside<string[]>("query", "tables", {});
      const mine = await w.inside<{ id: Id<"companies"> }[]>("query", "leftBehind", {});
      const left = await Promise.all(mine.map(({ id }) => remove(id, tables)));
      console.log(`Removed ${mine.length} made-up companies. Rows left: ${left.reduce((sum, row) => sum + row.left, 0)}.`);
      expect(await w.inside("query", "leftBehind", {})).toEqual([]);
    }
  } finally {
    await w?.close();
  }
});

describe("every moment of a visit at once", () => {
  it("everything owed is planned once, for the right company, and told or given to a person", async () => {
    const { t } = w;
    const all: (() => Promise<unknown>)[] = [];
    for (const { company: c, jobId, kind, token, phone, startsAt } of visits) {
      const cancel = (as: As) => pressed("cancel", () => as.mutation(api.jobs.cancel, { companyId: c.id, jobId, reason: "Client asked", client: "notify" }));
      const look = () => pressed("remind", () => t.mutation(internal.notices.remind, { jobId }));
      const move = async () => {
        const to = { startsAt: startsAt + HOUR, endsAt: startsAt + 3 * HOUR };
        await pressed("move", async () => {
          const preview = await c.as.query(api.jobs.reschedulePreview, { companyId: c.id, jobId, ...to });
          await c.as.mutation(api.jobs.reschedule, { companyId: c.id, jobId, ...to, version: preview.version, client: "notify" });
        });
      };
      if (kind.name === "tomorrow" || kind.name === "soon") all.push(look, look, look);
      if (kind.name === "moved") all.push(move, move);
      if (kind.name === "cancelled") all.push(() => cancel(c.as), () => cancel(c.manager));
      if (kind.name === "race") all.push(look, move, () => cancel(c.manager), () => cancel(c.as), look);
      if (kind.name === "stopped") {
        const stop = { eventId: `nstress-${run}-${c.index}-${jobId}`, to: c.smsNumber, from: phone, body: "STOP", receivedAt: w.now() };
        // The same STOP, delivered three times, then a cancellation they still need to hear about.
        all.push(async () => {
          await Promise.all([1, 2, 3].map(() => pressed("stop", () => t.mutation(internal.inbound.telnyx, stop))));
          await Promise.all([cancel(c.as), cancel(c.manager)]);
        });
      }
      if (kind.name === "leaving") for (let i = 0; i < 2; i += 1) all.push(() => pressed("on my way", () => t.mutation(api.links.onMyWayJob, { token, etaMinutes: 20 })));
      if (kind.name === "late")
        all.push(async () => {
          await Promise.all([1, 2].map(() => pressed("late", () => t.mutation(api.links.reportDelayJob, { token, etaMinutes: 45, reason: "Traffic" }))));
          if (c.level !== "propose") return;
          const row = (await w.rows(c.id, "noticeObligations")).find((one) => one.jobId === jobId && one.state === "awaiting_approval");
          if (!row) return void faults.push("nobody was asked to approve a late message");
          await Promise.all([c.as, c.manager].map((as) => pressed("approve", () => as.mutation(api.notices.approve, { companyId: c.id, obligationId: row._id, seen: row.updatedAt }))));
        });
    }
    const began = Date.now();
    await Promise.all(all.map((one) => one()));
    const pressedFor = Date.now() - began;
    await atRest();
    // The backend's own round comes by every five minutes: it must find nothing left to say.
    const before = (await Promise.all(companies.map((c) => w.rows(c.id, "messages")))).flat().length;
    if (hosted) await sleep(5.5 * MINUTE);
    await atRest();
    expect(faults).toEqual([]);

    const bad: string[] = [];
    let owed = 0;
    for (const c of companies) {
      const [obligations, messages, tasks, jobs] = await Promise.all([w.rows(c.id, "noticeObligations"), w.rows(c.id, "messages"), w.rows(c.id, "tasks"), w.rows(c.id, "jobs")]);
      const keys = obligations.map((row) => row.key);
      if (new Set(keys).size !== keys.length) bad.push(`${c.name}: an obligation was made twice`);
      for (const message of messages) if (!hosted && message.status === "queued") bad.push(`${c.name}: a message still waiting`);
      if (hosted) for (const message of messages) if (["sent", "delivered", "unconfirmed"].includes(message.status)) bad.push(`${c.name}: a ${message.purpose} was handed to a provider`);
      for (const visit of visits.filter((one) => one.company === c)) {
        const where = `${c.name} (${c.level}), ${visit.kind.name} ${visit.n}`;
        const mine = obligations.filter((row) => row.jobId === visit.jobId && row.audience === "customer");
        const open = tasks.filter((task) => task.about?.id === visit.jobId && /^Tell /.test(task.title) && task.status !== "done" && task.status !== "cancelled").length;
        for (const rule of Object.keys(visit.kind.owed)) {
          owed += 1;
          const rows = mine.filter((row) => row.rule === rule && row.state !== "superseded");
          // Dispatch isn't allowed to say anything about being late in one company: a person is asked straight away.
          if (rule === "running_late" && c.level === "off") {
            if (open !== 1) bad.push(`${where}: ${open} to-dos about being late`);
            continue;
          }
          if (rows.length !== 1) bad.push(`${where}: ${rule} planned ${rows.length} times (${mine.map((row) => `${row.rule} ${row.state}`).join(", ")})`);
          const tried = messages.filter((row) => rows[0] && row.obligationId === rows[0]._id);
          if (new Set(tried.map((row) => row.channel)).size !== tried.length) bad.push(`${where}: ${rule} tried twice the same way`);
          if (visit.kind.name === "stopped" && tried.some((row) => row.channel === "sms" && row.status !== "not_sent")) bad.push(`${where}: a text after STOP`);
          const reached = rows.some((row) => row.state === "delivered" || row.state === "sent");
          if (visit.kind.critical === rule && reached === (open === 1)) bad.push(`${where}: ${rule} is ${rows[0]?.state}, with ${open} to-dos`);
        }
        const job = jobs.find((row) => row._id === visit.jobId)!;
        const wanted = ["cancelled", "race", "stopped"].includes(visit.kind.name) ? "cancelled" : "scheduled";
        if (job.status !== wanted) bad.push(`${where}: the visit is ${job.status}`);
        if (visit.kind.name === "moved" && job.startsAt !== visit.startsAt + HOUR) bad.push(`${where}: moved to the wrong time`);
      }
      const names = NAMES.filter((name) => name !== c.name);
      for (const message of messages) if (message.obligationId && names.some((name) => message.body.includes(name))) bad.push(`${c.name}: another company's name in a message`);
    }
    // Nothing here is an agent's own work, so no model was asked, live AI or not.
    for (const c of companies) for (const table of ["agentRuns", "aiUsage", "agentDailyUsage", "chatUsage"] as const) {
      const used = (await w.rows(c.id, table)).length;
      if (used) bad.push(`${c.name}: ${used} rows of ${table}`);
    }
    const after = (await Promise.all(companies.map((c) => w.rows(c.id, "messages")))).flat().length;
    const share = (list: number[], p: number) => [...list].sort((a, b) => a - b)[Math.min(list.length - 1, Math.floor(list.length * p))];
    const measured = JSON.stringify({ where: hosted ? "sandbox" : "this machine", companies: companies.length, visits: visits.length, presses: all.length, owed, pressedForMs: pressedFor, messages: before, afterTheNextRound: after, dropped: line.dropped, busy: line.busy, ms: Object.fromEntries(Object.entries(spent).map(([what, list]) => [what, { n: list.length, p50: share(list, 0.5), p95: share(list, 0.95), max: Math.max(...list) }])), broken: bad.length });
    console.log(measured);
    if (process.env.NOTICE_REPORT) writeFileSync(path.join(process.env.NOTICE_REPORT, `moments-${hosted ? "sandbox" : "local"}.json`), JSON.stringify({ measured: JSON.parse(measured), bad }, null, 1));
    expect(bad).toEqual([]);
    expect(after, "a later round says nothing new").toBe(before);
  });

  it("the office, a cleaner and a customer see it on their own screens, and what a person does there counts", async () => {
    const c = companies[1]!;
    const f = await front(w);
    try {
      const who = `nstress-${run}-${c.index}`;
      const late = visits.find((one) => one.company === c && one.kind.name === "late")!;
      const [desk, phone] = [await f.page({ who, ...DESK }), await f.page({ who: `${who}-manager`, ...PHONE })];
      const at = `/app/agents/dispatch/live-jobs?view=list&visit=${late.jobId}`;
      await Promise.all([desk.goto(at), phone.goto(at)]);
      const [panel, sheet] = [desk, phone].map((one) => one.locator("[data-visit-panel]")) as [ReturnType<typeof desk.locator>, ReturnType<typeof desk.locator>];
      await Promise.all([panel, sheet].map((one) => one.getByRole("button", { name: "Mark as told", exact: true }).waitFor()));
      await f.shot(desk, "moments-nobody-told");
      await panel.getByRole("button", { name: "Mark as told", exact: true }).click();
      await panel.getByLabel(/How did you tell/).fill("Rang them");
      await panel.getByRole("button", { name: "They have been told" }).dblclick();
      for (let i = 0; (await sheet.getByRole("button", { name: "Mark as told", exact: true }).count()) > 0; i += 1) {
        if (i > 60) throw new Error("The other device still asks.");
        await sleep(500);
      }
      const open = (await w.rows(c.id, "tasks")).filter((task) => task.about?.id === late.jobId && /^Tell /.test(task.title) && task.status !== "done" && task.status !== "cancelled");
      expect(open).toEqual([]);

      // The cleaner, late, arrives: the office's panel says so without anybody reloading it.
      const theirs = await f.page(PHONE);
      await theirs.goto(`/c/job/${late.token}`);
      await theirs.getByTestId("check-in").dblclick();
      await theirs.getByTestId("checked-in").waitFor();
      await f.shot(theirs, "moments-cleaner-arrived");
      expect((await w.rows(c.id, "jobs")).find((row) => row._id === late.jobId)?.status).toBe("in_progress");

      // The customer whose visit moved: her page has the new time and her own company's name.
      const moved = visits.find((one) => one.company === c && one.kind.name === "moved" && one.email)!;
      const token = await w.inside<string | null>("query", "carePage", { companyId: c.id, jobId: moved.jobId });
      expect(token, "her message carries her page").not.toBeNull();
      const hers = await f.page(PHONE);
      await hers.goto(`/c/care/${token}`);
      await hers.getByText(/private to you/).waitFor();
      const words = await hers.locator("body").innerText();
      expect(words.toLowerCase()).toContain(c.name.toLowerCase());
      const zone = (await w.rows(c.id, "jobs")).find((row) => row._id === moved.jobId)!;
      expect(zone.startsAt).toBe(moved.startsAt + HOUR);
      await f.shot(hers, "moments-customer-page");
      expect(f.problems).toEqual([]);
    } catch (error) {
      console.log(`What the pages said:\n${await f.said()}\nProblems: ${JSON.stringify(f.problems.slice(0, 8))}`);
      throw error;
    } finally {
      await f.close();
    }
  });

  it("with the deployment's switch off, nothing new is planned; people still are asked", async () => {
    const c = companies[1]!;
    await w.release(false);
    try {
      const rows = [0, 1].map((n) => ({ n: 900 + n, name: `Noor ${n}`, phone: `+1617555${2900 + n}`, email: null, crewPhone: `+1555202${1900 + n}`, bookedAt: w.now() - 72 * HOUR, startsAt: Math.round((w.now() + 23.8 * HOUR) / MINUTE) * MINUTE }));
      const made = await w.inside<{ jobId: Id<"jobs"> }[]>("mutation", "visits", { companyId: c.id, place: { region: "MA", postal: "02108" }, rows });
      if (!hosted) await w.allow(rows.map((row) => row.phone));
      for (const { jobId } of made) await Promise.all([1, 2].map(() => w.t.mutation(internal.notices.remind, { jobId })));
      await atRest();
      const planned = async () => (await w.rows(c.id, "noticeObligations")).filter((row: Doc<"noticeObligations">) => made.some((one) => one.jobId === row.jobId));
      expect(await planned()).toEqual([]);
    } finally {
      await w.release(true);
    }
  });
});
