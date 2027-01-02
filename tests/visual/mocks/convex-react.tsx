/**
 * The interaction harness's "convex/react" stand-in (tests/interaction/mocks/convex-react.tsx) with what the
 * application frame also reads: a connection that is up (`?connection=down` for one that dropped), and paginated
 * answers that support "load more".
 */
import { getFunctionName } from "convex/server";

export * from "../../interaction/mocks/convex-react";

export function useConvexConnectionState() {
  const down = new URLSearchParams(window.location.search).get("connection") === "down";
  return { isWebSocketConnected: !down, hasInflightRequests: false, hasEverConnected: true, connectionCount: 1, connectionRetries: 0, timeOfOldestInflightRequest: null, inflightActions: 0, inflightMutations: 0 };
}
export function usePreloadedQuery() {
  return undefined;
}
export function ConvexProviderWithAuth({ children }: { children: React.ReactNode }) {
  return <>{children}</>;
}
export class ConvexReactClient {
  constructor() {}
}

/** Several queries under names of the caller's choosing, each answered from the fixture like useQuery. */
export function useQueries(queries: Record<string, { query: Parameters<typeof getFunctionName>[0]; args?: { siteKey?: string } }>) {
  const answers = (window as Window & { __answers?: Record<string, unknown> }).__answers ?? {};
  const say = (found: unknown, args: unknown) => (typeof found === "function" ? (found as (args: unknown) => unknown)(args) : found);
  return Object.fromEntries(Object.entries(queries).map(([key, { query, args }]) => [key, say(answers[`${getFunctionName(query)}:${args?.siteKey}`] ?? answers[getFunctionName(query)], args)]));
}
