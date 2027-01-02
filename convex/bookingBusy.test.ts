/**
 * @vitest-environment edge-runtime
 *
 * Several people booking one company within seconds (docs/reliability/02-retry-policy.md). Convex starts a step again when
 * somebody else changed what it read, waiting longer each time. On December 30, 2026 the development deployment took up to a
 * minute to say "Booking confirmed" that way, and gave up on choosing a time. The in-memory backend runs one step at a time, so
 * what is checked here is what each step reads: nothing that every message of a busy company changes.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { BOOKING_ENV } from "../tests/bookingHarness";
import { fakeStripe } from "../tests/fakeStripe";
import { NOW, readyMessaging, type T } from "../tests/harness";
import { PROTECT_ENV, QUARTER, shop300, soon, startDeposit, toCheckout } from "../tests/protectionHarness";
import { internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import type { MutationCtx } from "./_generated/server";
import { hasSupply, hasTeam, loadSupply, type Need } from "./lib/booking/capacity";
import { commitBooking } from "./lib/booking/handoff";
import { setStripeTransportForTests } from "./lib/finance/stripe";

vi.setConfig({ testTimeout: 60_000 });
let stripe = fakeStripe();
beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
  stripe = fakeStripe();
  setStripeTransportForTests(stripe.fetch);
  for (const [name, value] of Object.entries({ ...BOOKING_ENV, ...PROTECT_ENV })) vi.stubEnv(name, value);
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  setStripeTransportForTests(null);
});

/** The same step, noting every table it reads or writes. */
function watched(ctx: MutationCtx, seen: Set<string>): MutationCtx {
  const db = new Proxy(ctx.db, {
    get(target, name) {
      const value = Reflect.get(target, name) as unknown;
      if (typeof value !== "function") return value;
      if (name === "query" || name === "insert") return (table: string, ...rest: unknown[]) => (seen.add(table), (value as (...a: unknown[]) => unknown).call(target, table, ...rest));
      // The in-memory backend's ids end in their table's name.
      return (...rest: unknown[]) => {
        const id = rest.find((v): v is string => typeof v === "string" && v.includes(";"));
        if (id) seen.add(id.split(";")[1]!);
        return (value as (...a: unknown[]) => unknown).apply(target, rest);
      };
    },
  });
  return { ...ctx, db } as MutationCtx;
}
/** What the background work of a company changes all day: every message sent, every step an assistant takes. */
const BUSY = ["billingAccounts", "emailSettings", "agentDailyUsage", "messages"];

/** The money is in: what Stripe's answer leaves behind, just before the booking is made. */
const paid = (t: T, paymentId: Id<"payments">) =>
  t.run(async (ctx) => {
    const payment = (await ctx.db.get(paymentId))!;
    await ctx.db.patch(paymentId, { status: "succeeded", succeededAt: Date.now() });
    const { recompute } = await import("./lib/finance/ledger");
    await recompute(ctx as never, payment.invoiceId);
    const sessionId = (await ctx.db.get(payment.invoiceId))!.bookingSessionId!;
    await ctx.db.patch(sessionId, { paymentState: "succeeded", updatedAt: Date.now() });
    return sessionId;
  });

describe("several customers at one company within seconds", () => {
  it("makes a paid booking without reading what every message changes, and tells everybody right after", async () => {
    const { t, c } = await shop300(stripe, QUARTER, {});
    await readyMessaging(t, c.companyId, "Alpha Cleaning");
    const token = await toCheckout(t, c, 3);
    const paymentId = await startDeposit(t, token);
    const seen = new Set<string>();
    const sessionId = await paid(t, paymentId);
    expect(await t.run((ctx) => commitBooking(watched(ctx as never, seen), sessionId))).toBe("committed");
    expect([...seen].filter((table) => BUSY.includes(table))).toEqual([]);
    await soon(t);
    const after = await t.run(async (ctx) => ({ session: (await ctx.db.get(sessionId))!, messages: await ctx.db.query("messages").collect(), events: (await ctx.db.query("events").collect()).map((e) => e.type) }));
    expect(after.session).toMatchObject({ status: "confirmed", confirmationState: "confirmed" });
    expect(after.messages.filter((m) => m.purpose === "booking_confirmation")).toHaveLength(1);
  });

  it("starts Dispatch's assistant for the visit right after the booking, once, and not inside it", async () => {
    // One row for each assistant and day is written by every start and every model call of the company.
    for (const [name, value] of Object.entries({ AGENT_LLM_PROVIDER: "mock", AGENT_EVENTS_DEFAULT: "on", MESSAGING_PROVIDER: "mock" })) vi.stubEnv(name, value);
    const { t, c } = await shop300(stripe, QUARTER, {});
    const token = await toCheckout(t, c, 0);
    const paymentId = await startDeposit(t, token);
    const sessionId = await paid(t, paymentId);
    const seen = new Set<string>();
    const runs = () => t.run(async (ctx) => (await ctx.db.query("agentRuns").collect()).filter((run) => run.agent === "dispatch" && run.trigger.kind === "event"));
    const before = (await runs()).length;
    expect(await t.run((ctx) => commitBooking(watched(ctx as never, seen), sessionId))).toBe("committed");
    expect([...seen].filter((table) => [...BUSY, "agentRuns", "providerBreakers"].includes(table))).toEqual([]);
    expect(await runs()).toHaveLength(before);
    await soon(t);
    const jobId = (await t.run((ctx) => ctx.db.get(sessionId)))!.jobId!;
    const after = (await runs()).slice(before);
    expect(after.map((run) => [run.trigger.name, run.entityKey])).toEqual([["job.created", `jobs:${jobId}`]]);
  });

  it("finishes a paid booking whose step was lost, by itself, once", async () => {
    // On December 30, 2026 Convex stopped the step at its limit under load: paid, the time held, and nobody asked again.
    const { t, c } = await shop300(stripe, QUARTER, {});
    const lost = async (visitor: number) => {
      const token = await toCheckout(t, c, visitor);
      const paymentId = await startDeposit(t, token);
      return paid(t, paymentId);
    };
    const sessionId = await lost(3);
    const jobs = () => t.run(async (ctx) => (await ctx.db.query("jobs").collect()).length);
    // One that was paid a moment ago is still on its way: it is left alone.
    await t.mutation(internal.bookingOps.sweep, {});
    await soon(t);
    expect(await jobs()).toBe(0);
    vi.advanceTimersByTime(2 * 60_000);
    for (let i = 0; i < 3; i += 1) {
      await t.mutation(internal.bookingOps.sweep, {});
      await soon(t);
    }
    expect(await t.run((ctx) => ctx.db.get(sessionId))).toMatchObject({ status: "confirmed" });
    expect(await jobs()).toBe(1);
  });

  it("asks whether there is a team without reading a visit or a reservation, and answers as the whole calendar does", async () => {
    const { t, c } = await shop300(stripe, QUARTER, {});
    const need = (patch: Partial<Need> = {}): Need => ({ crew: 1, skills: [], postalCode: "02108", elapsedMinutes: 120, windowMinutes: 60, ...patch });
    const cases: [string, Need, boolean][] = [["a team that fits", need(), true], ["nobody works there", need({ postalCode: "90210" }), false], ["nobody can do it", need({ skills: ["window cleaning"] }), false], ["more people than there are", need({ crew: 99 }), false], ["longer than anybody works", need({ elapsedMinutes: 1500 }), false]];
    for (const [name, asked, fits] of cases)
      for (const openTeam of [false, true]) {
        const seen = new Set<string>();
        const [short, whole] = await t.run(async (ctx) => {
          const company = (await ctx.db.get(c.companyId))!;
          return [await hasTeam(watched(ctx as never, seen), c.companyId, asked, openTeam), hasSupply(await loadSupply(ctx as never, company, NOW, NOW + 24 * 3_600_000, { need: asked, openTeam }))];
        });
        expect([name, openTeam, short, whole]).toEqual([name, openTeam, fits || openTeam, fits || openTeam]);
        expect([...seen].filter((table) => !["cleaners", "availabilityWindows"].includes(table))).toEqual([]);
      }
  });
});
