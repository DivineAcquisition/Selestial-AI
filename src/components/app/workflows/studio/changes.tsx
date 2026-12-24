"use client";

import { ArrowRight } from "@/components/icons";
import type { Change } from "../../../../../convex/lib/workflows/custom/describe";

/** What changed, each as before and after. Read as text only: nothing in it is ever run or rendered as markup. */
export function ChangeList({ changes }: { changes: readonly Change[] }) {
  if (!changes.length) return <p className="text-sm text-muted-foreground">Nothing it does has changed.</p>;
  return (
    <ul className="grid gap-2">
      {changes.map((change, index) => (
        <li key={index} className="grid gap-1 rounded-xl border border-border bg-card px-3 py-2.5 text-sm">
          <p className="font-medium break-words text-strong">{change.label}</p>
          {change.label === "Added" ? (
            <p className="text-xs break-words whitespace-pre-line text-strong">{change.after}</p>
          ) : change.label === "Removed" ? (
            <p className="text-xs break-words whitespace-pre-line text-muted-foreground line-through">{change.before}</p>
          ) : (
            <p className="grid gap-1 text-xs break-words">
              <span className="whitespace-pre-line text-muted-foreground">
                <span className="sr-only">Before: </span>
                {change.before}
              </span>
              <span className="flex gap-1.5 whitespace-pre-line text-strong">
                <ArrowRight aria-hidden className="mt-0.5 size-3 shrink-0 text-brand-300" />
                <span>
                  <span className="sr-only">Now: </span>
                  {change.after}
                </span>
              </span>
            </p>
          )}
        </li>
      ))}
    </ul>
  );
}
