"use client";

/**
 * Repeating clients' bills, over Revenue's own invoices. Each figure stands on its own: what is owed, on its way and expected
 * overlap, so they are never added together.
 */
import { useMutation, usePaginatedQuery, useQuery } from "convex/react";
import { useState } from "react";

import { EmptyState } from "@/components/app/agentic/empty";
import { StatusPill } from "@/components/app/agentic/status";
import { Box, Figure, listBox, listRow, Pills, Small } from "@/components/app/clients/look";
import { useCompany } from "@/components/app/company";
import { Field, FormError, TextArea, useRun } from "@/components/app/form";
import { FOCUS, TRACE } from "@/components/app/glass";
import { Modal } from "@/components/app/modal";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { calendarDate, moment, usd } from "@/lib/app/finance";
import { COLLECT, many, planHref } from "@/lib/app/recurring";
import { useStableQuery } from "@/lib/app/stable-query";
import { cn } from "@/lib/utils";

import { api } from "../../../../convex/_generated/api";
import type { Id } from "../../../../convex/_generated/dataModel";
import { BillSheet } from "./bill";
import { RecurringPage, textLink } from "./frame";
import { useAddress } from "./plans";
import Link from "next/link";

const SHOW = [
  { id: "scheduled", label: "Scheduled", empty: "No monthly fee has a date yet" },
  { id: "drafts", label: "Drafts", empty: "No drafts to check" },
  { id: "outstanding", label: "Owed", empty: "Nobody owes you anything" },
  { id: "processing", label: "On its way", empty: "No payment is with the bank" },
  { id: "paid", label: "Paid", empty: "Nothing is paid yet" },
  { id: "recovery", label: "Didn't go through", empty: "Every payment went through" },
  { id: "adjustments", label: "Credits and refunds", empty: "Nothing was given back" },
] as const;
type Show = (typeof SHOW)[number]["id"];

export function RecurringBilling() {
  return (
    <RecurringPage tab="billing" title="What your repeating clients owe and pay" wait>
      {(access) => (access.can.money ? <Body /> : <EmptyState title="Bills are the Owner's" detail="Ask the Owner for access to Revenue if you need to see them." />)}
    </RecurringPage>
  );
}

function Amount({ label, cents, under, late }: { label: string; cents: number; under?: string; late?: boolean }) {
  return (
    <Box className="grid content-start gap-1.5 p-3.5 @2xl/main:p-5">
      <span className="text-sm font-medium text-muted-foreground">{label}</span>
      <Figure className={cn("text-[1.3rem] @2xl/main:text-[1.75rem]", late && "text-destructive-foreground")}>{usd(cents)}</Figure>
      {under ? <Small>{under}</Small> : null}
    </Box>
  );
}

function Body() {
  const { companyId } = useCompany();
  const { params, set } = useAddress();
  const wanted = params.get("show");
  const show: Show = SHOW.some((one) => one.id === wanted) ? (wanted as Show) : "outstanding";
  const data = useStableQuery(api.recurringMoney.summary, { companyId });
  const [bill, setBill] = useState<Id<"invoices"> | null>(null);
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-4">
      {data ? (
        <div className="grid grid-cols-1 gap-3 @xs/main:grid-cols-2 @2xl/main:gap-3.5 @4xl/main:grid-cols-4">
          <Amount label="Owed to you" cents={data.owedCents} under={data.overdueCents ? `${usd(data.overdueCents)} of it is late` : many(data.openInvoices, "open bill")} />
          <Amount label="Didn't go through" cents={data.failedCents} late={data.failedCents > 0} under={data.unknownCents ? `And ${usd(data.unknownCents)} the bank hasn't confirmed` : data.recovery ? many(data.recovery, "bill") : "Nothing to recover"} />
          <Amount label="On its way" cents={data.onItsWayCents} under="With the bank, not received yet" />
          <Amount label="Expected in 30 days" cents={data.expectedCents} under={data.expected ? `${many(data.expected, "monthly fee")}, if nothing changes` : "No monthly fees due"} />
        </div>
      ) : (
        <Skeleton className="h-32 rounded-3xl" />
      )}
      {data?.more ? <Small>You have more open bills than one page adds up, so these figures are for the newest ones.</Small> : null}
      <Pills<Show> label="Which bills" at={show} onPick={(next) => set({ show: next === "outstanding" ? null : next })} items={SHOW.map((one) => ({ id: one.id, label: one.label, count: one.id === "drafts" ? data?.drafts : one.id === "recovery" ? data?.recovery : undefined }))} />
      {show === "scheduled" ? <Scheduled /> : <Bills key={show} tab={show} onOpen={setBill} />}
      <Agrees onOpen={setBill} />
      <BillSheet invoiceId={bill} onClose={() => setBill(null)} />
    </div>
  );
}

function More({ status, onMore }: { status: string; onMore: () => void }) {
  return status === "CanLoadMore" || status === "LoadingMore" ? (
    <Button variant="outline" className="mt-3 justify-self-start" loading={status === "LoadingMore"} onClick={onMore}>
      Show more
    </Button>
  ) : null;
}

function Bills({ tab, onOpen }: { tab: Exclude<Show, "scheduled">; onOpen: (id: Id<"invoices">) => void }) {
  const { companyId, timezone } = useCompany();
  const { results, status, loadMore } = usePaginatedQuery(api.recurringMoney.bills, { companyId, tab }, { initialNumItems: 25 });
  if (status === "LoadingFirstPage") return <Skeleton className="h-72 rounded-3xl" aria-label="Loading bills" />;
  if (!results.length && status === "Exhausted") return <EmptyState caughtUp title={SHOW.find((one) => one.id === tab)!.empty} />;
  return (
    <div className="grid">
      <ul className={listBox} aria-label={SHOW.find((one) => one.id === tab)!.label}>
        {results.map((row) => (
          <li key={row.id} className={listRow}>
            <button type="button" onClick={() => onOpen(row.id)} className={cn("grid w-full grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-1 px-4 py-3 text-left hover:bg-brand-500/[.045] @3xl/main:grid-cols-[minmax(0,1.3fr)_minmax(0,1.3fr)_auto_7rem]", FOCUS, "focus-visible:-outline-offset-2")}>
              <span className="min-w-0">
                <span className="block truncate font-semibold tracking-[-0.02em] text-strong">{row.client}</span>
                <span className="block truncate text-sm text-muted-foreground">
                  {row.number ?? "Draft"} · {row.paidAt ? `paid ${moment(row.paidAt, timezone)}` : row.dueAt ? `due ${moment(row.dueAt, timezone)}` : moment(row.createdAt, timezone)}
                </span>
              </span>
              <span className="hidden min-w-0 truncate text-sm text-muted-foreground @3xl/main:block">
                {row.what}
                {row.lines > 1 ? ` and ${row.lines - 1} more` : ""}
              </span>
              <span className="col-start-1 @3xl/main:col-start-auto">
                <StatusPill tone={row.state === "paid" ? "done" : row.state === "overdue" ? "failed" : row.state === "processing" ? "working" : "neutral"} label={row.words} />
              </span>
              <span className="row-start-1 text-right font-semibold text-strong tabular-nums @3xl/main:row-start-auto" style={{ gridColumnEnd: -1 }}>
                {usd(tab === "outstanding" || tab === "recovery" ? row.owedCents || row.onItsWayCents : tab === "processing" ? row.onItsWayCents : tab === "adjustments" ? row.creditedCents + row.refundedCents || row.totalCents : row.totalCents)}
              </span>
            </button>
          </li>
        ))}
      </ul>
      <More status={status} onMore={() => loadMore(25)} />
    </div>
  );
}

function Scheduled() {
  const { companyId } = useCompany();
  const { results, status, loadMore } = usePaginatedQuery(api.recurringMoney.scheduled, { companyId }, { initialNumItems: 25 });
  if (status === "LoadingFirstPage") return <Skeleton className="h-72 rounded-3xl" />;
  if (!results.length) return <EmptyState title={SHOW[0].empty} detail="Plans billed by the visit make a bill when each visit is done." />;
  return (
    <div className="grid">
      <ul className={listBox}>
        {results.map((row) => (
          <li key={row.ref} className={listRow}>
            <Link href={planHref(row.ref, "billing")} className={cn("flex items-center gap-4 px-4 py-3 hover:bg-brand-500/[.045]", FOCUS, "focus-visible:-outline-offset-2")}>
              <span className="min-w-0 flex-1">
                <span className="block truncate font-semibold tracking-[-0.02em] text-strong">{row.client}</span>
                <span className="block truncate text-sm text-muted-foreground">
                  {row.service} · {COLLECT[row.collect].label}
                  {row.state === "paused" ? " · Paused, so not billed" : ""}
                </span>
              </span>
              <span className="text-right">
                <span className="block font-semibold text-strong tabular-nums">{row.cents === null ? "No price" : usd(row.cents)}</span>
                <span className="block text-sm text-muted-foreground">{calendarDate(row.on)}</span>
              </span>
            </Link>
          </li>
        ))}
      </ul>
      <More status={status} onMore={() => loadMore(25)} />
    </div>
  );
}

const KIND: Record<string, string> = { totals: "The bill doesn't add up", billed_twice: "The same work is billed twice", collected_twice: "More was taken than is owed", over_refunded: "More was given back than was paid", unsettled: "The bank never answered", benefit_and_invoice: "An included visit was also billed", benefits: "A membership month doesn't add up" };

/** Whether each bill agrees with its own payments. Two that are wrong by the same amount are two, never none. */
function Agrees({ onOpen }: { onOpen: (id: Id<"invoices">) => void }) {
  const { companyId, timezone, role } = useCompany();
  const data = useQuery(api.recurringMoney.checks, { companyId });
  const start = useMutation(api.recurringMoney.runCheck);
  const settle = useMutation(api.recurringMoney.settleDifference);
  const { busy, error, run } = useRun({ repeatable: true });
  const [open, setOpen] = useState<{ id: Id<"moneyDifferences">; what: string } | null>(null);
  const [words, setWords] = useState("");
  if (!data) return null;
  const running = data.last?.state === "running";
  return (
    <Box label="Does it all agree" className={cn("grid gap-3", data.open.length > 0 && TRACE)}>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-base font-semibold tracking-[-0.02em] text-strong">{data.open.length ? `${many(data.open.length, "bill")} to look into` : data.last?.state === "done" ? "Every bill agrees with its payments" : "Check that every bill agrees"}</h2>
          <Small>{running ? `Looking: ${data.last!.checked.toLocaleString("en-US")} so far.` : data.last ? `${many(data.last.checked, "bill")} checked ${moment(data.last.at, timezone, true)}. Checked again every night.` : "Each bill is added up again from its own payments."}</Small>
        </div>
        <Button size="sm" variant="outline" className="pointer-coarse:h-11" loading={busy || running} onClick={() => void run(() => start({ companyId }))}>
          Check now
        </Button>
      </div>
      <FormError message={error} />
      {data.open.length ? (
        <ul className="grid gap-3">
          {data.open.map((row) => (
            <li key={row.id} className="flex flex-wrap items-start justify-between gap-2 border-t border-border pt-3 first:border-0 first:pt-0">
              <div className="min-w-0 flex-1">
                <p className="text-sm font-semibold text-strong">
                  {KIND[row.kind]}: {row.client}, {row.number ?? "a draft"}
                </p>
                <Small>{row.kind === "benefits" || row.kind === "unsettled" ? row.evidence : `It should be ${usd(row.expectedCents)} and is ${usd(row.foundCents)}.`}</Small>
              </div>
              <button type="button" onClick={() => onOpen(row.invoiceId)} className={cn("min-h-8 text-sm pointer-coarse:min-h-11", textLink)}>
                Open the bill
              </button>
              {role === "owner" && row.kind !== "unsettled" ? (
                <button type="button" onClick={() => setOpen({ id: row.id, what: `${row.client}, ${row.number ?? "a draft"}` })} className={cn("min-h-8 text-sm pointer-coarse:min-h-11", textLink)}>
                  I found out why
                </button>
              ) : null}
            </li>
          ))}
        </ul>
      ) : null}
      <Modal open={open !== null} onClose={() => setOpen(null)} title="What did you find?" description={open?.what}>
        <form
          className="grid gap-4"
          onSubmit={(event) => {
            event.preventDefault();
            void run(async () => {
              await settle({ companyId, differenceId: open!.id, resolution: words });
              setWords("");
              setOpen(null);
            });
          }}
        >
          <Field label="What happened" hint="Kept with your name. It changes no bill and no payment.">
            <TextArea rows={3} value={words} onChange={(event) => setWords(event.target.value)} maxLength={500} required />
          </Field>
          <Button type="submit" variant="primary" className="justify-self-start" loading={busy} disabled={!words.trim()}>
            Settle it
          </Button>
        </form>
      </Modal>
    </Box>
  );
}
