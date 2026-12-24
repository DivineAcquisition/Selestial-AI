/**
 * The interaction harness's "convex/react" stand-in (tests/interaction/mocks/convex-react.tsx) with what the
 * application frame also reads: a connection that is up (`?connection=down` for one that dropped), and paginated
 * answers that support "load more".
 */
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
