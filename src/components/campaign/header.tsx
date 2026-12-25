"use client";

import { Logo } from "@/components/brand/logo";

import { BookingCta } from "./cta";

/** The compact header: the logo and the one action. No site navigation, so nothing competes with booking. */
export function CampaignHeader() {
  return (
    <header className="sticky top-0 z-50 px-3 pt-3 sm:px-5 sm:pt-4">
      <div className="glass-float mx-auto max-w-[1240px] rounded-2xl">
        <div className="flex h-14 items-center justify-between gap-3 pr-2 pl-4 sm:pl-5">
          <a href="#content" aria-label="Selestial, top of page" className="flex shrink-0 items-center rounded-md outline-none focus-visible:ring-2 focus-visible:ring-[#6838ef]/60">
            <Logo />
          </a>
          <BookingCta position="header" variant="compact" />
        </div>
      </div>
    </header>
  );
}
