import { ConvexError } from "convex/values";
import { expect, it, vi } from "vitest";

import { askedAgain, IN_TURN_MS } from "./turned-away";

const server = () => new Error("[CONVEX M(bookingSessions:confirm)] [Request ID: 1] Server Error");

it("asks again when the server turned it away, and answers with what it said then", async () => {
  const run = vi.fn().mockRejectedValueOnce(server()).mockResolvedValue({ ok: true });
  expect(await askedAgain(run, [1, 1])).toEqual({ ok: true });
  expect(run).toHaveBeenCalledTimes(2);
});

it("gives up after its tries, with the error", async () => {
  const run = vi.fn().mockRejectedValue(server());
  await expect(askedAgain(run, [1, 1])).rejects.toThrow(/Server Error/);
  expect(run).toHaveBeenCalledTimes(3);
});

it("never asks again after a refusal, or when the connection was lost and nobody knows what happened", async () => {
  for (const error of [new ConvexError({ code: "invalid", message: "This booking needs its payment first." }), new Error("Failed to fetch"), new Error("Something else")]) {
    const run = vi.fn().mockRejectedValue(error);
    await expect(askedAgain(run, [1, 1])).rejects.toBe(error);
    expect(run).toHaveBeenCalledTimes(1);
  }
});

it("asks again when two changes met, in the words Convex uses for it", async () => {
  const met = new Error('[CONVEX M(bookingSessions:chooseTime)] Documents read from or written to the "bookingHolds" table changed while this mutation was being run and on every subsequent retry.');
  const run = vi.fn().mockRejectedValueOnce(met).mockResolvedValue({ ok: true });
  expect(await askedAgain(run, [1, 1])).toEqual({ ok: true });
});

it("waits its turn for a time that a crowd wants: longer than for one lone clash, and still under half a minute", async () => {
  vi.useFakeTimers();
  try {
    const run = vi.fn();
    for (let i = 0; i < IN_TURN_MS.length; i += 1) run.mockRejectedValueOnce(server());
    run.mockResolvedValue({ ok: true });
    const asked = askedAgain(run, IN_TURN_MS);
    await vi.advanceTimersByTimeAsync(30_000);
    expect(await asked).toEqual({ ok: true });
    expect(run).toHaveBeenCalledTimes(IN_TURN_MS.length + 1);
  } finally {
    vi.useRealTimers();
  }
});
