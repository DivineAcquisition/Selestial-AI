"use client";

import { useConvexConnectionState } from "convex/react";
import { useEffect, useState } from "react";

/** Avoid showing transient reconnects or asking someone to reload while writes are pending. */
export function ConnectionNotice() {
  const { isWebSocketConnected, hasInflightRequests } = useConvexConnectionState();
  return isWebSocketConnected ? null : <Disconnected pending={hasInflightRequests} />;
}

function Disconnected({ pending }: { pending: boolean }) {
  const [show, setShow] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setShow(true), 3000);
    return () => clearTimeout(timer);
  }, []);
  if (!show) return null;
  return (
    <div role="status" className="border-b border-warning/30 bg-warning/10 px-4 py-2 text-center text-sm text-warning-foreground">
      Reconnecting… {pending ? "A request is still pending. Keep this tab open and wait before submitting again." : "Updates may be delayed. Check your connection."}
    </div>
  );
}
