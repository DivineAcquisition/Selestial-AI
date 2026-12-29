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
import { Modal } from "@/components/app/modal";
import { formatPhone } from "@/components/app/texting/context";
import { useNow } from "@/components/app/use-now";
import { FieldInput, type Answer } from "@/components/applicant/form/fields";
import { Phone, Printer } from "@/components/icons";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox, SegmentedControl } from "@/components/ui/selection";
import { Skeleton } from "@/components/ui/skeleton";
import { whenLabel } from "@/lib/app/format";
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
const OUTCOMES: { id: Outcome; label: string }[] = [{ id: "interview", label: "Interview" }, { id: "offer", label: "Make an offer" }, { id: "hold", label: "Hold" }, { id: "waitlist", label: "Waitlist" }, { id: "ask", label: "Ask for the rest" }, { id: "undecided", label: "Decide later" }];

export function GuidedCall({ applicationId, timezone, onClose }: { applicationId: Id<"applications">; timezone: string; onClose: () => void }) {
  const { companyId } = useCompany();
  const call = useQuery(api.phoneScreens.forApplication, { companyId, applicationId });
  const start = useMutation(api.phoneScreens.start);
  const { busy, error, run } = useRun();
  const now = useNow();
  return (
    <Modal open onClose={onClose} title={call?.name ? `Call ${call.name}` : "Guided call"} description={call ? `${call.role ?? "No role"}${call.phone ? ` · ${formatPhone(call.phone)}` : " · no phone number on their application"}` : undefined} fade={false}>
      {!call ? <Skeleton className="h-64 rounded-xl" /> : (
        <div className="grid gap-5 text-sm" data-testid="guided-call">
          {call.draft ? <Notes key={call.draft.screenId} call={call} draft={call.draft} now={now} timezone={timezone} onClose={onClose} /> : call.active && call.guide ? (
            <div className="grid gap-3">
              <p className="text-strong">{call.guide.items.length === 0 ? "Everything the role asks is answered. The call is for getting to know how they work." : `${call.guide.items.length} ${call.guide.items.length === 1 ? "thing is" : "things are"} still open. You won't be asked to repeat what they already answered.`}</p>
              <p className="text-muted-foreground">{call.note}</p>
              <div><Button size="sm" variant="primary" loading={busy} data-testid="open-call" onClick={() => void run(() => start({ companyId, applicationId }))}><Phone aria-hidden /> Start the call</Button></div>
              <FormError message={error} />
            </div>
          ) : <p className="text-muted-foreground">This application isn&apos;t open for a call.</p>}
          {call.earlier.length ? (
            <details>
              <summary className="cursor-pointer font-medium text-strong">Earlier calls · {call.earlier.length}</summary>
              <ul className="mt-2 grid gap-3">
                {call.earlier.map((row) => (
                  <li key={row.screenId} className="grid gap-1 rounded-xl border border-border p-3 text-muted-foreground">
                    <p className="text-strong">{whenLabel(row.completedAt ?? row.savedAt, now, timezone)}, {row.savedBy}: {OUTCOMES.find((entry) => entry.id === row.outcome)?.label ?? "Saved"}</p>
                    {row.summary ? <p>{row.summary}</p> : null}
                    {row.scenarios.filter((entry) => entry.reading !== "not_asked").map((entry) => <p key={entry.key}>“{entry.question}” {READINGS.find((reading) => reading.id === entry.reading)?.label}.{entry.actions.length ? ` They described: ${entry.actions.join("; ").toLowerCase()}.` : ""}</p>)}
                  </li>
                ))}
              </ul>
            </details>
          ) : null}
        </div>
      )}
    </Modal>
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
  return (
    <div className="grid gap-5" style={{ "--apply-accent": "var(--brand)" } as React.CSSProperties}>
      <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
        <span role="status" aria-live="polite" data-testid="call-saved">{state.kind === "saved" ? `Saved${draft.savedBy ? ` by ${draft.savedBy}, ${whenLabel(draft.savedAt, now, timezone)}` : ""}` : state.kind === "saving" || state.kind === "waiting" ? "Saving…" : state.kind === "failed" ? "Not saved yet. What you typed is still here." : ""}</span>
        {state.kind === "failed" ? <Button size="xs" variant="outline" onClick={() => void flush()}>Save again</Button> : null}
        <Button size="xs" variant="ghost" className="ms-auto" onClick={() => window.print()}><Printer aria-hidden /> Print</Button>
      </div>
      {state.kind === "conflict" ? (
        <div role="alert" className="grid gap-2 rounded-xl border border-warning/50 bg-warning/5 p-3">
          <p className="text-strong">{state.words}</p>
          <div><Button size="xs" variant="outline" onClick={() => { rev.current = draft.rev; setNotes({ answers: draft.answers as Notes["answers"], scenarios: draft.scenarios.length ? (draft.scenarios as Notes["scenarios"]) : blank(call), summary: draft.summary }); touched.current = false; setState({ kind: "saved" }); }}>Open the latest notes</Button></div>
        </div>
      ) : null}
      <p className="text-muted-foreground">{call.note}</p>

      {items.length ? (
        <section className="grid gap-3" aria-label="Still open">
          <h3 className="flex items-baseline justify-between gap-2 font-semibold text-strong">Still open <span className="text-xs font-normal tabular-nums text-muted-foreground">{answered} of {items.length} answered</span></h3>
          {items.map((item) => <ItemRow key={item.key} item={item} value={notes.answers[item.key]} onChange={(part) => answer(item.key, part)} />)}
        </section>
      ) : null}
      {call.guide?.notes.map((line) => <p key={line} className="text-warning-foreground">{line}</p>)}
      {call.guide?.settled.length ? (
        <details>
          <summary className="cursor-pointer text-muted-foreground">Already answered · {call.guide.settled.length}. No need to ask again</summary>
          <ul className="mt-2 grid gap-1 text-muted-foreground">{call.guide.settled.map((row) => <li key={row.label}><span className="text-strong">{row.label}:</span> {row.answer}</li>)}</ul>
        </details>
      ) : null}

      <section className="grid gap-3" aria-label="Situations from the work">
        <div><h3 className="font-semibold text-strong">Situations from the work</h3><p className="text-muted-foreground">Write what they say they&apos;d do. How it went is your call: there are no points.</p></div>
        {notes.scenarios.map((row) => (
          <fieldset key={row.key} className="grid gap-2 rounded-xl border border-border p-3" data-testid={`scenario-${row.key}`}>
            <legend className="px-1 font-medium text-strong">{row.question}</legend>
            <TextArea aria-label="What they said" rows={3} value={row.answer} onChange={(event) => scenario(row.key, { answer: event.target.value })} placeholder="What they said they'd do" maxLength={2000} />
            <div className="grid gap-1.5">
              <p className="text-xs text-muted-foreground">Tick what they described</p>
              {(call.scenarios.find((entry) => entry.key === row.key)?.listenFor ?? row.actions).map((action) => <label key={action} className="flex items-start gap-2"><Checkbox className="mt-0.5" checked={row.actions.includes(action)} onCheckedChange={(on) => scenario(row.key, { actions: on ? [...row.actions, action] : row.actions.filter((entry) => entry !== action) })} />{action}</label>)}
            </div>
            <SegmentedControl density="compact" label="How it went" value={row.reading} onChange={(reading) => scenario(row.key, { reading })} options={READINGS} />
          </fieldset>
        ))}
      </section>

      <Field label="Anything else worth keeping"><TextArea rows={2} value={notes.summary} onChange={(event) => change({ summary: event.target.value })} maxLength={2000} /></Field>

      <section className="grid gap-3 border-t border-border pt-4" aria-label="What happens next">
        <SegmentedControl label="What happens next" value={outcome} onChange={(next) => { setOutcome(next); setHold((current) => ({ ...current, kind: next === "waitlist" ? "waitlist" : "hold" })); }} options={OUTCOMES} />
        {holds ? <HoldInputs lockKind value={hold} onChange={setHold} /> : outcome === "interview" || outcome === "offer" ? <Field label="Why (optional)"><TextInput value={reason} onChange={(event) => setReason(event.target.value)} maxLength={1000} /></Field> : null}
        {outcome === "ask" ? <p className="text-muted-foreground">Emails them one question about whatever is still open, with their own link to answer.</p> : null}
        <p className="text-xs text-muted-foreground">Their answers are recorded as said on the phone, beside what they applied with. To turn someone down, use their application: that&apos;s its own decision with its own reason.</p>
        <div className="flex flex-wrap gap-2">
          <Button size="sm" variant="primary" loading={busy} disabled={!outcome || state.kind === "conflict" || (holds && !hold.reason.trim())} onClick={() => void finish()} data-testid="finish-call">Finish the call</Button>
          <Button size="sm" variant="ghost" onClick={() => void flush().then(onClose)}>Save and close</Button>
          <Button size="sm" variant="ghost" onClick={() => void run(async () => { await discard({ companyId, screenId: draft.screenId }); onClose(); })}>Delete this draft</Button>
        </div>
        <FormError message={error} />
      </section>
      <PrintSheet call={call} notes={notes} items={items} />
    </div>
  );
}

function ItemRow({ item, value, onChange }: { item: Item; value: { value?: Answer; note?: string } | undefined; onChange: (part: { value?: Answer; note?: string }) => void }) {
  return (
    <div className="grid gap-2 rounded-xl border border-border p-3" data-testid={`ask-${item.key}`}>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <p className="min-w-0 font-medium text-strong">“{item.ask}”</p>
        <Badge size="sm" variant={item.kind === "conflict" ? "warning" : item.required ? "info" : "outline"}>{item.kind === "conflict" ? "Two answers" : item.kind === "check" ? "Your judgment" : item.required ? "Required" : "Preferred"}</Badge>
      </div>
      <p className="text-xs text-muted-foreground">{item.why}</p>
      {item.onRecord.length && item.kind === "conflict" ? (
        <div className="flex flex-wrap gap-2">{item.onRecord.map((row) => <Button key={row.from} size="xs" variant={JSON.stringify(value?.value) === JSON.stringify(row.value) ? "primary" : "outline"} onClick={() => onChange({ value: row.value as Answer })}>{row.from}: {row.words}</Button>)}</div>
      ) : item.onRecord.map((row) => <p key={row.from} className="text-xs">{row.from}: <span className="text-strong">{row.words}</span></p>)}
      {item.kind === "check" ? (
        <SegmentedControl density="compact" hideLabel label={item.label} value={(value?.value as string | undefined) ?? ""} onChange={(next) => onChange({ value: next })} options={[{ id: "met", label: "It's met" }, { id: "unmet", label: "It isn't" }]} />
      ) : item.question && item.kind === "missing" ? (
        <FieldInput field={{ ...item.question, label: "Their answer", required: false, section: "call" } as FormField} value={value?.value} onChange={(next) => onChange({ value: next })} />
      ) : null}
      <TextInput aria-label={`Note about: ${item.label}`} placeholder="Note (optional)" value={value?.note ?? ""} onChange={(event) => onChange({ note: event.target.value })} maxLength={500} />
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
