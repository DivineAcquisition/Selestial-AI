"use client";

import type { FunctionReturnType } from "convex/server";

import { useCompany } from "@/components/app/company";
import { AlertTriangle, CheckCircle2, CircleDashed } from "@/components/icons";
import { calendarDate, moment, usd } from "@/lib/app/finance";
import { cn } from "@/lib/utils";

import type { api } from "../../../../convex/_generated/api";

type Charge = NonNullable<FunctionReturnType<typeof api.payRelease.preview>["charge"]>;
type Collection = NonNullable<NonNullable<FunctionReturnType<typeof api.payRelease.batches>[number]["run"]>["collection"]>;

/** What approving does, in the three days that matter: the charge, when it clears, and when contractors are paid. */
export function ChargeSteps({ charge, fees }: { charge: Charge; fees: string }) {
  const parts = [
    { label: "For your contractors", cents: charge.payCents },
    { label: "Transfer fee", cents: charge.feeCents },
    { label: "Stripe's cost to pay them", cents: charge.payoutCents },
    ...(charge.dueCents ? [{ label: "Left from an earlier run", cents: charge.dueCents }] : []),
  ];
  const steps = [
    { when: charge.onWords, what: <><span className="font-semibold tabular-nums">{usd(charge.cents)}</span> is charged to {charge.bank} ending {charge.last4}.</> },
    { when: `About ${calendarDate(charge.clearsOn, false)}`, what: "The money clears." },
    { when: `About ${calendarDate(charge.paysOn, false)}`, what: "Contractors are paid. Their bank can take 2 more business days." },
  ];
  return (
    <section aria-label="What happens after you approve" className="rounded-xl border border-border bg-card px-3.5 py-3">
      <ol className="grid">
        {steps.map((s, i) => (
          <li key={s.when} className="relative grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 pb-3 last:pb-0">
            {i < steps.length - 1 ? <span aria-hidden className="absolute top-4 bottom-0 left-[5px] w-0.5 rounded bg-brand-500/25" /> : null}
            <span aria-hidden className={cn("mt-1 size-3 rounded-full border-2 border-brand-500", i === 0 ? "bg-brand-500" : "bg-card")} />
            <span className="text-sm leading-snug text-strong"><span className="block text-xs text-muted-foreground">{s.when}</span>{s.what}</span>
          </li>
        ))}
      </ol>
      <dl aria-label="What the charge is made of" className="mt-3 grid gap-1 border-t border-border/70 pt-2.5 text-[13px]">
        {parts.map((p) => (
          <div key={p.label} className="flex justify-between gap-4"><dt className="text-muted-foreground">{p.label}</dt><dd className="tabular-nums text-strong">{usd(p.cents)}</dd></div>
        ))}
        <div className="flex justify-between gap-4 font-semibold text-strong"><dt>Your bank is charged</dt><dd className="tabular-nums">{usd(charge.cents)}</dd></div>
      </dl>
      <p className="mt-2.5 border-t border-border/70 pt-2 text-xs leading-snug text-muted-foreground">{fees} The dates are estimates. Nobody is paid until the money clears and your bank&apos;s 2 business days to take it back have passed.</p>
    </section>
  );
}

/** Where one run's money is: only what has happened, with when, and what is still to come. */
export function MoneySteps({ collection: c }: { collection: Collection }) {
  const { timezone } = useCompany();
  return (
    <ol aria-label="Where the money is" className="mt-3 flex flex-wrap gap-x-5 gap-y-2 rounded-xl bg-brand-soft/50 px-3.5 py-2.5">
      {c.steps.map((s) => {
        const bad = s.id === "bounced" || (s.id === "returned" && !s.done && s.words?.startsWith("Stripe couldn't"));
        const Icon = bad ? AlertTriangle : s.done ? CheckCircle2 : CircleDashed;
        return (
          <li key={s.id} className="flex min-w-0 items-start gap-2 text-[13px] leading-snug">
            <Icon aria-hidden className={cn("mt-0.5 size-4 shrink-0", bad ? "text-destructive-foreground" : s.done ? "text-brand-300" : "text-muted-foreground")} />
            <span>
              <span className={cn("block font-medium", bad ? "text-destructive-foreground" : s.done ? "text-strong" : "text-muted-foreground")}>{s.label}<span className="sr-only">{s.done ? ", done" : ", not yet"}</span></span>
              <span className="block text-xs text-muted-foreground">{s.words ?? (s.at ? moment(s.at, timezone, true) : s.id === "paid" && c.payFrom && !s.done ? `From ${moment(c.payFrom, timezone)}` : s.done ? "" : "Not yet")}</span>
            </span>
          </li>
        );
      })}
    </ol>
  );
}
