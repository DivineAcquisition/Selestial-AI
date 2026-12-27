"use client";

/**
 * How a call or a visit ended (docs/prospector/06-calls-and-visits.md). Four presses. The one that needs nothing more is
 * saved at once; the others ask only what the next person needs, and say what will happen before it does.
 */
import { useMutation } from "convex/react";
import Link from "next/link";
import { useId, useRef, useState } from "react";

import { useCompany } from "@/components/app/company";
import { Field, FormError, TextArea, TextInput, useRun } from "@/components/app/form";
import { ArrowRight, CalendarIcon, Clock, FileText, Phone, Users, X, type LucideIcon } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/selection";
import { addLocalDays, dayName, localDate, localDayStart, longDay, zonedInstant } from "@/lib/app/format";
import { cn } from "@/lib/utils";

import { api } from "../../../../convex/_generated/api";
import type { Id } from "../../../../convex/_generated/dataModel";
import { wayPaint, wayPress, type Way } from "./look";
import type { Brief } from "./shared";

export type Outcome = "walkthrough" | "call_back" | "no_answer" | "met" | "flyer" | "not_interested";
type Choice = { key: Outcome; icon: LucideIcon; title: string; detail: string };

const first = (name: string) => name.trim().split(/\s+/)[0] ?? name;

function choices(kind: "call" | "visit", brief: Brief, timezone: string): Choice[] {
  const never = "Never contacted again";
  if (kind === "call")
    return [
      { key: "walkthrough", icon: CalendarIcon, title: "Wants a walkthrough", detail: "Goes to Sales" },
      { key: "call_back", icon: Clock, title: "Call back later", detail: "Pick a day" },
      { key: "no_answer", icon: Phone, title: "No answer", detail: brief.tries >= 2 ? "Third try, so it leaves the list" : `Back on the list ${dayName(brief.againAt, timezone)}` },
      { key: "not_interested", icon: X, title: "Not interested", detail: never },
    ];
  return [
    { key: "walkthrough", icon: CalendarIcon, title: "Wants a walkthrough", detail: "Goes to Sales" },
    { key: "met", icon: Users, title: brief.askFor.known ? `Met ${first(brief.askFor.name)}` : "Met someone", detail: "Emails stop, you carry on" },
    { key: "flyer", icon: FileText, title: "Left a flyer", detail: "Nobody to speak with" },
    { key: "not_interested", icon: X, title: "Not for us", detail: never },
  ];
}

/** The next few weekdays, as they are named where the company is. */
function nextDays(now: number, timezone: string): { date: string; label: string }[] {
  const out: { date: string; label: string }[] = [];
  let day = localDayStart(now, timezone);
  while (out.length < 5) {
    day = addLocalDays(day, 1, timezone);
    const name = new Intl.DateTimeFormat("en-US", { timeZone: timezone, weekday: "short" }).format(new Date(day));
    if (name !== "Sat" && name !== "Sun") out.push({ date: localDate(day, timezone), label: longDay(day, timezone).replace(/,? \d{4}$/, "") });
  }
  return out;
}

export function HowItWent({ kind, brief, noticed, now, onDone }: { kind: "call" | "visit"; brief: Brief; noticed: string[]; now: number; /** Told when it is saved, with the opportunity Sales now has. */ onDone: (outcome: Outcome, opportunityId: string | null) => void }) {
  const { companyId, timezone, role } = useCompany();
  const record = useMutation(api.prospectorTouches.record);
  const { busy, error, run, setError } = useRun();
  const [open, setOpen] = useState<Outcome | null>(null);
  const [note, setNote] = useState("");
  const [person, setPerson] = useState({ name: brief.askFor.known ? brief.askFor.name : "", email: brief.email ?? "", when: "" });
  const [emailOk, setEmailOk] = useState(false);
  const days = nextDays(now, timezone);
  const [day, setDay] = useState(days[0]?.date ?? "");
  const [time, setTime] = useState("10:00");
  const panel = useRef<HTMLFormElement>(null);
  const heading = useId();
  const way: Way = kind;
  const list = choices(kind, brief, timezone);
  const may = role === "owner" || role === "manager";

  const save = (outcome: Outcome) =>
    run(async () => {
      const at = outcome === "call_back" ? zonedInstant(day, time, timezone) : null;
      const saved = await record({
        companyId,
        organizationId: brief.id as Id<"prospectorOrganizations">,
        kind,
        outcome,
        ...(note.trim() ? { note } : {}),
        ...(outcome === "call_back" && at !== null ? { callBackAt: at } : {}),
        ...(noticed.length ? { noticed } : {}),
        ...(outcome === "walkthrough" ? { person: { ...person, emailOk: emailOk && person.email.trim() !== "" } } : {}),
      });
      onDone(outcome, saved?.opportunityId ?? null);
    });
  const press = (outcome: Outcome) => {
    setError(null);
    if (outcome === "no_answer") return void save(outcome);
    setOpen((current) => (current === outcome ? null : outcome));
    requestAnimationFrame(() => panel.current?.scrollIntoView({ block: "nearest", behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" }));
  };

  return (
    <section aria-labelledby={heading} className="grid min-w-0 gap-3">
      <h2 id={heading} className="font-heading type-section text-strong">
        {kind === "call" ? "How did it go?" : "What happened?"}
      </h2>
      {may ? null : <p className="text-sm text-muted-foreground">An Owner or manager saves how it went, because it can pass a business to Sales or take it off every list.</p>}
      <div className="grid grid-cols-1 gap-2 @lg/main:grid-cols-2 @4xl/main:grid-cols-4">
        {list.map(({ key, icon: Icon, title, detail }) => {
          const lead = key === "walkthrough";
          return (
            <button
              key={key}
              type="button"
              disabled={busy || !may}
              aria-expanded={key === "no_answer" ? undefined : open === key}
              onClick={() => press(key)}
              style={lead ? wayPaint(way) : undefined}
              className={cn(
                "flex min-h-14 min-w-0 items-center gap-3 rounded-2xl px-4 py-2.5 text-left transition-[border-color,box-shadow,transform] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-500 disabled:opacity-60 motion-reduce:transition-none",
                lead ? "text-white shadow-(--elevation-sm)" : "border bg-card hover:border-brand-500/45",
                open === key ? (lead ? "ring-2 ring-brand-500 ring-offset-2 ring-offset-background" : "border-brand-500") : lead ? "" : "border-border",
              )}
            >
              <Icon className={cn("size-5 shrink-0", lead ? "text-white" : "text-brand-300")} aria-hidden />
              <span className="min-w-0">
                <span className={cn("block text-base leading-tight font-semibold tracking-[-0.015em]", lead ? "text-white" : "text-strong")}>{title}</span>
                <span className={cn("block text-sm leading-snug", lead ? "text-white/90" : "text-muted-foreground")}>{detail}</span>
              </span>
            </button>
          );
        })}
      </div>
      {open === null ? <FormError message={error} /> : null}
      {open !== null ? (
        <form
          ref={panel}
          className="grid min-w-0 scroll-mb-6 gap-4 rounded-[1.35rem] border border-border bg-card p-4 sm:p-5"
          onSubmit={(event) => {
            event.preventDefault();
            void save(open);
          }}
        >
          {open === "walkthrough" ? (
            <>
              <div className="grid gap-4 @2xl/main:grid-cols-2">
                <Field label="Who asked?">
                  <TextInput value={person.name} maxLength={120} onChange={(e) => setPerson({ ...person, name: e.target.value })} placeholder="Their name" autoComplete="off" />
                </Field>
                <Field label="When suits them?">
                  <TextInput value={person.when} maxLength={200} onChange={(e) => setPerson({ ...person, when: e.target.value })} placeholder="Thursday morning" autoComplete="off" />
                </Field>
              </div>
              <Field label="Their email" hint="Leave it empty if they didn't give one. Sales can call them.">
                <TextInput type="email" inputMode="email" value={person.email} maxLength={200} onChange={(e) => setPerson({ ...person, email: e.target.value })} placeholder="name@business.com" autoComplete="off" />
              </Field>
              {person.email.trim() ? (
                <label className="flex items-start gap-2.5 text-sm text-foreground">
                  <Checkbox checked={emailOk} onCheckedChange={setEmailOk} aria-label="They said you can email them" />
                  <span>They said you can email them. Without this, Sales asks before writing.</span>
                </label>
              ) : null}
            </>
          ) : null}
          {open === "call_back" ? (
            <div className="grid gap-4">
              <div role="group" aria-label="Day" className="flex flex-wrap gap-2">
                {days.map((row) => (
                  <button key={row.date} type="button" aria-pressed={day === row.date} onClick={() => setDay(row.date)} className={cn("min-h-11 rounded-full border px-4 text-sm font-medium focus-visible:outline-2 focus-visible:outline-brand-500", day === row.date ? "border-brand-500 bg-brand-soft text-brand-300" : "border-border text-foreground hover:bg-muted/40")}>
                    {row.label}
                  </button>
                ))}
              </div>
              <div className="grid gap-4 @md/main:grid-cols-2">
                <Field label="Day">
                  <TextInput type="date" value={day} min={localDate(now, timezone)} onChange={(e) => setDay(e.target.value)} required />
                </Field>
                <Field label="Time">
                  <TextInput type="time" value={time} onChange={(e) => setTime(e.target.value)} required />
                </Field>
              </div>
            </div>
          ) : null}
          {open === "not_interested" ? <p className="text-sm text-foreground">{brief.name} goes on your do-not-contact list. Prospector never lists it again, for an email, a call or a visit.</p> : null}
          <Field label={open === "walkthrough" ? "What did they say?" : "Note"} hint={open === "walkthrough" ? "Sales reads this first." : undefined}>
            <TextArea rows={2} value={note} maxLength={1000} onChange={(e) => setNote(e.target.value)} placeholder={open === "flyer" ? "The front desk took it" : open === "not_interested" ? "Happy with who they have" : "Two floors, carpet, evenings only"} />
          </Field>
          <FormError message={error} />
          <div className="flex flex-wrap gap-2">
            <Button type="submit" size="lg" variant={open === "not_interested" ? "destructive" : "primary"} loading={busy}>
              {open === "walkthrough" ? "Send to Sales" : open === "call_back" ? "Save the day" : open === "not_interested" ? "Never contact them" : "Save"}
            </Button>
            <Button type="button" size="lg" variant="ghost" onClick={() => setOpen(null)}>
              Cancel
            </Button>
          </div>
        </form>
      ) : null}
    </section>
  );
}

/** After a walkthrough: where it went, the time to pick there, and the next one on the list. */
export function WithSales({ name, opportunityId, next, way }: { name: string; opportunityId: string | null; next: { href: string; label: string }; way: Way }) {
  return (
    <section role="status" className="grid justify-items-start gap-4 rounded-[1.75rem] border border-border bg-card p-6 sm:p-8">
      <div>
        <h2 className="font-heading text-3xl leading-tight font-semibold tracking-[-0.04em] text-strong">{name} is with Sales.</h2>
        <p className="mt-2 text-base text-muted-foreground">Everything you wrote went with it. Prospector stops here.</p>
      </div>
      <div className="flex flex-wrap gap-2">
        {opportunityId ? (
          <Button size="xl" variant="outline" render={<Link href={`/app/agents/sales/pipeline?open=${opportunityId}`} />}>
            <CalendarIcon className="size-5" aria-hidden /> Pick the time
          </Button>
        ) : null}
        <Link href={next.href} className={wayPress} style={wayPaint(way)}>
          {next.label} <ArrowRight className="size-5" aria-hidden />
        </Link>
      </div>
    </section>
  );
}
