"use client";

import type { FunctionReturnType } from "convex/server";

import { Skeleton } from "@/components/ui/skeleton";
import { money } from "@/lib/app/format";
import { cn } from "@/lib/utils";

import type { api } from "../../../../convex/_generated/api";
import { hoursWords, minutesToTime, ReadyLine, SummaryRow, type Readiness } from "./kit";
import { Ticket } from "./look";
import type { DraftData, Working } from "./use-draft";

type Summary = FunctionReturnType<typeof api.sales.price>;
type Booking = Extract<Summary, { mode: "booking" }>;
type Need = Booking["needs"][number];

export function Lines({ visit, title }: { visit: NonNullable<Booking["visit"]>; title: string }) {
  return (
    <div className="grid gap-1.5">
      <p className="text-xs font-semibold text-muted-foreground">{title}</p>
      <dl className="grid gap-1">
        {visit.lines
          .filter((line) => line.amountCents !== 0 || line.kind === "base")
          .map((line) => (
            <SummaryRow key={line.key + line.label} label={line.label} value={money(line.amountCents)} muted={line.kind !== "base"} />
          ))}
      </dl>
    </div>
  );
}

export function NeedsList({ needs }: { needs: Need[] }) {
  if (!needs.length) return <p className="rounded-lg border border-brand-500/25 bg-brand-500/[.06] dark:bg-brand-500/15 px-3 py-2 text-sm text-strong">Nothing missing.</p>;
  return (
    <div className="rounded-lg border border-brand-500/25 bg-brand-500/[.06] dark:bg-brand-500/15 p-3">
      <p className="text-xs font-semibold text-strong">Still needed</p>
      <ul className="mt-1.5 grid gap-1 text-sm">
        {needs.map((need) => (
          <li key={need.key}>
            <a href={`#${need.section === "review" ? "review" : need.section}`} className={cn("underline-offset-2 hover:underline", need.blocking ? "text-strong" : "text-muted-foreground")}>
              {need.label}
            </a>
          </li>
        ))}
      </ul>
    </div>
  );
}

function scheduleReadiness(booking: Booking, working: Working): { state: Readiness; detail: string } {
  if (booking.startsAt === null) return { state: "waiting", detail: "Choose a date and time." };
  if (working.body.schedule?.proposed) return { state: "waiting", detail: "Proposed date: not held until confirmed." };
  const c = booking.capacity;
  if (!c) return { state: "unknown", detail: "Choose a service to check capacity." };
  if (c.state === "fits" || c.state === "tight") return { state: "done", detail: c.why };
  if (c.state === "unknown") return { state: "unknown", detail: c.why };
  return { state: "blocked", detail: c.why };
}

/** The live summary beside the form: priced on the server whenever the draft is saved. */
export function BookingSummary({ data, working, summary, saving }: { data: DraftData; working: Working; summary: Summary | undefined; saving: boolean }) {
  if (!summary) return <Skeleton className="h-96 rounded-2xl" />;
  if (summary.mode !== "booking") return null;
  const recurring = working.bookingKind === "recurring";
  const property = data.properties.find((p) => p._id === working.propertyId);
  const tz = data.timezone;
  const payment = working.body.payment?.policy;
  const agreement = working.body.agreement;
  const schedule = scheduleReadiness(summary, working);
  const lead = summary.first ?? summary.visit;
  return (
    <div className="grid gap-4">
      <section aria-labelledby="summary-title">
        <Ticket
          top={
            <>
              <div className="flex items-center justify-between gap-2">
                <p id="summary-title" className="text-sm font-medium text-muted-foreground">
                  {recurring ? "First visit" : summary.visit?.outcome === "estimate" ? "Estimate" : "This visit"}
                </p>
                {/* What is being done with the draft right now, in words as well as a dot. */}
                <span role="status" className="inline-flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
                  <span aria-hidden className={cn("size-1.5 rounded-full", saving ? "animate-pulse bg-warning motion-reduce:animate-none" : "bg-success")} />
                  {saving ? "Re-checking" : "Checked"}
                </span>
              </div>
              <p className="mt-0.5 font-heading text-[2.9rem] leading-[1.05] font-semibold tracking-[-0.055em] text-strong tabular-nums" aria-live="polite">
                {summary.firstCents !== null ? money(summary.firstCents) : summary.visit?.outcome === "walkthrough" ? <span className="text-3xl">Walkthrough</span> : "—"}
              </p>
              {recurring && summary.ongoingCents !== null ? <p className="text-sm text-muted-foreground">then {money(summary.ongoingCents)} a visit{summary.cadence ? `, ${summary.cadence.charAt(0).toLowerCase()}${summary.cadence.slice(1)}` : ""}</p> : null}
              <p className="mt-3 text-sm font-semibold text-strong">{summary.first && summary.visit ? `${summary.first.name}, then ${summary.visit.name}` : summary.visit ? summary.visit.name : "No service chosen"}</p>
              <p className="truncate text-sm text-muted-foreground">{property ? `${property.address.line1}, ${property.address.city}` : "No address yet"}</p>
            </>
          }
        >
          <div className="grid gap-4">
            {summary.override ? (
              <div className="rounded-lg border border-brand-500/25 bg-brand-500/[.06] dark:bg-brand-500/15 p-2.5 text-xs">
                <p className="font-medium text-strong">Price changed by staff</p>
                <p className="text-muted-foreground">
                  Calculated {summary.override.referenceCents !== null ? money(summary.override.referenceCents) : "—"} → proposed {money(summary.override.proposedCents)}. {summary.override.reason ? `Reason: ${summary.override.reason}` : "Needs a reason."}
                </p>
              </div>
            ) : null}
            <dl className="grid gap-2">
              <SummaryRow label="Due now" value={summary.dueNowCents !== null ? money(summary.dueNowCents) : "—"} strong />
              <SummaryRow label={recurring ? "First visit balance" : "Balance later"} value={summary.dueLaterCents !== null ? money(summary.dueLaterCents) : "—"} muted />
              {lead ? (
                <>
                  <SummaryRow label="Time on site" value={hoursWords(Math.max(15, lead.time.elapsedMinutes))} />
                  <SummaryRow label="Crew" value={`${lead.time.crewSize} cleaner${lead.time.crewSize === 1 ? "" : "s"}`} />
                </>
              ) : null}
              {lead && summary.startsAt !== null ? (
                <SummaryRow
                  label="Arrives"
                  value={`${new Intl.DateTimeFormat("en-US", { timeZone: tz, weekday: "short", month: "short", day: "numeric" }).format(new Date(summary.startsAt))}, ${minutesToTime(working.body.schedule?.arrivalMinute ?? 0)}`}
                />
              ) : null}
            </dl>
            <NeedsList needs={summary.needs} />
            {summary.visit ? (
              <details className="group border-t border-line-subtle pt-3">
                <summary className="cursor-pointer text-sm font-semibold text-strong focus-visible:outline-2 focus-visible:outline-brand-500">How the price adds up</summary>
                <div className="mt-3 grid gap-4">
                  {summary.first ? <Lines visit={summary.first} title={`First visit · ${summary.first.name}`} /> : null}
                  <Lines visit={summary.visit} title={recurring ? `Each visit after · ${summary.visit.name}` : "Price"} />
                  {recurring && summary.ongoingCents !== null ? (
                    <dl className="grid gap-1 border-t border-border pt-3">
                      <SummaryRow label="Ongoing, per visit" value={money(summary.ongoingCents)} strong />
                      {summary.cadence ? <SummaryRow label="Cadence" value={summary.cadence} muted /> : null}
                    </dl>
                  ) : null}
                </div>
              </details>
            ) : null}
            <details className="group border-t border-line-subtle pt-3" open={schedule.state === "blocked"}>
              <summary className="cursor-pointer text-sm font-semibold text-strong focus-visible:outline-2 focus-visible:outline-brand-500">Schedule, payment and agreement</summary>
              <ul className="mt-3 grid gap-2.5">
              <ReadyLine label="Schedule" state={schedule.state} detail={schedule.detail} />
              <ReadyLine label="Payment" state={!payment ? "waiting" : payment === "deposit" || payment === "full" ? "waiting" : "done"} detail={!payment ? "Choose how the customer pays." : payment === "deposit" || payment === "full" ? "A payment link goes out with the booking." : payment === "external" ? "Recorded when received." : "Invoiced later."} />
              <ReadyLine label="Agreement" state={!agreement?.required ? "not_needed" : summary.agreement?.covering ? "done" : "waiting"} detail={!agreement?.required ? null : summary.agreement?.covering ? `Covered by “${summary.agreement?.covering?.title}”, already signed.` : "Sent for the customer's signature with the booking."} />
            </ul>
            </details>
            <p className="text-xs text-muted-foreground">Selestial prices this and checks crew and coverage as you edit.</p>
          </div>
        </Ticket>
      </section>
      {summary.contribution ? (
        <details className="rounded-2xl white-box px-4 py-3">
          <summary className="cursor-pointer text-sm font-medium text-strong">Estimated costs (Owner only)</summary>
          <div className="mt-3 grid gap-1.5 text-sm">
            {summary.contribution.result ? (
              <dl className="grid gap-1">
                <SummaryRow label="Revenue" value={money(summary.contribution.revenueCents)} />
                {summary.contribution.result.costs.map((line) => (
                  <SummaryRow key={line.key} label={line.label} value={`−${money(line.cents)}`} muted />
                ))}
                <SummaryRow label="Contribution (estimate)" value={money(summary.contribution.result.contributionCents)} strong />
              </dl>
            ) : null}
            {summary.contribution.why ? <p className="text-xs text-warning-foreground">{summary.contribution.why}</p> : null}
            <p className="text-xs text-muted-foreground">This is not net profit: overhead, travel and taxes are not included unless entered.</p>
          </div>
        </details>
      ) : null}
    </div>
  );
}
