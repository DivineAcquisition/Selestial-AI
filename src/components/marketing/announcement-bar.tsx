"use client";

/**
 * The thin strip above the header. One message, one link, and a close button that is remembered in this browser.
 * A visitor who closed it never sees it flash back: the inline script hides it before the first paint, and the
 * component's first state reads the same storage, so React and the page agree.
 */
import { useState } from "react";

import { ArrowRight, X } from "@/components/icons";
import { InlineScript } from "@/components/marketing/inline-script";
import { ANNOUNCEMENT } from "@/lib/marketing/content";
import { cn } from "@/lib/utils";

const KEY = "selestial.announcement.dismissed";
const ELEMENT_ID = "site-announcement";

function readDismissed(): boolean {
  if (typeof window === "undefined") return false;
  try {
    return window.localStorage.getItem(KEY) === ANNOUNCEMENT.id;
  } catch {
    return false;
  }
}

const focusRing = "outline-none focus-visible:ring-2 focus-visible:ring-[#6838ef]/60";

export function AnnouncementBar() {
  const [dismissed, setDismissed] = useState(readDismissed);

  const dismiss = () => {
    setDismissed(true);
    try {
      window.localStorage.setItem(KEY, ANNOUNCEMENT.id);
    } catch {
      // Storage can be unavailable (private modes); the strip still closes for this visit.
    }
  };

  return (
    <>
      <aside id={ELEMENT_ID} aria-label="Announcement" hidden={dismissed} suppressHydrationWarning className="relative border-b border-border bg-card">
        <div className="mx-auto flex min-h-10 max-w-[1200px] items-center gap-3 py-2 pr-11 pl-4 sm:pl-5">
          <p className="flex min-w-0 flex-1 flex-wrap items-center justify-center gap-x-2.5 gap-y-1 text-center text-[13px] text-strong">
            <span className="rounded-full bg-[#6838ef] px-2 py-px text-[10px] font-semibold tracking-[0.08em] text-white uppercase">{ANNOUNCEMENT.label}</span>
            <span className="hidden sm:inline">{ANNOUNCEMENT.text}</span>
            <span className="sm:hidden">{ANNOUNCEMENT.short}</span>
            <a href={ANNOUNCEMENT.link.href} data-cta-position="announcement" className={cn("inline-flex items-center gap-1 rounded font-medium text-[#5126c7] underline-offset-4 hover:underline", focusRing)}>
              {ANNOUNCEMENT.link.label}
              <ArrowRight className="size-3.5" aria-hidden />
            </a>
          </p>
          <button type="button" onClick={dismiss} aria-label={ANNOUNCEMENT.dismiss} className={cn("absolute top-1/2 right-2 grid size-8 -translate-y-1/2 place-items-center rounded-lg text-muted-foreground transition-colors hover:bg-muted hover:text-strong", focusRing)}>
            <X className="size-4" aria-hidden />
          </button>
        </div>
      </aside>
      <InlineScript html={`try{if(localStorage.getItem(${JSON.stringify(KEY)})===${JSON.stringify(ANNOUNCEMENT.id)})document.getElementById(${JSON.stringify(ELEMENT_ID)}).hidden=true}catch(e){}`} />
    </>
  );
}
