import { ConvexError } from "convex/values";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { again } from "./again";

/** As the deployment says it when others kept changing what a mutation read. */
const GAVE_UP = new Error('{"code":"OptimisticConcurrencyControlFailure","message":"Documents read from or written to the \\"bookingHolds\\" table changed while this mutation was being run and on every subsequent retry."}');

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());
const ran = async <T,>(work: Promise<T>) => {
  const done = work.then((value) => ({ value }), (error: unknown) => ({ error }));
  await vi.runAllTimersAsync();
  return done;
};

describe("saving a visitor's choice again", () => {
  it("asks again when the server gave up, and answers with what it said then", async () => {
    const save = vi.fn().mockRejectedValueOnce(GAVE_UP).mockRejectedValueOnce(new Error("[Request ID: 1] Server Error")).mockResolvedValue("held");
    expect(await ran(again(save))).toEqual({ value: "held" });
    expect(save).toHaveBeenCalledTimes(3);
  });

  it("stops after three more times, within a few seconds", async () => {
    const save = vi.fn().mockRejectedValue(GAVE_UP);
    const began = Date.now();
    expect(await ran(again(save))).toEqual({ error: GAVE_UP });
    expect(save).toHaveBeenCalledTimes(4);
    expect(Date.now() - began).toBeLessThan(6_000);
  });

  it("takes a refusal as the answer, and never repeats what may have gone through", async () => {
    for (const error of [new ConvexError({ code: "invalid", message: "That time can't be booked. Please choose another." }), new Error("Failed to fetch"), new Error("The connection timed out")]) {
      const save = vi.fn().mockRejectedValue(error);
      expect(await ran(again(save))).toEqual({ error });
      expect(save).toHaveBeenCalledTimes(1);
    }
  });
});
