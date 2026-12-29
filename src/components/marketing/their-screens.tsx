"use client";

/**
 * "What your customers and cleaners see": the phones the work reaches, drawn by the product's own components.
 *
 * - The cover offer and its confirmation use the cleaner link pages' shell (src/components/cleaner/shell.tsx)
 *   with the offer page's words; the checklist and the finished report are the real visit page (VisitView).
 * - The quote is the real QuotePreview, the same fixture the walkthrough uses.
 * - The booking form is the real BookingSurface, in a fictional company's colors, opened at four of Maya's steps
 *   with a price the booking engine works out from the Standard clean template.
 * - The applicant's pages use the applicant pages' frame (ApplyFrame) and the same shell, with their words.
 *
 * Every screen is a still: frozen with `inert`, captioned in words, and backed by no request. One task is shown
 * at a time; on a phone a task with several screens shows one screen at a time, so nothing scrolls sideways.
 */
import { useId, useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { ConvexProvider, type ConvexReactClient } from "convex/react";
import { getFunctionName, type FunctionReference } from "convex/server";

import { BookingSurface } from "@/components/booking/renderer";
import type { BookingActions, SessionView } from "@/components/booking/context";
import { Action, Card, Notice, Page, Row } from "@/components/cleaner/shell";
import { VisitActionsProvider, type VisitActions } from "@/components/cleaner/visit-actions";
import { VisitView, type VisitData } from "@/components/cleaner/visit-page";
import { ApplyFrame } from "@/components/applicant/form/application-form";
import { inputClass } from "@/components/applicant/form/fields";
import { exampleQuote } from "@/components/marketing/scenario-outputs";
import { BrowserWindow, Phone } from "@/components/marketing/phone";
import { Face } from "@/components/marketing/showcase";
import { QuotePreview } from "@/components/sales/quote-preview";
import { Check, Mail } from "@/components/icons";
import { trayGroup, trayOn } from "@/components/ui/selection/tokens";
import { cn } from "@/lib/utils";
import { BOOKING, BOOKING_COMPANY, CONFIRMED, COVER_TEXTS, DAY_STEPS, EXAMPLE_COMPANY, HIRING, OFFER, QUOTE_TEXTS, SEEN, visitDetail, type BookingStep, type SeenTab } from "@/lib/marketing/screens";
import { defaultDefinition } from "../../../convex/lib/booking/definition";
import { price, quoteInputFor, sizePlan, stepsFor } from "../../../convex/lib/booking/logic";
import { describeOutcome } from "../../../convex/lib/booking/outcome";
import { bookingSummary } from "../../../convex/lib/booking/summary";
import { candidateStarts, slotOf } from "../../../convex/lib/booking/capacity";
import { SCHEDULING_DEFAULTS } from "../../../convex/lib/booking/settings";
import { localParts } from "../../../convex/lib/availability";
import { addLocalDays, startOfLocalDay } from "../../../convex/lib/time";
import type { StepId } from "../../../convex/lib/booking/definition";
import { templateById } from "../../../convex/lib/services/templates";
import type { Spec } from "../../../convex/lib/services/spec";

/* ---------- Nothing behind the screens: every action answers that this is an example ---------- */

const NOT_HERE = { ok: false as const, why: "This is an example screen." };
const bookingActions = new Proxy({}, { get: () => async () => NOT_HERE }) as BookingActions;
const visitActions = new Proxy({ draftKey: "example", delayHref: "#", visitHref: "#" } as Partial<VisitActions>, {
  get: (target, key) => (key in target ? target[key as keyof VisitActions] : async () => undefined),
}) as VisitActions;
const nothing = () => undefined;

/* ---------- Small pieces of the phones ---------- */

function Bubble({ from, children, side = "them" }: { from?: string; children: ReactNode; side?: "them" | "us" }) {
  return (
    <div className={cn("flex flex-col gap-1", side === "us" ? "items-end" : "items-start")}>
      {from ? <span className="px-1 text-[11px] text-muted-foreground">{from}</span> : null}
      <p className={cn("max-w-[86%] rounded-2xl px-3.5 py-2 text-[13px] leading-snug", side === "us" ? "rounded-br-md bg-[#5B2FE0] text-white" : "rounded-bl-md bg-[#EEECF3] text-[#100D1C]")}>{children}</p>
    </div>
  );
}

/** A text thread, as a phone's messages app shows it: plain, with no brand of its own. */
function Thread({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="flex h-full flex-col">
      <p className="border-b border-border px-4 pt-3 pb-2.5 text-center text-[13px] font-semibold">{title}</p>
      <div className="flex flex-col gap-3 px-3 py-4">{children}</div>
    </div>
  );
}

function LinkCard({ company, title, address }: { company: string; title: string; address: string }) {
  return (
    <span className="mt-1.5 block overflow-hidden rounded-xl bg-white text-[#100D1C] ring-1 ring-black/5">
      <span className="block px-3 pt-2 text-[11px] font-semibold tracking-wide text-muted-foreground uppercase">{company}</span>
      <span className="block px-3 pb-2 text-[13px] font-semibold">{title}</span>
      <span className="block border-t border-black/5 px-3 py-1.5 text-[11px] text-muted-foreground">{address}</span>
    </span>
  );
}

/* ---------- The screens ---------- */

export function OfferScreen({ company = EXAMPLE_COMPANY }: { company?: string }) {
  return (
    <Page company={company} title={OFFER.title}>
      <p className="text-sm text-muted-foreground">{OFFER.greeting}</p>
      <Card>
        {OFFER.rows.map((row) => (
          <Row key={row.label} label={row.label}>
            {row.value}
          </Row>
        ))}
      </Card>
      <Card title={OFFER.service}>
        <p className="text-sm whitespace-pre-line">{OFFER.scope}</p>
        <p className="text-sm text-muted-foreground">{OFFER.needs}</p>
        <p className="text-xs text-muted-foreground">{OFFER.hidden}</p>
      </Card>
      <Notice tone="warn" title={OFFER.deadline}>
        {OFFER.left}
      </Notice>
      <div className="fixed inset-x-0 bottom-0 border-t border-border bg-background/95 p-4">
        <div className="mx-auto flex w-full max-w-md gap-2">
          <Action kind="secondary" onPress={nothing}>
            {OFFER.decline}
          </Action>
          <Action onPress={nothing}>{OFFER.accept}</Action>
        </div>
      </div>
    </Page>
  );
}

function OwnerEmail() {
  return (
    <div className="flex h-full flex-col bg-[#F7F6FA]">
      <p className="flex items-center justify-center gap-1.5 border-b border-border bg-background px-4 pt-3 pb-2.5 text-[13px] font-semibold">
        <Mail className="size-3.5" aria-hidden />
        Inbox
      </p>
      <div className="m-3 rounded-2xl bg-background p-4 shadow-sm ring-1 ring-black/5">
        <div className="flex items-center gap-2.5">
          <Face agent="dispatch" size="sm" />
          <div className="min-w-0 flex-1">
            <p className="text-[13px] font-semibold">{COVER_TEXTS.ownerFrom}</p>
            <p className="text-[11px] text-muted-foreground">
              {COVER_TEXTS.ownerChannel} · {COVER_TEXTS.ownerWhen}
            </p>
          </div>
        </div>
        <p className="mt-3 text-[15px] leading-snug font-semibold">{COVER_TEXTS.ownerTitle}</p>
        <p className="mt-1.5 text-[13px] leading-relaxed text-muted-foreground">{COVER_TEXTS.ownerBody}</p>
        <span className="mt-3 inline-flex min-h-9 items-center rounded-lg bg-[#F1EFF6] px-3 text-[13px] font-semibold text-[#5126c7]">Open the visit</span>
      </div>
    </div>
  );
}

function PriyaThread() {
  return (
    <Thread title={EXAMPLE_COMPANY}>
      <Bubble>
        {COVER_TEXTS.offerText}
        <LinkCard company={EXAMPLE_COMPANY} title={OFFER.title} address={COVER_TEXTS.link} />
      </Bubble>
    </Thread>
  );
}

function ErinThread() {
  return (
    <Thread title={EXAMPLE_COMPANY}>
      <Bubble side="us">{QUOTE_TEXTS.ask}</Bubble>
      <Bubble from="Sales">
        {QUOTE_TEXTS.reply}
        <LinkCard company={EXAMPLE_COMPANY} title="Your quote · $185" address={QUOTE_TEXTS.link} />
      </Bubble>
    </Thread>
  );
}

const QUOTE_DAY = Date.UTC(2027, 0, 4, 15);

function QuoteScreen() {
  return (
    <div className="grid gap-4 bg-muted/50 px-3 pt-3 pb-8">
      <p className="px-1 text-sm font-semibold text-strong">{EXAMPLE_COMPANY}</p>
      <QuotePreview quote={exampleQuote(QUOTE_DAY)} company={EXAMPLE_COMPANY} timezone="America/Chicago" className="rounded-3xl" />
      <div className="grid gap-2 glass-card rounded-2xl p-4">
        <p className="text-sm font-semibold text-strong">{QUOTE_TEXTS.timesTitle}</p>
        {QUOTE_TEXTS.times.map((time, index) => (
          <span key={time} className={cn("flex min-h-11 items-center justify-between rounded-xl border px-3.5 text-sm font-medium", index === 0 ? "border-brand-500/60 bg-brand-500/5 text-strong" : "border-border text-strong")}>
            {time}
            {index === 0 ? <Check className="size-4 text-brand-600" aria-hidden /> : null}
          </span>
        ))}
        <p className="text-xs text-muted-foreground">{QUOTE_TEXTS.timesNote}</p>
      </div>
    </div>
  );
}

const BOOKING_DEFINITION = (() => {
  const definition = defaultDefinition("residential");
  return {
    ...definition,
    theme: { ...definition.theme, brandColor: BOOKING_COMPANY.brandColor, accentColor: BOOKING_COMPANY.accentColor },
    services: { ...definition.services, offered: [{ serviceKey: BOOKING.service.key, displayName: "", blurb: "", benefits: [], badge: "", hidden: false }] },
  };
})();

/**
 * Maya's session as the booking page reads it (the shape of api.bookingSessions.view), at one step. The offer is
 * priced by the booking engine (convex/lib/booking/logic.ts) from Alpha Cleaning's Standard clean, as the server
 * prices a published service, so the figure on screen is the engine's and not a number typed here.
 */
/** Maya's answers: one to each question the service needs before it has a firm price. */
export function bookingAnswers(spec: { questions: { id: string; required: boolean }[] }): Record<string, string> {
  return Object.fromEntries(spec.questions.filter((question) => question.required).map((question) => [question.id, BOOKING.answer]));
}

/**
 * Alpha Cleaning's Standard clean: the template with its first-clean charge turned off (an owner's choice in
 * Services), so a first visit costs what the quote walkthrough shows for the same home.
 */
export function bookingService(): Spec {
  const spec = templateById(BOOKING.service.templateId)!.spec;
  return { ...spec, modifiers: { ...spec.modifiers, firstClean: { ...spec.modifiers.firstClean, enabled: false } } };
}

function bookingView(step: BookingStep): SessionView {
  const spec = bookingService();
  const plan = sizePlan([spec], [], null);
  const home = BOOKING.home;
  const answers = bookingAnswers(spec);
  const priced = bookingPrice();
  const included = spec.included.map((item) => (item.section ? `${item.section}: ${item.label}` : item.label));
  const booked = step === "confirmation";
  // From her time onward she has chosen the clean and a time is held.
  const chosen = step === "time" || booked;
  const { firstName, lastName, email, phone, postalCode } = BOOKING.customer;
  // The same words the live page's server gives for a time that is held with nothing due today.
  const outcome = describeOutcome({ reason: null, pendingDate: false, reserves: chosen, quote: { outcome: priced.quote.outcome, grandTotalCents: priced.grandTotalCents, dueNowCents: priced.dueNowCents, balanceCents: priced.balanceCents, balanceTerms: "" } });
  return {
    status: booked ? "confirmed" : "active",
    test: false,
    stepReached: screenOf(step),
    steps: stepsFor(BOOKING_DEFINITION, { mode: BOOKING_DEFINITION.behavior.mode, sizeNeeded: plan.needed, outOfArea: false, request: false, pays: false }),
    request: false,
    requestWords: null,
    outcome: chosen ? outcome : null,
    outOfArea: false,
    postalCode,
    contact: { firstName, lastName, email, phone, textOk: false, textVersion: null },
    size: plan,
    home,
    offers: [
      {
        id: BOOKING.service.key,
        pair: null,
        plan: null,
        firsts: [],
        serviceKey: BOOKING.service.key,
        serviceName: spec.name,
        summary: spec.summary,
        name: spec.name,
        blurb: spec.summary,
        benefits: included.slice(0, 6),
        badge: "",
        featured: false,
        included,
        excluded: spec.excluded,
        per: priced.quote.per,
        outcome: priced.quote.outcome,
        grandTotalCents: priced.grandTotalCents,
        dueNowCents: priced.dueNowCents,
        balanceCents: priced.balanceCents,
        fromCents: null,
        reasons: priced.quote.reasons,
        missing: priced.quote.missing,
        pendingDate: false,
        outcomeFor: outcome,
        request: null,
        extras: [],
        conditions: [],
        frequencies: [],
        questions: [],
        unitWord: null,
        spaces: [],
        needs: [],
        savings: null,
      },
    ],
    selection: chosen ? { serviceKey: BOOKING.service.key, addOns: [], answers } : null,
    quote: chosen ? { serviceKey: BOOKING.service.key, outcome: priced.quote.outcome, grandTotalCents: priced.grandTotalCents, dueNowCents: priced.dueNowCents, balanceCents: priced.balanceCents, elapsedMinutes: priced.quote.time.elapsedMinutes, windowMinutes: WINDOW_MINUTES, crew: priced.quote.time.crewSize, inputHash: "example" } : null,
    schedule: chosen ? { ...BOOKING.when, windowMinutes: WINDOW_MINUTES, preferredOnly: false } : null,
    address: booked ? BOOKING.place : null,
    eligible: { ok: true },
    summary: chosen ? bookingSummary(spec, { home, selection: { serviceKey: BOOKING.service.key, addOns: [], answers } }) : null,
    payment: { required: false, state: "not_required", canPayByCard: false, testMode: false, paymentId: null, problem: null, belowMinimum: false, paidCents: 0 },
    confirmation: { confirmedAt: booked ? BOOKING.when.startsAt : null, requestedAt: null, reference: BOOKING.reference, visitScheduled: booked, visits: booked ? [{ visit: 1, of: 1, startsAt: BOOKING.when.startsAt, endsAt: BOOKING.when.startsAt + 2 * HOUR }] : [], money: null, signed: null, savedCard: null, share: null },
    credit: null,
    referral: null,
    versionNotice: null,
  } as unknown as SessionView;
}

/** The booking page each of Maya's steps is drawn on: picking a time is the second half of the service step. */
function screenOf(step: BookingStep): StepId {
  return BOOKING.steps.find((item) => item.id === step)!.screen;
}

/** Arrival windows: the Standard clean template starts at a set time, with no window. */
const WINDOW_MINUTES = 0;
const HOUR = 60 * 60_000;

/**
 * The open days and times the picker reads (api.bookingSessions.days and .slots), made the way those queries make
 * them: the company's hours (none set, so the fallback Monday to Saturday), the default notice, horizon and time
 * between starts, and the engine's length for her clean. One day is marked full and one time taken.
 */
export function bookingCalendar() {
  const tz = BOOKING_COMPANY_TIMEZONE;
  const elapsedMinutes = bookingPrice().quote.time.elapsedMinutes;
  const { now, full, taken } = BOOKING.calendar;
  const earliest = now + SCHEDULING_DEFAULTS.noticeHours * HOUR;
  const until = addLocalDays(startOfLocalDay(now, tz), SCHEDULING_DEFAULTS.horizonDays + 1, tz);
  const starts = (date: string) => candidateStarts({ date, hours: [], slotMinutes: SCHEDULING_DEFAULTS.slotMinutes, earliest, need: { elapsedMinutes }, timezone: tz });
  const days: { date: string; available: boolean }[] = [];
  for (let day = startOfLocalDay(earliest, tz); day < until; day = addLocalDays(day, 1, tz)) {
    const date = localParts(day + 12 * HOUR, tz).day;
    days.push({ date, available: starts(date).length > 0 && !(full as readonly string[]).includes(date) });
  }
  const slots = (date: string) => starts(date).map((at) => ({ ...slotOf(at, WINDOW_MINUTES, tz, !(taken as readonly number[]).includes(at)), preferredOnly: false }));
  return { days: { capacity: true, days }, slots };
}

const BOOKING_COMPANY_TIMEZONE = "America/Chicago";

/** Maya's price, from the engine. */
function bookingPrice() {
  const spec = bookingService();
  return price(spec, quoteInputFor(spec, { home: BOOKING.home, selection: { serviceKey: BOOKING.service.key, addOns: [], answers: bookingAnswers(spec) }, postalCode: BOOKING.customer.postalCode }), { taxRateBps: 0, taxable: false, policy: null });
}

/**
 * A read-only stand-in for the Convex client, for the stills alone: it answers the picker's two reads from
 * bookingCalendar() and nothing else. It has no connection, so nothing can be written or sent through it.
 */
const stillConvex = (() => {
  const calendar = bookingCalendar();
  const answer = (name: string, args: { date?: string }) => (name === "bookingSessions:days" ? calendar.days : name === "bookingSessions:slots" && args.date ? calendar.slots(args.date) : undefined);
  return {
    watchQuery: (query: FunctionReference<"query">, args: { date?: string }) => ({
      localQueryResult: () => answer(getFunctionName(query), args),
      onUpdate: () => () => undefined,
      journal: () => undefined,
    }),
  } as unknown as ConvexReactClient;
})();

/**
 * Scrolls the still so the element `selector` names sits `above` pixels under the page's sticky header. For her
 * time, that is the arrival time she picked, with the times around it and her date and time under them.
 */
function ScrolledTo({ selector, above = 12, children }: { selector: string | null; above?: number; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const root = ref.current?.closest("[inert]");
    if (!(root instanceof HTMLElement)) return;
    const target = selector ? root.querySelector(selector) : null;
    if (!target) {
      root.scrollTop = 0;
      return;
    }
    const header = root.querySelector("header")?.getBoundingClientRect().height ?? 0;
    root.scrollTop += target.getBoundingClientRect().top - root.getBoundingClientRect().top - header - above;
  }, [selector, above]);
  return (
    <div ref={ref} className="min-h-full">
      {children}
    </div>
  );
}

/** The arrival time she picked, in the picker. */
const PICKED_TIME = `#bk-schedule button[aria-pressed="true"][aria-label^="Starts at"]`;

/** The price on the service step. */
const HER_PRICE = ".bk .text-3xl.font-extrabold";

/** The booking form at one of Maya’s steps, in the example company’s colors or in ones the visitor picked. */
export function BookingScreen({ step, company = EXAMPLE_COMPANY, color, atPrice = false }: { step: BookingStep; company?: string; color?: string; /** Scrolled to her price, for a small phone. */ atPrice?: boolean }) {
  const look = color ? { ...BOOKING_COMPANY, name: company, brandColor: color, accentColor: color } : { ...BOOKING_COMPANY, name: company };
  return (
    <ConvexProvider client={stillConvex}>
      <ScrolledTo selector={step === "time" ? PICKED_TIME : atPrice ? HER_PRICE : null} above={atPrice ? 168 : 112}>
        <BookingSurface def={BOOKING_DEFINITION} company={look} heroUrl={null} token={step === "time" ? "example" : null} view={bookingView(step)} actions={bookingActions} startAt={screenOf(step)} preview className="min-h-full" />
      </ScrolledTo>
    </ConvexProvider>
  );
}

function BookingSteps() {
  const [shown, setShown] = useState(0);
  const base = useId();
  const step = BOOKING.steps[shown];
  return (
    <div className="grid gap-5">
      <div role="group" aria-label={BOOKING.stepsLabel} className="flex flex-wrap justify-center gap-1.5">
        {BOOKING.steps.map((item, index) => (
          <button
            key={item.id}
            type="button"
            aria-pressed={index === shown}
            aria-controls={`${base}-booking`}
            onClick={() => setShown(index)}
            className={cn("min-h-11 rounded-full border px-3.5 text-[13px] font-semibold focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#6838ef]", index === shown ? "border-[#6838ef]/40 bg-[#F1ECFF] text-[#3B1D9C]" : "border-border bg-white text-[#4d4862]")}
          >
            {index + 1}. {item.label}
          </button>
        ))}
      </div>
      <div id={`${base}-booking`}>
        <BrowserWindow
          address={BOOKING.address}
          caption={
            <>
              <span className="font-semibold text-[#100D1C]">
                {shown + 1}. {step.label}.
              </span>{" "}
              {step.caption}
            </>
          }
        >
          <BookingScreen key={step.id} step={step.id} />
        </BrowserWindow>
      </div>
    </div>
  );
}

function ConfirmedScreen() {
  return (
    <Page company={EXAMPLE_COMPANY} title={CONFIRMED.title}>
      <Notice tone="good" title={CONFIRMED.notice}>
        {CONFIRMED.body}
      </Notice>
      <span className="flex min-h-12 w-full items-center justify-center rounded-xl bg-brand-500 px-4 text-base font-semibold text-white">{CONFIRMED.open}</span>
    </Page>
  );
}

function visitData(stage: "checklist" | "submitted", company: string): VisitData {
  return {
    company,
    cleanerFirstName: "Priya",
    state: stage === "submitted" ? "submitted" : "active",
    detail: visitDetail(stage) as unknown as VisitData["detail"],
    ...(stage === "checklist" ? { focus: { purpose: "checklist" as const, photoKind: null, allowed: ["check_in", "checklist", "photos", "complete"] } } : {}),
  };
}

export function VisitScreen({ stage, company = EXAMPLE_COMPANY }: { stage: "checklist" | "submitted"; company?: string }) {
  return (
    <VisitActionsProvider actions={visitActions}>
      <VisitView data={visitData(stage, company)} view="job" timezone="America/Chicago" />
    </VisitActionsProvider>
  );
}

const ACCENT = BOOKING_COMPANY.brandColor;

function HiringScreen({ step }: { step: (typeof HIRING.steps)[number] }) {
  if (step.id === "apply") {
    return (
      <ApplyFrame look={{ accentColor: ACCENT, logoUrl: null, companyName: EXAMPLE_COMPANY, title: step.title }}>
        <Card>
          <p className="text-base font-semibold">{step.role}</p>
          <p className="text-xs text-muted-foreground">{step.where} · Independent contractor</p>
          <p className="text-sm">{step.responsibilities}</p>
        </Card>
        {step.fields.map((field) => (
          <label key={field.label} className="flex flex-col gap-1 text-sm">
            <span className="font-medium">{field.label}</span>
            <input className={inputClass} value={field.value} readOnly tabIndex={-1} />
          </label>
        ))}
        <p className="text-xs text-muted-foreground">{step.note}</p>
        <Action onPress={nothing}>{step.action}</Action>
      </ApplyFrame>
    );
  }
  if (step.id === "interview") {
    return (
      <Page company={EXAMPLE_COMPANY} title={step.title}>
        <Notice tone="good" title={step.notice}>
          {step.body}
        </Notice>
        <div className="flex gap-2">
          <Action kind="secondary" onPress={nothing}>
            {step.action}
          </Action>
          <Action kind="danger" onPress={nothing}>
            {step.cancel}
          </Action>
        </div>
      </Page>
    );
  }
  if (step.id === "offer") {
    return (
      <Page company={EXAMPLE_COMPANY} title={step.title}>
        <p className="text-sm text-muted-foreground">{step.greeting}</p>
        <Card title="The terms">
          {step.rows.map((row) => (
            <Row key={row.label} label={row.label}>
              {row.value}
            </Row>
          ))}
          <p className="text-xs text-muted-foreground">{step.note}</p>
        </Card>
        <div className="flex gap-2">
          <Action kind="secondary" onPress={nothing}>
            {step.decline}
          </Action>
          <Action onPress={nothing}>{step.accept}</Action>
        </div>
      </Page>
    );
  }
  const percent = Math.round((step.progress.finished / step.progress.total) * 100);
  return (
    <div className="flex flex-col">
      <div className="border-b border-border bg-background/95">
        <div className="flex items-center justify-between gap-3 px-4 py-3">
          <span className="flex min-w-0 items-center gap-2">
            <span aria-hidden className="size-2.5 rounded-full" style={{ background: ACCENT }} />
            <span className="truncate text-sm font-semibold">{EXAMPLE_COMPANY}</span>
          </span>
          <span className="shrink-0 rounded-full border border-border px-2 py-0.5 text-[11px] font-medium tracking-wide text-muted-foreground uppercase">Onboarding</span>
        </div>
      </div>
      <div className="flex flex-col gap-3 px-4 pt-4">
        <div className="flex flex-col gap-3 glass-card rounded-2xl p-4">
          <div>
            <p className="text-xl font-semibold tracking-tight">{step.title}</p>
            <p className="mt-1 text-sm leading-relaxed text-muted-foreground">{step.body}</p>
          </div>
          <div>
            <div className="mb-2 flex items-center justify-between text-xs font-medium text-muted-foreground">
              <span>
                {step.progress.finished} of {step.progress.total} steps finished
              </span>
              <span>{percent}%</span>
            </div>
            <div className="h-2.5 overflow-hidden rounded-full bg-muted">
              <div className="h-full rounded-full bg-brand-600" style={{ width: `${percent}%` }} />
            </div>
          </div>
          <span className="flex min-h-11 w-full items-center justify-center rounded-xl bg-primary text-sm font-semibold text-primary-foreground">{step.action}</span>
        </div>
        {step.checklist.map((item, index) => {
          const done = item.state === "Done";
          return (
            <div key={item.label} className={cn("flex items-start gap-3 rounded-3xl border bg-card p-3.5 shadow-sm", done ? "border-emerald-500/25" : "border-border")}>
              <span className={cn("grid size-9 shrink-0 place-items-center rounded-2xl text-sm font-bold", done ? "bg-emerald-500/15 text-emerald-700" : "bg-brand-500/10 text-brand-700")}>{done ? <Check className="size-4" aria-hidden /> : index + 1}</span>
              <span className="min-w-0">
                <span className="block text-sm leading-snug font-semibold">{item.label}</span>
                <span className="mt-1 flex flex-wrap items-center gap-2">
                  <span className={cn("rounded-full px-2 py-0.5 text-xs font-semibold", done ? "bg-emerald-500/10 text-emerald-800" : "bg-brand-500/10 text-brand-700")}>{item.state}</span>
                  {item.blocks ? <span className="text-xs text-muted-foreground">{step.blocking}</span> : null}
                </span>
              </span>
            </div>
          );
        })}
      </div>
    </div>
  );
}

/* ---------- One task's screens ---------- */

type Screen = { key: string; label: string; caption: string; node: ReactNode; height?: number };

function screensFor(tab: SeenTab): Screen[] {
  switch (tab) {
    case "cover":
      return [
        { key: "text", label: "The text", caption: `The text Priya gets from ${EXAMPLE_COMPANY}, with a link to the offer.`, node: <PriyaThread />, height: 420 },
        { key: "offer", label: "The offer", caption: "The offer page: when, the place, her role and the pay. She accepts or declines with one tap.", node: <OfferScreen /> },
        { key: "owner", label: "Your email", caption: "Your email once she accepts: the visit is covered, and which setting let Dispatch act.", node: <OwnerEmail />, height: 420 },
      ];
    case "quote":
      return [
        { key: "thread", label: "The text", caption: "Erin’s question and Sales’s reply: the price, two open times and a link to the quote.", node: <ErinThread /> },
        { key: "quote", label: "The quote", caption: "The quote page: what the $185 is made of, what’s included and your terms. The open times come next.", node: <QuoteScreen /> },
      ];
    case "day":
      return DAY_STEPS.map((step) => ({
        key: step.id,
        label: step.title,
        caption: step.id === "accepted" ? "Accepted: her job page link arrives by text." : step.id === "checklist" ? "Checked in: the checklist, item by item, with photos where you ask for them." : "Reported done: it goes to review. It isn’t an approval or a payment.",
        node: step.id === "accepted" ? <ConfirmedScreen /> : <VisitScreen stage={step.id === "checklist" ? "checklist" : "submitted"} />,
      }));
    case "hiring":
      return HIRING.steps.map((step) => ({
        key: step.id,
        label: step.label,
        caption: step.id === "apply" ? "Ana starts an application from your careers page." : step.id === "interview" ? "Recruiter books the interview time she picks." : step.id === "offer" ? "She gets the offer you approved, with the terms in plain words." : "She onboards. Dispatch can offer her visits only after you approve her readiness.",
        node: <HiringScreen step={step} />,
      }));
    default:
      return [];
  }
}

const SCALE: Partial<Record<SeenTab, number>> = { day: 0.86, hiring: 0.74, cover: 0.86 };

function Screens({ tab }: { tab: SeenTab }) {
  const [shown, setShown] = useState(0);
  const base = useId();
  if (tab === "booking") return <BookingSteps />;
  const screens = screensFor(tab);
  const many = screens.length > 1;
  return (
    <div className="grid gap-5">
      {many ? (
        <div role="group" aria-label="Screens" className="flex flex-wrap justify-center gap-1.5 lg:hidden">
          {screens.map((screen, index) => (
            <button
              key={screen.key}
              type="button"
              aria-pressed={index === shown}
              aria-controls={`${base}-${screen.key}`}
              onClick={() => setShown(index)}
              className={cn("min-h-11 rounded-full border px-3.5 text-[13px] font-semibold focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#6838ef]", index === shown ? "border-[#6838ef]/40 bg-[#F1ECFF] text-[#3B1D9C]" : "border-border bg-white text-[#4d4862]")}
            >
              {index + 1}. {screen.label}
            </button>
          ))}
        </div>
      ) : null}
      <ol className={cn("grid justify-items-center gap-6", tab === "cover" ? "items-center" : "items-start", screens.length === 2 && "mx-auto w-full max-w-3xl lg:grid-cols-2", screens.length === 3 && "lg:grid-cols-3", screens.length === 4 && "lg:grid-cols-4")}>
        {screens.map((screen, index) => (
          <li key={screen.key} id={`${base}-${screen.key}`} className={cn(many && index !== shown && "max-lg:hidden")}>
            <Phone scale={SCALE[tab] ?? 0.9} height={screen.height} caption={<><span className="font-semibold text-[#100D1C]">{many ? `${index + 1}. ` : ""}{screen.label}.</span> {screen.caption}</>}>
              {screen.node}
            </Phone>
          </li>
        ))}
      </ol>
    </div>
  );
}

/* ---------- The section's task picker ---------- */

export function TheirScreens() {
  const [selected, setSelected] = useState(0);
  const base = useId();
  const tabs = useRef<(HTMLButtonElement | null)[]>([]);
  const current = SEEN.tabs[selected];
  const move = (event: KeyboardEvent, index: number) => {
    const last = SEEN.tabs.length - 1;
    const next = event.key === "ArrowRight" || event.key === "ArrowDown" ? (index === last ? 0 : index + 1) : event.key === "ArrowLeft" || event.key === "ArrowUp" ? (index === 0 ? last : index - 1) : event.key === "Home" ? 0 : event.key === "End" ? last : null;
    if (next === null) return;
    event.preventDefault();
    setSelected(next);
    tabs.current[next]?.focus();
  };
  return (
    <div className="grid gap-8">
      <div role="tablist" aria-label={SEEN.tabsLabel} data-tray="lead" className={trayGroup}>
        {SEEN.tabs.map((tab, index) => {
          const on = index === selected;
          return (
            <button
              key={tab.id}
              ref={(node) => {
                tabs.current[index] = node;
              }}
              type="button"
              role="tab"
              id={`${base}-tab-${tab.id}`}
              aria-selected={on}
              aria-controls={`${base}-panel`}
              tabIndex={on ? 0 : -1}
              data-seen={tab.id}
              onClick={() => setSelected(index)}
              onKeyDown={(event) => move(event, index)}
              className={cn("min-h-11 rounded-full px-4 text-sm font-semibold transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#6838ef] motion-reduce:transition-none", on ? trayOn : "text-muted-foreground hover:bg-card/60 hover:text-strong")}
            >
              {tab.label}
            </button>
          );
        })}
      </div>
      <div id={`${base}-panel`} role="tabpanel" aria-labelledby={`${base}-tab-${current.id}`} className="grid gap-8">
        <div className="grid gap-2">
          <p className="w-fit rounded-md border border-border px-1.5 py-0.5 text-[10px] font-semibold tracking-[0.1em] text-muted-foreground uppercase">{SEEN.label}</p>
          <h3 className="font-heading text-2xl leading-tight tracking-tight text-[#100D1C] sm:text-[1.7rem]">{current.title}</h3>
          <p className="max-w-[62ch] text-base leading-relaxed text-[#4d4862]">{current.body}</p>
        </div>
        <Screens key={current.id} tab={current.id} />
        <p className="text-center text-xs text-muted-foreground">{SEEN.still}</p>
      </div>
    </div>
  );
}
