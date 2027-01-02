import { useConvex } from "convex/react";
import { useNetworkState } from "expo-network";
import { useCallback, useEffect, useSyncExternalStore } from "react";
import { AppState } from "react-native";

import { current, load, subscribe } from "./queue";
import { replay, type ReplayScope } from "./replay";

export function useQueuedOps(filter?: { owner: string; company: string; assignment?: string }) {
  const all = useSyncExternalStore(subscribe, current, current);
  if (!filter) return all;
  return all.filter((op) => op.owner === filter.owner && op.company === filter.company && (!filter.assignment || op.assignment === filter.assignment));
}

/** Whether the phone has a connection. Unknown counts as online; the server is the judge either way. */
export function useOnline(): boolean {
  const network = useNetworkState();
  return network.isConnected !== false && network.isInternetReachable !== false;
}

/** Runs the replay while this cleaner context is open: on start, on reconnect, when the app returns, and every 30s. */
export function useReplay(scope: ReplayScope | null, onLostAccess: (company: string) => void) {
  const client = useConvex();
  const online = useOnline();
  const run = useCallback(() => {
    if (scope && online) void replay(client, scope, onLostAccess);
  }, [client, scope, online, onLostAccess]);
  useEffect(() => {
    void load().then(run);
  }, [run]);
  useEffect(() => {
    const timer = setInterval(run, 30_000);
    const sub = AppState.addEventListener("change", (state) => state === "active" && run());
    return () => {
      clearInterval(timer);
      sub.remove();
    };
  }, [run]);
  return { online, retry: run };
}
