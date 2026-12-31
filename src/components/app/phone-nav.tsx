"use client";

/**
 * The phone's navigation (docs/foundation/01-navigation.md): four everyday pages one tap away at the bottom of every page,
 * and More, which opens everywhere else (phone-menu.tsx) over the page. It takes the sidebar's place below 1024px, and
 * reads the same definition (src/lib/app/navigation.ts). Its height is --app-nav-bar (globals.css): a page's own bar stands on it.
 */
import Link from "next/link";
import { usePathname } from "next/navigation";
import type { ReactNode } from "react";

import { ITEM_ICON } from "@/components/app/sidebar-parts";
import { Menu } from "@/components/icons";
import { Sheet, SheetPopup, SheetTitle, SheetTrigger } from "@/components/ui/sheet";
import { PHONE_BAR, PERSISTENT_ITEMS } from "@/lib/app/navigation";
import { activeFor, hrefFor, phoneBarActive, placeOf } from "@/lib/app/navigation-helpers";
import { cn } from "@/lib/utils";

const ITEMS = PHONE_BAR.map((id) => PERSISTENT_ITEMS.find((item) => item.id === id)!);

const cell = "relative grid min-w-0 content-center justify-items-center gap-0.5 rounded-xl text-2xs font-semibold focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-brand-500";
const mark = "relative grid h-7 w-12 place-items-center rounded-full transition-colors motion-reduce:transition-none";

/** Where the person is, in the phone's header: the page's own name, or the company's where no page is named. */
export function PhonePlace({ company }: { company: string }) {
  const place = placeOf(usePathname()) ?? company;
  return (
    <span data-phone-place title={place} className="min-w-0 truncate text-base font-semibold text-strong lg:hidden">
      {place}
    </span>
  );
}

export function PhoneNav({ decisionCount = 0, open, onOpenChange, children }: { decisionCount?: number; open: boolean; onOpenChange: (open: boolean) => void; /** What More holds (the sidebar, given a way to close). */ children: ReactNode }) {
  const at = phoneBarActive(activeFor(usePathname()));
  const lit = open ? "more" : at;
  return (
    // Not a full modal: the bar stays usable under the open menu, so another page is still one tap away.
    <Sheet open={open} onOpenChange={(next) => onOpenChange(next)} modal="trap-focus">
      <nav aria-label="Everyday pages" data-phone-nav data-rec="sidebar" className={cn("fixed inset-x-0 bottom-0 h-(--app-nav-bar) border-t border-border bg-background/95 backdrop-blur-xl lg:hidden", open ? "z-popover" : "z-floating")}>
        <div className="mx-auto grid h-16 max-w-lg grid-cols-5 gap-0.5 px-1 py-1">
          {ITEMS.map((item) => {
            const Icon = ITEM_ICON[item.id];
            const waiting = item.id === "approvals" ? decisionCount : 0;
            const on = lit === item.id;
            return (
              <Link key={item.id} href={hrefFor(item)!} onClick={() => onOpenChange(false)} aria-current={at === item.id ? "page" : undefined} aria-label={waiting ? `${item.label}, ${waiting} waiting` : undefined} className={cn(cell, on ? "text-state-selected-ink" : "text-muted-foreground")}>
                <span className={cn(mark, on && "bg-brand-soft")}>
                  <Icon className="size-5" aria-hidden />
                  {waiting ? (
                    <span aria-hidden className="absolute -top-0.5 right-0 grid h-4.5 min-w-4.5 place-items-center rounded-full bg-brand-500 px-1 text-2xs leading-none font-semibold text-white tabular-nums ring-2 ring-(--background)">
                      {waiting > 99 ? "99+" : waiting}
                    </span>
                  ) : null}
                </span>
                <span className="max-w-full truncate">{item.label}</span>
              </Link>
            );
          })}
          <SheetTrigger className={cn(cell, lit === "more" ? "text-state-selected-ink" : "text-muted-foreground")}>
            <span className={cn(mark, lit === "more" && "bg-brand-soft")}>
              <Menu className="size-5" aria-hidden />
            </span>
            More
          </SheetTrigger>
        </div>
      </nav>
      <SheetPopup side="bottom" showCloseButton={false} className="mx-auto max-w-xl rounded-t-[1.75rem] bg-background pb-(--app-nav-bar) lg:hidden">
        <SheetTitle className="sr-only">Menu</SheetTitle>
        {open ? children : null}
      </SheetPopup>
    </Sheet>
  );
}
