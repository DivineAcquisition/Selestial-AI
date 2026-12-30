"use client";

/** What the pay pages are drawn with: a pay slip, a calendar leaf, a line on a paper, faces, and how far along a run is. */
import type { ReactNode } from "react";

import { FIGURE, PAPER, TEAR } from "@/components/app/white-glass";
import type { LucideIcon } from "@/components/icons";
import { cn } from "@/lib/utils";

import { PayFace } from "../pay-shared";

/** Whole dollars where the exact amount is written beside it or on the next page; cents whenever there are any. */
export const brief = (cents: number) => `${cents < 0 ? "−" : ""}$${(Math.abs(cents) / 100).toLocaleString("en-US", { minimumFractionDigits: cents % 100 ? 2 : 0, maximumFractionDigits: 2 })}`;
export const people = (n: number) => `${n} ${n === 1 ? "person" : "people"}`;
export const first = (name: string) => name.trim().split(/\s+/)[0];

export function Faces({ names, most = 4, size = "sm" }: { names: readonly string[]; most?: number; size?: "sm" | "md" }) {
  const shown = names.slice(0, most), more = names.length - shown.length;
  return (
    <span aria-hidden className="flex shrink-0 items-center">
      {shown.map((name, i) => <PayFace key={`${name}${i}`} name={name} size={size} className={cn("ring-2 ring-white dark:ring-[#1d1a2a]", i > 0 && "-ml-2.5")} />)}
      {more > 0 ? <span className="ml-1.5 text-xs font-semibold text-muted-foreground">+{more}</span> : null}
    </span>
  );
}

/** One line of a paper: what, a word about it, and the amount or fact at its end. */
export function Fact({ icon: Icon, picture, label, note, children, strong, className }: { icon?: LucideIcon; picture?: ReactNode; label: ReactNode; note?: ReactNode; children: ReactNode; strong?: boolean; className?: string }) {
  return (
    <div className={cn("flex min-h-12 items-center gap-3 border-t border-[#ece9f5] py-2 first:border-t-0 dark:border-white/10", className)}>
      {picture ?? (Icon ? <Icon aria-hidden className="size-5 shrink-0 text-brand-300" /> : null)}
      <dt className="min-w-0 flex-1 text-[0.95rem] leading-snug font-medium text-strong">
        {label}
        {note ? <span className="block text-[13px] font-normal text-muted-foreground">{note}</span> : null}
      </dt>
      <dd className={cn("shrink-0 text-right text-[0.95rem] tabular-nums", strong ? "font-semibold text-strong" : "text-muted-foreground")}>{children}</dd>
    </div>
  );
}

/** A small paper lying in a box: whose pay it is, how much, and where it goes. Everything on it is also said in words beside it. */
export function Slip({ over, amount, rows, foot, footIcon: Foot, bad, tilt = 0 }: { over: string; amount: string; rows?: readonly { label: string; value: string; bad?: boolean }[]; foot: string; footIcon?: LucideIcon; bad?: boolean; tilt?: number }) {
  return (
    <span aria-hidden className={cn(PAPER, "flex h-52 w-46 flex-col overflow-hidden rounded-xl text-left")} style={{ transform: tilt ? `rotate(${tilt}deg)` : undefined }}>
      <span className="flex min-h-0 flex-1 flex-col px-4 pt-3.5">
        <span className="truncate text-[13px] text-muted-foreground">{over}</span>
        <span className={cn(FIGURE, "mt-1.5 text-[1.75rem]")}>{amount}</span>
        <span className="mt-2.5 grid gap-1">
          {rows?.slice(0, 3).map((r) => (
            <span key={r.label} className="flex justify-between gap-2 text-xs">
              <span className="truncate text-muted-foreground">{r.label}</span>
              <span className={cn("shrink-0 font-semibold tabular-nums", r.bad ? "text-destructive-foreground" : "text-strong")}>{r.value}</span>
            </span>
          ))}
        </span>
      </span>
      <span className={cn(TEAR, "flex items-center gap-1.5 px-4 py-2 text-[13px]", bad ? "border-destructive/40 text-destructive-foreground" : "text-muted-foreground")}>
        {Foot ? <Foot className="size-4 shrink-0" aria-hidden /> : null}
        <span className="truncate">{foot}</span>
      </span>
    </span>
  );
}

const STEPS = ["Check", "Approve", "Bank", "Paid"] as const;
/** Paid by the Owner's own hand, no bank here has the money: they pay, and then it is paid. */
const BY_HAND = ["Check", "Approve", "You pay", "Paid"] as const;
/** Where this pay is on its way: checked, approved, with the bank, paid. */
export function StepLine({ at, done: over, byHand, className }: { at: 0 | 1 | 2 | 3; /** The Owner pays these people, not a bank transfer. */ byHand?: boolean; /** The last step is finished too. */ done?: boolean; className?: string }) {
  return (
    <ol aria-label="Where this pay is" className={cn("grid w-full max-w-sm grid-cols-4", className)}>
      {(byHand ? BY_HAND : STEPS).map((step, i) => {
        const done = i < at || (i === at && over), now = i === at && !over;
        return (
          <li key={step} aria-current={now ? "step" : undefined} className="relative grid justify-items-center gap-1.5 text-center">
            {i > 0 ? <span aria-hidden className={cn("absolute top-[9px] right-1/2 h-0 w-full border-t-[3px]", i <= at ? "border-solid border-brand-500 dark:border-brand-400" : "border-dotted border-[#b79ff9] dark:border-brand-400/50")} /> : null}
            <span aria-hidden className={cn("relative z-10 grid size-5 place-items-center rounded-full", done ? "bg-brand-500 text-white" : now ? "border-[4.5px] border-brand-500 bg-background" : "scale-60 bg-[#d9cdfb] dark:bg-[#4a3d78]")}>
              {done ? <svg viewBox="0 0 12 12" className="size-3" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><path d="M2.5 6.3 5 8.7l4.5-5" /></svg> : null}
            </span>
            <span className={cn("text-xs leading-none", now ? "font-semibold text-strong" : "text-muted-foreground")}>{step}{done ? <span className="sr-only">, done</span> : null}</span>
          </li>
        );
      })}
    </ol>
  );
}

/** The time a job took against the time it was planned for, on one scale. */
export function TimeBars({ planned, worked, say }: { planned: number; worked: number; say: (minutes: number) => string }) {
  const most = Math.max(planned, worked, 1), over = worked > planned;
  const bar = "block h-5 rounded-full";
  return (
    <div className="grid gap-3">
      {[{ label: "Planned", minutes: planned }, { label: "Worked", minutes: worked }].map((row, i) => (
        <div key={row.label}>
          <p className="mb-1.5 flex justify-between text-sm"><span className="text-muted-foreground">{row.label}</span><span className="font-semibold text-strong tabular-nums">{say(row.minutes)}</span></p>
          {i === 0 || !over ? (
            <span aria-hidden className={cn(bar, i ? "bg-[#a98cfb]" : "bg-[#ddd3fb] dark:bg-brand-500/30")} style={{ width: `${(row.minutes / most) * 100}%` }} />
          ) : (
            <span aria-hidden className="flex gap-0.5"><span className={cn(bar, "rounded-r-none bg-[#b79ff9]")} style={{ width: `${(planned / most) * 100}%` }} /><span className={cn(bar, "flex-1 rounded-l-none bg-brand-500")} /></span>
          )}
        </div>
      ))}
    </div>
  );
}
