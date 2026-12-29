/**
 * @vitest-environment edge-runtime
 *
 * One lead, for weeks: the customer texts, asks, accepts, declines, wants more time or stops; the office takes the
 * conversation, hands it back, corrects details, moves the stage, pauses Sales; days pass. In any order, Sales must
 * never write when it shouldn't, never send the same reminder twice, never offer a price that isn't the service's, never
 * book twice, and never leave a lead that is still open with nobody to move it.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { AREA, HOUR } from "../tests/harness";
import { agentSetup, agentTestEnv, flush, PROSPECT, quoteLink } from "../tests/salesHarness";
import { api, internal } from "./_generated/api";

const DAY = 24 * HOUR;
const SEEDS = (process.env.FUZZ_SEEDS ?? "2,3").split(",").map(Number);
const STEPS = Number(process.env.FUZZ_STEPS ?? 25);
const random = (seed: number) => () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 2 ** 32; };
/** A Monday at 11 AM in Chicago. */
const MONDAY = Date.UTC(2027, 2, 1, 17);
const OPEN = ["new", "qualifying", "quoting"];

const FIRST = [`Hi, how much for a house cleaning in ${AREA}?`, `House cleaning please, 3 bed 2 bath, ${AREA}`, "Do you clean houses?", "2 bedrooms 1 bathroom house cleaning", "Need a cleaner asap"];
const LATER = ["3 bedrooms and 2 bathrooms", `I'm in ${AREA}`, "2 bed 1 bath", "4", "How much?", "Yes, sounds good", "Not right now, maybe later", "Do you bring your own supplies?", "Thanks", "Can you come Thursday?", "next month maybe", "Actually it is 4 bedrooms", "ok"];
const HARD = ["No thanks, found someone else", "My table was damaged last time", "STOP"];

describe("a sales lead, in any order", () => {
  let undo: () => void;
  beforeEach(() => { undo = agentTestEnv(); vi.setSystemTime(MONDAY); });
  afterEach(() => { vi.unstubAllEnvs(); undo(); });

  it.each(SEEDS)("is answered, priced, reminded and booked as it should be (seed %i)", async (seed) => {
    const next = random(seed);
    const pick = <V,>(from: readonly V[]): V => from[Math.floor(next() * from.length)];
    const asksFirst = seed % 2 === 0;
    const s = await agentSetup({ autonomous: !asksFirst, cleaners: 2 });
    if (asksFirst) await s.reviewed();
    const { as, companyId, t } = s;
    const done: string[] = [];
    let event = 0;
    let stopped = false;
    const say = async (words: string) => { await s.text(PROSPECT.phone, words, `evt-${seed}-${(event += 1)}`); if (words === "STOP") stopped = true; };
    await say(pick(FIRST));
    await flush(t);
    const [{ _id: opportunityId }] = await s.opportunities();
    const id = { companyId, opportunityId };
    const read = () => t.run(async (ctx) => {
      const row = (await ctx.db.get(opportunityId))!;
      const messages = (await ctx.db.query("salesMessages").collect()).filter((m) => m.opportunityId === opportunityId);
      return {
        row, messages, company: (await ctx.db.get(companyId))!,
        followUps: (await ctx.db.query("salesFollowUps").collect()).filter((f) => f.opportunityId === opportunityId),
        quotes: (await ctx.db.query("salesQuotes").collect()).filter((q) => q.opportunityId === opportunityId),
        bookings: (await ctx.db.query("bookings").collect()).filter((b) => b.opportunityId === opportunityId),
        runs: await ctx.db.query("salesRuns").collect(),
        actions: (await ctx.db.query("salesActions").collect()).filter((a) => a.opportunityId === opportunityId),
        tasks: (await ctx.db.query("tasks").collect()).filter((k) => k.about?.id === opportunityId),
      };
    });
    const where = (n: number | string) => `seed ${seed}, step ${n}: ${done.slice(-16).join(" > ")}\n`;
    const agentSaid = (messages: Awaited<ReturnType<typeof read>>["messages"]) => messages.filter((m) => m.direction === "out" && m.author.kind === "agent");

    const check = async (n: number | string, before?: { sent: number; quiet: boolean }) => {
      const now = await read();
      const { row, followUps, quotes, bookings } = now;
      const open = OPEN.includes(row.stage) && row.milestone !== "deferred";
      const planned = followUps.filter((f) => f.status === "scheduled");
      if (before?.quiet) expect(agentSaid(now.messages).length, `${where(n)}Sales wrote while a person had it, it was paused, or after STOP: ${agentSaid(now.messages).at(-1)?.body}`).toBe(before.sent);
      expect(planned.length, `${where(n)}more than one reminder planned`).toBeLessThanOrEqual(1);
      if (row.stage === "won" || row.stage === "lost" || row.followUps === "paused") expect(planned.map((f) => f.purpose), `${where(n)}a reminder is still planned (${row.stage}, ${row.followUps})`).toEqual([]);
      for (const quote of quotes.filter((q) => q.status !== "saved")) {
        const input = (quote.snapshot as { input?: { bedrooms?: number; bathrooms?: number } } | null)?.input;
        if (input?.bedrooms !== undefined && input.bathrooms !== undefined) expect(quote.visit.totalCents, `${where(n)}a quote isn't the service's price`).toBe(12000 + Math.max(0, input.bedrooms - 1) * 2000 + Math.max(0, input.bathrooms - 1) * 2500);
      }
      expect(quotes.filter((q) => q.status === "sent").length, `${where(n)}two quotes can be accepted at once`).toBeLessThanOrEqual(1);
      expect(bookings.filter((b) => b.status !== "cancelled").length, `${where(n)}booked twice`).toBeLessThanOrEqual(1);
      for (const booking of bookings) {
        const quote = quotes.find((q) => q.status === "accepted");
        expect(booking.priceCents, `${where(n)}booked at a price the customer didn't accept`).toBe(quote?.visit.totalCents);
      }
      const reminded = followUps.filter((f) => f.status === "sent").map((f) => `${f.purpose}:${f.basis.quoteId ?? ""}:${f.basis.lastInboundAt}:${f.attempt}`);
      expect(new Set(reminded).size, `${where(n)}the same reminder went twice: ${reminded}`).toBe(reminded.length);
      expect(now.runs.filter((r) => r.status === "failed").map((r) => r.result), `${where(n)}a run failed`).toEqual([]);
      const paused = now.company.pausedAgents.includes("sales");
      if (open && !paused) {
        expect(row.nextAction, `${where(n)}open (${row.stage}, ${row.milestone}) with no next step`).toBeTruthy();
        if (row.nextBy === "sales" && row.followUps !== "paused") expect(row.nextActionAt! - Date.now(), `${where(n)}Sales owes "${row.nextAction}" and isn't doing it (${row.stage}, ${row.milestone})`).toBeGreaterThan(-2 * HOUR);
        const thread = () => now.messages.map((m) => `  ${m.at - MONDAY} ${m.direction}/${m.author.kind} ${m.body.slice(0, 90)}`).join("\n") + now.actions.map((a) => `\n  action ${a.kind} ${a.status} ${a.summary.slice(0, 80)}`).join("") + now.runs.map((r) => `\n  run ${r.trigger} ${r.status} ${r.result}`).join("");
        const last = now.messages.filter((m) => m.direction !== "note").sort((a, b) => a.at - b.at || a._creationTime - b._creationTime).at(-1)!;
        const thanks = /^(Thanks|ok|Yes, sounds good)$/.test(last.body) && row.milestone !== "quote_sent";
        const asked = now.actions.some((a) => a.status === "awaiting_approval") || row.nextBy === "owner" || row.followUps === "paused" || now.actions.some((a) => a.kind === "escalation" && a.status === "awaiting_approval") || now.tasks.some((k) => k.key?.startsWith("booking-question:"));
        if (last.direction === "in" && !thanks && !asked) expect(row.nextBy, `${where(n)}the customer's "${last.body}" was answered by nobody, and no person was asked (${row.stage}, ${row.milestone}, next: ${row.nextAction})\n${process.env.FUZZ_THREAD ? thread() : ""}`).toBe("owner");
      }
      return now;
    };

    const office = async (name: string, work: () => Promise<unknown>) => {
      try {
        const answer = await work();
        done.push(answer && typeof answer === "object" && "ok" in answer && !answer.ok ? `${name} (refused)` : name);
      } catch (error) {
        if ((error as { data?: unknown }).data === undefined) throw new Error(`FAULT ${where("")}${name}: ${String((error as Error).stack ?? error).slice(0, 900)}`);
        done.push(`${name} (no)`);
      }
    };
    const page = async (work: (token: string) => Promise<unknown>, name: string) => {
      let token: string;
      try { token = quoteLink(PROSPECT.phone); } catch { return; }
      await office(name, () => work(token));
    };
    const pass = async (ms: number) => {
      const step = 6 * HOUR;
      for (let left = ms; left > 0; left -= step) {
        vi.setSystemTime(Date.now() + Math.min(step, left));
        await t.mutation(internal.salesAgent.sweep, {});
        await flush(t);
      }
    };
    /** The owner looks at what Sales prepared: sends it, refuses it, or leaves it. */
    const review = async () => {
      const waiting = await t.run(async (ctx) => (await ctx.db.query("approvals").collect()).filter((a) => a.companyId === companyId && a.status === "pending"));
      for (const one of waiting) {
        const roll = next();
        if (roll < 0.7) await office(`owner approves ${one.proposal?.kind}`, () => as.mutation(api.approvals.decide, { companyId, approvalId: one._id, decision: "approved" }));
        else if (roll < 0.78) await office("owner skips it", () => as.mutation(api.approvals.decide, { companyId, approvalId: one._id, decision: "skipped" }));
      }
      await flush(t);
    };

    await check("start");
    for (let n = 0; n < STEPS; n += 1) {
      const was = await read();
      const before = { sent: agentSaid(was.messages).length, quiet: stopped || was.row.followUps === "paused" || was.row.stage === "lost" || was.company.pausedAgents.includes("sales") };
      const roll = next();
      let mayWrite = false;
      if (roll < 0.3) { const words = next() < 0.12 ? pick(HARD) : pick(LATER); await say(words); done.push(`"${words}"`); }
      else if (roll < 0.4) {
        const withTime = next() < 0.7, withAddress = next() < 0.7;
        await page(async (token) => {
          const view = await t.query(api.quotePage.view, { token });
          if (!view) return { ok: false };
          const time = withTime && view.times.length ? pick(view.times) : null;
          const answer = await t.mutation(api.quotePage.accept, { token, hash: view.quote.hash ?? "", name: "Maria Lopez", ...(time ? { startsAt: time.startsAt } : {}), ...(withAddress ? { address: { line1: "12 Elm St", city: "Austin", region: "TX", postalCode: AREA }, access: "Key under the mat." } : {}) });
          return { ok: answer.status === "accepted" };
        }, `accepts${withTime ? " with a time" : ""}${withAddress ? " and address" : ""}`);
      } else if (roll < 0.46) await page(async (token) => {
        const view = await t.query(api.quotePage.view, { token });
        const time = view?.times.length ? pick(view.times) : null;
        return t.mutation(api.quotePage.finish, { token, ...(time ? { startsAt: time.startsAt } : {}), address: { line1: "12 Elm St", city: "Austin", region: "TX", postalCode: AREA }, access: "Key under the mat." });
      }, "finishes the details");
      else if (roll < 0.48) await page((token) => t.mutation(api.quotePage.decline, { token, reason: "Too expensive" }), "declines on the page");
      else if (roll < 0.52) await page((token) => t.mutation(api.quotePage.ask, { token, question: pick(["Do you do windows?", "Can I pay cash?"]) }), "asks on the page");
      else if (roll < 0.58) await office("office takes it", () => as.mutation(api.salesInquiries.takeOver, id));
      else if (roll < 0.68) { mayWrite = true; await office("office hands it back", () => as.mutation(api.salesInquiries.handBack, id)); }
      else if (roll < 0.72) { mayWrite = true; const beds = 1 + Math.floor(next() * 4); await office(`office sets ${beds} bedrooms`, () => as.mutation(api.salesInquiries.setDetails, { ...id, facts: [{ key: "bedrooms", value: beds }, { key: "bathrooms", value: 2 }] })); }
      else if (roll < 0.76) { mayWrite = true; const to = pick(["qualifying", "deferred", "closed_lost", "quote_ready"] as const); await office(`office moves to ${to}`, () => as.mutation(api.salesInquiries.move, { ...id, to, ...(to === "closed_lost" ? { reason: "timing" as const } : {}), ...(to === "deferred" ? { deferredUntil: Date.now() + 5 * DAY } : {}) })); }
      else if (roll < 0.8) { mayWrite = true; await office("office asks Sales to work", () => as.mutation(api.salesInquiries.work, id)); }
      else if (roll < 0.82) { const on = !was.company.pausedAgents.includes("sales"); mayWrite = !on; await office(on ? "Sales is paused" : "Sales is resumed", () => as.mutation(on ? api.companies.pauseAgent : api.companies.resumeAgent, { companyId, agent: "sales" })); }
      else if (roll < 0.85) await office("office writes", () => as.mutation(api.salesConversations.send, { ...id, channel: "sms", body: "Hi, this is Dana from the office.", clientKey: `k${n}` }));
      else { const ms = pick([2 * HOUR, 8 * HOUR, DAY, 2 * DAY, 4 * DAY, 9 * DAY]); mayWrite = was.row.stage !== "lost"; await pass(ms); done.push(`${Math.round(ms / HOUR)} h pass`); }
      await flush(t);
      const now = await read();
      const silent = stopped || now.company.pausedAgents.includes("sales") || (now.row.followUps === "paused" && was.row.followUps === "paused");
      const quiet = before.quiet && (silent || !mayWrite);
      await check(n, { sent: before.sent, quiet });
      if (asksFirst) { await review(); await check(n); }
    }

    if ((await read()).company.pausedAgents.includes("sales")) await as.mutation(api.companies.resumeAgent, { companyId, agent: "sales" });
    await flush(t);
    // The customer goes silent for good. Two months on, somebody owns the lead, or it is over.
    await pass(60 * DAY);
    const { row, followUps } = await check("end");
    if (OPEN.includes(row.stage) && row.milestone !== "deferred" && row.followUps !== "paused") expect(row.nextBy, `${where("end")}two months later it is still "${row.nextAction}" (${row.stage}, ${row.milestone}; reminders ${followUps.map((f) => `${f.purpose}${f.attempt}:${f.status}`)})`).toBe("owner");
    // A date that has gone is somebody's: the person who has the conversation, or the one it was given to.
    if (row.milestone === "deferred" && row.followUps !== "paused" && row.nextBy !== "owner") expect(row.deferredUntil ?? 0, `${where("end")}deferred to a day long gone`).toBeGreaterThan(Date.now());
    if (process.env.FUZZ_OUT) (await import("node:fs")).appendFileSync(process.env.FUZZ_OUT, `${seed}\t${row.stage}/${row.milestone}\t${done.length}\n`);
  }, 120_000);
});
