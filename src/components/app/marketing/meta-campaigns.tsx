"use client";

/**
 * Results › Meta campaigns (docs/marketing/04-meta-ads.md): the campaigns already in the connected ad account, which of them are
 * followed, and one followed campaign from what it cost to what customers paid. Following changes nothing in Meta. What Meta
 * reported and what the company's own records show are kept apart and labelled; a cost needs both, and one that can't be worked
 * out says why. Every number of ours opens to the people behind it.
 */
import { useMutation } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import Link from "next/link";
import { useState } from "react";

import { BrandMark, IntegrationMark } from "@/components/app/integration-mark";
import { EmptyState } from "@/components/app/agentic";
import { StatusPill, type StatusTone } from "@/components/app/agentic/status";
import { ActionMenu } from "@/components/app/clients/menu";
import { useCompany } from "@/components/app/company";
import { Field, FormError, TextInput, useRun } from "@/components/app/form";
import { VioletPanel } from "@/components/app/one-answer";
import { useNow } from "@/components/app/use-now";
import { AlertTriangle, ArrowLeft, RefreshCw } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { useConfirm } from "@/components/ui/fields";
import { Checkbox, Select } from "@/components/ui/selection";
import { Skeleton } from "@/components/ui/skeleton";
import { whenLabel } from "@/lib/app/format";
import { recordHref } from "@/lib/app/record-link";
import { useStableQuery } from "@/lib/app/stable-query";
import { cn } from "@/lib/utils";

import { api } from "../../../../convex/_generated/api";
import type { Id } from "../../../../convex/_generated/dataModel";
import { CONNECTIONS_PATH, META_CAMPAIGNS_PATH } from "./meta-card";
import { CopyButton, dollars, plural } from "./shared";

type ListView = FunctionReturnType<typeof api.marketingAdCampaigns.list>;
type Row = ListView["campaigns"][number];
type Detail = FunctionReturnType<typeof api.marketingAdCampaigns.detail>;
type Channel = "meta_lead_form" | "meta_to_booking";

const CHANNELS: { value: Channel; label: string }[] = [
  { value: "meta_lead_form", label: "Fill in a form on Facebook or Instagram" },
  { value: "meta_to_booking", label: "Go to my booking page" },
];
const whole = (n: number) => n.toLocaleString("en-US");
/** Money in the ad account's own currency. Never turned into dollars by its sign. */
const spent = (cents: number | null, currency: string | null) => (cents === null ? "—" : !currency || currency === "USD" ? dollars(cents) : `${(cents / 100).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ${currency}`);
const statusTone = (status: Row["status"]): StatusTone => (status === "active" ? "done" : status === "not_found" ? "attention" : "neutral");
const dayWords = (day: string) => new Date(`${day}T12:00:00Z`).toLocaleDateString("en-US", { timeZone: "UTC", month: "short", day: "numeric" });

export function MetaCampaignsView({ campaign }: { campaign: string | null }) {
  return campaign ? <OneCampaign campaignId={campaign as Id<"marketingCampaigns">} /> : <AllCampaigns />;
}

// ── The account ──────────────────────────────────────────────────────────────────────────────────

function AllCampaigns() {
  const { companyId, timezone } = useCompany();
  const now = useNow();
  const data = useStableQuery(api.marketingAdCampaigns.list, { companyId });
  const read = useMutation(api.marketingAdCampaigns.readNow);
  const { busy, error, run } = useRun();
  if (!data) return <Skeleton className="h-96 rounded-[1.75rem]" aria-label="Loading campaigns" />;
  if (!data.connected || !data.account)
    return <EmptyState art="megaphone" title="No ad account to read yet" detail="Connect the ad account your campaigns already run in. Nothing in it is rebuilt or changed." action={<Button render={<Link href={CONNECTIONS_PATH} />}>Open Ad accounts</Button>} />;
  const followed = data.campaigns.filter((c) => c.followed);
  const open = data.campaigns.filter((c) => !c.followed && !c.ignored);
  const ignored = data.campaigns.filter((c) => !c.followed && c.ignored);
  const currency = data.account.currency;
  return (
    <div className="grid min-w-0 gap-5">
      <section aria-label="The ad account" className="flex flex-wrap items-center gap-x-5 gap-y-3 rounded-[1.75rem] border border-border bg-card p-4 shadow-(--elevation-xs) sm:p-5">
        <IntegrationMark id="meta" />
        <div className="min-w-0 flex-[1_1_12rem]">
          <p className="text-base font-semibold text-strong [overflow-wrap:anywhere]">{data.account.name || data.account.id}</p>
          <p className="mt-0.5 text-sm text-muted-foreground">
            {data.reading ? "Reading now." : data.readAt && now ? `Read ${whenLabel(data.readAt, now, timezone)}.` : "Not read yet."} {data.reported ? `${spent(data.reported.spendCents, currency)} across the whole account since ${dayWords(data.since)}.` : "Meta has reported no spending in the last 30 days."}
          </p>
          {data.account.timezone && data.account.timezone !== timezone ? <p className="text-xs text-muted-foreground">Meta counts days in {data.account.timezone.replace(/_/g, " ")}, not your company&apos;s time.</p> : null}
          {data.problem ? <p className="mt-1.5 text-sm font-medium text-strong">{data.problem} What you see is the last good read.</p> : null}
        </div>
        {data.canEdit ? (
          <Button variant="outline" className="max-sm:h-11 max-sm:w-full" loading={busy || data.reading} onClick={() => void run(() => read({ companyId }))}>
            <RefreshCw className="size-4" aria-hidden /> Read now
          </Button>
        ) : null}
        <div className="w-full empty:hidden">
          <FormError message={error} />
        </div>
      </section>
      {followed.length ? (
        <section aria-labelledby="followed" className="min-w-0">
          <h3 id="followed" className="mb-2.5 text-base font-semibold text-strong">You follow</h3>
          <ul className="grid gap-3 @2xl/main:grid-cols-2">
            {followed.map((c) => (
              <li key={c.externalId} className="min-w-0">
                <Link href={`${META_CAMPAIGNS_PATH}&campaign=${c.campaignId}`} className="group grid h-full gap-2.5 rounded-[1.35rem] border border-border bg-card p-4 shadow-(--elevation-xs) transition-colors hover:border-brand-500/45 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-500">
                  <span className="flex flex-wrap items-start justify-between gap-2">
                    <span className="min-w-0 flex-1 text-base leading-tight font-semibold text-strong [overflow-wrap:anywhere]">{c.name}</span>
                    <StatusPill tone={statusTone(c.status)} label={c.statusWords} />
                  </span>
                  <span className="text-sm text-muted-foreground">
                    {c.reported ? `${spent(c.reported.spendCents, currency)} spent, ${whole(c.reported.linkClicks)} link clicks in 30 days` : "No spending reported in 30 days"}
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
      {open.length ? <Follow rows={open} currency={currency} canEdit={data.canEdit} first={!followed.length} /> : data.campaigns.length ? null : <EmptyState art="megaphone" title="No campaigns in this account" detail="When you start one in Meta Ads Manager it shows here after the next read." />}
      {ignored.length ? <Ignored rows={ignored} canEdit={data.canEdit} /> : null}
    </div>
  );
}

/** Campaigns found in the account, chosen by hand. What people do after the ad is suggested from Meta's objective, and can be changed. */
function Follow({ rows, currency, canEdit, first }: { rows: Row[]; currency: string | null; canEdit: boolean; first: boolean }) {
  const { companyId } = useCompany();
  const follow = useMutation(api.marketingAdCampaigns.follow);
  const ignore = useMutation(api.marketingAdCampaigns.ignore);
  const { busy, error, run } = useRun();
  const [picked, setPicked] = useState<Record<string, { channel: Channel; alias: string }>>({});
  const chosen = Object.entries(picked);
  return (
    <section aria-labelledby="found" className="min-w-0 rounded-[1.75rem] border border-border bg-card shadow-(--elevation-xs)">
      <div className="p-4 sm:p-5">
        <h3 id="found" className="text-base font-semibold text-strong">{first ? "Campaigns in your account" : "Not followed"}</h3>
        <p className="mt-0.5 text-sm text-muted-foreground">Following counts who asked, booked and paid. It changes nothing in Meta. Spending of the others is never mixed in.</p>
      </div>
      <ul className="divide-y divide-line-subtle border-t border-line-subtle">
        {rows.map((c) => {
          const pick = picked[c.externalId];
          return (
            <li key={c.externalId} className="grid min-w-0 gap-3 px-4 py-3 sm:px-5">
              <div className="flex min-w-0 items-start gap-3">
                <label className="flex min-w-0 flex-1 cursor-pointer items-start gap-3 py-1">
                  <Checkbox
                    className="mt-0.5"
                    checked={Boolean(pick)}
                    disabled={!canEdit || busy}
                    onCheckedChange={(on) =>
                      setPicked((prev) => {
                        const next = { ...prev };
                        if (on) next[c.externalId] = { channel: c.suggested, alias: "" };
                        else delete next[c.externalId];
                        return next;
                      })
                    }
                  />
                  <span className="min-w-0">
                    <span className="block text-sm font-medium text-strong [overflow-wrap:anywhere]">{c.name}</span>
                    <span className="block text-xs text-muted-foreground">
                      {c.statusWords}
                      {c.reported ? `, ${spent(c.reported.spendCents, currency)} in 30 days` : ", no spending in 30 days"}
                    </span>
                  </span>
                </label>
                {canEdit ? <ActionMenu label={`More for ${c.name}`} actions={[{ label: "Set aside", onSelect: () => void run(() => ignore({ companyId, externalId: c.externalId, ignored: true })) }]} className="max-sm:size-11" /> : null}
              </div>
              {pick ? (
                <div className="grid gap-3 pl-8 @2xl/main:grid-cols-2">
                  <Field label="People who press the ad">
                    <Select value={pick.channel} onValueChange={(value) => value && setPicked({ ...picked, [c.externalId]: { ...pick, channel: value } })} options={CHANNELS} />
                  </Field>
                  {pick.channel === "meta_to_booking" ? (
                    <Field label="Campaign word already in its link" hint="Optional. What follows utm_campaign= in the ad's link.">
                      <TextInput value={pick.alias} maxLength={80} placeholder="office-walkthroughs" onChange={(event) => setPicked({ ...picked, [c.externalId]: { ...pick, alias: event.target.value } })} />
                    </Field>
                  ) : null}
                </div>
              ) : null}
            </li>
          );
        })}
      </ul>
      {canEdit ? (
        <div className="grid gap-3 border-t border-line-subtle p-4 sm:p-5">
          <Button
            size="lg"
            variant="primary"
            className="justify-self-start max-sm:w-full"
            disabled={!chosen.length}
            loading={busy}
            onClick={() =>
              void run(async () => {
                await follow({ companyId, campaigns: chosen.map(([externalId, p]) => ({ externalId, channel: p.channel, ...(p.channel === "meta_to_booking" && p.alias.trim() ? { alias: p.alias } : {}) })) });
                setPicked({});
              })
            }
          >
            {chosen.length ? `Follow ${plural(chosen.length, "campaign")}` : "Follow"}
          </Button>
          <FormError message={error} />
        </div>
      ) : (
        <p className="border-t border-line-subtle p-4 text-sm text-muted-foreground sm:px-5">An Owner or Manager chooses what to follow.</p>
      )}
    </section>
  );
}

function Ignored({ rows, canEdit }: { rows: Row[]; canEdit: boolean }) {
  const { companyId } = useCompany();
  const ignore = useMutation(api.marketingAdCampaigns.ignore);
  const { busy, error, run } = useRun();
  return (
    <details className="rounded-[1.35rem] border border-border bg-card px-4 py-1.5">
      <summary className="flex min-h-11 cursor-pointer items-center text-sm font-semibold text-strong">Set aside ({rows.length})</summary>
      <ul className="grid gap-1 pb-3">
        {rows.map((c) => (
          <li key={c.externalId} className="flex min-h-11 items-center justify-between gap-3 text-sm">
            <span className="min-w-0 text-strong [overflow-wrap:anywhere]">{c.name}</span>
            {canEdit ? <Button size="sm" variant="outline" className="max-sm:h-11" loading={busy} aria-label={`Bring back ${c.name}`} onClick={() => void run(() => ignore({ companyId, externalId: c.externalId, ignored: false }))}>Bring back</Button> : null}
          </li>
        ))}
      </ul>
      <FormError message={error} />
    </details>
  );
}

// ── One campaign ─────────────────────────────────────────────────────────────────────────────────

const FIGURES: Record<Detail["figures"][number]["name"], { label: string; kind: "money" | "share" | "times" }> = {
  cplCents: { label: "Each person who asked", kind: "money" },
  bookingRate: { label: "Asked, then booked", kind: "share" },
  costPerBookingCents: { label: "Each booking", kind: "money" },
  cacCents: { label: "Each new paying customer", kind: "money" },
  roas: { label: "Collected for each $1", kind: "times" },
  ctr: { label: "Saw it, then clicked", kind: "share" },
  cpcCents: { label: "Each link click", kind: "money" },
  qualifiedRate: { label: "Asked, then quoted", kind: "share" },
};
const figureWords = (name: Detail["figures"][number]["name"], value: number | null, currency: string | null) => {
  if (value === null) return "Not known yet";
  const { kind } = FIGURES[name];
  return kind === "money" ? spent(value, currency) : kind === "share" ? `${(value * 100).toLocaleString("en-US", { maximumFractionDigits: value < 0.1 ? 2 : 0 })}%` : `$${value.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
};

function headline(d: Detail): string {
  const o = d.outcomes;
  if (o.newCustomers) return `${plural(o.newCustomers, "new customer")}, ${dollars(o.collectedCents)} collected.`;
  if (o.booked) return `${plural(o.booked, "booking")} so far.`;
  if (o.asked) return `${plural(o.asked, "person", "people")} asked. None booked yet.`;
  return d.reported.spendCents ? "Nobody has asked yet." : "Waiting for its first results.";
}

function OneCampaign({ campaignId }: { campaignId: Id<"marketingCampaigns"> }) {
  const { companyId, timezone } = useCompany();
  const now = useNow();
  const d = useStableQuery(api.marketingAdCampaigns.detail, { companyId, campaignId });
  const unfollow = useMutation(api.marketingAdCampaigns.unfollow);
  const { ask, element } = useConfirm();
  if (!d) return <Skeleton className="h-[32rem] rounded-[1.75rem]" aria-label="Loading the campaign" />;
  const c = d.campaign;
  const r = d.reported;
  const o = d.outcomes;
  const stats: { label: string; value: string; from: string }[] = [
    { label: "Spent", value: spent(r.spendCents, r.currency), from: "Meta" },
    { label: "Asked", value: whole(o.asked), from: "Your records" },
    { label: "Booked", value: whole(o.booked), from: "Your records" },
    { label: "Cleaned", value: whole(o.completed), from: "Your records" },
    { label: "Collected", value: dollars(o.collectedCents), from: "Your records" },
  ];
  return (
    <div className="grid min-w-0 gap-5">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <Link href={META_CAMPAIGNS_PATH} aria-label="Back to Meta campaigns" className="grid size-11 shrink-0 place-items-center rounded-xl text-muted-foreground hover:bg-state-hover hover:text-strong focus-visible:outline-2 focus-visible:outline-brand-500">
          <ArrowLeft className="size-5" aria-hidden />
        </Link>
        <div className="min-w-0 flex-[1_1_12rem]">
          <h3 className="text-xl leading-tight font-semibold tracking-[-0.03em] text-strong [overflow-wrap:anywhere]">{c.name}</h3>
          <p className="text-sm text-muted-foreground">
            <BrandMark words={c.channelWords} className="mr-1.5 -mt-0.5 inline-flex align-middle" />
            {c.channelWords}
            {r.firstDay ? `. ${dayWords(r.firstDay)} to ${dayWords(r.lastDay!)}` : ""}
            {r.readAt && now ? `. Read ${whenLabel(r.readAt, now, timezone)}` : ""}
          </p>
        </div>
        <StatusPill tone={c.state === "ended" ? "neutral" : statusTone(c.platform.status)} label={c.state === "ended" ? "No longer followed" : c.platform.words} />
        {c.external && d.canEdit && c.state === "launched" ? (
          <ActionMenu
            label={`More for ${c.name}`}
            className="max-sm:size-11"
            actions={[
              {
                label: "Stop following",
                onSelect: () => void ask({ title: `Stop following ${c.name}?`, body: "Everyone already counted stays. The campaign keeps running and spending in Meta: turn it off in Ads Manager if you want it to stop.", confirmLabel: "Stop following", cancelLabel: "Keep following", action: () => unfollow({ companyId, campaignId }) }),
              },
            ]}
          />
        ) : null}
      </div>
      <VioletPanel label="From cost to paid work" className="p-5 sm:p-7 @3xl/main:p-9">
        <p className="font-heading text-[2rem] leading-[1.05] font-semibold tracking-[-0.045em] text-balance @2xl/main:text-[2.9rem]">{headline(d)}</p>
        <dl className="mt-6 grid grid-cols-2 gap-x-4 gap-y-5 @2xl/main:grid-cols-5">
          {stats.map((s) => (
            <div key={s.label} className="min-w-0 border-t border-white/35 pt-2.5">
              <dt className="text-sm font-medium">{s.label}</dt>
              <dd className="mt-0.5 font-heading text-2xl font-semibold tracking-[-0.04em] tabular-nums">{s.value}</dd>
              <dd className="text-xs text-white/85">{s.from}</dd>
            </div>
          ))}
        </dl>
      </VioletPanel>
      {r.mixed ? <p className="rounded-2xl bg-warning/10 px-4 py-3 text-sm text-strong">Spending was recorded in more than one currency, so it isn&apos;t added up and no cost is worked out.</p> : null}
      {d.signals.length ? (
        <ul aria-label="Worth acting on" className="grid gap-2.5">
          {d.signals.map((s) => (
            <li key={s.key} className="flex flex-wrap items-start gap-x-3 gap-y-1 rounded-2xl bg-warning/10 px-4 py-3 text-sm text-strong">
              <AlertTriangle className="mt-0.5 size-4 shrink-0 text-warning-foreground" aria-hidden />
              <span className="min-w-0 flex-1">
                <b className="font-semibold">{s.says}</b> {s.do}{" "}
                <Link href={s.href} className="font-medium text-brand-300 underline underline-offset-2">Open</Link>
              </span>
            </li>
          ))}
        </ul>
      ) : null}
      <section aria-labelledby="figures" className="rounded-[1.75rem] border border-border bg-card p-4 shadow-(--elevation-xs) sm:p-6">
        <h4 id="figures" className="text-base font-semibold text-strong">What it costs you</h4>
        <dl className="mt-3 grid gap-x-8 gap-y-3.5 @2xl/main:grid-cols-2">
          {d.figures.map((f) => (
            <div key={f.name} className="grid min-w-0 grid-cols-[minmax(0,1fr)_auto] items-baseline gap-x-4 border-b border-line-subtle pb-3">
              <dt className="text-sm font-medium text-strong">{FIGURES[f.name].label}</dt>
              <dd className={cn("text-right tabular-nums", f.value === null ? "text-sm text-muted-foreground" : "text-lg font-semibold text-strong")}>{figureWords(f.name, f.value, r.currency)}</dd>
              <dd className="col-span-2 text-xs text-muted-foreground">{f.why ?? f.means}</dd>
            </div>
          ))}
        </dl>
        {r.platformLeads !== null ? <p className="mt-3 text-sm text-muted-foreground">Meta itself counts {plural(r.platformLeads, "lead")}. It can differ from yours and is never added to them.</p> : null}
      </section>
      <People d={d} timezone={timezone} />
      <LinkAndSettings d={d} campaignId={campaignId} />
      {d.adSets.length || d.ads.length ? <Parts d={d} /> : null}
      {element}
    </div>
  );
}

const personState = (p: Detail["people"][number]): string =>
  p.collectedCents > 0 ? `Paid ${dollars(p.collectedCents)}${p.refundedCents ? ` after ${dollars(p.refundedCents)} back` : ""}${p.firstTime ? ", first time" : ""}` : p.payments ? "Paid, all given back" : p.bookings.some((b) => b.status !== "cancelled") ? (p.bookings.some((b) => b.status === "completed") ? "Cleaned, not paid yet" : "Booked") : p.bookings.length ? "Booking cancelled" : p.walkthrough ? "Asked for a walkthrough" : p.requested ? "Asked for a quote" : p.kind === "inquiry" ? (p.qualified ? "Quoted" : "Asked") : "Looked, didn't finish";

function People({ d, timezone }: { d: Detail; timezone: string }) {
  const now = useNow();
  const people = d.people.filter((p) => p.kind === "inquiry" || p.requested || p.bookings.length > 0);
  const lookers = d.people.length - people.length;
  return (
    <section aria-labelledby="people" className="min-w-0 rounded-[1.75rem] border border-border bg-card shadow-(--elevation-xs)">
      <div className="p-4 sm:px-6 sm:py-5">
        <h4 id="people" className="text-base font-semibold text-strong">The people behind the numbers</h4>
        <p className="text-sm text-muted-foreground">
          {d.outcomes.cancelled ? `${plural(d.outcomes.cancelled, "booking")} cancelled. ` : ""}
          {d.outcomes.walkthroughs ? `${plural(d.outcomes.walkthroughs, "walkthrough")} asked for, not counted as bookings. ` : ""}
          {d.outcomes.refundedCents ? `${dollars(d.outcomes.refundedCents)} was refunded and is taken off. ` : ""}
          {d.returned ? `${plural(d.returned, "person", "people")} came back through another ad; the first one keeps the credit.` : ""}
        </p>
      </div>
      {people.length ? (
        <ul className="divide-y divide-line-subtle border-t border-line-subtle">
          {people.map((p) => (
            <li key={p.id} className="flex min-w-0 flex-wrap items-baseline justify-between gap-x-4 gap-y-0.5 px-4 py-3 text-sm sm:px-6">
              {p.opportunityId ? (
                <Link href={recordHref("opportunity", p.opportunityId)} className="min-w-0 font-medium text-strong underline-offset-2 [overflow-wrap:anywhere] hover:underline focus-visible:outline-2 focus-visible:outline-brand-500">{p.name}</Link>
              ) : (
                <span className="min-w-0 font-medium text-strong [overflow-wrap:anywhere]">{p.name}</span>
              )}
              <span className="text-strong">{personState(p)}</span>
              <span className="w-full text-xs text-muted-foreground">
                {now ? `${p.kind === "inquiry" ? "Asked" : "Arrived"} ${whenLabel(p.at, now, timezone)}` : ""}
                {p.kind === "inquiry" ? (p.responseMinutes === null ? ". No reply yet" : `. First reply in ${plural(p.responseMinutes, "minute")}`) : ". On your booking page"}
              </span>
            </li>
          ))}
        </ul>
      ) : (
        <p className="border-t border-line-subtle px-4 py-4 text-sm text-muted-foreground sm:px-6">Nobody has asked through this campaign yet.</p>
      )}
      {lookers || d.capped ? (
        <p className="border-t border-line-subtle px-4 py-3 text-xs text-muted-foreground sm:px-6">
          {lookers ? `${plural(lookers, "visitor")} opened your page and didn't finish. ` : ""}
          {d.capped ? "Only the newest 300 are counted here." : ""}
        </p>
      ) : null}
    </section>
  );
}

function LinkAndSettings({ d, campaignId }: { d: Detail; campaignId: Id<"marketingCampaigns"> }) {
  const { companyId } = useCompany();
  const setAlias = useMutation(api.marketingAdCampaigns.setAlias);
  const { busy, error, run } = useRun();
  const [alias, setWord] = useState(d.campaign.alias ?? "");
  const [saved, setSaved] = useState(false);
  if (d.campaign.channel !== "meta_to_booking") return null;
  return (
    <section aria-labelledby="link" className="grid min-w-0 gap-4 rounded-[1.75rem] border border-border bg-card p-4 shadow-(--elevation-xs) sm:p-6">
      <div>
        <h4 id="link" className="text-base font-semibold text-strong">The tracked link</h4>
        <p className="text-sm text-muted-foreground">Bookings and walkthrough requests count for this campaign when people arrive through it.</p>
      </div>
      {d.link ? (
        <dl className="grid min-w-0 gap-3">
          {[
            { label: "Website URL, for a new ad", value: d.link.url },
            { label: "URL parameters, for an ad that already goes to your page", value: d.link.parameters },
          ].flatMap((row) => (row.value ? [{ ...row, value: row.value }] : [])).map((row) => (
            <div key={row.label} className="grid min-w-0 gap-1">
              <dt className="text-sm font-medium text-strong">{row.label}</dt>
              <dd className="flex min-w-0 items-start justify-between gap-3 rounded-xl bg-muted/60 px-3.5 py-2.5">
                <code className="min-w-0 text-xs text-strong [overflow-wrap:anywhere]">{row.value}</code>
                <CopyButton value={row.value} label="Copy" className="max-sm:h-11" />
              </dd>
            </div>
          ))}
          <p className="text-xs text-muted-foreground">Paste the parameters in Ads Manager, on the ad, under Tracking › URL parameters. Changing a running ad can send it back to Meta&apos;s review.</p>
        </dl>
      ) : (
        <p className="text-sm text-strong">
          You have no published booking form to send people to. <Link href="/app/agents/sales/booking-forms" className="font-medium text-brand-300 underline underline-offset-2">Open Booking Forms</Link>
        </p>
      )}
      {d.canEdit ? (
        <form
          className="flex flex-wrap items-end gap-2.5 border-t border-line-subtle pt-4"
          onSubmit={(event) => {
            event.preventDefault();
            setSaved(false);
            void run(async () => {
              await setAlias({ companyId, campaignId, alias });
              setSaved(true);
            });
          }}
        >
          <Field label="Campaign word already in the ad's link" hint="Use this to leave the ad as it is. What follows utm_campaign=." className="flex-[1_1_16rem]">
            <TextInput value={alias} maxLength={80} onChange={(event) => { setWord(event.target.value); setSaved(false); }} />
          </Field>
          <Button type="submit" variant="outline" className="max-sm:h-11 max-sm:w-full" loading={busy} disabled={alias.trim() === (d.campaign.alias ?? "")}>Save</Button>
          {saved ? <p role="status" className="w-full text-sm text-success-foreground">Saved.</p> : null}
          <div className="w-full empty:hidden"><FormError message={error} /></div>
        </form>
      ) : null}
    </section>
  );
}

function Parts({ d }: { d: Detail }) {
  const table = (title: string, rows: Detail["ads"]) =>
    rows.length ? (
      <div className="min-w-0">
        <h5 className="text-sm font-semibold text-strong">{title}</h5>
        <ul className="mt-1 divide-y divide-line-subtle">
          {rows.map((row) => (
            <li key={row.id} className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-0.5 py-2.5 text-sm">
              <span className="min-w-0 font-medium text-strong [overflow-wrap:anywhere]">{row.name || row.id}</span>
              <span className="text-muted-foreground tabular-nums">
                {spent(row.spendCents, d.reported.currency)} · {plural(row.linkClicks, "link click")} · {plural(row.platformLeads, "lead")} by Meta&apos;s count
              </span>
            </li>
          ))}
        </ul>
      </div>
    ) : null;
  return (
    <details className="rounded-[1.75rem] border border-border bg-card px-4 py-2 shadow-(--elevation-xs) sm:px-6">
      <summary className="flex min-h-11 cursor-pointer items-center text-base font-semibold text-strong">Ad sets and ads, as Meta reports them</summary>
      <div className="grid gap-5 pb-4">
        {table("Ad sets", d.adSets)}
        {table("Ads", d.ads)}
        {d.reported.attribution.length ? <p className="text-xs text-muted-foreground">Meta credits its own leads with: {d.reported.attribution.join(", ").replace(/_/g, " ")}. Your records don&apos;t use that.</p> : null}
      </div>
    </details>
  );
}

/** Where a launched Meta campaign is followed from cost to paid work, for the campaign's own page. Null for any other. */
export const costToPaidHref = (campaignId: string, channel: string | null, state: string): string | null => ((channel === "meta_lead_form" || channel === "meta_to_booking") && (state === "launched" || state === "ended") ? `${META_CAMPAIGNS_PATH}&campaign=${campaignId}` : null);
