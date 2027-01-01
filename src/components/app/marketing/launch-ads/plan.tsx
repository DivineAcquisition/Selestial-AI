"use client";

/** Launch ads, first screen's summary and the second screen: what Selestial understood, then the campaign it would run. */
import { useQuery } from "convex/react";
import Link from "next/link";
import { useState, type ReactNode } from "react";

import { IntegrationMark } from "@/components/app/integration-mark";
import { useCompany } from "@/components/app/company";
import { Field, FormError, TextArea, TextInput } from "@/components/app/form";
import { ArrowRight } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { Select } from "@/components/ui/selection";
import { Skeleton } from "@/components/ui/skeleton";
import { longDay } from "@/lib/app/format";
import { cn } from "@/lib/utils";

import { api } from "../../../../../convex/_generated/api";
import { SERVICE_KIND_WORDS, SERVICE_KINDS } from "../../../../../convex/lib/marketing/spec";
import { AdStage } from "../look";
import { campaignPath, dollars } from "../shared";
import { CreativePicker } from "./creative-picker";
import { card, ChangeBox, Fact, isMeta, Preview, wasOf, type Editing, type Launch, type LaunchChannel, type Step } from "./parts";

export const title = "font-heading text-[2.1rem] leading-[1.04] font-semibold tracking-[-0.045em] text-balance text-strong @2xl/main:text-[3rem]";
const asCents = (value: string) => Math.round(Number(value.replace(/[$,\s]/g, "")) * 100);
const list = (value: string) => value.split(/[\n,]+/).map((v) => v.trim()).filter(Boolean);
const areaWords = (c: LaunchChannel | undefined) => (!c ? "None" : [...c.area.cities, c.area.postalCodes.length ? `${c.area.postalCodes.length} ZIP code${c.area.postalCodes.length === 1 ? "" : "s"} you serve` : ""].filter(Boolean).join(", ") || "None");

function Small({ children, onSubmit, busy, disabled }: { children: ReactNode; onSubmit: () => void; busy: boolean; disabled?: boolean }) {
  return (
    <form
      className="grid gap-3"
      onSubmit={(event) => {
        event.preventDefault();
        onSubmit();
      }}
    >
      {children}
      <Button type="submit" size="sm" variant="primary" loading={busy} disabled={disabled} className="justify-self-start max-sm:h-11 max-sm:w-full">
        Save
      </Button>
    </form>
  );
}

function BudgetForm({ launch, editing, close }: { launch: Launch; editing: Editing; close: () => void }) {
  const [basis, setBasis] = useState<"daily" | "total">(launch.plan.askedTotalCents !== null ? "total" : "daily");
  const [amount, setAmount] = useState(String((basis === "total" ? (launch.plan.askedTotalCents ?? launch.plan.totalCents) : launch.plan.dailyCents) / 100));
  const [hard, setHard] = useState(launch.brief.hardLimit);
  return (
    <Small busy={editing.busy} disabled={!(asCents(amount) > 0)} onSubmit={() => void editing.edit(basis === "total" ? { op: "total", cents: asCents(amount) } : { op: "daily", cents: asCents(amount) }, { op: "hard_limit", on: hard }).then((ok) => (ok ? close() : undefined))}>
      <div className="grid grid-cols-2 gap-3">
        <Field label="Amount ($)">
          <TextInput inputMode="decimal" value={amount} onChange={(event) => setAmount(event.target.value)} />
        </Field>
        <Field label="That is">
          <Select value={basis} onValueChange={(v) => (v ? setBasis(v) : undefined)} options={[{ value: "daily", label: "A day, for everything" }, { value: "total", label: "In total" }]} />
        </Field>
      </div>
      <label className="flex items-start gap-2.5 text-sm text-strong">
        <input type="checkbox" className="mt-0.5 size-4.5 accent-brand-500" checked={hard} onChange={(event) => setHard(event.target.checked)} />
        <span>
          Never charge more than the total
          <span className="block text-muted-foreground">Google and Meta each hold their own total. Without this, a day can cost more than its average.</span>
        </span>
      </label>
    </Small>
  );
}

function DatesForm({ launch, editing, close }: { launch: Launch; editing: Editing; close: () => void }) {
  const [startOn, setStart] = useState(launch.brief.startOn);
  const [endOn, setEnd] = useState(launch.brief.endOn);
  return (
    <Small busy={editing.busy} onSubmit={() => void editing.edit({ op: "dates", startOn, endOn }).then((ok) => (ok ? close() : undefined))}>
      <div className="grid grid-cols-2 gap-3">
        <Field label="First day">
          <TextInput type="date" value={startOn} onChange={(event) => setStart(event.target.value)} />
        </Field>
        <Field label="Last day">
          <TextInput type="date" value={endOn} onChange={(event) => setEnd(event.target.value)} />
        </Field>
      </div>
    </Small>
  );
}

function AreaForm({ launch, editing, close }: { launch: Launch; editing: Editing; close: () => void }) {
  const area = launch.channels[0]?.area;
  const [text, setText] = useState([...(area?.cities ?? []), ...(area?.postalCodes ?? [])].join(", "));
  // "Towson, MD" is one place: a state after a comma stays with its city.
  const parts = text.split(/[\n;]+|,(?!\s*[A-Za-z]{2}\s*(?:[,;\n]|$))/).map((p) => p.trim()).filter(Boolean);
  return (
    <Small busy={editing.busy} disabled={!parts.length} onSubmit={() => void editing.edit({ op: "area", cities: parts.filter((p) => !/^\d{5}$/.test(p)), postalCodes: parts.filter((p) => /^\d{5}$/.test(p)) }).then((ok) => (ok ? close() : undefined))}>
      <Field label="ZIP codes or cities" hint='Separate with commas. Name the state for a city, like "Towson, MD".'>
        <TextArea rows={3} value={text} onChange={(event) => setText(event.target.value)} />
      </Field>
    </Small>
  );
}

function DestinationForm({ launch, editing, close }: { launch: Launch; editing: Editing; close: () => void }) {
  const meta = launch.channels.some((c) => isMeta(c.channel));
  const google = launch.channels.some((c) => c.channel === "google_search");
  const form = launch.channels.some((c) => c.channel === "meta_lead_form");
  const [kind, setKind] = useState<"booking_page" | "website" | "form">(form && !google ? "form" : launch.brief.destination.kind === "website" ? "website" : "booking_page");
  const [url, setUrl] = useState(launch.brief.destination.kind === "website" ? launch.brief.destination.url : "");
  return (
    <Small busy={editing.busy} onSubmit={() => void (kind === "form" ? editing.edit({ op: "channels", channels: google ? ["google", "meta_form"] : ["meta_form"] }) : editing.edit(...(form ? [{ op: "channels" as const, channels: google ? ["google" as const, "meta" as const] : ["meta" as const] }] : []), { op: "destination", kind, ...(kind === "website" ? { url } : {}) })).then((ok) => (ok ? close() : undefined))}>
      <Field label="People go to">
        <Select value={kind} onValueChange={(v) => (v ? setKind(v) : undefined)} options={[{ value: "booking_page", label: "My Selestial page for this work" }, { value: "website", label: "Another page" }, ...(meta ? [{ value: "form" as const, label: "On Facebook and Instagram, a Meta instant form" }] : [])]} />
      </Field>
      {kind === "website" ? (
        <Field label="Address" hint="Selestial can't see bookings made on another site.">
          <TextInput type="url" value={url} onChange={(event) => setUrl(event.target.value)} placeholder="https://" />
        </Field>
      ) : null}
    </Small>
  );
}

function OneSelect({ label, value, options, onPick, busy }: { label: string; value: string; options: { value: string; label: string }[]; onPick: (value: string) => void; busy: boolean }) {
  return (
    <Field label={label}>
      <Select value={value} disabled={busy} onValueChange={(v) => (v ? onPick(v) : undefined)} options={options} />
    </Field>
  );
}

/** What was understood, each part changeable on its own. Only what matters and isn't known is asked. */
export function WhatScreen({ launch, editing, onStep }: { launch: Launch; editing: Editing; onStep: (step: Step) => void }) {
  const { brief, plan } = launch;
  const can = launch.can.edit && !launch.ran;
  const [goal, setGoal] = useState(String(brief.capacityGoal ?? ""));
  return (
    <div className="grid min-w-0 gap-6">
      <header>
        <p className="text-sm font-medium text-muted-foreground">Launch ads</p>
        <h1 className={cn(title, "mt-1")}>{brief.questions.length ? "One thing to settle." : "Here's what I understood."}</h1>
        {launch.request ? <p className="mt-2 max-w-2xl text-base text-muted-foreground">&ldquo;{launch.request}&rdquo;</p> : null}
      </header>
      {brief.questions.map((q) => (
        <section key={q.id} data-question={q.id} aria-label={q.words} className={cn(card, "grid gap-3 border-brand-500 ring-2 ring-brand-500/40")}>
          <h2 className="text-lg leading-snug font-semibold tracking-[-0.02em] text-strong">{q.words}</h2>
          <div className="flex flex-wrap gap-2">
            {q.options.map((o) => (
              <Button key={o.id} variant="outline" size="lg" disabled={editing.busy || !can} onClick={() => void editing.edit({ op: "answer", id: q.id, option: o.id })} className="h-auto min-h-11 py-2 whitespace-normal max-sm:w-full">
                {o.label}
              </Button>
            ))}
          </div>
        </section>
      ))}
      <FormError message={editing.error} />
      <section aria-label="The plan so far" className={card}>
        <ul className="divide-y divide-line-subtle">
          <Fact label="Work" value={brief.kindWords} can={can} changed={wasOf(launch, "kind")}>
            {(close) => <OneSelect label="Which work" value={brief.serviceKind} busy={editing.busy} options={SERVICE_KINDS.map((k) => ({ value: k, label: SERVICE_KIND_WORDS[k] }))} onPick={(kind) => void editing.edit({ op: "kind", kind: kind as never }).then((ok) => (ok ? close() : undefined))} />}
          </Fact>
          <Fact label="Where" value={areaWords(launch.channels[0])} can={can} changed={wasOf(launch, "area")}>
            {(close) => <AreaForm launch={launch} editing={editing} close={close} />}
          </Fact>
          <Fact label="Your goal" value={brief.capacityGoal ? `${brief.capacityGoal} new clients` : "None set"} note={launch.room !== null ? `A goal, not a promise. Your schedule has room for about ${launch.room} more visits in two weeks.` : "A goal, not a promise."} can={can} changed={wasOf(launch, "capacity")}>
            {(close) => (
              <Small busy={editing.busy} disabled={!(Number(goal) > 0)} onSubmit={() => void editing.edit({ op: "capacity", count: Number(goal) }).then((ok) => (ok ? close() : undefined))}>
                <Field label="New clients you have room for">
                  <TextInput inputMode="numeric" value={goal} onChange={(event) => setGoal(event.target.value)} className="w-28" />
                </Field>
              </Small>
            )}
          </Fact>
          <Fact label="When" value={`${brief.startWords} to ${brief.endWords}, ${brief.days} days`} can={can} changed={wasOf(launch, "dates")}>
            {(close) => <DatesForm launch={launch} editing={editing} close={close} />}
          </Fact>
          <Fact label="Budget" value={brief.hardLimit ? `${dollars(plan.totalCents)} at most` : `${dollars(plan.totalCents)} planned, about ${dollars(plan.dailyCents)} a day`} note={`For everything together.${plan.askedTotalCents && plan.askedTotalCents !== plan.totalCents ? ` Rounded down from ${dollars(plan.askedTotalCents)}.` : ""}`} can={can} changed={wasOf(launch, "total")}>
            {(close) => <BudgetForm launch={launch} editing={editing} close={close} />}
          </Fact>
          <Fact label="People go to" value={brief.destination.label} note="New requests go to Sales." can={can} changed={wasOf(launch, "destination")}>
            {(close) => <DestinationForm launch={launch} editing={editing} close={close} />}
          </Fact>
        </ul>
        {brief.notes.length ? (
          <ul className="mt-4 grid list-disc gap-1 border-t border-line-subtle pt-3.5 pl-5 text-sm text-muted-foreground">
            {brief.notes.map((n) => (
              <li key={n}>{n}</li>
            ))}
          </ul>
        ) : null}
      </section>
      <Button size="lg" variant="primary" disabled={brief.questions.length > 0} onClick={() => onStep("plan")} className="justify-self-start max-sm:w-full">
        Show me the ads <ArrowRight className="size-4" aria-hidden />
      </Button>
    </div>
  );
}

// ── Screen 2 ─────────────────────────────────────────────────────────────────────────────────────

function PhotoPicker({ channel, editing }: { channel: LaunchChannel; editing: Editing }) {
  const { companyId } = useCompany();
  const photos = useQuery(api.marketingLaunches.photos, { companyId });
  if (!photos) return <Skeleton className="h-28 rounded-xl" />;
  return (
    <div className="grid gap-2">
      <p className="text-sm font-medium text-strong">Photo</p>
      {photos.length ? (
        <ul className="flex gap-2 overflow-x-auto pb-1">
          {photos.map((p) => (
            <li key={p.id} className="w-28 shrink-0">
              <button type="button" aria-pressed={channel.copy.photo === p.id} disabled={editing.busy} onClick={() => void editing.edit({ op: "photo", assetId: p.id })} className={cn("block w-full overflow-hidden rounded-xl border text-left focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-500", channel.copy.photo === p.id ? "border-brand-500 ring-2 ring-brand-500/50" : "border-border")}>
                {/* eslint-disable-next-line @next/next/no-img-element -- the company's own stored file, sized by the box */}
                {p.url ? <img src={p.url} alt="" className="aspect-square w-full object-cover" /> : <span className="block aspect-square w-full bg-muted" />}
                <span className="block truncate px-2 pt-1.5 text-xs font-medium text-strong">{p.label}</span>
                <span className="line-clamp-2 px-2 pb-1.5 text-xs text-muted-foreground">{p.rights}</span>
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-sm text-muted-foreground">No photo is approved for ads yet. Google Search needs none.</p>
      )}
      <div className="flex flex-wrap gap-2">
        <Button size="sm" variant="outline" className="max-sm:h-11" render={<Link href="/app/agents/marketing/content-creative" />}>
          Add or make one in Creative Studio
        </Button>
      </div>
    </div>
  );
}

function Words({ channel, editing }: { channel: LaunchChannel; editing: Editing }) {
  const google = channel.channel === "google_search";
  const fields = [
    ...channel.copy.headlines.map((value, index) => ({ field: "headline" as const, index, value, label: google ? `Headline ${index + 1}` : "Headline", max: google ? 30 : 60 })),
    ...(google ? [] : [{ field: "text" as const, index: 0, value: channel.copy.text, label: "Text", max: 600 }]),
    ...channel.copy.descriptions.map((value, index) => ({ field: "description" as const, index, value, label: google ? `Description ${index + 1}` : "Description", max: google ? 90 : 60 })),
  ];
  const [draft, setDraft] = useState<Record<string, string>>({});
  const changed = fields.filter((f) => draft[`${f.field}${f.index}`] !== undefined && draft[`${f.field}${f.index}`] !== f.value);
  return (
    <form
      className="grid gap-3"
      onSubmit={(event) => {
        event.preventDefault();
        void editing.edit(...changed.map((f) => ({ op: "words" as const, channel: channel.channel, field: f.field, index: f.index, value: draft[`${f.field}${f.index}`] }))).then((ok) => (ok ? setDraft({}) : undefined));
      }}
    >
      <p className="text-sm text-muted-foreground">Words you write stay as you wrote them, whatever else changes.</p>
      <div className="grid gap-3 sm:grid-cols-2">
        {fields.map((f) => {
          const key = `${f.field}${f.index}`;
          const value = draft[key] ?? f.value;
          return (
            <Field key={key} label={f.label} hint={`${value.length} of ${f.max}`} className={f.field === "text" ? "sm:col-span-2" : undefined}>
              {f.field === "text" ? <TextArea rows={4} value={value} maxLength={2200} onChange={(event) => setDraft((d) => ({ ...d, [key]: event.target.value }))} /> : <TextInput value={value} maxLength={f.max} onChange={(event) => setDraft((d) => ({ ...d, [key]: event.target.value }))} />}
            </Field>
          );
        })}
      </div>
      <Button type="submit" size="sm" variant="primary" loading={editing.busy} disabled={!changed.length} className="justify-self-start max-sm:h-11 max-sm:w-full">
        Save my words
      </Button>
    </form>
  );
}

function Searches({ channel, editing }: { channel: LaunchChannel; editing: Editing }) {
  const [keywords, setKeywords] = useState(channel.copy.keywords.join("\n"));
  const [negatives, setNegatives] = useState(channel.copy.negatives.join("\n"));
  return (
    <Small busy={editing.busy} disabled={!list(keywords).length} onSubmit={() => void editing.edit({ op: "keywords", keywords: list(keywords), negatives: list(negatives) })}>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Shows for searches like" hint="One on each line.">
          <TextArea rows={7} value={keywords} onChange={(event) => setKeywords(event.target.value)} />
        </Field>
        <Field label="Never for searches with" hint="Sent to Google with the campaign.">
          <TextArea rows={7} value={negatives} onChange={(event) => setNegatives(event.target.value)} />
        </Field>
      </div>
    </Small>
  );
}

function DailyForm({ channel, editing, close }: { channel: LaunchChannel; editing: Editing; close: () => void }) {
  const [amount, setAmount] = useState(String(channel.dailyCents / 100));
  return (
    <Small busy={editing.busy} disabled={!(asCents(amount) > 0)} onSubmit={() => void editing.edit({ op: "daily", cents: asCents(amount), channel: channel.channel }).then((ok) => (ok ? close() : undefined))}>
      <Field label={`${channel.name}, a day ($)`}>
        <TextInput inputMode="decimal" value={amount} onChange={(event) => setAmount(event.target.value)} className="w-32" />
      </Field>
    </Small>
  );
}

export function PlanScreen({ launch, editing, onStep, timezone }: { launch: Launch; editing: Editing; onStep: (step: Step) => void; timezone: string }) {
  const { brief, plan } = launch;
  const can = launch.can.edit && !launch.ran;
  const both = launch.channels.length > 1;
  const google = launch.channels.some((c) => c.channel === "google_search");
  const meta = launch.channels.find((c) => isMeta(c.channel));
  const metaWord = meta?.channel === "meta_lead_form" ? ("meta_form" as const) : ("meta" as const);
  const where = both ? "both" : google ? "google" : "meta";
  const pick = (value: string) => void editing.edit({ op: "channels", channels: value === "both" ? ["google", metaWord] : value === "google" ? ["google"] : [metaWord] });
  return (
    <div className="grid min-w-0 gap-6">
      <header>
        <p className="text-sm font-medium text-muted-foreground">{launch.name}</p>
        <h1 className={cn(title, "mt-1")}>Here&apos;s the campaign I&apos;d run.</h1>
        <p className="mt-2 max-w-2xl text-base text-foreground">{launch.recommendation.why}</p>
        <details className="mt-1.5 text-sm">
          <summary className="flex min-h-9 cursor-pointer items-center font-medium text-brand-300 max-sm:min-h-11">What this rests on</summary>
          <ul className="grid list-disc gap-1 pl-5 text-muted-foreground">
            {launch.recommendation.evidence.map((e) => (
              <li key={e}>{e}</li>
            ))}
          </ul>
        </details>
      </header>
      {can ? (
        <div role="radiogroup" aria-label="Where it runs" className="grid gap-2 sm:grid-cols-3">
          {[
            { id: "google", label: "Google Search", note: "People already looking", marks: ["google"] },
            { id: "meta", label: "Facebook and Instagram", note: "People nearby, with your photo", marks: ["meta"] },
            { id: "both", label: "Both", note: "One budget, split between them", marks: ["google", "meta"] },
          ].map((o) => (
            <button key={o.id} type="button" role="radio" aria-checked={where === o.id} disabled={editing.busy} onClick={() => (where === o.id ? undefined : pick(o.id))} className={cn("min-h-14 rounded-2xl border bg-card px-4 py-2.5 text-left focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-500 disabled:opacity-60", where === o.id ? "border-brand-500 ring-2 ring-brand-500/45" : "border-border hover:border-brand-500/45")}>
              <span className="flex items-center gap-2 text-base font-semibold text-strong">
                <span className="flex shrink-0 gap-1">
                  {o.marks.map((id) => (
                    <IntegrationMark key={id} id={id} size="sm" />
                  ))}
                </span>
                {o.label}
              </span>
              <span className="block text-sm text-muted-foreground">{o.note}</span>
            </button>
          ))}
        </div>
      ) : null}
      <div className="grid min-w-0 items-start gap-6 @4xl/main:grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)] @4xl/main:gap-8">
        <AdStage className={cn("w-full gap-7 px-3 sm:px-6", both && "@2xl/main:grid-cols-2 @4xl/main:grid-cols-1")}>
          {launch.channels.map((c) => (
            <div key={c.campaignId} data-preview={c.channel} className="grid w-full justify-items-center gap-3">
              <h2 className="text-base font-semibold">{c.name}</h2>
              <Preview channel={c} launch={launch} />
            </div>
          ))}
        </AdStage>
        <div className="grid min-w-0 gap-5">
          {meta || brief.creative ? <CreativePicker launch={launch} editing={editing} can={can} /> : null}
          {can ? <ChangeBox launch={launch} editing={editing} /> : null}
          <section aria-label="The plan" className={card}>
            <ul className="divide-y divide-line-subtle">
              {launch.channels.map((c) => (
                <Fact key={c.campaignId} label={c.name} value={`${dollars(c.dailyCents)} a day, ${dollars(c.dailyCents * brief.days)} planned`} note={c.budgetMeaning} can={can} changed={wasOf(launch, "daily", c.channel)}>
                  {(close) => <DailyForm channel={c} editing={editing} close={close} />}
                </Fact>
              ))}
              {both ? <Fact label="Together" value={`${dollars(plan.dailyCents)} a day, ${dollars(plan.totalCents)} planned`} can={false} changed={wasOf(launch, "total")} /> : null}
              <Fact label="Days" value={`${brief.startWords} to ${brief.endWords}, ${brief.days} days`} can={can} changed={wasOf(launch, "dates")}>
                {(close) => <DatesForm launch={launch} editing={editing} close={close} />}
              </Fact>
              <Fact label="Shown to" value={`${google ? "People searching for this" : "People nearby"}${google && meta ? ", and people nearby" : ""}, in ${areaWords(launch.channels[0])}`} can={can} changed={wasOf(launch, "area")}>
                {(close) => <AreaForm launch={launch} editing={editing} close={close} />}
              </Fact>
              <Fact label="People go to" value={meta?.channel === "meta_lead_form" && !google ? "Your Meta instant form" : brief.destination.label} note={`Who answers: ${launch.leadsGo}.`} can={can}>
                {(close) => <DestinationForm launch={launch} editing={editing} close={close} />}
              </Fact>
            </ul>
          </section>
          <Button size="lg" variant="primary" disabled={launch.brief.questions.length > 0} onClick={() => onStep("review")} className="max-sm:w-full sm:justify-self-start">
            Review and launch <ArrowRight className="size-4" aria-hidden />
          </Button>
        </div>
      </div>
      <details className={card}>
        <summary className="flex min-h-11 cursor-pointer items-center text-base font-semibold text-strong">The words, photo, searches and earlier versions</summary>
        <div className="mt-4 grid gap-8">
          {launch.channels.map((c) => (
            <div key={c.campaignId} className="grid gap-5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="flex items-center gap-2 text-lg font-semibold tracking-[-0.02em] text-strong">
                  <IntegrationMark id={isMeta(c.channel) ? "meta" : "google"} size="sm" /> {c.name}
                </h3>
                <Link href={campaignPath(c.campaignId)} className="text-sm font-medium text-brand-300 underline-offset-2 hover:underline">
                  Open the full editor
                </Link>
              </div>
              {can && isMeta(c.channel) ? <PhotoPicker channel={c} editing={editing} /> : null}
              {can ? <Words key={`w${launch.version}`} channel={c} editing={editing} /> : null}
              {can && c.channel === "google_search" ? <Searches key={`s${launch.version}`} channel={c} editing={editing} /> : null}
              {c.link ? <p className="text-sm text-muted-foreground [overflow-wrap:anywhere]">The link, with this ad&apos;s tracking: {c.link}</p> : null}
              {c.notSent.length ? (
                <ul className="grid list-disc gap-1 pl-5 text-sm text-muted-foreground">
                  {c.notSent.map((n) => (
                    <li key={n}>{n}</li>
                  ))}
                </ul>
              ) : null}
            </div>
          ))}
          <div className="grid gap-2">
            <h3 className="text-base font-semibold text-strong">Earlier versions</h3>
            <ul className="grid gap-1.5">
              {launch.history.map((v, i) => (
                <li key={v.number} className="flex flex-wrap items-center justify-between gap-2 text-sm">
                  <span className="min-w-0 [overflow-wrap:anywhere]">
                    <span className="font-medium text-strong">Version {v.number}.</span> <span className="text-muted-foreground">{v.note} {v.by}, {longDay(v.at, timezone)}</span>
                  </span>
                  {i && can ? (
                    <Button size="sm" variant="ghost" disabled={editing.busy} onClick={() => void editing.back(v.number)} className="max-sm:h-11">
                      Go back to this
                    </Button>
                  ) : null}
                </li>
              ))}
            </ul>
          </div>
        </div>
      </details>
    </div>
  );
}
