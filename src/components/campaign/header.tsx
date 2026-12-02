"use client";

import { useEffect, useState } from "react";

import { Logo } from "@/components/brand/logo";
import { cn } from "@/lib/utils";

import { BookingCta } from "./cta";

/** The compact header: the logo and the one action. No site navigation, so nothing competes with booking. */
export function CampaignHeader() {
  const [scrolled, setScrolled] = useState(false);
  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 8);
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, []);
  return (
    <header className="sticky top-0 z-50 px-3 pt-3 sm:px-5 sm:pt-4">
      <div className={cn("mx-auto max-w-[1240px] rounded-2xl border transition-[background-color,border-color,box-shadow] duration-300 motion-reduce:transition-none", scrolled ? "border-border bg-white/90 shadow-[0_18px_50px_-30px_rgba(81,38,199,0.35)] backdrop-blur-xl" : "border-transparent")}>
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
