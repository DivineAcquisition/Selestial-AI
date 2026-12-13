"use client";

import { useMutation } from "convex/react";
import { useRef, useState } from "react";

import { useCompany } from "@/components/app/company";
import { Info, PenLine, RotateCcw, Sparkles } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { ChoiceChips, SegmentedControl } from "@/components/ui/selection";

import { api } from "../../../../convex/_generated/api";
import { control } from "./role-preview";
import { Problem, StatusBadge, useSaving, type Setup } from "./shared";

type Preview = Setup["messages"]["previews"][number];
type Level = Setup["controls"][number]["level"];

/** The same permission the Recruiter controls tab shows, so a message never claims more than it may do. */
function permissionWords(setup: Setup, action: string): { words: string; level: Level } {
  const row = setup.controls.find((control) => control.action === action);
  const level = (row?.level ?? "propose") as Level;
  return { level, words: level === "off" ? "Off: Recruiter won't send this" : level === "propose" ? "Ask me first: nothing is sent until you approve it" : level === "execute_and_report" ? "Act and notify me: sent for you, and you're told" : "Act automatically: sent for you" };
}

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="grid grid-cols-[6.5rem_1fr] gap-2 py-1.5 text-[13px]">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="min-w-0 text-foreground">{children}</dd>
    </div>
  );
}

function Editor({ message, variables, onDone }: { message: Preview; variables: Setup["messages"]["variables"]; onDone: () => void }) {
  const { companyId } = useCompany();
  const save = useMutation(api.recruiterSetup.saveMessage);
  const { busy, problem, run } = useSaving();
  const [subject, setSubject] = useState(message.template.subject);
  const [body, setBody] = useState(message.template.body);
  const area = useRef<HTMLTextAreaElement>(null);
  const insert = (label: string) => {
    const node = area.current;
    const at = node?.selectionStart ?? body.length;
    const end = node?.selectionEnd ?? at;
    setBody(`${body.slice(0, at)}[${label}]${body.slice(end)}`);
    requestAnimationFrame(() => node?.focus());
  };
  return (
    <div className="grid gap-2">
      <label className="grid gap-1 text-xs text-muted-foreground">
        Subject
        <input className={control} value={subject} onChange={(event) => setSubject(event.target.value)} />
      </label>
      <label className="grid gap-1 text-xs text-muted-foreground">
        Message
        <textarea ref={area} className={control} rows={7} value={body} onChange={(event) => setBody(event.target.value)} />
      </label>
      <div className="flex flex-wrap items-center gap-1.5" aria-label="Insert a detail">
        <span className="text-xs text-muted-foreground">Insert:</span>
        {variables.map((variable) => (
          <button key={variable.token} type="button" onClick={() => insert(variable.label)} className="rounded-full border border-brand-500/30 bg-brand-950 px-2.5 py-0.5 text-xs font-medium text-brand-300 hover:bg-brand-900 focus-visible:outline-2 focus-visible:outline-brand-500">
            {variable.label}
          </button>
        ))}
      </div>
      <p className="text-xs text-muted-foreground">Recruiter always adds who is writing and how to stop. The application link must stay in.</p>
      <Problem problem={problem} />
      <div className="flex flex-wrap gap-1.5">
        <Button size="xs" variant="primary" loading={busy} onClick={() => void run(() => save({ companyId, key: message.key, subject, body })).then((result) => result?.ok && onDone())}>
          Save wording
        </Button>
        <Button size="xs" variant="ghost" onClick={onDone}>
          Cancel
        </Button>
        {message.own ? (
          <Button size="xs" variant="ghost" loading={busy} onClick={() => void run(() => save({ companyId, key: message.key, reset: true })).then((result) => result?.ok && onDone())}>
            <RotateCcw aria-hidden /> Use standard wording
          </Button>
        ) : null}
      </div>
    </div>
  );
}

/** Timing in the owner's terms: how many reminders, and how long after the invitation. */
function Timing({ setup }: { setup: Setup }) {
  const { companyId } = useCompany();
  const save = useMutation(api.recruiterSetup.saveTiming);
  const { busy, problem, run } = useSaving();
  const settings = setup.messages.settings;
  const [count, setCount] = useState(String(settings.maxFollowUps));
  const [days, setDays] = useState(String(Math.max(1, Math.round((settings.followUpHours[0] ?? 48) / 24))));
  const [from, setFrom] = useState(String(Math.floor(settings.sendFromMinute / 60)));
  const [until, setUntil] = useState(String(Math.floor(settings.sendUntilMinute / 60)));
  const [sendDays, setSendDays] = useState<string[]>(settings.sendDays.map(String));
  const apply = () => {
    const n = Number(count);
    const first = Math.max(1, Math.round(Number(days) || 2)) * 24;
    const hours = n === 0 ? settings.followUpHours : Array.from({ length: n }, (_, i) => first + i * 72);
    return run(() => save({ companyId, followUpHours: hours.length ? hours : [first], maxFollowUps: n, sendFromMinute: Number(from) * 60, sendUntilMinute: Number(until) * 60, sendDays: sendDays.map(Number) }));
  };
  return (
    <div className="grid gap-2 rounded-xl border border-border bg-card p-4">
      <h3 className="text-[13px] font-semibold text-strong">Reminder timing</h3>
      <div className="flex flex-wrap items-end gap-3">
        <label className="grid gap-1 text-xs text-muted-foreground">
          Reminders
          <select className={control} value={count} onChange={(event) => setCount(event.target.value)}>
            {[0, 1, 2, 3].map((n) => (
              <option key={n} value={n}>
                {n === 0 ? "None" : n === 1 ? "One reminder" : `Up to ${n}`}
              </option>
            ))}
          </select>
        </label>
        <label className="grid gap-1 text-xs text-muted-foreground">
          First one after (days)
          <input className={control} type="number" min={1} max={30} inputMode="numeric" value={days} onChange={(event) => setDays(event.target.value)} disabled={count === "0"} />
        </label>
        <Button size="sm" variant="outline" loading={busy} onClick={() => void apply()}>
          Save timing
        </Button>
      </div>
      <div className="flex flex-wrap items-end gap-3">
        <label className="grid gap-1 text-xs text-muted-foreground">
          Send from
          <select className={control} value={from} onChange={(event) => setFrom(event.target.value)}>
            {Array.from({ length: 24 }, (_, h) => <option key={h} value={h}>{`${h % 12 || 12}:00 ${h < 12 ? "am" : "pm"}`}</option>)}
          </select>
        </label>
        <label className="grid gap-1 text-xs text-muted-foreground">
          Until
          <select className={control} value={until} onChange={(event) => setUntil(event.target.value)}>
            {Array.from({ length: 24 }, (_, h) => h + 1).map((h) => <option key={h} value={h}>{`${h % 12 || 12}:00 ${h % 24 < 12 ? "am" : "pm"}`}</option>)}
          </select>
        </label>
      </div>
      <ChoiceChips aria-label="Days Recruiter may send" density="compact" value={sendDays} onValueChange={setSendDays} options={["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].map((label, i) => ({ value: String(i), label }))} />
      <p className="text-xs text-muted-foreground">Messages only go out inside these hours and days. Whether Recruiter sends by itself is in Recruiter controls.</p>
      <Problem problem={problem} />
    </div>
  );
}

export function MessagesPreview({ setup, owner, ask }: { setup: Setup; owner: boolean; ask: (text: string) => void }) {
  const [which, setWhich] = useState<Preview["key"]>("invitation");
  const [editing, setEditing] = useState(false);
  const message = setup.messages.previews.find((row) => row.key === which) ?? setup.messages.previews[0];
  const permission = permissionWords(setup, message.permissionAction);
  // The invitation is part of the application draft; reminder and interview wording take effect at once, so they are the Owner's.
  const mayEdit = (owner || message.key === "invitation") && !message.workflow;
  return (
    <section aria-labelledby="messages-title" className="grid gap-3">
      <header className="flex flex-wrap items-start gap-2">
        <div className="min-w-0 flex-1">
          <h2 id="messages-title" tabIndex={-1} className="font-heading text-lg tracking-tight text-strong outline-none">
            Recruiting messages
          </h2>
          <p className="text-xs text-muted-foreground">{message.own ? "In your words" : "Recruiter's standard wording"}</p>
        </div>
        <StatusBadge status={setup.role ? "ready" : "not_started"} label={setup.role ? "Ready to review" : "Not started"} />
      </header>
      <p className="flex items-start gap-1.5 rounded-lg border border-border bg-muted/50 px-3 py-2 text-xs text-muted-foreground">
        <Info className="mt-0.5 size-3.5 shrink-0" aria-hidden />
        <span>Preview only, written for a sample applicant, Jordan Sample. Nothing here has been sent to anyone.</span>
      </p>
      <SegmentedControl label="Message" hideLabel density="compact" value={which} onChange={(value) => { setWhich(value); setEditing(false); }} options={setup.messages.previews.map((row) => ({ id: row.key, label: row.title }))} />
      <article className="rounded-xl border border-border bg-card p-4">
        {editing ? (
          <Editor key={message.key} message={message} variables={setup.messages.variables} onDone={() => setEditing(false)} />
        ) : (
          <>
            <p className="text-xs text-muted-foreground">Subject</p>
            <p className="text-sm font-semibold text-strong">{message.subject}</p>
            <p className="mt-3 whitespace-pre-line text-sm text-foreground">{message.body}</p>
            {mayEdit ? (
              <div className="mt-3 flex flex-wrap gap-1.5">
                <Button size="xs" variant="outline" onClick={() => setEditing(true)}>
                  <PenLine aria-hidden /> Edit wording
                </Button>
                <Button size="xs" variant="ghost" onClick={() => ask(`Revise the ${message.title.toLowerCase()}: `)}>
                  <Sparkles aria-hidden /> Ask Recruiter to revise
                </Button>
              </div>
            ) : (
              <p className="mt-3 text-xs text-muted-foreground">{message.workflow ?? "This message goes out as soon as its wording is saved, so the Owner changes it."}</p>
            )}
          </>
        )}
      </article>
      <dl className="divide-y divide-border/70 rounded-xl border border-border bg-card px-4 py-1">
        <Row label="From">{message.sender}</Row>
        <Row label="Replies go to">{message.replyTo}</Row>
        <Row label="Sent when">{message.trigger}</Row>
        <Row label="Timing">{message.timing}</Row>
        <Row label="Stops when">{message.stops}</Row>
        <Row label="Permission now">
          <span className={permission.level === "off" ? "text-warning-foreground" : ""}>{permission.words}</span>
        </Row>
      </dl>
      {which === "followUp" && owner ? <Timing setup={setup} /> : null}
    </section>
  );
}
