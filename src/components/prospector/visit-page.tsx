"use client";

/**
 * The page a Prospector email links to: book a walkthrough, ask for one, or ask for a quote. Opened with no sign-in
 * from an opaque link that carries no personal details, so it shows nothing about the person it was emailed to:
 * whoever opens it (a forward, a colleague) fills in their own details.
 *
 * Opening the page changes nothing but a view count kept for the campaign; nothing is created until the form is sent.
 * A preview (the Owner's "Open as recipient") looks the same and can't send.
 */
import { useMutation, useQuery } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { useEffect, useId, useMemo, useRef, useState } from "react";

import { problemWords } from "@/components/cleaner/shell";
import { cn } from "@/lib/utils";

import { api } from "../../../convex/_generated/api";

type View = NonNullable<FunctionReturnType<typeof api.prospectorPublic.page>>;
type Open = Extract<View, { state: "open"; mode: string }>;
type Manage = NonNullable<FunctionReturnType<typeof api.prospectorPublic.manage>>;

const control =
  "block w-full min-h-12 rounded-xl border border-border bg-card px-3.5 py-2.5 text-base text-strong placeholder:text-muted-foreground/70 focus-visible:border-brand-500/60 focus-visible:outline-2 focus-visible:outline-brand-500/30 disabled:opacity-60";
const primary =
  "min-h-12 w-full rounded-xl bg-brand-500 px-4 text-base font-semibold text-white shadow-[0_10px_28px_-14px_var(--color-brand-500)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-500 disabled:opacity-60";
const quiet = "min-h-11 rounded-xl border border-border bg-card px-4 text-sm font-semibold text-strong focus-visible:outline-2 focus-visible:outline-brand-500 disabled:opacity-60";

export function Shell({ company, children }: { company: string | null; children: React.ReactNode }) {
  return (
    <main className="min-h-dvh bg-muted/50">
      <div className="h-36 bg-[radial-gradient(140%_120%_at_10%_0%,color-mix(in_oklab,var(--color-brand-500)_28%,transparent),transparent_70%)]" aria-hidden />
      <div className="mx-auto -mt-28 grid w-full max-w-xl gap-4 px-4 pb-16">
        <header className="px-1">
          <p className="truncate text-sm font-semibold text-strong">{company ?? "\u00a0"}</p>
        </header>
        {children}
      </div>
    </main>
  );
}

export function Card({ children, className, tone }: { children: React.ReactNode; className?: string; tone?: "good" | "warn" | "plain" }) {
  return <section className={cn("rounded-3xl border bg-card p-5 shadow-[0_24px_60px_-32px_rgba(27,14,69,0.35)] sm:p-6", tone === "good" ? "border-success/40" : tone === "warn" ? "border-warning/40" : "border-border", className)}>{children}</section>;
}

function Field({ id, label, optional, children }: { id: string; label: string; optional?: boolean; children: React.ReactNode }) {
  return (
    <div className="grid gap-1.5">
      <label htmlFor={id} className="text-sm font-medium text-strong">
        {label}
        {optional ? <span className="font-normal text-muted-foreground"> (optional)</span> : null}
      </label>
      {children}
    </div>
  );
}

const dayWords = (at: number, tz: string) => new Intl.DateTimeFormat("en-US", { timeZone: tz, weekday: "long", month: "long", day: "numeric" }).format(new Date(at));
const timeWords = (at: number, tz: string) => new Intl.DateTimeFormat("en-US", { timeZone: tz, hour: "numeric", minute: "2-digit" }).format(new Date(at));
const dayKey = (at: number, tz: string) => new Intl.DateTimeFormat("en-CA", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(at));
const zoneWords = (tz: string) => new Intl.DateTimeFormat("en-US", { timeZone: tz, timeZoneName: "short" }).formatToParts(new Date()).find((p) => p.type === "timeZoneName")?.value ?? tz;

/** Open times grouped by the company's own calendar day, in its time zone. */
export function groupSlots(slots: readonly number[], tz: string): { key: string; label: string; times: number[] }[] {
  const groups = new Map<string, { key: string; label: string; times: number[] }>();
  for (const at of [...slots].sort((a, b) => a - b)) {
    const key = dayKey(at, tz);
    const group = groups.get(key) ?? { key, label: dayWords(at, tz), times: [] };
    group.times.push(at);
    groups.set(key, group);
  }
  return [...groups.values()];
}

/** A calendar file made in the browser: nothing is fetched, and no personal detail goes in a link. */
export function calendarFile(input: { company: string; business: string; site?: string; startsAt: number; endsAt: number }): string {
  const stamp = (at: number) => new Date(at).toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");
  const text = (s: string) => s.replace(/\\/g, "\\\\").replace(/[,;]/g, (c) => `\\${c}`).replace(/\r?\n/g, "\\n");
  return [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//Selestial//Walkthrough//EN",
    "BEGIN:VEVENT",
    `UID:${input.startsAt}-${Math.abs(hash(input.company + input.business))}@selestial`,
    `DTSTAMP:${stamp(Date.now())}`,
    `DTSTART:${stamp(input.startsAt)}`,
    `DTEND:${stamp(input.endsAt)}`,
    `SUMMARY:${text(`Cleaning walkthrough with ${input.company}`)}`,
    ...(input.site ? [`LOCATION:${text(input.site)}`] : []),
    `DESCRIPTION:${text(`Walkthrough of ${input.business} with ${input.company}.`)}`,
    "END:VEVENT",
    "END:VCALENDAR",
  ].join("\r\n");
}
function hash(s: string) {
  let h = 0;
  for (let i = 0; i < s.length; i++) h = (Math.imul(31, h) + s.charCodeAt(i)) | 0;
  return h;
}

function CalendarButton(props: { company: string; business: string; site?: string; startsAt: number; endsAt: number }) {
  return (
    <button
      type="button"
      className={quiet}
      onClick={() => {
        const url = URL.createObjectURL(new Blob([calendarFile(props)], { type: "text/calendar" }));
        const a = document.createElement("a");
        a.href = url;
        a.download = "walkthrough.ics";
        a.click();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
      }}
    >
      Add to calendar
    </button>
  );
}

const shortDay = (at: number, tz: string) => new Intl.DateTimeFormat("en-US", { timeZone: tz, weekday: "short", month: "short", day: "numeric" }).format(new Date(at));

/** A day first, then that day's open times: a short list on a phone, however many days are open. */
function SlotPicker({ slots, tz, value, onChange, label }: { slots: readonly number[]; tz: string; value: number | null; onChange: (at: number) => void; label: string }) {
  const groups = useMemo(() => groupSlots(slots, tz), [slots, tz]);
  const [picked, setPicked] = useState<string | null>(null);
  const chosenDay = value !== null ? dayKey(value, tz) : null;
  const day = groups.find((g) => g.key === (picked ?? chosenDay)) ?? groups[0];
  if (!day) return null;
  return (
    <fieldset className="grid gap-3">
      <legend className="text-sm font-medium text-strong">
        {label} <span className="font-normal text-muted-foreground">({zoneWords(tz)})</span>
      </legend>
      <div className="-mx-1 flex gap-2 overflow-x-auto px-1 pb-1" role="group" aria-label="Day">
        {groups.map((group) => (
          <button
            key={group.key}
            type="button"
            aria-pressed={group.key === day.key}
            onClick={() => setPicked(group.key)}
            className={cn("min-h-11 shrink-0 rounded-xl border px-3.5 text-sm font-semibold focus-visible:outline-2 focus-visible:outline-brand-500", group.key === day.key ? "border-brand-500 bg-brand-500/10 text-strong" : "border-border bg-card text-strong")}
          >
            {shortDay(group.times[0]!, tz)}
          </button>
        ))}
      </div>
      <p className="text-xs font-semibold text-muted-foreground">{day.label}</p>
      <div className="grid grid-cols-3 gap-2 sm:grid-cols-4" role="group" aria-label={`Times on ${day.label}`}>
        {day.times.map((at) => (
          <button
            key={at}
            type="button"
            aria-pressed={value === at}
            onClick={() => onChange(at)}
            className={cn("min-h-11 rounded-xl border px-2 text-sm font-semibold focus-visible:outline-2 focus-visible:outline-brand-500", value === at ? "border-brand-500 bg-brand-500 text-white" : "border-border bg-card text-strong")}
          >
            {timeWords(at, tz)}
          </button>
        ))}
      </div>
    </fieldset>
  );
}

type FormState = { name: string; email: string; phone: string; title: string; business: string; line1: string; city: string; state: string; postalCode: string; buildingType: string; size: string; frequency: string; notes: string; website: string; sameAsRecipient: boolean };
const EMPTY: FormState = { name: "", email: "", phone: "", title: "", business: "", line1: "", city: "", state: "", postalCode: "", buildingType: "", size: "", frequency: "", notes: "", website: "", sameAsRecipient: true };

type Done = { manage: string | null; startsAt: number | null; purpose: "walkthrough" | "quote"; business: string; site: string };

function RequestForm({ token, view, purpose, onDone }: { token: string; view: Open; purpose: "walkthrough" | "quote"; onDone: (done: Done) => void }) {
  const submit = useMutation(api.prospectorPublic.submit);
  const id = useId();
  const [form, setForm] = useState<FormState>(EMPTY);
  const [slot, setSlot] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  // One key per page load: a double click or a retry after a dropped connection is the same request.
  const [clientKey] = useState(() => (typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : `${Date.now()}-${Math.random()}`));
  const tz = view.company.timezone;
  const booking = purpose === "walkthrough" && view.mode === "book";
  const set = (key: keyof FormState) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) => setForm((f) => ({ ...f, [key]: e.target.value }));

  async function send(e: React.FormEvent) {
    e.preventDefault();
    if (booking && slot === null) return setProblem("Choose a time, or scroll down and ask for a different time in the notes.");
    setBusy(true);
    setProblem(null);
    try {
      const result = await submit({
        token,
        clientKey,
        purpose,
        contact: { name: form.name, email: form.email, ...(form.phone ? { phone: form.phone } : {}), ...(form.title ? { title: form.title } : {}) },
        business: { name: form.business, line1: form.line1, city: form.city, state: form.state, postalCode: form.postalCode, buildingType: form.buildingType, size: form.size, frequency: form.frequency, ...(form.notes ? { notes: form.notes } : {}) },
        ...(booking && slot !== null ? { startsAt: slot } : {}),
        sameAsRecipient: form.sameAsRecipient,
        ...(form.website ? { website: form.website } : {}),
      });
      if (!result.ok) {
        if ("taken" in result && result.taken) setSlot(null);
        setProblem(result.words);
        return;
      }
      onDone({ manage: result.manage, startsAt: result.startsAt, purpose, business: form.business, site: `${form.line1}, ${form.city}, ${form.state} ${form.postalCode}` });
    } catch (error) {
      setProblem(problemWords(error));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card>
      <form onSubmit={send} className="grid gap-4" noValidate>
        {booking ? <SlotPicker slots={view.slots} tz={tz} value={slot} onChange={setSlot} label="Choose a time" /> : null}
        <div className="grid gap-3 sm:grid-cols-2">
          <Field id={`${id}-name`} label="Your name">
            <input id={`${id}-name`} className={control} autoComplete="name" value={form.name} onChange={set("name")} required />
          </Field>
          <Field id={`${id}-title`} label="Your role" optional>
            <input id={`${id}-title`} className={control} autoComplete="organization-title" value={form.title} onChange={set("title")} />
          </Field>
          <Field id={`${id}-email`} label="Work email">
            <input id={`${id}-email`} type="email" className={control} autoComplete="email" value={form.email} onChange={set("email")} required />
          </Field>
          <Field id={`${id}-phone`} label="Phone" optional>
            <input id={`${id}-phone`} type="tel" className={control} autoComplete="tel" value={form.phone} onChange={set("phone")} />
          </Field>
        </div>
        <Field id={`${id}-business`} label="Business name">
          <input id={`${id}-business`} className={control} autoComplete="organization" value={form.business} onChange={set("business")} required />
        </Field>
        <Field id={`${id}-line1`} label="Site address">
          <input id={`${id}-line1`} className={control} autoComplete="address-line1" value={form.line1} onChange={set("line1")} required />
        </Field>
        <div className="grid grid-cols-[1fr_5rem_7rem] gap-2">
          <Field id={`${id}-city`} label="City">
            <input id={`${id}-city`} className={control} autoComplete="address-level2" value={form.city} onChange={set("city")} required />
          </Field>
          <Field id={`${id}-state`} label="State">
            <input id={`${id}-state`} className={control} autoComplete="address-level1" maxLength={2} value={form.state} onChange={set("state")} required />
          </Field>
          <Field id={`${id}-zip`} label="ZIP">
            <input id={`${id}-zip`} className={control} autoComplete="postal-code" inputMode="numeric" value={form.postalCode} onChange={set("postalCode")} required />
          </Field>
        </div>
        <div className="grid gap-3 sm:grid-cols-3">
          <Field id={`${id}-type`} label="Building type">
            <select id={`${id}-type`} className={control} value={form.buildingType} onChange={set("buildingType")} required>
              <option value="">Choose</option>
              {view.options.buildingTypes.map((o) => (
                <option key={o}>{o}</option>
              ))}
            </select>
          </Field>
          <Field id={`${id}-size`} label="Approximate size">
            <select id={`${id}-size`} className={control} value={form.size} onChange={set("size")} required>
              <option value="">Choose</option>
              {view.options.sizes.map((o) => (
                <option key={o}>{o}</option>
              ))}
            </select>
          </Field>
          <Field id={`${id}-freq`} label="How often">
            <select id={`${id}-freq`} className={control} value={form.frequency} onChange={set("frequency")} required>
              <option value="">Choose</option>
              {view.options.frequencies.map((o) => (
                <option key={o}>{o}</option>
              ))}
            </select>
          </Field>
        </div>
        <Field id={`${id}-notes`} label={purpose === "walkthrough" && !booking ? "Times that suit you, and anything we should know" : "Anything we should know"} optional>
          <textarea id={`${id}-notes`} className={cn(control, "min-h-24")} value={form.notes} onChange={set("notes")} maxLength={1000} />
        </Field>
        {/* Hidden from people; a bot that fills in every field is refused. */}
        <div aria-hidden className="absolute -left-[9999px] h-0 overflow-hidden">
          <label htmlFor={`${id}-website`}>Website</label>
          <input id={`${id}-website`} tabIndex={-1} autoComplete="off" value={form.website} onChange={set("website")} />
        </div>
        <label className="flex items-start gap-2 text-sm text-foreground">
          <input type="checkbox" className="mt-1 size-4" checked={form.sameAsRecipient} onChange={(e) => setForm((f) => ({ ...f, sameAsRecipient: e.target.checked }))} />
          The email with this link was sent to me.
        </label>
        {problem ? (
          <p role="alert" className="rounded-xl border border-warning/40 bg-warning/8 px-3.5 py-2.5 text-sm text-strong">
            {problem}
          </p>
        ) : null}
        <button type="submit" className={primary} disabled={busy || view.preview}>
          {busy ? "Sending…" : purpose === "quote" ? "Ask for a quote" : booking ? "Book the walkthrough" : "Ask for a walkthrough"}
        </button>
        {view.preview ? <p className="text-center text-sm text-muted-foreground">This is a preview. The button works for the person you email.</p> : null}
        <p className="text-center text-xs text-muted-foreground">
          {view.company.name} uses these details only to answer this request. They aren&apos;t shared.
        </p>
      </form>
    </Card>
  );
}

function Received({ done, view }: { done: Done; view: Open }) {
  const tz = view.company.timezone;
  const minutes = view.durationMinutes ?? 45;
  return (
    <Card tone="good">
      <p className="text-lg font-semibold text-strong" role="status">
        {done.startsAt !== null ? "Your walkthrough request is in" : done.purpose === "quote" ? "Your quote request is in" : "Your walkthrough request is in"}
      </p>
      <p className="mt-1 text-sm leading-relaxed text-muted-foreground">
        {done.startsAt !== null
          ? `We're holding ${dayWords(done.startsAt, tz)} at ${timeWords(done.startsAt, tz)} for ${done.business}. It's confirmed once it's on ${view.company.name}'s calendar, usually within a few minutes: the link below shows when.`
          : done.purpose === "quote"
            ? `${view.company.name} will reply by email about ${done.business}.`
            : `${view.company.name} will reply by email with times for ${done.business}.`}
      </p>
      <div className="mt-4 flex flex-wrap gap-2">
        {done.startsAt !== null ? <CalendarButton company={view.company.name} business={done.business} site={done.site} startsAt={done.startsAt} endsAt={done.startsAt + minutes * 60_000} /> : null}
        {done.manage ? (
          <a className={cn(quiet, "inline-flex items-center")} href={done.manage} rel="noreferrer">
            {done.startsAt !== null ? "Change or cancel" : "See your request"}
          </a>
        ) : null}
      </div>
      {done.manage ? <p className="mt-3 text-xs text-muted-foreground">Keep this page&apos;s address, or bookmark the link above: it&apos;s how you change or cancel.</p> : null}
    </Card>
  );
}

export function VisitPage({ token }: { token: string }) {
  const view = useQuery(api.prospectorPublic.page, { token });
  const opened = useMutation(api.prospectorPublic.opened);
  const counted = useRef(false);
  const [purpose, setPurpose] = useState<"walkthrough" | "quote" | null>(null);
  const [done, setDone] = useState<Done | null>(null);

  // Counted after the page renders in a browser, never on a link preview or prefetch (those don't run scripts).
  useEffect(() => {
    if (counted.current || !view || view.state !== "open" || view.preview) return;
    counted.current = true;
    void opened({ token }).catch(() => { /* An "opened" mark for the company; nothing for the visitor to do. */ });
  }, [view, opened, token]);

  if (view === undefined) {
    return (
      <Shell company={null}>
        <div aria-busy="true" aria-label="Loading" className="grid gap-3">
          <div className="h-40 animate-pulse rounded-3xl bg-muted motion-reduce:animate-none" />
          <div className="h-72 animate-pulse rounded-3xl bg-muted motion-reduce:animate-none" />
        </div>
      </Shell>
    );
  }
  if (view === null) {
    return (
      <Shell company={null}>
        <Card>
          <h1 className="text-lg font-semibold text-strong">This link doesn&apos;t open a page</h1>
          <p className="mt-1 text-sm text-muted-foreground">It may be incomplete. Check the link in the email, or reply to the email you received.</p>
        </Card>
      </Shell>
    );
  }
  if (view.state !== "open" || !("mode" in view)) {
    return (
      <Shell company={view.company.name}>
        <Card tone="warn">
          <h1 className="text-lg font-semibold text-strong">This link has expired</h1>
          <p className="mt-1 text-sm text-muted-foreground">Reply to the email from {view.company.name} and they&apos;ll help directly.</p>
        </Card>
      </Shell>
    );
  }
  const open = view as Open;
  const chosen = purpose ?? (open.mode === "quote" ? "quote" : "walkthrough");
  const minutes = open.durationMinutes;
  return (
    <Shell company={open.company.name}>
      {open.preview ? (
        <p className="rounded-xl border border-brand-500/30 bg-brand-500/8 px-3.5 py-2.5 text-sm text-strong">Preview: this is what the business sees. Nothing you do here is saved or sent.</p>
      ) : null}
      <div className="px-1">
        <h1 className="font-heading text-2xl tracking-tight text-strong">
          {chosen === "quote" ? `Ask ${open.company.name} for a cleaning quote` : open.mode === "book" ? `Book a walkthrough with ${open.company.name}` : `Ask ${open.company.name} for a walkthrough`}
        </h1>
        <p className="mt-1 text-sm text-muted-foreground">
          {chosen === "quote"
            ? "Tell us about the site and how often you need cleaning. We'll reply with a quote or a few questions."
            : open.mode === "book"
              ? `A ${minutes ?? 45}-minute visit to see the site and talk through what you need. No cost, no commitment.`
              : "No times are open online right now. Tell us what suits you and we'll reply with times."}
        </p>
        {open.company.services.length ? <p className="mt-2 text-xs text-muted-foreground">Services: {open.company.services.join(", ")}</p> : null}
      </div>
      {done ? (
        <Received done={done} view={open} />
      ) : (
        <>
          {open.alsoQuote ? (
            <div className="flex gap-2 px-1" role="group" aria-label="What would you like?">
              <button type="button" className={cn(quiet, chosen === "walkthrough" && "border-brand-500")} aria-pressed={chosen === "walkthrough"} onClick={() => setPurpose("walkthrough")}>
                Walkthrough
              </button>
              <button type="button" className={cn(quiet, chosen === "quote" && "border-brand-500")} aria-pressed={chosen === "quote"} onClick={() => setPurpose("quote")}>
                Quote
              </button>
            </div>
          ) : null}
          <RequestForm key={chosen} token={token} view={open} purpose={chosen} onDone={setDone} />
        </>
      )}
      <p className="px-2 text-center text-xs text-muted-foreground">Not interested? Reply to the email and say so, or use the unsubscribe line in it.</p>
    </Shell>
  );
}

export function ManagePage({ token }: { token: string }) {
  const view = useQuery(api.prospectorPublic.manage, { token });
  const cancel = useMutation(api.prospectorPublic.cancel);
  const reschedule = useMutation(api.prospectorPublic.reschedule);
  const [moving, setMoving] = useState(false);
  const [slot, setSlot] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [sure, setSure] = useState(false);

  if (view === undefined) {
    return (
      <Shell company={null}>
        <div aria-busy="true" aria-label="Loading" className="h-48 animate-pulse rounded-3xl bg-muted motion-reduce:animate-none" />
      </Shell>
    );
  }
  if (view === null) {
    return (
      <Shell company={null}>
        <Card>
          <h1 className="text-lg font-semibold text-strong">This link doesn&apos;t open a request</h1>
          <p className="mt-1 text-sm text-muted-foreground">Check the link you saved, or reply to the company&apos;s email.</p>
        </Card>
      </Shell>
    );
  }
  const v: Manage = view;
  const tz = v.company.timezone;
  async function run(work: () => Promise<unknown>) {
    setBusy(true);
    setProblem(null);
    try {
      await work();
      setMoving(false);
      setSure(false);
      setSlot(null);
    } catch (error) {
      setProblem(problemWords(error));
    } finally {
      setBusy(false);
    }
  }
  const heading =
    v.state === "cancelled"
      ? "Cancelled"
      : v.purpose === "quote"
        ? "Your quote request"
        : v.confirmed && v.startsAt !== null
          ? "Your walkthrough is booked"
          : v.startsAt !== null
            ? "Your walkthrough request is in"
            : "Your walkthrough request";
  return (
    <Shell company={v.company.name}>
      <Card tone={v.state === "cancelled" ? "warn" : v.confirmed ? "good" : "plain"}>
        <h1 className="text-lg font-semibold text-strong" role="status">
          {heading}
        </h1>
        <dl className="mt-3 grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-sm">
          <dt className="text-muted-foreground">Business</dt>
          <dd className="text-strong">{v.business}</dd>
          <dt className="text-muted-foreground">Site</dt>
          <dd className="text-strong">{v.site}</dd>
          {v.startsAt !== null ? (
            <>
              <dt className="text-muted-foreground">When</dt>
              <dd className="text-strong">
                {dayWords(v.startsAt, tz)}, {timeWords(v.startsAt, tz)} ({zoneWords(tz)})
              </dd>
            </>
          ) : null}
        </dl>
        {v.state !== "cancelled" && !v.confirmed ? <p className="mt-3 text-sm text-muted-foreground">{v.company.name} has it. This page shows when it&apos;s confirmed.</p> : null}
        {v.state === "cancelled" ? <p className="mt-3 text-sm text-muted-foreground">Nothing more is booked. Reply to the email if you&apos;d like a new time.</p> : null}
        {v.state !== "cancelled" && v.startsAt !== null && v.endsAt !== null ? (
          <div className="mt-4 flex flex-wrap gap-2">
            <CalendarButton company={v.company.name} business={v.business} site={v.site} startsAt={v.startsAt} endsAt={v.endsAt} />
          </div>
        ) : null}
      </Card>

      {v.canChange ? (
        <Card>
          {moving ? (
            <div className="grid gap-4">
              {v.slots.length ? <SlotPicker slots={v.slots} tz={tz} value={slot} onChange={setSlot} label="Choose a new time" /> : <p className="text-sm text-muted-foreground">No other times are open online. Reply to the email and {v.company.name} will find one.</p>}
              <div className="flex flex-wrap gap-2">
                <button type="button" className={cn(primary, "w-auto")} disabled={busy || slot === null} onClick={() => slot !== null && run(() => reschedule({ token, startsAt: slot }))}>
                  {busy ? "Saving…" : "Move it"}
                </button>
                <button type="button" className={quiet} onClick={() => setMoving(false)}>
                  Keep the current time
                </button>
              </div>
            </div>
          ) : sure ? (
            <div className="grid gap-3">
              <p className="text-sm text-strong">Cancel the walkthrough? {v.company.name} is told right away.</p>
              <div className="flex flex-wrap gap-2">
                <button type="button" className={cn(primary, "w-auto bg-destructive")} disabled={busy} onClick={() => run(() => cancel({ token }))}>
                  {busy ? "Cancelling…" : "Cancel the walkthrough"}
                </button>
                <button type="button" className={quiet} onClick={() => setSure(false)}>
                  Keep it
                </button>
              </div>
            </div>
          ) : (
            <div className="flex flex-wrap gap-2">
              <button type="button" className={quiet} onClick={() => setMoving(true)}>
                Change the time
              </button>
              <button type="button" className={quiet} onClick={() => setSure(true)}>
                Cancel
              </button>
            </div>
          )}
          {problem ? (
            <p role="alert" className="mt-3 rounded-xl border border-warning/40 bg-warning/8 px-3.5 py-2.5 text-sm text-strong">
              {problem}
            </p>
          ) : null}
        </Card>
      ) : v.state !== "cancelled" && v.startsAt !== null ? (
        <p className="px-2 text-sm text-muted-foreground">To change it within the hour, reply to the email from {v.company.name}.</p>
      ) : null}
      <p className="px-2 text-center text-xs text-muted-foreground">This page is private to you. Anyone with the link can see it, so share it with care.</p>
    </Shell>
  );
}
