"use client";

import { useConvexConnectionState } from "convex/react";
import { useEffect, useState } from "react";

import { WifiOff } from "@/components/icons";

/**
 * "Reconnecting to Selestial" (section 26), only when the interruption warrants attention: a reconnect that lasts
 * under three seconds is never shown. While a request is still on its way, it says so, so nobody submits twice.
 */
export function ConnectionNotice() {
  const { isWebSocketConnected, hasInflightRequests } = useConvexConnectionState();
  return isWebSocketConnected ? null : <Disconnected pending={hasInflightRequests} />;
}

export const CONNECTION_WORDS = {
  title: "Reconnecting to Selestial",
  body: "Your connection was interrupted. We'll continue once you're back online.",
  pending: "A request is still on its way: keep this tab open and wait before submitting again.",
} as const;

function Disconnected({ pending }: { pending: boolean }) {
  const [show, setShow] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setShow(true), 3000);
    return () => clearTimeout(timer);
  }, []);
  return show ? <ReconnectingNotice pending={pending} /> : null;
}

/** The notice itself, without the wait before it shows. */
export function ReconnectingNotice({ pending }: { pending: boolean }) {
  return (
    <div role="status" className="flex items-center justify-center gap-2 border-b border-[#6838ef]/20 bg-[#eee8ff] px-4 py-2 text-sm text-strong dark:bg-brand-500/10">
      <WifiOff className="size-4 shrink-0 text-[#5126c7] dark:text-brand-300" aria-hidden />
      <p className="min-w-0">
        <span className="font-medium">{CONNECTION_WORDS.title}.</span> <span className="text-muted-foreground">{pending ? CONNECTION_WORDS.pending : CONNECTION_WORDS.body}</span>
      </p>
    </div>
  );
}
