"use client";

/**
 * Recruiter's own guided setup (convex/recruiterOnboarding.ts, docs/recruiter/13-purchase-onboarding.md), one question to
 * a screen like the company setup (../setup/flow.tsx): the website, where they hire, who, how many, on what terms, when,
 * the duties, the pay, the hiring inbox, the link, and one look before it opens.
 *
 * Each answer is saved as it is given, so a refresh, a Google sign-in or another device opens at the first thing still
 * unanswered. Nothing is filled in for the Owner: what the website said and the duties Recruiter suggests are labelled,
 * and count only once they press on. It uses no AI credits. Everything shown as ready comes from the server's state.
 */
import { useMutation, useQuery } from "convex/react";
import Link from "next/link";
import { useEffect, useRef, useState, type ReactNode } from "react";

import { IntegrationMark } from "@/components/app/integration-mark";
import { Logo } from "@/components/brand/logo";
import { InboxLine, PayRing, PeopleLine, TermsDrawing } from "@/components/art/hiring";
import { KindDrawing } from "@/components/art/kinds";
import { Signature, THREAD } from "@/components/art/threads";
import { AgentAvatar } from "@/components/app/agent";
import { useCompany } from "@/components/app/company";
import { Field, FormError, TextArea, TextInput, useRun } from "@/components/app/form";
import { HoldButton } from "@/components/app/hold-button";
import { ConfirmInbox } from "@/components/app/integrations/confirm-inbox";
import { Modal } from "@/components/app/modal";
import { More, SetupLine } from "@/components/app/setup/frame";
import { FromSite, KnownValue, StepHeading } from "@/components/app/setup/steps";
import { TimeZonePicker, zoneHint } from "@/components/app/setup/time-zone";
import { useWebsite, WebsiteScreen, type Website } from "@/components/app/setup/website";
import { ArrowLeft, ArrowRight, Check, Lightbulb, LoaderCircle, Minus, PenLine, Plus } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { Select } from "@/components/ui/selection";
import { Skeleton } from "@/components/ui/skeleton";
import { DAYS, readWhen, sayWhen, type Day } from "@/lib/app/recruiter/when";
import { detectedTimeZone, timeZoneLabel } from "@/lib/app/timezones";
import { cn } from "@/lib/utils";

import type { FunctionReturnType } from "convex/server";
import { api } from "../../../../convex/_generated/api";
import type { OnboardingState } from "./onboarding";

type Live = Extract<OnboardingState, { exists: true }>;
type Details = NonNullable<Live["details"]>;
type Facts = FunctionReturnType<typeof api.setup.state>["facts"];

const STAGES = [{ label: "Your company" }, { label: "Your next hire" }, { label: "Your hiring inbox" }, { label: "Review and open" }] as const;

export const SCREENS = ["website", "place", "kind", "people", "terms", "days", "duties", "pay", "inbox", "link", "review"] as const;
export type Screen = (typeof SCREENS)[number];
const STAGE_OF: Record<Screen, number> = { website: 0, place: 0, kind: 1, people: 1, terms: 1, days: 1, duties: 1, pay: 1, inbox: 2, link: 3, review: 3 };
/** The questions about the role, in order. Pay is last and can wait; the rest are what an application needs to open. */
const ROLE_SCREENS = SCREENS.filter((screen) => STAGE_OF[screen] === 1);

/** The first screen with something still to answer: where setup opens, and as far as it can be paged ahead. */
export function firstOpen(state: Pick<Live, "stage"> & { details: Pick<Details, "role" | "handle"> }, website: { answered: boolean }): Screen {
  if (state.stage === "company") return website.answered ? "place" : "website";
  if (state.stage === "role") {
    const role = state.details.role;
    if (role && role.status !== "draft") return "kind";
    if (!role?.title.trim()) return "kind";
    if (!role.openingsChosen || !role.location.trim()) return "people";
    if (!role.engagement) return "terms";
    if (!role.requiredAvailability.trim()) return "days";
    if (!role.responsibilities.trim()) return "duties";
    return "pay";
  }
  if (state.stage === "inbox") return "inbox";
  return state.details.handle.current ? "review" : "link";
}

const KINDS = [
  { kind: "residential", title: "Residential Cleaner", label: "Homes", art: "residential" },
  { kind: "commercial", title: "Commercial Cleaner", label: "Offices", art: "commercial" },
  { kind: "str_turnover", title: "Turnover Cleaner", label: "Short-term rentals", art: "short_term_rental" },
  { kind: "other", title: "", label: "Another role", art: "specialty" },
] as const;
type Kind = (typeof KINDS)[number]["kind"];

const PAY_FREQUENCY = [
  { value: "weekly", label: "Weekly" },
  { value: "biweekly", label: "Every two weeks" },
  { value: "semimonthly", label: "Twice a month" },
  { value: "monthly", label: "Monthly" },
];
const STATES = "AL AK AZ AR CA CO CT DE DC FL GA HI ID IL IN IA KS KY LA ME MD MA MI MN MS MO MT NE NV NH NJ NM NY NC ND OH OK OR PA RI SC SD TN TX UT VT VA WA WV WI WY".split(" ").map((code) => ({ value: code, label: code }));

type Answers = {
  name: string; city: string; state: string; email: string; phone: string; timezone: string;
  kind: Kind | null; title: string; openings: number; location: string; engagement: "contractor" | "employee" | null;
  when: string; duties: string; equipment: string; rate: string; frequency: string; law: string; payNote: string;
};

/** 2250 as "22.50", 2200 as "22". */
const amount = (hundredths: number) => (hundredths % 100 ? (hundredths / 100).toFixed(2) : String(hundredths / 100));

/** What the server has. A stored default is never shown as an answer, and what is suggested is offered, not saved. */
function answersOf(details: Details): Answers {
  const { company, role, answers } = details;
  const stale = role?.dutiesAreStock && role.suggestedDuties !== null && role.responsibilities !== role.suggestedDuties;
  return {
    name: company.name, city: company.city ?? "", state: company.state ?? "", email: company.contactEmail ?? "", phone: company.contactPhone ?? "",
    timezone: company.timezone || detectedTimeZone() || "America/Chicago",
    kind: role?.title ? (KINDS.find((row) => row.title === role.title)?.kind ?? "other") : null,
    title: role?.title ?? "",
    openings: role?.openingsChosen ? role.openings : 1,
    location: role?.location || [company.city, company.state].filter(Boolean).join(", "),
    engagement: role?.engagement ?? null,
    when: role?.requiredAvailability ?? "",
    duties: (stale ? null : role?.responsibilities) || role?.suggestedDuties || "",
    equipment: role?.equipment ?? "",
    // An amount set on other terms (a share for a contractor, dollars an hour for an employee) means nothing on these.
    rate: role?.pay && (role.pay.kind === "share") === (role.engagement === "contractor") ? amount(role.pay.kind === "share" ? role.pay.shareBps : role.pay.hourlyCents) : "",
    frequency: PAY_FREQUENCY.some((row) => row.value === answers.payFrequency) ? answers.payFrequency! : "",
    law: answers.governingState ?? "",
    payNote: answers.payWords ?? "",
  };
}

const screenInUrl = () => (typeof window === "undefined" ? null : new URLSearchParams(window.location.search).get("at"));
const isScreen = (value: string | null): value is Screen => SCREENS.some((screen) => screen === value);

export function GuidedSetup({ state, facts, notice }: { state: Live; facts: Facts; /** Something above the question: a payment just confirmed, a link that expired. */ notice?: ReactNode }) {
  return state.details ? <Flow state={state} details={state.details} facts={facts} notice={notice} /> : null;
}

function Flow({ state, details, facts, notice }: { state: Live; details: Details; facts: Facts; notice?: ReactNode }) {
  const { companyId } = useCompany();
  const confirmWebsite = useMutation(api.recruiterOnboarding.confirmWebsite);
  const saveCompany = useMutation(api.recruiterOnboarding.saveCompany);
  const saveRole = useMutation(api.recruiterOnboarding.saveRole);
  const chooseInbox = useMutation(api.recruiterOnboarding.chooseInbox);
  const connectGmail = useMutation(api.recruiterMailbox.startGmailConnect);
  const setHandle = useMutation(api.recruiterOnboarding.setHandle);
  const publish = useMutation(api.recruiterOnboarding.publish);
  const { busy, error, run, setError } = useRun();
  const website = useWebsite(facts, {});
  // Google sends the Owner back to the inbox step; what it said is kept for this visit.
  const [returned] = useState(() => (typeof window === "undefined" ? null : new URLSearchParams(window.location.search)));
  const [draft, setDraft] = useState<Partial<Answers>>({});
  const [handle, setHandleDraft] = useState<string | null>(null);
  // Decided on arrival: an answer given here (a site being read, "no website") must not turn the page by itself.
  const siteKnown = facts["company.has_website"]?.value === "no" || Boolean(facts["company.website"]?.value);
  const [first] = useState<Screen>(() => (returned?.get("stage") === "inbox" ? "inbox" : firstOpen({ stage: state.stage, details }, { answered: siteKnown })));
  const [asked, setAsked] = useState<Screen>(() => (returned?.get("stage") !== "inbox" && isScreen(screenInUrl()) ? (screenInUrl() as Screen) : first));
  /** Changing one answer from the review goes straight back to it. */
  const [revising, setRevising] = useState(false);

  const role = details.role;
  /** A role that is already open is kept as it is: its questions become one screen that says so. */
  const kept = role !== null && role.status !== "draft";
  const screens = SCREENS.filter((screen) => !kept || screen === "kind" || STAGE_OF[screen] !== 1);
  const open = firstOpen({ stage: state.stage, details }, { answered: siteKnown || website.answered });
  const limit = screens.indexOf(open);
  const at: Screen = screens.includes(asked) && screens.indexOf(asked) <= limit ? asked : open;
  const index = screens.indexOf(at);

  const saved = answersOf(details);
  const answers: Answers = { ...saved, ...draft };
  const set = (patch: Partial<Answers>) => setDraft((before) => ({ ...before, ...patch }));

  const heading = useRef(at);
  useEffect(() => {
    if (heading.current === at) return;
    heading.current = at;
    window.scrollTo({ top: 0 });
    document.getElementById("step-heading")?.focus({ preventScroll: true });
  }, [at]);
  useEffect(() => {
    const onPop = () => {
      const screen = screenInUrl();
      setRevising(false);
      setAsked(isScreen(screen) ? screen : first);
    };
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, [first]);
  const show = (screen: Screen) => {
    window.history.pushState(null, "", `${window.location.pathname}?at=${screen}`);
    setAsked(screen);
    setError(null);
  };
  /** `then`: what an answer changed from the review has just reopened, asked before going back to it. */
  const onward = (then?: Screen) => {
    setDraft({});
    if (revising) {
      if (then) return show(then);
      setRevising(false);
      return show("review");
    }
    const next = screens[index + 1];
    if (next) show(next === "link" && details.handle.current ? "review" : next);
  };
  const back = () => {
    if (revising) {
      setRevising(false);
      setDraft({});
      return show("review");
    }
    const before = screens[index - 1];
    if (before) show(before === "link" && details.handle.current ? "inbox" : before);
  };
  const revise = (screen: Screen) => {
    setRevising(true);
    show(screen);
  };

  const { revision } = state;
  /** One answer about the role. The last one the first time through also starts the drafts; so does any later change. */
  const saveAnswer = (patch: Partial<Parameters<typeof saveRole>[0]>, last = false, then?: Screen) =>
    run(async () => {
      await saveRole({ companyId, revision, ...patch, ...(last ? {} : { part: true }) });
      onward(then);
    });
  const rate = Number(answers.rate);
  const contractor = answers.engagement === "contractor";
  const paid = answers.rate.trim() !== "" && Number.isFinite(rate) && rate > 0 && (!contractor || rate <= 100);
  const payExtras = { payFrequency: answers.frequency, governingState: answers.law, payWords: answers.payNote };
  const handleValue = handle ?? details.handle.current ?? details.handle.suggestion ?? "";
  const confirmsSite = at === "website" && !website.reading && website.found.length > 0;

  const next: Record<Screen, () => Promise<unknown> | void> = {
    website: () => (confirmsSite ? run(async () => { await confirmWebsite({ companyId, revision, facts: website.values }); onward(); }) : onward()),
    place: () => run(async () => { await saveCompany({ companyId, revision, name: answers.name, timezone: answers.timezone, city: answers.city, state: answers.state, contactEmail: answers.email, contactPhone: answers.phone }); onward(); }),
    kind: () => {
      if (kept) return run(async () => { await saveRole({ companyId, revision, keep: true }); onward(); });
      const title = answers.kind === "other" ? answers.title.trim() : KINDS.find((row) => row.kind === answers.kind)!.title;
      if (role && title === role.title) return onward();
      return saveAnswer({ title, ...(role ? {} : { kind: answers.kind! }) }, false, role?.dutiesAreStock ? "duties" : undefined);
    },
    people: () => saveAnswer({ openings: answers.openings, location: answers.location }),
    terms: () => {
      if (answers.engagement === role?.engagement) return onward();
      return saveAnswer({ engagement: answers.engagement! }, false, "pay");
    },
    days: () => (answers.when === role?.requiredAvailability ? onward() : saveAnswer({ requiredAvailability: answers.when })),
    duties: () => (answers.duties.trim() === role?.responsibilities && answers.equipment === role.equipment ? onward() : saveAnswer({ responsibilities: answers.duties.trim(), equipment: answers.equipment })),
    pay: () => saveAnswer({ ...payExtras, pay: contractor ? { kind: "share", shareBps: Math.round(rate * 100) } : { kind: "hourly", hourlyCents: Math.round(rate * 100) }, later: [] }, true),
    inbox: () => run(async () => { await chooseInbox({ companyId, choice: state.checklist.inbox.connected ? "connect" : "later" }); onward(); }),
    link: () => (handleValue === details.handle.current ? onward() : run(async () => { await setHandle({ companyId, handle: handleValue }); setHandleDraft(null); onward(); })),
    review: () => undefined,
  };
  const payLater = () => saveAnswer({ ...payExtras, later: ["Pay"] }, true);
  const connect = () =>
    void run(async () => {
      const { url } = await connectGmail({ companyId, returnTo: window.location.origin, page: "onboarding" });
      window.location.assign(url);
    });

  const check = useQuery(api.recruiterOnboarding.handleAvailable, at === "link" && handleValue.length >= 3 ? { companyId, handle: handleValue } : "skip");
  const blocked: string | null = {
    website: website.answered || website.loading ? null : "Add your website, or choose “I don’t have a website”.",
    place: !answers.city.trim() ? "Add your city." : !/^[A-Za-z]{2}$/.test(answers.state.trim()) ? "Add your state, like TX." : !answers.name.trim() ? "Your company needs a name." : null,
    kind: kept || (answers.kind && (answers.kind !== "other" || answers.title.trim())) ? null : answers.kind === "other" ? "Name the role." : "Choose one.",
    people: answers.location.trim() ? null : "Add where the work is.",
    terms: answers.engagement ? null : "Choose one.",
    days: answers.when.trim() ? null : "Pick at least one day.",
    duties: answers.duties.trim() ? null : "Say what they’ll do.",
    pay: paid ? null : contractor && rate > 100 ? "A share is 100% at most." : "Add an amount, or decide later.",
    inbox: null,
    link: handleValue.length < 3 ? "Your link needs at least 3 characters." : check && !check.ok ? check.why : null,
    review: null,
  }[at];

  return (
    <div className="glass-canvas [--glass-left:0px] flex min-h-dvh flex-col">
      <header className="mx-auto grid w-full max-w-6xl grid-cols-[1fr_auto_1fr] items-center gap-2 px-4 pt-4 sm:px-6 sm:pt-6">
        <Logo className="max-sm:[&_svg:last-child]:hidden" />
        <SetupLine steps={STAGES} index={STAGE_OF[at]} />
        <p className="text-right text-xs text-muted-foreground" role="status" aria-live="polite">
          {busy ? "Saving" : "Saved"}
        </p>
      </header>
      <main className="mx-auto grid w-full max-w-5xl flex-1 content-start gap-8 px-4 pt-8 pb-44 sm:px-6 sm:pt-12" aria-labelledby="step-heading">
        {notice}
        <div key={at} className="setup-screen grid gap-8">
          {at === "website" ? (
            <>
              <StepHeading id="step-heading" eyebrow="Recruiter setup, your company" title="What’s your website?" lead={website.found.length ? undefined : "We’ll read it, so you don’t have to type it all."} />
              <WebsiteScreen website={website} />
            </>
          ) : null}
          {at === "place" ? <PlaceScreen answers={answers} set={set} website={website} timezoneKnown={Boolean(details.company.timezone)} /> : null}
          {at === "kind" ? kept ? <KeptRole role={role} /> : <KindScreen answers={answers} set={set} /> : null}
          {at === "people" ? <PeopleScreen answers={answers} set={set} /> : null}
          {at === "terms" ? <TermsScreen answers={answers} set={set} /> : null}
          {at === "days" ? <DaysScreen answers={answers} set={set} /> : null}
          {at === "duties" ? <DutiesScreen answers={answers} set={set} suggested={role?.suggestedDuties ?? null} own={Boolean(role?.responsibilities) && answers.duties === role?.responsibilities && !role.dutiesAreStock} /> : null}
          {at === "pay" ? <PayScreen answers={answers} set={set} /> : null}
          {at === "inbox" ? <InboxScreen state={state} returned={returned} /> : null}
          {at === "link" ? <LinkScreen value={handleValue} set={setHandleDraft} suggested={!details.handle.current && handle === null && Boolean(details.handle.suggestion)} /> : null}
          {at === "review" ? <ReviewScreen state={state} details={details} kept={kept} revise={revise} /> : null}
          {!kept && ROLE_SCREENS.includes(at) ? (
            <p className="text-center text-sm text-muted-foreground">
              Recruiter · {ROLE_SCREENS.indexOf(at) + 1} of {ROLE_SCREENS.length}
            </p>
          ) : null}
          <FormError message={error} />
        </div>
      </main>

      <footer className="glass-bar fixed inset-x-0 bottom-0 z-10 border-t pb-[env(safe-area-inset-bottom)] backdrop-blur">
        <div className="mx-auto flex max-w-5xl flex-wrap items-center gap-2 px-4 py-3 sm:px-6">
          {/* What the yes covers is always beside the button that says yes. */}
          <p className="order-first basis-full text-center text-sm text-balance text-muted-foreground empty:hidden" aria-live="polite">
            {at === "review" ? (details.canPublish ? "This opens your application to anyone with the link. No one is messaged, and nothing is signed." : null) : blocked}
          </p>
          {index > 0 ? (
            <Button variant="ghost" size="lg" className="min-h-12" onClick={back} disabled={busy}>
              <ArrowLeft aria-hidden />
              Back
            </Button>
          ) : null}
          {at === "pay" && !paid ? (
            <Button variant="ghost" size="lg" className="min-h-12 max-sm:ml-auto" onClick={() => void payLater()} disabled={busy}>
              Decide later
            </Button>
          ) : null}
          {at === "inbox" && !state.checklist.inbox.connected ? (
            <Button variant="ghost" size="lg" className="min-h-12 max-sm:ml-auto" onClick={() => void next.inbox()} disabled={busy}>
              Not now
            </Button>
          ) : null}
          <div className={cn("ml-auto flex min-w-0 flex-wrap justify-end gap-2 max-sm:flex-1 max-sm:[&>button]:w-full", at === "inbox" && "max-[379px]:order-first max-[379px]:basis-full!")}>
            {at === "review" ? (
              <HoldButton
                label="Hold to open"
                holdingLabel="Keep holding"
                className="h-12 min-w-44 px-6 text-base"
                busy={busy}
                disabled={!details.canPublish}
                onConfirm={() => void run(() => publish({ companyId, confirm: true, revision }))}
              />
            ) : at === "inbox" && !state.checklist.inbox.connected ? (
              <Button variant="primary" size="lg" className="min-h-12 sm:min-w-44" onClick={connect} loading={busy}>
                <IntegrationMark id="gmail" size="xs" />
                {state.checklist.inbox.attention ? "Reconnect Gmail" : "Connect Gmail"}
              </Button>
            ) : (
              <Button variant="primary" size="lg" className="min-h-12 sm:min-w-44" onClick={() => void next[at]()} disabled={Boolean(blocked) || busy} loading={busy}>
                {revising ? "Save" : confirmsSite ? "That’s right" : kept && at === "kind" ? "Keep it" : "Continue"}
                <ArrowRight aria-hidden />
              </Button>
            )}
          </div>
        </div>
      </footer>
    </div>
  );
}

type Edit = { answers: Answers; set: (patch: Partial<Answers>) => void };

// ── Your company ────────────────────────────────────────────────────────────────────────────────

function PlaceScreen({ answers, set, website, timezoneKnown }: Edit & { website: Website; timezoneKnown: boolean }) {
  const [editing, setEditing] = useState({ name: !answers.name.trim(), timezone: !timezoneKnown });
  const found = website.found.find((row) => row.key === "company.location")?.value;
  const site = typeof found === "string" ? /^([^,]+),\s*([A-Za-z]{2})\b/.exec(found) : null;
  return (
    <>
      <StepHeading id="step-heading" eyebrow="Recruiter setup, your company" title="Where do you hire?" />
      {site && !answers.city ? <FromSite words={`${site[1]}, ${site[2]}`} onUse={() => set({ city: site[1], state: site[2].toUpperCase() })} /> : null}
      <div className="mx-auto grid w-full max-w-lg gap-3">
        <div className="grid grid-cols-[1fr_6rem] gap-3">
          <Field label="City" required>
            <TextInput value={answers.city} onChange={(event) => set({ city: event.target.value })} maxLength={120} autoComplete="address-level2" placeholder="Austin" />
          </Field>
          <Field label="State" required>
            <TextInput value={answers.state} onChange={(event) => set({ state: event.target.value.toUpperCase().replace(/[^A-Z]/g, "").slice(0, 2) })} maxLength={2} autoComplete="address-level1" placeholder="TX" />
          </Field>
        </div>
        {editing.name ? (
          <Field label="Company name" required>
            <TextInput value={answers.name} onChange={(event) => set({ name: event.target.value })} maxLength={120} autoComplete="organization" />
          </Field>
        ) : (
          <KnownValue label="Company name" value={answers.name} onChange={() => setEditing({ ...editing, name: true })} />
        )}
        {editing.timezone ? (
          <Field label="Time zone" hint={zoneHint(answers.timezone)}>
            <TimeZonePicker value={answers.timezone} onChange={(timezone) => set({ timezone })} />
          </Field>
        ) : (
          <KnownValue label="Time zone" value={timeZoneLabel(answers.timezone)} onChange={() => setEditing({ ...editing, timezone: true })} />
        )}
      </div>
      <More title="How applicants reach you">
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Email" hint="Optional.">
            <TextInput type="email" value={answers.email} onChange={(event) => set({ email: event.target.value })} autoComplete="email" />
          </Field>
          <Field label="Phone" hint="Optional.">
            <TextInput type="tel" value={answers.phone} onChange={(event) => set({ phone: event.target.value })} autoComplete="tel" />
          </Field>
        </div>
      </More>
    </>
  );
}

// ── Your next hire ──────────────────────────────────────────────────────────────────────────────

/** Recruiter's own line, drawn as far as the questions have got, with Recruiter on it. */
function SoFar({ at, answered }: { at: Screen; answered: boolean }) {
  const place = ROLE_SCREENS.indexOf(at);
  return (
    <OnTheLine>
      <Signature agent="recruiter" drawn={Math.min(1, (place + (answered ? 1 : 0.35)) / ROLE_SCREENS.length)} className="w-full" />
    </OnTheLine>
  );
}
function OnTheLine({ children }: { children: ReactNode }) {
  return (
    <div className="relative mx-auto w-full max-w-[15rem] pb-2 sm:max-w-[19rem]">
      {children}
      <span className="absolute bottom-0 left-1/2 inline-flex -translate-x-1/2 rounded-full bg-card" style={{ boxShadow: `0 0 0 3px ${THREAD.recruiter}` }}>
        <AgentAvatar agent="recruiter" size="md" />
      </span>
    </div>
  );
}

const pick = (on: boolean) =>
  cn(
    "relative grid w-full rounded-3xl border-2 transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-500 motion-reduce:transition-none",
    on ? "border-brand-500 bg-state-selected" : "border-border bg-card hover:border-brand-500/50",
  );
function Picked() {
  return (
    <span className="absolute top-2.5 right-2.5 grid size-6 place-items-center rounded-full bg-brand-500 text-white" aria-hidden>
      <Check className="size-3.5" />
    </span>
  );
}

function KindScreen({ answers, set }: Edit) {
  return (
    <>
      <StepHeading id="step-heading" eyebrow="Recruiter setup, your next hire" title="Who do you need?" lead="One role to start. You can add more later." />
      <ul className="mx-auto grid w-full max-w-4xl grid-cols-2 gap-3 sm:gap-4 md:grid-cols-4" role="radiogroup" aria-label="Who do you need?">
        {KINDS.map((row) => {
          const on = answers.kind === row.kind;
          return (
            <li key={row.kind} role="presentation">
              <button type="button" role="radio" aria-checked={on} onClick={() => set({ kind: row.kind, title: row.title })} className={cn(pick(on), "justify-items-center gap-3 px-3 pt-6 pb-4 sm:pt-8 sm:pb-6", on ? "text-brand-600 dark:text-brand-300" : "text-muted-foreground/70")}>
                {on ? <Picked /> : null}
                <KindDrawing kind={row.art} className="w-24 max-w-full sm:w-32" />
                <span className="text-center text-[15px] leading-tight font-semibold text-strong sm:text-lg">{row.label}</span>
              </button>
            </li>
          );
        })}
      </ul>
      {answers.kind === "other" ? (
        <div className="mx-auto w-full max-w-md">
          <Field label="What’s the role called?" required>
            <TextInput value={answers.title} onChange={(event) => set({ title: event.target.value })} maxLength={120} placeholder="Window cleaner" autoFocus />
          </Field>
        </div>
      ) : null}
    </>
  );
}

function KeptRole({ role }: { role: NonNullable<Details["role"]> }) {
  return (
    <>
      <SoFar at="pay" answered />
      <StepHeading id="step-heading" eyebrow="Recruiter setup, your next hire" title={`${role.title} is ${role.status === "open" ? "already open" : role.status}.`} lead="Setup keeps it as it is. Change it in Recruiter whenever you like." />
    </>
  );
}

function PeopleScreen({ answers, set }: Edit) {
  const [editing, setEditing] = useState(!answers.location.trim());
  const n = answers.openings;
  const step = (by: number) => set({ openings: Math.min(500, Math.max(1, n + by)) });
  return (
    <>
      <StepHeading id="step-heading" eyebrow="Recruiter setup, your next hire" title="How many people?" />
      <PeopleLine count={n} className="h-24 max-w-full sm:h-36" />
      <div className="flex items-center justify-center gap-4">
        <Button variant="outline" className="h-14 min-h-14 w-14 rounded-full p-0 sm:h-14 sm:w-14" aria-label="One fewer" disabled={n <= 1} onClick={() => step(-1)}>
          <Minus aria-hidden />
        </Button>
        <input
          aria-label="How many people?"
          inputMode="numeric"
          pattern="[0-9]*"
          value={n}
          onFocus={(event) => event.target.select()}
          onChange={(event) => set({ openings: Math.min(500, Math.max(1, Number(event.target.value.replace(/\D/g, "").slice(0, 3)) || 1)) })}
          className="w-28 bg-transparent text-center font-display text-6xl font-semibold tracking-[-0.03em] text-strong tabular-nums outline-none focus-visible:underline focus-visible:decoration-brand-500 focus-visible:decoration-2 focus-visible:underline-offset-8"
        />
        <Button variant="outline" className="h-14 min-h-14 w-14 rounded-full p-0 sm:h-14 sm:w-14" aria-label="One more" disabled={n >= 500} onClick={() => step(1)}>
          <Plus aria-hidden />
        </Button>
      </div>
      <div className="mx-auto w-full max-w-md">
        {editing ? (
          <Field label="Where the work is" required hint="A city or service area.">
            <TextInput value={answers.location} onChange={(event) => set({ location: event.target.value })} maxLength={200} />
          </Field>
        ) : (
          <KnownValue label="Where the work is" value={answers.location} onChange={() => setEditing(true)} />
        )}
      </div>
    </>
  );
}

const TERMS = [
  { value: "contractor", label: "Independent contractor", hint: "Takes jobs, paid a share of each" },
  { value: "employee", label: "Employee", hint: "On your payroll, paid by the hour" },
] as const;

function TermsScreen({ answers, set }: Edit) {
  return (
    <>
      <StepHeading id="step-heading" eyebrow="Recruiter setup, your next hire" title="How will you work together?" />
      <ul className="mx-auto grid w-full max-w-3xl gap-3 sm:grid-cols-2 sm:gap-4" role="radiogroup" aria-label="How will you work together?">
        {TERMS.map((row) => {
          const on = answers.engagement === row.value;
          return (
            <li key={row.value} role="presentation">
              {/* An amount means something else on other terms, so it isn't carried over. */}
              <button type="button" role="radio" aria-checked={on} onClick={() => set({ engagement: row.value, ...(on ? {} : { rate: "" }) })} className={cn(pick(on), "gap-4 overflow-hidden pt-6 pb-5 text-center")}>
                {on ? <Picked /> : null}
                <TermsDrawing kind={row.value} className="w-full overflow-hidden" />
                <span className="px-4">
                  <span className="block text-lg leading-tight font-semibold text-strong">{row.label}</span>
                  <span className="mt-1 block text-sm text-muted-foreground">{row.hint}</span>
                </span>
              </button>
            </li>
          );
        })}
      </ul>
      <More title="Help me decide">
        <p className="text-sm text-muted-foreground">
          Who decides how, when and where the work is done matters, and the rules differ by state. Recruiter won’t choose for you, and this isn’t legal advice. If you’re unsure, ask an employment attorney or your accountant.
        </p>
      </More>
    </>
  );
}

function DaysScreen({ answers, set }: Edit) {
  const [first] = useState(() => readWhen(answers.when));
  const [words, setWords] = useState(first === null);
  const [hours, setHours] = useState(first?.hours ?? "");
  const days = words ? [] : (readWhen(answers.when)?.days ?? []);
  const choose = (next: readonly Day[]) => set({ when: sayWhen({ days: [...next], hours }) });
  const sets: [string, readonly Day[]][] = [["Weekdays", DAYS.slice(0, 5)], ["Weekends", DAYS.slice(5)], ["Any day", DAYS]];
  const same = (list: readonly Day[]) => list.length === days.length && list.every((day) => days.includes(day));
  return (
    <>
      <SoFar at="days" answered={Boolean(answers.when)} />
      <StepHeading id="step-heading" eyebrow="Recruiter setup, your next hire" title="When do you need them?" />
      {words ? (
        <div className="mx-auto w-full max-w-md">
          <Field label="In your own words" required>
            <TextInput value={answers.when} onChange={(event) => set({ when: event.target.value })} maxLength={1000} />
          </Field>
        </div>
      ) : (
        <>
          <div className="relative mx-auto w-full max-w-2xl">
            {/* The week as one line; the days picked are the stops on it. */}
            <span aria-hidden className="absolute inset-x-0 top-1/2 h-1 -translate-y-1/2 rounded-full" style={{ background: THREAD.recruiter, opacity: 0.45 }} />
            <ul className="relative flex justify-between gap-0.5" aria-label="Days">
              {DAYS.map((day) => {
                const on = days.includes(day);
                return (
                  <li key={day}>
                    <button
                      type="button"
                      role="checkbox"
                      aria-checked={on}
                      aria-label={day}
                      onClick={() => choose(on ? days.filter((other) => other !== day) : [...days, day])}
                      className={cn("grid size-9 place-items-center rounded-full border-[3px] text-xs font-semibold transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-500 motion-reduce:transition-none min-[380px]:size-11 sm:size-16 sm:text-base", on ? "border-brand-500 bg-brand-500 text-white" : "border-[color:var(--dot)] bg-card text-strong hover:border-brand-500")}
                      style={{ "--dot": THREAD.recruiter } as React.CSSProperties}
                    >
                      {day.slice(0, 3)}
                    </button>
                  </li>
                );
              })}
            </ul>
          </div>
          <div className="flex flex-wrap justify-center gap-2">
            {sets.map(([label, list]) => (
              <Button key={label} variant="outline" className={cn("min-h-11 rounded-full px-5", same(list) && "border-brand-500 bg-state-selected")} aria-pressed={same(list)} onClick={() => choose(list)}>
                {label}
              </Button>
            ))}
          </div>
          <div className="mx-auto grid w-full max-w-xs gap-3">
            <Field label="Hours" hint="Optional.">
              <TextInput value={hours} onChange={(event) => { setHours(event.target.value); set({ when: sayWhen({ days, hours: event.target.value }) }); }} maxLength={200} placeholder="8am to 4pm" />
            </Field>
            <Button variant="link" size="sm" className="min-h-11" onClick={() => setWords(true)}>
              Say it in your own words
            </Button>
          </div>
        </>
      )}
    </>
  );
}

function DutiesScreen({ answers, set, suggested, own }: Edit & { suggested: string | null; own: boolean }) {
  const fromRecruiter = !own && suggested !== null && answers.duties === suggested;
  return (
    <>
      <StepHeading id="step-heading" eyebrow="Recruiter setup, your next hire" title="What will they do?" lead={suggested ? "Use this, or make it yours." : "A sentence or two is plenty."} />
      <div className="relative mx-auto w-full max-w-2xl">
        <span aria-hidden className="absolute -inset-x-4 top-6 h-1 sm:-inset-x-16" style={{ background: THREAD.recruiter, opacity: 0.55 }} />
        <span className="relative z-10 mx-auto flex w-fit rounded-full bg-card" style={{ boxShadow: `0 0 0 3px ${THREAD.recruiter}` }}>
          <AgentAvatar agent="recruiter" size="md" />
        </span>
        <div className="relative -mt-5 grid gap-3 rounded-3xl white-box px-4 pt-9 pb-4 shadow-(--panel-shadow) sm:px-7 sm:pb-6">
          {fromRecruiter ? (
            <p className="flex items-center justify-center gap-1.5 text-xs font-semibold text-brand-700 dark:text-brand-300">
              <Lightbulb className="size-3.5" aria-hidden /> Suggested by Recruiter
            </p>
          ) : null}
          <TextArea aria-label="What will they do?" rows={6} value={answers.duties} onChange={(event) => set({ duties: event.target.value })} maxLength={4000} className="text-base leading-relaxed" placeholder="What does a normal day look like?" />
        </div>
      </div>
      <More title="Anything they need to bring">
        <Field label="Equipment or transport" hint="Optional. For example: brings own supplies, needs a car.">
          <TextInput value={answers.equipment} onChange={(event) => set({ equipment: event.target.value })} maxLength={1000} />
        </Field>
      </More>
    </>
  );
}

function PayScreen({ answers, set }: Edit) {
  const contractor = answers.engagement === "contractor";
  const rate = Number(answers.rate) || 0;
  return (
    <>
      <StepHeading id="step-heading" eyebrow="Recruiter setup, your next hire" title="What will you pay?" lead="No offer goes out until you approve it." />
      <div className="relative mx-auto size-52 sm:size-60">
        <PayRing part={contractor ? rate / 100 : rate > 0 ? 1 : 0} className="absolute inset-0 size-full" />
        <label className="absolute inset-0 grid cursor-text content-center justify-items-center">
          <span className="flex items-baseline justify-center font-display font-semibold tracking-[-0.03em] text-strong">
            {contractor ? null : <span className="text-2xl sm:text-3xl">$</span>}
            <input
              aria-label={contractor ? "Share of each job, percent" : "Hourly rate, dollars"}
              inputMode="decimal"
              value={answers.rate}
              onChange={(event) => set({ rate: event.target.value.replace(/[^0-9.]/g, "").replace(/(\..*)\./g, "$1").slice(0, 6) })}
              placeholder={contractor ? "45" : "20"}
              style={{ width: `${Math.max(2, answers.rate.length)}ch` }}
              className={cn("max-w-full bg-transparent text-center tabular-nums outline-none placeholder:text-placeholder/50", answers.rate.length > 4 ? "text-4xl sm:text-5xl" : "text-5xl sm:text-6xl")}
            />
            {contractor ? <span className="text-2xl sm:text-3xl">%</span> : null}
          </span>
          <span className="mt-1 text-sm text-muted-foreground">{contractor ? "of each job" : "an hour"}</span>
        </label>
      </div>
      <More title="For the paperwork">
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="How often they’re paid" hint="Optional.">
            <Select value={answers.frequency} onValueChange={(value) => set({ frequency: value ?? "" })} options={PAY_FREQUENCY} placeholder="Decide later" emptyLabel="Decide later" />
          </Field>
          <Field label="Which state’s law applies" hint="Usually where the work is done. We never guess it.">
            <Select value={answers.law} onValueChange={(value) => set({ law: value ?? "" })} options={STATES} placeholder="Decide later" emptyLabel="Decide later" searchable="auto" />
          </Field>
          <Field label="A note about pay, for you" hint="Optional. It isn’t copied into any document." className="sm:col-span-2">
            <TextInput value={answers.payNote} onChange={(event) => set({ payNote: event.target.value })} maxLength={300} />
          </Field>
        </div>
      </More>
    </>
  );
}

// ── The hiring inbox ────────────────────────────────────────────────────────────────────────────

const RETURN_WORDS: Record<string, string> = {
  denied: "Google wasn’t given permission, so nothing was connected. Try again, or do it later.",
  permissions: "Google didn’t grant permission to read the inbox, so nothing was connected. Try again and leave every box ticked on Google’s screen.",
  failed: "The connection didn’t finish, so nothing was connected. Try again, or do it later.",
  expired: "That took too long, so nothing was connected. Please start again.",
};

function InboxScreen({ state, returned }: { state: Live; returned: URLSearchParams | null }) {
  const { companyId } = useCompany();
  const inbox = state.checklist.inbox;
  // Selestial business email: shown only when it really works (sending and replies), never as a promise.
  const hiringEmail = useQuery(api.managedEmail.card, { companyId });
  const outcome = returned?.get("mailbox") ?? null;
  const pending = outcome === "confirm" && !inbox.connected ? returned?.get("pending") : null;
  const problem = outcome && outcome !== "confirm" && !inbox.connected ? (RETURN_WORDS[returned?.get("reason") ?? ""] ?? RETURN_WORDS[outcome] ?? RETURN_WORDS.failed) : null;
  return (
    <>
      <OnTheLine>
        <InboxLine connected={inbox.connected} className="w-full" />
      </OnTheLine>
      <StepHeading
        id="step-heading"
        eyebrow="Recruiter setup, your hiring inbox"
        title={inbox.connected ? "Your inbox is connected." : "Do applicants email you?"}
        lead={inbox.connected ? (inbox.address ?? undefined) : inbox.attention ? `${inbox.address} needs reconnecting.` : "Connect Gmail and Recruiter sorts them for you. Your application link works without it."}
      />
      {pending ? <div className="mx-auto w-full max-w-2xl"><ConfirmInbox token={pending} /></div> : null}
      {problem ? (
        <p role="alert" className="mx-auto max-w-2xl rounded-xl border border-brand-500/25 bg-brand-500/[.06] dark:bg-brand-500/15 px-4 py-3 text-sm text-strong">
          {problem}
        </p>
      ) : null}
      {/* What connecting allows, said before the button is pressed. */}
      {inbox.connected ? null : (
        <p className="mx-auto max-w-xl text-center text-sm text-balance text-muted-foreground">Google will ask you to let Selestial read recruiting email and send replies from that address. You can disconnect any time.</p>
      )}
      {hiringEmail && !inbox.connected ? (
        <More title="You don’t need Gmail to email applicants">
          <p className="text-sm text-muted-foreground">
            Recruiter emails applicants as <span className="font-medium text-strong">{hiringEmail.fromName}</span> <span className="break-all">&lt;{hiringEmail.address}&gt;</span>, and replies come to your Selestial Inbox. Gmail only adds applicants already in your own inbox.
          </p>
        </More>
      ) : null}
    </>
  );
}

// ── The link, and one look before it opens ──────────────────────────────────────────────────────

function LinkScreen({ value, set, suggested }: { value: string; set: (value: string) => void; suggested: boolean }) {
  return (
    <>
      <StepHeading id="step-heading" eyebrow="Recruiter setup, review and open" title="Pick your link." lead="It’s where people apply. Share it anywhere." />
      <div className="mx-auto w-full max-w-[36rem]">
        <label className="grid gap-1 rounded-2xl border-2 border-brand-500/70 bg-card px-5 py-3 shadow-(--panel-shadow) focus-within:border-brand-500 sm:flex sm:items-baseline sm:gap-0 sm:py-4">
          <span className="text-sm whitespace-nowrap text-muted-foreground sm:text-xl">selestial.io/apply/</span>
          <input
            aria-label="Your application link"
            value={value}
            onChange={(event) => set(event.target.value.toLowerCase().replace(/\s+/g, "-"))}
            maxLength={40}
            spellCheck={false}
            autoCapitalize="none"
            autoCorrect="off"
            className="min-h-9 min-w-0 flex-1 bg-transparent text-xl font-semibold text-strong outline-none"
          />
        </label>
        <p className="mt-3 text-center text-sm text-muted-foreground">{suggested ? "From your company’s name. Booking pages use the same address if you add them." : "Booking pages use the same address if you add them."}</p>
      </div>
    </>
  );
}

type Sheet = { key: "application" | "agreement" | "messages"; label: string; words: string; tone: "ready" | "open" | "working" | "stopped" };

function ReviewScreen({ state, details, kept, revise }: { state: Live; details: Details; kept: boolean; revise: (screen: Screen) => void }) {
  const { companyId } = useCompany();
  const retry = useMutation(api.recruiterOnboarding.retry);
  const { busy, error, run } = useRun();
  const [shown, setShown] = useState<Sheet["key"] | null>(null);
  const { application, role } = details;
  const agreement = state.checklist.agreement;
  const sheet = (key: Sheet["key"], label: string, ready: string, open: string | null): Sheet => {
    const task = state.tasks.find((row) => row.key === key);
    if (task?.state === "failed") return { key, label, words: "Stopped", tone: "stopped" };
    if (task?.state === "ready" || task?.state === "needs_info") return { key, label, words: open ?? ready, tone: open ? "open" : "ready" };
    return { key, label, words: "Being written", tone: "working" };
  };
  const questions = application?.sections.reduce((sum, section) => sum + section.fields.length, 0) ?? 0;
  const open = agreement?.decisions.length ?? 0;
  const sheets = [
    sheet("application", "Your application", `${questions} questions`, null),
    sheet("agreement", role?.engagement === "employee" ? "Offer letter" : "Agreement", "Drafted", open ? `${open} for you to decide` : agreement ? null : "Needs an answer"),
    sheet("messages", "Messages", `${details.messages.length} drafts`, null),
  ];
  const current = sheets.find((row) => row.key === shown) ?? null;
  const facts: { label: string; value: string; screen: Screen }[] = [
    ...(role
      ? kept
        ? [{ label: "Role", value: role.title, screen: "kind" as const }]
        : [
            { label: "Role", value: role.title, screen: "kind" as const },
            { label: "People", value: `${role.openings}, in ${role.location}`, screen: "people" as const },
            { label: "Working as", value: role.engagement === "employee" ? "Employee" : role.engagement === "contractor" ? "Independent contractor" : "Not chosen", screen: "terms" as const },
            { label: "When", value: role.requiredAvailability || "Not set", screen: "days" as const },
            { label: "Duties", value: role.responsibilities || "Not set", screen: "duties" as const },
            { label: "Pay", value: role.payWords ?? details.answers.payWords ?? "Decide later", screen: "pay" as const },
          ]
      : []),
    { label: "Gmail", value: state.checklist.inbox.connected ? (state.checklist.inbox.address ?? "Connected") : "Not connected", screen: "inbox" },
    { label: "Your link", value: `selestial.io/apply/${details.handle.current ?? ""}`, screen: "link" },
  ];
  return (
    <>
      <StepHeading id="step-heading" eyebrow="Recruiter setup, review and open" title="Ready to open?" lead="Tap anything to read it." />
      <ul className="mx-auto grid w-full max-w-3xl grid-cols-3">
        {sheets.map((row) => (
          <li key={row.key} className="relative">
            <span aria-hidden className="absolute inset-x-0 top-0 h-1" style={{ background: THREAD.recruiter, opacity: 0.55 }} />
            <button type="button" onClick={() => setShown(row.key)} className="group grid w-full justify-items-center px-1.5 text-center focus-visible:outline-none sm:px-4">
              <span className="mx-auto h-5 w-1" style={{ background: THREAD.recruiter, opacity: 0.55 }} aria-hidden />
              <span className="grid w-full content-start gap-2 rounded-2xl white-box px-3 py-5 shadow-(--panel-shadow) transition-transform group-hover:-translate-y-1 group-focus-visible:outline-2 group-focus-visible:outline-offset-2 group-focus-visible:outline-brand-500 motion-reduce:transition-none sm:gap-2.5 sm:px-5 sm:py-7" aria-hidden>
                {[70, 96, 84, 100, 62].map((width, i) => (
                  <span key={i} className={cn("block h-1.5 rounded-full", row.tone === "working" && "thread-pulse")} style={{ width: `${width}%`, background: row.tone === "stopped" ? "var(--border)" : THREAD.recruiter, opacity: i === 0 ? 1 : 0.28, animationDelay: `${i * 0.2}s` }} />
                ))}
              </span>
              <span className="mt-3 text-sm leading-tight font-semibold text-strong sm:text-base">{row.label}</span>
              <span className={cn("mt-1 flex items-center gap-1 text-[13px] leading-tight font-medium", row.tone === "ready" ? "text-success-foreground" : row.tone === "working" ? "text-muted-foreground" : "text-warning-foreground")}>
                {row.tone === "working" ? <LoaderCircle className="size-3 shrink-0 animate-spin motion-reduce:animate-none" aria-hidden /> : null}
                {row.words}
              </span>
            </button>
          </li>
        ))}
      </ul>
      {details.blockers.length ? (
        <div role="status" className="mx-auto w-full max-w-xl rounded-2xl bg-brand-500/[.06] dark:bg-brand-500/15 px-4 py-3 text-sm">
          <p className="font-medium text-strong">Before it can open:</p>
          <ul className="mt-1 list-disc pl-5 text-muted-foreground">
            {details.blockers.map((blocker) => (
              <li key={blocker}>{blocker}</li>
            ))}
          </ul>
        </div>
      ) : null}
      <More title="Your answers">
        <dl className="grid">
          {facts.map((row) => (
            <div key={row.label} className="flex min-h-12 items-center gap-3 border-b border-border py-2 last:border-0">
              <dt className="w-20 shrink-0 text-sm text-muted-foreground sm:w-28">{row.label}</dt>
              <dd className="line-clamp-2 min-w-0 flex-1 text-sm font-medium break-words text-strong">{row.value}</dd>
              <dd>
                <Button variant="ghost" size="sm" className="min-h-11 sm:min-h-8" aria-label={`Change: ${row.label}`} onClick={() => revise(row.screen)}>
                  <PenLine aria-hidden className="size-3.5" />
                  <span className="max-sm:hidden">Change</span>
                </Button>
              </dd>
            </div>
          ))}
        </dl>
        <p className="text-sm text-muted-foreground">On its own: {details.autonomy?.words ?? "Recruiter asks you first for every message"}. Offers and declines always need you.</p>
      </More>
      <Modal open={current !== null} onClose={() => setShown(null)} title={current?.key === "agreement" && agreement ? agreement.title : (current?.label ?? "")} description={current?.key === "messages" ? "Nothing is sent until you choose." : current?.key === "agreement" ? "Free. No credits were used, and nothing is signed." : "What applicants fill in."}>
        {current?.tone === "stopped" ? (
          <div className="grid gap-3 text-sm">
            <p className="text-strong">This one stopped before it finished.</p>
            <FormError message={error} />
            <Button variant="primary" className="min-h-11 justify-self-start" loading={busy} onClick={() => void run(async () => { await retry({ companyId, key: current.key }); setShown(null); })}>
              Try again
            </Button>
          </div>
        ) : current?.tone === "working" ? (
          <Skeleton data-working className="h-40 rounded-xl" />
        ) : current?.key === "application" && application ? (
          <div className="grid gap-4">
            <p className="text-sm text-muted-foreground">{application.intro}</p>
            {application.sections.map((section) => (
              <div key={section.id} className="grid gap-1">
                <p className="text-xs font-semibold text-brand-700 dark:text-brand-300">{section.title}</p>
                <ul className="grid gap-0.5 text-sm text-strong">
                  {section.fields.map((field) => (
                    <li key={field.key}>
                      {field.label}
                      {field.required ? "" : <span className="text-muted-foreground"> (optional)</span>}
                    </li>
                  ))}
                </ul>
              </div>
            ))}
            <p className="text-xs text-muted-foreground">Text messages are asked for separately, and only with the applicant’s permission.</p>
          </div>
        ) : current?.key === "agreement" ? (
          <div className="grid gap-3 text-sm">
            {agreement?.decisions.length ? <p className="text-strong">For you to decide: {agreement.decisions.join(", ")}.</p> : null}
            {agreement?.perHire.length ? <p className="text-muted-foreground">Filled in for each person you hire: {agreement.perHire.join(", ")}.</p> : null}
            {agreement ? (
              <Button variant="outline" className="min-h-11 justify-self-start" render={<Link href={`/app/agreements/${agreement.agreementId}`} />}>
                Read the draft
              </Button>
            ) : (
              <p className="text-strong">{state.tasks.find((row) => row.key === "agreement")?.words}.</p>
            )}
          </div>
        ) : current?.key === "messages" ? (
          <ul className="grid gap-2">
            {details.messages.map((message) => (
              <li key={message.key}>
                <details className="rounded-xl border border-border px-3 text-sm">
                  <summary className="flex min-h-11 cursor-pointer items-center font-medium text-strong">{message.title}</summary>
                  <div className="grid gap-2 pb-3">
                    <p className="text-xs text-muted-foreground">
                      {message.trigger}. {message.timing}
                    </p>
                    <p className="font-medium text-strong">{message.subject}</p>
                    <p className="whitespace-pre-line text-muted-foreground">{message.body}</p>
                  </div>
                </details>
              </li>
            ))}
          </ul>
        ) : null}
      </Modal>
    </>
  );
}
