/**
 * Agents working together, on a real Convex backend on this machine, many at once. Started by ../collaboration.mjs, which
 * says what it needs. Everything a person does goes through the product's public functions, signed in as that person.
 *
 *   calm    several companies ask at once, every answer checked against that company's own schedule
 *   chaos   the same, while the model fails in every way it can, people pause, cancel, switch off and send twice, and the
 *           backend is killed and started again in the middle
 *   steps   a company's own workflow asks an agent and waits, for many clients at once
 *   volume  reading times with a year of conversations and a large company's records
 *   rush    a company's people all pressing at the same moment (./rush.ts)
 *   live    the same request with a real model, forwarded from here (OpenRouter; costs money, up to STRESS_DOLLARS)
 *
 * It ends with what must be true whatever happened: one answer or a named reason, nothing sent or booked, no credit held
 * or charged twice, nobody else's data.
 */
import { execFileSync } from "node:child_process";
import { writeFileSync } from "node:fs";

import { ConvexHttpClient } from "convex/browser";
import { makeFunctionReference } from "convex/server";

import { OWNER_ANSWERS, OWNER_ASKS } from "../../collabScript";
import { rush, type FailedJob } from "./rush";
import { CALM, standins } from "./standins";
import { templateOf } from "../../../convex/lib/workflows/custom/templates";
import type { Definition } from "../../../convex/lib/workflows/custom/types";

const env = (name: string) => process.env[name] ?? "";
const URL_ = env("CONVEX_SELF_HOSTED_URL");
const KEY = env("CONVEX_SELF_HOSTED_ADMIN_KEY");
const CONTAINER = env("STRESS_CONTAINER");
const PHASE = env("STRESS_PHASE") || "calm";
const SIZE = Number(env("STRESS_SIZE") || 1);
const COMPANIES = Number(env("STRESS_COMPANIES") || 0);
const EACH = Number(env("STRESS_EACH") || 0);
if (!["127.0.0.1", "localhost"].includes(new URL(URL_).hostname)) throw new Error("A throwaway backend on this machine only.");

/** The same run for the same seed, so a failure can be looked at again. */
let state = Number(env("STRESS_SEED") || 7);
const random = () => ((state = (state * 1_103_515_245 + 12_345) % 2_147_483_648) / 2_147_483_648);
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const outside = standins({ key: env("STRESS_TLS_KEY"), cert: env("STRESS_TLS_CERT"), host: "0.0.0.0", port: 443, random, ...(PHASE === "live" ? { live: Number(env("STRESS_DOLLARS") || 3) } : {}) });

type Row = Record<string, unknown> & { _id: string; companyId: string };
const ISSUER = "https://stress.example.test";
const fn = (name: string) => makeFunctionReference<"query">(name) as never;
/** Reads and writes this small machine could not finish in the backend's own time, by function. Tried again, and reported. */
const slowCalls = new Map<string, number>();
/** A dropped connection (the backend was killed) or a busy backend is tried again, as a browser would; a refusal is not. */
async function patiently<R>(work: () => Promise<R>, name = ""): Promise<R> {
  for (let attempt = 0; ; attempt++) {
    try {
      return await work();
    } catch (error) {
      const words = String((error as Error)?.message ?? error);
      if (/timed out/i.test(words) && attempt < 60) {
        slowCalls.set(name, (slowCalls.get(name) ?? 0) + 1);
        await sleep(500 + random() * 1000);
        continue;
      }
      if (attempt > 60 || !/fetch failed|ECONNREFUSED|ECONNRESET|socket|InternalServerError|TooManyConcurrent|ServiceUnavailable|OptimisticConcurrency|\b50[023]\b|other side closed/i.test(words)) throw error;
      await sleep(500);
    }
  }
}
function signedIn(subject: string) {
  const client = new ConvexHttpClient(URL_, { logger: false });
  (client as unknown as { setAdminAuth: (key: string, as: object) => void }).setAdminAuth(KEY, { subject, issuer: ISSUER, email: `${subject}@example.com`, emailVerified: true, name: subject });
  return {
    query: <R>(name: string, args: object) => patiently(() => client.query(fn(name), args as never) as Promise<R>, name),
    mutation: <R>(name: string, args: object) => patiently(() => client.mutation(fn(name), args as never) as Promise<R>, name),
  };
}
const staff = new ConvexHttpClient(URL_, { logger: false });
(staff as unknown as { setAdminAuth: (key: string) => void }).setAdminAuth(KEY);
const inside = <R>(kind: "query" | "mutation", name: string, args: object) => patiently(() => (staff[kind] as (f: never, a: never) => Promise<R>)(fn(name), args as never), name);

async function table(name: string, fields: string[], size = 200): Promise<Row[]> {
  const rows: Row[] = [];
  let cursor: string | null = null;
  do {
    const out: { rows: Row[]; cursor: string | null } = await inside("query", "collabStress:page", { table: name, fields, cursor, size });
    rows.push(...out.rows);
    cursor = out.cursor;
  } while (cursor);
  return rows;
}

/** The background jobs that failed. */
async function failedJobs(): Promise<FailedJob[]> {
  const rows: FailedJob[] = [];
  let cursor: string | null = null;
  do {
    const out: { failed: FailedJob[]; cursor: string | null } = await inside("query", "collabStress:pendingJobs", { cursor });
    rows.push(...out.failed);
    cursor = out.cursor;
  } while (cursor);
  return rows;
}

// ── The companies ────────────────────────────────────────────────────────────────────────────────

/** This company's coming Thursdays and Fridays, as dates where it is. */
function coming(weekday: number, count: number): string[] {
  const out: string[] = [];
  for (let ahead = 1; out.length < count; ahead++) {
    const at = new Date(Date.now() + ahead * 86_400_000);
    if (new Intl.DateTimeFormat("en-US", { weekday: "short", timeZone: "America/New_York" }).format(at) === ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"][weekday]) out.push(new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York" }).format(at));
  }
  return out;
}

const run = env("STRESS_RUN") || Math.random().toString(36).slice(2, 8);
async function company(index: number, options: { agents?: string[]; workflows?: boolean; /** What is there before Maya and Devon join, so none of it is theirs. */ first?: (companyId: string) => Promise<void> } = {}) {
  const subject = `stress-${run}-${index}`;
  const owner = signedIn(subject);
  const terms = await owner.query<{ documentId: string }>("agreements:currentTerms", {});
  const companyId = await owner.mutation<string>("companies:create", { name: `Stress Cleaning ${run} ${index}`, timezone: "America/New_York", acceptTerms: terms.documentId });
  await inside("mutation", "collabStress:prepare", { companyId, smsNumber: `+1410555${String(1000 + index)}`, agents: options.agents ?? [], workflows: options.workflows ?? false });
  await options.first?.(companyId);
  const cleaners: string[] = [];
  for (const name of ["Maya", "Devon"]) {
    const cleanerId = await owner.mutation<string>("cleaners:create", { companyId, name, engagement: "contractor", skills: [], serviceAreas: ["21230"] });
    await owner.mutation("cleaners:setStatus", { companyId, cleanerId, status: "ready" });
    await owner.mutation("availability:setWeek", { companyId, cleanerId, windows: [4, 5].map((weekday) => ({ weekday, startMinute: 480, endMinute: 1020 })) });
    cleaners.push(cleanerId);
  }
  // Each company's truth is its own: which day is short, and on how many of the eight dates.
  const short = index % 2 ? "Thursday" : "Friday";
  const missing = 2 + (index % 3);
  await inside("mutation", "collabStress:away", { companyId, cleanerId: cleaners[1], dates: coming(short === "Friday" ? 5 : 4, 7).slice(2, 2 + missing) });
  const best = short === "Friday" ? "Thursday" : "Friday";
  return { index, subject, owner, companyId, best, answer: `${best} at 9 AM is the stronger option. A crew of 2 is free on 8 of 8 ${best}s and ${8 - missing} of 8 ${short}s.` };
}
type Company = Awaited<ReturnType<typeof company>>;

/** Companies whose Owner switched it off for a while. */
const switchedOff = new Set<string>();
/** Times someone saw a failure and tried again, as the screen offers. */
let again = 0;

// ── One person's request, from asking to the answer ──────────────────────────────────────────────

type Thread = { messages: { role: string; text?: string; collabId?: string | null; run?: { status: string; result?: string | null; collabId?: string | null } | null }[] };
type Asked = { company: Company; threadId: string; customerId: string; plan: "wait" | "cancel" | "pause" | "twice"; startedAt: number; answeredAt?: number; saw?: string; text: string };

async function customer(c: Company, n: number) {
  const customerId = await c.owner.mutation<string>("customers:create", { companyId: c.companyId, name: `Client ${c.index}-${n}`, kind: "home" });
  const propertyId = await c.owner.mutation<string>("properties:create", { companyId: c.companyId, customerId, kind: "home", address: { line1: `${n + 1} Light St`, city: "Baltimore", region: "MD", postalCode: "21230" } });
  return { customerId, propertyId };
}
const conversationOf = async (one: Asked) => (await one.company.owner.query<{ page: { id: string; status: string }[] }>("agentCollab:list", { companyId: one.company.companyId, record: { table: "customers", id: one.customerId }, paginationOpts: { numItems: 5, cursor: null } })).page[0] ?? null;
/** The same, the way the chat finds it. */
async function sharedOf(one: Asked) {
  const id = (await thread(one)).messages.map((row) => row.run?.collabId ?? row.collabId).find(Boolean);
  return id ? one.company.owner.query<{ id: string; status: string; waiting: { requestId: string; revision: number }[] } | null>("agentCollab:get", { companyId: one.company.companyId, conversationId: id }) : null;
}
const thread = (one: Asked) => one.company.owner.query<Thread>("agentChat:thread", { companyId: one.company.companyId, threadId: one.threadId });
const finals = (shown: Thread) => shown.messages.map((row) => row.run).filter((row) => row?.status === "done" && /stronger option|couldn't confirm/.test(row.result ?? "")).map((row) => row!.result!);

async function ask(c: Company, n: number, plan: Asked["plan"]): Promise<Asked> {
  const { customerId, propertyId } = await customer(c, n);
  const { companyId } = c;
  const text = `${OWNER_ASKS}\n\nIt is for customers:${customerId}, at properties:${propertyId}.`;
  const sent = await c.owner.mutation<{ threadId: string }>("agentChat:send", { companyId, agent: "sales", text, clientKey: `ask-${run}-${c.index}-${n}` });
  return { company: c, threadId: sent.threadId, customerId, plan, startedAt: Date.now(), text };
}

/** Answers the one question, does what this person does on the way, and waits for the end. */
async function follow(one: Asked, within: number): Promise<Asked> {
  const { owner, companyId } = one.company;
  let answered = false;
  let acted = false;
  let resent = 0;
  while (Date.now() - one.startedAt < within) {
    const conversation = await conversationOf(one);
    if (!answered && conversation?.status === "needs_you") {
      // In whatever words: Sales's own, or Dispatch's when Sales could not put it itself.
      if ((await sharedOf(one))?.waiting.length) {
        if (!acted && one.plan === "cancel") {
          acted = true;
          await owner.mutation("agentCollabWork:cancel", { companyId, conversationId: conversation.id });
          one.answeredAt = Date.now();
          return one;
        }
        const say = (key: string) => owner.mutation("agentChat:send", { companyId, agent: "sales", threadId: one.threadId, text: OWNER_ANSWERS, clientKey: `${key}-${one.threadId}` });
        // Sent twice by an impatient click: the browser's key is the same.
        if (one.plan === "twice") await Promise.all([say("answer"), say("answer")]);
        else await say("answer");
        answered = true;
      }
    } else if (answered && !acted && one.plan === "pause" && conversation && ["active", "waiting"].includes(conversation.status)) {
      acted = true;
      await owner.mutation("agentCollabWork:pause", { companyId, conversationId: conversation.id, paused: true }).catch(() => undefined);
      await sleep(3000 + random() * 5000);
      await owner.mutation("agentCollabWork:pause", { companyId, conversationId: conversation.id, paused: false }).catch(() => undefined);
    }
    const shown = await thread(one);
    const latest = shown.messages.filter((row) => row.role === "user").at(-1)?.run?.status ?? "";
    // Their request failed before anyone was asked, and the chat says so: they send it again.
    if (!conversation && latest === "failed" && resent < 6) {
      resent++;
      again++;
      await sleep(10_000);
      await owner.mutation("agentChat:send", { companyId, agent: "sales", threadId: one.threadId, text: one.text, clientKey: `resend-${resent}-${one.threadId}` }).catch(() => undefined);
    }
    // Their answer was lost with the run that carried it (the model was down): they see that, and answer on the question's own card.
    if (answered && conversation?.status === "needs_you" && ["failed", "stopped"].includes(latest)) {
      const open = await sharedOf(one);
      const [question] = open?.waiting ?? [];
      if (open && question) {
        again++;
        await owner.mutation("agentCollabWork:answer", { companyId, conversationId: open.id, requestId: question.requestId, revision: question.revision, text: OWNER_ANSWERS }).catch(() => undefined);
      }
    }
    // Asked while the Owner had it off: it works one way, as before, and nothing comes back to wait for.
    if (!conversation && latest === "done" && Date.now() - one.startedAt > 120_000) return one;
    const said = finals(shown);
    if (said.length) {
      one.saw = said[0];
      one.answeredAt = Date.now();
      return one;
    }
    await sleep(4000 + random() * 2000);
  }
  return one;
}

// ── What must be true whatever happened ──────────────────────────────────────────────────────────

const checks: { name: string; ok: boolean; detail: string }[] = [];
const check = (name: string, ok: boolean, detail = "") => {
  checks.push({ name, ok, detail });
  console.log(`${ok ? "ok  " : "FAIL"} ${name}${detail ? `: ${detail}` : ""}`);
};
const OPEN_RUNS = ["queued", "running", "waiting_approval", "waiting_reply"];

async function settled(companies: Company[], asked: Asked[], within: number): Promise<void> {
  const ours = new Set(companies.map((row) => row.companyId));
  const mine = async (name: string, fields: string[], size?: number) => (await table(name, fields, size)).filter((row) => ours.has(row.companyId));
  // Nothing is left going on by itself, or it says when it is looked at again.
  const until = Date.now() + within;
  let runs = await mine("agentRuns", ["agent", "status", "costMicros", "executionId", "collab", "entityKey", "error", "endReason"], 40);
  while (Date.now() < until && runs.some((row) => OPEN_RUNS.includes(String(row.status)))) {
    await sleep(3000);
    runs = await mine("agentRuns", ["agent", "status", "costMicros", "executionId", "collab", "entityKey", "error", "endReason"], 40);
  }
  const left = runs.filter((row) => OPEN_RUNS.includes(String(row.status)));
  check("no run is left going on or waiting", left.length === 0, left.map((row) => `${row.agent} ${row.status}`).slice(0, 5).join(", "));

  const conversations = await mine("agentConversations", ["status", "holder", "used", "limits", "outcome", "origin", "memberId", "overdueTaskId"]);
  const byThread = new Map(conversations.map((row) => [(row.origin as { threadId?: string }).threadId, row]));
  const requests = await mine("agentRequests", ["conversationId", "state", "closedWhy"]);
  let right = 0;
  const wrong: string[] = [];
  const reasons: string[] = [];
  for (const one of asked) {
    const row = byThread.get(one.threadId);
    const said = finals(await thread(one));
    if (!said.length && !row && switchedOff.has(one.company.companyId)) reasons.push("asked while the Owner had it switched off: one way, as before");
    else if (one.plan === "cancel") {
      if (row?.status !== "cancelled" || said.length) wrong.push(`cancelled, yet ${row?.status} with ${said.length} answers`);
      else right++;
    } else if (said.length === 1 && said[0].startsWith(one.company.answer) && row?.status === "resolved") right++;
    // Said plainly that it isn't known, and Dispatch really could not check: honest, and no figure was made up.
    else if (said.length === 1 && said[0].startsWith("I couldn't confirm") && requests.some((request) => request.conversationId === row?._id && request.state === "blocked")) reasons.push(`told it couldn't be confirmed: ${requests.find((request) => request.conversationId === row?._id && request.state === "blocked")!.closedWhy}`.slice(0, 160));
    else if (!said.length && row && ["needs_you", "resolved"].includes(String(row.status))) reasons.push(`${row.status}: ${String(row.outcome ?? "a person is told")}`.slice(0, 160));
    else wrong.push(`${said.length} answers, ${row?.status}: ${said[0]?.slice(0, 120) ?? ""} (wanted ${one.company.answer})`);
  }
  if (asked.length) check("every request has one right answer, a cancellation, or a named reason", wrong.length === 0, `${right} of ${asked.length} right${reasons.length ? `, ${reasons.length} with a reason (${[...new Set(reasons)].slice(0, 3).join(" | ")})` : ""}${wrong.length ? `; ${wrong.slice(0, 4).join(" | ")}` : ""}`);

  const over = conversations.filter((row) => { const used = row.used as Record<string, number>, limits = row.limits as Record<string, number>; return used.runs > limits.runs || used.requests > limits.requests || used.costMicros > limits.costMicros; });
  check("no shared work went over its budget", over.length === 0, `most runs under one question: ${Math.max(0, ...conversations.map((row) => (row.used as { runs: number }).runs))}`);

  for (const name of ["jobs", "bookings", "approvals", "assignments", "salesQuotes"]) check(`nothing in ${name}`, (await mine(name, ["status"])).length === 0);
  const outbound = (await mine("messages", ["purpose", "status"])).filter((row) => row.purpose !== "member_notice" && row.purpose !== "owner_notice");
  check("nobody outside was written to", outbound.length === 0, outbound.map((row) => row.purpose).slice(0, 3).join(", "));

  // Billing: what the product recorded and what the billing service holds are the same story.
  const waitUntil = Date.now() + 90_000;
  let executions = await mine("aiExecutions", ["state", "settlement", "lockId", "charged"]);
  const unsettled = () => executions.filter((row) => row.lockId && !["confirmed", "released", "none", "expired"].includes(String(row.settlement)));
  while (unsettled().length && Date.now() < waitUntil) {
    await sleep(3000);
    executions = await mine("aiExecutions", ["state", "settlement", "lockId", "charged"]);
  }
  const lockIds = new Set(executions.map((row) => row.lockId).filter(Boolean));
  const locks = [...outside.billing.state.locks.entries()].filter(([id]) => lockIds.has(id));
  // A hold a killed worker never closed ends by its own time, on the billing side too: past it, nothing is held.
  const held = locks.filter(([, lock]) => lock.finalized === null && lock.expiresAt > Date.now());
  const lapsed = locks.filter(([, lock]) => lock.finalized === null && lock.expiresAt <= Date.now());
  const charged = executions.filter((row) => Number(row.charged ?? 0) > 0);
  const confirmed = locks.filter(([, lock]) => lock.finalized === "confirm");
  check("no credit is left on hold", held.length === 0, `${locks.length} holds: ${confirmed.length} charged, ${locks.length - confirmed.length - held.length - lapsed.length} released${lapsed.length ? `, ${lapsed.length} lapsed with the worker that had them` : ""}${held.length ? `, ${held.length} open (${JSON.stringify(executions.filter((row) => held.some(([id]) => id === row.lockId)).map((row) => [row.state, row.settlement]).slice(0, 4))})` : ""}`);
  check("each charge is recorded once on both sides", charged.length === confirmed.length && new Set(charged.map((row) => row.lockId)).size === charged.length, `${charged.length} here, ${confirmed.length} there`);
  const doneRuns = runs.filter((row) => row.status === "done").length;
  check("only finished work was charged", charged.length <= doneRuns, `${charged.length} charges for ${doneRuns} finished runs of ${runs.length}`);

  // Nobody reads another company's, by the list, the address or the record.
  if (companies.length > 1 && conversations.length) {
    const [a, b] = companies;
    const theirs = conversations.find((row) => row.companyId === b.companyId)!;
    const list = await a.owner.query<{ page: { id: string }[] }>("agentCollab:list", { companyId: a.companyId, paginationOpts: { numItems: 100, cursor: null } });
    const others = new Set(conversations.filter((row) => row.companyId !== a.companyId).map((row) => row._id));
    const opened = await a.owner.query("agentCollab:get", { companyId: a.companyId, conversationId: theirs._id }).catch(() => null);
    const asB = await a.owner.query("agentCollab:list", { companyId: b.companyId, paginationOpts: { numItems: 5, cursor: null } }).then(() => "open", () => "refused");
    check("no company sees another's", !list.page.some((row) => others.has(row.id)) && opened === null && asB === "refused");
  }
  const failed = await failedJobs();
  const cutOff = [...new Set(failed.map((row) => row.name.split(":").at(-1)!))];
  // With the backend killed under them, steps are cut off. What counts then is above: everything they were for was picked up again.
  if (PHASE === "chaos") console.log(`     steps cut off or turned away, and picked up again: ${failed.length} (${cutOff.join(", ") || "none"})`);
  else check("no background job failed", failed.length === 0, [...new Set(failed.map((row) => `${row.name}: ${row.state.error ?? ""}`.slice(0, 200)))].slice(0, 4).join(" | "));
}

const percentile = (rows: number[], p: number) => rows.toSorted((a, b) => a - b)[Math.min(rows.length - 1, Math.floor((rows.length * p) / 100))] ?? 0;
function speed(asked: Asked[]) {
  const took = asked.filter((one) => one.saw).map((one) => one.answeredAt! - one.startedAt);
  if (took.length) console.log(`     answers: half within ${(percentile(took, 50) / 1000).toFixed(1)} s, 95 in 100 within ${(percentile(took, 95) / 1000).toFixed(1)} s, slowest ${(Math.max(...took) / 1000).toFixed(1)} s; model calls ${outside.model.calls}, failed ${outside.model.failed}, at once ${outside.model.most}${again ? `; ${again} times someone saw a failure and tried again` : ""}`);
}

// ── The phases ───────────────────────────────────────────────────────────────────────────────────

async function calm() {
  const companies = await Promise.all(Array.from({ length: COMPANIES || 5 }, (_, i) => company(i)));
  outside.set(CALM);
  const plans: Asked["plan"][] = ["wait", "wait", "wait", "twice", "wait", "cancel", "wait", "pause"];
  const each = EACH || 4 * SIZE;
  // What a person does goes on from one company to the next, so a small run has every kind too.
  const asked = await Promise.all(companies.flatMap((c, at) => Array.from({ length: each }, (_, n) => ask(c, n, plans[(at * each + n) % plans.length]))));
  await Promise.all(asked.map((one) => follow(one, Number(env("STRESS_WITHIN") || 15 * 60_000))));
  speed(asked);
  await settled(companies, asked, 30_000);
}

async function chaos() {
  const companies = await Promise.all(Array.from({ length: 4 }, (_, i) => company(i)));
  outside.set({ busy: 0.04, broken: 0.03, dropped: 0.02, garbled: 0.01, slow: [100, 900] });
  const plans: Asked["plan"][] = ["wait", "pause", "twice", "wait", "cancel", "wait"];
  const asked = await Promise.all(companies.flatMap((c) => Array.from({ length: 6 * SIZE }, (_, n) => ask(c, n, plans[n % plans.length]))));
  const going = Promise.all(asked.map((one) => follow(one, 40 * 60_000)));
  const events = (async () => {
    for (const at of [6000, 9000]) {
      await sleep(at);
      const busy = (await table("agentRuns", ["status"], 40)).filter((row) => row.status === "running").length;
      execFileSync("docker", ["kill", "-s", "KILL", CONTAINER], { stdio: "ignore" });
      await sleep(1500);
      execFileSync("docker", ["start", CONTAINER], { stdio: "ignore" });
      console.log(`     the backend was killed with ${busy} runs going, and started again`);
    }
    await sleep(4000);
    const off = companies[1];
    switchedOff.add(off.companyId);
    await off.owner.mutation("agentCollabWork:saveSettings", { companyId: off.companyId, stopped: true });
    await sleep(20_000);
    await off.owner.mutation("agentCollabWork:saveSettings", { companyId: off.companyId, stopped: false });
    console.log("     one Owner switched it off for 20 seconds, and on again");
    outside.set({ down: true });
    await sleep(15_000);
    outside.set({ down: false });
    console.log("     the model was down for everyone for 15 seconds");
  })();
  await Promise.all([going, events]);
  speed(asked);
  await settled(companies, asked, 25 * 60_000);
}

async function steps() {
  const companies = await Promise.all([0, 1].map((i) => company(i, { agents: ["marketing", "dispatch"], workflows: true })));
  outside.set({ ...CALM, slow: [100, 600] });
  const base = templateOf("reengage");
  if (base?.status !== "ready") throw new Error("no template");
  const definition: Definition = {
    ...base.definition,
    start: "ask",
    steps: [
      { id: "ask", kind: "action", action: "team.ask_agent", title: "Ask Marketing", inputs: { agent: "marketing", note: "Prepare one campaign for quiet clients, only if the schedule has room. Don't start it.", then: "wait" }, control: "automatic", onFailure: "person", next: "tell" },
      { id: "tell", kind: "action", action: "team.open_task", title: "Look at the campaign", inputs: { title: "Look at the campaign", note: "Read what Marketing prepared.", due_hours: 24 }, control: "automatic", onFailure: "person", next: "done" },
      base.definition.steps.find((step) => step.id === "done")!,
    ],
  };
  const each = 15 * SIZE;
  const clients = new Map<string, string[]>();
  for (const c of companies) {
    const { companyId, owner } = c;
    const { id } = await owner.mutation<{ id: string }>("workflowStudio:create", { companyId, name: "Fill quiet weeks" });
    const saved = await owner.mutation<{ ok: boolean; version: number }>("workflowStudio:edit", { companyId, workflowId: id, version: 1, edits: [{ op: "replace", definition }] });
    await owner.mutation("workflowStudio:test", { companyId, workflowId: id, version: saved.version });
    const live = await owner.mutation<{ ok: boolean }>("workflowStudio:publish", { companyId, workflowId: id, version: saved.version });
    if (!live.ok) throw new Error(`The workflow could not be published: ${JSON.stringify(live)}`);
    clients.set(companyId, await Promise.all(Array.from({ length: each }, async (_, n) => (await customer(c, n)).customerId)));
  }
  await Promise.all(companies.flatMap((c) => clients.get(c.companyId)!.map((customerId) => inside("mutation", "collabStress:signal", { companyId: c.companyId, customerId }))));
  const started = Date.now();
  const ours = new Set(companies.map((c) => c.companyId));
  const read = async () => (await table("customWorkflowRuns", ["status", "words", "doing", "recordId"])).filter((row) => ours.has(row.companyId));
  let rows = await read();
  while (Date.now() - started < 240_000 && (rows.length < each * 2 || rows.some((row) => row.status === "active"))) {
    await sleep(1500);
    rows = await read();
  }
  console.log(`     ${rows.length} workflow runs in ${((Date.now() - started) / 1000).toFixed(0)} s; model calls ${outside.model.calls}, at once ${outside.model.most}`);
  check("every client's workflow finished", rows.length === each * 2 && rows.every((row) => row.status === "completed"), [...new Set(rows.filter((row) => row.status !== "completed").map((row) => `${row.status} ${row.doing ?? ""}: ${row.words}`))].slice(0, 4).join(" | "));
  const told = (await table("tasks", ["title", "_creationTime", "about", "status"])).filter((row) => ours.has(row.companyId) && row.title === "Look at the campaign");
  check("the next step came once for each, no more and no fewer", told.length === each * 2, `${told.length} of ${each * 2}`);
  const story = (await table("customWorkflowSteps", ["runId", "words", "at", "kind", "taskId", "agentRunId"])).filter((row) => ours.has(row.companyId));
  const finished = new Map(story.filter((row) => String(row.words).startsWith("Marketing finished: Campaign ready. Room: Yes, most of it is open.")).map((row) => [row.runId, row]));
  const early = told.filter((task) => { const step = story.find((row) => row.taskId === task._id); const answer = step && finished.get(step.runId); return !answer || Number(answer.at) > Number(step.at) || Number(task._creationTime) + 1 < Number(answer._creationTime); });
  check("and only after the answer was there", finished.size === each * 2 && early.length === 0, `${finished.size} answers, ${early.length} out of order`);
  await settled(companies, [], 60_000);
}

async function volume() {
  const sizes = { customers: 2000 * SIZE, cleaners: 200, jobs: 8000 * SIZE, conversations: 8000 * SIZE };
  const places: { customerId: string; propertyId: string }[] = [];
  const now = Date.now();
  const c = await company(0, {
    first: async (companyId) => {
      for (let offset = 0; offset < sizes.customers; offset += 500) places.push(...(await inside<typeof places>("mutation", "capacitySeed:customers", { companyId, offset, count: 500 })));
      await inside("mutation", "capacitySeed:cleaners", { companyId, offset: 0, count: sizes.cleaners });
      for (let offset = 0; offset < sizes.jobs; offset += 500) await inside("mutation", "capacitySeed:jobs", { companyId, places: places.slice((offset / 10) % places.length, ((offset / 10) % places.length) + 50), offset, count: 500, from: now - 45 * 86_400_000, days: 90 });
    },
  });
  const customerIds = places.map((row) => row.customerId);
  for (let from = 0; from < sizes.conversations; from += 500) await Promise.all([0, 250].map((more) => inside("mutation", "collabStress:history", { companyId: c.companyId, customerIds, from: from + more, count: 250 })));
  console.log(`     seeded in ${((Date.now() - now) / 1000).toFixed(0)} s: ${JSON.stringify(sizes)}`);
  const first = { numItems: 25, cursor: null };
  const reads: [string, string, object][] = [
    ["Agent conversations: all", "agentCollab:list", { paginationOpts: first }],
    ["Agent conversations: needs you", "agentCollab:list", { view: "needs_you", paginationOpts: first }],
    ["Agent conversations: one agent", "agentCollab:list", { agent: "recruiter", paginationOpts: first }],
    ["Agent conversations: one client", "agentCollab:list", { record: { table: "customers", id: customerIds[0] }, paginationOpts: first }],
    ["Agent conversations: search", "agentCollab:list", { search: "cover this week", paginationOpts: first }],
    ["Agent conversations: counts", "agentCollab:counts", {}],
    ["On a client's page", "agentCollab:forRecord", { table: "customers", id: customerIds[0] }],
  ];
  for (const [title, name, args] of reads) {
    const took: number[] = [];
    let problem = "";
    for (let i = 0; i < 5 && !problem; i++) {
      const at = performance.now();
      // A new argument each time where there is one, so the backend's own cache doesn't answer.
      await signedIn(c.subject).query(name, { companyId: c.companyId, ...args }).catch((error: Error) => (problem = error.message.slice(0, 160)));
      took.push(performance.now() - at);
    }
    check(title, !problem && took[0] < 1500, problem || `${Math.round(took[0])} ms first, ${Math.round(percentile(took.slice(1), 50))} ms after`);
  }
  // And the work itself, with 200 cleaners and thousands of visits to read through.
  const asked = await Promise.all(Array.from({ length: 6 }, (_, n) => ask(c, n, "wait")));
  await Promise.all(asked.map((one) => follow(one, 120_000)));
  speed(asked);
  const ends = await Promise.all(asked.map(async (one) => ({ said: finals(await thread(one)), row: await conversationOf(one) })));
  check("the same request is answered at this size", ends.every((one) => one.said.length === 1 && one.said[0].startsWith(c.answer) && one.row?.status === "resolved"), `${ends.filter((one) => one.said[0]?.startsWith(c.answer)).length} of ${ends.length} right; ${ends[0].said[0]?.slice(0, 130) ?? `no answer, ${ends[0].row?.status}`}`);
  const at = performance.now();
  await inside("mutation", "agents/collab/deliver:sweep", {});
  check("the five-minute repair", performance.now() - at < 5000, `${Math.round(performance.now() - at)} ms`);
}

/**
 * A real model in every seat. The person answers whatever it asks, once: after the question is on screen, or the moment it
 * is asked, while the agent may still be talking. What it said is kept for a person to read.
 */
async function live() {
  const companies = await Promise.all(Array.from({ length: COMPANIES || 2 }, (_, i) => company(i)));
  // after, at once: Dispatch is to be asked, and the person's answer comes once they read the question, or at that moment.
  // direct: the request as the Owner wrote it, where Sales may look for itself.
  const ways = (env("STRESS_WAYS") ? env("STRESS_WAYS").split(",") : ["after", "at once", "direct"]) as ("after" | "at once" | "direct")[];
  const asked = await Promise.all(companies.flatMap((c) => Array.from({ length: EACH || ways.length }, async (_, n) => {
    const way = ways[n % ways.length];
    const { customerId, propertyId } = await customer(c, n);
    const text = way === "direct" ? OWNER_ASKS : `Ask Dispatch about this and tell me what they find. ${OWNER_ASKS}`;
    const sent = await c.owner.mutation<{ threadId: string }>("agentChat:send", { companyId: c.companyId, agent: "sales", text, records: [{ table: "customers", id: customerId }, { table: "properties", id: propertyId }], clientKey: `live-${run}-${c.index}-${n}` });
    return { company: c, threadId: sent.threadId, customerId, plan: "wait" as const, startedAt: Date.now(), way, text };
  })));
  const told: Record<string, unknown>[] = [];
  await Promise.all(asked.map(async (one) => {
    const { owner, companyId } = one.company;
    let answers = 0;
    let row: Awaited<ReturnType<typeof sharedOf>> = null;
    for (;;) {
      row = await sharedOf(one);
      if (row?.status === "needs_you" && answers === 0) {
        if (row.waiting.length) {
          if (one.way === "after") await sleep(12_000);
          answers++;
          await owner.mutation("agentChat:send", { companyId, agent: "sales", threadId: one.threadId, text: OWNER_ANSWERS, clientKey: `answer-${one.threadId}` });
        }
      }
      const going = (await thread(one)).messages.some((message) => message.run && ["queued", "running"].includes(message.run.status));
      if (!going && row && ["resolved", "cancelled", "blocked"].includes(row.status)) break;
      if (one.way === "direct" && !going && !row) break;
      if (!going && !row && Date.now() - one.startedAt > 60_000) break;
      if (Date.now() - one.startedAt > 600_000) break;
      await sleep(one.way === "at once" ? 700 : 3000);
    }
    const shown = await thread(one);
    const conversation = row ? await owner.query<object>("agentCollab:get", { companyId, conversationId: row.id }) : null;
    // The client's own page shows it too, whether or not the agent repeated whom it was about.
    if (row) check(`company ${one.company.index}, ${one.way}: on the client's page`, (await conversationOf(one))?.id === row.id);
    told.push({ company: one.company.index, way: one.way, wanted: one.company.answer, seconds: Math.round((Date.now() - one.startedAt) / 1000), status: row?.status ?? "no shared work", answers, chat: shown.messages.map((message) => ({ role: message.role, text: message.text, result: message.run?.result, status: message.run?.status })), conversation });
  }));
  if (env("STRESS_REPORT")) writeFileSync(env("STRESS_REPORT").replace(/\.json$/, "-said.json"), JSON.stringify(told, null, 2));
  for (const one of told) {
    const last = (one.chat as { result?: string }[]).map((row) => row.result).filter(Boolean).at(-1) ?? "";
    const [, best, , ok, short] = /^(\w+) at 9 AM.*free on (8) of 8 \w+ and (\d) of 8 (\w+)s\./.exec(String(one.wanted).replace(/A crew of 2 is /, "")) ?? [];
    void ok;
    void short;
    const other = best === "Thursday" ? "Friday" : "Thursday";
    const figure = /and (\d) of 8/.exec(String(one.wanted))![1];
    const right = last.includes(best) && new RegExp(`\\b${figure}\\s*(?:of|/|out of)\\s*(?:the\\s*)?(?:8|eight)|\\b${8 - Number(figure)}\\b|\\b(?:two|three|four)\\b`, "i").test(last);
    check(`company ${one.company}, ${one.way}: ${best} over ${other}`, right && (one.way === "direct" || one.status === "resolved"), `${one.status} in ${one.seconds} s, answered ${one.answers}×: ${last.replaceAll("\n", " ").slice(0, 300)}`);
  }
  console.log(`     the real model: ${outside.model.calls} calls (${outside.model.failed} refused${outside.model.failed ? `: ${JSON.stringify(outside.model.refused)}` : ""}), ${outside.live!.tokens.toLocaleString("en-US")} tokens read, $${outside.live!.spent.toFixed(2)}`);
  await settled(companies, [], 60_000);
}

await outside.start();
const began = Date.now();
try {
  await { calm, chaos, steps, volume, live, rush: () => rush({ run, issuer: ISSUER, container: CONTAINER, signedIn, inside, table, failedJobs, check, sleep, outside }) }[PHASE as "calm"]();
} catch (error) {
  check(`${PHASE} ran to its end`, false, String((error as Error).stack ?? error).slice(0, 600));
}
if (outside.model.unread.length) check("the stand-ins understood every request", false, [...new Set(outside.model.unread)].slice(0, 3).join(" | "));
if (slowCalls.size) console.log(`     tried again because this machine was too busy: ${[...slowCalls].map(([name, times]) => `${name} ${times}`).join(", ")}`);
const failed = checks.filter((row) => !row.ok).length;
console.log(`${PHASE}: ${checks.length - failed} of ${checks.length} checks passed in ${((Date.now() - began) / 1000).toFixed(0)} s`);
if (env("STRESS_REPORT")) writeFileSync(env("STRESS_REPORT"), JSON.stringify({ phase: PHASE, seconds: Math.round((Date.now() - began) / 1000), checks, model: { ...outside.model }, slowCalls: Object.fromEntries(slowCalls) }, null, 2));
await outside.stop();
process.exit(failed ? 1 : 0);
