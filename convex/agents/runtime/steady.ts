/**
 * A run's steps are written one transaction at a time, and the database can turn one away for a moment: over its time or its
 * writes per second, or because two writes met. An action isn't tried again by itself, so one such moment used to end the
 * whole run, unseen until the sweep closed it a quarter of an hour later (loop.ts `sweep`).
 *
 * Such a write is all undone, so asking again can't do it twice. Only the errors that say so are asked again: a refusal, a
 * bug, or an error that doesn't say whether it was kept is given on at once, as before.
 */
import type { ActionCtx } from "../../_generated/server";

/** What Convex says when a transaction was turned away and undone (docs.convex.dev/production/state/limits, .../error). */
const MOMENTARY = /execution timed out \(maximum duration|too many (?:writes|reads|bytes|documents) per second|too many concurrent|changed while (?:this mutation|it) was being run/i;
/** Before each further try. Together well under a minute: past that, the run ends and its own recovery has it. */
export const WAITS_MS = [500, 2_000, 6_000, 15_000];

export const momentary = (error: unknown): boolean => MOMENTARY.test(error instanceof Error ? error.message : String(error));

export async function steady<R>(work: () => Promise<R>, waits: readonly number[] = WAITS_MS): Promise<R> {
  for (let tried = 0; ; tried++) {
    try {
      return await work();
    } catch (error) {
      if (tried >= waits.length || !momentary(error)) throw error;
      // Spread out, so what met once doesn't meet again.
      await new Promise((resolve) => setTimeout(resolve, waits[tried] * (0.75 + Math.random() * 0.5)));
    }
  }
}

/** The same context, with every read and write asked again when the database only turned it away for a moment. */
export function steadyCtx(ctx: ActionCtx): ActionCtx {
  const runMutation = ((ref: never, args: never) => steady(() => ctx.runMutation(ref, args))) as ActionCtx["runMutation"];
  const runQuery = ((ref: never, args: never) => steady(() => ctx.runQuery(ref, args))) as ActionCtx["runQuery"];
  return { ...ctx, runMutation, runQuery };
}
