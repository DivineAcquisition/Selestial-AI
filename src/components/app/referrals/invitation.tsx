"use client";

/**
 * The occasional Refer & earn invitation at the bottom of Home. The backend decides whether it is relevant at all
 * (api.partners.invitation: a paying company's Owner, not a partner yet, published terms, and real completed agent
 * work in the last two weeks). This browser decides how often: dismissed, it stays away for 30 days, and after the
 * third dismissal it never comes back. It is small, below everything else on Home, and opens /app/referrals.
 */
import { Gift, X } from "@phosphor-icons/react";
import { useQuery } from "convex/react";
import Link from "next/link";
import { useState, useSyncExternalStore } from "react";

import { useCompany } from "@/components/app/company";

import { api } from "../../../../convex/_generated/api";

const KEY = "selestial.referInvite";
const QUIET_MS = 30 * 86_400_000;
const MAX_DISMISSALS = 3;

type Seen = { at: number; count: number };

export function readSeen(raw: string | null): Seen {
  try {
    const value = JSON.parse(raw ?? "null") as Partial<Seen> | null;
    return { at: Number(value?.at) || 0, count: Number(value?.count) || 0 };
  } catch {
    return { at: 0, count: 0 };
  }
}

/** Whether the invitation may show now, given what this browser remembers. */
export function invitationAllowed(seen: Seen, now: number): boolean {
  return seen.count < MAX_DISMISSALS && now - seen.at >= QUIET_MS;
}

function allowedHere(): boolean {
  try {
    return invitationAllowed(readSeen(window.localStorage.getItem(KEY)), Date.now());
  } catch {
    return false;
  }
}

export function ReferInvitation() {
  const { companyId } = useCompany();
  const allowed = useSyncExternalStore(
    () => () => {},
    allowedHere,
    () => false,
  );
  const [hidden, setHidden] = useState(false);
  const data = useQuery(api.partners.invitation, allowed && !hidden ? { companyId } : "skip");
  if (!allowed || hidden || !data?.show) return null;
  function dismiss() {
    try {
      const seen = readSeen(window.localStorage.getItem(KEY));
      window.localStorage.setItem(KEY, JSON.stringify({ at: Date.now(), count: seen.count + 1 }));
    } catch {
      // Hidden for this visit.
    }
    setHidden(true);
  }
  return (
    <aside aria-label="Refer & earn" className="relative flex flex-col gap-3 overflow-hidden rounded-2xl border border-brand-500/20 bg-card p-4 sm:flex-row sm:items-center sm:justify-between">
      <div aria-hidden className="pointer-events-none absolute -top-16 -left-10 size-48 rounded-full bg-brand-500/10 blur-3xl" />
      <div className="relative flex items-start gap-3">
        <span className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-secondary text-secondary-foreground">
          <Gift size={18} weight="duotone" aria-hidden />
        </span>
        <div>
          <p className="text-sm font-semibold text-strong">
            Your AI team completed {data.tasks.toLocaleString("en-US")} tasks in the last {data.days} days.
          </p>
          <p className="text-sm text-muted-foreground">
            Know another cleaning owner who could use the same? Earn {data.rateBps / 100}% of their first {data.paidInvoices} paid plan invoices.
          </p>
        </div>
      </div>
      <div className="relative flex shrink-0 items-center gap-2">
        <Link href="/app/referrals" className="inline-flex h-9 items-center ui-btn-primary rounded-lg bg-[#6838ef] px-3.5 text-sm font-medium text-white shadow-[var(--primary-shadow,0_0_#0000)]">
          Get my referral link
        </Link>
        <button type="button" onClick={dismiss} aria-label="Not now" className="rounded-lg p-2 text-muted-foreground hover:bg-muted/60 hover:text-strong">
          <X size={16} aria-hidden />
        </button>
      </div>
    </aside>
  );
}
