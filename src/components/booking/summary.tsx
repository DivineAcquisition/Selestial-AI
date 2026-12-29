"use client";

/**
 * What the customer is buying, drawn the same way before they pay and after they book: every published task under
 * its room, the extras they chose with quantities, what isn't included, and the property the price is for
 * (convex/lib/booking/summary.ts). Nothing is cut short: a long list folds by room and opens with a press.
 */
import { CaretDown, CheckCircle, House, Plus, XCircle } from "@phosphor-icons/react";
import { useEffect, useState } from "react";

import type { SessionView } from "./context";

type Summary = NonNullable<SessionView["summary"]>;

/** Above this many tasks, rooms fold: their names and counts stay in view and each opens on its own. */
const FOLD_ABOVE = 12;

const extraWords = (extra: Summary["extras"][number]) => (extra.quantity > 1 ? `${extra.label} × ${extra.quantity}` : extra.label);

function Items({ items }: { items: string[] }) {
  return (
    <ul className="grid gap-1.5">
      {items.map((item, index) => (
        <li key={`${index}-${item}`} className="flex items-start gap-2">
          <CheckCircle className="mt-0.5 h-4 w-4 shrink-0 text-[color:var(--bk-brand-text)]" aria-hidden weight="duotone" />
          <span className="min-w-0 text-[color:var(--bk-muted-text)] [overflow-wrap:anywhere]">{item}</span>
        </li>
      ))}
    </ul>
  );
}

export function IncludedList({ sections, count }: { sections: Summary["sections"]; count: number }) {
  if (!count) return null;
  const fold = count > FOLD_ABOVE;
  return (
    <div className="grid gap-3 text-sm">
      {sections.map((section, index) => {
        const title = section.title || (sections.length > 1 ? "Everywhere" : "");
        if (!fold) {
          return (
            <div key={`${index}-${title}`} className="space-y-1.5">
              {title ? <p className="font-semibold">{title}</p> : null}
              <Items items={section.items} />
            </div>
          );
        }
        return (
          <details key={`${index}-${title}`} open={index === 0} className="group rounded-lg border border-[color:var(--bk-hairline)] px-3 py-2">
            <summary className="flex min-h-8 cursor-pointer list-none items-center justify-between gap-2 font-semibold [&::-webkit-details-marker]:hidden">
              <span className="min-w-0 [overflow-wrap:anywhere]">
                {title || "Everything included"} <span className="font-normal text-[color:var(--bk-muted-text)]">({section.items.length})</span>
              </span>
              <CaretDown className="h-4 w-4 shrink-0 transition-transform group-open:rotate-180 motion-reduce:transition-none" aria-hidden />
            </summary>
            <div className="pb-1 pt-2">
              <Items items={section.items} />
            </div>
          </details>
        );
      })}
    </div>
  );
}

export function SummaryDetails({ summary, showIncluded }: { summary: Summary; showIncluded: boolean }) {
  return (
    <div className="space-y-5 text-left text-sm">
      {summary.property.length ? (
        <section aria-label="About the property">
          <p className="mb-2 flex items-center gap-2 text-base font-semibold">
            <House className="h-4 w-4 text-[color:var(--bk-brand-text)]" aria-hidden weight="duotone" /> The property
          </p>
          <dl className="grid gap-1.5">
            {summary.property.map((fact) => (
              <div key={fact.label} className="flex justify-between gap-4">
                <dt className="text-[color:var(--bk-muted-text)]">{fact.label}</dt>
                <dd className="text-right font-medium">{fact.value}</dd>
              </div>
            ))}
          </dl>
        </section>
      ) : null}
      {summary.extras.length ? (
        <section aria-label="Extras you chose">
          <p className="mb-2 flex items-center gap-2 text-base font-semibold">
            <Plus className="h-4 w-4 text-[color:var(--bk-brand-text)]" aria-hidden weight="bold" /> Extras you chose
          </p>
          <ul className="grid gap-1.5">
            {summary.extras.map((extra) => (
              <li key={extra.id} className="flex justify-between gap-4">
                <span className="font-medium">{extraWords(extra)}</span>
                {extra.included ? <span className="text-[color:var(--bk-muted-text)]">Included</span> : null}
              </li>
            ))}
          </ul>
        </section>
      ) : null}
      {showIncluded && summary.visits
        ? summary.visits.map((visit, i) => (
            <section key={i} aria-label={`What's included in the ${i === 0 ? "first" : "second"} visit`}>
              <p className="mb-2 flex items-center gap-2 text-base font-semibold">
                <CheckCircle className="h-4 w-4 text-[color:var(--bk-brand-text)]" aria-hidden weight="duotone" /> {i === 0 ? "First" : "Second"} visit: {visit.name}
                <span className="text-sm font-normal text-[color:var(--bk-muted-text)]">({visit.itemCount})</span>
              </p>
              <IncludedList sections={visit.sections} count={visit.itemCount} />
            </section>
          ))
        : null}
      {showIncluded && !summary.visits && summary.itemCount ? (
        <section aria-label="What's included">
          <p className="mb-2 flex items-center gap-2 text-base font-semibold">
            <CheckCircle className="h-4 w-4 text-[color:var(--bk-brand-text)]" aria-hidden weight="duotone" /> {summary.firstName ? `In the first visit: ${summary.firstName}` : "What's included"}
            <span className="text-sm font-normal text-[color:var(--bk-muted-text)]">({summary.itemCount})</span>
          </p>
          <IncludedList sections={summary.sections} count={summary.itemCount} />
        </section>
      ) : null}
      {showIncluded && summary.excluded.length ? (
        <section aria-label="Not included">
          <p className="mb-2 flex items-center gap-2 text-base font-semibold">
            <XCircle className="h-4 w-4 text-[color:var(--bk-muted-text)]" aria-hidden weight="duotone" /> Not included
          </p>
          <ul className="grid list-disc gap-1 pl-5 text-[color:var(--bk-muted-text)]">
            {summary.excluded.map((line, index) => (
              <li key={`${index}-${line}`} className="[overflow-wrap:anywhere]">{line}</li>
            ))}
          </ul>
        </section>
      ) : null}
    </div>
  );
}

/** True once something has been loading for longer than it should. No screen waits forever without saying so. */
export function useSlow(waiting: boolean, after = 15_000): boolean {
  const [slowFor, setSlowFor] = useState(false);
  useEffect(() => {
    if (!waiting) return;
    const timer = window.setTimeout(() => setSlowFor(true), after);
    return () => {
      window.clearTimeout(timer);
      setSlowFor(false);
    };
  }, [waiting, after]);
  return waiting && slowFor;
}
