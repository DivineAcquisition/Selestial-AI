"use client";

import type { SyntheticEvent } from "react";

import { buttonVariants } from "@/components/ui/button-variants";
import { trackRecruiter } from "@/lib/recruiter-offer/analytics";
import { CAMPAIGN_PARAMS, CTA_LABELS, RECRUITER_CTA } from "@/lib/recruiter-offer/content";
import { cn } from "@/lib/utils";

/** The visitor's supported campaign parameters, carried to the next step. Nothing else from the address. */
function withCampaign(href: string): string {
  if (typeof window === "undefined") return href;
  const here = new URLSearchParams(window.location.search);
  const [base, hash] = href.split("#");
  const url = new URL(base, window.location.origin);
  for (const key of CAMPAIGN_PARAMS) {
    const value = here.get(key);
    if (value && !url.searchParams.has(key)) url.searchParams.set(key, value.slice(0, 120));
  }
  const out = url.origin === window.location.origin && base.startsWith("/") ? `${url.pathname}${url.search}` : url.toString();
  return hash ? `${out}#${hash}` : out;
}

const focus = "outline-none focus-visible:ring-2 focus-visible:ring-[#6838ef]/60 focus-visible:ring-offset-2";

const STYLES = {
  // The design system's gradient button; the label never wraps (whitespace-nowrap in buttonVariants).
  primary: cn(buttonVariants({ variant: "gradient", size: "xl" }), "h-12 rounded-[10px] px-6 text-[15px] font-semibold sm:h-12 sm:text-[15px]"),
  secondary:
    "inline-flex h-12 items-center justify-center rounded-[10px] border border-border bg-white px-6 text-[15px] font-semibold text-strong transition-colors hover:bg-[#f8f9fc]",
  compact: cn(buttonVariants({ variant: "gradient", size: "default" }), "h-10 rounded-xl px-4 text-sm font-semibold sm:h-10 sm:text-sm"),
  link: "inline-flex min-h-11 items-center justify-center rounded-md text-sm font-medium text-[#5126c7] underline-offset-4 hover:underline",
  inverse:
    "inline-flex h-12 items-center gap-2 justify-center rounded-[10px] bg-white px-6 text-[15px] font-semibold text-[#5126c7] shadow-[0_10px_30px_-12px_rgba(0,0,0,0.45)] transition-colors hover:bg-[#f3efff]",
} as const;

/**
 * Every primary action on the page. The destination and wording come from RECRUITER_CTA (one place): in
 * "inquiry" mode it opens the booking page and says "Request", never "Get"; there is no purchase label
 * while checkout is closed. `href` is resolved on the server to the host that serves it.
 */
/** Adds the campaign parameters just before the link is followed, opened in a new tab or copied. */
const carryCampaign = (href: string) => (event: SyntheticEvent<HTMLAnchorElement>) => {
  event.currentTarget.href = withCampaign(href);
};

export function RecruiterCta({ href, position, variant = "primary", className, onNavigate, label }: { href: string; position: string; variant?: keyof typeof STYLES; className?: string; onNavigate?: () => void; /** Wording that isn't the mode's, for a button whose destination is fixed (the hero's "Book a call"). */ label?: string }) {
  const labels = CTA_LABELS[RECRUITER_CTA.mode];
  const carry = carryCampaign(href);
  return (
    <a
      href={href}
      onPointerDown={carry}
      onFocus={carry}
      onContextMenu={carry}
      data-cta-position={position}
      data-cta-mode={RECRUITER_CTA.mode}
      onClick={(event) => {
        carry(event);
        trackRecruiter("recruiter_cta_selected", { position, mode: RECRUITER_CTA.mode });
        onNavigate?.();
      }}
      className={cn(STYLES[variant], focus, className)}
    >
      {label ?? (variant === "compact" ? labels.compact : labels.primary)}
      {(variant === "primary" || variant === "inverse") && RECRUITER_CTA.mode === "checkout" ? (
        <svg aria-hidden viewBox="0 0 16 16" className="size-4" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
          <path d="M3 8h10M9 4l4 4-4 4" />
        </svg>
      ) : null}
    </a>
  );
}
