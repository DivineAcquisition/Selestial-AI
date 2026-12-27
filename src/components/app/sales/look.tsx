/**
 * What the Sales pages share: a customer's mark, the ticket a priced or booked job is drawn on, and how far along something
 * is as a row of named parts. (docs/sales/02-pages.md)
 */
import type { CSSProperties, ReactNode } from "react";

import { Avatar, steadyIndex } from "@/components/app/cleaners/bits";
import { initialsOf } from "@/components/app/clients/bits";
import { Check } from "@/components/icons";
import { cn } from "@/lib/utils";

/** A business is a square and a home a circle, so one is never mistaken for the other. */
const SQUARE = [
  "bg-[linear-gradient(145deg,#a78bff,#6838ef)]",
  "bg-[linear-gradient(145deg,#4fc3a0,#137a5e)]",
  "bg-[linear-gradient(145deg,#6eb0fb,#2465bf)]",
  "bg-[linear-gradient(145deg,#e88bbd,#a93d78)]",
  "bg-[linear-gradient(145deg,#eeb04a,#a8640c)]",
];
const SQUARE_SIZE = { sm: "size-9 rounded-xl text-xs", md: "size-11 rounded-[.85rem] text-sm", lg: "size-14 rounded-2xl text-base" } as const;
export function Mark({ name, segment, size = "md", className }: { name: string; segment?: string | null; size?: "sm" | "md" | "lg"; className?: string }) {
  if (segment === "commercial" || segment === "office" || segment === "str")
    return (
      <span aria-hidden className={cn("grid shrink-0 place-items-center font-semibold tracking-wide text-white", SQUARE_SIZE[size], SQUARE[steadyIndex(name, SQUARE.length)], className)}>
        {initialsOf(name)}
      </span>
    );
  return <Avatar name={name} initials={initialsOf(name)} size={size} className={className} />;
}

/** Two half circles cut where the ticket folds, so whatever is behind it shows through. */
const cut = (edge: "0" | "100%"): CSSProperties => {
  const mask = `radial-gradient(circle .7rem at 0 ${edge}, #0000 96%, #000) 0 0 / 51% 100% no-repeat, radial-gradient(circle .7rem at 100% ${edge}, #0000 96%, #000) 100% 0 / 51% 100% no-repeat`;
  return { mask, WebkitMask: mask };
};
const PAINT = {
  card: "bg-card text-strong",
  violet: "bg-[linear-gradient(170deg,#7a50f5,#4a20c8)] text-white",
  green: "bg-[linear-gradient(170deg,#1c9f79,#0c6e52)] text-white",
  blue: "bg-[linear-gradient(170deg,#3b82e6,#1d56b0)] text-white",
} as const;
export type TicketPaint = keyof typeof PAINT;

export function Ticket({ top, children, paint = "card", className }: { top: ReactNode; children: ReactNode; paint?: TicketPaint; className?: string }) {
  return (
    <div className={cn("flex min-w-0 flex-col [filter:drop-shadow(0_0_.6px_rgb(60_35_140/.38))_drop-shadow(0_14px_16px_rgb(43_24_102/.11))] dark:[filter:drop-shadow(0_0_.6px_rgb(190_175_255/.5))]", className)}>
      <div className={cn("flex-1 rounded-t-[1.5rem] p-5", PAINT[paint])} style={cut("100%")}>
        {top}
      </div>
      <div className={cn("-mt-px rounded-b-[1.5rem]", PAINT[paint], paint !== "card" && "bg-none", paint === "violet" && "bg-[#4a20c8]", paint === "green" && "bg-[#0c6e52]", paint === "blue" && "bg-[#1d56b0]")} style={cut("0")}>
        <div aria-hidden className={cn("mx-5 border-t-2 border-dashed", paint === "card" ? "border-line-strong/70" : "border-white/35")} />
        <div className="p-5 pt-4">{children}</div>
      </div>
    </div>
  );
}

/** How far along something is, as named parts: what is done, what is next, what is still to come. */
export function Parts({ parts, done, current, label, className, onViolet }: { parts: readonly string[]; /** How many are done, or which. */ done: number | readonly boolean[]; /** The one being worked on. */ current?: number; label: string; className?: string; onViolet?: boolean }) {
  const isDone = (index: number) => (typeof done === "number" ? index < done : Boolean(done[index]));
  return (
    <ol aria-label={label} className={cn("flex gap-1.5", className)}>
      {parts.map((part, index) => {
        const finished = isDone(index);
        const now = index === current;
        return (
          <li key={part} className="min-w-0 flex-1">
            <span aria-hidden className={cn("block h-2.5 rounded-full", onViolet ? (finished ? "bg-white" : now ? "bg-[linear-gradient(90deg,#fff_55%,rgb(255_255_255/.3)_55%)]" : "bg-white/24") : finished ? "bg-brand-500" : "bg-brand-500/14")} />
            <span className={cn("mt-1.5 flex items-center gap-1 truncate text-xs", onViolet ? (finished || now ? "font-semibold text-white" : "text-white/75") : finished || now ? "font-semibold text-strong" : "text-muted-foreground")}>
              {part}
              <span className="sr-only">{finished ? ", done" : now ? ", now" : ", still to do"}</span>
              {finished && !onViolet ? <Check aria-hidden className="size-3 text-success-foreground" /> : null}
            </span>
          </li>
        );
      })}
    </ol>
  );
}
