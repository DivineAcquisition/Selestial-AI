"use client";

/**
 * The control strip: the page title with the exact period and its comparison, then one row of controls that stays
 * in reach as the page scrolls. The strip is the one glass surface on the page (a translucent card with a blur);
 * where the browser can't blur, or the person asks for more contrast or less transparency, it is the opaque card.
 *
 * Choosing a period, a comparison or a filter only changes what is read: nothing is sent, booked or charged.
 */
import { Popover } from "@base-ui/react/popover";
import { useState } from "react";

import { CalendarIcon, FunnelIcon, Printer, RefreshCw, Settings, X } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/selection";
import { focusRing, overlayCollisionPadding } from "@/components/ui/selection/tokens";
import { cn } from "@/lib/utils";

import { FILTER_LABELS, FILTERS, type Filter } from "../../../../convex/lib/metrics/contract";
import { COMPARISON_LABELS, COMPARISONS, PRESET_LABELS, PRESETS, type Comparison, type Preset } from "../../../../convex/lib/metrics/periods";
import { stampWords } from "./format";
import type { Scope } from "./scope";
import type { RevenueData } from "./types";

export const GLASS = "bg-card/80 backdrop-blur-xl backdrop-saturate-150 [@supports_not_(backdrop-filter:blur(1px))]:bg-card contrast-more:bg-card motion-reduce:backdrop-blur-none motion-reduce:bg-card";

function PeriodPicker({ scope, onChange }: { scope: Scope; onChange: (patch: Partial<Scope>) => void }) {
  const [open, setOpen] = useState(false);
  const [from, setFrom] = useState(scope.from ?? "");
  const [to, setTo] = useState(scope.to ?? "");
  const [error, setError] = useState<string | null>(null);
  function apply() {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(from) || !/^\d{4}-\d{2}-\d{2}$/.test(to)) return setError("Choose both dates.");
    if (from > to) return setError("The first day must come before the last.");
    setError(null);
    onChange({ preset: "custom", from, to });
    setOpen(false);
  }
  return (
    <div className="flex items-center gap-1.5">
      <Select<Preset>
        density="compact"
        aria-label="Period"
        className="w-44"
        value={scope.preset}
        onValueChange={(next) => {
          if (!next) return;
          if (next === "custom") setOpen(true);
          else onChange({ preset: next, from: undefined, to: undefined });
        }}
        options={PRESETS.map((p) => ({ value: p, label: PRESET_LABELS[p] }))}
      />
      <Popover.Root open={open} onOpenChange={setOpen}>
        <Popover.Trigger className={cn("inline-grid size-control-sm place-items-center rounded-lg border border-field bg-(--field-bg) text-fg-secondary hover:text-strong", focusRing)} aria-label="Choose custom dates">
          <CalendarIcon aria-hidden className="size-4" />
        </Popover.Trigger>
        <Popover.Portal>
          <Popover.Positioner side="bottom" align="start" sideOffset={6} collisionPadding={overlayCollisionPadding()} className="z-popover">
            <Popover.Popup className={cn("w-72 rounded-xl border border-(--raised-border) p-4 shadow-(--elevation-lg) outline-none", GLASS)}>
              <Popover.Title className="type-ui font-semibold text-strong">Custom period</Popover.Title>
              <Popover.Description className="mt-0.5 type-meta text-muted-foreground">Whole days on the company&apos;s calendar, first and last day included.</Popover.Description>
              <div className="mt-3 grid grid-cols-2 gap-2">
                <label className="grid gap-1 type-meta text-fg-secondary">
                  First day
                  <Input size="sm" type="date" value={from} onChange={(event) => setFrom(event.target.value)} />
                </label>
                <label className="grid gap-1 type-meta text-fg-secondary">
                  Last day
                  <Input size="sm" type="date" value={to} onChange={(event) => setTo(event.target.value)} />
                </label>
              </div>
              {error ? (
                <p role="alert" className="mt-2 type-meta text-status-danger">
                  {error}
                </p>
              ) : null}
              <div className="mt-3 flex justify-end gap-2">
                <Popover.Close render={<Button variant="ghost" size="sm" />}>Cancel</Popover.Close>
                <Button variant="primary" size="sm" onClick={apply}>
                  Apply
                </Button>
              </div>
            </Popover.Popup>
          </Popover.Positioner>
        </Popover.Portal>
      </Popover.Root>
    </div>
  );
}

export function ControlStrip({
  scope,
  onChange,
  options,
  checkedAt,
  timezone,
  onRefresh,
  onCustomize,
  onPrint,
}: {
  scope: Scope;
  onChange: (patch: Partial<Scope>) => void;
  options: RevenueData["options"] | undefined;
  checkedAt: number | null;
  timezone: string;
  onRefresh: () => void;
  onCustomize: () => void;
  onPrint: () => void;
}) {
  const [showFilters, setShowFilters] = useState(false);
  const active = (Object.keys(scope.filters) as Filter[]).filter((f) => scope.filters[f]);
  const choices: Record<Filter, { value: string; label: string }[]> = {
    area: (options?.areas ?? []).map((a) => ({ value: a, label: a })),
    service: (options?.services ?? []).map((s) => ({ value: s, label: s })),
    segment: (options?.segments ?? []).map((s) => ({ value: s.key, label: s.label })),
    source: (options?.sources ?? []).map((s) => ({ value: s, label: s.replace(/_/g, " ").replace(/^\w/, (c) => c.toUpperCase()) })),
  };
  const setFilter = (f: Filter, value: string | null) => onChange({ filters: { ...scope.filters, [f]: value ?? undefined } });
  const labelOf = (f: Filter, value: string) => choices[f].find((c) => c.value === value)?.label ?? value;
  return (
    <div className={cn("sticky top-app-sticky z-raised -mx-1 rounded-2xl border border-line px-3 py-2.5 shadow-(--elevation-sm) print:static print:border-0 print:shadow-none", GLASS)}>
      <div className="flex flex-wrap items-center gap-2">
        <PeriodPicker key={`${scope.preset}-${scope.from}-${scope.to}`} scope={scope} onChange={onChange} />
        <Select<Comparison> density="compact" aria-label="Compare with" className="w-48" value={scope.comparison} onValueChange={(next) => next && onChange({ comparison: next })} options={COMPARISONS.map((c) => ({ value: c, label: COMPARISON_LABELS[c] }))} />
        <Select density="compact" aria-label="Location" className="hidden w-40 @3xl/main:flex" value={scope.filters.area ?? ""} emptyLabel="All locations" placeholder="All locations" onValueChange={(next) => setFilter("area", next)} options={choices.area} />
        <Button variant="outline" size="sm" onClick={() => setShowFilters((s) => !s)} aria-expanded={showFilters} aria-controls="pf-filters">
          <FunnelIcon aria-hidden /> Filters{active.length ? <span className="rounded bg-brand-soft px-1 type-meta text-brand-pressed dark:text-brand-200">{active.length}</span> : null}
        </Button>
        <div className="ml-auto flex items-center gap-1.5 print:hidden">
          {checkedAt ? (
            // Said once in the page header; here only as the strip sticks, for a screen reader after a refresh.
            <span className="sr-only" aria-live="polite">
              Updated {stampWords(checkedAt, timezone)}
            </span>
          ) : null}
          <Button variant="ghost" size="sm" iconOnly aria-label="Refresh figures" onClick={onRefresh}>
            <RefreshCw aria-hidden />
          </Button>
          <Button variant="ghost" size="sm" iconOnly aria-label="Print monthly review" onClick={onPrint}>
            <Printer aria-hidden />
          </Button>
          <Button variant="outline" size="sm" onClick={onCustomize}>
            <Settings aria-hidden /> Customize
          </Button>
        </div>
      </div>
      {showFilters ? (
        <div id="pf-filters" className="mt-2 grid gap-2 border-t border-line-subtle pt-2 @xl/main:grid-cols-2 @4xl/main:grid-cols-4">
          {FILTERS.map((f) => (
            <label key={f} className="grid gap-1 type-meta text-fg-secondary">
              {f === "area" ? "Location (service area)" : FILTER_LABELS[f]}
              <Select density="compact" value={scope.filters[f] ?? ""} emptyLabel={`All`} placeholder="All" onValueChange={(next) => setFilter(f, next)} options={choices[f]} aria-label={FILTER_LABELS[f]} />
            </label>
          ))}
          <p className="type-meta text-muted-foreground @xl/main:col-span-2 @4xl/main:col-span-4">A measure that can&apos;t be split by a filter says so and shows no figure; the company total is never put in its place. Team and capacity are not split by these filters.</p>
        </div>
      ) : null}
      {active.length ? (
        <ul className="mt-2 flex flex-wrap items-center gap-1.5" aria-label="Active filters">
          {active.map((f) => (
            <li key={f}>
              <button type="button" onClick={() => setFilter(f, null)} className={cn("inline-flex min-h-7 items-center gap-1 rounded-md bg-brand-soft px-2 type-meta font-medium text-brand-pressed dark:text-brand-200", focusRing)} aria-label={`Remove filter ${FILTER_LABELS[f]}: ${labelOf(f, scope.filters[f]!)}`}>
                {FILTER_LABELS[f]}: {labelOf(f, scope.filters[f]!)}
                <X aria-hidden className="size-3.5" />
              </button>
            </li>
          ))}
          <li>
            <button type="button" onClick={() => onChange({ filters: {} })} className={cn("min-h-7 rounded-md px-2 type-meta font-medium text-fg-secondary underline-offset-4 hover:underline", focusRing)}>
              Clear all
            </button>
          </li>
          <li>
            <button type="button" onClick={() => onChange({ filters: {}, preset: "last_30", from: undefined, to: undefined, comparison: "previous_period" })} className={cn("min-h-7 rounded-md px-2 type-meta font-medium text-fg-secondary underline-offset-4 hover:underline", focusRing)}>
              Reset view
            </button>
          </li>
        </ul>
      ) : null}
    </div>
  );
}
