"use client";

/**
 * Spotted (docs/prospector/07-watches.md): the view of Accounts for what Prospector's watches found on their own, each
 * with the page it came from, and the four watches themselves. A person decides about each one: add the business, open
 * the bid or the post, or dismiss it. Prospector writes to nobody from here.
 */
import { useMutation } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { useState } from "react";

import { useCompany } from "@/components/app/company";
import { FormError, useRun } from "@/components/app/form";
import { Headline } from "@/components/app/one-answer";
import { useNow } from "@/components/app/use-now";
import { ArrowRight, Loader2, Plus, X } from "@/components/icons";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { SwitchRow } from "@/components/ui/selection";
import { Skeleton } from "@/components/ui/skeleton";
import { whenLabel } from "@/lib/app/format";
import { useStableQuery } from "@/lib/app/stable-query";

import { api } from "../../../../convex/_generated/api";
import { plural, safeLink } from "./shared";

export type Watches = Extract<FunctionReturnType<typeof api.prospectorWatches.view>, { started: true }>;
type Found = Watches["spotted"][number];
type Watch = Watches["watches"][number];

/** A plain date a source gave ("2026-12-14"), without moving it across time zones. */
const day = (date: string) => new Date(`${date}T12:00:00Z`).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });
const dated = (row: Found) => (row.deadline ? `Closes ${day(row.deadline)}` : row.kind === "bids" ? "No closing date given" : row.openedOn ? `Opened ${day(row.openedOn)}` : row.publishedOn ? `Published ${day(row.publishedOn)}` : null);
const OPEN_WORDS: Record<Found["kind"], string> = { openings: "Read the source", bids: "Open the bid", expansions: "Read the source", x_requests: "Open the post" };

export function Spotted() {
  const { companyId } = useCompany();
  const result = useStableQuery(api.prospectorWatches.view, { companyId });
  if (!result)
    return (
      <div className="grid gap-4" aria-busy="true" aria-label="Loading what was spotted">
        <Skeleton className="h-16 max-w-md rounded-2xl" />
        <Skeleton className="h-64 rounded-[1.5rem]" />
      </div>
    );
  if (!result.started) return null;
  return <SpottedView view={result} />;
}

export function SpottedView({ view }: { view: Watches }) {
  const { companyId } = useCompany();
  const add = useMutation(api.prospectorWatches.add);
  const dismiss = useMutation(api.prospectorWatches.dismiss);
  const { busy, error, run } = useRun();
  const on = view.watches.filter((row) => row.on);
  const looking = on.some((row) => row.looking);
  const empty = !on.length ? "Turn on a watch below and what it finds shows here." : looking ? "Looking now. This takes a minute or two." : "Nothing new right now. Each watch looks again on its own.";
  return (
    <div className="grid min-w-0 gap-6">
      <div className="min-w-0">
        <Headline over="Accounts, spotted for you" title={view.spotted.length ? `${plural(view.spotted.length, "thing", "things")} to look at.` : "Nothing waiting."} />
        <FormError message={error} />
        {view.spotted.length ? (
          <ul className="overflow-hidden rounded-[1.5rem] border border-border bg-card shadow-(--elevation-xs)">
            {view.spotted.map((row) => {
              const link = safeLink(row.sourceUrl);
              const when = dated(row);
              return (
                <li key={row.id} className="grid gap-2 border-b border-border px-4 py-3.5 last:border-b-0 sm:px-5">
                  <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
                    <h3 className="min-w-0 text-base leading-tight font-semibold tracking-[-0.015em] break-words text-strong">{row.name}</h3>
                    <Badge size="sm" variant="outline">
                      {row.label}
                    </Badge>
                    {when ? <span className="text-sm text-muted-foreground">{when}</span> : null}
                  </div>
                  <p className="text-sm break-words text-foreground">{row.fact}</p>
                  {row.conflict ? <p className="text-sm text-warning-foreground">{row.conflict}</p> : null}
                  <p className="text-sm break-words text-muted-foreground">{[row.place, row.domain, `From ${row.sourceName}`].filter(Boolean).join(" · ")}</p>
                  <div className="flex flex-wrap items-center gap-2">
                    {row.adds && view.canManage ? (
                      <Button size="sm" disabled={busy} aria-label={`Add ${row.name} to Accounts`} onClick={() => void run(() => add({ companyId, spottedId: row.id }))}>
                        <Plus className="size-4" aria-hidden /> Add to Accounts
                      </Button>
                    ) : null}
                    {link ? (
                      <Button size="sm" variant="outline" render={<a href={link} target="_blank" rel="noopener noreferrer nofollow" />}>
                        {OPEN_WORDS[row.kind]} <ArrowRight className="size-4" aria-hidden />
                      </Button>
                    ) : null}
                    {view.canManage ? (
                      <Button size="sm" variant="ghost" disabled={busy} aria-label={`Dismiss ${row.name}`} onClick={() => void run(() => dismiss({ companyId, spottedId: row.id }))}>
                        <X className="size-4" aria-hidden /> Dismiss
                      </Button>
                    ) : null}
                  </div>
                </li>
              );
            })}
          </ul>
        ) : (
          <p className="rounded-[1.5rem] border border-dashed border-border bg-card px-5 py-8 text-center text-sm text-muted-foreground">{empty}</p>
        )}
      </div>
      <WatchList view={view} />
    </div>
  );
}

function WatchList({ view }: { view: Watches }) {
  const { companyId, timezone } = useCompany();
  const now = useNow();
  const turnOn = useMutation(api.prospectorWatches.turnOn);
  const turnOff = useMutation(api.prospectorWatches.turnOff);
  const { busy, error, run } = useRun();
  const [asking, setAsking] = useState<Watch["kind"] | null>(null);
  const credits = view.ready.ok ? view.ready.credits : null;
  const status = (row: Watch) => (!row.on ? null : row.looking ? "Looking now" : row.why ? row.why : row.lastAt && now ? `Last looked ${whenLabel(row.lastAt, now, timezone)}` : null);
  return (
    <section aria-labelledby="watches" className="grid gap-3">
      <div>
        <h2 id="watches" className="text-base font-semibold text-strong">
          What Prospector watches for
        </h2>
        <p className="mt-0.5 text-sm text-muted-foreground">
          {view.ready.ok ? `Searches the public web and X around ${view.ready.place}. Each look uses ${view.ready.credits} credits from Prospector's monthly limit, whether or not it finds anything.` : view.ready.reason}
        </p>
      </div>
      <FormError message={error} />
      <ul className="overflow-hidden rounded-[1.5rem] border border-border bg-card">
        {view.watches.map((row) => {
          const says = status(row);
          const may = row.on ? view.canManage : view.isOwner && view.ready.ok;
          return (
            <li key={row.kind} className="grid gap-2 border-b border-border px-4 py-3.5 last:border-b-0 sm:px-5">
              <SwitchRow
                title={row.label}
                description={
                  <>
                    {row.blurb}
                    {says ? (
                      <span className="mt-0.5 flex items-center gap-1.5 text-foreground">
                        {row.looking ? <Loader2 className="size-3.5 animate-spin motion-reduce:animate-none" aria-hidden /> : null}
                        {says}
                      </span>
                    ) : null}
                  </>
                }
                checked={row.on}
                disabled={busy || !may}
                onChange={(next) => (next ? setAsking(row.kind) : void run(() => turnOff({ companyId, kind: row.kind })))}
              />
              {asking === row.kind && !row.on && credits !== null ? (
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-muted/50 px-3 py-2.5">
                  <p className="text-sm">
                    Looks now, then every {row.every} days: {credits} credits each time.
                  </p>
                  <span className="flex gap-2">
                    <Button size="sm" variant="ghost" onClick={() => setAsking(null)}>
                      Not now
                    </Button>
                    <Button
                      size="sm"
                      loading={busy}
                      onClick={() =>
                        void run(async () => {
                          await turnOn({ companyId, kind: row.kind });
                          setAsking(null);
                        })
                      }
                    >
                      Turn on
                    </Button>
                  </span>
                </div>
              ) : null}
            </li>
          );
        })}
      </ul>
      {view.ready.ok && !view.isOwner ? <p className="text-sm text-muted-foreground">Only the Owner can turn a watch on, because it spends credits.</p> : null}
    </section>
  );
}
