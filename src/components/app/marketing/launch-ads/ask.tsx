"use client";

/** Marketing › Launch ads, first screen: what work the owner wants, in their words, or an earlier launch to carry on or plan again. */
import { useMutation } from "convex/react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";

import { useCompany } from "@/components/app/company";
import { FormError, TextArea, useRun } from "@/components/app/form";
import { Headline } from "@/components/app/one-answer";
import { ArrowRight } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { useStableQuery } from "@/lib/app/stable-query";
import { cn } from "@/lib/utils";

import { api } from "../../../../../convex/_generated/api";
import type { ServiceKind } from "../../../../../convex/lib/marketing/spec";
import { dollars } from "../shared";
import { card, LAUNCH_PATH, MetaReturn } from "./parts";

const STARTS: { kind: ServiceKind; label: string; words: string }[] = [
  { kind: "residential_recurring", label: "Recurring homes", words: "I want more recurring home cleaning clients. " },
  { kind: "residential_one_time", label: "Deep cleans", words: "I want more deep cleans. " },
  { kind: "move_in_out", label: "Move-outs", words: "I want more move-out cleans. " },
  { kind: "commercial", label: "Commercial walkthroughs", words: "I want more commercial walkthroughs. " },
];
const STATE: Record<string, { words: string; press: string; tone: string }> = {
  attention: { words: "Needs you", press: "Decide", tone: "bg-destructive/10 text-destructive-foreground" },
  on: { words: "On", press: "Open", tone: "bg-success/12 text-success-foreground" },
  scheduled: { words: "Scheduled", press: "Open", tone: "bg-info/12 text-info-foreground" },
  prepared: { words: "Prepared, paused", press: "Launch", tone: "bg-brand-soft text-brand-300" },
  paused: { words: "Paused", press: "Open", tone: "bg-muted text-muted-foreground" },
  over: { words: "Finished", press: "Open", tone: "bg-muted text-muted-foreground" },
  draft: { words: "Draft", press: "Carry on", tone: "bg-muted text-muted-foreground" },
};

export function LaunchHome() {
  const { companyId } = useCompany();
  const router = useRouter();
  const home = useStableQuery(api.marketingLaunches.home, { companyId });
  const start = useMutation(api.marketingLaunches.start);
  const reuse = useMutation(api.marketingLaunches.reuse);
  const { busy, error, run } = useRun();
  const [words, setWords] = useState("");
  const open = (id: string, step?: string) => router.push(`${LAUNCH_PATH}/${id}${step ? `?step=${step}` : ""}`);
  const plan = () => void run(async () => open(await start({ companyId, request: words }), "what"));
  if (home && !home.can.edit)
    return (
      <>
        <Headline over="Marketing" title="Launch ads" />
        <p className={cn(card, "text-sm text-strong")}>{home.reason ?? "An Owner or Manager plans the ads. You can read them here."}</p>
        <Earlier rows={home.launches} />
      </>
    );
  return (
    <div className="grid min-w-0 gap-7">
      <MetaReturn />
      <section aria-labelledby="ask" className="min-w-0">
        <p className="text-sm font-medium text-muted-foreground">Launch ads</p>
        <h1 id="ask" className="mt-1 font-heading text-[2.1rem] leading-[1.04] font-semibold tracking-[-0.045em] text-balance text-strong @2xl/main:text-[3rem]">
          What work do you want more of?
        </h1>
        <form
          className={cn(card, "mt-5 grid gap-4")}
          onSubmit={(event) => {
            event.preventDefault();
            plan();
          }}
        >
          <label className="grid gap-1.5 text-sm font-medium text-strong">
            Say it your way
            <TextArea value={words} onChange={(event) => setWords(event.target.value)} rows={4} maxLength={1000} className="text-base" placeholder="I have room for four more recurring clients in Baltimore. I want to spend about $30 a day for two weeks." />
          </label>
          <div className="flex flex-wrap gap-2" role="group" aria-label="Or start with">
            {STARTS.map((s) => (
              <button key={s.kind} type="button" onClick={() => setWords((now) => (now.trim() ? now : s.words))} className="min-h-11 rounded-full border border-border bg-background px-4 text-sm font-medium text-strong hover:border-brand-500/50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-500">
                {s.label}
              </button>
            ))}
          </div>
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
            <Button type="submit" size="lg" variant="primary" loading={busy} disabled={words.trim().length < 3} className="max-sm:w-full">
              Plan my ads <ArrowRight className="size-4" aria-hidden />
            </Button>
            <p className="text-sm text-muted-foreground">Free. Your services, prices, area and pages are filled in for you. Nothing runs yet.</p>
          </div>
          <FormError message={error} />
        </form>
      </section>
      {home ? <Earlier rows={home.launches} onReuse={(id) => void run(async () => open(await reuse({ companyId, launchId: id }), "plan"))} busy={busy} /> : <Skeleton className="h-28 rounded-[1.75rem]" />}
    </div>
  );
}

type Row = NonNullable<ReturnType<typeof useHome>>["launches"][number];
function useHome() {
  return useStableQuery(api.marketingLaunches.home, { companyId: useCompany().companyId });
}
function Earlier({ rows, onReuse, busy }: { rows: Row[]; onReuse?: (id: Row["id"]) => void; busy?: boolean }) {
  if (!rows.length) return null;
  return (
    <section aria-labelledby="earlier" className="grid gap-3">
      <h2 id="earlier" className="font-heading type-section text-strong">
        Carry on, or run one again
      </h2>
      <ul className="grid gap-2.5">
        {rows.map((row) => {
          const look = STATE[row.state];
          return (
            <li key={row.id} data-launch={row.state} className="flex flex-wrap items-center gap-x-4 gap-y-2.5 rounded-[1.35rem] border border-border bg-card p-3.5 sm:p-4">
              <span className="min-w-0 flex-1 basis-56">
                <span className="flex flex-wrap items-center gap-2">
                  <span className="text-base font-semibold tracking-[-0.015em] text-strong [overflow-wrap:anywhere]">{row.name}</span>
                  <span className={cn("rounded-full px-2 py-0.5 text-xs font-semibold", look.tone)}>{look.words}</span>
                </span>
                <span className="mt-0.5 block text-sm text-muted-foreground">
                  {row.where}. {dollars(row.totalCents)} planned, {row.dates}
                </span>
              </span>
              {onReuse && row.ran ? (
                <Button variant="ghost" disabled={busy} onClick={() => onReuse(row.id)} className="max-sm:h-11">
                  Run it again
                </Button>
              ) : null}
              <Button variant="outline" className="max-sm:h-11" render={<Link href={`${LAUNCH_PATH}/${row.id}`} aria-label={`${look.press}: ${row.name}`} />}>
                {look.press}
              </Button>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
