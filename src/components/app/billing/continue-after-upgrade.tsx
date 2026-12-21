"use client";

/**
 * Back to where the upgrade started (the plan-access brief, "continue from the place where it encountered the
 * restriction"). Opening a plan from a locked agent remembers that agent's page for this company, in this browser tab's
 * session only. Plan & Usage then offers one link back once the server's entitlement answer shows the agent included,
 * which happens only after billing has verified the subscription (a return from checkout proves nothing). It never
 * repeats anything that was refused before: it is a link, not a replay.
 */
import { GiftArt } from "@/components/brand/illustrations";
import { AURA_BUTTON, AuraStrip } from "@/components/app/billing/paywall-art";
import Link from "next/link";
import { useSyncExternalStore } from "react";

import { useEntitlements } from "@/components/app/billing/entitlements";
import { useCompany } from "@/components/app/company";

const KEY = (companyId: string) => `selestial.upgrade-from:${companyId}`;
const AGENT_PAGE = /^\/app\/agents\/([a-z-]+)$/;

/** Remembers the agent page an upgrade started from. Only an agent page inside the app is kept. */
export function rememberUpgradeFrom(companyId: string, path: string) {
  if (!AGENT_PAGE.test(path)) return;
  try {
    window.sessionStorage.setItem(KEY(companyId), path);
  } catch {
    // Storage can be unavailable (private windows): nothing is remembered, and nothing else changes.
  }
}

const noChanges = () => () => undefined;

function readFrom(companyId: string): string | null {
  try {
    return window.sessionStorage.getItem(KEY(companyId));
  } catch {
    return null;
  }
}

export function ContinueAfterUpgrade() {
  const { companyId } = useCompany();
  const entitlements = useEntitlements();
  // Read from this tab's session on the client only; the server render shows nothing.
  const from = useSyncExternalStore(
    noChanges,
    () => readFrom(companyId),
    () => null,
  );
  const agent = from ? AGENT_PAGE.exec(from)?.[1] : null;
  const access = agent
    ? entitlements?.agents.find((row) => row.agent === agent)
    : null;
  if (
    !from ||
    !access ||
    (access.state !== "included" && access.state !== "awaiting_setup")
  )
    return null;
  const forget = () => {
    try {
      window.sessionStorage.removeItem(KEY(companyId));
    } catch {
      // Nothing to forget.
    }
  };
  return (
    <AuraStrip role="status" aria-live="polite" className="py-4 pr-12 pl-5 sm:pl-6">
      <div className="flex flex-wrap items-center gap-x-5 gap-y-3">
        <GiftArt className="size-16 shrink-0" />
        <div className="min-w-0 flex-1">
          <p className="font-heading text-lg leading-tight font-bold tracking-tight">
            Welcome aboard.{" "}
            <span className="bg-[linear-gradient(95deg,#D6CCFF,#9A88FC_50%,#C3B6FE)] bg-clip-text text-transparent">
              {access.name} is now on your plan.
            </span>
          </p>
          <p className="mt-1 text-sm text-white/75">
            {access.state === "awaiting_setup"
              ? "A short setup comes first, using what Selestial already knows about your business."
              : "Pick up where you left off."}
          </p>
        </div>
        <Link href={from} onClick={forget} className={AURA_BUTTON}>
          Continue to {access.name}
        </Link>
      </div>
    </AuraStrip>
  );
}
