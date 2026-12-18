"use client";

/**
 * What the dashboard is showing, kept in the address so a link opens the same view: the tab, the period and its
 * comparison, the filters, the selected headline and an open evidence drawer. Everything read from the address is
 * checked against the known values first: an unknown or malformed parameter is ignored, never passed on.
 */
import { useSearchParams } from "next/navigation";
import { useCallback, useMemo } from "react";

import { FILTERS, VIEWS, type Filter, type View } from "../../../../convex/lib/metrics/contract";
import { COMPARISONS, PRESETS, type Comparison, type Preset } from "../../../../convex/lib/metrics/periods";

export type Scope = {
  view: View;
  preset: Preset;
  from?: string;
  to?: string;
  comparison: Comparison;
  filters: Partial<Record<Filter, string>>;
  /** The headline whose trend the main chart shows. */
  metric: string | null;
  /** The measure whose evidence drawer is open. */
  drawer: string | null;
};

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const SAFE = /^[\w .,&'()/-]{1,80}$/;
// "set" is the records drawer's opening list, read once as it opens (drawer.tsx) and dropped on the next change.
const KEYS = ["view", "period", "from", "to", "compare", "metric", "records", "set", ...FILTERS] as const;

export function readScope(params: URLSearchParams, defaults: { preset: Preset; comparison: Comparison }): Scope {
  const pick = <T extends string>(value: string | null, allowed: readonly T[]): T | undefined => (value && (allowed as readonly string[]).includes(value) ? (value as T) : undefined);
  const view = pick(params.get("view"), VIEWS) ?? "overview";
  let preset = pick(params.get("period"), PRESETS) ?? defaults.preset;
  const from = params.get("from") ?? undefined;
  const to = params.get("to") ?? undefined;
  const custom = preset === "custom" && from && to && DAY.test(from) && DAY.test(to) && from <= to;
  if (preset === "custom" && !custom) preset = defaults.preset;
  const comparison = pick(params.get("compare"), COMPARISONS) ?? defaults.comparison;
  const filters: Partial<Record<Filter, string>> = {};
  for (const f of FILTERS) {
    const value = params.get(f);
    if (value && SAFE.test(value)) filters[f] = value;
  }
  const id = (value: string | null) => (value && /^[a-z_]{3,40}$/.test(value) ? value : null);
  return { view, preset, ...(custom ? { from, to } : {}), comparison, filters, metric: id(params.get("metric")), drawer: id(params.get("records")) };
}

export function writeScope(scope: Scope, base: string): string {
  const url = new URL(base);
  for (const key of KEYS) url.searchParams.delete(key);
  if (scope.view !== "overview") url.searchParams.set("view", scope.view);
  url.searchParams.set("period", scope.preset);
  if (scope.preset === "custom" && scope.from && scope.to) {
    url.searchParams.set("from", scope.from);
    url.searchParams.set("to", scope.to);
  }
  url.searchParams.set("compare", scope.comparison);
  for (const f of FILTERS) if (scope.filters[f]) url.searchParams.set(f, scope.filters[f]!);
  if (scope.metric) url.searchParams.set("metric", scope.metric);
  if (scope.drawer) url.searchParams.set("records", scope.drawer);
  return `${url.pathname}${url.search}${url.hash}`;
}

export function useScope(defaults: { preset: Preset; comparison: Comparison } = { preset: "last_30", comparison: "previous_period" }) {
  const params = useSearchParams();
  const scope = useMemo(() => readScope(new URLSearchParams(params.toString()), defaults), [params, defaults]);
  const update = useCallback(
    (patch: Partial<Scope>, opts: { push?: boolean } = {}) => {
      const current = readScope(new URL(window.location.href).searchParams, defaults);
      const next = writeScope({ ...current, ...patch }, window.location.href);
      if (opts.push) window.history.pushState(null, "", next);
      else window.history.replaceState(null, "", next);
    },
    [defaults],
  );
  return [scope, update] as const;
}
