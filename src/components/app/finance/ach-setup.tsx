"use client";

/**
 * Finance › Team Pay › Pay run › Set up bank transfers. Each step says what is true now and the one next thing to do.
 * The balance is what Stripe last confirmed, with when, or "Balance unavailable": never a guess. Nothing here moves
 * money, and nobody is asked for an API key or a bank number.
 */
import { useMutation, useQuery } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { useEffect, useRef, useState } from "react";

import { useCompany } from "@/components/app/company";
import { FormError, useRun } from "@/components/app/form";
import { useNow } from "@/components/app/use-now";
import { CheckCircle2, CircleDashed, Clock, ExternalLink, RefreshCw, Wallet } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { Disclosure } from "@/components/ui/fields";
import { Skeleton } from "@/components/ui/skeleton";
import { moment, usd } from "@/lib/app/finance";
import { useQuietly } from "@/lib/app/report-failure";
import { cn } from "@/lib/utils";

import { api } from "../../../../convex/_generated/api";
import { Chip, eyebrow } from "./kit";

export type AchSetupView = FunctionReturnType<typeof api.payAch.setup>;
type Step = AchSetupView["steps"][number];

/** Asks Stripe again, and says why not when it wasn't asked. */
export function useAchRefresh() {
  const { companyId } = useCompany();
  const refresh = useMutation(api.payAch.refresh);
  const { busy, error, run } = useRun();
  const [note, setNote] = useState<string | null>(null);
  const check = () => run(async () => setNote((await refresh({ companyId })).words));
  return { busy, error: error ?? note, check };
}

export function AchSetup() {
  const { companyId, timezone } = useCompany();
  const quietly = useQuietly();
  const now = useNow();
  const data = useQuery(api.payAch.setup, now ? { companyId, asOf: now } : "skip");
  const refresh = useMutation(api.payAch.refresh);
  const again = useAchRefresh();
  const asked = useRef(false);
  const [open, setOpen] = useState<boolean | null>(null);
  const wanting = data?.configured === true && data.balance?.ok !== true;

  // Opening a pay run asks Stripe once, so the balance shown is recent without anyone pressing anything.
  useEffect(() => {
    if (!wanting || asked.current) return;
    asked.current = true;
    quietly(refresh({ companyId }), "finance.ach.refresh");
  }, [wanting, refresh, companyId, quietly]);

  if (!data) return <Skeleton className="h-24 rounded-2xl" />;
  const left = data.steps.filter((s) => s.state !== "done").length;
  const shown = open ?? (data.configured && !data.ready);
  return (
    <section aria-label="Bank transfers" className="overflow-hidden rounded-2xl border border-brand-500/20 bg-card">
      <div className="flex flex-wrap items-center gap-x-5 gap-y-3 bg-brand-500/5 px-4 py-4 sm:px-5">
        <div className="min-w-0 flex-1 basis-56">
          <h2 className="flex flex-wrap items-center gap-2 font-heading text-base tracking-tight text-strong">
            <Wallet className="size-4 text-brand-600" aria-hidden /> Bank transfers from your own Stripe account
            {data.sandbox ? <Chip tone="warning">Sandbox</Chip> : null}
          </h2>
          <p className="mt-0.5 text-xs text-muted-foreground">{data.ready ? "Ready. You approve every run; nothing is sent by itself." : data.configured ? `${left} step${left === 1 ? "" : "s"} left before you can send.` : "Pay contractors by ACH from your company's money. You can still pay them yourself and record it."}</p>
        </div>
        {data.balance ? <Balance balance={data.balance} timezone={timezone} /> : null}
        <span className="flex flex-wrap gap-2">
          {data.configured ? (
            <Button size="sm" variant="secondary" loading={again.busy} onClick={() => void again.check()}>
              <RefreshCw aria-hidden /> Check with Stripe
            </Button>
          ) : null}
          <Button size="sm" variant={data.configured ? "ghost" : "secondary"} aria-expanded={shown} aria-controls="ach-steps" onClick={() => setOpen(!shown)}>
            {shown ? "Hide setup" : data.ready ? "Setup" : data.configured ? "Continue setup" : "What's needed"}
          </Button>
        </span>
        <span className="basis-full empty:hidden"><FormError message={again.error} /></span>
      </div>
      {shown ? (
        <div id="ach-steps" className="grid gap-4 border-t border-border px-4 py-4 sm:px-5">
          <ol className="grid gap-0">
            {data.steps.map((step) => <StepRow key={step.id} step={step} />)}
          </ol>
          {data.contractors.length ? (
            <Disclosure variant="plain" title="Contractors" summary={`${data.contractors.filter((c) => c.ready).length} of ${data.contractors.length} ready`} defaultOpen={data.configured && data.contractors.some((c) => !c.ready)}>
              <ul className="grid gap-1.5 pt-1">
                {data.contractors.map((c) => (
                  <li key={c.cleanerId} className="flex flex-wrap items-start justify-between gap-x-3 gap-y-1 rounded-xl border border-border px-3 py-2 text-sm">
                    <span className="min-w-0">
                      <span className="font-medium text-strong">{c.name}</span>
                      <span className="block text-xs text-muted-foreground">{c.words} {c.next}</span>
                    </span>
                    <Chip tone={c.ready ? "success" : "warning"}>{c.ready ? c.bank : "Not ready"}</Chip>
                  </li>
                ))}
              </ul>
            </Disclosure>
          ) : null}
          <p className="text-xs text-muted-foreground">
            {data.pilot}
            {data.limits ? ` A run can be up to ${usd(data.limits.runCents)}, including a ${usd(data.limits.bufferPerTransferCents)} fee buffer for each transfer.` : ""}
          </p>
        </div>
      ) : null}
    </section>
  );
}

function Balance({ balance, timezone }: { balance: NonNullable<AchSetupView["balance"]>; timezone: string }) {
  return (
    <dl className="flex flex-wrap items-end gap-x-6 gap-y-2" aria-label="Your Stripe balance">
      <div>
        <dt className={eyebrow}>Cleared balance</dt>
        <dd className={cn("mt-1 font-heading text-xl leading-none tabular-nums", balance.ok ? "text-strong" : "text-warning-foreground")}>{balance.ok ? usd(balance.availableCents) : "Balance unavailable"}</dd>
        <dd className="mt-1 text-xs text-muted-foreground">{balance.checkedAt ? `Checked ${moment(balance.checkedAt, timezone, true)}` : "Not checked yet"}</dd>
      </div>
      {balance.ok && balance.inboundPendingCents !== null ? (
        <div>
          <dt className={eyebrow}>Still clearing</dt>
          <dd className="mt-1 font-heading text-xl leading-none tabular-nums text-muted-foreground">{usd(balance.inboundPendingCents)}</dd>
          <dd className="mt-1 text-xs text-muted-foreground">Can&apos;t be sent yet</dd>
        </div>
      ) : null}
    </dl>
  );
}

const STEP_LOOK = { done: { icon: CheckCircle2, className: "text-success-foreground", word: "Done" }, action: { icon: CircleDashed, className: "text-brand-600", word: "To do" }, waiting: { icon: Clock, className: "text-muted-foreground", word: "Waiting" } } as const;

function StepRow({ step }: { step: Step }) {
  const look = STEP_LOOK[step.state];
  return (
    <li className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 border-t border-border py-3 first:border-t-0 first:pt-0">
      <look.icon className={cn("mt-0.5 size-4", look.className)} aria-hidden />
      <div className="min-w-0">
        <p className="flex flex-wrap items-baseline gap-x-2 text-sm font-medium text-strong">
          {step.title} <span className={cn("text-xs font-medium", look.className)}>{look.word}</span>
        </p>
        <p className="text-sm text-muted-foreground">{step.words}</p>
        {step.next || step.link ? (
          <p className="mt-0.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-strong">
            {step.next ? <span>{step.next}</span> : null}
            {step.link ? (
              <a href={step.link.href} target="_blank" rel="noreferrer" className="inline-flex min-h-6 items-center gap-1 font-medium text-brand-600 underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-brand-500">
                {step.link.label} <ExternalLink className="size-3.5" aria-hidden /> <span className="sr-only">(opens in a new tab)</span>
              </a>
            ) : null}
          </p>
        ) : null}
      </div>
    </li>
  );
}
