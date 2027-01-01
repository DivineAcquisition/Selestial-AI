"use client";

import { useEffect, useState } from "react";

import { LoadProblem, WAIT_MS } from "@/components/app/load-problem";

/**
 * What stands in for something still loading: the shared skeleton, the plain grey blocks some screens draw themselves, and
 * "Loading…" written out (`data-loading`).
 */
const PLACEHOLDER = '[data-slot="skeleton"], .animate-pulse:empty, [data-loading]';
const LOOK_MS = 1000;

/**
 * A block a person can see. A pulsing dot beside "Working" is not one: it says something is under way, and it is. Nor is a
 * shape inside `data-working`, where an agent is writing: that takes as long as it takes.
 */
function holdsASpace(item: Element): boolean {
  const box = item.getBoundingClientRect();
  return box.height >= 12 && box.width >= 24 && !item.closest("[inert],[hidden],[data-working]");
}

/**
 * Every screen shows its shape while it loads. A read that fails outright says so (app/error.tsx), and a lost connection
 * says so (./connection-notice.tsx). What is left is a read that is never answered: without this the grey shapes stay for
 * good and nothing says why. Past the wait, the page says part of it didn't load, with Retry. It goes as soon as the
 * shapes do. A screen with its own message for this (`Loading` in ./load-problem.tsx) has taken its shapes away by then.
 */
export function SlowNotice() {
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    let since = new Map<Element, number>();
    const look = () => {
      // A tab in the background isn't being waited for, and its timers run late.
      if (document.hidden) return since.clear();
      const now = Date.now();
      const here = [...document.querySelectorAll(PLACEHOLDER)].filter(holdsASpace);
      since = new Map(here.map((item) => [item, since.get(item) ?? now]));
      setSlow(here.some((item) => now - since.get(item)! >= WAIT_MS));
    };
    const timer = window.setInterval(look, LOOK_MS);
    return () => window.clearInterval(timer);
  }, []);
  return slow ? (
    <div className="px-app-gutter pt-3">
      <LoadProblem title="Part of this page didn’t load.">It is taking longer than usual. Try again.</LoadProblem>
    </div>
  ) : null;
}
