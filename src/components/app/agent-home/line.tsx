"use client";

/**
 * Where an agent's work is, as a line of circles, and the small presses under it. Every agent's Home is made of these
 * (./frame.tsx); Recruiter's pages use them too.
 */
import Link from "next/link";

import { FOCUS, PRESS, Who } from "@/components/app/agreements/look";
import type { LucideIcon } from "@/components/icons";
import { cn } from "@/lib/utils";

/** A few people, their marks overlapping. Decoration: whoever they are is said beside it. */
export function Faces({ names, max = 3, className }: { names: readonly string[]; max?: number; className?: string }) {
  if (!names.length) return null;
  return (
    <span aria-hidden className="flex shrink-0 justify-center">
      {names.slice(0, max).map((name, index) => (
        <Who key={`${name}${index}`} name={name} className={cn("ring-2 ring-white dark:ring-disc", index > 0 && "-ml-2", className)} />
      ))}
    </span>
  );
}

export type Stop = {
  key: string;
  name: string;
  /** Null: still counting. */
  count: number | null;
  /** Not finished counting: at least this many. */
  atLeast?: boolean;
  detail: string;
  /** Someone here waits for the person looking. */
  yours?: boolean;
  /** A few of them, as faces. */
  names?: readonly string[];
  href: string;
};

const ACROSS: Record<number, string> = { 3: "@2xl/main:grid-cols-3", 4: "@2xl/main:grid-cols-4", 5: "@2xl/main:grid-cols-5" };

/** Where everything is, left to right on a computer and top to bottom on a phone. A stop that waits for you is outlined. */
export function StopLine({ stops, label, joined = true }: { stops: readonly Stop[]; label: string; /** One stop leads to the next. Off for ways that stand side by side. */ joined?: boolean }) {
  const faces = stops.some((stop) => stop.names?.length);
  return (
    <ol aria-label={label} className={cn("grid", ACROSS[stops.length])}>
      {stops.map((stop, index) => (
        <li key={stop.key} className="relative min-w-0">
          {joined && index > 0 ? (
            <span aria-hidden className={cn("absolute -top-2.5 left-6.5 h-5 w-[3px] @2xl/main:top-[2.4rem] @2xl/main:right-[calc(50%+2.5rem)] @2xl/main:left-[calc(-50%+2.5rem)] @2xl/main:h-[3px] @2xl/main:w-auto", index < stops.length - 1 ? "bg-brand-500" : "bg-brand-500/20")} />
          ) : null}
          <Link
            href={stop.href}
            className={cn("relative flex min-w-0 items-center gap-3.5 rounded-2xl py-2.5 @2xl/main:flex-col @2xl/main:gap-0 @2xl/main:px-1 @2xl/main:py-0 @2xl/main:text-center", FOCUS)}
          >
            <span
              className={cn(
                "grid size-14 shrink-0 place-items-center rounded-full bg-white text-[1.35rem] leading-none font-semibold tracking-[-0.04em] tabular-nums @2xl/main:size-20 @2xl/main:text-[1.75rem] dark:bg-disc",
                stop.yours ? "text-brand-300 shadow-[0_0_0_2px_var(--color-brand-500)] dark:shadow-[0_0_0_2px_var(--color-brand-400)]" : "text-strong shadow-[0_0_0_1px_rgb(33_26_53/.1),0_10px_20px_-16px_rgb(33_26_53/.5)] dark:shadow-[0_0_0_1px_rgb(255_255_255/.14)]",
                stop.count !== null && stop.count > 999 && "text-lg @2xl/main:text-xl",
              )}
            >
              {stop.count === null ? "…" : `${stop.count.toLocaleString("en-US")}${stop.atLeast ? "+" : ""}`}
            </span>
            <span className="min-w-0 flex-1 @2xl/main:mt-3.5 @2xl/main:flex-none">
              <span className="block text-lg leading-tight font-semibold tracking-[-0.03em] text-strong @2xl/main:text-base">{stop.name}</span>
              <span className={cn("mt-0.5 block text-sm leading-snug", stop.yours ? "font-medium text-brand-300" : "text-muted-foreground")}>{stop.detail}</span>
            </span>
            {faces ? (
              <span className="min-h-9 @2xl/main:mt-3.5">
                <Faces names={stop.names ?? []} max={3} className="@max-2xl/main:[&:nth-child(3)]:hidden" />
              </span>
            ) : null}
          </Link>
        </li>
      ))}
    </ol>
  );
}

/** A way in to something else: a picture and its name. */
export function Door({ icon: Icon, title, detail, href }: { icon: LucideIcon; title: string; detail?: string; href: string }) {
  return (
    <Link href={href} className={cn("flex min-h-18 min-w-0 flex-col items-center justify-center gap-1.5 rounded-2xl px-2 py-3 text-center", PRESS)}>
      <Icon className="size-5 text-brand-300" aria-hidden />
      <span className="max-w-full text-sm leading-tight font-semibold tracking-[-0.015em] text-strong">{title}</span>
      {detail ? <span className="max-w-full text-xs leading-tight text-muted-foreground">{detail}</span> : null}
    </Link>
  );
}
