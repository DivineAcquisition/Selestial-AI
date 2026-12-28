"use client";

import { useId, useRef, useState } from "react";

import { useOptionalCompany } from "@/components/app/company";
import { useNow } from "@/components/app/use-now";
import { Flag, X } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

import type { Id } from "../../../../convex/_generated/dataModel";
import { AskAbout, seesProactiveHelp } from "./ask-about";
import { HelpBoundary } from "./boundary";
import { useHelp } from "./context";
import { findingIds, PLACES, suggestionFor, type HelpPlace, type Suggestion } from "./findings";
import { checkState, HEALTH_AREA, HealthTone, useHealth } from "./health";
import { exactTime, whenWords } from "./parts";

/**
 * Help offered beside affected work (docs/support/00-architecture.md, "Help beside the work"): when account health has
 * found something wrong with what this page is for, one slim, dismissible line says what, the next step and when it was
 * last confirmed. It goes when the record does.
 *
 * It only reads what Account health already shows. Nothing is asked, checked, sent or changed until a button is pressed,
 * it never opens Help by itself, and if it fails the page is as it was without it.
 */
export function HelpSuggestion({ place, className }: { place: HelpPlace; className?: string }) {
  const company = useOptionalCompany();
  const help = useHelp();
  if (!company || !help || !seesProactiveHelp(company)) return null;
  if (PLACES[place].ownerOnly && company.role !== "owner") return null;
  // Keyed by who is looking at which company: neither a dismissal nor a question carries over to another.
  return (
    <HelpBoundary quiet key={`${company.companyId}:${company.role}`}>
      <Finder companyId={company.companyId} place={place} className={className} />
    </HelpBoundary>
  );
}

function Finder({ companyId, place, className }: { companyId: Id<"companies">; place: HelpPlace; className?: string }) {
  const health = useHealth(companyId);
  const now = useNow();
  const area = useRef<HTMLDivElement>(null);
  const [dismissed, setDismissed] = useState<readonly string[]>([]);
  // A dismissal lasts as long as what was dismissed: once that clears, the same thing happening again is shown.
  if (health && dismissed.length) {
    const current = findingIds(health.rows);
    const kept = dismissed.filter((id) => current.includes(id));
    if (kept.length !== dismissed.length) setDismissed(kept);
  }
  const suggestion = health && now ? suggestionFor(place, health.rows, { checks: (row) => checkState(row, now), dismissed }) : null;
  if (!suggestion && !dismissed.length) return null;
  return (
    // Stays after a dismissal, empty, so the keyboard's place on the page isn't lost with the button that was pressed.
    <div ref={area} tabIndex={-1} className="outline-none">
      {suggestion ? (
        <Strip
          key={suggestion.id}
          suggestion={suggestion}
          place={place}
          now={now}
          className={className}
          onDismiss={() => {
            setDismissed((before) => [...before, suggestion.id]);
            area.current?.focus({ preventScroll: true });
          }}
        />
      ) : null}
    </div>
  );
}

function Strip({ suggestion, place, now, onDismiss, className }: { suggestion: Suggestion; place: HelpPlace; now: number; onDismiss: () => void; className?: string }) {
  const help = useHelp();
  const id = useId();
  return (
    <section aria-labelledby={`${id}-title`} data-help-suggestion={place} className={cn("grid grid-cols-[auto_minmax(0,1fr)_auto] items-start gap-x-2.5 rounded-xl border border-brand-500/30 bg-brand-500/[0.06] py-2.5 pr-2 pl-3 text-sm", className)}>
      <span className="mt-1 inline-flex shrink-0">
        <HealthTone tone={suggestion.tone} />
      </span>
      <div className="grid min-w-0 gap-0.5">
        <h2 id={`${id}-title`} className="font-medium text-strong">
          {suggestion.title}
        </h2>
        <p className="break-words text-muted-foreground">
          {suggestion.reason ? <span className="text-strong">{suggestion.reason} </span> : null}
          {suggestion.next}
          {suggestion.checkedAt ? (
            <span title={exactTime(suggestion.checkedAt)}>
              {" "}
              Last confirmed {whenWords(suggestion.checkedAt, now).toLowerCase()}
              {suggestion.stale ? ", longer ago than usual." : "."}
            </span>
          ) : null}
        </p>
      </div>
      <button type="button" onClick={onDismiss} aria-label={`Dismiss: ${suggestion.title}`} className="inline-flex size-8 shrink-0 items-center justify-center rounded-lg text-muted-foreground hover:bg-muted hover:text-strong focus-visible:outline-2 focus-visible:outline-brand-500">
        <X className="size-4" aria-hidden />
      </button>
      {/* On a phone the buttons use the full width, so they don't stack one to a row. */}
      <div className="col-span-full mt-1.5 flex flex-wrap items-center gap-1 sm:col-start-2 sm:-ml-1">
        <Button size="sm" variant="outline" aria-describedby={`${id}-title`} onClick={() => help?.openHelp({ name: "health", part: suggestion.key })}>
          {suggestion.doubtful ? "Review in Account health" : "Review status"}
        </Button>
        <AskAbout question={suggestion.question} page={PLACES[place].page} describedBy={`${id}-title`} />
        <Button size="sm" variant="ghost" aria-describedby={`${id}-title`} onClick={() => help?.openHelp({ name: "report", area: HEALTH_AREA[suggestion.key] })}>
          <Flag aria-hidden />
          Report a problem
        </Button>
      </div>
    </section>
  );
}
