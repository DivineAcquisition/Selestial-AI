"use client";

/** One brief for every ad in the set, filled in from the company's records. Only what is missing is asked for. */
import { useState } from "react";

import { Field, FormError, TextArea, TextInput } from "@/components/app/form";
import { Button } from "@/components/ui/button";
import { Select } from "@/components/ui/selection";
import { cn } from "@/lib/utils";
import { calendarDate } from "@/lib/app/finance";

import { GOAL_WORDS, GOALS } from "../../../../../convex/lib/marketing/spec";
import { card, type Changing, type CreativeSet } from "./shared";
import { useWideChange } from "./wide-change";

const DESTINATIONS = [
  { value: "booking_page" as const, label: "My Selestial page for this service" },
  { value: "website" as const, label: "Another page" },
  { value: "instant_form" as const, label: "A Meta instant form" },
];

export function BriefCard({ set, changing }: { set: CreativeSet; changing: Changing }) {
  const [open, setOpen] = useState(set.asks.length > 0);
  const { brief } = set;
  const service = set.services.find((s) => s.key === brief.serviceKey);
  const facts = [
    { label: "Selling", value: service?.name ?? "Not chosen" },
    { label: "Where", value: brief.place || "Not said" },
    { label: "Offer", value: brief.offer.text ? `${brief.offer.text}${brief.offer.endsOn ? `, until ${calendarDate(brief.offer.endsOn)}` : ""}` : "None" },
    { label: "People go to", value: brief.destination.label },
  ];
  return (
    <section aria-label="The brief" className={cn(card, set.asks.length && "border-brand-500 ring-2 ring-brand-500/40")}>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <dl className="grid min-w-0 flex-1 grid-cols-2 gap-x-6 gap-y-3 @3xl/main:grid-cols-4">
          {facts.map((f) => (
            <div key={f.label} className="min-w-0">
              <dt className="text-sm text-muted-foreground">{f.label}</dt>
              <dd className="text-base leading-snug font-medium text-strong [overflow-wrap:anywhere]">{f.value}</dd>
            </div>
          ))}
        </dl>
        {set.can.edit ? (
          <Button variant="outline" className="shrink-0 max-sm:h-11 max-sm:w-full" aria-expanded={open} onClick={() => setOpen(!open)}>
            {open ? "Close" : "Change the brief"}
          </Button>
        ) : null}
      </div>
      {set.asks.length ? (
        <ul className="mt-3 grid gap-1 text-sm font-medium text-warning-foreground">
          {set.asks.map((a) => (
            <li key={a.field}>{a.words}</li>
          ))}
        </ul>
      ) : null}
      {open && set.can.edit ? <BriefForm key={set.revision} set={set} changing={changing} onClose={() => setOpen(false)} /> : null}
    </section>
  );
}

function BriefForm({ set, changing, onClose }: { set: CreativeSet; changing: Changing; onClose: () => void }) {
  const [b, setB] = useState(set.brief);
  const wide = useWideChange(changing);
  const patch = (next: Partial<typeof b>) => setB({ ...b, ...next });
  const kind = b.destination.kind === "none" ? null : b.destination.kind;
  const rewritable = set.items.some((i) => !i.locked && i.origin === "draft");
  const save = (again: boolean) => wide.send([{ op: "brief", brief: b }, ...(again ? [{ op: "redraft" as const }] : [])], onClose);
  return (
    <div className="mt-5 grid gap-4 border-t border-line-subtle pt-5">
      {wide.element}
      <div className="grid gap-4 @3xl/main:grid-cols-2">
        <Field label="Service">
          <Select value={b.serviceKey} placeholder="Choose one you publish" onValueChange={(v) => patch({ serviceKey: v ?? null })} options={set.services.map((s) => ({ value: s.key, label: s.name }))} />
        </Field>
        <Field label="Goal">
          <Select value={b.goal} onValueChange={(v) => (v ? patch({ goal: v }) : undefined)} options={GOALS.map((g) => ({ value: g, label: GOAL_WORDS[g] }))} />
        </Field>
        <Field label="Where you work" hint="As the ads should say it.">
          <TextInput value={b.place} maxLength={80} placeholder="Baltimore, MD" onChange={(event) => patch({ place: event.target.value })} />
        </Field>
        <Field label="Who it is for">
          <TextInput value={b.audience} maxLength={240} onChange={(event) => patch({ audience: event.target.value })} />
        </Field>
        <Field label="Where people go">
          <Select value={kind} placeholder="Choose" onValueChange={(v) => (v ? patch({ destination: v === set.brief.destination.kind ? set.brief.destination : { kind: v, url: "", label: v === "instant_form" ? "Meta instant form" : v === "website" ? "" : "Your page" } }) : undefined)} options={DESTINATIONS} />
        </Field>
        {kind === "website" ? (
          <Field label="Address">
            <TextInput type="url" value={b.destination.url} placeholder="https://" onChange={(event) => patch({ destination: { kind: "website", url: event.target.value, label: event.target.value.replace(/^https:\/\/(www\.)?/, "").split(/[/?#]/)[0] } })} />
          </Field>
        ) : null}
        <Field label="Offer, if there is one" hint="Exactly as you'd honor it. Left blank, no ad mentions one.">
          <TextInput value={b.offer.text} maxLength={120} placeholder="$25 off a first deep clean" onChange={(event) => patch({ offer: { ...b.offer, text: event.target.value } })} />
        </Field>
        {b.offer.text ? (
          <>
            <Field label="Its terms">
              <TextInput value={b.offer.terms} maxLength={240} placeholder="New clients. One per home." onChange={(event) => patch({ offer: { ...b.offer, terms: event.target.value } })} />
            </Field>
            <Field label="Its last day">
              <TextInput type="date" value={b.offer.endsOn ?? ""} onChange={(event) => patch({ offer: { ...b.offer, endsOn: event.target.value || undefined } })} />
            </Field>
          </>
        ) : null}
        <Field label="First ad runs">
          <TextInput type="date" value={b.startOn ?? ""} onChange={(event) => patch({ startOn: event.target.value || undefined })} />
        </Field>
        <Field label="Last day">
          <TextInput type="date" value={b.endOn ?? ""} onChange={(event) => patch({ endOn: event.target.value || undefined })} />
        </Field>
        <Field label="How it should sound" className="@3xl/main:col-span-2">
          <TextArea rows={2} value={b.tone} maxLength={200} placeholder="Plain and friendly. No slang." onChange={(event) => patch({ tone: event.target.value })} />
        </Field>
      </div>
      <FormError message={changing.error} />
      <div className="flex flex-wrap gap-2.5">
        <Button variant="primary" className="max-sm:h-11 max-sm:w-full" loading={changing.busy} onClick={() => save(rewritable)}>
          {rewritable ? "Save, and write the untouched ads again" : "Save the brief"}
        </Button>
        {rewritable ? (
          <Button variant="outline" className="max-sm:h-11 max-sm:w-full" disabled={changing.busy} onClick={() => save(false)}>
            Save, and keep every ad as it is
          </Button>
        ) : null}
      </div>
    </div>
  );
}
