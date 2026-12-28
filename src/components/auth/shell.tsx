"use client";

import Link from "next/link";
import { useEffect, useRef } from "react";

import { Logo } from "@/components/brand/logo";
import { cn } from "@/lib/utils";

/**
 * The frame every sign-in screen sits in: one question in the middle of the page, under a drawing of where it stands
 * (src/components/art/arrive.tsx). Nothing else is on screen. `eyebrow` names the part of signing in this is, for a
 * screen reader; `status` says what is under way, and is announced, because the drawing can't be.
 */
export function AuthShell({ eyebrow, title, lead, art, status, screen, children, below }: { eyebrow: string; title: string; lead?: React.ReactNode; art: React.ReactNode; status?: string; /** Which question this is, where one page asks several: moving to another puts focus on its heading. */ screen?: string; children?: React.ReactNode; below?: React.ReactNode }) {
  const heading = useRef<HTMLHeadingElement>(null);
  const shown = useRef(screen);
  useEffect(() => {
    if (shown.current === screen) return;
    shown.current = screen;
    // A field that asked for focus keeps it.
    if (!document.activeElement || document.activeElement === document.body) heading.current?.focus({ preventScroll: true });
    window.scrollTo({ top: 0 });
  }, [screen]);
  return (
    <div data-site-glass className="glass-canvas auth-screen flex min-h-dvh flex-col overflow-x-clip text-strong">
      <header className="px-5 pt-5 sm:px-10 sm:pt-8">
        <Link href="/" aria-label="Selestial home" className="inline-flex rounded-lg focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[#6838ef]">
          <Logo />
        </Link>
      </header>
      {/* From the top, not centred: the drawing stays where it is while its line moves on from one question to the next. */}
      <main id="content" className="flex-1 pt-4 pb-12 sm:pt-[max(1rem,5dvh)] sm:pb-16">
        {art}
        <div key={screen} className="setup-screen mx-auto mt-6 w-full max-w-[27rem] px-5 sm:mt-8">
          <p className="sr-only">{eyebrow}</p>
          <h1 ref={heading} tabIndex={-1} className="text-center font-display text-[2rem] leading-[1.1] font-semibold tracking-[-0.03em] text-balance outline-none sm:text-[2.5rem]">
            {/[.?!…]$/.test(title) ? title : `${title}.`}
          </h1>
          {lead ? <p className="mt-3 text-center text-base leading-relaxed text-balance text-muted-foreground">{lead}</p> : null}
          {children ? <div className="mt-7">{children}</div> : null}
          {below ? <div className="mt-6 text-center text-sm text-muted-foreground">{below}</div> : null}
        </div>
        <p className="sr-only" role="status" aria-live="polite">
          {status}
        </p>
      </main>
    </div>
  );
}

/** A text link in the sign-in screens. Deep Violet on white is 8.6:1, and it is underlined on hover and focus. */
export function AuthLink({ href, children, className }: { href: string; children: React.ReactNode; className?: string }) {
  return (
    <Link href={href} className={cn("rounded font-medium text-[#5126c7] dark:text-brand-300 underline-offset-4 hover:underline focus-visible:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#6838ef]", className)}>
      {children}
    </Link>
  );
}

/** The same look for something that acts here instead of going somewhere. */
export function AuthAction({ onClick, children }: { onClick: () => void; children: React.ReactNode }) {
  return (
    <button type="button" onClick={onClick} className="rounded font-medium text-[#5126c7] dark:text-brand-300 underline-offset-4 hover:underline focus-visible:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#6838ef]">
      {children}
    </button>
  );
}
