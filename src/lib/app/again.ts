/**
 * Saves a visitor's own choice, and asks again when the server gave up on it (docs/reliability/02-retry-policy.md).
 *
 * Convex starts a mutation again when others changed what it read, and after a few times gives up: it wrote nothing. That
 * happens when several people book one company within seconds (December 30, 2026, on the development deployment). Only for a
 * choice that is saved as a value. A payment, a message or a request sent to somebody never goes through here.
 */
import { failureKind } from "./request-error";
import { backoffDelay, mayRetry, RETRY_RULES } from "./retry-policy";

const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

export async function again<T>(save: () => Promise<T>): Promise<T> {
  const began = Date.now();
  for (let tried = 1; ; tried += 1) {
    try {
      return await save();
    } catch (error) {
      // A refusal is the answer. A lost connection is Convex's own to send again, and may have gone through.
      const gaveUp = ["server", "unknown"].includes(failureKind(error));
      if (!gaveUp || !mayRetry(RETRY_RULES.own_choice, tried, began, Date.now())) throw error;
      await wait(backoffDelay(RETRY_RULES.own_choice, tried));
    }
  }
}
