"use client";

/**
 * The phone call, guided: only what the application left open, then one or two situations from the work, then the caller's
 * decision. Notes are saved as they are typed and can be picked up later or by someone else; an old copy never writes
 * over a newer one. The caller says how a situation went. It has no points and changes no result.
 */
import { useMutation, useQuery } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";

import { useCompany } from "@/components/app/company";
import { Field, FormError, TextArea, TextInput, useRun } from "@/components/app/form";
import { RoundPress, TRACE, Who, WHITE, FOCUS } from "@/components/app/agreements/look";
import { formatPhone } from "@/components/app/texting/context";
import { useNow } from "@/components/app/use-now";
import { FieldInput, type Answer } from "@/components/applicant/form/fields";
import { CalendarIcon, Check, Hourglass, MessageCircleQuestion, PauseCircleIcon, Phone, Printer, ThumbsUp, Users, X, type LucideIcon } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { Checkbox, SegmentedControl } from "@/components/ui/selection";
import { Skeleton } from "@/components/ui/skeleton";
import { whenLabel } from "@/lib/app/format";
import { callName } from "@/lib/app/recruiter/front";
import { cn } from "@/lib/utils";
import { messageOf } from "@/lib/app/request-error";

import { api } from "../../../../../convex/_generated/api";
import type { Id } from "../../../../../convex/_generated/dataModel";
import { answerWords, type Field as FormField } from "../../../../../convex/lib/recruiter/form";
import { EMPTY_HOLD, holdArgs, HoldInputs, type HoldFields } from "./hold";

type Call = FunctionReturnType<typeof api.phoneScreens.forApplication>;
type Draft = NonNullable<Call["draft"]>;
type Item = NonNullable<Call["guide"]>["items"][number];
type Reading = "covers_it" | "partly" | "not_covered" | "not_asked";
type Notes = { answers: Record<string, { value?: Answer; note?: string }>; scenarios: { key: string; question: string; answer: string; actions: string[]; reading: Reading }[]; summary: string };
type Outcome = "interview" | "offer" | "hold" | "waitlist" | "ask" | "undecided";

const READINGS: { id: Reading; label: string }[] = [{ id: "covers_it", label: "Covers it" }, { id: "partly", label: "Partly" }, { id: "not_covered", label: "Doesn't cover it" }, { id: "not_asked", label: "Didn't ask" }];
const OUTCOMES: { id: Outcome; label: string; icon: LucideIcon; means: (who: string) => string }[] = [
  { id: "offer", label: "Offer the role", icon: ThumbsUp, means: (who) => `Nothing goes yet: you hold to send the offer on ${who}’s page.` },
  { id: "interview", label: "Interview", icon: Users, means: (who) => `${who} is asked to pick a time to meet.` },
  { id: "waitlist", label: "Put in line", icon: Hourglass, means: (who) => `${who} keeps a place, and you hear about it on the day you choose.` },
  { id: "hold", label: "Hold until a day", icon: PauseCircleIcon, means: (who) => `Nothing is sent to ${who} until then.` },
  { id: "ask", label: "Ask for the rest", icon: MessageCircleQuestion, means: (who) => `${who} gets one email about whatever is still open, with their own link to answer.` },
  { id: "undecided", label: "Decide later", icon: CalendarIcon, means: () => "The answers are kept. Nothing else happens." },
];

const DISPLAY = "text-[1.15rem] leading-snug font-semibold tracking-[-0.03em] text-strong @2xl/main:text-xl";

export function GuidedCall({ applicationId, timezone, onClose }: { applicationId: Id<"applications">; timezone: string; onClose: () => void }) {
  const { companyId } = useCompany();
  const call = useQuery(api.phoneScreens.forApplication, { companyId, applicationId });
  const start = useMutation(api.phoneScreens.start);
  const { busy, error, run } = useRun();
  const now = useNow();
  if (!call) return <Skeleton className="h-96 rounded-3xl" />;
  const who = callName(call.name);
  const earlier = call.earlier.length ? <Earlier call={call} now={now} timezone={timezone} /> : null;
  return (
    <div className="grid gap-5" data-testid="guided-call">
      {call.draft ? (
        <Notes key={call.draft.screenId} call={call} draft={call.draft} now={now} timezone={timezone} onClose={onClose} />
      ) : (
        <>
          <CallHeader call={call} onClose={onClose} />
          <section className={cn("grid justify-items-start gap-4 rounded-3xl p-6 @2xl/main:p-8", WHITE)}>
            {call.active && call.guide ? (
              <>
                <h1 className="text-2xl leading-tight font-semibold tracking-[-0.04em] text-balance text-strong @2xl/main:text-[2rem]">
                  {call.guide.items.length === 0 ? `${who} answered everything.` : `${call.guide.items.length} ${call.guide.items.length === 1 ? "thing" : "things"} to ask ${who}.`}
                </h1>
                {call.guide.items.length ? (
                  <ul className="grid gap-1.5 text-[0.95rem] text-strong">{call.guide.items.slice(0, 6).map((item) => <li key={item.key} className="flex gap-2.5"><span aria-hidden className="mt-2 size-1.5 shrink-0 rounded-full bg-brand-500" />{item.ask}</li>)}</ul>
                ) : <p className="text-muted-foreground">The call is for getting to know how they work.</p>}
                <p className="text-sm text-muted-foreground">{call.note}</p>
                <Button size="lg" variant="primary" loading={busy} data-testid="open-call" onClick={() => void run(() => start({ companyId, applicationId }))}><Phone aria-hidden /> Start the call</Button>
                <FormError message={error} />
              </>
            ) : <p className="text-muted-foreground">This application isn&apos;t open for a call.</p>}
          </section>
        </>
      )}
      {earlier}
    </div>
  );
}

function CallHeader({ call, onClose, children }: { call: Call; onClose: () => void; children?: React.ReactNode }) {
  return (
    <header className="flex min-w-0 flex-wrap items-center gap-3">
      <RoundPress icon={X} label="Leave the call" onPress={onClose} />
      <Who name={call.name ?? "?"} className="size-12 text-base" />
      <div className="min-w-0 flex-1 basis-32">
        <p className="truncate text-lg leading-tight font-semibold tracking-[-0.03em] text-strong">{call.name ?? "Name not known"}</p>
        {call.phone ? <a href={`tel:${call.phone}`} className="inline-flex min-h-8 items-center text-[0.95rem] font-semibold text-brand-300 tabular-nums underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-brand-500">{formatPhone(call.phone)}</a> : <p className="text-sm text-muted-foreground">No phone number on their application</p>}
      </div>
      {children ? <div className="flex items-center gap-2 text-sm text-muted-foreground">{children}</div> : null}
    </header>
  );
}

function Earlier({ call, now, timezone }: { call: Call; now: number; timezone: string }) {
  return (
    <details className="px-1 text-sm">
      <summary className="cursor-pointer py-2 font-semibold text-strong">Earlier calls · {call.earlier.length}</summary>
      <ul className="mt-2 grid gap-3">
        {call.earlier.map((row) => (
          <li key={row.screenId} className={cn("grid gap-1 rounded-2xl p-4 text-muted-foreground", WHITE)}>
            <p className="font-medium text-strong">{whenLabel(row.completedAt ?? row.savedAt, now, timezone)}, {row.savedBy}: {OUTCOMES.find((entry) => entry.id === row.outcome)?.label ?? "Saved"}</p>
            {row.summary ? <p>{row.summary}</p> : null}
            {row.scenarios.filter((entry) => entry.reading !== "not_asked").map((entry) => <p key={entry.key}>“{entry.question}” {READINGS.find((reading) => reading.id === entry.reading)?.label}.{entry.actions.length ? ` Described: ${entry.actions.join(", ")}.` : ""}{entry.answer ? ` ${entry.answer}` : ""}</p>)}
          </li>
        ))}
      </ul>
    </details>
  );
}

const blank = (call: Call): Notes["scenarios"] => call.scenarios.map((row) => ({ key: row.key, question: row.question, answer: "", actions: [], reading: "not_asked" }));

function Notes({ call, draft, now, timezone, onClose }: { call: Call; draft: Draft; now: number; timezone: string; onClose: () => void }) {
  const { companyId } = useCompany();
  const save = useMutation(api.phoneScreens.save);
  const complete = useMutation(api.phoneScreens.complete);
  const discard = useMutation(api.phoneScreens.discard);
  const { busy, error, run, setError } = useRun();
  // What is asked is fixed when the call opens: an answer recorded meanwhile doesn't make a question vanish mid-sentence.
  const [items] = useState<Item[]>(call.guide?.items ?? []);
  const [notes, setNotes] = useState<Notes>({ answers: draft.answers as Notes["answers"], scenarios: draft.scenarios.length ? (draft.scenarios as Notes["scenarios"]) : blank(call), summary: draft.summary });
  const rev = useRef(draft.rev);
  const [state, setState] = useState<{ kind: "saved" | "saving" | "waiting" | "conflict" | "failed"; words?: string }>({ kind: "saved" });
  const [outcome, setOutcome] = useState<Outcome | "">("");
  const [hold, setHold] = useState<HoldFields>(EMPTY_HOLD);
  const [reason, setReason] = useState("");
  const touched = useRef(false);
  const latest = useRef(notes);
  const queue = useRef<Promise<void>>(Promise.resolve());
  useEffect(() => { latest.current = notes; }, [notes]);

  /** One save at a time, each on the revision the last one returned, always with the newest notes. */
  const flush = () => {
    queue.current = queue.current.then(async () => {
      if (!touched.current) return;
      touched.current = false;
      setState({ kind: "saving" });
      try {
        const done = await save({ companyId, screenId: draft.screenId, rev: rev.current, ...latest.current });
        if (!done.ok) return setState({ kind: "conflict", words: done.why });
        rev.current = done.rev;
        setState(touched.current ? { kind: "waiting" } : { kind: "saved" });
      } catch (caught) {
        touched.current = true;
        setState({ kind: "failed", words: messageOf(caught) });
      }
    });
    return queue.current;
  };
  useEffect(() => {
    if (!touched.current || state.kind === "conflict") return;
    const wait = setTimeout(() => void flush(), 800);
    return () => clearTimeout(wait);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- saves what was typed; `flush` reads the newest through refs
  }, [notes]);
  const change = (next: Partial<Notes>) => {
    touched.current = true;
    setState((current) => (current.kind === "conflict" ? current : { kind: "waiting" }));
    setNotes((current) => ({ ...current, ...next }));
  };
  const answer = (key: string, part: { value?: Answer; note?: string }) => change({ answers: { ...latest.current.answers, [key]: { ...latest.current.answers[key], ...part } } });
  const scenario = (key: string, part: Partial<Notes["scenarios"][number]>) => change({ scenarios: latest.current.scenarios.map((row) => (row.key === key ? { ...row, ...part } : row)) });
  const holds = outcome === "hold" || outcome === "waitlist";
  const answered = items.filter((item) => notes.answers[item.key]?.value !== undefined).length;
  const finish = () =>
    run(async () => {
      if (!outcome) return setError("Choose what happens next.");
      await flush();
      const done = await complete({
        companyId, screenId: draft.screenId, rev: rev.current, ...latest.current, outcome,
        ...(holds ? { reason: hold.reason, ...holdArgs(hold), ...(outcome === "waitlist" ? { scope: hold.scope, mayReconnect: hold.again, ...(hold.area.trim() ? { area: hold.area.trim() } : {}) } : {}) } : reason.trim() ? { reason: reason.trim() } : {}),
      });
      void done;
      onClose();
    });
  const who = callName(call.name);
  const chosen = OUTCOMES.find((entry) => entry.id === outcome) ?? null;
  const questions = notes.scenarios;
  return (
    <div className="grid gap-5" style={{ "--apply-accent": "var(--brand)" } as React.CSSProperties}>
      <CallHeader call={call} onClose={() => void flush().then(onClose)}>
        <span role="status" aria-live="polite" data-testid="call-saved" className={state.kind === "failed" || state.kind === "conflict" ? "font-medium text-destructive-foreground" : undefined}>{state.kind === "saved" ? (draft.savedBy ? `Saved by ${draft.savedBy}, ${whenLabel(draft.savedAt, now, timezone)}` : "Saved as you type") : state.kind === "saving" || state.kind === "waiting" ? "Saving…" : state.kind === "failed" ? `Not saved. ${state.words ?? ""}` : "Not saved"}</span>
        {state.kind === "failed" ? <Button variant="outline" onClick={() => void flush()}>Save again</Button> : null}
        <RoundPress icon={Printer} label="Print it" onPress={() => window.print()} />
      </CallHeader>
      {state.kind === "conflict" ? (
        <div role="alert" className="flex flex-wrap items-center gap-3 rounded-2xl border border-brand-500/25 bg-brand-500/[.06] px-4 py-3 text-sm">
          <p className="min-w-0 flex-1 basis-60 text-strong">{state.words}</p>
          <Button variant="outline" onClick={() => { rev.current = draft.rev; setNotes({ answers: draft.answers as Notes["answers"], scenarios: draft.scenarios.length ? (draft.scenarios as Notes["scenarios"]) : blank(call), summary: draft.summary }); setState({ kind: "saved" }); }}>Load the latest</Button>
        </div>
      ) : null}
      <div className="grid grid-cols-[minmax(0,1fr)] items-start gap-5 @4xl/main:grid-cols-[minmax(0,1fr)_21rem]">
        <div className={cn("rounded-3xl px-4 py-1 @2xl/main:px-7", WHITE)}>
          <p className="border-b border-strong/8 py-4 text-sm leading-relaxed text-muted-foreground">{call.note}</p>
          <section aria-label="Still open" className="divide-y divide-strong/8">
            {items.map((item) => <ItemRow key={item.key} item={item} value={notes.answers[item.key]} onChange={(part) => answer(item.key, part)} />)}
          </section>
          {call.guide?.notes.map((line) => <p key={line} className="border-t border-strong/8 py-3 text-sm text-strong">{line}</p>)}
          <section aria-label="Situations from the work" className="divide-y divide-strong/8 border-t border-strong/8">
            {questions.map((row) => (
              <fieldset key={row.key} className="grid min-w-0 gap-3 py-5" data-testid={`scenario-${row.key}`}>
                <legend className={cn("float-left mb-1 w-full", DISPLAY)}>{row.question}</legend>
                <div className="grid gap-2 @2xl/main:grid-cols-2">
                  {(call.scenarios.find((entry) => entry.key === row.key)?.listenFor ?? row.actions).map((action) => (
                    <label key={action} className="flex min-h-8 items-start gap-2.5 text-[0.95rem] leading-snug text-strong">
                      <Checkbox className="mt-0.5" checked={row.actions.includes(action)} onCheckedChange={(on) => scenario(row.key, { actions: on ? [...row.actions, action] : row.actions.filter((entry) => entry !== action) })} />
                      {action}
                    </label>
                  ))}
                </div>
                <TextArea aria-label="What they said" rows={2} value={row.answer} onChange={(event) => scenario(row.key, { answer: event.target.value })} placeholder="What they said they’d do" maxLength={2000} />
                <SegmentedControl label="How it went" value={row.reading} onChange={(reading) => scenario(row.key, { reading })} options={READINGS} />
              </fieldset>
            ))}
          </section>
          <div className="border-t border-strong/8 py-5">
            <Field label="What stood out"><TextArea rows={2} value={notes.summary} onChange={(event) => change({ summary: event.target.value })} placeholder="In your own words" maxLength={2000} /></Field>
          </div>
          {call.guide?.settled.length ? (
            <details className="border-t border-strong/8 py-4 text-sm">
              <summary className="cursor-pointer font-medium text-muted-foreground">{call.guide.settled.length} already answered. No need to ask again</summary>
              <ul className="mt-2 grid gap-1 text-muted-foreground">{call.guide.settled.map((row) => <li key={row.label}><span className="font-medium text-strong">{row.label}:</span> {row.answer}</li>)}</ul>
            </details>
          ) : null}
        </div>

        <section aria-label="What happens next" className="grid gap-3.5 @4xl/main:sticky @4xl/main:top-20">
          <div className="flex items-baseline justify-between gap-3">
            <h2 className="text-[1.6rem] leading-tight font-semibold tracking-[-0.04em] text-strong">And then?</h2>
            {items.length ? <span className="text-sm tabular-nums text-muted-foreground">{answered} of {items.length} answered</span> : null}
          </div>
          <div role="radiogroup" aria-label="What happens next" className="grid grid-cols-2 gap-2.5 @4xl/main:grid-cols-1">
            {OUTCOMES.map((entry) => {
              const on = outcome === entry.id;
              return (
                <button key={entry.id} type="button" role="radio" aria-checked={on} onClick={() => { setOutcome(entry.id); setHold((current) => ({ ...current, kind: entry.id === "waitlist" ? "waitlist" : "hold" })); }} className={cn("flex min-h-15 min-w-0 items-center gap-3 rounded-2xl px-3.5 py-2.5 text-left text-[0.95rem] leading-tight font-semibold tracking-[-0.02em] text-strong", WHITE, FOCUS, on && TRACE)}>
                  <entry.icon className="size-5 shrink-0 text-brand-300" aria-hidden />
                  <span className="min-w-0 flex-1">{entry.label}</span>
                  <span aria-hidden className={cn("grid size-5.5 shrink-0 place-items-center rounded-full @max-4xl/main:hidden", on ? "bg-brand-500 text-white" : "border-2 border-brand-500/20")}>{on ? <Check className="size-3.5" /> : null}</span>
                </button>
              );
            })}
          </div>
          {chosen ? <p className="px-1 text-sm leading-relaxed text-muted-foreground">{chosen.means(who)}</p> : null}
          {holds ? <HoldInputs lockKind value={hold} onChange={setHold} /> : outcome === "interview" || outcome === "offer" ? <Field label="Why (optional)"><TextInput value={reason} onChange={(event) => setReason(event.target.value)} maxLength={300} /></Field> : null}
          <Button size="lg" variant="primary" className="w-full" loading={busy} disabled={!outcome || state.kind === "conflict" || (holds && !hold.reason.trim())} onClick={() => void finish()} data-testid="finish-call">Save the call</Button>
          <FormError message={error} />
          <p className="px-1 text-center text-sm text-muted-foreground">Not a fit? You decide that on {who}’s page, not here.</p>
          <Button variant="ghost" className="min-h-10 justify-self-center text-muted-foreground" onClick={() => void run(async () => { await discard({ companyId, screenId: draft.screenId }); onClose(); })}>Delete these notes</Button>
        </section>
      </div>
      <PrintSheet call={call} notes={notes} items={items} />
    </div>
  );
}

const ASKED: Record<Item["kind"], string> = { conflict: "Two answers disagree", check: "Your judgment", missing: "Not answered yet" };

function ItemRow({ item, value, onChange }: { item: Item; value: { value?: Answer; note?: string } | undefined; onChange: (part: { value?: Answer; note?: string }) => void }) {
  const [noting, setNoting] = useState(false);
  return (
    <div className="grid gap-3 py-5" data-testid={`ask-${item.key}`}>
      <div>
        <p className="text-sm text-muted-foreground">{ASKED[item.kind] ?? "Still open"}{item.required ? ", and required" : ""}</p>
        <h2 className={DISPLAY}>{item.ask}</h2>
      </div>
      {item.onRecord.length && item.kind === "conflict" ? (
        <div className="flex flex-wrap gap-2">
          {item.onRecord.map((row) => {
            const on = JSON.stringify(value?.value) === JSON.stringify(row.value);
            return <Button key={row.from} variant={on ? "primary" : "outline"} className="min-h-11" aria-pressed={on} onClick={() => onChange({ value: row.value as Answer })}>{row.words} <span className={on ? "text-white/80" : "text-muted-foreground"}>({row.from.toLowerCase()})</span></Button>;
          })}
        </div>
      ) : item.onRecord.map((row) => <p key={row.from} className="text-sm text-muted-foreground">{row.from}: <span className="font-medium text-strong">{row.words}</span></p>)}
      {item.kind === "check" ? (
        <SegmentedControl hideLabel label={item.label} value={(value?.value as string | undefined) ?? ""} onChange={(next) => onChange({ value: next })} options={[{ id: "met", label: "It's met" }, { id: "unmet", label: "It isn't" }]} />
      ) : item.question && item.kind === "missing" ? (
        <FieldInput field={{ ...item.question, label: "Their answer", required: false, section: "call" } as FormField} value={value?.value} onChange={(next) => onChange({ value: next })} />
      ) : null}
      {noting || value?.note ? (
        <TextInput autoFocus={noting} aria-label={`Note about: ${item.label}`} placeholder="A note" value={value?.note ?? ""} onChange={(event) => onChange({ note: event.target.value })} maxLength={500} />
      ) : (
        <button type="button" onClick={() => setNoting(true)} className="min-h-8 justify-self-start text-sm font-medium text-brand-300 underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-brand-500">Add a note</button>
      )}
    </div>
  );
}

/** The same call on paper: questions with room to write, or the notes so far. Only it prints. */
function PrintSheet({ call, notes, items }: { call: Call; notes: Notes; items: Item[] }) {
  if (typeof document === "undefined") return null;
  return createPortal(
    <div data-print-sheet className="hidden bg-white p-8 text-black dark:bg-white print:block">
      <style>{"@media print{body>*:not([data-print-sheet]){display:none!important}}"}</style>
      <h1 className="text-xl font-semibold">Call with {call.name ?? "the applicant"}</h1>
      <p>{call.role}</p>
      <p className="my-3 text-sm">{call.note}</p>
      <ol className="grid gap-4">
        {items.map((item) => <li key={item.key} className="break-inside-avoid"><p className="font-medium">{item.ask}</p>{item.onRecord.map((row) => <p key={row.from} className="text-sm">{row.from}: {row.words}</p>)}<p className="min-h-10 border-b border-black">{notes.answers[item.key]?.value !== undefined ? answerWords(notes.answers[item.key].value, item.question?.kind) : ""} {notes.answers[item.key]?.note ?? ""}</p></li>)}
        {notes.scenarios.map((row) => <li key={row.key} className="break-inside-avoid"><p className="font-medium">{row.question}</p><p className="min-h-20 border-b border-black">{row.answer}</p></li>)}
      </ol>
      <p className="mt-4 font-medium">Notes</p>
      <p className="min-h-20 border-b border-black">{notes.summary}</p>
    </div>,
    document.body,
  );
}
