"use client";

/**
 * Opting out of a cleaning company's prospecting emails, from the link in one (convex/prospectorOptOut.ts). One
 * button, so a mail scanner that opens links never unsubscribes anyone by itself. Shows only the company's name.
 */
import { useQuery } from "convex/react";
import { useState, useSyncExternalStore } from "react";

import { api } from "../../../convex/_generated/api";
import { unsubscribeFromProspecting } from "../../app/p/actions";
import { messageOf } from "@/lib/app/request-error";

function subscribe(listener: () => void) {
  window.addEventListener("hashchange", listener);
  return () => window.removeEventListener("hashchange", listener);
}

function Frame({ title, children }: { title: string; children?: React.ReactNode }) {
  return (
    <main className="grid min-h-screen place-items-center bg-[#F5F4FA] px-4">
      <div className="w-full max-w-md rounded-2xl border border-[#E6E3F0] bg-white p-8 text-center shadow-sm">
        <h1 className="text-xl font-semibold tracking-tight text-[#211A35]">{title}</h1>
        <div className="mt-3 space-y-4 text-sm text-[#5E6478]">{children}</div>
      </div>
    </main>
  );
}

export function ProspectingUnsubscribe() {
  const token = useSyncExternalStore(subscribe, () => window.location.hash.slice(1), () => undefined);
  const info = useQuery(api.prospectorOptOut.unsubscribeInfo, token ? { token } : "skip");
  const [state, setState] = useState<"idle" | "busy" | "done" | string>("idle");
  if (token === undefined || (token && info === undefined)) return <main className="min-h-screen bg-[#F5F4FA]" aria-busy="true" />;
  if (!token || !info) return <Frame title="This link isn't valid"><p>To stop these emails, reply &ldquo;unsubscribe&rdquo; to the email you received.</p></Frame>;
  if (info.done || state === "done") return <Frame title="You're unsubscribed"><p>{info.company} won&apos;t send you prospecting emails again.</p></Frame>;
  return (
    <Frame title={`Stop emails from ${info.company}?`}>
      <p>You won&apos;t get any more prospecting emails from {info.company}.</p>
      <button
        type="button"
        disabled={state === "busy"}
        onClick={async () => {
          setState("busy");
          const result = await unsubscribeFromProspecting({ token }).catch((caught: unknown) => ({ ok: false as const, why: messageOf(caught) }));
          setState(result.ok ? "done" : result.why);
        }}
        className="h-11 rounded-xl bg-[#6838EF] px-6 text-sm font-semibold text-white disabled:opacity-60"
      >
        {state === "busy" ? "Unsubscribing…" : "Unsubscribe"}
      </button>
      {state !== "idle" && state !== "busy" && state !== "done" ? (
        <p role="alert" className="text-[#B42318]">
          {state}
        </p>
      ) : null}
    </Frame>
  );
}
