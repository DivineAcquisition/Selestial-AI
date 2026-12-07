"use client";

/**
 * "Refer & earn cash": the customer entry point to Selestial Partners. A small link in the workspace sidebar for
 * Owners, and a card in Plan & Usage. It never interrupts setup, and the sidebar link can be dismissed (kept for
 * 90 days on this browser). Joining uses the same sign-in; no details are asked twice.
 */
import { Gift, X } from "@phosphor-icons/react";
import { useState, useSyncExternalStore } from "react";

const KEY = "selestial.referEarn.dismissedAt";
const QUIET_DAYS = 90;
export const REFER_EARN_HREF = "/partners/onboarding";

const noSubscribe = () => () => {};

function dismissedRecently(): boolean {
  try {
    const at = Number(window.localStorage.getItem(KEY));
    return Number.isFinite(at) && at > 0 && Date.now() - at < QUIET_DAYS * 86_400_000;
  } catch {
    return false;
  }
}

/** Sidebar link. Shown to Owners of a workspace that has finished setup. */
export function ReferEarnLink({ show }: { show: boolean }) {
  const dismissed = useSyncExternalStore(noSubscribe, dismissedRecently, () => true);
  const [hidden, setHidden] = useState(false);
  if (!show || hidden || dismissed) return null;
  return (
    <div className="mx-3 mb-2.5 flex items-center gap-2 rounded-lg bg-[#eee8ff] px-2.5 py-2 text-sm text-[#3f1d9e]">
      <Gift size={16} weight="duotone" className="shrink-0" />
      <a href={REFER_EARN_HREF} className="flex-1 font-medium hover:underline">
        Refer &amp; earn cash
      </a>
      <button
        type="button"
        aria-label="Hide Refer & earn"
        className="rounded p-0.5 hover:bg-white/70"
        onClick={() => {
          try {
            window.localStorage.setItem(KEY, String(Date.now()));
          } catch {
            // Still hidden for this visit.
          }
          setHidden(true);
        }}
      >
        <X size={14} />
      </button>
    </div>
  );
}

/** Plan & Usage card. */
export function ReferEarnCard() {
  return (
    <section className="flex flex-col gap-3 rounded-xl border border-[#e4ddfb] bg-[#f8f9fc] p-4 sm:flex-row sm:items-center sm:justify-between">
      <div className="flex items-start gap-3">
        <span className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-[#eee8ff] text-[#5126c7]">
          <Gift size={18} weight="duotone" />
        </span>
        <div>
          <h3 className="text-sm font-semibold text-[#211a35]">Refer &amp; earn cash</h3>
          <p className="text-sm text-[#5b5472]">Know another cleaning business that could use Selestial? Join Selestial Partners with this account and earn a cash commission when they subscribe.</p>
        </div>
      </div>
      <a href={REFER_EARN_HREF} className="inline-flex shrink-0 items-center justify-center rounded-lg bg-[#6838ef] px-3.5 py-2 text-sm font-medium text-white hover:bg-[#5126c7]">
        Get my link
      </a>
    </section>
  );
}
