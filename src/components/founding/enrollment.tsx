"use client";

import Link from "next/link";
import { useEffect, type ReactNode } from "react";

import { Button } from "@/components/ui/button";
import { trackFounding } from "@/lib/founding/analytics";
import { CTA, STATUS } from "@/lib/founding/content";
import { holidayCopy, TRIAL_SIGNUP_PATH } from "@/lib/holiday/content";
import { ACCESS_BOOK_PATH } from "@/lib/hosts";
import { closingDate } from "@/lib/founding/view";
import { cn } from "@/lib/utils";

import { useFounding, useFoundingHref } from "./status-context";

const ctaShape = "h-12! rounded-[10px]! px-6! text-[15px]! before:rounded-[9px]!";

/**
 * The one primary action. While the holiday offer runs it is "Start your free trial" and goes to sign-up with Operate
 * chosen (the trial, then the early-user price). Otherwise, while a claim can start it is "Claim founding access" and
 * goes to the claim form; once enrollment is not open it becomes the configured next step (start on Operate, or talk
 * with us on the access host's booking page), so a closed offer never shows a claim button.
 */
function useAction(): { href: string; words: string; track: (position: string) => void } {
  const { view } = useFounding();
  const to = useFoundingHref();
  if (view.holiday) return { href: to(TRIAL_SIGNUP_PATH), words: holidayCopy(view.holiday.trialDays, view.holiday.endsAt).cta, track: (position) => trackFounding("founding_trial_selected", position) };
  if (view.canClaim) return { href: "#claim", words: CTA, track: (position) => trackFounding("founding_cta_selected", position) };
  if (view.state === "not_open" || view.state === "unavailable") return { href: to(ACCESS_BOOK_PATH), words: STATUS.talkCta, track: () => {} };
  return { href: to(TRIAL_SIGNUP_PATH), words: STATUS.afterCta, track: () => {} };
}

export function ClaimCta({ position, className, fullWidth = false, inverse = false, compact = false }: { position: string; className?: string; fullWidth?: boolean; inverse?: boolean; compact?: boolean }) {
  const { href, words, track } = useAction();
  if (compact) {
    // The header's button, styled like the main site's nav CTA (icon-gradient, 40px, rounded-xl).
    return (
      <a href={href} data-cta-position={position} onClick={() => track(position)} className={cn("icon-gradient h-10 items-center rounded-xl px-4 text-sm font-semibold outline-none focus-visible:ring-2 focus-visible:ring-[#6838ef]/60", className ?? "inline-flex")}>
        {words}
      </a>
    );
  }
  if (inverse) {
    // On the violet closing panel: a white button, same destinations as below.
    return (
      <a href={href} data-cta-position={position} onClick={() => track(position)} className={cn("inline-flex h-12 items-center justify-center rounded-[10px] bg-white px-6 text-[15px] font-semibold text-[#5126c7] shadow-[0_10px_30px_-12px_rgba(0,0,0,0.45)] transition-colors hover:bg-[#f3efff] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white", className)}>
        {words}
      </a>
    );
  }
  return (
    <Button variant="gradient" size="xl" className={cn(ctaShape, fullWidth && "w-full", className)} render={href.startsWith("#") ? <a href={href} data-cta-position={position} onClick={() => track(position)} /> : <Link href={href} data-cta-position={position} onClick={() => track(position)} />}>
      {words}
    </Button>
  );
}

function Unit({ value, label }: { value: number; label: string }) {
  return (
    <div className="min-w-0 rounded-lg bg-[#f3efff] px-3 py-2.5 text-center ring-1 ring-[#6838ef]/10">
      <p className="font-heading text-2xl leading-none tracking-tight text-strong tabular-nums sm:text-[28px]">{String(value).padStart(2, "0")}</p>
      <p className="mt-1.5 text-[11px] font-medium tracking-[0.08em] text-muted-foreground uppercase">{label}</p>
    </div>
  );
}

function Notice({ title, body, children }: { title: string; body: string; children?: ReactNode }) {
  return (
    <div>
      <p className="font-heading text-lg tracking-tight text-strong">{title}</p>
      <p className="mt-1.5 text-sm leading-relaxed text-muted-foreground">{body}</p>
      {children}
    </div>
  );
}

/**
 * Countdown, closing date, verified count and places left, in one calm card. The count is the server's
 * verified figure; if it can't be read, nothing stands in for it. Places left show only because a real
 * limit exists. The timer is not a live region: it never announces itself.
 */
export function EnrollmentStatus({ className }: { className?: string }) {
  const { view, left } = useFounding();

  useEffect(() => {
    trackFounding("founding_page_viewed");
  }, []);

  const count =
    view.joined === null ? (
      <p className="text-sm text-muted-foreground">{STATUS.countUnavailable}</p>
    ) : (
      <p className="text-sm text-strong">
        <span className="font-semibold tabular-nums">{STATUS.joined(view.joined)}</span>
      </p>
    );

  return (
    <section aria-labelledby="enrollment-title" className={cn("rounded-2xl border border-border bg-card p-5 shadow-[0_18px_44px_-30px_rgba(81,38,199,0.45)] sm:p-6", className)}>
      <h2 id="enrollment-title" className="sr-only">
        Founding enrollment status
      </h2>
      {view.state === "open" && left && view.endsAt !== null ? (
        <>
          <p className="text-xs font-semibold tracking-[0.14em] text-[#5126c7] uppercase">{STATUS.timerLabel}</p>
          <div className="mt-3 grid grid-cols-3 gap-2" role="timer" aria-label={`${left.days} days, ${left.hours} hours and ${left.minutes} minutes`}>
            <Unit value={left.days} label={STATUS.units.days} />
            <Unit value={left.hours} label={STATUS.units.hours} />
            <Unit value={left.minutes} label={STATUS.units.minutes} />
          </div>
          <p className="mt-3 text-sm text-muted-foreground">
            {STATUS.closes} <time dateTime={new Date(view.endsAt).toISOString()} className="font-medium text-strong">{closingDate(view.endsAt, view.timezone)}</time>
          </p>
          <p className="mt-4 border-t border-border pt-4 text-sm text-strong">{STATUS.explain}</p>
          <p className="mt-1 text-sm text-muted-foreground">{STATUS.benefit}</p>
        </>
      ) : view.state === "closed_deadline" || view.state === "closed" ? (
        <Notice {...(view.state === "closed" ? STATUS.closed : STATUS.closedDeadline)}>
          {view.endsAt !== null && view.state === "closed_deadline" ? (
            <p className="mt-2 text-sm text-muted-foreground">
              {STATUS.closes.replace("Closes", "Closed")} <time dateTime={new Date(view.endsAt).toISOString()}>{closingDate(view.endsAt, view.timezone)}</time>
            </p>
          ) : null}
        </Notice>
      ) : view.state === "closed_full" ? (
        <Notice {...STATUS.closedFull} />
      ) : view.state === "unavailable" ? (
        <Notice {...STATUS.unavailable} />
      ) : (
        <Notice {...STATUS.notOpen} />
      )}
      {view.state !== "unavailable" ? (
        <div className="mt-4 flex flex-col gap-1 border-t border-border pt-4 sm:flex-row sm:items-center sm:justify-between">
          {count}
          {view.placesLeft !== null ? <p className="text-sm font-medium text-[#5126c7] tabular-nums">{STATUS.placesLeft(view.placesLeft)}</p> : null}
        </div>
      ) : null}
      {view.joined !== null && view.state !== "unavailable" ? <p className="mt-1 text-xs text-muted-foreground">{STATUS.countNote}</p> : null}
    </section>
  );
}
