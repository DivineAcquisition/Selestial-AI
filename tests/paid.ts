/**
 * Paying for AI in tests. `allowed()` is a handle that lets everything through and counts nothing, for a unit test of one
 * reader with its own fetch. It exists only here: code in convex/ can only make the real one (convex/aiBudgetBypass.test.ts).
 */
import type { PaidAi } from "../convex/lib/aiBudget/paid";

export function allowed(): PaidAi {
  return {
    denied: null,
    attempt: async (bound: { ok: boolean; micros?: number }) => ({ attemptId: "test", micros: bound.micros ?? 0, settle: async () => undefined, leave: async () => undefined, release: async () => undefined }),
    messagesFetch: (inner?: typeof fetch) => inner ?? ((...args: Parameters<typeof fetch>) => fetch(...args)),
  } as unknown as PaidAi;
}
