"use client";

/**
 * A long list on a daily-work page, shortened: the newest few show, and "Show N more" opens the rest in place.
 * The rest stays mounted but hidden (`hidden` removes it from view and from assistive technology), so the list
 * never refetches and a link to an item still finds it. The button says how many are hidden, in words.
 */
import { useId, useState } from "react";

import { ChevronDown } from "@/components/icons";
import { cn } from "@/lib/utils";

/** The button's words for the hidden part of a list: "Show 1 more update", "Show 5 more updates". */
export function moreWords(count: number, noun: string): string {
  const singular = noun.endsWith("s") ? noun.slice(0, -1) : noun;
  return `Show ${count} more ${count === 1 ? singular : noun}`;
}

export function ShowMore<T>({
  items,
  first = 3,
  noun = "more",
  render,
  itemKey,
  as: List = "ol",
  className,
}: {
  items: readonly T[];
  /** How many show before "Show more". */
  first?: number;
  /** What the hidden items are, plural, for the button: "updates", "actions". */
  noun?: string;
  render: (item: T, index: number) => React.ReactNode;
  itemKey: (item: T, index: number) => string;
  as?: "ol" | "ul";
  className?: string;
}) {
  const [open, setOpen] = useState(false);
  const id = useId();
  const extra = Math.max(0, items.length - first);
  return (
    <div className="grid gap-2">
      <List id={id} className={className}>
        {items.map((item, index) => (
          <li key={itemKey(item, index)} hidden={!open && index >= first}>
            {render(item, index)}
          </li>
        ))}
      </List>
      {extra ? (
        <button type="button" aria-expanded={open} aria-controls={id} onClick={() => setOpen(!open)} className="inline-flex min-h-9 items-center gap-1 justify-self-start rounded-lg px-1 text-xs font-medium text-brand-300 underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-brand-500">
          {open ? "Show fewer" : moreWords(extra, noun)}
          <ChevronDown aria-hidden className={cn("size-3.5 transition-transform motion-reduce:transition-none", open && "rotate-180")} />
        </button>
      ) : null}
    </div>
  );
}
