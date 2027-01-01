"use client";

/**
 * Sales at a glance (docs/sales/02-pages.md): what was booked this week as tickets, who needs a person, and a door to
 * everything else Sales keeps. It opens when Sales is chosen, with the chat under it, and is the first view of its
 * operations page. Every number is counted from the records and says what it counts. Quoted value, booked value and money
 * received are three different numbers and are never added together or called revenue.
 */
import Link from "next/link";
import { useState, type ReactNode } from "react";

import { ShowMore } from "@/components/app/agentic/more";
import { WEEK_MS } from "@/components/app/agentic/overview-parts";
import { useCompany } from "@/components/app/company";
import { FIGURE } from "@/components/app/glass";
import { Door, Doors, Headline } from "@/components/app/one-answer";
import { Panel } from "@/components/app/shell";
import { Mark, Ticket } from "@/components/app/sales/look";
import { BarChart3, CheckCircle2, Clock, Kanban, Link2, MessagesSquare } from "@/components/icons";
import { usd } from "@/lib/app/finance";
import { money, whenLabel } from "@/lib/app/format";
import { recordHref } from "@/lib/app/record-link";
import { cn } from "@/lib/utils";
import { Glass } from "@/components/app/white-glass";
import { Button } from "@/components/ui/button";

import { NeedsYou } from "./review";
import { ActionCard, LOST_WORDS, plural, ReadinessPanel, SALES_PATH, Stat, type Overview, type ReadinessRow } from "./shared";

function share(part: number, whole: number): string {
  return whole === 0 ? "—" : `${Math.round((part / whole) * 100)}%`;
}

export function Measures({ measures }: { measures: Overview["measures"] }) {
  const n = measures.inquiries;
  const funnel = [
    { label: "Inquiries received", value: n, of: null as number | null },
    { label: "Got a first reply", value: measures.responded, of: n },
    { label: "Qualified", value: measures.qualified, of: n },
    { label: "Quote sent", value: measures.quotesSent, of: n },
    { label: "Quote accepted", value: measures.quotesAccepted, of: n },
    { label: "Booked", value: measures.bookings, of: n },
  ];
  return (
    <Panel title={`Last ${measures.days} days`} action={<span className="text-xs text-muted-foreground">Of the {plural(n, "inquiry", "inquiries")} received in this period</span>}>
      {n === 0 ? (
        <p className="text-sm text-muted-foreground">No inquiry arrived in the last {measures.days} days, so there is nothing to measure yet.</p>
      ) : (
        <div className="grid gap-5">
          <ol className="grid gap-2">
            {funnel.map((row) => (
              <li key={row.label} className="grid grid-cols-[9.5rem_1fr_auto] items-center gap-3 text-sm">
                <span className="text-muted-foreground">{row.label}</span>
                <span className="h-2 overflow-hidden rounded-full bg-muted" aria-hidden>
                  <span className="block h-full rounded-full bg-brand-500" style={{ width: `${row.value === 0 ? 0 : Math.max(2, Math.round((row.value / n) * 100))}%` }} />
                </span>
                <span className="min-w-20 text-right font-medium text-strong tabular-nums">
                  {row.value}
                  {row.of !== null ? <span className="ml-1.5 text-xs font-normal text-muted-foreground">{share(row.value, row.of)}</span> : null}
                </span>
              </li>
            ))}
          </ol>
          <div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-5">
            <Stat label="Median time to first reply" value={measures.medianResponseMinutes === null ? "—" : measures.medianResponseMinutes < 1 ? "< 1 min" : `${measures.medianResponseMinutes} min`} hint={`Across the ${measures.responded} that got a reply`} />
            <Stat label="Quoted value" value={usd(measures.quotedValueCents)} hint="The total of quotes sent. Not booked, and not money." />
            <Stat label="Booked value" value={usd(measures.bookedValueCents)} hint="Accepted quotes that became confirmed bookings. Not yet paid." />
            <Stat label="Money received" value={measures.collectedCents === null ? "Owner only" : usd(measures.collectedCents)} hint="What Revenue’s ledger shows as paid on these bookings’ invoices." />
            <Stat label="With a person involved" value={String(measures.withPersonInvolved)} hint="Inquiries where someone edited, approved, took over or decided something." />
          </div>
          <div className="grid gap-4 text-sm sm:grid-cols-2">
            <div>
              <p className="mb-1.5 text-xs font-semibold text-muted-foreground">Closed without a booking, by reason</p>
              {measures.lost.length === 0 ? (
                <p className="text-muted-foreground">None in this period.</p>
              ) : (
                <ul className="grid gap-1">
                  {measures.lost.map((row) => (
                    <li key={row.reason} className="flex justify-between gap-3">
                      <span className="text-strong">{LOST_WORDS[row.reason] ?? row.reason}</span>
                      <span className="text-muted-foreground tabular-nums">{row.count}</span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
            <div>
              <p className="mb-1.5 text-xs font-semibold text-muted-foreground">How the work was done</p>
              <ul className="grid gap-1 text-muted-foreground">
                <li>
                  <span className="font-medium text-strong tabular-nums">{measures.withPersonInvolved}</span> of {n} had a person step in at least once
                </li>
                <li>
                  <span className="font-medium text-strong tabular-nums">{measures.messagesSent}</span> {measures.messagesSent === 1 ? "message" : "messages"} sent to prospects
                </li>
                <li className={measures.deliveryFailures > 0 ? "text-destructive-foreground" : ""}>
                  <span className="font-medium tabular-nums">{measures.deliveryFailures}</span> did not go through or could not be confirmed
                </li>
              </ul>
            </div>
          </div>
          <p className="text-xs text-muted-foreground">These are counts of what happened. They do not say what Sales caused: there is no comparison group.</p>
        </div>
      )}
    </Panel>
  );
}

const CREW = { accepted: "Crew confirmed", offered: "Crew asked, not confirmed", not_yet: "No crew yet" } as const;
type Booking = Overview["recentBookings"][number];

function BookedTicket({ booking, now, timezone }: { booking: Booking; now: number; timezone: string }) {
  return (
    <Link href={recordHref("opportunity", booking.opportunityId)} className="group rounded-[1.5rem] focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-brand-500">
      <Ticket
        className="h-full transition-transform group-hover:-translate-y-0.5 motion-reduce:transition-none"
        top={
          <div className="flex items-center gap-3.5">
            <Mark name={booking.customer} />
            <span className="min-w-0">
              <span className="block truncate text-lg leading-tight font-semibold tracking-[-0.025em]">{booking.customer}</span>
              <span className="block truncate text-sm text-muted-foreground">{[booking.service, booking.recurring ? "repeating" : null].filter(Boolean).join(", ") || (booking.recurring ? "Repeating" : "One time")}</span>
            </span>
          </div>
        }
      >
        <div className="flex items-end justify-between gap-3">
          <span className="min-w-0">
            <span className="block text-base font-semibold first-letter:uppercase">{booking.startsAt ? whenLabel(booking.startsAt, now, timezone) : "Time not set"}</span>
            <span className="block text-sm text-muted-foreground">{CREW[booking.crew]}</span>
          </span>
          {booking.priceCents !== null ? <span className={cn("shrink-0 font-heading text-[1.75rem] leading-none font-semibold tracking-[-0.045em] tabular-nums", FIGURE)}>{money(booking.priceCents)}</span> : null}
        </div>
      </Ticket>
    </Link>
  );
}

type Part = "month" | "done" | "setup";

export function SalesHome({ overview, readiness, now, actions, onOpen, heading, children }: { overview: Overview; readiness: ReadinessRow[] | undefined; now: number; actions?: ReactNode; onOpen: (id: string) => void; /** Under another page's title, as an h2. */ heading?: "h1" | "h2"; /** What sits between who needs a person and the doors, such as the chat. */ children?: ReactNode }) {
  const { timezone } = useCompany();
  const [part, setPart] = useState<Part | null>(null);
  const { counts, measures } = overview;
  const week = overview.recentBookings.filter((booking) => now - booking.wonAt <= WEEK_MS);
  const booked = overview.bookedThisWeek ?? week.length;
  // Everything open on the pipeline: what Sales works, and what a person entered.
  const open = counts.open + (counts.byHand ?? 0);
  const done = overview.recentActions.filter((action) => action.status !== "prepared" && action.status !== "awaiting_approval" && now - action.updatedAt <= WEEK_MS);
  const gaps = (readiness ?? []).filter((row) => !row.ok);
  const door = (id: Part) => ({ onPress: () => setPart((current) => (current === id ? null : id)), expanded: part === id, current: part === id });
  return (
    <div className="grid min-w-0 gap-6">
      <div className="min-w-0">
        <Headline heading={heading} className="mb-5" over={`Sales, the last 7 days${overview.paused ? ". Paused" : ""}`} title={booked === 0 ? "Nothing booked yet." : `${plural(booked, "job")} booked.`} actions={actions} />
        {week.length === 0 ? (
          <Glass trace className="flex flex-wrap items-center justify-between gap-5 p-5 sm:p-6">
            <p className="max-w-xl text-base leading-relaxed text-pretty text-foreground">
              {overview.paused
                ? "Sales is paused. Inquiries are still filed, and they are yours to answer until you resume it."
                : open === 0
                  ? "Nobody has asked yet. Publish a booking form or add an inquiry, and Sales takes it from there."
                  : `${plural(open, "job")} on the go. ${counts.quotesWithCustomer > 0 ? `${plural(counts.quotesWithCustomer, "quote")} waiting on a yes.` : counts.open > 0 ? "Sales is working on them." : "Your team is working on them."}`}
            </p>
            <div className="flex flex-wrap gap-2">
              {open === 0 ? <Button size="lg" variant="primary" render={<Link href={`${SALES_PATH}/booking-forms`} />}>Set up a booking form</Button> : <Button size="lg" variant="primary" render={<Link href={`${SALES_PATH}/pipeline`} />}>Open the pipeline</Button>}
              <Button size="lg" variant="outline" render={<Link href={`${SALES_PATH}/internal-booking`} />}>Book a job</Button>
            </div>
          </Glass>
        ) : (
          <ul className="grid gap-3.5 @xl/main:grid-cols-2 @4xl/main:grid-cols-3" aria-label="Booked in the last 7 days">
            {week.slice(0, 6).map((booking) => (
              <li key={booking.opportunityId} className="min-w-0">
                <BookedTicket booking={booking} now={now} timezone={timezone} />
              </li>
            ))}
          </ul>
        )}
      </div>

      <NeedsYou attention={overview.attention} onOpen={onOpen} now={now} />
      {children}

      <Doors label="More from Sales" className="@2xl/main:grid-cols-2 @5xl/main:grid-cols-3">
        <Door icon={Kanban} title="Pipeline" href={`${SALES_PATH}/pipeline`} detail={open === 0 ? "Nothing on the go" : [`${plural(open, "job")} on the go`, counts.quotesWithCustomer ? `${plural(counts.quotesWithCustomer, "quote")} out` : null, counts.bookingPending ? `${counts.bookingPending} to book` : null].filter(Boolean).join(", ")} />
        <Door icon={Clock} title="Follow-ups" href={`${SALES_PATH}/follow-ups`} detail={counts.followUpsDue === 0 ? "None due in the next day" : `${plural(counts.followUpsDue, "reminder")} due in the next day`} />
        <Door icon={MessagesSquare} title="Conversations" href={`${SALES_PATH}/conversations`} detail={counts.awaitingDetails ? `${plural(counts.awaitingDetails, "customer")} answering a question` : "Every text and email"} />
        <Door icon={BarChart3} title={`Last ${measures.days} days`} detail={measures.inquiries === 0 ? "No inquiry yet" : `${measures.inquiries} asked, ${measures.bookings} booked`} {...door("month")} />
        <Door icon={CheckCircle2} title="What Sales did" detail={done.length === 0 ? "Nothing in the last 7 days" : `${plural(done.length, "thing")} sent or finished in the last 7 days`} {...door("done")} />
        <Door icon={Link2} title="Set up" detail={readiness === undefined ? "Checking" : gaps.length ? gaps.map((row) => row.label).join(", ") : "Everything Sales needs is in place"} aside={gaps.length ? <span className="shrink-0 rounded-full bg-brand-soft px-2 py-0.5 text-xs font-semibold text-state-selected-ink">{gaps.length} to fix</span> : null} {...door("setup")} />
      </Doors>
      {part === "month" ? <Measures measures={measures} /> : null}
      {part === "done" ? (
        <Panel title="What Sales did, the last 7 days">
          {done.length === 0 ? <p className="text-sm text-muted-foreground">Sales sent or finished nothing in the last 7 days.</p> : <ShowMore as="ul" className="grid gap-2.5" first={4} noun="actions" items={done} itemKey={(action) => action.actionId} render={(action) => <ActionCard action={action} now={now} timezone={timezone} onOpen={onOpen} />} />}
        </Panel>
      ) : null}
      {part === "setup" && readiness ? (
        <Panel title="What Sales needs">
          <ReadinessPanel rows={readiness} />
          <p className="mt-3 text-xs text-muted-foreground">{overview.reader === "ai" ? "An AI reader reads customer messages; your rules decide everything that is sent, priced or booked." : "Your company’s rules read customer messages and decide everything that is sent, priced or booked."}</p>
        </Panel>
      ) : null}
    </div>
  );
}
