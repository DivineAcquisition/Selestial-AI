"use client";

/**
 * A client's bills, from Finance's own records, for the Owner. What is owed comes first; each amount says what it is, and an
 * estimate from booked visits is never called a bill. Issuing, recording a payment, refunds and credits are made in Revenue,
 * where the exact effect is shown first.
 */
import { useQuery } from "convex/react";
import Link from "next/link";
import { useState } from "react";

import { FOCUS, IconTile, Line, TRACE, WHITE } from "@/components/app/agreements/look";
import { useCompany } from "@/components/app/company";
import { StatusBadge } from "@/components/app/payment-badge";
import { useNow } from "@/components/app/use-now";
import { ChevronDown, CircleDollarSign, FileText, Lock, Mail, NotebookPenIcon } from "@/components/icons";
import { buttonClasses } from "@/components/ui/button-variants";
import { Skeleton } from "@/components/ui/skeleton";
import { shortDay, usd } from "@/lib/app/agreement-words";
import { dayKey, moneySays, plural } from "@/lib/app/client-words";
import { cn } from "@/lib/utils";

import { api } from "../../../../convex/_generated/api";
import { CreditCard, useCredit } from "./credit";
import { OpeningBalances } from "./imported";
import { Box, DIVIDE, Figure, listBox, listRow, Small } from "./look";
import { PartPage, type Profile } from "./profile";

type Billing = NonNullable<ReturnType<typeof useQuery<typeof api.clientBilling.summary>>>;

/** Finance's own words for a bill, said the way this page says them. */
const SAID: Record<string, string> = { requested: "Not paid yet", overdue: "Late" };

export function BillingTab({ profile }: { profile: Profile }) {
  const { companyId } = useCompany();
  const billing = useQuery(api.clientBilling.summary, profile.canSeeBilling ? { companyId, customerId: profile.id } : "skip");
  if (!profile.canSeeBilling)
    return (
      <PartPage profile={profile} at="money" title="Money is the Owner’s.">
        <Line icon={Lock} title="Bills and payments aren’t part of your work here" detail="Ask them if you need something about this client’s bills." />
      </PartPage>
    );
  const says = billing ? moneySays(billing.amounts) : null;
  return (
    <PartPage
      profile={profile}
      at="money"
      title={says ? <span className={says.bad ? "text-destructive-foreground" : undefined}>{says.say}</span> : "Money"}
      press={
        <Link href={`/app/finance?customer=${profile.id}`} className={buttonClasses({ variant: "outline", size: "lg" })}>
          <FileText aria-hidden /> Statement in Revenue
        </Link>
      }
    >
      {billing === undefined ? <Skeleton className="h-80 rounded-3xl" /> : <Bills profile={profile} billing={billing} />}
    </PartPage>
  );
}

function Bills({ profile, billing }: { profile: Profile; billing: Billing }) {
  const { timezone, role } = useCompany();
  const now = useNow();
  const credit = useCredit(profile);
  const a = billing.amounts;
  const today = now ? dayKey(now, timezone) : "";
  const owed = a.overdueCents + a.dueCents;
  const tiles = [
    { label: a.overdueCents ? (a.dueCents ? `owed, ${usd(a.overdueCents)} of it late` : "owed and late") : "owed now", cents: owed, bad: a.overdueCents > 0 },
    { label: "paid so far", cents: a.collectedCents, bad: false },
    { label: "booked, not billed yet", cents: a.estimatedCents, bad: false },
    { label: "credit to use", cents: credit?.availableCents ?? 0, bad: false },
  ];
  const to = billing.billingContacts.length ? billing.billingContacts : null;
  return (
    <>
      <div className="grid grid-cols-2 gap-3 @2xl/main:grid-cols-4" role="group" aria-label="Amounts">
        {tiles.map((tile, i) => (
          <div key={tile.label} className={cn("grid min-h-28 min-w-0 content-between gap-3 rounded-3xl p-4.5", WHITE, i === 0 && TRACE)}>
            <Figure className={tile.bad ? "text-destructive-foreground dark:text-destructive-foreground" : undefined}>{usd(tile.cents)}</Figure>
            <Small className="leading-snug">{tile.label}</Small>
          </div>
        ))}
      </div>
      {a.notInvoicedVisits ? (
        <Line icon={NotebookPenIcon} title={`${plural(a.notInvoicedVisits, "finished visit")} not billed yet`} detail={a.notInvoicedCents ? `${usd(a.notInvoicedCents)} at the prices they were booked at` : "Make the bill in Revenue"}>
          <Link href={`/app/finance?customer=${profile.id}`} className={buttonClasses({ variant: "outline", size: "sm" })}>
            Bill in Revenue
          </Link>
        </Line>
      ) : null}
      <div className="grid items-start gap-5 @4xl/main:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)]">
        <div className="grid min-w-0 gap-3">
          {billing.invoices.length ? (
            <ul aria-label="Bills" className={listBox}>
              {billing.invoices.map((bill) => (
                <li key={bill.id} className={listRow}>
                  <Link href={`/app/finance?invoice=${bill.id}`} className={cn("flex min-w-0 items-center gap-4 px-4 py-3.5 hover:bg-brand-500/[.045] @2xl/main:px-5", FOCUS, "focus-visible:-outline-offset-2")}>
                    <IconTile icon={FileText} className="hidden @xl/main:grid" />
                    <span className="min-w-0 flex-1">
                      <span className="block font-semibold tracking-[-0.02em] text-strong">{bill.issuedOn ? shortDay(bill.issuedOn, today) : "Not sent yet"}</span>
                      <span className="block text-sm text-muted-foreground">
                        {bill.number ?? "A draft"}
                        {bill.balanceCents > 0 && bill.dueOn ? `, due ${shortDay(bill.dueOn, today)}` : ""}
                      </span>
                      {bill.hold ? (
                        <span className="mt-1 inline-block">
                          <StatusBadge label={bill.hold.label} tone={bill.hold.tone} title={bill.hold.next} />
                        </span>
                      ) : null}
                    </span>
                    <span className="shrink-0 text-right">
                      <span className="block font-semibold tracking-[-0.02em] text-strong tabular-nums">{usd(bill.totalCents)}</span>
                      <span className={cn("block text-sm", bill.state === "overdue" ? "font-medium text-destructive-foreground" : "text-muted-foreground")}>{bill.balanceCents > 0 && bill.balanceCents < bill.totalCents ? `${usd(bill.balanceCents)} left` : (SAID[bill.state] ?? bill.stateWords)}</span>
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          ) : (
            <Box>
              <Small>No bills yet. They’re made in Revenue from finished visits.</Small>
            </Box>
          )}
          {billing.drafts ? <Small className="px-1">{plural(billing.drafts, "draft")} not sent yet, and not counted above.</Small> : null}
          <EveryAmount billing={billing} />
          {role === "owner" ? <OpeningBalances customerId={profile.id} /> : null}
        </div>
        <div className="grid min-w-0 gap-2.5">
          <Line icon={Mail} title={to ? `Bills go to ${to.map((c) => c.name).join(", ")}` : billing.billingEmail ? "Bills go to their email" : "No email for bills yet"} detail={to ? to.map((c) => c.email).filter(Boolean).join(", ") || "No email for them yet" : (billing.billingEmail ?? "Add one under Details")} />
          <Line icon={CircleDollarSign} title={billing.methods.length ? `Pays by ${billing.methods.join(", ").toLowerCase()}` : "Hasn’t paid here yet"} detail={`Due ${billing.termsDays} days after a bill is sent. Card and bank numbers are never shown here.`} />
          <CreditCard profile={profile} />
          <Small className="flex items-center gap-2 px-1">
            <Lock className="size-4 shrink-0" aria-hidden /> {role === "owner" ? "Only you, and anyone you give Revenue to, see this page." : "Only the Owner, and anyone they give Revenue to, see this page."}
          </Small>
        </div>
      </div>
    </>
  );
}

/** Every amount kept apart, for when the four above aren't enough. */
function EveryAmount({ billing }: { billing: Billing }) {
  const [open, setOpen] = useState(false);
  const a = billing.amounts;
  const rows: [string, number, string][] = [
    ["Billed", a.invoicedCents, "Every bill sent, all time. Cancelled ones aren’t counted."],
    ["Paid", a.collectedCents, a.refundedCents ? `What came in, less ${usd(a.refundedCents)} given back.` : "What came in."],
    ["Late", a.overdueCents, "Owed on bills past their day."],
    ["Owed, not late", a.dueCents, "Owed on bills still inside their time to pay."],
    ["On its way", a.processingCents, "Payments started that haven’t cleared yet."],
    ["Booked, not billed", a.estimatedCents, `${plural(a.estimatedVisits, "visit")} in the next ${billing.estimateDays} days, at the price they were booked at.${a.unpricedVisits ? ` ${a.unpricedVisits} more have no price yet.` : ""} Nobody owes this yet.`],
  ];
  return (
    <section aria-label="Every amount" className={cn("rounded-3xl px-5 py-3", WHITE)}>
      <button type="button" aria-expanded={open} onClick={() => setOpen(!open)} className={cn("flex min-h-10 w-full cursor-pointer items-center justify-between gap-3 text-left text-base font-semibold tracking-[-0.02em] text-strong", FOCUS)}>
        Every amount
        <ChevronDown aria-hidden className={cn("size-4 text-brand-300 transition-transform motion-reduce:transition-none", open && "rotate-180")} />
      </button>
      {open ? (
        <dl className={cn(DIVIDE, "pb-1 text-sm")}>
          {rows.map(([label, cents, says]) => (
            <div key={label} className="flex items-baseline justify-between gap-4 py-2.5">
              <dt className="min-w-0">
                <span className="block font-semibold text-strong">{label}</span>
                <span className="block text-muted-foreground">{says}</span>
              </dt>
              <dd className={cn("shrink-0 font-semibold tabular-nums", label === "Late" && cents > 0 ? "text-destructive-foreground" : "text-strong")}>{usd(cents)}</dd>
            </div>
          ))}
        </dl>
      ) : null}
    </section>
  );
}
