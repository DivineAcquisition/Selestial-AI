"use client";

/**
 * The client's Sales work, shown on their profile: deals, quotes, proposals, bookings and Sales recurring
 * plans. Read from Sales and changed there: every row opens its Sales page. Each state is its own word:
 * a proposal accepted is not a booking, and a booking confirmed says nothing about who is cleaning.
 */
import { useQuery } from "convex/react";
import Link from "next/link";

import { Choice, FOCUS, IconTile } from "@/components/app/agreements/look";
import { useCompany } from "@/components/app/company";
import { useNow } from "@/components/app/use-now";
import { BriefcaseBusiness, CalendarIcon, FilesIcon, FileText, RepeatIcon, type LucideIcon } from "@/components/icons";
import { shortDay, usd } from "@/lib/app/agreement-words";
import { dayKey, midway, plural, visitWhen } from "@/lib/app/client-words";
import { cn } from "@/lib/utils";

import { api } from "../../../../convex/_generated/api";
import { day } from "./bits";
import { DIVIDE, H2, linkText, Named, Small } from "./look";
import { OpenDetail } from "./parts";
import type { Profile } from "./profile";

export type Sales = NonNullable<ReturnType<typeof useQuery<typeof api.clientSales.forClient>>>;

export function useClientSales(profile: Profile, wanted = true) {
  const { companyId } = useCompany();
  return useQuery(api.clientSales.forClient, wanted ? { companyId, customerId: profile.id } : "skip");
}

/** Plans Sales made, beside the ones made here. Paused, skipped and changed in Sales. */
export function SalesPlans({ sales }: { sales: Sales }) {
  const { timezone } = useCompany();
  const now = useNow();
  if (!sales.plans.length) return null;
  const today = now ? dayKey(now, timezone) : "";
  const on = (value: string) => shortDay(value, today);
  return (
    <section aria-label="Plans from Sales" className="grid gap-2.5">
      <H2>Made in Sales</H2>
      {sales.plans.map((plan) => (
        <Choice
          key={plan.id}
          icon={RepeatIcon}
          href={plan.href}
          title={`${[plan.service, plan.cadence ? midway(plan.cadence) : null].filter(Boolean).join(", ")}${plan.visitCents !== null ? `, ${usd(plan.visitCents)} a visit` : ""}`}
          detail={
            <>
              <span className="block">
                {plan.property}. {plan.statusWords}
                {plan.pendingChange ? ". A change is waiting for the Owner" : ""}
              </span>
              <span className="block">
                {[`Starts ${on(plan.startDate)}`, plan.bookedThrough ? `booked through ${on(plan.bookedThrough)}` : null, plan.pause ? `paused from ${on(plan.pause.from)}${plan.pause.until ? ` until ${on(plan.pause.until)}` : ""}` : null, plan.endDate ? `last day ${on(plan.endDate)}` : null].filter(Boolean).join(", ")}. {plan.billing}.
              </span>
            </>
          }
        />
      ))}
      <Small>Pause, skip or change these in Sales.</Small>
    </section>
  );
}

const LOST = new Set(["declined"]);
type Tidy = { key: string; icon: LucideIcon; title: string; says: string; detail: string; note?: string | null; href: string; bad?: boolean; jobId?: string | null };
/** Everything Sales has for this client, newest kind first, each opening its own page there. */
export function salesRows(sales: Sales, now: number, timezone: string): Tidy[] {
  const when = (at: number) => (now ? visitWhen(at, now, timezone) : "");
  return [
    ...sales.quotes.map((q): Tidy => ({ key: q.id, icon: FileText, title: `Quote, ${usd(q.visitCents)}${q.kind === "recurring" ? ` a visit${q.cadence ? `, ${midway(q.cadence)}` : ""}` : ""}`, says: q.statusWords, detail: `${q.property}${q.firstCents !== null ? `. First visit ${usd(q.firstCents)}` : ""}. Saved ${day(q.createdAt, timezone)}`, href: q.href, bad: LOST.has(q.status) })),
    ...sales.proposals.map((p): Tidy => ({ key: p.id, icon: FilesIcon, title: p.title, says: p.statusWords, detail: [`Version ${p.latestVersion}`, p.sentVersion ? `version ${p.sentVersion} sent` : "not sent", p.viewCount ? `opened ${plural(p.viewCount, "time")}` : null, p.expiresAt ? `ends ${day(p.expiresAt, timezone)}` : null].filter(Boolean).join(", "), note: p.next, href: p.href, bad: LOST.has(p.status) })),
    ...sales.bookings.map((b): Tidy => ({ key: b.id, icon: CalendarIcon, title: `${b.kind === "recurring" ? "Repeating booking" : "Booking"}, ${when(b.startsAt)}`, says: b.statusWords, detail: `${b.property}, ${usd(b.priceCents)}. ${b.payment}. ${b.agreement}. ${b.schedule}`, note: b.problem, href: b.href, jobId: b.jobId })),
    ...sales.deals.map((d): Tidy => ({
      key: d.id,
      icon: BriefcaseBusiness,
      title: d.title,
      says: d.milestoneWords ?? d.stageWords,
      detail: [d.owner ?? "Nobody has it yet", d.estimateCents !== null ? `about ${usd(d.estimateCents)}` : null, d.followUps === "paused" ? "follow-ups paused" : null].filter(Boolean).join(", "),
      note: d.open && d.nextAction ? `${d.nextAction}${d.nextActionAt ? `. ${d.overdue ? "Was due" : "Due"} ${when(d.nextActionAt)}` : ""}` : d.open ? null : d.closedReason,
      href: d.href,
    })),
  ];
}

/** Quotes, proposals, bookings and deals from Sales, in with the client's papers. */
export function SalesWork({ sales }: { sales: Sales }) {
  const { timezone } = useCompany();
  const now = useNow();
  const rows = salesRows(sales, now, timezone);
  return (
    <Named
      title="Quotes and Sales"
      action={
        <span className="flex flex-wrap gap-x-4">
          <Link href={sales.newBooking} className={cn(linkText, "inline-flex items-center")}>
            New booking
          </Link>
          <Link href={sales.newProposal} className={cn(linkText, "inline-flex items-center")}>
            New proposal
          </Link>
        </span>
      }
    >
      {rows.length ? (
        <ul className={DIVIDE}>
          {rows.map((row) => (
            <li key={row.key} className="flex flex-wrap items-center gap-3.5 py-3 first:pt-0 last:pb-0">
              <IconTile icon={row.icon} />
              <div className="min-w-0 flex-1 basis-48">
                <Link href={row.href} className={cn("text-[0.95rem] font-semibold tracking-[-0.015em] text-strong underline-offset-4 hover:underline", FOCUS)}>
                  {row.title}
                </Link>
                <Small className="leading-snug">{row.detail}</Small>
                {row.note ? <p className="mt-0.5 text-sm font-medium text-strong">{row.note}</p> : null}
                {row.jobId ? (
                  <OpenDetail kind="job" id={row.jobId} className={linkText}>
                    Open the visit
                  </OpenDetail>
                ) : null}
              </div>
              <span className={cn("text-sm font-medium", row.bad ? "text-destructive-foreground" : "text-muted-foreground")}>{row.says}</span>
            </li>
          ))}
        </ul>
      ) : (
        <Small>Nothing in Sales for them yet.</Small>
      )}
    </Named>
  );
}
