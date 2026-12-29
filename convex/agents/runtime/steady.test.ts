import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { ActionCtx } from "../../_generated/server";
import { momentary, steady, steadyCtx, WAITS_MS } from "./steady";

/** As Convex words them, from a run against a real backend (tests/backend/collaboration.mjs). */
const TURNED_AWAY = [
  "Function execution timed out (maximum duration: 1s)",
  "Too many writes per second. Your deployment is limited to 4 MiB bytes written per second. Reduce your write rate or upgrade to a larger deployment.",
  'Documents read from or written to the "agentDailyUsage" table changed while this mutation was being run and on every subsequent retry.',
  "Data read or written in this mutation changed while it was being run.",
];

describe("a step the database turned away for a moment", () => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => void vi.useRealTimers());

  it.each(TURNED_AWAY)("is asked again: %s", async (words) => {
    let calls = 0;
    const work = steady(async () => {
      if (++calls < 3) throw new Error(words);
      return "written";
    });
    await vi.runAllTimersAsync();
    expect(await work).toBe("written");
    expect(calls).toBe(3);
  });

  it("is given up after a bounded number of tries, inside a minute", async () => {
    const started = Date.now();
    let calls = 0;
    const work = steady(async () => {
      calls++;
      throw new Error(TURNED_AWAY[0]);
    });
    const ended = expect(work).rejects.toThrow("timed out");
    await vi.runAllTimersAsync();
    await ended;
    expect(calls).toBe(WAITS_MS.length + 1);
    expect(Date.now() - started).toBeLessThan(60_000);
  });

  it.each(["Not found.", "That time was just taken.", "Your request couldn't be completed. Try again later.", "fetch failed"])("asks nothing twice when it isn't said to be undone: %s", async (words) => {
    let calls = 0;
    await expect(steady(async () => { calls++; throw new Error(words); })).rejects.toThrow(words);
    expect(calls).toBe(1);
    expect(momentary(new Error(words))).toBe(false);
  });

  it("holds for a run's reads and writes, and leaves the rest of its context as it is", async () => {
    let turned = 1;
    const seen: unknown[] = [];
    const answer = async (ref: unknown, args: unknown) => {
      if (turned-- > 0) throw new Error(TURNED_AWAY[1]);
      seen.push([ref, args]);
      return "ok";
    };
    const storage = { get: () => null };
    const ctx = steadyCtx({ runMutation: answer, runQuery: answer, storage } as unknown as ActionCtx);
    const wrote = ctx.runMutation("write" as never, { a: 1 } as never);
    await vi.runAllTimersAsync();
    expect(await wrote).toBe("ok");
    expect(await ctx.runQuery("read" as never, {} as never)).toBe("ok");
    expect(seen).toEqual([["write", { a: 1 }], ["read", {}]]);
    expect(ctx.storage).toBe(storage);
  });
});
