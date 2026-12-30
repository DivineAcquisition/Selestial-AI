import { momentary } from "../../../convex/agents/runtime/steady";
import { failureKind } from "./request-error";

/** Before each further try. Short: someone is waiting on the button. */
const AGAIN_MS = [400, 1_200];

/**
 * For one change that is kept whole or not at all, and is one change however often it is asked (a time or an answer somebody chose, a booking's last step, the same message to the office). When
 * the server turned it away with an error of its own, nothing was kept, so it is asked again before the person is told: most
 * often two changes met in the same moment. A refusal, or a lost connection that doesn't say what happened, is given on at once.
 */
export async function askedAgain<T>(run: () => Promise<T>, waits: readonly number[] = AGAIN_MS): Promise<T> {
  for (let tried = 0; ; tried += 1) {
    try {
      return await run();
    } catch (error) {
      // Convex says a change met others in words of its own, which name no server error.
      if (tried >= waits.length || !(failureKind(error) === "server" || momentary(error))) throw error;
      await new Promise((resolve) => setTimeout(resolve, waits[tried] * (0.75 + Math.random() * 0.5)));
    }
  }
}
