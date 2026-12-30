/**
 * Every moment of a visit at once, in real time: people whose visit is tomorrow, in an hour, now, and overdue, for several
 * companies, with everything asked twice and much of it in the same instant. It needs neither a clock that moves nor a
 * provider, so it is the one that runs on the hosted sandbox:
 *
 *   NOTICE_TARGET=sandbox npx vitest run --config tests/backend/notices/vitest.config.ts moments
 *
 * There, nothing can leave: texts go to the product's own mock, which asks nobody anything, and the backend's guard refuses
 * every email address. So what is checked is that everything owed was planned once, for the right company, reached the mock
 * once or was refused, and ended with a person asked where it matters. On this machine the stand-ins deliver both.
 *
 * It stops before making anything if a request or a message could leave the backend, makes only its own companies, and removes
 * them. Nobody made up is put on the list of who may sign in there: the office acts from behind, by the same code as its
 * buttons, and its screens are this machine's to check. The sandbox also passes on to production what reaches its web address for somebody there (MOVED_TO). That is left as it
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
/** What the office does here. Signed in on this machine; on the sandbox, where only its own people may sign in, from behind (seed.ts). */
type Office = { cancel: (jobId: Id<"jobs">) => Promise<unknown>; move: (jobId: Id<"jobs">, to: { startsAt: number; endsAt: number }) => Promise<unknown>; approve: (row: Doc<"noticeObligations">) => Promise<unknown> };
type Company = { index: number; id: Id<"companies">; name: string; owner: Office; manager: Office; level: (typeof LEVELS)[number]; smsNumber: string };
type Visit = { company: Company; kind: Case; n: number; jobId: Id<"jobs">; assignmentId: Id<"assignments">; token: string; phone: string; email: string | null; startsAt: number };

function office(companyId: Id<"companies">, role: "owner" | "manager", as: Awaited<ReturnType<Live["company"]>>["as"] | null): Office {
  if (as)
    return {
      cancel: (jobId) => as.mutation(api.jobs.cancel, { companyId, jobId, reason: "Client asked", client: "notify" }),
      move: async (jobId, to) => {
        const { version } = await as.query(api.jobs.reschedulePreview, { companyId, jobId, ...to });
        return as.mutation(api.jobs.reschedule, { companyId, jobId, ...to, version, client: "notify" });
      },
      approve: (row) => as.mutation(api.notices.approve, { companyId, obligationId: row._id, seen: row.updatedAt }),
    };
  return {
    cancel: (jobId) => w.inside("mutation", "officeCancel", { companyId, role, jobId }),
    move: async (jobId, to) => {
      const { version } = await w.inside<{ version: string }>("query", "officeLook", { companyId, jobId, ...to });
      return w.inside("mutation", "officeMove", { companyId, role, jobId, ...to, version });
    },
    approve: (row) => w.inside("mutation", "officeDecide", { companyId, role, obligationId: row._id, seen: row.updatedAt }),
  };
}

/**
 * Where it is the middle of the day now, so that what is checked isn't the night: a client's texts wait for eight in the
 * morning where they live. Between about six in the morning and two in the afternoon, UTC, that is nowhere Selestial can text
 * (Guam is awake then, but its numbers aren't on the texting rates, so nobody would be reached and little would be checked).
 */
const PLACES = [
  { timezone: "America/New_York", region: "MA", postal: "02108", area: "617" },
  { timezone: "America/Los_Angeles", region: "CA", postal: "90012", area: "213" },
  { timezone: "Pacific/Honolulu", region: "HI", postal: "96813", area: "808" },
] as const;
function awake(): (typeof PLACES)[number] {
  const hour = (timezone: string) => Number(new Intl.DateTimeFormat("en-US", { timeZone: timezone, hour: "numeric", hourCycle: "h23" }).format(new Date(w.now())));
  const found = PLACES.find((place) => hour(place.timezone) >= 9 && hour(place.timezone) < 20);
  if (!found) throw new Error("It is night everywhere this can pretend to be. Run it after 14:00 UTC.");
  return found;
}

let w: Live;
let place: (typeof PLACES)[number];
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
    await sleep(1000);
    const moving = (await Promise.all(companies.map((c) => w.rows(c.id, "messages")))).flat().filter((row) => row.status === "queued" || row.status === "sending");
    calm = moving.length ? 0 : calm + 1;
    if (i > 150) {
      const kinds = moving.reduce<Record<string, number>>((sum, row) => {
        const kind = `${row.purpose} ${row.channel} ${row.provider} ${row.status}, tried ${row.attempts}, taken up ${row.attemptedAt ? new Date(row.attemptedAt).toISOString() : "never"}, waited ${Math.round((Date.now() - row.queuedAt) / 1000)}s, next ${row.nextTryAt ? Math.round((row.nextTryAt - Date.now()) / 1000) : "-"}s: ${row.problem ?? ""}`;
        return { ...sum, [kind]: (sum[kind] ?? 0) + 1 };
      }, {});
      throw new Error(`Its own messages never came to rest:\n${Object.entries(kinds).map(([kind, n]) => `${n} ${kind}`).join("\n")}`);
    }
  }
}

/** Removes a company and everything it has, and says what is left. What was still scheduled for it can write a little more meanwhile. */
async function remove(id: Id<"companies">, tables: string[]) {
  const sweep = async () => {
    let gone = 0;
    for (let i = 0; i < tables.length; i += 60)
      for (let rest = tables.slice(i, i + 60); rest.length; ) {
        const step = await w.inside<{ gone: number; again: string[] }>("mutation", "clear", { companyId: id, tables: rest });
        gone += step.gone;
        rest = step.again;
      }
    return gone;
  };
  let left = await sweep();
  for (let i = 0; left && i < 8; i += 1) {
    await sleep(2000);
    left = await sweep();
  }
  if (!left) await w.inside("mutation", "clearCompany", { companyId: id });
  return { left };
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
  place = awake();
  const { timezone } = place;
  for (let index = 0; index < NAMES.length; index += 1) {
    const who = `nstress-${run}-${index}`;
    const level = LEVELS[index]!;
    const name = NAMES[index]!;
    const smsNumber = `+1512555${1900 + index}`;
    let companyId: Id<"companies">;
    let signedIn: { owner: Awaited<ReturnType<Live["company"]>>["as"]; manager: Awaited<ReturnType<Live["company"]>>["as"] } | null = null;
    if (hosted) {
      companyId = await w.inside("mutation", "found", { subject: who, name, timezone });
      await w.inside("mutation", "prepare", { companyId, smsNumber, senderName: name, timezone });
      await w.inside("mutation", "join", { companyId, name: "Morgan Manager", email: `${who}-manager@example.com`, role: "manager" });
      await w.inside("mutation", "officeLevel", { companyId, action: "dispatch.notify_running_late", level });
      // The balance every real company has, from the sandbox's own stand-in for billing. Without it the messages never meet anywhere.
      await w.t.action(internal.billing.syncCompany, { companyId });
      expect(await w.inside<number | null>("query", "balance", { companyId }), "a balance to send from").toBeGreaterThan(0);
    } else {
      const c = await w.company(who, name, { timezone });
      companyId = c.companyId;
      await w.inside("mutation", "prepare", { companyId, smsNumber, senderName: name, timezone });
      signedIn = { owner: c.as, manager: await w.member(c.as, companyId, `${who}-manager`, "manager") };
      await c.as.mutation(api.permissions.set, { companyId, action: "dispatch.notify_running_late", level });
    }
    const on = { enabled: true };
    await w.inside("mutation", "choose", { companyId, state: "on", rules: { reminder_day_before: on, reminder_arrival: on, on_the_way: on, arrived: on, running_late: on, visit_summary: on, report_approved: on } });
    companies.push({ index, id: companyId, name, owner: office(companyId, "owner", signedIn?.owner ?? null), manager: office(companyId, "manager", signedIn?.manager ?? null), level, smsNumber });
  }
  await Promise.all(companies.map(async (company) => {
    const rows = CASES.flatMap((kind, k) => Array.from({ length: EACH }, (_, i) => {
      const n = k * EACH + i;
      // The same people in every company, by number and address. Half have an email as well.
      // One of the late ones can't take texts and has no email: somebody has to ring them, here as on the sandbox.
      const unreachable = kind.name === "late" && i === 0;
      return { kind, n, phone: `+1${place.area}${unreachable ? "5560001" : `555${2000 + n}`}`, email: !unreachable && n % 2 ? `m${n}@moments.test` : null, startsAt: Math.round((w.now() + kind.startsIn) / MINUTE) * MINUTE };
    }));
    const made: { jobId: Id<"jobs">; assignmentId: Id<"assignments">; token: string }[] = [];
    for (let i = 0; i < rows.length; i += 12) made.push(...(await w.inside<typeof made>("mutation", "visits", { companyId: company.id, place: { region: place.region, postal: place.postal }, rows: rows.slice(i, i + 12).map(({ n, phone, email, startsAt }) => ({ n, name: `Maya ${n}`, phone, email, crewPhone: `+1555202${1000 + n}`, startsAt, bookedAt: w.now() - 72 * HOUR })) })));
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
      await w.inside("mutation", "clearReceipts");
      console.log(`Removed ${mine.length} made-up companies. Rows left: ${left.reduce((sum, row) => sum + row.left, 0)}.`);
      expect(await w.inside("query", "leftBehind", {})).toEqual([]);
    }
  } finally {
    await w?.close();
  }
});

/** A visit nobody could be told about: the Owner marks it told on a desk, and the Manager's phone stops asking by itself. */
async function tellByHand(f: Awaited<ReturnType<typeof front>>, who: string, jobId: Id<"jobs">) {
  const [desk, phone] = [await f.page({ who, ...DESK }), await f.page({ who: `${who}-manager`, ...PHONE })];
  const at = `/app/agents/dispatch/live-jobs?view=list&visit=${jobId}`;
  await Promise.all([desk.goto(at), phone.goto(at)]);
  const [panel, sheet] = [desk.locator("[data-visit-panel]"), phone.locator("[data-visit-panel]")];
  await Promise.all([panel, sheet].map((one) => one.getByRole("button", { name: "Mark as told", exact: true }).waitFor()));
  await f.shot(desk, "moments-nobody-told");
  await panel.getByRole("button", { name: "Mark as told", exact: true }).click();
  await panel.getByLabel(/How did you tell/).fill("Rang them");
  await panel.getByRole("button", { name: "They have been told" }).dblclick();
  for (let i = 0; (await sheet.getByRole("button", { name: "Mark as told", exact: true }).count()) > 0; i += 1) {
    if (i > 60) throw new Error("The other device still asks.");
    await sleep(500);
  }
}

describe("every moment of a visit at once", () => {
  it("everything owed is planned once, for the right company, and told or given to a person", async () => {
    const { t } = w;
    const all: (() => Promise<unknown>)[] = [];
    for (const { company: c, jobId, kind, token, phone, startsAt } of visits) {
      const cancel = (who: Office) => pressed("cancel", () => who.cancel(jobId));
      const look = () => pressed("remind", () => t.mutation(internal.notices.remind, { jobId }));
      const move = () => pressed("move", () => c.owner.move(jobId, { startsAt: startsAt + HOUR, endsAt: startsAt + 3 * HOUR }));
      if (kind.name === "tomorrow" || kind.name === "soon") all.push(look, look, look);
      if (kind.name === "moved") all.push(move, move);
      if (kind.name === "cancelled") all.push(() => cancel(c.owner), () => cancel(c.manager));
      if (kind.name === "race") all.push(look, move, () => cancel(c.manager), () => cancel(c.owner), look);
      if (kind.name === "stopped") {
        const stop = { eventId: `nstress-${run}-${c.index}-${jobId}`, to: c.smsNumber, from: phone, body: "STOP", receivedAt: w.now() };
        // The same STOP, delivered three times, then a cancellation they still need to hear about.
        all.push(async () => {
          await Promise.all([1, 2, 3].map(() => pressed("stop", () => t.mutation(internal.inbound.telnyx, stop))));
          await Promise.all([cancel(c.owner), cancel(c.manager)]);
        });
      }
      if (kind.name === "leaving") for (let i = 0; i < 2; i += 1) all.push(() => pressed("on my way", () => t.mutation(api.links.onMyWayJob, { token, etaMinutes: 20 })));
      if (kind.name === "late")
        all.push(async () => {
          await Promise.all([1, 2].map(() => pressed("late", () => t.mutation(api.links.reportDelayJob, { token, etaMinutes: 45, reason: "Traffic" }))));
          if (c.level !== "propose") return;
          const row = (await w.rows(c.id, "noticeObligations")).find((one) => one.jobId === jobId && one.state === "awaiting_approval");
          if (!row) return void faults.push("nobody was asked to approve a late message");
          await Promise.all([c.owner, c.manager].map((who) => pressed("approve", () => who.approve(row))));
        });
    }
    const began = Date.now();
    // NOTICE_CROWD=on, on the sandbox, where messages are paid for: each company's one balance is written over and over while its messages go (seed.ts), so they collide there.
    const crowd = hosted && process.env.NOTICE_CROWD === "on" ? Promise.all(companies.map((c) => w.inside<number>("action", "crowdBalance", { companyId: c.id, forMs: 75_000 }))) : null;
    await Promise.all(all.map((one) => one()));
    const pressedFor = Date.now() - began;
    const crowded = (await crowd)?.reduce((sum, one) => sum + one, 0) ?? 0;
    await atRest();
    // The backend's own round comes by every five minutes: it must find nothing left to say.
    const said = async () => (await Promise.all(companies.map((c) => w.rows(c.id, "messages")))).flat();
    const before = (await said()).filter((row) => row.customerId).length;
    if (hosted && process.env.NOTICE_ROUND !== "off") await sleep(5.5 * MINUTE);
    await atRest();
    expect(faults).toEqual([]);

    const bad: string[] = [];
    const went: Record<string, number> = {};
    let owed = 0;
    for (const c of companies) {
      const [obligations, messages, tasks, jobs] = await Promise.all([w.rows(c.id, "noticeObligations"), w.rows(c.id, "messages"), w.rows(c.id, "tasks"), w.rows(c.id, "jobs")]);
      const keys = obligations.map((row) => row.key);
      if (new Set(keys).size !== keys.length) bad.push(`${c.name}: an obligation was made twice`);
      for (const message of messages) if (!hosted && message.status === "queued") bad.push(`${c.name}: a message still waiting`);
      // The sandbox's texts go to the product's own mock, which asks nobody anything. Nothing may have gone by any other way.
      if (hosted) for (const message of messages) if (["sent", "delivered", "unconfirmed", "sending"].includes(message.status) && message.provider !== "mock") bad.push(`${c.name}: a ${message.purpose} left by ${message.provider}`);
      for (const message of messages) went[`${message.channel ?? "sms"} by ${message.provider ?? "nothing"}: ${message.status}`] = (went[`${message.channel ?? "sms"} by ${message.provider ?? "nothing"}: ${message.status}`] ?? 0) + 1;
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
    const everything = await said();
    const after = everything.filter((row) => row.customerId).length;
    const purposes = everything.reduce<Record<string, number>>((sum, row) => ({ ...sum, [row.purpose]: (sum[row.purpose] ?? 0) + 1 }), {});
    const share = (list: number[], p: number) => [...list].sort((a, b) => a - b)[Math.min(list.length - 1, Math.floor(list.length * p))];
    const measured = JSON.stringify({ where: hosted ? "sandbox" : "this machine", companies: companies.length, visits: visits.length, presses: all.length, owed, pressedForMs: pressedFor, crowded, toClients: before, toClientsAfterTheNextRound: after, went, purposes, dropped: line.dropped, busy: line.busy, ms: Object.fromEntries(Object.entries(spent).map(([what, list]) => [what, { n: list.length, p50: share(list, 0.5), p95: share(list, 0.95), max: Math.max(...list) }])), broken: bad.length });
    console.log(measured);
    if (process.env.NOTICE_REPORT) writeFileSync(path.join(process.env.NOTICE_REPORT, `moments-${hosted ? "sandbox" : "local"}.json`), JSON.stringify({ measured: JSON.parse(measured), bad }, null, 1));
    expect(bad).toEqual([]);
    expect(after, "a later round says nothing new").toBe(before);
    // A run in which nobody could be reached obeys every rule above and shows very little.
    const reached = everything.filter((row) => row.purpose === "visit_notice" && (row.status === "sent" || row.status === "delivered")).length;
    expect(reached, "customers who were reached").toBeGreaterThan(owed / 2);
  });

  it(`${hosted ? "" : "the office, "}a cleaner and a customer see it on their own screens, and what a person does there counts`, async () => {
    const c = companies[1]!;
    const f = await front(w);
    try {
      const who = `nstress-${run}-${c.index}`;
      const late = visits.find((one) => one.company === c && one.kind.name === "late")!;
      if (hosted) {
        const row = (await w.rows(c.id, "noticeObligations")).find((one) => one.jobId === late.jobId && one.rule === "running_late")!;
        await Promise.all((["owner", "manager"] as const).map((role) => w.inside("mutation", "officeDecide", { companyId: c.id, role, obligationId: row._id, told: "Rang them" }).catch(() => undefined)));
      } else await tellByHand(f, who, late.jobId);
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
      const rows = [0, 1].map((n) => ({ n: 900 + n, name: `Noor ${n}`, phone: `+1${place.area}555${2900 + n}`, email: null, crewPhone: `+1555202${1900 + n}`, bookedAt: w.now() - 72 * HOUR, startsAt: Math.round((w.now() + 23.8 * HOUR) / MINUTE) * MINUTE }));
      const made = await w.inside<{ jobId: Id<"jobs"> }[]>("mutation", "visits", { companyId: c.id, place: { region: place.region, postal: place.postal }, rows });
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
