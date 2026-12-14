"use client";

/**
 * Back to where the upgrade started (the plan-access brief, "continue from the place where it encountered the
 * restriction"). Opening a plan from a locked agent remembers that agent's page for this company, in this browser tab's
 * session only. Plan & Usage then offers one link back once the server's entitlement answer shows the agent included,
 * which happens only after billing has verified the subscription (a return from checkout proves nothing). It never
 * repeats anything that was refused before: it is a link, not a replay.
 */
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
  const from = useSyncExternalStore(noChanges, () => readFrom(companyId), () => null);
  const agent = from ? AGENT_PAGE.exec(from)?.[1] : null;
  const access = agent ? entitlements?.agents.find((row) => row.agent === agent) : null;
  if (!from || !access || (access.state !== "included" && access.state !== "awaiting_setup")) return null;
  const forget = () => {
    try {
      window.sessionStorage.removeItem(KEY(companyId));
    } catch {
      // Nothing to forget.
    }
  };
  return (
    <section role="status" aria-live="polite" className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[#e2d9ff] bg-[#f6f3ff] px-4 py-3 sm:px-5">
      <p className="text-sm text-strong">
        <span className="font-semibold">{access.name} is now on your plan.</span> {access.state === "awaiting_setup" ? "A short setup comes first, using what Selestial already knows about your business." : "Pick up where you left off."}
      </p>
      <Link href={from} onClick={forget} className="inline-flex h-8 items-center rounded-lg bg-[#6838ef] px-3 text-sm font-medium text-white hover:bg-[#5126c7] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#6838ef]">
        Continue to {access.name}
      </Link>
    </section>
  );
}
