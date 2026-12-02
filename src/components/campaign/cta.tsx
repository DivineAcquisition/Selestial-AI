"use client";

import { BOOKING_ANCHOR, CTA } from "@/lib/campaign/ai-team";
import { trackCampaign } from "@/lib/campaign/analytics";
import { cn } from "@/lib/utils";

const focus = "outline-none focus-visible:ring-2 focus-visible:ring-[#6838ef]/60 focus-visible:ring-offset-2";

const STYLES = {
  primary: "inline-flex h-12 items-center justify-center gap-2 rounded-[10px] bg-[#6838ef] px-6 text-[15px] font-semibold text-white shadow-[0_12px_30px_-14px_rgba(104,56,239,0.9)] transition-colors hover:bg-[#5126c7]",
  compact: "inline-flex h-10 items-center justify-center rounded-xl bg-[#6838ef] px-4 text-sm font-semibold text-white transition-colors hover:bg-[#5126c7]",
  inverse: "inline-flex h-12 items-center justify-center gap-2 rounded-[10px] bg-white px-6 text-[15px] font-semibold text-[#5126c7] shadow-[0_10px_30px_-12px_rgba(0,0,0,0.45)] transition-colors hover:bg-[#f3efff]",
} as const;

/**
 * Moves the visitor to the booking section on this page: no navigation, no new history entry, no address change.
 * Focus goes to the calendar's heading so keyboard and screen-reader users land where the page scrolled.
 */
export function scrollToBooking() {
  const target = document.getElementById(BOOKING_ANCHOR);
  if (!target) return;
  const still = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  target.scrollIntoView({ behavior: still ? "auto" : "smooth", block: "start" });
  const heading = document.getElementById(`${BOOKING_ANCHOR}-calendar-title`);
  heading?.focus({ preventScroll: true });
}

/**
 * Every booking button on /ai-team: the same words, the same destination (the embedded calendar). The href keeps
 * it working without JavaScript; with it, the click scrolls instead of changing the address.
 */
export function BookingCta({ position, variant = "primary", className, onDone }: { position: string; variant?: keyof typeof STYLES; className?: string; onDone?: () => void }) {
  return (
    <a
      href={`#${BOOKING_ANCHOR}`}
      data-cta-position={position}
      onClick={(event) => {
        event.preventDefault();
        trackCampaign("ai_team_cta_clicked", { position });
        scrollToBooking();
        onDone?.();
      }}
      className={cn(STYLES[variant], focus, className)}
    >
      {CTA.label}
      {variant !== "compact" ? (
        <svg aria-hidden viewBox="0 0 16 16" className="size-4" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
          <path d="M8 3v10M3.5 8.5 8 13l4.5-4.5" />
        </svg>
      ) : null}
    </a>
  );
}
