"use client";

/** Everything about one building, one press each. Each part has its own address (`?part=`), so it can be shared and Back works. */
import Link from "next/link";

import { PRESS } from "@/components/app/agreements/look";
import { CalendarIcon, FileText, IdCardIcon, KeyIcon, ListChecks, ShieldIcon, UserCheckIcon, Users, type LucideIcon } from "@/components/icons";
import { propertyPath } from "@/lib/app/clients";
import { cn } from "@/lib/utils";

/** `history` is a page with no door of its own: it opens from Details. */
export const PARTS = ["shifts", "crew", "work", "access", "checks", "contract", "client", "details", "history"] as const;
export type Part = (typeof PARTS)[number];
export const isPart = (value: string | null): value is Part => PARTS.includes(value as Part);

export type Place = { customerId: string; propertyId: string };
export const partHref = (place: Place, part?: Part, more = "") => `${propertyPath(place.customerId, place.propertyId)}${part ? `?part=${part}${more}` : ""}`;
/** Where one shift is filled: who could take it, and what has happened so far. */
export const fillHref = (place: Place, jobId: string) => partHref(place, "shifts", `&shift=${jobId}`);

const DOORS: { id: Part; label: string; icon: LucideIcon }[] = [
  { id: "shifts", label: "Shifts", icon: CalendarIcon },
  { id: "crew", label: "Crew", icon: Users },
  { id: "work", label: "Tasks", icon: ListChecks },
  { id: "access", label: "Getting in", icon: KeyIcon },
  { id: "checks", label: "Checks", icon: ShieldIcon },
  { id: "contract", label: "Contract", icon: FileText },
  { id: "client", label: "People", icon: UserCheckIcon },
  { id: "details", label: "Details", icon: IdCardIcon },
];

export function Doors({ place, at, waiting = {}, narrow, className }: { place: Place; at?: Part; /** What needs a person behind each door. */ waiting?: Partial<Record<Part, number>>; /** In the panel beside the list: two rows of four. */ narrow?: boolean; className?: string }) {
  return (
    <nav aria-label="About this building" className={cn("grid grid-cols-4 gap-2", !narrow && "@2xl/main:grid-cols-8", className)}>
      {DOORS.map(({ id, label, icon: Icon }) => {
        const on = at === id;
        const count = waiting[id] ?? 0;
        return (
          <Link key={id} href={partHref(place, id)} aria-current={on ? "page" : undefined} className={cn("relative flex min-h-15 min-w-0 flex-col items-center justify-center gap-1 rounded-2xl px-1 py-2 text-center text-[0.8rem] leading-tight font-semibold tracking-[-0.01em] text-strong", PRESS, on && "bg-[#ebe3ff] text-[#4a20c8] hover:bg-[#ebe3ff] dark:bg-brand-500/30 dark:text-brand-200 dark:hover:bg-brand-500/30")}>
            <Icon className="size-5 text-brand-300" aria-hidden />
            {label}
            {count ? (
              <span className="absolute top-1.5 right-1.5 grid h-4.5 min-w-4.5 place-items-center rounded-full bg-brand-500 px-1 text-[0.7rem] leading-none font-bold text-white">
                {count}
                <span className="sr-only"> to do</span>
              </span>
            ) : null}
          </Link>
        );
      })}
    </nav>
  );
}
