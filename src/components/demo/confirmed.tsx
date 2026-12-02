"use client";

/**
 * /demo/confirmed: after someone books a Selestial demo (docs/sales/demo-confirmed.md).
 *
 * Open to anyone. Without a verified booking it is the general pre-call page: the welcome video and what the
 * call covers. A booking the calendar confirmed adds the appointment, the call-prep question and the $29 first
 * Recruiter month, which is never shown before that.
 *
 * The confirmation key arrives in the address's fragment (/demo/confirmed#<key>). It is read once, kept for
 * this tab in sessionStorage (so a refresh works), and removed from the address bar at once, so it is never
 * copied, shown or sent anywhere. Everything about the appointment comes from api.demoBookings.view, which
 * shows details only after the calendar's webhook (GoHighLevel or Cal.com) confirmed the booking.
 *
 * Buying Recruiter is never needed to see the booking or manage it: the appointment card is the same whatever
 * happens to the offer.
 *
 * An iClosed booking (/ai-team) also shows iClosed's own call-details widget near the top. It reads the booking from
 * the page's query string (iClosed's opaque ids only; the server dropped the rest), so the key in the fragment is
 * removed first, then the query once the widget's frame exists. Its context is kept for this tab so a refresh
 * shows it again. Without that context no widget is shown and nothing claims a booking.
 *
 * Consent-gated tools (src/components/consent) load here only once the address is clean, so no tool ever sees a
 * confirmation key or a booking id. A booking the calendar's webhook confirmed counts once as Meta's "Schedule"
 * (src/lib/campaign/analytics.ts).
 */
import { useQuery } from "convex/react";
import Image from "next/image";
import { Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";

import { startRecruiter as startRecruiterAction, saveFocus as saveFocusAction } from "@/app/demo/confirmed/actions";
import { Logo, LogoMark } from "@/components/brand/logo";
import { IclosedWidget, type WidgetState } from "@/components/campaign/iclosed-widget";
import { ConsentControls } from "@/components/consent/banner";
import { Trackers } from "@/components/consent/trackers";
import { WelcomeVideo } from "@/components/media/welcome-video";
import { Button } from "@/components/ui/button";
import { SelectionCards } from "@/components/ui/selection/cards";
import { Skeleton } from "@/components/ui/skeleton";
import { ICLOSED } from "@/lib/campaign/ai-team";
import { trackConfirmedBooking } from "@/lib/campaign/analytics";
import type { TrackingTool } from "@/lib/consent/tools";
import { trackDemo, trackOnce } from "@/lib/demo/analytics";
import { pixelLoaded } from "@/lib/meta/pixel";
import { DEMO_WELCOME_VIDEO } from "@/lib/demo/video";
import { cn } from "@/lib/utils";

import { DEMO_FOCUS, DEMO_FOCUS_WORDS, type DemoFocus } from "../../../convex/lib/demo/booking";
import { api } from "../../../convex/_generated/api";
import { DemoProviders } from "./providers";

export type DemoLinks = { home: string; rebook: string; privacy: string; terms: string; recruiterSetup: string; recruiterHome: string; recruiterApplicants: string; recruiterForms: string; recruiterStart: string; signIn: string };

type View = NonNullable<ReturnType<typeof useQuery<typeof api.demoBookings.view>>>;
type Verified = Extract<View, { state: "confirmed" | "cancelled" | "requested" | "past" }>;

export const SUPPORT_EMAIL = "support@selestial.io";
const KEY_STORE = "selestial.demo.confirmation";
/** Not a key: the booking went through (Cal.com redirected here) but its page couldn't be made. */
const BOOKED_WITHOUT_PAGE = "booked";
const usd = (cents: number) => new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", minimumFractionDigits: cents % 100 ? 2 : 0 }).format(cents / 100);

/** Reads the key from the fragment (or this tab's memory of it) and takes it out of the address bar. */
function useConfirmationKey(): string | null | undefined {
  const [key, setKey] = useState<string | null | undefined>(undefined);
  useEffect(() => {
    const fromHash = window.location.hash.replace(/^#/, "").trim();
    // Cal.com redirected here after a booking, but no confirmation page could be made for it just now.
    if (fromHash === "booked") {
      window.history.replaceState(null, "", `${window.location.pathname}${window.location.search}`);
      // eslint-disable-next-line react-hooks/set-state-in-effect -- read once from the address after mount
      setKey(BOOKED_WITHOUT_PAGE);
      return;
    }
    let found: string | null = /^[a-z0-9]{20,80}$/i.test(fromHash) ? fromHash : null;
    try {
      if (found) window.sessionStorage.setItem(KEY_STORE, found);
      else found = window.sessionStorage.getItem(KEY_STORE);
    } catch {
      // Storage refused: the key in this load still works.
    }
    // The fragment goes at once; an iClosed query stays until its widget has read it (CallDetails).
    if (window.location.hash) window.history.replaceState(null, "", `${window.location.pathname}${window.location.search}`);
    setKey(found);
  }, []);
  return key;
}

export function DemoConfirmed({ links, tools, iclosed }: { links: DemoLinks; tools: TrackingTool[]; /** iClosed's booking context from the server, or null. */ iclosed: string | null }) {
  const [clean, setClean] = useState(false);
  return (
    <div className="flex min-h-dvh flex-col bg-[#f8f9fc] text-strong">
      <a href="#main" className="sr-only focus:not-sr-only focus:fixed focus:top-3 focus:left-3 focus:z-50 focus:rounded-lg focus:bg-[#6838ef] focus:px-3.5 focus:py-2 focus:text-sm focus:text-white">
        Skip to content
      </a>
      <header className="border-b border-border bg-white">
        <div className="mx-auto flex h-16 max-w-5xl items-center justify-between px-5 sm:px-6">
          <a href={links.home} className="rounded-md focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[#6838ef]" aria-label="Selestial home">
            <Logo />
          </a>
          <a href={`mailto:${SUPPORT_EMAIL}`} className="text-sm font-medium text-muted-foreground underline-offset-4 hover:text-strong hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#6838ef]">
            Need help?
          </a>
        </div>
      </header>
      <main id="main" className="flex-1">
        <DemoProviders unavailable={<Notice title="This page isn’t available right now" body="Your booking is unaffected. Your confirmation email from the calendar has the details." links={links} />}>
          <Body links={links} iclosed={iclosed} onClean={() => setClean(true)} />
        </DemoProviders>
      </main>
      <footer className="border-t border-border bg-white">
        <div className="mx-auto flex max-w-5xl flex-wrap items-center justify-between gap-3 px-5 py-6 text-sm text-muted-foreground sm:px-6">
          <span>© {new Date().getFullYear()} Selestial</span>
          <nav aria-label="Legal and support" className="flex flex-wrap gap-x-5 gap-y-2">
            <a href={links.privacy} className="hover:text-strong hover:underline">
              Privacy
            </a>
            <a href={links.terms} className="hover:text-strong hover:underline">
              Terms
            </a>
            <a href={`mailto:${SUPPORT_EMAIL}`} className="hover:text-strong hover:underline">
              {SUPPORT_EMAIL}
            </a>
          </nav>
        </div>
      </footer>
      <ConsentControls tools={tools} />
      {clean ? (
        <Suspense fallback={null}>
          <Trackers tools={tools} />
        </Suspense>
      ) : null}
    </div>
  );
}

function Body({ links, iclosed, onClean }: { links: DemoLinks; iclosed: string | null; onClean: () => void }) {
  const key = useConfirmationKey();
  const view = useQuery(api.demoBookings.view, key && key !== BOOKED_WITHOUT_PAGE ? { key } : "skip");
  const context = useIclosedContext(iclosed, key !== undefined);
  const [details, setDetails] = useState<WidgetState | null>(null);
  // The address is clean once the fragment is gone and, for an iClosed booking, its widget has read the query.
  const settled = key !== undefined && context !== undefined && (context === null || (details !== null && details !== "loading"));
  useEffect(() => {
    if (!settled) return;
    if (window.location.search) window.history.replaceState(null, "", window.location.pathname);
    onClean();
  }, [settled, onClean]);
  const onFrame = useCallback(() => {
    // The frame's address is fixed now: iClosed's ids can leave the address bar.
    window.history.replaceState(null, "", window.location.pathname);
  }, []);
  const top = context ? <CallDetails onState={setDetails} onFrame={onFrame} /> : null;
  if (key === undefined || (key && key !== BOOKED_WITHOUT_PAGE && view === undefined)) return <Loading />;
  // No booking, a link that isn't valid any more, or one the calendar hasn't confirmed: the open pre-call page.
  if (!view || view.state === "invalid" || view.state === "expired" || view.state === "unconfirmed") return <Open top={top} />;
  if (view.state === "confirming") return <Open confirming top={top} />;
  return <Confirmed view={view} links={links} confirmationKey={key!} top={top} providerDetails={details === "ready"} />;
}

const ICLOSED_STORE = "selestial.demo.iclosed";

/**
 * iClosed's booking context for this tab: from the server (just redirected here) or, after a refresh, from this
 * tab's memory, put back in the address for the moment the widget is created. Undefined until known; null when none.
 */
function useIclosedContext(fromServer: string | null, keyRead: boolean): string | null | undefined {
  const [context, setContext] = useState<string | null | undefined>(undefined);
  useEffect(() => {
    if (!keyRead) return;
    let value = fromServer;
    try {
      if (value) window.sessionStorage.setItem(ICLOSED_STORE, value);
      else value = window.sessionStorage.getItem(ICLOSED_STORE);
    } catch {
      // Storage refused: only this load has the context.
    }
    const usable = value && /^[\w .:+\-/=&%]{1,1500}$/.test(value) && new URLSearchParams(value).get("previewId") ? value : null;
    if (usable && window.location.search !== `?${usable}`) window.history.replaceState(null, "", `${window.location.pathname}?${usable}`);
    // eslint-disable-next-line react-hooks/set-state-in-effect -- the tab's memory is only readable after mount
    setContext(usable);
  }, [fromServer, keyRead]);
  return context;
}

/** iClosed's own booking details, provider-rendered. Never claims a booking itself: if iClosed shows none, it says so. */
function CallDetails({ onState, onFrame }: { onState: (state: WidgetState) => void; onFrame: () => void }) {
  return (
    <section aria-labelledby="call-details-title" className="grid gap-3">
      <h2 id="call-details-title" className="font-heading text-xl tracking-tight sm:text-2xl">
        Your call details
      </h2>
      <div className="overflow-hidden rounded-3xl border border-[#e2d9ff] bg-white p-2 shadow-[0_24px_60px_-40px_rgba(81,38,199,0.45)] sm:p-3">
        <IclosedWidget
          kind="details"
          dataUrl={ICLOSED.details.dataUrl}
          title={ICLOSED.details.title}
          height={ICLOSED.details.height}
          onState={onState}
          onFrame={onFrame}
          renderStatus={(state, retry) =>
            state === "loading" ? (
              <div role="status" aria-label="Loading your call details" className="h-full animate-pulse rounded-2xl bg-[#f8f9fc] motion-reduce:animate-none" />
            ) : (
              <div role="status" className="grid gap-3 p-4 text-sm text-muted-foreground sm:p-5">
                <p>
                  {state === "hidden" ? "We couldn’t find the details of this booking here." : "Your booking details couldn’t load."} Your confirmation email from the calendar has the time and the links to change it.
                </p>
                {state === "failed" ? (
                  <button type="button" onClick={retry} className={cn(secondaryLink, "h-10 w-fit px-4 text-sm")}>
                    Try again
                  </button>
                ) : null}
              </div>
            )
          }
        />
      </div>
    </section>
  );
}

// ── Page states ──────────────────────────────────────────────────────────────────────────────────

function Shell({ children }: { children: React.ReactNode }) {
  return <div className="mx-auto grid max-w-5xl gap-12 px-5 py-10 sm:px-6 sm:py-14 lg:gap-16">{children}</div>;
}

function Loading() {
  return (
    <Shell>
      <div role="status" aria-label="Loading your booking" className="grid gap-4">
        <Skeleton className="h-6 w-48 rounded-full" />
        <Skeleton className="h-12 w-full max-w-2xl rounded-xl" />
        <Skeleton className="h-56 w-full rounded-3xl" />
      </div>
    </Shell>
  );
}

/** What every booking's pre-call page leads with, whichever calendar and offer it came from. */
const HEADLINE = "You’re booked. Here’s how to get the most from your call.";

/** The pre-call page for anyone: no appointment details and no Recruiter offer, which comes only with a confirmed booking. */
function Open({ confirming = false, top }: { confirming?: boolean; top?: React.ReactNode }) {
  const viewed = useRef(false);
  useEffect(() => {
    if (viewed.current) return;
    viewed.current = true;
    trackDemo("demo_confirmation_viewed", { state: confirming ? "confirming" : "open" });
  }, [confirming]);
  return (
    <Shell>
      <section aria-labelledby="open-title" className="max-w-2xl">
        <p className="inline-flex items-center gap-2 rounded-full bg-[#eee8ff] px-3 py-1 text-xs font-semibold text-[#5126c7]">
          <span aria-hidden className={cn("size-1.5 rounded-full bg-[#6838ef]", confirming && "animate-pulse motion-reduce:animate-none")} />
          {confirming ? "Confirming your booking" : "Your call with Selestial"}
        </p>
        <h1 id="open-title" className="mt-4 font-heading text-[34px] leading-[1.08] tracking-[-0.02em] text-balance sm:text-[44px]">
          {HEADLINE}
        </h1>
        <p role={confirming ? "status" : undefined} className="mt-4 text-[16px] leading-relaxed text-muted-foreground sm:text-lg">
          {confirming
            ? "The calendar is sending us your appointment. This page updates by itself, and your confirmation email has the time and the links to change it."
            : "Your confirmation email has the time and the links to join or reschedule. A few minutes here will help us make the most of our time together."}
        </p>
      </section>
      {top}
      <Welcome />
      <Expectations />
    </Shell>
  );
}

function Notice({ title, body, links, rebook, support }: { title: string; body: string; links: DemoLinks; rebook?: boolean; support?: boolean }) {
  return (
    <Shell>
      <section aria-labelledby="notice-title" className="max-w-2xl rounded-3xl border border-border bg-white p-6 sm:p-8">
        <h1 id="notice-title" className="font-heading text-2xl tracking-tight sm:text-3xl">
          {title}
        </h1>
        <p className="mt-3 text-muted-foreground">{body}</p>
        <div className="mt-6 flex flex-wrap gap-3">
          {rebook ? (
            <a href={links.rebook} className={primaryLink}>
              Book a time
            </a>
          ) : null}
          {support ? (
            <a href={`mailto:${SUPPORT_EMAIL}`} className={secondaryLink}>
              Contact support
            </a>
          ) : null}
        </div>
      </section>
    </Shell>
  );
}

const primaryLink = "inline-flex h-11 items-center justify-center rounded-[10px] bg-[#6838ef] px-5 text-[15px] font-medium text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.18)] transition-colors hover:bg-[#5126c7] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#6838ef]";
const secondaryLink = "inline-flex h-11 items-center justify-center rounded-[10px] border border-border bg-white px-5 text-[15px] font-medium text-strong transition-colors hover:bg-[#f8f9fc] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#6838ef]";

function Confirmed({ view, links, confirmationKey, top, providerDetails }: { view: Verified; links: DemoLinks; confirmationKey: string; top?: React.ReactNode; /** iClosed's widget is showing the appointment. */ providerDetails?: boolean }) {
  const viewed = useRef(false);
  useEffect(() => {
    if (viewed.current) return;
    viewed.current = true;
    trackDemo("demo_confirmation_viewed", { state: view.state });
  }, [view.state]);
  useConfirmedConversion(view.state === "confirmed" ? view.conversion : null);
  const cancelled = view.state === "cancelled";
  return (
    <Shell>
      <section aria-labelledby="booking-title" className="grid gap-8 lg:grid-cols-[1.05fr_1fr] lg:items-start">
        <div className="max-w-xl">
          <p className={cn("inline-flex items-center gap-2 rounded-full px-3 py-1 text-xs font-semibold", cancelled ? "bg-muted text-muted-foreground" : "bg-[#eee8ff] text-[#5126c7]")}>
            <span aria-hidden className={cn("size-1.5 rounded-full", cancelled ? "bg-muted-foreground" : "bg-[#6838ef]")} />
            {cancelled ? "This call was cancelled" : view.state === "requested" ? "Your call is requested" : view.state === "past" ? "Your call has taken place" : view.rescheduled ? "Your call is rescheduled" : "Your call is confirmed"}
          </p>
          <h1 id="booking-title" className="mt-4 font-heading text-[34px] leading-[1.08] tracking-[-0.02em] text-balance sm:text-[44px]">
            {cancelled ? "Your call was cancelled." : HEADLINE}
          </h1>
          <p className="mt-4 text-[16px] leading-relaxed text-muted-foreground sm:text-lg">
            {cancelled
              ? "Pick a new time whenever it suits you. Nothing else needs to change."
              : "We’ll start with how your business runs today, then focus on where Selestial could help most."}
          </p>
        </div>
        {providerDetails ? null : <Appointment view={view} links={links} />}
      </section>
      {top}

      {!cancelled ? <Welcome /> : null}
      <Offer view={view} links={links} confirmationKey={confirmationKey} />
      {!cancelled ? <Prep initial={view.focus} confirmationKey={confirmationKey} /> : null}
      {!cancelled ? <Expectations /> : null}
    </Shell>
  );
}

/**
 * The primary conversion: a booking the calendar's own webhook confirmed, counted once (Meta "Schedule"). Only
 * within 48 hours of confirmation, and only if the visitor's choice loaded the Pixel; it waits up to a minute for
 * the Pixel after a choice is made on this page.
 */
function useConfirmedConversion(conversion: { ref: string; fresh: boolean; provider: string } | null | undefined) {
  useEffect(() => {
    if (!conversion?.fresh) return;
    let tries = 0;
    const attempt = () => {
      if (pixelLoaded()) {
        trackConfirmedBooking({ ref: conversion.ref, provider: conversion.provider });
        return true;
      }
      return ++tries > 30;
    };
    if (attempt()) return;
    const timer = window.setInterval(() => attempt() && window.clearInterval(timer), 2000);
    return () => window.clearInterval(timer);
  }, [conversion?.ref, conversion?.fresh, conversion?.provider]);
}

// ── The appointment ──────────────────────────────────────────────────────────────────────────────

function fmt(at: number, timeZone: string | null, options: Intl.DateTimeFormatOptions): string {
  try {
    return new Intl.DateTimeFormat("en-US", { ...options, ...(timeZone ? { timeZone } : {}) }).format(new Date(at));
  } catch {
    return new Intl.DateTimeFormat("en-US", options).format(new Date(at));
  }
}

function icsDate(at: number): string {
  return new Date(at).toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");
}

function icsText(text: string): string {
  return text.replace(/\\/g, "\\\\").replace(/;/g, "\\;").replace(/,/g, "\\,").replace(/\r?\n/g, "\\n");
}

function Appointment({ view, links }: { view: Verified; links: DemoLinks }) {
  const b = view.booking;
  const cancelled = view.state === "cancelled";
  const start = b.startTime;
  const end = b.endTime;
  const tz = b.timeZone;
  const minutes = start !== null && end !== null ? Math.round((end - start) / 60_000) : null;
  const zoneName = start !== null ? fmt(start, tz, { timeZoneName: "long" }).split(", ").pop() : null;
  const where = b.meetingUrl ? (b.location && b.location !== "Video call" ? b.location : "Video call") : b.location;
  const calendar = useMemo(() => {
    if (start === null || end === null) return null;
    const details = [b.links ? `Reschedule: ${b.links.reschedule}` : null, b.links ? `Cancel: ${b.links.cancel}` : null].filter(Boolean).join("\n");
    const place = b.meetingUrl ?? b.location ?? "";
    const ics = ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//Selestial//Demo//EN", "BEGIN:VEVENT", `UID:${icsDate(start)}-demo@selestial.io`, `DTSTAMP:${icsDate(start)}`, `DTSTART:${icsDate(start)}`, `DTEND:${icsDate(end)}`, `SUMMARY:${icsText(b.title)}`, place ? `LOCATION:${icsText(place)}` : null, details ? `DESCRIPTION:${icsText(details)}` : null, "END:VEVENT", "END:VCALENDAR"].filter(Boolean).join("\r\n");
    const google = `https://calendar.google.com/calendar/render?${new URLSearchParams({ action: "TEMPLATE", text: b.title, dates: `${icsDate(start)}/${icsDate(end)}`, details, location: place }).toString()}`;
    return { ics: `data:text/calendar;charset=utf-8,${encodeURIComponent(ics)}`, google };
  }, [start, end, b.title, b.meetingUrl, b.location, b.links]);

  return (
    <div className={cn("rounded-3xl border bg-white p-6 shadow-[0_24px_60px_-40px_rgba(81,38,199,0.45)] sm:p-7", cancelled ? "border-border" : "border-[#e2d9ff]")}>
      <div className="flex items-start gap-3">
        <span aria-hidden className="grid size-11 shrink-0 place-items-center rounded-2xl bg-[#eee8ff] text-[#5126c7]">
          <svg viewBox="0 0 24 24" className="size-5" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
            <rect x="3.5" y="5" width="17" height="15" rx="2.5" />
            <path d="M3.5 9.5h17M8 3v4M16 3v4" />
          </svg>
        </span>
        <div className="min-w-0">
          <h2 className={cn("font-heading text-lg leading-snug tracking-tight", cancelled && "text-muted-foreground line-through")}>{b.title}</h2>
          {b.host ? <p className="text-sm text-muted-foreground">with {b.host}</p> : null}
        </div>
      </div>
      <dl className="mt-5 grid gap-3 text-[15px]">
        {start !== null ? (
          <Row label="Date">{fmt(start, tz, { weekday: "long", month: "long", day: "numeric", year: "numeric" })}</Row>
        ) : null}
        {start !== null && end !== null ? (
          <Row label="Time">
            {fmt(start, tz, { hour: "numeric", minute: "2-digit" })} – {fmt(end, tz, { hour: "numeric", minute: "2-digit" })}
            <span className="block text-sm text-muted-foreground">{zoneName}{tz ? ` (${tz.replace(/_/g, " ")})` : ""}</span>
          </Row>
        ) : null}
        {minutes ? <Row label="Duration">{minutes} minutes</Row> : null}
        {where ? (
          <Row label="Where">
            {where}
            {b.meetingUrl && !cancelled ? (
              <a href={b.meetingUrl} target="_blank" rel="noopener noreferrer" className="mt-0.5 block text-sm font-medium text-[#5126c7] underline-offset-4 hover:underline">
                Join link
              </a>
            ) : null}
          </Row>
        ) : null}
      </dl>
      {cancelled ? (
        <div className="mt-6 border-t border-border pt-5">
          <a href={links.rebook} className={primaryLink}>
            Book a new time
          </a>
        </div>
      ) : view.state === "past" ? null : (
        <div className="mt-6 grid gap-2 border-t border-border pt-5 sm:grid-cols-3">
          {calendar ? (
            <details className="group relative sm:col-span-1">
              <summary className={cn(secondaryLink, "w-full cursor-pointer list-none px-3 text-sm [&::-webkit-details-marker]:hidden")}>Add to calendar</summary>
              <div className="absolute left-0 z-10 mt-2 grid w-56 gap-1 rounded-xl border border-border bg-white p-1.5 text-sm shadow-lg">
                <a href={calendar.google} target="_blank" rel="noopener noreferrer" className="rounded-lg px-3 py-2 hover:bg-[#f8f9fc]">
                  Google Calendar
                </a>
                <a href={calendar.ics} download="selestial-demo.ics" className="rounded-lg px-3 py-2 hover:bg-[#f8f9fc]">
                  Apple, Outlook or other (.ics)
                </a>
              </div>
            </details>
          ) : null}
          {b.links ? (
            <>
              <a href={b.links.reschedule} target="_blank" rel="noopener noreferrer" className={cn(secondaryLink, "px-3 text-sm")}>
                Reschedule
              </a>
              <a href={b.links.cancel} target="_blank" rel="noopener noreferrer" className={cn(secondaryLink, "px-3 text-sm text-muted-foreground")}>
                Cancel booking
              </a>
            </>
          ) : null}
        </div>
      )}
      {view.state === "requested" ? <p className="mt-4 text-sm text-muted-foreground">The host still has to accept this time. You’ll get an email from the calendar when they do.</p> : null}
    </div>
  );
}

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="grid grid-cols-[6rem_1fr] gap-3">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="min-w-0 font-medium text-strong">{children}</dd>
    </div>
  );
}

// ── The welcome video ────────────────────────────────────────────────────────────────────────────

function Welcome() {
  return (
    <section aria-labelledby="welcome-title" className="grid gap-6">
      <div className="max-w-2xl">
        <h2 id="welcome-title" className="font-heading text-2xl tracking-tight sm:text-3xl">
          Before your call, watch this short overview.
        </h2>
        <p className="mt-2 text-muted-foreground">It covers the basics, so we can spend the call on your business and your questions.</p>
      </div>
      <WelcomeVideo
        source={DEMO_WELCOME_VIDEO}
        onStart={() => trackDemo("demo_video_started")}
        onComplete={() => trackDemo("demo_video_completed")}
        fallback={
          <div className="grid gap-4 rounded-3xl border border-border bg-white p-6 sm:grid-cols-[auto_1fr] sm:p-8">
            <LogoMark className="hidden size-14 sm:block" />
            <div className="grid gap-3 text-[15px] leading-relaxed text-muted-foreground">
              <p>
                <span className="font-medium text-strong">Selestial is a team of AI agents for cleaning companies.</span> Each one takes on a part of the work that keeps an owner busy: hiring, following up with leads, coordinating cleaners and visits, and keeping customers coming back.
              </p>
              <p>You decide how much each agent does on its own. Everything starts on review, so nothing reaches a customer or a cleaner until you approve it.</p>
              <p>On the call we’ll look at how your business runs today and where an agent would help first.</p>
            </div>
          </div>
        }
      />
    </section>
  );
}

// ── The Recruiter offer ──────────────────────────────────────────────────────────────────────────

const BENEFITS = ["Organize applications and recruiting emails.", "Review applicants against your hiring requirements.", "Prepare recruiting follow-ups.", "Track interviews, offers, and onboarding."];

function Offer({ view, links, confirmationKey }: { view: Verified; links: DemoLinks; confirmationKey: string }) {
  const offer = view.offer;
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const rates = offer.terms.messaging;
  const cents = (units: number) => `${(units / 100).toLocaleString("en-US", { maximumFractionDigits: 2 })}¢`;

  useEffect(() => {
    if (offer.state === "purchased") trackOnce("recruiter_purchase_verified", "recruiter-intro", { offer: "demo-intro" });
  }, [offer.state]);

  if (offer.state === "purchased" || offer.state === "subscribed" || offer.state === "included") {
    const progress = offer.progress;
    const ready = progress?.kind === "ready";
    return (
      <section aria-labelledby="offer-title" className="rounded-3xl border border-[#e2d9ff] bg-white p-6 sm:p-8">
        <div className="flex items-start gap-4">
          <Image src="/agents/recruiter.webp" alt="Recruiter" width={128} height={128} className="size-14 shrink-0 rounded-full ring-2 ring-[#eee8ff]" />
          <div className="min-w-0">
            <p className="text-xs font-semibold tracking-[0.14em] text-[#5126c7] uppercase">{offer.state === "included" ? "Included in your plan" : "Recruiter"}</p>
            <h2 id="offer-title" className="mt-1 font-heading text-2xl tracking-tight sm:text-3xl">
              {offer.state === "included" ? "Recruiter is included in your plan." : ready ? "Your Recruiter is set up." : "Your Recruiter is ready to set up."}
            </h2>
            <p className="mt-2 text-muted-foreground">
              {ready
                ? progress.applications === 0
                  ? "Next: share your application form so applicants start arriving in Recruiter."
                  : `You have ${progress.applications} ${progress.applications === 1 ? "application" : "applications"} in Recruiter to review.`
                : "Tell us about your next hire so we can make your demo more relevant."}
            </p>
            <div className="mt-5 flex flex-wrap gap-3">
              {ready ? (
                <>
                  <a href={progress.applications === 0 ? links.recruiterForms : links.recruiterApplicants} className={primaryLink}>
                    {progress.applications === 0 ? "Share your application form" : "Review applicants"}
                  </a>
                  <a href={links.recruiterHome} className={secondaryLink}>
                    Open Recruiter
                  </a>
                </>
              ) : (
                <a href={links.recruiterSetup} className={primaryLink} onClick={() => trackDemo("recruiter_onboarding_started")}>
                  {progress?.kind === "started" ? "Continue setup" : "Set up my Recruiter"}
                </a>
              )}
            </div>
          </div>
        </div>
      </section>
    );
  }

  const unavailable = offer.state === "closed" || offer.state === "unavailable";
  return (
    <section aria-labelledby="offer-title" className="overflow-hidden rounded-3xl border border-[#e2d9ff] bg-white shadow-[0_30px_80px_-50px_rgba(81,38,199,0.55)]">
      <div className="grid gap-8 p-6 sm:p-8 lg:grid-cols-[1.1fr_0.9fr] lg:gap-10">
        <div>
          <p className="text-xs font-semibold tracking-[0.14em] text-[#5126c7] uppercase">An optional head start before your demo</p>
          <div className="mt-4 flex items-center gap-4">
            <Image src="/agents/recruiter.webp" alt="Recruiter" width={128} height={128} className="size-14 shrink-0 rounded-full ring-2 ring-[#eee8ff]" />
            <h2 id="offer-title" className="font-heading text-2xl leading-tight tracking-tight sm:text-3xl">
              Put Recruiter to work before we meet.
            </h2>
          </div>
          <p className="mt-4 text-[16px] leading-relaxed text-muted-foreground">Organize incoming applicants, review their fit against your requirements, and keep recruiting follow-ups moving in one workspace.</p>
          <ul className="mt-5 grid gap-2.5">
            {BENEFITS.map((item) => (
              <li key={item} className="flex items-start gap-2.5 text-[15px]">
                <span aria-hidden className="mt-0.5 grid size-5 shrink-0 place-items-center rounded-full bg-[#eee8ff] text-[#5126c7]">
                  <svg viewBox="0 0 16 16" className="size-3" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
                    <path d="m3.5 8.5 3 3 6-7" />
                  </svg>
                </span>
                {item}
              </li>
            ))}
          </ul>
          <p className="mt-4 text-sm text-muted-foreground">Recruiter works with applicants who come to you, through your hiring inbox and your application forms. It doesn’t post jobs or find candidates on job boards.</p>
        </div>

        <div className="rounded-2xl border border-[#e2d9ff] bg-[#eee8ff]/45 p-5 sm:p-6">
          <p className="font-heading text-3xl tracking-tight">{usd(offer.terms.firstMonthCents)} for your first month</p>
          <p className="mt-1 text-sm text-muted-foreground">Then {usd(offer.terms.monthlyCents)}/month. Recurring subscription.</p>
          {offer.state === "available" ? (
            <Button
              className="mt-5 h-12 w-full text-[15px]"
              variant="default"
              loading={busy}
              onClick={async () => {
                setBusy(true);
                setProblem(null);
                trackDemo("recruiter_offer_selected");
                const result = await startRecruiterAction(confirmationKey).catch(() => ({ status: "failed" as const }));
                if (result.status === "ok") {
                  trackDemo("recruiter_checkout_started");
                  window.location.assign(result.to);
                  return;
                }
                setBusy(false);
                setProblem("We couldn’t start that just now. Your demo is still booked. Try again in a moment.");
              }}
            >
              Start Recruiter for {usd(offer.terms.firstMonthCents)}
            </Button>
          ) : offer.state === "processing" ? (
            <div role="status" className="mt-5 rounded-xl border border-border bg-white p-4 text-sm">
              <p className="font-medium text-strong">Your payment is being confirmed.</p>
              <p className="mt-1 text-muted-foreground">There’s no need to buy again. This updates as soon as billing confirms it.</p>
              <a href={links.recruiterStart} className="mt-2 inline-block font-medium text-[#5126c7] underline-offset-4 hover:underline">
                Check the status
              </a>
            </div>
          ) : (
            <p role="status" className="mt-5 rounded-xl border border-border bg-white p-4 text-sm text-muted-foreground">
              {offer.state === "closed" ? "Online checkout for Recruiter isn’t open yet. We’ll talk about Recruiter on the call." : "The introductory month isn’t available for your company. We can talk about Recruiter on the call."}
            </p>
          )}
          {problem ? (
            <p role="alert" className="mt-3 text-sm text-destructive-foreground">
              {problem}
            </p>
          ) : null}
          {!unavailable ? <p className="mt-3 text-center text-sm text-strong">Optional. Your demo stays confirmed whether you purchase or not.</p> : null}
          <dl className="mt-5 grid gap-2.5 border-t border-[#e2d9ff] pt-4 text-[13px] leading-relaxed text-muted-foreground">
            <Disclosure label="Access">Recruiter only. Other agents, Company Chat and the rest of the platform come with Operate.</Disclosure>
            <Disclosure label="AI allowance">{offer.terms.credits ? `${offer.terms.credits.toLocaleString("en-US")} Selestial Credits a month for Recruiter’s AI work. Work pauses if they run out; it is never charged beyond them.` : "A monthly allowance of Selestial Credits, shown before you pay."}</Disclosure>
            <Disclosure label="Texts and email">
              Charged separately from a prepaid messaging balance: {cents(rates.sms_out)} per outgoing and {cents(rates.sms_in)} per incoming text segment, {cents(rates.email_out)} per email recipient sent by Selestial. Email from your own connected Gmail has no Selestial charge.
            </Disclosure>
            <Disclosure label="Renewal">{usd(offer.terms.firstMonthCents)} for the first month, then {usd(offer.terms.monthlyCents)} each month until you cancel. Taxes, if applicable, are shown at checkout.</Disclosure>
            <Disclosure label="Cancel">Any time in Plan &amp; Usage. Access continues to the end of the month you paid for, and it doesn’t renew. Cancelling your demo doesn’t cancel Recruiter, and the reverse.</Disclosure>
          </dl>
        </div>
      </div>
    </section>
  );
}

function Disclosure({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="grid gap-0.5 sm:grid-cols-[6.5rem_1fr] sm:gap-2">
      <dt className="font-medium text-strong">{label}</dt>
      <dd>{children}</dd>
    </div>
  );
}

// ── Call preparation ─────────────────────────────────────────────────────────────────────────────

function Prep({ initial, confirmationKey }: { initial: DemoFocus | null; confirmationKey: string }) {
  const [value, setValue] = useState<DemoFocus | null>(initial);
  const [status, setStatus] = useState<"idle" | "saving" | "saved" | "failed">(initial ? "saved" : "idle");
  const latest = useRef(0);
  const save = async (next: DemoFocus) => {
    setValue(next);
    setStatus("saving");
    const ticket = ++latest.current;
    const result = await saveFocusAction(confirmationKey, next).catch(() => ({ status: "failed" as const }));
    if (ticket !== latest.current) return;
    setStatus(result.status === "saved" ? "saved" : "failed");
    if (result.status === "saved") trackDemo("demo_prep_answer_saved", { focus: next });
  };
  return (
    <section aria-labelledby="prep-title" className="grid gap-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="max-w-2xl">
          <h2 id="prep-title" className="font-heading text-2xl tracking-tight sm:text-3xl">
            What would you most like Selestial to help with?
          </h2>
          <p className="mt-2 text-muted-foreground">Optional. We’ll start the call there.</p>
        </div>
        <p role="status" aria-live="polite" className="min-h-5 text-sm">
          {status === "saving" ? <span className="text-muted-foreground">Saving…</span> : status === "saved" && value ? <span className="text-[#5126c7]">✓ Saved</span> : null}
        </p>
      </div>
      <SelectionCards type="single" aria-labelledby="prep-title" columns={2} value={value} onValueChange={(next) => void save(next)} options={DEMO_FOCUS.map((code) => ({ value: code, label: DEMO_FOCUS_WORDS[code] }))} />
      {status === "failed" ? (
        <p role="alert" className="text-sm text-destructive-foreground">
          We couldn’t save that.{" "}
          <button type="button" className="font-medium underline underline-offset-2" onClick={() => value && void save(value)}>
            Try again
          </button>
        </p>
      ) : null}
    </section>
  );
}

// ── What the call covers ─────────────────────────────────────────────────────────────────────────

const STEPS = [
  { title: "How you work today", body: "We start with your current workflow and the part of it that takes the most of your time.", visual: "workflow" },
  { title: "What’s relevant to you", body: "A walkthrough focused on that work, not a tour of every feature.", visual: "walkthrough" },
  { title: "Where to start", body: "You leave with a clear first step, what it involves and what it costs.", visual: "plan" },
] as const;

function Expectations() {
  return (
    <section aria-labelledby="expect-title" className="grid gap-6">
      <div className="max-w-2xl">
        <h2 id="expect-title" className="font-heading text-2xl tracking-tight sm:text-3xl">
          What happens on the call
        </h2>
        <p className="mt-2 text-muted-foreground">Here’s how we’ll spend the time.</p>
      </div>
      <ol className="grid gap-4 sm:grid-cols-3">
        {STEPS.map((step, index) => (
          <li key={step.title} className="flex flex-col overflow-hidden rounded-3xl border border-[#ebe6fb] bg-white shadow-[0_18px_50px_-38px_rgba(81,38,199,0.5)]">
            <div className="relative grid h-40 place-items-center bg-[linear-gradient(160deg,#f3efff_0%,#f8f9fc_70%)] px-6">
              <span className="absolute top-3 left-3 grid size-7 place-items-center rounded-full bg-white font-heading text-xs text-[#5126c7] tabular-nums shadow-sm ring-1 ring-[#e2d9ff]">{index + 1}</span>
              <StepVisual kind={step.visual} />
            </div>
            <div className="grid gap-1.5 p-5">
              <h3 className="font-heading text-[17px] tracking-tight text-strong">{step.title}</h3>
              <p className="text-[14.5px] leading-relaxed text-muted-foreground">{step.body}</p>
            </div>
          </li>
        ))}
      </ol>
    </section>
  );
}

/** Small illustrations for the three steps. Decorative: the step's own words say everything. */
function StepVisual({ kind }: { kind: (typeof STEPS)[number]["visual"] }) {
  const svg = "h-28 w-full max-w-[220px]";
  if (kind === "workflow")
    // A day's work as connected steps, one of them holding everything up.
    return (
      <svg aria-hidden viewBox="0 0 220 112" className={svg} fill="none">
        <path d="M38 56h40M118 56h40" stroke="#d9ccff" strokeWidth="2" strokeDasharray="4 4" />
        <rect x="8" y="38" width="36" height="36" rx="10" fill="#fff" stroke="#e2d9ff" />
        <rect x="18" y="50" width="16" height="3" rx="1.5" fill="#c9bbf7" />
        <rect x="18" y="58" width="10" height="3" rx="1.5" fill="#e2d9ff" />
        <rect x="76" y="28" width="44" height="56" rx="12" fill="#fff8ea" stroke="#f3c56b" strokeWidth="1.5" />
        <circle cx="98" cy="48" r="8" fill="#f3c56b" />
        <path d="M98 44v5M98 52v.5" stroke="#fff" strokeWidth="2" strokeLinecap="round" />
        <rect x="86" y="62" width="24" height="3" rx="1.5" fill="#f3d9a4" />
        <rect x="90" y="69" width="16" height="3" rx="1.5" fill="#f3d9a4" />
        <rect x="156" y="38" width="36" height="36" rx="10" fill="#fff" stroke="#e2d9ff" />
        <rect x="166" y="50" width="16" height="3" rx="1.5" fill="#c9bbf7" />
        <rect x="166" y="58" width="10" height="3" rx="1.5" fill="#e2d9ff" />
        <circle cx="204" cy="56" r="4" fill="#e2d9ff" />
      </svg>
    );
  if (kind === "walkthrough")
    // A product window with one area highlighted.
    return (
      <svg aria-hidden viewBox="0 0 220 112" className={svg} fill="none">
        <rect x="20" y="8" width="180" height="96" rx="12" fill="#fff" stroke="#e2d9ff" />
        <path d="M20 26h180" stroke="#ebe6fb" />
        <circle cx="32" cy="17" r="3" fill="#e2d9ff" />
        <circle cx="42" cy="17" r="3" fill="#e2d9ff" />
        <circle cx="52" cy="17" r="3" fill="#e2d9ff" />
        <rect x="30" y="36" width="40" height="58" rx="6" fill="#f8f9fc" />
        <rect x="36" y="44" width="28" height="3" rx="1.5" fill="#d9ccff" />
        <rect x="36" y="52" width="20" height="3" rx="1.5" fill="#e2d9ff" />
        <rect x="36" y="60" width="24" height="3" rx="1.5" fill="#e2d9ff" />
        <rect x="80" y="36" width="110" height="34" rx="8" fill="#eee8ff" stroke="#6838ef" strokeWidth="1.5" />
        <rect x="90" y="46" width="52" height="4" rx="2" fill="#6838ef" />
        <rect x="90" y="55" width="76" height="3" rx="1.5" fill="#b9a5f5" />
        <rect x="80" y="76" width="52" height="18" rx="6" fill="#f8f9fc" />
        <rect x="138" y="76" width="52" height="18" rx="6" fill="#f8f9fc" />
        <path d="M172 60l12 10-6 1 3 7-3 1-3-7-4 4z" fill="#0f0b1e" stroke="#fff" strokeWidth="1" strokeLinejoin="round" />
      </svg>
    );
  // A short plan with the first step ready to go.
  return (
    <svg aria-hidden viewBox="0 0 220 112" className={svg} fill="none">
      <rect x="44" y="8" width="132" height="96" rx="12" fill="#fff" stroke="#e2d9ff" />
      <circle cx="64" cy="32" r="8" fill="#6838ef" />
      <path d="M60.5 32.5l2.5 2.5 5-5.5" stroke="#fff" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
      <rect x="80" y="28" width="62" height="4" rx="2" fill="#6838ef" />
      <rect x="80" y="36" width="40" height="3" rx="1.5" fill="#c9bbf7" />
      <circle cx="64" cy="58" r="7.5" stroke="#d9ccff" strokeWidth="1.5" />
      <rect x="80" y="55" width="54" height="4" rx="2" fill="#d9ccff" />
      <circle cx="64" cy="82" r="7.5" stroke="#e2d9ff" strokeWidth="1.5" />
      <rect x="80" y="79" width="46" height="4" rx="2" fill="#e2d9ff" />
      <path d="M176 20l14-8v28l-14-8" fill="#eee8ff" stroke="#6838ef" strokeWidth="1.5" strokeLinejoin="round" />
    </svg>
  );
}
