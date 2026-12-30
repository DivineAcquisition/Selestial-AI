/** The live backend as the tests use it: signed-in people, the clock, waiting for the scheduler, and the run's own rows. */
import { ConvexHttpClient } from "convex/browser";
import { getFunctionName, makeFunctionReference, type FunctionReference } from "convex/server";

import type { Doc, Id, TableNames } from "../../../convex/_generated/dataModel";
import { person, TERMS, type T } from "../../harness";
import { api } from "../../../convex/_generated/api";
import { ahead, configure, restartAt, savedBackend } from "./container";
import { providers, type Providers } from "./providers";
import { hosted, target } from "./target";

export const MINUTE = 60_000;
export const HOUR = 60 * MINUTE;
export const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
type Kind = "query" | "mutation" | "action";
type Fn = FunctionReference<Kind, "public" | "internal">;

/** Connections that dropped because the backend was stopped, and calls asked again after one, as a person presses again. */
export const line = { dropped: 0, busy: 0 };
const DROPPED = /fetch failed|ECONNREFUSED|ECONNRESET|socket|other side closed|\b50[234]\b/i;
const BUSY = /OptimisticConcurrency|TooManyConcurrent|ServiceUnavailable|InternalServerError|couldn't be completed|changed while this mutation|timed out/i;

function client(as?: string) {
  const { key, url } = target();
  const http = new ConvexHttpClient(url, { logger: false });
  const signedIn = http as unknown as { setAdminAuth: (key: string, as?: object) => void };
  if (as) signedIn.setAdminAuth(key, person(as));
  else signedIn.setAdminAuth(key);
  return async (kind: Kind, fn: Fn, args: object, tries = 40): Promise<unknown> => {
    for (let i = 0; ; i += 1) {
      try {
        return kind === "query" ? await http.query(fn as never, args as never) : kind === "mutation" ? await (http.mutation as (...a: unknown[]) => Promise<unknown>)(fn, args, { skipQueue: true }) : await http.action(fn as never, args as never);
      } catch (error) {
        const words = String((error as Error)?.message ?? error);
        const asked = (error as { data?: unknown }).data !== undefined;
        const dropped = DROPPED.test(words);
        if (asked || i >= tries || !(dropped || BUSY.test(words))) throw error;
        if (dropped) line.dropped += 1;
        else line.busy += 1;
        await sleep(150 + Math.random() * 250);
      }
    }
  };
}

const NOBODY = { handed: [], owed: [], unread: [], state: {}, quiet: () => true, to: () => [], start: async () => undefined, stop: async () => undefined } as unknown as Providers;

export async function live() {
  target();
  const now = () => Date.now() + (hosted ? 0 : ahead());
  // On the sandbox nobody stands in for a provider: its own are the product's mock, and its guard refuses every address first.
  const out: Providers = hosted ? NOBODY : providers(savedBackend()!, now);
  await out.start();
  const staff = client();
  const inside = <R>(kind: Kind, name: string, args: object = {}) => staff(kind, makeFunctionReference<Kind>(`noticesStress:${name}`) as never, args) as Promise<R>;
  const as = (who?: string) => {
    const call = client(who);
    return { query: (fn: Fn, args: object = {}) => call("query", fn, args), mutation: (fn: Fn, args: object = {}) => call("mutation", fn, args), action: (fn: Fn, args: object = {}) => call("action", fn, args) };
  };
  /** The same shape the product's other test harnesses drive, on the real backend. `run` has no equivalent there. */
  const t = {
    ...as(),
    withIdentity: (who: { subject?: string }) => as(who.subject),
    // The sandbox's web address passes what it doesn't know on to production (MOVED_TO). Nothing here ever asks it anything.
    fetch: (at: string, init?: RequestInit) => (hosted ? Promise.reject(new Error("The sandbox's web address is never used.")) : fetch(`${target().site}${at}`, init)),
    run: () => Promise.reject(new Error("A real backend has no direct door to its tables.")),
    finishInProgressScheduledFunctions: () => settled(),
  } as unknown as T;

  /** The scheduler's unfinished work as last read, and every failure it has had. */
  const known = new Map<string, number>();
  const failed: string[] = [];
  let since = 0;
  /** What the scheduler has due, everywhere, and when its next thing is. */
  async function pending() {
    let time = 0;
    // A slow write lands with the time it began: on a busy machine, well before one already read.
    since = Math.max(0, since - 60_000);
    for (let more = true; more; ) {
      const ids = [...known.keys()];
      const page: { now: number; since: number; more: boolean; open: { id: string; at: number }[]; failed: string[] } = await inside("query", "pending", { since, known: ids.slice(0, 2000) });
      for (const id of ids.slice(0, 2000)) known.delete(id);
      for (const row of page.open) known.set(row.id, row.at);
      failed.push(...page.failed);
      ({ since, more, now: time } = page);
    }
    const times = [...known.values()];
    const later = times.filter((at) => at > time);
    return { due: times.length - later.length, next: later.length ? Math.min(...later) : null, failed };
  }
  /** Until nothing is due, nothing is being sent and no report is on its way, twice in a row. */
  async function settled(limit = 120_000) {
    const until = Date.now() + limit;
    let calm = 0;
    let last = await pending();
    while (calm < 2) {
      if (Date.now() > until) throw new Error(`The backend never settled: ${last.due} due.`);
      calm = last.due === 0 && out.quiet() ? calm + 1 : 0;
      if (calm < 2) {
        await sleep(120);
        last = await pending();
      }
    }
    return last;
  }
  const jumps = { n: 0, killed: 0 };
  /**
   * Time passes until then, stopping wherever the backend itself has something to do and at most two hours at a time, so a text
   * held until eight goes at eight. Each stop is a real restart: what was due runs because the backend remembers it.
   */
  async function until(at: number, options: { kill?: boolean } = {}) {
    if (hosted) throw new Error("The sandbox's clock is everybody's.");
    // Whatever was just done has its next quarter of an hour first, as it would: the backend's own round looks for lost answers
    // every ten minutes and only while they are fresh. It is waited for, not hoped for, and one that never comes is a fault.
    const began = now();
    const looked = async () => (await inside<number>("query", "lastRound")) >= began;
    let round = false;
    for (;;) {
      const { next } = await settled();
      if (now() >= at) return;
      round ||= await looked();
      if (!round && now() - began > 25 * MINUTE) throw new Error("The backend's own round never came.");
      // A few minutes after the next thing, so that what falls due together runs together.
      const stop = Math.min(at, now() + (round ? 3 * HOUR : 6 * MINUTE), Math.max(now() + MINUTE, (next ?? Infinity) + (at - now() > HOUR ? 12 : 2) * MINUTE));
      jumps.n += 1;
      if (options.kill) jumps.killed += 1;
      await restartAt(stop, options.kill ? "kill" : "stop");
      // Its clocked jobs start with it.
      await sleep(600);
      for (let i = 0; !round && i < 8 && !(round = await looked()); i += 1) await sleep(200);
    }
  }
  async function rows<N extends TableNames>(companyId: Id<"companies">, table: N): Promise<Doc<N>[]> {
    const all: Doc<N>[] = [];
    let cursor: string | null = null;
    do {
      const page: { rows: Doc<N>[]; cursor: string | null } = await inside("query", "rows", { companyId, table, cursor });
      all.push(...page.rows);
      cursor = page.cursor;
    } while (cursor);
    return all;
  }
  let numbers = 0;
  /** A company made the way its Owner makes it, able to text from a number of its own. */
  async function company(subject: string, name: string, options: { timezone?: string } = {}) {
    const owner = t.withIdentity(person(subject));
    const timezone = options.timezone ?? "America/Chicago";
    const companyId = await owner.mutation(api.companies.create, { name, timezone, acceptTerms: TERMS });
    const smsNumber = `+1512555${String(1000 + (numbers += 1)).padStart(4, "0")}`;
    await inside("mutation", "prepare", { companyId, smsNumber, senderName: name, timezone });
    return { as: owner, companyId, smsNumber, name, timezone };
  }
  async function member(owner: ReturnType<T["withIdentity"]>, companyId: Id<"companies">, subject: string, role: "manager" | "office") {
    await owner.mutation(api.invitations.create, { companyId, email: `${subject}@example.com`, name: subject, role });
    const joined = t.withIdentity(person(subject));
    await joined.mutation(api.members.join, { companyId });
    return joined;
  }
  /** Who this backend may send to. Only made-up numbers and addresses, and the providers they would go through are here too. */
  const allow = (people: string[]) => configure(target().url, target().key, { TEST_RECIPIENTS: people.join(",") });
  /** The deployment's own switch for these notices. */
  const release = (on: boolean) => configure(target().url, target().key, { VISIT_NOTICES: on ? "on" : null });
  return { t, out, now, allow, release, inside, pending, settled, until, rows, company, member, jumps, name: getFunctionName, close: () => out.stop() };
}
export type Live = Awaited<ReturnType<typeof live>>;
