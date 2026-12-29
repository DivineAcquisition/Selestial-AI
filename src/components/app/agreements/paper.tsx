"use client";

/**
 * The agreement as the sheet of paper it is. Small on the front page and in history, full size on its own page. What is on it
 * comes from the record: the price, the terms, and a signature only where one was recorded.
 */
import type { ReactNode } from "react";

import { FIGURE } from "@/components/app/glass";
import { PenIcon, X, type LucideIcon } from "@/components/icons";
import { callName } from "@/lib/app/agreement-words";
import { cn } from "@/lib/utils";

/** "signed": it was recorded. "next": the pen is with them. "lost": it never reached them. "open": not yet. */
export type Signing = { name: string; state: "signed" | "next" | "lost" | "open"; note?: string };

/** The one hand a recorded signature is shown in. Loaded once, wherever a paper is. */
export function SignatureHand() {
  return (
    <style href="agreement-signature-hand" precedence="low">
      {`@font-face{font-family:"Signature Hand";src:url("/fonts/caveat.woff2") format("woff2");font-weight:400 700;font-display:swap}`}
    </style>
  );
}
const HAND = { fontFamily: '"Signature Hand", "Segoe Script", "Snell Roundhand", cursive', fontWeight: 600 } as const;

/** A signature, or the line still waiting for one. */
export function SignatureLine({ signing, small }: { signing: Signing; small?: boolean }) {
  const { state, name } = signing;
  return (
    <span className="block min-w-0 flex-1">
      <span className={cn("flex items-end overflow-hidden border-b-2 whitespace-nowrap", small ? "h-4.5 border-b-[1.5px]" : "h-9", state === "signed" ? "border-brand-500 dark:border-brand-400" : state === "lost" ? "border-dashed border-destructive/70" : "border-dashed border-[#b9a4ff] dark:border-brand-400/50")}>
        {state === "signed" ? (
          <span style={HAND} className={cn("text-[#3a1596] dark:text-brand-200", small ? "text-[0.85rem] leading-none" : "text-[1.7rem] leading-[1.1]")}>
            {small ? callName(name) : name}
          </span>
        ) : state === "lost" ? (
          <X className={cn("text-destructive-foreground", small ? "size-2.5" : "mb-0.5 size-4")} aria-hidden />
        ) : state === "next" ? (
          <PenIcon className={cn("text-brand-500 dark:text-brand-300", small ? "size-3" : "mb-0.5 size-5")} aria-hidden />
        ) : null}
      </span>
      {small ? null : (
        <span className={cn("mt-1 block truncate text-xs", state === "lost" ? "text-destructive-foreground" : "text-muted-foreground")}>
          {name}
          {signing.note ? `, ${signing.note}` : ""}
        </span>
      )}
    </span>
  );
}

const SHEET = "bg-white shadow-[0_0_0_1px_rgb(33_26_53/.08),0_14px_22px_-14px_rgb(33_26_53/.24)] dark:bg-[#221e31] dark:shadow-[0_0_0_1px_rgb(255_255_255/.12)]";

/** The paper, small: how often, what it costs, and who has signed. A picture of the words beside it, so it is hidden from a screen reader. */
export function SmallPaper({ over, figure, signings = [], size = "md", tilt = 0, className }: { over?: string | null; figure: string | null; signings?: readonly Signing[]; size?: "sm" | "md" | "lg"; tilt?: number; className?: string }) {
  const lines = signings.length ? signings.slice(0, 2) : ([{ name: "", state: "open" }, { name: "", state: "open" }] as const);
  return (
    <span aria-hidden style={tilt ? { transform: `rotate(${tilt}deg)` } : undefined} className={cn("flex shrink-0 flex-col text-left", SHEET, size === "sm" ? "h-20 w-[4.6rem] rounded-lg p-2" : size === "md" ? "h-36 w-[8.6rem] rounded-xl p-3.5" : "h-56 w-52 rounded-2xl p-5", className)}>
      <SignatureHand />
      {over && size !== "sm" ? <span className={cn("block truncate leading-tight text-muted-foreground", size === "md" ? "text-[0.72rem]" : "text-sm")}>{over}</span> : null}
      {figure ? (
        <span className={cn("mt-0.5 block truncate leading-none font-semibold tracking-[-0.05em]", FIGURE, size === "sm" ? "text-[1.05rem]" : size === "md" ? "text-[1.7rem]" : "text-[2.4rem]")}>{figure}</span>
      ) : (
        <span className={cn("mt-1 block rounded-md border-[1.5px] border-dashed border-[#a78bfa] bg-[#f6f2ff] dark:bg-brand-500/15", size === "sm" ? "h-4 w-11/12" : size === "md" ? "h-7 w-10/12" : "h-10 w-9/12")} />
      )}
      <span className="flex-1" />
      <span className={cn("flex", size === "sm" ? "gap-1.5" : "gap-3")}>
        {lines.map((signing, index) => (
          <SignatureLine key={index} signing={signing} small />
        ))}
      </span>
    </span>
  );
}

/** A blank still to be answered, where it is on the paper. */
export function Blank({ children, now, large, onPress }: { children: ReactNode; now?: boolean; large?: boolean; onPress?: () => void }) {
  const look = cn("inline-block max-w-full rounded-lg border-[1.5px] px-2 text-left font-semibold text-[#4a20c8] dark:text-brand-200", large ? "py-0.5 text-2xl tracking-[-0.03em]" : "text-[0.92em] leading-6", now ? "border-brand-500 bg-[#ebe3ff] dark:bg-brand-500/30" : "border-dashed border-[#a78bfa] bg-[#f7f3ff] dark:bg-brand-500/10");
  return onPress ? (
    <button type="button" onClick={onPress} className={cn(look, "hover:bg-[#ebe3ff] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-500 dark:hover:bg-brand-500/30")}>
      {children}
    </button>
  ) : (
    <span className={look}>{children}</span>
  );
}

export type Fact = { icon: LucideIcon; main: ReactNode; aside?: ReactNode; /** Something about it looks off. */ check?: boolean };

/** One line of the short version: what was agreed, and the detail that goes with it. */
export function FactLine({ icon: Icon, main, aside, check }: Fact) {
  return (
    <li className="flex min-h-11 items-center gap-3 border-t border-[rgb(33_26_53/.08)] py-1.5 dark:border-white/10">
      <Icon className="size-4.5 shrink-0 text-brand-300" aria-hidden />
      <span className={cn("min-w-0 flex-1 text-[0.94rem] leading-snug font-medium tracking-[-0.015em] text-strong", check && "[&>*]:rounded-md [&>*]:bg-[#ddd0ff] [&>*]:px-1.5 [&>*]:py-0.5 dark:[&>*]:bg-brand-500/35")}>{check ? <span>{main}</span> : main}</span>
      {aside ? <span className="max-w-[46%] text-right text-sm leading-snug text-muted-foreground">{aside}</span> : null}
    </li>
  );
}

/** The paper at reading size. */
export function BigPaper({ over, view, children, signings, className }: { over: ReactNode; view?: ReactNode; children: ReactNode; signings?: readonly Signing[]; className?: string }) {
  return (
    <article className={cn("flex min-w-0 flex-col rounded-2xl p-5 @3xl/main:p-7", SHEET, className)}>
      <SignatureHand />
      <header className="flex flex-wrap items-center justify-between gap-2">
        <p className="min-w-0 truncate text-sm font-medium text-muted-foreground">{over}</p>
        {view}
      </header>
      {children}
      {signings?.length ? (
        <footer aria-label="Signatures" className="mt-auto grid gap-x-8 gap-y-4 pt-8 @lg/main:grid-cols-2">
          {signings.map((signing, index) => (
            <span key={index} className="block min-w-0">
              <SignatureLine signing={signing} />
              <span className="sr-only">{signing.state === "signed" ? "Signed" : signing.state === "lost" ? "The email never arrived" : "Not signed yet"}</span>
            </span>
          ))}
        </footer>
      ) : null}
    </article>
  );
}
