"use client";

/**
 * Credits running low or used up, said once at the top of the workspace in the plan-moment look. Every member sees it
 * (creditIndicator holds no prices); only the Owner is offered a way to add credits. A low-balance note can be put away
 * for this tab's session; "used up" stays until credits come back, because new AI work is paused.
 */
import Link from "next/link";
import { useState } from "react";

import { useCreditCheckout } from "@/components/app/billing/checkout/provider";
import { useRun } from "@/components/app/form";

import { AURA_BUTTON, AuraStrip } from "@/components/app/billing/paywall-art";
import { useCompany } from "@/components/app/company";
import { useFrameRead } from "@/lib/app/frame-read";

import { api } from "../../../../convex/_generated/api";

const KEY = (companyId: string) => `selestial:credits-low-dismissed:${companyId}`;

function dismissed(companyId: string): boolean {
  try {
    return window.sessionStorage.getItem(KEY(companyId)) === "1";
  } catch {
    return false;
  }
}

export function CreditsNotice({ pathname }: { pathname: string }) {
  const { companyId, role } = useCompany();
  const credits = useFrameRead(api.billing.creditIndicator, { companyId });
  const [hidden, setHidden] = useState(() => typeof window !== "undefined" && dismissed(companyId));
  // The Owner buys credits right here and stays on this page (components/app/billing/checkout).
  const checkout = useCreditCheckout();
  const buying = useRun();
  // Plan & Usage shows the balance itself.
  if (!credits || pathname.startsWith("/app/settings/billing")) return null;
  // The month's AI work is used, or Selestial paused it. Credits don't change that, so no one is offered any here.
  if (credits.state === "ai_limit")
    return (
      <div className="px-4 pt-3 sm:px-6">
        <AuraStrip role="status" aria-label="AI work" className="py-3 pr-12 pl-4 sm:pl-5">
          <p className="text-sm text-white/90">{credits.message}</p>
        </AuraStrip>
      </div>
    );
  const empty = credits.state === "empty";
  const low = credits.state === "ok" && credits.low;
  if (!empty && !(low && !hidden)) return null;
  const owner = role === "owner";
  const hide = () => {
    try {
      window.sessionStorage.setItem(KEY(companyId), "1");
    } catch {
      // Hidden for this view only.
    }
    setHidden(true);
  };
  return (
    <div className="px-4 pt-3 sm:px-6">
      <AuraStrip role="status" aria-label="Credits" className="py-3 pr-12 pl-4 sm:pl-5">
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
          <p className="min-w-0 flex-1 text-sm">
            <span className="font-semibold">{empty ? "Your credits are used up." : "Your credits are running low."}</span>{" "}
            <span className="text-white/75">
              {empty
                ? "New AI work is paused until credits are added or the monthly reset. Everything else keeps working."
                : `${(credits.available ?? 0).toLocaleString("en-US")} left this cycle.`}
              {owner ? "" : " Only the Owner can add credits."}
            </span>
          </p>
          {owner && checkout ? (
            <button type="button" className={AURA_BUTTON} disabled={buying.busy} aria-busy={buying.busy || undefined} onClick={() => void buying.run(() => checkout.buyCredits("low_balance"))}>
              Add credits
            </button>
          ) : owner ? (
            <Link href="/app/settings/billing?tab=usage" className={AURA_BUTTON}>
              Add credits
            </Link>
          ) : null}
          {buying.error ? <p role="alert" className="basis-full text-sm text-white">{buying.error}</p> : null}
          {low ? (
            <button type="button" onClick={hide} className="text-sm font-medium text-white/80 underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-white">
              Not now
            </button>
          ) : null}
        </div>
      </AuraStrip>
    </div>
  );
}
