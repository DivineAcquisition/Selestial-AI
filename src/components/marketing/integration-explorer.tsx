"use client";

/**
 * The featured integrations, one at a time. Name, what it does, what agents can do with it and who uses it come
 * from the product's own list (src/lib/app/integrations.ts); only live ones are featured, and whether one is
 * live comes from the server's list (`isLive`). What stays in the original tool and the limits are written in
 * content.ts, so no picture implies a two-way sync that doesn't exist.
 */
import Link from "next/link";
import { useId, useState } from "react";

import { ArrowRight, CheckCircle2, Info } from "@/components/icons";
import { IntegrationMark } from "@/components/app/integration-mark";
import { AgentMark, AgentName } from "@/components/marketing/agent-mark";
import { panelLabel } from "@/components/marketing/agentic";
import { Badge } from "@/components/ui/badge";
import { CATEGORIES, INTEGRATIONS as CATALOG, type Integration } from "@/lib/app/integrations";
import { INTEGRATIONS } from "@/lib/marketing/content";
import { INTEGRATIONS_PATH, isLive } from "@/lib/marketing/integrations-page";
import { cn } from "@/lib/utils";

export type FeaturedIntegration = Integration & { stays: string; limit: string | null; live: boolean };

/** The featured list joined to the catalog. Throws on an id the catalog doesn't have, so a typo fails the build's tests. */
export function featuredIntegrations(): FeaturedIntegration[] {
  return INTEGRATIONS.featured.map((entry) => {
    const item = CATALOG.find((candidate) => candidate.id === entry.id);
    if (!item) throw new Error(`Featured integration ${entry.id} is not in the catalog`);
    return { ...item, stays: entry.stays, limit: entry.limit, live: isLive(entry.id) };
  });
}

const FEATURED = featuredIntegrations().filter((item) => item.live);
const categoryLabel = (id: Integration["category"]) => CATEGORIES.find((category) => category.id === id)?.label ?? id;
const shortName = (name: string) => name.replace(/ \(formerly OpenPhone\)/, "");

export function IntegrationExplorer() {
  const [selected, setSelected] = useState(0);
  const base = useId();
  const item = FEATURED[selected];

  return (
    <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.1fr)]">
      <ul aria-label="Featured integrations" className="grid grid-cols-2 gap-2 self-start sm:grid-cols-3">
        {FEATURED.map((entry, index) => {
          const on = index === selected;
          return (
            <li key={entry.id}>
              <button
                type="button"
                aria-pressed={on}
                aria-controls={`${base}-detail`}
                onClick={() => setSelected(index)}
                className={cn(
                  "flex h-full min-h-14 w-full items-center gap-2.5 rounded-xl border px-2.5 py-2 text-left transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#6838ef]",
                  on ? "border-[#6838ef]/50 bg-[#eee8ff]" : "border-border bg-card hover:border-[#6838ef]/30",
                )}
              >
                <IntegrationMark id={entry.id} size="sm" className="shrink-0" />
                <span className="min-w-0">
                  <span className="block truncate text-sm font-medium text-strong">{shortName(entry.name)}</span>
                  <span className="block truncate text-[11px] text-muted-foreground">{categoryLabel(entry.category)}</span>
                </span>
              </button>
            </li>
          );
        })}
      </ul>

      <div id={`${base}-detail`} aria-live="polite" className="rounded-2xl border border-border bg-card p-4 sm:p-5 lg:min-h-[27rem]">
        <div className="flex flex-wrap items-center gap-3">
          <IntegrationMark id={item.id} size="lg" />
          <div className="min-w-0 flex-1">
            <h3 className="font-heading text-xl tracking-tight text-strong">{item.name}</h3>
            <p className="text-sm text-muted-foreground">{item.brief}</p>
          </div>
          <Badge variant="success" size="sm">
            Live
          </Badge>
        </div>
        <p className="mt-4 text-sm leading-relaxed text-strong">{item.does}</p>

        <dl className="mt-4 grid gap-4 sm:grid-cols-2">
          <div>
            <dt className={panelLabel}>{INTEGRATIONS.readLabel}</dt>
            <dd>
              <ul className="mt-2 grid gap-1">
                {item.can.map((ability) => (
                  <li key={ability} className="flex items-start gap-2 text-sm text-strong">
                    <CheckCircle2 className="mt-0.5 size-4 shrink-0 text-success" aria-hidden />
                    {ability.charAt(0).toUpperCase() + ability.slice(1)}
                  </li>
                ))}
              </ul>
            </dd>
          </div>
          <div>
            <dt className={panelLabel}>{INTEGRATIONS.agentsLabel}</dt>
            <dd className="mt-2">
              {item.agents.length ? (
                <ul className="flex flex-wrap gap-1.5">
                  {item.agents.map((agent) => (
                    <li key={agent} className="inline-flex items-center gap-1.5 rounded-full border border-border bg-background py-0.5 pr-2.5 pl-0.5">
                      <AgentMark id={agent} size="sm" />
                      <AgentName id={agent} className="text-xs" />
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="text-sm text-muted-foreground">Your team, in Finance or Setup</p>
              )}
            </dd>
          </div>
          <div>
            <dt className={panelLabel}>{INTEGRATIONS.staysLabel}</dt>
            <dd className="mt-2 text-sm leading-relaxed text-strong">{item.stays}</dd>
          </div>
          {item.limit ? (
            <div>
              <dt className={panelLabel}>{INTEGRATIONS.limitsLabel}</dt>
              <dd className="mt-2 flex items-start gap-2 text-sm leading-relaxed text-strong">
                <Info className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden />
                {item.limit}
              </dd>
            </div>
          ) : null}
        </dl>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3 lg:col-span-2">
        <p className="text-xs text-muted-foreground">{INTEGRATIONS.note}</p>
        <Link href={INTEGRATIONS_PATH} className="inline-flex items-center gap-1.5 rounded text-sm font-medium text-[#5126c7] underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#6838ef]">
          {INTEGRATIONS.allLink}
          <ArrowRight className="size-4" aria-hidden />
        </Link>
      </div>
    </div>
  );
}
