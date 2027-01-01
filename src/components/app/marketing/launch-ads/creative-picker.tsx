"use client";

/**
 * Launch ads › Choose creative set (docs/marketing/11-ad-creative-sets.md). Shows which ad of the set could run here, which are for
 * download, and what the others wait for. Selestial runs one picture ad on Facebook and Instagram, and a person says which:
 * nothing is picked for them, and nothing that can't run is turned into something that can.
 */
import { useQuery } from "convex/react";
import Link from "next/link";
import { useState } from "react";

import { useCompany } from "@/components/app/company";
import { FormError } from "@/components/app/form";
import { AlertTriangle, CheckCircle2, Download } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { Select } from "@/components/ui/selection";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";

import { api } from "../../../../../convex/_generated/api";
import type { Id } from "../../../../../convex/_generated/dataModel";
import { STYLE_SPECS } from "../../../../../convex/lib/marketing/creative/catalog";
import { card, isMeta, type Editing, type Launch } from "./parts";

const STUDIO = "/app/agents/marketing/content-creative?view=sets";
const TONE: Record<string, string> = { ready: "bg-success/14 text-success-foreground", export_only: "bg-info/12 text-info-foreground", needs_approval: "bg-brand-soft text-brand-300", not_made: "bg-muted text-muted-foreground" };

export function CreativePicker({ launch, editing, can }: { launch: Launch; editing: Editing; can: boolean }) {
  const { companyId } = useCompany();
  const state = useQuery(api.marketingCreativeSets.forLaunch, { companyId, launchId: launch.id });
  const [changing, setChanging] = useState(false);
  const meta = launch.channels.some((c) => isMeta(c.channel));
  if (state === undefined) return <Skeleton className="h-48 rounded-2xl" />;
  if (!state) return null;
  const { set, pick, others } = state;
  const studio = (id?: string, step?: string) => `${STUDIO}${id ? `&set=${id}` : ""}${step ? `&step=${step}` : ""}&launch=${launch.id}`;
  const running = set?.rows.find((r) => r.itemId === pick?.itemId);
  return (
    <section id="creative" aria-labelledby="creative-title" className={cn(card, "grid scroll-mt-24 gap-3.5")}>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <h2 id="creative-title" className="text-base font-semibold text-strong">
            {set ? `From your set: ${set.name}` : "The ad people see"}
          </h2>
          <p className="mt-0.5 text-sm text-muted-foreground">{!set ? "Use one approved photo, or make a set of ads and pick from it." : meta ? "Selestial runs one picture ad here, on this launch's one budget. Pick which." : "Google Search ads are words only. Everything here is for download."}</p>
        </div>
        {set && can ? (
          <Button size="sm" variant="ghost" className="shrink-0 max-sm:h-11" aria-expanded={changing} onClick={() => setChanging(!changing)}>
            {changing ? "Close" : "Change set"}
          </Button>
        ) : null}
      </div>

      {(!set || changing) && can ? (
        <div className="grid gap-2.5">
          {others.length ? <Select aria-label="Choose creative set" value={set?.id ?? null} placeholder="Choose creative set" disabled={editing.busy} onValueChange={(id) => (id ? void editing.edit({ op: "creative_set", setId: id as Id<"marketingCreativeSets"> }).then((ok) => (ok ? setChanging(false) : undefined)) : undefined)} options={others.map((o) => ({ value: o.id, label: o.name, description: `${o.ads} ${o.ads === 1 ? "ad" : "ads"}${o.fromHere ? ", started from this launch" : ""}` }))} /> : null}
          <div className="flex flex-wrap gap-2">
            <Button variant={others.length ? "outline" : "primary"} className="max-sm:h-11 max-sm:w-full" render={<Link href={studio()} />}>
              {others.length ? "Make a new set" : "Choose creative set"}
            </Button>
            {set ? (
              <Button variant="ghost" className="max-sm:h-11" disabled={editing.busy} onClick={() => void editing.edit({ op: "creative_set", setId: null }).then((ok) => (ok ? setChanging(false) : undefined))}>
                Go without a set
              </Button>
            ) : null}
          </div>
        </div>
      ) : null}

      {set && meta && !pick ? (
        <p className="flex gap-2 rounded-2xl bg-brand-500/[.06] dark:bg-brand-500/15 p-3 text-sm text-strong">
          <AlertTriangle className="mt-0.5 size-4 shrink-0 text-brand-300" aria-hidden />
          <span>{set.ready ? `${set.ready} of ${set.rows.length} can run here. Until you pick one, this launch keeps the photo it had, if it had one.` : "None of these can run from Selestial yet. The set is kept, and what is approved can be downloaded."}</span>
        </p>
      ) : null}
      {pick?.newer ? <p className="rounded-2xl bg-brand-soft p-3 text-sm text-strong">This launch keeps version {pick.number}, as approved. A newer version is in the set. Approve it there, then pick it here.</p> : null}

      {set ? (
        <ul className="grid gap-2" role={meta && can ? "radiogroup" : undefined} aria-label="Ads in this set">
          {set.rows.map((r, i) => {
            const on = running?.itemId === r.itemId;
            const { sizes } = r;
            return (
              <li key={r.itemId} data-creative={r.standing} className={cn("grid grid-cols-[4.5rem_minmax(0,1fr)] gap-3 rounded-2xl border p-2.5", on ? "border-brand-500 bg-brand-soft/50 ring-2 ring-brand-500/45" : "border-border")}>
                <span className="block aspect-square overflow-hidden rounded-xl bg-muted">
                  {/* eslint-disable-next-line @next/next/no-img-element -- the finished file or its cover, small */}
                  {r.cover ? <img src={r.cover} alt="" className="size-full object-contain" /> : null}
                </span>
                <span className="grid min-w-0 content-start gap-1">
                  <span className="flex flex-wrap items-center justify-between gap-1.5">
                    <span className="text-sm font-semibold text-strong">
                      {i + 1}. {STYLE_SPECS[r.style].name}
                    </span>
                    <span className={cn("rounded-full px-2 py-0.5 text-xs font-semibold", TONE[r.standing] ?? "bg-warning/15 text-warning-foreground")}>{r.standingWords}</span>
                  </span>
                  <span className="line-clamp-2 text-sm text-foreground">{r.hook}</span>
                  {r.disclosure ? <span className="text-xs text-muted-foreground">Says “{r.disclosure}” on it</span> : null}
                  {r.why ? <span className="text-xs text-muted-foreground">{r.why}</span> : null}
                  {meta && can && sizes.length ? (
                    <span className="mt-1 flex flex-wrap gap-1.5">
                      {sizes.map((s) => {
                        const chosen = on && pick?.size === s.size && pick.number === r.number;
                        return (
                          <Button key={s.size} size="sm" variant={chosen ? "primary" : "outline"} role="radio" aria-checked={chosen} aria-label={`Use ad ${i + 1}, ${STYLE_SPECS[r.style].name}, ${s.label.toLowerCase()} size`} className="max-sm:h-11" disabled={editing.busy || chosen} onClick={() => void editing.edit({ op: "creative", itemId: r.itemId, revisionId: r.revisionId!, size: s.size })}>
                            {chosen ? <CheckCircle2 className="size-4" aria-hidden /> : null}
                            {chosen ? `Chosen, ${s.label.toLowerCase()}` : `Use this, ${s.label.toLowerCase()}`}
                          </Button>
                        );
                      })}
                    </span>
                  ) : null}
                </span>
              </li>
            );
          })}
        </ul>
      ) : null}
      {set ? (
        <div className="flex flex-wrap gap-2">
          <Button size="sm" variant="outline" className="max-sm:h-11" render={<Link href={studio(set.id, "ads")} />}>
            Open the set
          </Button>
          {set.download ? (
            <Button size="sm" variant="ghost" className="max-sm:h-11" render={<Link href={studio(set.id, "use")} />}>
              <Download className="size-4" aria-hidden /> Download {set.download === 1 ? "it" : `all ${set.download}`}
            </Button>
          ) : null}
        </div>
      ) : null}
      <FormError message={editing.error} />
    </section>
  );
}
