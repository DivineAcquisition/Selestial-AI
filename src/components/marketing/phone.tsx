import type { CSSProperties, ReactNode } from "react";

import { Still } from "@/components/still";
import { cn } from "@/lib/utils";

/**
 * The homepage's device art: a plain phone or browser outline around a still of a real product screen.
 *
 * The screen is drawn by the product's own component at a phone's width, then frozen with `inert`: nothing in
 * it can be clicked, typed into or focused, and screen readers skip it, so each frame carries a caption that
 * says in words what the screen shows. Inside a `Still` the product's frames draw no landmarks or headings, so
 * the screen adds nothing to this page's outline. The screen is a containing block (`transform`), so a page's fixed
 * footer (the offer's Accept bar) sits at the bottom of the phone, not of the window. `scale` shrinks the
 * whole device with CSS zoom, which also shrinks the space it takes, so a row of phones never overflows.
 */
export function Phone({ children, caption, scale = 1, height = 600, className, screenClassName, captionClassName }: { children: ReactNode; caption: ReactNode; scale?: number; height?: number; className?: string; screenClassName?: string; captionClassName?: string }) {
  return (
    <figure className={cn("flex flex-col items-center gap-3", className)}>
      <div style={{ zoom: scale } as CSSProperties} className="rounded-[2.6rem] bg-[#16122A] p-[9px] shadow-[0_40px_80px_-40px_rgba(36,22,104,0.55)] ring-1 ring-[#100D1C]/20">
        <div className={cn("relative w-[300px] overflow-hidden rounded-[2.1rem] bg-background [transform:translateZ(0)]", screenClassName)} style={{ height, clipPath: "inset(0 round 2.1rem)" }}>
          {/* The status bar: a scrolled page passes under it, not beside the notch. */}
          <div className="pointer-events-none absolute inset-x-0 top-0 z-10 h-4 bg-background" aria-hidden />
          <div className="pointer-events-none absolute inset-x-0 top-0 z-20 flex h-6 items-center justify-center" aria-hidden>
            <span className="h-[5px] w-16 rounded-full bg-[#16122A]/85" />
          </div>
          <div inert className="h-full overflow-hidden pt-4 select-none">
            <Still>{children}</Still>
          </div>
          <div className="pointer-events-none absolute inset-x-0 bottom-0 z-20 h-10 bg-gradient-to-t from-background/90 to-transparent" aria-hidden />
        </div>
      </div>
      <figcaption className={cn("max-w-[300px] text-center text-[13px] leading-snug text-muted-foreground", captionClassName)}>{caption}</figcaption>
    </figure>
  );
}

/** A browser window around a still of a page that lives on the company's own website. */
export function BrowserWindow({ children, caption, address, height = 560, className }: { children: ReactNode; caption: ReactNode; address: string; height?: number; className?: string }) {
  return (
    <figure className={cn("flex w-full flex-col items-center gap-3", className)}>
      <div className="w-full overflow-hidden rounded-2xl bg-white shadow-[0_40px_80px_-40px_rgba(36,22,104,0.5)] ring-1 ring-[#100D1C]/10">
        <div className="flex items-center gap-3 border-b border-line-subtle bg-[#F7F6FA] px-4 py-2.5" aria-hidden>
          <span className="flex gap-1.5">
            <span className="size-2.5 rounded-full bg-[#D9D5E4]" />
            <span className="size-2.5 rounded-full bg-[#D9D5E4]" />
            <span className="size-2.5 rounded-full bg-[#D9D5E4]" />
          </span>
          <span className="min-w-0 flex-1 truncate rounded-md bg-white px-3 py-1 text-center text-xs text-muted-foreground ring-1 ring-[#EEEAF7]">{address}</span>
        </div>
        <div className="relative overflow-hidden [transform:translateZ(0)]" style={{ height }}>
          <div inert className="h-full overflow-hidden select-none">
            <Still>{children}</Still>
          </div>
          <div className="pointer-events-none absolute inset-x-0 bottom-0 z-20 h-12 bg-gradient-to-t from-white to-transparent" aria-hidden />
        </div>
      </div>
      <figcaption className="max-w-[60ch] text-center text-[13px] leading-snug text-muted-foreground">{caption}</figcaption>
    </figure>
  );
}
