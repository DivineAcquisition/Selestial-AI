"use client";

/**
 * Stopping emails from Selestial's team from the link in one. One button, so a mail scanner that opens links
 * never unsubscribes anyone by itself. The page shows nothing about the person.
 */
import { useQuery } from "convex/react";
import { useState, useSyncExternalStore } from "react";

import { api } from "../../../convex/_generated/api";
import { unsubscribeFromGrowth } from "../../app/g/actions";
import { messageOf } from "@/lib/app/request-error";

function subscribe(listener: () => void) {
  window.addEventListener("hashchange", listener);
  return () => window.removeEventListener("hashchange", listener);
}

function Frame({ title, children }: { title: string; children?: React.ReactNode }) {
  return (
    <main className="grid min-h-screen place-items-center bg-[#F5F4FA] px-4">
      <div className="w-full max-w-md rounded-2xl border border-[#E6E3F0] bg-white p-8 text-center shadow-sm">
        <p className="text-sm font-semibold tracking-tight text-[#6838EF]">Selestial</p>
        <h1 className="mt-3 text-xl font-semibold tracking-tight text-[#211A35]">{title}</h1>
        <div className="mt-3 space-y-4 text-sm text-[#5E6478]">{children}</div>
      </div>
    </main>
  );
}

export function GrowthUnsubscribe() {
  const token = useSyncExternalStore(subscribe, () => window.location.hash.slice(1), () => undefined);
  const info = useQuery(api.growthUnsubscribe.info, token ? { token } : "skip");
  const [state, setState] = useState<"idle" | "busy" | "done" | string>("idle");
  if (token === undefined || (token && info === undefined)) return <main className="min-h-screen bg-[#F5F4FA]" aria-busy="true" />;
  if (!token || !info) return <Frame title="This link isn't valid"><p>You can reply &quot;unsubscribe&quot; to any email from us and we&apos;ll stop.</p></Frame>;
  if (info.off || state === "done") return <Frame title="You're unsubscribed"><p>Selestial&apos;s team won&apos;t email this address again.</p></Frame>;
  return (
    <Frame title="Stop emails from Selestial?">
      <p>We&apos;ll stop emailing this address about Selestial. If you use Selestial, account and security emails aren&apos;t affected.</p>
      <button
        type="button"
        disabled={state === "busy"}
        onClick={async () => {
          setState("busy");
          const result = await unsubscribeFromGrowth({ token }).catch((caught: unknown) => ({ ok: false as const, why: messageOf(caught) }));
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
