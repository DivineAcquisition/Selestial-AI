/**
 * @vitest-environment edge-runtime
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { NOW, refusal, start } from "../tests/harness";
import { api, internal } from "./_generated/api";
import { allowShared, SHARDS, splits, STALE_AFTER_MS } from "./lib/rateLimit";
import { NOT_FOUND } from "./lib/errors";
import { ADDRESS_LIMITS } from "./rateLimits";

const secret = "test-form-secret";
const HOUR = 60 * 60 * 1000;

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
  vi.stubEnv("PUBLIC_FORM_SECRET", secret);
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.useRealTimers();
});

describe("shared ceilings", () => {
  it("splits a large ceiling between its rows and sums a small one", () => {
    expect(splits(1)).toBe(false);
    expect(splits(SHARDS * 25 - 1)).toBe(false);
    expect(splits(300)).toBe(true);
    expect(splits(20_000)).toBe(true);
  });

  it("allows exactly the limit in a window, never more, and opens again in the next window", async () => {
    const t = start();
    const limit = 203; // not a multiple of the shard count: the shares must still add up to the limit
    const results = await t.run(async (ctx) => {
      const out: boolean[] = [];
      // Far more requests than the limit: with two tries each, the last shard with room is always found.
      for (let i = 0; i < limit + 1000; i += 1) out.push(await allowShared(ctx, "test:all", limit, HOUR));
      return out;
    });
    const allowed = results.filter(Boolean).length;
    // Never more than the limit, and not refused early because one shard happened to fill first.
    expect(allowed).toBe(limit);
    const rows = await t.run((ctx) => ctx.db.query("rateLimits").collect());
    expect(rows.every((row) => row.key.startsWith("test:all#"))).toBe(true);
    expect(rows.reduce((sum, row) => sum + row.count, 0)).toBe(allowed);

    vi.advanceTimersByTime(HOUR + 1);
    expect(await t.run((ctx) => allowShared(ctx, "test:all", limit, HOUR))).toBe(true);
  });

  it("keeps a small ceiling exact", async () => {
    const t = start();
    const results = await t.run(async (ctx) => {
      const out: boolean[] = [];
      for (let i = 0; i < 12; i += 1) out.push(await allowShared(ctx, "small:all", 10, HOUR));
      return out;
    });
    expect(results.filter(Boolean)).toHaveLength(10);
    expect(results.slice(10)).toEqual([false, false]);
  });

  it("counts what was already let through when a limit is lowered mid-window, as a circuit breaker is in an attack", async () => {
    const t = start();
    const through = await t.run(async (ctx) => {
      let allowed = 0;
      for (let i = 0; i < 40; i += 1) if (await allowShared(ctx, "breaker:all", 300, HOUR)) allowed += 1;
      return allowed;
    });
    expect(through).toBe(40);
    // Lowered to 1: nothing more this window. Lowered to 45: only the 5 left under it.
    expect(await t.run((ctx) => allowShared(ctx, "breaker:all", 1, HOUR))).toBe(false);
    const after = await t.run(async (ctx) => {
      const out: boolean[] = [];
      for (let i = 0; i < 7; i += 1) out.push(await allowShared(ctx, "breaker:all", 45, HOUR));
      return out;
    });
    expect(after).toEqual([true, true, true, true, true, false, false]);
  });
});

describe("pruning old counters", () => {
  it("deletes only counters whose window ended long ago", async () => {
    const t = start();
    await t.run(async (ctx) => {
      await ctx.db.insert("rateLimits", { key: "old", windowStart: NOW - STALE_AFTER_MS - 1, count: 3 });
      await ctx.db.insert("rateLimits", { key: "recent", windowStart: NOW - HOUR, count: 3 });
    });
    expect(await t.mutation(internal.rateLimits.prune, {})).toBe(1);
    const keys = await t.run(async (ctx) => (await ctx.db.query("rateLimits").collect()).map((row) => row.key));
    expect(keys).toEqual(["recent"]);
  });
});

describe("address search limits", () => {
  const ask = (t: ReturnType<typeof start>, visitorKey = "visitor-hash-1") => t.mutation(api.rateLimits.allowAddressSearch, { secret, visitorKey });

  it("is closed to anyone who is not the web server", async () => {
    const t = start();
    expect(await refusal(t.mutation(api.rateLimits.allowAddressSearch, { secret: "wrong", visitorKey: "v" }))).toBe(NOT_FOUND);
  });

  it("limits one visitor a minute, across every copy of the web server", async () => {
    const t = start();
    for (let i = 0; i < ADDRESS_LIMITS.perVisitorMinute; i += 1) expect(await ask(t)).toEqual({ ok: true });
    expect(await ask(t)).toEqual({ ok: false, reason: "visitor" });
    // Someone else is not slowed by it.
    expect(await ask(t, "visitor-hash-2")).toEqual({ ok: true });
    vi.advanceTimersByTime(60_001);
    expect(await ask(t)).toEqual({ ok: true });
  });

  it("holds a daily ceiling for everyone together, whatever addresses the requests come from", async () => {
    vi.stubEnv("ADDRESS_SEARCHES_PER_DAY", "5");
    const t = start();
    for (let i = 0; i < 5; i += 1) expect(await ask(t, `visitor-${i}`)).toEqual({ ok: true });
    expect(await ask(t, "visitor-new")).toEqual({ ok: false, reason: "everyone" });
  });
});
