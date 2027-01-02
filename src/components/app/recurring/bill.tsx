"use client";

/**
 * One bill of a repeating client: what it is for, every try at paying it, and what can be done now. Sending, recording a payment
 * and giving money back are Revenue's own, opened from here. While the bank hasn't answered for a charge, nothing else that
 * could take the same money is offered.
 */
import { useMutation, useQuery } from "convex/react";
import { useRouter } from "next/navigation";
import { useState } from "react";

import { StatusPill } from "@/components/app/agentic/status";
import { DIVIDE, H2, Small } from "@/components/app/clients/look";
import { useCompany } from "@/components/app/company";
import { InvoiceSheet } from "@/components/app/finance/invoice-sheet";
import { FormError, useRun } from "@/components/app/form";
import { TRACE } from "@/components/app/glass";
import { Button } from "@/components/ui/button";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Sheet, SheetPopup, SheetTitle } from "@/components/ui/sheet";
import { Skeleton } from "@/components/ui/skeleton";
import { moment, usd } from "@/lib/app/finance";
import { cn } from "@/lib/utils";

import { api } from "../../../../convex/_generated/api";
import type { Id } from "../../../../convex/_generated/dataModel";

const PAYMENT: Record<string, { label: string; tone: "done" | "working" | "failed" | "neutral" | "attention" }> = {
  awaiting_customer: { label: "Started by the client", tone: "neutral" },
  processing: { label: "With the bank", tone: "working" },
  succeeded: { label: "Received", tone: "done" },
  failed: { label: "Refused", tone: "failed" },
  canceled: { label: "Stopped, nothing taken", tone: "neutral" },
  checking: { label: "Not confirmed", tone: "attention" },
  voided: { label: "Taken out", tone: "neutral" },
};

export function BillSheet({ invoiceId, onClose }: { invoiceId: Id<"invoices"> | null; onClose: () => void }) {
  const router = useRouter();
  const [full, setFull] = useState<Id<"invoices"> | null>(null);
  return (
    <>
      <Sheet open={invoiceId !== null && full === null} onOpenChange={(next) => (next ? undefined : onClose())}>
        <SheetPopup side="right" className="max-w-lg bg-card">
          <SheetTitle className="sr-only">Bill</SheetTitle>
          <ScrollArea className="min-h-0 flex-1">{invoiceId ? <Bill key={invoiceId} invoiceId={invoiceId} onFull={() => setFull(invoiceId)} /> : null}</ScrollArea>
        </SheetPopup>
      </Sheet>
      <InvoiceSheet invoiceId={full} onClose={() => setFull(null)} onOpenStatement={(id) => router.push(`/app/finance?statement=${id}`)} />
    </>
  );
}

function Bill({ invoiceId, onFull }: { invoiceId: Id<"invoices">; onFull: () => void }) {
  const { companyId, timezone } = useCompany();
  const bill = useQuery(api.recurringMoney.bill, { companyId, invoiceId });
  const ask = useMutation(api.recurringMoney.askBank);
  const { busy, error, run } = useRun({ repeatable: true });
  const [asked, setAsked] = useState(false);
  if (!bill)
    return (
      <div className="grid gap-3 p-6">
        <Skeleton className="h-6 w-1/2" />
        <Skeleton className="h-40 rounded-2xl" />
      </div>
    );
  const waiting = bill.payments.find((payment) => payment.status === "processing" || payment.status === "checking");
  return (
    <div className="grid gap-5 p-5 sm:p-6">
      <header className="pr-8">
        <H2>{usd(bill.totalCents)}</H2>
        <Small>
          {bill.client} · {bill.number ?? "Draft"}
          {bill.dueAt ? ` · due ${moment(bill.dueAt, timezone)}` : ""}
        </Small>
        <div className="mt-2">
          <StatusPill tone={bill.state === "paid" ? "done" : bill.state === "overdue" ? "failed" : bill.state === "processing" ? "working" : "neutral"} label={bill.words} />
        </div>
      </header>
      {bill.waiting ? (
        <div className={cn("grid gap-2 rounded-2xl p-4", TRACE)} role="status">
          <p className="text-sm font-semibold text-strong">The bank hasn&rsquo;t said whether {usd(waiting?.cents ?? bill.onItsWayCents)} went through</p>
          <Small>Until it does, nobody is charged again, and no other way to pay this bill is offered. That keeps the client from paying twice.</Small>
          {bill.can.askBank && waiting ? (
            <Button variant="primary" size="sm" className="justify-self-start pointer-coarse:h-11" loading={busy} onClick={() => void run(async () => setAsked((await ask({ companyId, paymentId: waiting.id })).asked))}>
              Check with the bank
            </Button>
          ) : null}
          {asked ? <Small>Asked. The answer shows here as soon as it comes.</Small> : null}
          <FormError message={error} />
        </div>
      ) : null}
      <dl className={DIVIDE}>
        {bill.covers.map((line, i) => (
          <div key={i} className="flex justify-between gap-3 py-2 text-sm">
            <dt className="min-w-0 text-strong">{line.what}</dt>
            <dd className="shrink-0 tabular-nums">{usd(line.cents)}</dd>
          </div>
        ))}
        {bill.taxCents ? (
          <div className="flex justify-between gap-3 py-2 text-sm">
            <dt className="text-muted-foreground">Tax</dt>
            <dd className="tabular-nums">{usd(bill.taxCents)}</dd>
          </div>
        ) : null}
        {bill.creditedCents ? (
          <div className="flex justify-between gap-3 py-2 text-sm">
            <dt className="text-muted-foreground">Credit</dt>
            <dd className="tabular-nums">-{usd(bill.creditedCents)}</dd>
          </div>
        ) : null}
        <div className="flex justify-between gap-3 py-2 text-sm font-semibold text-strong">
          <dt>Still owed</dt>
          <dd className="tabular-nums">{usd(bill.owedCents)}</dd>
        </div>
      </dl>
      {bill.payments.length ? (
        <section>
          <h3 className="text-sm font-semibold text-strong">Payments</h3>
          <ul className={DIVIDE}>
            {bill.payments.map((payment) => (
              <li key={payment.id} className="grid gap-1 py-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-sm font-medium text-strong tabular-nums">
                    {usd(payment.cents)}
                    <span className="font-normal text-muted-foreground"> · {payment.method ?? payment.how.replaceAll("_", " ")}{payment.automatic ? ", charged by itself" : ""}</span>
                  </span>
                  <StatusPill tone={PAYMENT[payment.status]!.tone} label={payment.dispute === "open" ? "Disputed" : payment.dispute === "lost" ? "Taken back by the bank" : PAYMENT[payment.status]!.label} />
                </div>
                <Small>
                  {moment(payment.at, timezone, true)}
                  {payment.refundedCents ? ` · ${usd(payment.refundedCents)} given back` : ""}
                  {payment.problem ? ` · ${payment.problem}` : ""}
                </Small>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
      {bill.permission ? (
        <details className="text-sm">
          <summary className="w-fit cursor-pointer font-medium text-brand-700 dark:text-brand-300">
            {bill.permission.method}, up to {usd(bill.permission.maxCents)}
          </summary>
          <p className="mt-2 leading-relaxed text-muted-foreground">{bill.permission.words}</p>
        </details>
      ) : null}
      <div className="flex flex-wrap gap-2">
        <Button variant={bill.can.review || bill.can.sendLink ? "primary" : "outline"} onClick={onFull}>
          {bill.can.review ? "Review this bill" : bill.can.sendLink ? "Send a link or record a payment" : "Open in Revenue"}
        </Button>
      </div>
    </div>
  );
}
