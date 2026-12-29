"use client";

/**
 * A contractor's own pay, on their phone: what is on its way and about when, then their month line by line with one total. Only
 * their own records, and "you got it" only for a payment the office confirmed. Something that looks wrong goes to a person.
 */
import type { FunctionReturnType } from "convex/server";
import { useState, type ReactNode } from "react";

import { FIGURE, Leaf, TRACE, WHITE } from "@/components/app/white-glass";
import { BankIcon, ChevronDown, FileText } from "@/components/icons";
import { calendarDate, usd } from "@/lib/app/finance";
import { monthName } from "@/lib/app/pay-books";
import { useStableQuery } from "@/lib/app/stable-query";
import { cn } from "@/lib/utils";

import { api } from "../../../convex/_generated/api";
import { PayoutSetup } from "./payout-setup";
import { Card, Row } from "./shell";
import { fmt, useMinute } from "./time";

type Earnings = Extract<NonNullable<FunctionReturnType<typeof api.portal.earnings>>, { locked: false }>;
type Own = NonNullable<Earnings["pay"]>;
const STATE: Record<Own["lines"][number]["state"], string> = { reviewing: "the office is checking it", approved: "approved, not sent yet", on_the_way: "on its way", paid: "you got it" };
const PRESS = cn("inline-flex min-h-13 w-full items-center justify-center gap-2 rounded-2xl px-2 text-base font-semibold whitespace-nowrap text-strong active:bg-brand-500/10 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-500", WHITE);
/** How many lines show before "Show all": a phone, not a spreadsheet. The total always counts them all. */
const FIRST = 10;

export function MyPay({ token, company, timezone, earnings, wrong }: { token: string; company: string; timezone: string; earnings: Earnings; /** Their recent jobs, each with a way to say its record is wrong. Null when they can't. */ wrong: ReactNode }) {
  const now = useMinute();
  const setup = useStableQuery(api.connectPay.payoutSetup, now ? { token, asOf: now } : "skip");
  const [report, setReport] = useState(false);
  const pay = earnings.pay, bank = <PayoutSetup token={token} company={company} />;
  const toSet = setup !== undefined && setup !== null && !setup.ready;
  return (
    <>
      {toSet ? bank : null}
      {pay ? <Coming pay={pay} company={company} last4={setup?.ready ? setup.last4 : null} /> : null}
      {pay ? <Month pay={pay} /> : null}
      {pay?.statementUrl || wrong ? (
        <div className={cn("grid gap-2.5", pay?.statementUrl && wrong && "grid-cols-2")}>
          {pay?.statementUrl ? <a href={pay.statementUrl} className={PRESS}><FileText aria-hidden className="size-5" /> Statement</a> : null}
          {wrong ? <button type="button" aria-expanded={report} onClick={() => setReport(!report)} className={PRESS}>Something’s wrong</button> : null}
        </div>
      ) : null}
      {report && wrong ? <Card title="Which job is wrong?"><p className="text-sm text-muted-foreground">Tell {company} what looks wrong. A person reads it.</p>{wrong}</Card> : null}
      {toSet ? null : bank}
      <Card title="How you are paid"><p className="text-base font-semibold">{earnings.arrangement}</p></Card>
      <details className={cn("group rounded-2xl p-4", WHITE)} open={!pay || undefined}>
        <summary className="flex min-h-6 cursor-pointer list-none items-center justify-between gap-3 text-sm font-semibold [&::-webkit-details-marker]:hidden">What each job’s offer said <ChevronDown aria-hidden className="size-4 text-brand-300 transition-transform group-open:rotate-180 motion-reduce:transition-none" /></summary>
        <div className="mt-2.5 grid gap-2">
          <p className="text-xs text-muted-foreground">{earnings.note}</p>
          {earnings.jobs.length === 0 ? <p className="text-sm text-muted-foreground">No jobs in the last two months.</p> : null}
          {earnings.jobs.map((job) => <Row key={job.id} label={`${fmt(job.startsAt, timezone, { month: "short", day: "numeric" })}, ${job.service}`}>{usd(job.payCents)}</Row>)}
        </div>
      </details>
    </>
  );
}

function Coming({ pay, company, last4 }: { pay: Own; company: string; last4: string | null }) {
  const going = pay.onTheWayCents > 0, waiting = !going && pay.approvedCents > 0;
  const when = pay.arrivesOn ? `about ${new Date(`${pay.arrivesOn}T12:00:00Z`).toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric", timeZone: "UTC" })}` : null;
  return (
    <section aria-label={going ? "On its way to you" : "Your pay"} className={cn("rounded-[1.75rem] px-5.5 py-6", WHITE, going && TRACE)}>
      <p className="text-base text-muted-foreground">{going ? "On its way to you" : waiting ? "Approved for you" : "On its way to you"}</p>
      <p className={cn(FIGURE, "mt-2 text-[2.9rem]")}>{usd(going ? pay.onTheWayCents : waiting ? pay.approvedCents : 0)}</p>
      <p className="mt-3.5 flex items-start gap-2.5 text-base leading-snug text-strong">
        {going && when ? <BankIcon aria-hidden className="mt-0.5 size-5 shrink-0 text-brand-300" /> : null}
        {going ? (when ? `${last4 ? `bank ending ${last4}, ` : ""}${when}` : `${company} ${pay.sent ? "sent it" : "has started it"}. It shows as paid once they confirm it reached you.`) : waiting ? `${company} approved it and hasn’t sent it yet.` : "Nothing is waiting to be sent right now."}
      </p>
      {going && when ? <p className="mt-1.5 text-[13px] text-muted-foreground">The day is an estimate.{pay.approvedCents ? ` Another ${usd(pay.approvedCents)} is approved and not sent yet.` : ""}</p> : null}
    </section>
  );
}

function Month({ pay }: { pay: Own }) {
  const [all, setAll] = useState(false);
  const month = monthName(pay.today), lines = all ? pay.lines : pay.lines.slice(0, FIRST);
  const checking = pay.lines.some((l) => l.state === "reviewing");
  return (
    <section aria-labelledby="my-month" className="grid gap-2.5">
      <h2 id="my-month" className="px-1 text-lg font-semibold tracking-[-0.02em]">Your {month}</h2>
      <div className={cn("overflow-hidden rounded-3xl", WHITE)}>
        {pay.lines.length ? (
          <ul>
            {lines.map((l) => (
              <li key={l.id} className={cn("flex items-center gap-3 border-t border-[#ece9f5] px-4 py-2.5 first:border-t-0 dark:border-white/10", l.state === "on_the_way" && "bg-brand-500/[.06] dark:bg-brand-500/15")}>
                <Leaf size="sm" date={l.date} />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-base font-semibold tracking-[-0.015em] text-strong">{l.label}<span className="sr-only">, {calendarDate(l.date, false)}</span></span>
                  <span className={cn("block text-sm", l.state === "paid" ? "text-brand-300" : "text-muted-foreground")}>{STATE[l.state]}</span>
                </span>
                <span className="text-base font-semibold text-strong tabular-nums">{l.cents === null ? <span className="text-sm font-normal text-muted-foreground">not set yet</span> : usd(l.cents)}</span>
              </li>
            ))}
          </ul>
        ) : <p className="px-4 py-7 text-center text-sm text-muted-foreground">Nothing yet this month. Each job you finish shows here.</p>}
        {pay.lines.length > lines.length ? <button type="button" onClick={() => setAll(true)} className="min-h-12 w-full border-t border-[#ece9f5] text-sm font-semibold text-brand-300 dark:border-white/10">Show all {pay.lines.length}</button> : null}
        {pay.lines.length ? (
          <p className="flex items-center justify-between gap-3 border-t-[1.5px] border-strong px-4 py-4 text-base font-semibold text-strong">
            <span>Paid and coming{checking ? <span className="block text-[13px] font-normal text-muted-foreground">not counting jobs being checked</span> : null}</span>
            <span className="border-b-[3px] border-double border-strong pb-0.5 text-lg tabular-nums">{usd(pay.totalCents)}</span>
          </p>
        ) : null}
      </div>
    </section>
  );
}
