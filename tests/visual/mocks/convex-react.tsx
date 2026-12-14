/**
 * The interaction harness's "convex/react" stand-in (tests/interaction/mocks/convex-react.tsx) with what the
 * application frame also reads: a connection that is up, and paginated answers that support "load more".
 */
export * from "../../interaction/mocks/convex-react";

export function useConvexConnectionState() {
  return { isWebSocketConnected: true, hasInflightRequests: false, hasEverConnected: true, connectionCount: 1, connectionRetries: 0, timeOfOldestInflightRequest: null, inflightActions: 0, inflightMutations: 0 };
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
