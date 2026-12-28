"use client";

/**
 * Two visits sold as one purchase, in the builder: which two services, what comes off each, how many days apart, and how it
 * is paid. The prices are the services' own and are never typed here; the page shows what the engine makes of them
 * (convex/lib/booking/pairs.ts).
 */
import { Plus, Trash } from "@phosphor-icons/react";
import Link from "next/link";

import { Field, TextArea, TextInput } from "@/components/app/form";
import { Notice, Toggle } from "@/components/app/services/shared";
import { buttonVariants } from "@/components/ui/button-variants";
import { Disclosure, StoredNumberField } from "@/components/ui/fields";
import { Select } from "@/components/ui/selection";

import type { Definition } from "../../../../convex/lib/booking/definition";
import { daysWords, PAIR_LIMITS, type PairOffer, type VisitDiscount } from "../../../../convex/lib/booking/pairs";
import type { BuilderData } from "./inspector";

type Change = (mutate: (draft: Definition) => void) => void;
type Props = { def: Definition; change: Change; data: BuilderData };

const RULES = "/app/agents/sales/booking-forms?panel=rules";
const OFF = [
  { value: "none", label: "The service's price" },
  { value: "percent", label: "Percent off" },
  { value: "fixed", label: "Amount off" },
] as const;

function VisitFields({ which, visit, data, onChange }: { which: "First" | "Second"; visit: PairOffer["first"]; data: BuilderData; onChange: (next: PairOffer["first"]) => void }) {
  const kind = visit.off?.kind ?? "none";
  const set = (off: VisitDiscount | undefined) => onChange({ serviceKey: visit.serviceKey, ...(off ? { off } : {}) });
  return (
    <div className="space-y-3 rounded-xl border border-border p-3">
      <Field label={`${which} visit`}>
        <Select value={visit.serviceKey} onValueChange={(key) => key && onChange({ ...visit, serviceKey: key })} options={data.services.map((s) => ({ value: s.key, label: s.name }))} placeholder="Choose a service" searchable="auto" />
      </Field>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Price of this visit">
          <Select value={kind} options={OFF} onValueChange={(next) => set(next === "percent" ? { kind: "percent", value: 10 } : next === "fixed" ? { kind: "fixed", value: 1000 } : undefined)} />
        </Field>
        {visit.off ? (
          <Field label={visit.off.kind === "percent" ? "Percent" : "Amount"}>
            <StoredNumberField
              min={1}
              max={visit.off.kind === "percent" ? 100 : 10_000}
              suffix={visit.off.kind === "percent" ? "%" : "dollars"}
              number={visit.off.kind === "percent" ? visit.off.value : visit.off.value / 100}
              onNumber={(n) => n && set({ kind: visit.off!.kind, value: visit.off!.kind === "percent" ? Math.round(n) : Math.round(n * 100) })}
            />
          </Field>
        ) : null}
      </div>
    </div>
  );
}

export function PairPanel({ def, change, data, pairId }: Props & { pairId: string }) {
  const index = (def.services.pairs ?? []).findIndex((p) => p.id === pairId);
  const pair = def.services.pairs?.[index];
  if (!pair) return <Notice tone="info" title="This offer isn't on the form">Add a two-visit offer under Services.</Notice>;
  const set = (patch: Partial<PairOffer>) => change((d) => void Object.assign(d.services.pairs![index]!, patch));
  const note = data.offers?.[`pair:${pairId}`];
  const policies = data.settings.paymentPolicies;
  const own = pair.paymentPolicyId;
  return (
    <div className="space-y-4">
      {note ? (
        <Notice tone={note.kind === "book" ? "success" : "warning"} title={`On the page: ${note.badge}`}>
          {note.why ?? "Customers reserve both times and book them together, on one invoice."}{" "}
          {note.link ? <Link href={note.link.href} className="font-medium text-brand-300 hover:underline">{note.link.label}</Link> : null}
        </Notice>
      ) : null}
      <Field label="Name customers see">
        <TextInput value={pair.name} maxLength={PAIR_LIMITS.name} onChange={(e) => set({ name: e.target.value })} />
      </Field>
      <Field label="Description">
        <TextArea value={pair.blurb} maxLength={PAIR_LIMITS.blurb} rows={2} onChange={(e) => set({ blurb: e.target.value })} />
      </Field>
      <VisitFields which="First" visit={pair.first} data={data} onChange={(first) => set({ first })} />
      <VisitFields which="Second" visit={pair.second} data={data} onChange={(second) => set({ second })} />
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Second visit, no sooner than">
          <StoredNumberField min={1} max={PAIR_LIMITS.days} suffix="days" number={pair.minDays} onNumber={(n) => set({ minDays: n ?? 1 })} />
        </Field>
        <Field label="And no later than">
          <StoredNumberField min={1} max={PAIR_LIMITS.days} suffix="days" number={pair.maxDays} onNumber={(n) => set({ maxDays: n ?? pair.minDays })} />
        </Field>
      </div>
      <p className="text-sm text-muted-foreground">Counted in days on your company&apos;s calendar: {daysWords(pair)} after the first visit. The form&apos;s own promotion isn&apos;t added to these discounts, and a service&apos;s discount limit and minimum still hold.</p>
      <Field label="Payment for this offer" hint="A deposit is worked out on both visits together.">
        <Select
          value={own === undefined ? "form" : own === null ? "none" : `policy:${own}`}
          onValueChange={(next) => change((d) => {
            const row = d.services.pairs![index]!;
            if (!next || next === "form") delete row.paymentPolicyId;
            else row.paymentPolicyId = next === "none" ? null : next.slice("policy:".length);
          })}
          options={[{ value: "form", label: "Same as the first service" }, { value: "none", label: "No payment online" }, ...policies.map((p) => ({ value: `policy:${p.id}`, label: p.label }))]}
          searchable="auto"
        />
      </Field>
      <Toggle label="Shown on the page" checked={!pair.hidden} onChange={(on) => set({ hidden: !on })} />
      <button type="button" onClick={() => change((d) => { d.services.pairs!.splice(index, 1); if (!d.services.pairs!.length) delete d.services.pairs; })} className={buttonVariants({ variant: "ghost", size: "sm" })}>
        <Trash aria-hidden /> Remove this offer
      </button>
    </div>
  );
}

/** The form's two-visit offers, under its services. */
export function PairList({ def, change, data }: Props) {
  const pairs = def.services.pairs ?? [];
  const on = data.settings.capabilities?.pairs === true;
  if (def.behavior.mode !== "instant") return null;
  const first = def.services.offered[0]?.serviceKey ?? data.services[0]?.key;
  const second = data.services.find((s) => s.key !== first)?.key ?? first;
  return (
    <section className="space-y-3">
      <div>
        <h3 className="text-sm font-medium text-strong">Two visits sold together</h3>
        <p className="text-sm text-muted-foreground">One price and one payment for a first visit and a second one soon after, like a deep clean and a follow-up.</p>
      </div>
      {!on && pairs.length ? (
        <Notice tone="warning" title="Customers don't see these yet">
          Turn on two-visit offers in the <Link href={RULES} className="font-medium text-brand-300 hover:underline">booking rules</Link>.
        </Notice>
      ) : null}
      {pairs.map((pair) => (
        <Disclosure key={pair.id} title={pair.name || "Two-visit offer"} summary={data.offers?.[`pair:${pair.id}`]?.badge ?? daysWords(pair)}>
          <PairPanel def={def} change={change} data={data} pairId={pair.id} />
        </Disclosure>
      ))}
      {first && second && pairs.length < PAIR_LIMITS.offers ? (
        <button
          type="button"
          onClick={() => change((d) => void (d.services.pairs = [...(d.services.pairs ?? []), { id: `pair-${Math.random().toString(36).slice(2, 8)}`, name: "Two-visit offer", blurb: "", badge: "", hidden: false, first: { serviceKey: first }, second: { serviceKey: second }, minDays: 7, maxDays: 14 }]))}
          className={buttonVariants({ variant: "outline", size: "sm" })}
        >
          <Plus aria-hidden /> Add a two-visit offer
        </button>
      ) : null}
    </section>
  );
}
