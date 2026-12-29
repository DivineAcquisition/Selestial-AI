"use client";

/**
 * Payment Protection in the booking rules (docs/finance/payment-protection.md): the three presets, when the hold is placed, what
 * a customer who says no can do, what happens when a bank says no, and the dollars on one visit. It changes the form's draft
 * only. Everything is saved together with the other rules, and nothing here ticks a box for a customer.
 */
import { CreditCard, HandCoins, ShieldCheck } from "@phosphor-icons/react";
import Link from "next/link";
import { useState } from "react";

import { Field } from "@/components/app/form";
import { Notice } from "@/components/app/services/shared";
import { CentsField } from "@/components/ui/fields";
import { Consequence, RadioGroup, SelectionCards } from "@/components/ui/selection";
import { effectOf, holdOf, presetOf, splitOf, withPreset, type HoldRule, type Preset } from "@/lib/app/protection";

import type { PaymentPolicy } from "../../../../convex/lib/booking/schema";

const usd = (cents: number) => `$${(cents / 100).toFixed(2)}`;

export type HoldsState = { ready: boolean; code: string | null; why: string | null };

export function ProtectionPanel({ policies, on, holds, provider, testMode, forms, firstTime, canChange, onChange }: {
  policies: PaymentPolicy[];
  /** The company's own switch, as it is in the draft. */
  on: boolean;
  holds: HoldsState;
  provider: "stripe" | "square";
  testMode: boolean;
  forms: { id: string; name: string; published: boolean; livePolicies: string[] }[];
  /** These rules were never saved: the recommended choice is shown as chosen, and still has to be reviewed and saved. */
  firstTime: boolean;
  canChange: boolean;
  onChange: (next: { policies: PaymentPolicy[]; on: boolean }) => void;
}) {
  const [exampleCents, setExampleCents] = useState(300_00);
  const preset = presetOf(policies, on);
  const hold = holdOf(policies);
  const choose = (next: Preset, rule: HoldRule = hold) => onChange({ policies: withPreset(policies, next, rule), on: next !== "traditional" });
  const example = policies.find((policy) => (preset === "protected" ? policy.hold && policy.kind !== "none" : policy.hold)) ?? policies.find((policy) => policy.kind !== "none") ?? policies[0];
  const split = example ? splitOf(preset === "traditional" ? { ...example, hold: undefined } : example, exampleCents) : { todayCents: 0, heldCents: 0 };
  // The whole reason is said once, above. Each choice only says what is in its way.
  const blocked = holds.ready ? undefined : holds.code === "reconnect" ? "Connect Square again first." : holds.code === "not_connected" ? "Connect your payment account first." : "Not available yet.";
  return (
    <section aria-labelledby="payment-protection" className="space-y-4 rounded-xl border border-border p-4">
      <div>
        <h3 id="payment-protection" className="font-medium text-strong">Payment Protection</h3>
        <p className="mt-0.5 text-sm text-muted-foreground">Set aside what&apos;s left of a booking on the customer&apos;s card before the visit, and collect it after you review the finished work. Every customer decides for themselves at checkout.</p>
      </div>
      {holds.ready ? (
        <p className="text-sm text-muted-foreground"><span className="font-medium text-strong">{provider === "square" ? "Square" : "Stripe"}</span> · Ready for card holds{testMode ? " · Test mode: no real money moves" : ""}</p>
      ) : (
        <Notice tone="info" title={holds.code === "reconnect" ? "Connect Square again to use this" : "Not available yet"}>
          {holds.why} {holds.code === "not_connected" || holds.code === "reconnect" ? <Link href={holds.code === "reconnect" ? "/app/finance/setup#square" : "/app/finance/setup"} className="font-medium text-brand-300 hover:underline">Open payment setup</Link> : null}
        </Notice>
      )}
      {firstTime && holds.ready ? <Notice tone="info" title="Protected Booking is recommended for a new business">Look it over and change what you like. It only starts once you press Save booking rules.</Notice> : null}
      <SelectionCards
        type="single"
        compact
        columns={1}
        aria-label="How bookings are paid"
        value={preset}
        disabled={!canChange}
        onValueChange={(next) => choose(next)}
        options={[
          { value: "protected", label: "Protected Booking", icon: <ShieldCheck aria-hidden />, description: "A deposit today. The rest is held on their card before the visit and collected after your review.", ...(blocked && preset !== "protected" ? { disabled: true, disabledReason: blocked } : {}) },
          { value: "card_on_file", label: "Card on File", icon: <CreditCard aria-hidden />, description: "Nothing today. Their card is saved, then the whole amount is held before the visit and collected after your review.", ...(blocked && preset !== "card_on_file" ? { disabled: true, disabledReason: blocked } : {}) },
          { value: "traditional", label: "Traditional Billing", icon: <HandCoins aria-hidden />, description: "Your deposits, pay links and invoices as they are. No hold is placed." },
        ]}
      />
      {preset === "traditional" ? null : (
        <>
          <Field label="When the hold is placed" hint="A booking made closer to the visit than this is held as soon as it is confirmed.">
            <RadioGroup
              value={String(hold.leadHours) as "24" | "48" | "72"}
              disabled={!canChange}
              columns={3}
              onValueChange={(hours) => choose(preset, { ...hold, leadHours: Number(hours) as HoldRule["leadHours"] })}
              options={[
                { value: "24", label: "24 hours before" },
                { value: "48", label: "48 hours before", description: "Recommended" },
                { value: "72", label: "72 hours before" },
              ]}
            />
          </Field>
          <Field label="If a customer says no to the hold">
            <RadioGroup
              value={hold.declined}
              disabled={!canChange}
              columns={2}
              onValueChange={(declined) => choose(preset, { ...hold, declined })}
              options={[
                { value: "pay_link", label: "They can still book", description: "They get your pay link for the rest, as now." },
                { value: "ask_us", label: "They ask you first", description: "It comes to you as a request, and no money is taken online." },
              ]}
            />
          </Field>
        </>
      )}
      <div className="grid gap-3 rounded-xl bg-muted/30 p-3 sm:grid-cols-[minmax(0,10rem)_1fr]">
        <Field label="On a visit of">
          <CentsField cents={exampleCents} onCents={(cents) => setExampleCents(cents ?? 0)} />
        </Field>
        <dl className="grid gap-1.5 text-sm" aria-label="What a customer pays on this visit">
          <Row label="Charged when they book" value={usd(split.todayCents)} />
          {split.heldCents > 0 ? <Row label={`Held ${hold.leadHours} hours before the visit`} value={`Up to ${usd(split.heldCents)}`} note="Set aside by their bank. Not received." /> : null}
          <Row label="Collected after your review" value={split.heldCents > 0 ? `What is owed, up to ${usd(split.heldCents)}` : preset === "traditional" && example ? (example.kind === "full" ? "Nothing is left" : example.balanceTerms || "By invoice") : "Nothing is left to hold"} />
        </dl>
      </div>
      {preset === "traditional" ? null : (
        <Consequence>
          Nothing is collected until a person reviews and closes the finished visit. An open concern or a dispute stops it. If a bank says no, the customer is asked for another card, and a temporary refusal is tried again 24 and 6 hours before, three times at most. The visit is never cancelled, refunded or taken off its crew for it: you get one task, and you decide.
        </Consequence>
      )}
      {forms.some((form) => form.published) ? (
        <div className="space-y-1 text-sm">
          <p className="font-medium text-strong">On your published forms after you save</p>
          <ul className="space-y-1 text-muted-foreground">
            {forms.filter((form) => form.published).map((form) => {
              const used = form.livePolicies.map((id) => policies.find((policy) => policy.id === id)).filter((policy): policy is PaymentPolicy => policy !== undefined);
              const shown = used.length ? used : policies.filter((policy) => policy.kind !== "none").slice(0, 1);
              return (
                <li key={form.id} className="[overflow-wrap:anywhere]">
                  <span className="text-strong">{form.name}:</span> {shown.length ? shown.map((policy) => effectOf(policy, on)).join(" ") : "Sends requests, so nothing is paid or held."}
                </li>
              );
            })}
          </ul>
        </div>
      ) : null}
      <p className="text-xs text-muted-foreground">Bookings already made, quotes already accepted and cards already saved keep the terms they were made on.</p>
    </section>
  );
}

function Row({ label, value, note }: { label: string; value: string; note?: string }) {
  return (
    <div className="flex items-baseline justify-between gap-4">
      <dt className="text-muted-foreground">{label}{note ? <span className="block text-xs">{note}</span> : null}</dt>
      <dd className="text-right font-medium tabular-nums text-strong">{value}</dd>
    </div>
  );
}
