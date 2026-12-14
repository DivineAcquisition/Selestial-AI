/**
 * Section 20: a circuit breaker for Selestial's own sending providers (convex/lib/providerBreaker.ts).
 * Repeated "try later" answers pause sends to the provider for everyone: texts wait, held with their words kept and
 * their attempts not counted, a test send goes at intervals, and the first success sends the rest. Nothing switches
 * to another provider, a sign-in code is never held, and a refusal of one message never pauses anyone.
 */
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

import { internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { admit, BREAKER_THRESHOLD, MAX_HOLD_MS, noteOutcome, PROBE_BACKOFF_MS, PROBE_GAP_MS } from "./lib/providerBreaker";
import { mockOutbox, resetMockProvider, setMockOutage } from "./lib/messaging/provider";
import { dispatchTestEnv, flush, setup } from "../tests/dispatchHarness";
import type { T } from "../tests/harness";

const MINUTE = 60_000;
const busy = { ok: false as const, retryable: true, problem: "The texting provider had a problem on its side." };
const refused = { ok: false as const, retryable: false, problem: "The carrier says this number cannot receive texts." };

const breakerOf = (t: T, provider = "mock") => t.run((ctx) => ctx.db.query("providerBreakers").withIndex("by_provider", (q) => q.eq("provider", provider)).first());
const check = (t: T) => t.mutation(internal.operations.runCheck, { check: "provider_health" });
const incident = (t: T) => t.run(async (ctx) => (await ctx.db.query("incidents").collect()).find((row) => row.key === "provider:mock:paused") ?? null);

async function queue(s: Awaited<ReturnType<typeof setup>>, cleaner: "Lena" | "Rosa" | "Mia" | "Noor", n: number, extra: Record<string, unknown> = {}) {
  return s.t.run((ctx) => ctx.db.insert("messages", { companyId: s.companyId, purpose: "assignment_confirmed", channel: "sms", cleanerId: s.cleaners[cleaner], to: s.phone[cleaner], body: `You're confirmed for visit ${n}.`, dedupeKey: `breaker-${n}`, status: "queued", attempts: 0, queuedAt: Date.now(), ...extra }));
}

async function send(t: T, messageId: Id<"messages">) {
  await t.action(internal.messaging.deliver, { messageId });
}

/** Lets scheduled sends run, a minute at a time. */
async function wait(t: T, minutes: number) {
  for (let i = 0; i < minutes; i += 1) {
    vi.advanceTimersByTime(MINUTE);
    await flush(t);
  }
}

describe("The breaker's own rules", () => {
  let undo: () => void;
  beforeEach(() => {
    undo = dispatchTestEnv();
    resetMockProvider();
  });
  afterEach(() => undo());

  test("opens after repeated try-later answers, tests at growing intervals, and closes on the first success", async () => {
    const s = await setup(["Lena"]);
    await s.t.run(async (ctx) => {
      const now = Date.now();
      for (let i = 1; i < BREAKER_THRESHOLD; i += 1) expect(await noteOutcome(ctx, "mock", busy, now)).toEqual({ open: false, probeAt: null });
      // A success in between starts the count again.
      await noteOutcome(ctx, "mock", { ok: true }, now);
      for (let i = 1; i < BREAKER_THRESHOLD; i += 1) await noteOutcome(ctx, "mock", busy, now);
      // A refusal of one message says nothing about the provider.
      expect(await noteOutcome(ctx, "mock", refused, now)).toEqual({ open: false, probeAt: null });
      expect(await noteOutcome(ctx, "mock", busy, now)).toEqual({ open: true, probeAt: now + PROBE_BACKOFF_MS[0] });

      // Open: nothing goes before the test time, then exactly one test goes and the rest keep waiting for its answer.
      expect(await admit(ctx, "mock", now + 1000)).toEqual({ admit: false, until: now + PROBE_BACKOFF_MS[0] });
      const probeTime = now + PROBE_BACKOFF_MS[0];
      expect(await admit(ctx, "mock", probeTime)).toEqual({ admit: true, probe: true });
      expect(await admit(ctx, "mock", probeTime + 1000)).toEqual({ admit: false, until: probeTime + PROBE_GAP_MS });

      // The test failed: the next waits longer, then longer again.
      expect(await noteOutcome(ctx, "mock", busy, probeTime + 2000)).toEqual({ open: true, probeAt: probeTime + 2000 + PROBE_BACKOFF_MS[1] });
      expect((await noteOutcome(ctx, "mock", busy, probeTime + 3000)).probeAt).toBe(probeTime + 3000 + PROBE_BACKOFF_MS[2]);

      // Another provider is untouched.
      expect(await admit(ctx, "resend", now)).toEqual({ admit: true, probe: false });

      // The first success closes it for everyone.
      expect(await noteOutcome(ctx, "mock", { ok: true }, probeTime + 10 * MINUTE)).toEqual({ open: false, probeAt: null });
      expect(await admit(ctx, "mock", probeTime + 10 * MINUTE)).toEqual({ admit: true, probe: false });
    });
    const closed = await breakerOf(s.t);
    expect(closed).toMatchObject({ state: "closed", failures: 0, opens: 0 });
    expect(closed?.openedAt).toBeUndefined();
    expect(closed?.probeAt).toBeUndefined();
  });
});

describe("Sends while the provider is paused", () => {
  let undo: () => void;
  beforeEach(() => {
    undo = dispatchTestEnv();
    resetMockProvider();
  });
  afterEach(() => undo());

  test("texts wait instead of failing, are not counted as attempts, and all go once, after the provider answers again", async () => {
    const s = await setup(["Lena", "Rosa", "Mia", "Noor"]);
    setMockOutage(true);
    const cleaners = ["Lena", "Rosa", "Mia", "Noor", "Lena"] as const;
    const ids: Id<"messages">[] = [];
    for (const [i, cleaner] of cleaners.entries()) {
      ids.push(await queue(s, cleaner, i + 1));
      await send(s.t, ids[i]);
    }
    // Five "try later" answers in a row pause the provider; the fifth text waits instead of being retried.
    expect(await breakerOf(s.t)).toMatchObject({ state: "open", failures: BREAKER_THRESHOLD, opens: 1 });
    const fifth = (await s.t.run((ctx) => ctx.db.get(ids[4])))!;
    expect(fifth).toMatchObject({ status: "held", holdReason: "provider_paused", attempts: 0, body: "You're confirmed for visit 5." });
    expect(fifth.problem).toContain("isn't answering right now");

    // A new text doesn't reach the provider at all while it is paused.
    ids.push(await queue(s, "Rosa", 6));
    const before = mockOutbox.length;
    await send(s.t, ids[5]);
    expect(mockOutbox.length).toBe(before);
    expect(await s.t.run((ctx) => ctx.db.get(ids[5]))).toMatchObject({ status: "held", holdReason: "provider_paused", attempts: 0 });

    // Staff see one incident for the provider, waiting on it.
    await check(s.t);
    expect(await incident(s.t)).toMatchObject({ kind: "provider_paused", state: "waiting_provider", severity: "high", area: "communications" });

    // Test sends keep failing for a while: still nothing fails, and only one test goes at a time.
    await wait(s.t, 4);
    const during = await s.t.run(async (ctx) => Promise.all(ids.map((id) => ctx.db.get(id))));
    expect(during.map((row) => row?.status)).not.toContain("failed");
    expect(during.every((row) => (row?.attempts ?? 0) <= 1)).toBe(true);
    expect((await breakerOf(s.t))?.opens).toBeGreaterThan(1);

    // The provider answers again: the next test succeeds and everything waiting goes, once each.
    setMockOutage(false);
    await wait(s.t, 20);
    const after = await s.t.run(async (ctx) => Promise.all(ids.map((id) => ctx.db.get(id))));
    expect(after.map((row) => row?.status)).toEqual(ids.map(() => "delivered"));
    expect(after.map((row) => row?.holdReason)).toEqual(ids.map(() => undefined));
    // Never switched to another provider.
    expect(after.map((row) => row?.provider)).toEqual(ids.map(() => "mock"));
    for (const id of ids) expect(mockOutbox.filter((row) => row.idempotencyKey === id && row.result === "accepted")).toHaveLength(1);
    expect(await breakerOf(s.t)).toMatchObject({ state: "closed", failures: 0 });

    await check(s.t);
    expect((await incident(s.t))?.resolvedAt).toBeGreaterThan(0);
  });

  test("a sign-in code is never held, and a text trying too long is left to retry or fail as before", async () => {
    const s = await setup(["Lena"]);
    await s.t.run(async (ctx) => {
      for (let i = 0; i < BREAKER_THRESHOLD; i += 1) await noteOutcome(ctx, "mock", busy, Date.now());
    });
    const code = await queue(s, "Lena", 1, { purpose: "verification_code", status: "sending", attempts: 1 });
    expect(await s.t.mutation(internal.messaging.admitSend, { messageId: code, provider: "mock" })).toBe(true);
    await s.t.mutation(internal.messaging.settle, { messageId: code, result: busy, breaker: "mock" });
    expect(await s.t.run((ctx) => ctx.db.get(code))).toMatchObject({ status: "failed" });

    const old = Date.now() - MAX_HOLD_MS - MINUTE;
    const late = await queue(s, "Lena", 2, { status: "sending", attempts: 1, firstAttemptedAt: old, attemptedAt: old, queuedAt: old });
    expect(await s.t.mutation(internal.messaging.admitSend, { messageId: late, provider: "mock" })).toBe(true);
    await s.t.mutation(internal.messaging.settle, { messageId: late, result: busy, breaker: "mock" });
    // The ordinary retry, inside the provider's replay window: not held again.
    expect(await s.t.run((ctx) => ctx.db.get(late))).toMatchObject({ status: "queued", attempts: 1 });
    expect((await s.t.run((ctx) => ctx.db.get(late)))?.holdReason).toBeUndefined();
  });

  test("refusals of single messages never pause the provider", async () => {
    const s = await setup(["Lena"], { Lena: "+15550100001" });
    for (let i = 1; i <= BREAKER_THRESHOLD + 2; i += 1) await send(s.t, await queue(s, "Lena", i));
    const breaker = await breakerOf(s.t);
    expect(breaker === null || breaker.state === "closed").toBe(true);
    expect(breaker?.failures ?? 0).toBe(0);
  });
});
