"use client";

/**
 * Running an approved Meta campaign through Selestial (docs/marketing/04-meta-ads.md, "Paid campaigns"), on the campaign's Launch
 * page. Shown only where the deployment offers it; everywhere else the launch package is the way. The Owner reads exactly what
 * will be made, has it made paused, sets what it may spend, and turns it on: three presses. "Running" and "paused" are said only once
 * Meta confirmed them, and a pause nobody could confirm says so, with the way to stop it by hand.
 */
import { useMutation, useQuery } from "convex/react";
import Link from "next/link";
import { useState } from "react";

import { IntegrationMark } from "@/components/app/integration-mark";
import { useCompany } from "@/components/app/company";
import { Field, FormError, useRun } from "@/components/app/form";
import { Parts } from "@/components/app/sales/look";
import { useNow } from "@/components/app/use-now";
import { AlertTriangle, ExternalLink, PauseCircleIcon, Play, ShieldCheck } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { Checkbox, Select } from "@/components/ui/selection";
import { Skeleton } from "@/components/ui/skeleton";
import { whenLabel } from "@/lib/app/format";
import { useStableQuery } from "@/lib/app/stable-query";
import { calendarDate } from "@/lib/app/finance";

import { api } from "../../../../convex/_generated/api";
import type { Id } from "../../../../convex/_generated/dataModel";
import { CONNECTIONS_PATH } from "./meta-card";
import { dollars } from "./shared";

const LOG: Record<string, string> = { asked: "Asking Meta", confirmed: "Meta confirmed", uncertain: "Answer lost", failed: "Refused" };

export function RunInMeta({ campaignId, approved, lead, onLimit }: { campaignId: Id<"marketingCampaigns">; approved: boolean; lead: boolean; onLimit: () => void }) {
  const { companyId, role, timezone } = useCompany();
  const now = useNow();
  const [formId, setFormId] = useState<string | null>(null);
  const [notSpecial, setNotSpecial] = useState(false);
  const data = useStableQuery(api.marketingExecution.campaign, { companyId, campaignId });
  const ops = useQuery(api.marketingMetaAds.operations, { companyId, campaignId });
  const preview = useStableQuery(api.marketingMetaAds.preview, { companyId, campaignId, notSpecial, ...(formId ? { formId: formId as Id<"marketingLeadForms"> } : {}) });
  const create = useMutation(api.marketingMetaAds.createPaused);
  const step = useMutation(api.marketingExecution.campaignStep);
  const pause = useMutation(api.marketingExecution.pauseCampaign);
  const { busy, error, run } = useRun();
  const e = data?.execution ?? null;
  // Where Selestial doesn't run Meta campaigns there is nothing to show: the launch package below is the whole of it.
  if (!data || !preview || (!preview.offered && !e)) return null;
  const owner = role === "owner";
  const manages = owner || role === "manager";
  const auth = data.authorization;
  const live = e?.state === "active";
  const unsure = ops?.pause === "unconfirmed";
  const title = unsure ? "Meta hasn't confirmed the pause." : ops?.pause === "pending" ? "Asking Meta to pause it." : live ? "It's running." : e?.state === "paused" ? (auth ? "Ready to turn on." : "Set what it may spend.") : e?.state === "creating" ? "Meta is making it." : e?.state === "failed" ? "Meta couldn't make it." : "Let Selestial set it up.";
  const steps = [
    { label: "Make it, paused", done: Boolean(e && (e.state === "paused" || e.state === "active")) },
    { label: "Set the limit", done: Boolean(auth) },
    { label: "Turn it on", done: live },
  ];
  const canMake = owner && (!e || e.state === "failed");
  const v = preview.view;
  return (
    <section aria-labelledby="run-meta" className="grid min-w-0 gap-5 rounded-[1.75rem] border border-border bg-card p-4 shadow-(--elevation-xs) sm:p-6">
      <div>
        <p className="flex items-center gap-2 text-sm font-medium text-muted-foreground">
          <IntegrationMark id="meta" size="sm" /> Meta, through Selestial{preview.simulated ? " (simulated)" : ""}
        </p>
        <h2 id="run-meta" className="mt-1 font-heading text-[1.9rem] leading-tight font-semibold tracking-[-0.045em] text-balance text-strong @2xl/main:text-[2.5rem]">
          {title}
        </h2>
        <p className="mt-1.5 text-sm text-muted-foreground">
          {unsure ? "It may still be spending. Selestial keeps asking. To be sure now, turn it off in Ads Manager yourself." : e ? `${dollars(e.dailyCents)} a day. Approving the campaign authorized no spending.` : "Approving the campaign authorized no spending. Or set it up by hand from the package below."}
        </p>
      </div>
      <Parts label="To get it running" parts={steps.map((row) => row.label)} done={steps.map((row) => row.done)} current={steps.findIndex((row) => !row.done)} />
      {canMake ? (
        <div className="grid min-w-0 gap-4">
          {lead && preview.forms.length ? (
            <Field label="Instant Form" className="max-w-md">
              <Select value={formId} onValueChange={setFormId} options={preview.forms.map((f) => ({ value: f.id, label: f.name }))} placeholder="Choose the form" />
            </Field>
          ) : null}
          <label className="flex max-w-2xl items-start gap-3 text-sm text-strong">
            <Checkbox className="mt-0.5" checked={notSpecial} onCheckedChange={setNotSpecial} />
            <span>This ad sells cleaning. It isn&apos;t about jobs, housing, credit, insurance, politics or social issues, which Meta has separate rules for.</span>
          </label>
          {preview.problem ? (
            <p className="rounded-xl bg-muted/60 px-3.5 py-2.5 text-sm text-strong">
              {preview.problem} <Link href={CONNECTIONS_PATH} className="font-medium text-brand-300 underline underline-offset-2">Open Ad accounts</Link>
            </p>
          ) : null}
          {v ? (
            <div className="grid min-w-0 gap-4 rounded-[1.35rem] border border-border p-4 @3xl/main:grid-cols-[minmax(0,1fr)_14rem]">
              <dl className="grid min-w-0 gap-2.5 text-sm">
                {(
                  [
                    ["Ad account", `${v.account} (…${v.accountId.slice(-4)})`],
                    ["Page", v.page],
                    ["Campaign", v.campaign],
                    ["Aims for", v.objective],
                    ["Who sees it", v.audience],
                    ["Daily budget", `${dollars(v.dailyCents)} ${v.currency}`],
                    ["Dates", `${v.startsOn ? calendarDate(v.startsOn) : "When you turn it on"} to ${v.endsOn ? calendarDate(v.endsOn) : "the end of your spending limit"}`],
                    ["Text", v.message],
                    ["Headline", v.headline],
                    ["Leads to", v.destination],
                  ] as const
                ).map(([label, value]) => (
                  <div key={label} className="grid gap-x-4 @2xl/main:grid-cols-[8rem_minmax(0,1fr)]">
                    <dt className="text-muted-foreground">{label}</dt>
                    <dd className="font-medium whitespace-pre-wrap text-strong [overflow-wrap:anywhere]">{value}</dd>
                  </div>
                ))}
              </dl>
              {/* The picture Meta will fetch: a short-lived address of the company's own file, so it is shown as it is. */}
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={v.pictureUrl} alt="The picture this ad uses" className="aspect-square w-full max-w-56 rounded-xl object-cover" />
              <ul className="grid list-disc gap-1 pl-5 text-sm text-muted-foreground @3xl/main:col-span-2">
                {v.limits.map((line) => (
                  <li key={line}>{line}</li>
                ))}
              </ul>
            </div>
          ) : null}
        </div>
      ) : null}
      <div className="flex flex-wrap gap-2.5">
        {canMake ? (
          <Button size="lg" variant="primary" className="max-sm:flex-1" disabled={!approved || !notSpecial || !preview.key} loading={busy} onClick={() => void run(() => create({ companyId, campaignId, notSpecial, key: preview.key!, ...(formId ? { formId: formId as Id<"marketingLeadForms"> } : {}) }))}>
            Make it in Meta, paused
          </Button>
        ) : null}
        {e?.state === "paused" && owner && auth ? (
          <Button size="lg" variant="primary" className="max-sm:flex-1" loading={busy} onClick={() => void run(() => step({ companyId, campaignId, kind: e.pausedBy === "marketing" ? "resume" : "activate" }))}>
            <Play className="size-4" aria-hidden /> Turn it on
          </Button>
        ) : null}
        {live && manages ? (
          <Button size="lg" variant={unsure ? "primary" : "outline"} className="max-sm:flex-1" loading={busy || ops?.pause === "pending"} onClick={() => void run(() => pause({ companyId, campaignId }))}>
            <PauseCircleIcon className="size-4" aria-hidden /> {unsure ? "Ask again to pause" : "Pause it"}
          </Button>
        ) : null}
        {e && e.state !== "failed" ? (
          <Button size="lg" variant={e.state === "paused" && owner && !auth ? "primary" : "outline"} className="max-sm:flex-1" onClick={onLimit}>
            <ShieldCheck className="size-4" aria-hidden /> {auth ? "Spending limit" : owner ? "Set the spending limit" : "See the spending limit"}
          </Button>
        ) : null}
        {ops ? (
          <Button size="lg" variant={unsure ? "outline" : "ghost"} className="max-sm:flex-1" render={<a href={ops.adsManager} target="_blank" rel="noreferrer noopener" />}>
            <ExternalLink className="size-4" aria-hidden /> See it in Ads Manager
          </Button>
        ) : null}
      </div>
      {!owner && !live ? <p className="text-sm text-muted-foreground">Only the Owner makes it, allows spending and turns it on.</p> : null}
      <FormError message={error} />
      {data.findings.length ? (
        <ul className="grid gap-1.5">
          {data.findings.map((f) => (
            <li key={f.key} className="flex items-start gap-2 rounded-xl bg-warning/10 px-3.5 py-2.5 text-sm text-strong">
              <AlertTriangle className="mt-0.5 size-4 shrink-0 text-warning-foreground" aria-hidden /> {f.says}
            </li>
          ))}
        </ul>
      ) : null}
      {ops?.log.length ? (
        <details className="border-t border-line-subtle pt-3">
          <summary className="flex min-h-11 cursor-pointer items-center text-sm font-semibold text-strong">What Selestial asked Meta for</summary>
          <ul className="mt-1 grid gap-2 text-sm">
            {ops.log.map((row) => (
              <li key={row.id} className="flex flex-wrap justify-between gap-x-4 text-strong">
                <span className="min-w-0 [overflow-wrap:anywhere]">
                  {row.detail || row.kind}
                  {row.problem ? <span className="block text-muted-foreground">{row.problem}</span> : null}
                </span>
                <span className="text-muted-foreground">
                  {LOG[row.state] ?? row.state}
                  {now ? `, ${whenLabel(row.at, now, timezone)}` : ""}
                </span>
              </li>
            ))}
          </ul>
        </details>
      ) : null}
    </section>
  );
}

/** Where a Meta launch package starts: whether Selestial already reads this account, and the way to connect it. */
export function MetaReadiness({ lead }: { lead: boolean }) {
  const { companyId } = useCompany();
  const data = useStableQuery(api.marketingMetaAccess.overview, { companyId });
  if (data === undefined) return <Skeleton className="h-16 rounded-2xl" />;
  const of = (key: "reporting" | "leads") => data.capabilities.find((c) => c.key === key);
  const wanted = [of("reporting"), ...(lead ? [of("leads")] : [])].flatMap((c) => (c && c.state !== "active" ? [c] : []));
  if (!wanted.length) return null;
  return (
    <p className="rounded-2xl bg-muted/60 px-4 py-3 text-sm text-strong">
      {wanted.map((c) => `${c.title}: ${c.words.toLowerCase()}.`).join(" ")} {lead ? "Without them, import the leads file and the results file by hand." : "Without it, enter results by hand or import a file."}{" "}
      <Link href={CONNECTIONS_PATH} className="font-medium text-brand-300 underline underline-offset-2">
        Set up Meta
      </Link>
    </p>
  );
}
