"use client";

/**
 * The homepage's "one tap deeper" detail: a native <details>, so it works with a keyboard, a screen reader and no
 * JavaScript. Its id is a stable section address (#platform, #connections, #how-it-works …). When the address
 * points at it, or at anything inside it, on arrival, on an in-page link or on back and forward, it opens and is
 * brought into view below the sticky header (scroll-mt). The browser's own history is left alone.
 */
import { useEffect, type ReactNode } from "react";

import { cn } from "@/lib/utils";

type Node = { tagName: string; open?: boolean; parentElement: Node | null; scrollIntoView?: (options?: ScrollIntoViewOptions) => void };

/**
 * Open every <details> that holds the address's target, then bring the target into view. Returns whether anything
 * opened. Written against the few DOM members it uses, so it is tested without a browser.
 */
export function revealHash(doc: { getElementById(id: string): unknown } = document, hash: string = location.hash): boolean {
  let id = hash.replace(/^#/, "");
  try {
    id = decodeURIComponent(id);
  } catch {
    return false;
  }
  if (!id) return false;
  const target = doc.getElementById(id) as Node | null;
  if (!target) return false;
  let opened = false;
  for (let node: Node | null = target; node; node = node.parentElement) {
    if (node.tagName === "DETAILS" && !node.open) {
      node.open = true;
      opened = true;
    }
  }
  if (opened) target.scrollIntoView?.({ block: "start" });
  return opened;
}

/** Mounted once on the page: reveals the address's target now and whenever it changes. */
export function HashReveal() {
  useEffect(() => {
    const reveal = () => revealHash();
    reveal();
    window.addEventListener("hashchange", reveal);
    return () => window.removeEventListener("hashchange", reveal);
  }, []);
  return null;
}

export function Disclosure({ id, summary, hint, children, className }: { id?: string; summary: string; hint?: string; children: ReactNode; className?: string }) {
  return (
    <details id={id} className={cn("group/disclosure scroll-mt-24 border-t border-border", className)}>
      <summary className="flex min-h-14 cursor-pointer list-none items-center justify-between gap-4 rounded-sm py-4 focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[#6838ef] [&::-webkit-details-marker]:hidden">
        <span className="min-w-0">
          <span className="block text-base font-semibold text-strong">{summary}</span>
          {hint ? <span className="mt-0.5 block text-sm text-muted-foreground">{hint}</span> : null}
        </span>
        <span aria-hidden className="grid size-8 shrink-0 place-items-center rounded-full border border-[#6838ef]/30 text-lg leading-none text-[#5126c7] transition-transform group-open/disclosure:rotate-45 motion-reduce:transition-none">
          +
        </span>
      </summary>
      <div className="pt-2 pb-8">{children}</div>
    </details>
  );
}
