"use client";

/**
 * Sales › Quotes & Proposals: saved quotes and their follow-through, and commercial, office and short-term
 * rental proposals from draft to acceptance. Starting and resuming bookings is Internal Booking's
 * (internal-booking-screen.tsx). A quote saved from a booking stays listed here, and "Continue to booking"
 * opens its draft; the quote and the draft are the same records in both places, never copies.
 */
import { useQuery } from "convex/react";
import Link from "next/link";
import { useState } from "react";

import { useCompany } from "@/components/app/company";
import { EmptyState } from "@/components/app/agentic/empty";
import { Headline } from "@/components/app/one-answer";
import { useNow } from "@/components/app/use-now";
import { ArrowRight, BuildingsIcon } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { SegmentedControl } from "@/components/ui/selection";
import { Skeleton } from "@/components/ui/skeleton";
import { money } from "@/lib/app/format";
import { cn } from "@/lib/utils";
import { INTERNAL_BOOKING_PATH, workspaceHref } from "@/lib/app/sales-workspace";

import { api } from "../../../../convex/_generated/api";
import { Chip } from "./kit";
import { Mark, Ticket } from "./look";

const QUOTE_TONE: Record<string, "neutral" | "brand" | "success" | "warning" | "danger"> = { saved: "brand", sent: "brand", accepted: "success", expired: "warning", superseded: "neutral", withdrawn: "neutral", declined: "danger", awaiting_approval: "warning" };
const QUOTE_WORDS: Record<string, string> = { sent: "Sent", accepted: "Accepted", expired: "Expired", superseded: "Replaced", withdrawn: "Withdrawn", declined: "Declined", awaiting_approval: "Waiting for approval" };
const SEGMENT_WORD: Record<string, string> = { residential: "Residential", commercial: "Commercial", office: "Office", str: "Short-term rental" };

/** Which saved quotes to list, by where each stands. A quote past its hold reads as expired. */
type QuoteShow = "all" | "open" | "accepted" | "expired" | "closed";
const QUOTE_SHOWS: { id: QuoteShow; label: string }[] = [
  { id: "all", label: "All" },
  { id: "open", label: "Saved or sent" },
  { id: "accepted", label: "Accepted" },
  { id: "expired", label: "Expired" },
  { id: "closed", label: "Withdrawn or declined" },
];
const QUOTE_GROUP: Record<string, Exclude<QuoteShow, "all">> = { saved: "open", sent: "open", awaiting_approval: "open", accepted: "accepted", expired: "expired", withdrawn: "closed", declined: "closed", superseded: "closed" };
const QUOTE_EMPTY: Record<Exclude<QuoteShow, "all">, string> = {
  open: "No quote is saved or with a customer right now.",
  accepted: "No quote has been accepted yet.",
  expired: "No quote has expired.",
  closed: "No quote has been withdrawn, declined or replaced.",
};

type View = "quotes" | "proposals" | "drafts";
const VIEWS: { id: View; label: string }[] = [
  { id: "quotes", label: "Quotes" },
  { id: "proposals", label: "Proposals" },
  { id: "drafts", label: "Proposal drafts" },
];

/** The day in the company's time zone: a price held until Friday is held until the company's Friday. */
function shortDay(at: number, timezone: string) {
  return new Date(at).toLocaleDateString("en-US", { timeZone: timezone, month: "short", day: "numeric" });
}

const DAY = 86_400_000;
/** Whole days a held price has left, today counted. */
const daysLeft = (expiresAt: number, now: number) => Math.max(0, Math.ceil((expiresAt - now) / DAY));

/** The days a price is still held, of the days it was held for. At most ten marks, so a long hold is drawn to scale. */
function Held({ left, total }: { left: number; total: number }) {
  const marks = Math.min(10, Math.max(1, total));
  const lit = left === 0 ? 0 : Math.max(1, Math.round((Math.min(left, total) / Math.max(1, total)) * marks));
  return (
    <span aria-hidden className="flex gap-1">
      {Array.from({ length: marks }, (_, index) => (
        <span key={index} className={cn("h-2.5 flex-1 rounded", index < lit ? (left <= 2 ? "bg-destructive" : "bg-brand-500") : "bg-brand-500/14")} />
      ))}
    </span>
  );
}

export function QuotesProposalsScreen() {
  const { companyId, timezone } = useCompany();
  const now = useNow();
  const quotes = useQuery(api.sales.quotes, { companyId });
  // Proposal drafts only, chosen before the list's limit: booking drafts are Internal Booking's.
  const drafts = useQuery(api.sales.drafts, { companyId, mode: "proposal" });
  const proposals = useQuery(api.proposals.list, { companyId });
  const [view, setView] = useState<View>("quotes");
  const [quoteShow, setQuoteShow] = useState<QuoteShow>("all");
  // Only proposal drafts still being prepared: a proposal that was created is listed under Proposals.
  const proposalDrafts = drafts?.filter((d) => d.mode === "proposal" && (d.status === "open" || d.status === "quoted"));
  // Held for the customer and still theirs to accept. The one that runs out first comes first.
  const waiting = (quotes ?? []).filter((q) => q.status === "saved" || q.status === "sent").sort((one, two) => one.expiresAt - two.expiresAt);
  const showWaiting = quoteShow === "all" || quoteShow === "open";
  const others = (quotes ?? []).filter((q) => q.status !== "saved" && q.status !== "sent" && (quoteShow === "all" || QUOTE_GROUP[q.status] === quoteShow));
  const outProposals = (proposals ?? []).filter((p) => p.status === "sent").length;
  const title =
    view === "quotes"
      ? quotes === undefined ? "Quotes" : waiting.length === 0 ? "No quote is waiting." : `${waiting.length} waiting on a yes.`
      : view === "proposals"
        ? proposals === undefined ? "Proposals" : outProposals ? `${outProposals} with a client.` : proposals.length ? "No proposal is out." : "No proposals yet."
        : proposalDrafts === undefined ? "Drafts" : proposalDrafts.length === 0 ? "No drafts." : `${proposalDrafts.length} to finish.`;
  return (
    <div className="min-w-0">
      <Headline
        over="Quotes & Proposals"
        title={title}
        actions={
          <>
            <SegmentedControl label="Show" hideLabel value={view} options={VIEWS} onChange={setView} />
            <Button asChild variant="primary">
              <Link href="/app/agents/sales/new?mode=proposal&segment=commercial&from=quotes">
                <BuildingsIcon aria-hidden className="size-4" /> New proposal
              </Link>
            </Button>
          </>
        }
      />
      {view === "quotes" ? (
        quotes === undefined ? (
          <div className="grid gap-3.5 @2xl/main:grid-cols-2 @5xl/main:grid-cols-3" aria-busy="true"><Skeleton className="h-64 rounded-[1.5rem]" /><Skeleton className="h-64 rounded-[1.5rem]" /><Skeleton className="h-64 rounded-[1.5rem]" /></div>
        ) : quotes.length === 0 ? (
          <EmptyState art="target" title="No quotes yet" detail="A quote is saved from a booking in Internal Booking with Save quote." action={<Button asChild size="sm"><Link href={INTERNAL_BOOKING_PATH}>Go to Internal Booking</Link></Button>} />
        ) : (
          <div className="grid gap-5">
            {showWaiting && waiting.length ? (
              <ul className="grid gap-4 @2xl/main:grid-cols-2 @5xl/main:grid-cols-3" aria-label="Waiting on a yes">
                {waiting.map((q, index) => {
                  const left = now ? daysLeft(q.expiresAt, now) : 0;
                  return (
                    <li key={q._id} className="min-w-0">
                      <Link href={workspaceHref(q.draftId, "saved-quote")} className="group block h-full rounded-[1.5rem] focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-brand-500">
                        <Ticket
                          className="h-full transition-transform group-hover:-translate-y-0.5 motion-reduce:transition-none"
                          top={
                            <>
                              <span className="flex items-center gap-3.5">
                                <Mark name={q.customer} />
                                <span className="min-w-0">
                                  <span className="block truncate text-lg leading-tight font-semibold tracking-[-0.025em] text-strong">{q.customer}</span>
                                  <span className="block truncate text-sm text-muted-foreground">
                                    {q.service}
                                    {q.cadence ? ` · ${q.cadence}` : ""}
                                  </span>
                                </span>
                              </span>
                              <span className="mt-4 flex flex-wrap items-baseline gap-x-2">
                                <span className="font-heading text-[2.6rem] leading-none font-semibold tracking-[-0.055em] text-strong tabular-nums">{money(q.firstCents ?? q.totalCents)}</span>
                                <span className="text-sm text-muted-foreground">{q.firstCents != null && q.firstCents !== q.totalCents ? `then ${money(q.totalCents)} a visit` : q.cadence ? "a visit" : "one time"}</span>
                              </span>
                            </>
                          }
                        >
                          <span className="flex justify-between gap-3 text-sm">
                            <span className={cn("font-semibold", left <= 2 ? "text-destructive-foreground" : "text-strong")}>{left === 0 ? "Ends today" : left === 1 ? "1 day left" : `${left} days left`}</span>
                            <span className="text-muted-foreground">Held until {shortDay(q.expiresAt, timezone)}</span>
                          </span>
                          <span className="mt-2.5 block">
                            <Held left={left} total={Math.max(1, Math.round((q.expiresAt - q.createdAt) / DAY))} />
                          </span>
                          <span className={cn("mt-4 flex min-h-11 items-center justify-center rounded-xl text-sm font-semibold transition-colors", index === 0 ? "bg-[linear-gradient(176deg,#7a4df7,#5729d2)] text-white" : "bg-brand-soft text-brand-pressed group-hover:bg-brand-500 group-hover:text-white dark:text-brand-200")}>Continue to booking</span>
                          <span className="mt-2.5 block text-center text-xs text-muted-foreground">
                            {q.status === "sent" ? "Sent" : "Saved"} by {q.by ?? "a team member"} {shortDay(q.createdAt, timezone)}
                          </span>
                        </Ticket>
                      </Link>
                    </li>
                  );
                })}
              </ul>
            ) : null}
            <section aria-label="Every other quote" className="grid gap-3">
              <SegmentedControl label="Quote status" hideLabel value={quoteShow} options={QUOTE_SHOWS.map((entry) => ({ ...entry, label: `${entry.label} · ${entry.id === "all" ? quotes.length : quotes.filter((q) => QUOTE_GROUP[q.status] === entry.id).length}` }))} onChange={setQuoteShow} density="compact" />
              {others.length === 0 ? (
                (quoteShow === "all" || (quoteShow === "open" && waiting.length)) ? null : <p className="rounded-[1.35rem] border border-border bg-card p-5 text-sm text-muted-foreground">{QUOTE_EMPTY[quoteShow]}</p>
              ) : (
                <ul className="rounded-[1.5rem] border border-border bg-card px-3 py-1 shadow-(--elevation-xs) sm:px-4">
                  {others.map((q) => (
                    <li key={q._id} className="border-line-subtle not-first:border-t">
                      <Link href={workspaceHref(q.draftId, "saved-quote")} className="group grid grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-x-3.5 gap-y-1.5 rounded-xl px-1 py-3 focus-visible:outline-2 focus-visible:outline-brand-500 sm:grid-cols-[auto_minmax(0,1fr)_auto_6rem_auto] sm:px-2">
                        <Mark name={q.customer} size="sm" />
                        <span className="min-w-0">
                          <span className="block truncate text-base leading-tight font-semibold text-strong group-hover:text-brand-300">{q.customer}</span>
                          <span className="block truncate text-sm text-muted-foreground">
                            {q.service}
                            {q.cadence ? ` · ${q.cadence}` : ""} · by {q.by ?? "a team member"} {shortDay(q.createdAt, timezone)}
                          </span>
                        </span>
                        <span className="col-start-2 justify-self-start sm:col-start-auto"><Chip tone={QUOTE_TONE[q.status] ?? "neutral"}>{QUOTE_WORDS[q.status] ?? q.status}</Chip></span>
                        <span className="row-start-1 text-right text-base font-semibold text-strong tabular-nums max-sm:col-start-3 sm:row-start-auto">{money(q.firstCents ?? q.totalCents)}</span>
                        <ArrowRight aria-hidden className="size-4 text-muted-foreground max-sm:hidden" />
                      </Link>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          </div>
        )
      ) : null}
      {view === "proposals" ? (
        proposals === undefined ? (
          <Skeleton className="h-40 rounded-[1.5rem]" />
        ) : proposals.length === 0 ? (
          <EmptyState title="No proposals yet" detail="Start one with New proposal." />
        ) : (
          <ul className="rounded-[1.5rem] border border-border bg-card px-3 py-1 shadow-(--elevation-xs) sm:px-4">
            {proposals.map((p) => (
              <li key={p._id} className="border-line-subtle not-first:border-t">
                <Link href={p.setupId ? `/app/agents/sales/setups/${p.setupId}` : p.draftId ? workspaceHref(p.draftId, "quotes") : "/app/agents/sales/quotes-proposals"} className="group grid grid-cols-[auto_minmax(0,1fr)] items-center gap-x-3.5 gap-y-1.5 rounded-xl px-1 py-3.5 focus-visible:outline-2 focus-visible:outline-brand-500 sm:grid-cols-[auto_minmax(0,1fr)_auto_auto] sm:px-2">
                  <Mark name={p.customer} segment="commercial" />
                  <span className="min-w-0">
                    <span className="block text-base leading-tight font-semibold break-words text-strong group-hover:text-brand-300">{p.title}</span>
                    <span className="block text-sm text-muted-foreground">
                      {p.customer} · {SEGMENT_WORD[p.template] ?? p.template} · {p.sites} site{p.sites === 1 ? "" : "s"}
                      {p.version ? ` · v${p.version}` : ""}
                    </span>
                  </span>
                  <span className="col-start-2 justify-self-start sm:col-start-auto"><Chip tone={p.status === "accepted" ? "success" : p.status === "changes_requested" || p.status === "expired" ? "warning" : p.status === "declined" ? "danger" : "brand"}>{p.statusWords}</Chip></span>
                  <ArrowRight aria-hidden className="size-4 text-muted-foreground max-sm:hidden" />
                </Link>
              </li>
            ))}
          </ul>
        )
      ) : null}
      {view === "drafts" ? (
        proposalDrafts === undefined ? (
          <Skeleton className="h-40 rounded-[1.5rem]" />
        ) : proposalDrafts.length === 0 ? (
          <EmptyState title="No proposal drafts in progress" detail="Booking drafts are in Internal Booking." />
        ) : (
          <ul className="rounded-[1.5rem] border border-border bg-card px-3 py-1 shadow-(--elevation-xs) sm:px-4">
            {proposalDrafts.map((d) => (
              <li key={d._id} className="border-line-subtle not-first:border-t">
                <Link href={workspaceHref(d._id, "quotes")} className="group flex items-center gap-3.5 rounded-xl px-1 py-3.5 focus-visible:outline-2 focus-visible:outline-brand-500 sm:px-2">
                  <Mark name={d.customer ?? "New"} segment="commercial" />
                  <span className="min-w-0 flex-1">
                    <span className="block text-base leading-tight font-semibold break-words text-strong">{d.customer ?? "Customer not chosen"}</span>
                    <span className="block text-sm text-muted-foreground">
                      {SEGMENT_WORD[d.segment] ?? d.segment} proposal · edited by {d.by ?? "a team member"} {shortDay(d.updatedAt, timezone)}
                    </span>
                  </span>
                  <span className="inline-flex min-h-10 shrink-0 items-center rounded-xl bg-brand-soft px-3.5 text-sm font-semibold text-brand-pressed transition-colors group-hover:bg-brand-500 group-hover:text-white dark:text-brand-200">Continue</span>
                </Link>
              </li>
            ))}
          </ul>
        )
      ) : null}
      <p className="mt-5 text-sm text-muted-foreground">
        Booking for a customer?{" "}
        <Link href={INTERNAL_BOOKING_PATH} className="font-medium text-strong underline-offset-4 hover:underline">
          Go to Internal Booking
        </Link>
      </p>
    </div>
  );
}
