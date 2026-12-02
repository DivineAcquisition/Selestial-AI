"use client";

import { useEffect, useState } from "react";

import { BOOKING_ANCHOR } from "@/lib/campaign/ai-team";

import { BookingCta } from "./cta";

/**
 * Phones only: a discreet way back to the calendar once the hero has scrolled away. Hidden whenever the hero, the
 * booking section, the final call to action or the cookie notice is on screen, so it never covers the calendar's
 * controls. Sits above the bottom safe-area inset.
 */
export function CampaignStickyCta() {
  const [clear, setClear] = useState(false);
  const [consentOpen, setConsentOpen] = useState(false);
  const show = clear && !consentOpen;
  useEffect(() => {
    const check = () => setConsentOpen(document.querySelector('[aria-label="Cookie notice"], [aria-label="Cookie choices"]') !== null);
    check();
    const mutations = new MutationObserver(check);
    mutations.observe(document.body, { childList: true, subtree: true });
    return () => mutations.disconnect();
  }, []);
  useEffect(() => {
    const watched = ["hero", BOOKING_ANCHOR, "final"].map((id) => document.getElementById(id)).filter((el): el is HTMLElement => el !== null);
    const visible = new Set<string>();
    const observer = new IntersectionObserver((entries) => {
      for (const entry of entries) {
        if (entry.isIntersecting) visible.add(entry.target.id);
        else visible.delete(entry.target.id);
      }
      setClear(visible.size === 0);
    });
    watched.forEach((el) => observer.observe(el));
    return () => observer.disconnect();
  }, []);
  return (
    <div aria-hidden={!show} inert={!show} className={`fixed inset-x-0 bottom-0 z-40 border-t border-border bg-white/95 px-4 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] backdrop-blur transition-transform duration-200 motion-reduce:transition-none md:hidden ${show ? "translate-y-0" : "translate-y-full"}`}>
      <BookingCta position="sticky" className="h-11 w-full text-sm" />
    </div>
  );
}
