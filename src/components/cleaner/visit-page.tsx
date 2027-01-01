"use client";

/**
 * One visit for the cleaner doing it, the same page whether they came by a task link or signed in to My Work:
 * Accept → Instructions → Check in → Complete → Submit. Everything it does goes through `useVisitActions()`.
 *
 * Nothing here claims to work offline. A photo is "Received" only once the server has recorded it; until then it
 * says what it is doing, and a failed one can be sent again without being recorded twice.
 */
import Link from "next/link";
import { useState, type ReactNode } from "react";

import { Check, Clock, MapPin, Sparkles } from "@/components/icons";
import { useStill } from "@/components/still";
import { totalsOf } from "@/lib/app/areas";
import { cn } from "@/lib/utils";
import { phoneWords } from "@/lib/app/client-words";

import type { Id } from "../../../convex/_generated/dataModel";
import { useAct } from "./act";
import { AreaPhotos, Checklist, ProgressStrip } from "./checklist";
import { Photos } from "./photos";
import { Action, Card, Notice, Page, Problem, Row, TextBox, useDraft } from "./shell";
import { fmt, zoned } from "./time";
import { useVisitActions, type IssueCategory, type Urgency } from "./visit-actions";
import type { Detail, VisitData } from "./visit-types";

export type { Detail, VisitData };
export { Checklist, Photos, useAct };

export const CLOSED: Record<string, { title: string; body: string }> = {
  ended: { title: "You are no longer on this job", body: "This link has been closed. If you think that is a mistake, contact the office." },
  expired: { title: "This link has run out", body: "The job's time has passed. Contact the office if you still need to add something." },
  job_cancelled: { title: "This job was cancelled", body: "The visit is no longer happening." },
  closed: { title: "This job is closed", body: "Nothing more is needed from you here." },
};

/** The phone's position if the cleaner allows it within a few seconds, taken once for this action. Never tracked. */
export function position(): Promise<{ lat?: number; lng?: number; accuracyM?: number }> {
  return new Promise((resolve) => {
    if (typeof navigator === "undefined" || !navigator.geolocation) return resolve({});
    const timer = window.setTimeout(() => resolve({}), 6000);
    navigator.geolocation.getCurrentPosition(
      (found) => {
        window.clearTimeout(timer);
        resolve({ lat: found.coords.latitude, lng: found.coords.longitude, accuracyM: found.coords.accuracy });
      },
      () => {
        window.clearTimeout(timer);
        resolve({});
      },
      { enableHighAccuracy: true, timeout: 5000, maximumAge: 60_000 },
    );
  });
}

// ── Before arriving ───────────────────────────────────────────────────────────────────────────────

/**
 * What the company asked before the visit: still coming, then on the way. Each is one tap, and each says what it does.
 * Neither checks them in, and once said the page shows it and stops asking.
 */
export function BeforeArrival({ detail }: { detail: Detail }) {
  const actions = useVisitActions();
  const { busy, problem, act } = useAct();
  const [minutes, setMinutes] = useState<number | null>(null);
  const { reconfirmedAt, onTheWayAt, canReconfirm, canSayOnTheWay } = detail.before ?? {};
  if (detail.checkedInAt !== null) return null;
  const at = clockIn(detail.timezone);
  if (onTheWayAt)
    return (
      <Notice tone="good" title="You're on your way" testId="on-the-way">
        We told the office at {at(onTheWayAt)}. Check in here when you arrive. If your time changes, send a new ETA.
      </Notice>
    );
  if (canSayOnTheWay)
    return (
      <Card title="Leaving for this job?">
        <p className="text-sm text-muted-foreground" id="on-the-way-eta">
          How long until you arrive? You can leave this out.
        </p>
        <div role="group" aria-labelledby="on-the-way-eta" className="grid grid-cols-4 gap-2">
          {[10, 20, 30, 45].map((option) => (
            <button key={option} type="button" data-testid={`way-${option}`} aria-pressed={minutes === option} onClick={() => setMinutes(minutes === option ? null : option)} className={cn("min-h-12 rounded-xl border text-sm font-semibold focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-500", minutes === option ? "border-brand-500 bg-brand-500 text-white" : "border-border bg-background")}>
              {option} min
            </button>
          ))}
        </div>
        <Action busy={busy === "way"} testId="on-my-way" onPress={() => void act("way", () => actions.onMyWay({ etaMinutes: minutes ?? undefined }))}>
          I&apos;m on my way
        </Action>
        <Problem message={problem} />
      </Card>
    );
  if (canReconfirm)
    return (
      <Card title="Still coming?">
        <p className="text-sm text-muted-foreground">Your job is {detail.when}. Tell the office you&apos;ll be there. It stays yours either way.</p>
        <Action busy={busy === "coming"} testId="still-coming" onPress={() => void act("coming", () => actions.confirmAttendance())}>
          Yes, I&apos;ll be there
        </Action>
        <Problem message={problem} />
      </Card>
    );
  if (reconfirmedAt)
    return (
      <Notice tone="good" title="Thanks, you're confirmed" testId="reconfirmed">
        You told the office you&apos;ll be there.
      </Notice>
    );
  return null;
}

// ── Running late ──────────────────────────────────────────────────────────────────────────────────

export function Delay({ detail }: { detail: Detail }) {
  const actions = useVisitActions();
  const { busy, problem, act } = useAct();
  const [minutes, setMinutes] = useState<number | null>(null);
  const [sent, setSent] = useState<string | null>(null);
  const [reason, setReason, clearReason] = useDraft(`delay.${actions.draftKey}`);
  const [cannotOpen, setCannotOpen] = useState(false);

  if (detail.checkedInAt !== null) return <Notice tone="good" title="You're checked in">There is nothing to report here.</Notice>;
  return (
    <>
      {sent ? (
        <Notice tone="good" title="Thanks, we've got it" testId="delay-sent">
          We told the office you expect to arrive {sent}. Check in on your job page when you get there.
        </Notice>
      ) : detail.late ? (
        <Notice tone="neutral" title="You already sent an ETA">You can send a new one below if it has changed.</Notice>
      ) : null}
      <Card title="Running late? Send your ETA">
        <div className="grid grid-cols-4 gap-2">
          {[10, 20, 30, 45].map((option) => (
            <button key={option} type="button" data-testid={`eta-${option}`} aria-pressed={minutes === option} onClick={() => setMinutes(option)} className={`min-h-12 rounded-xl border text-sm font-semibold ${minutes === option ? "border-brand-500 bg-brand-500 text-white" : "border-border bg-background"}`}>
              {option} min
            </button>
          ))}
        </div>
        <TextBox label="What's going on? (optional)" value={reason} onChange={setReason} placeholder="Traffic, car trouble…" testId="delay-reason" />
        <Action
          disabled={minutes === null}
          busy={busy === "delay"}
          testId="send-eta"
          onPress={() =>
            void act("delay", async () => {
              const result = await actions.reportDelay({ etaMinutes: minutes!, reason: reason || undefined });
              setSent(result.etaWords);
              clearReason();
            })
          }
        >
          Send ETA
        </Action>
      </Card>
      <Card title="Can't make it at all?">
        {cannotOpen ? (
          <>
            <p className="text-sm text-muted-foreground">This takes you off the job so the office can find cover. It cannot be undone from here.</p>
            <TextBox label="What happened?" value={reason} onChange={setReason} testId="cannot-reason" />
            <div className="flex gap-2">
              <Action kind="secondary" onPress={() => setCannotOpen(false)}>
                Go back
              </Action>
              <Action
                kind="danger"
                busy={busy === "cannot"}
                testId="confirm-cannot"
                onPress={() =>
                  void act("cannot", async () => {
                    await actions.cannotAttend(reason);
                    clearReason();
                  })
                }
              >
                I can&apos;t attend
              </Action>
            </div>
          </>
        ) : (
          <Action kind="secondary" onPress={() => setCannotOpen(true)} testId="cannot">
            I can&apos;t make this job
          </Action>
        )}
      </Card>
      <Problem message={problem} />
    </>
  );
}

// ── Time ──────────────────────────────────────────────────────────────────────────────────────────

/** On the visit's own clock when the server said it, otherwise the phone's. */
const clockIn = (timezone: string | undefined) => (at: number) => new Intl.DateTimeFormat("en-US", { hour: "numeric", minute: "2-digit", ...(timezone ? { timeZone: timezone } : {}) }).format(new Date(at));
const minutesWords = (minutes: number) => (minutes >= 60 ? `${Math.floor(minutes / 60)} h ${minutes % 60} min` : `${minutes} min`);
const CORRECTION_STATUS = { pending: "Waiting for the office", approved: "Approved", declined: "Declined", withdrawn: "Withdrawn" } as const;

/** Date and time inputs for a moment, on the clock they are read back on (`zoned`). */
function localParts(at: number, timeZone: string) {
  const part = Object.fromEntries(new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(new Date(at)).map((row) => [row.type, row.value]));
  return { date: `${part.year}-${part.month}-${part.day}`, time: `${part.hour}:${part.minute}` };
}

/**
 * The cleaner's own time on this visit: check-out, breaks, back on site, and asking the office to correct a time.
 * A time record is not pay. Nothing is deducted automatically and nothing changes without the office.
 */
export function TimeCard({ detail, timezone }: { detail: Detail; timezone?: string }) {
  const actions = useVisitActions();
  const { busy, problem, act } = useAct();
  const [correcting, setCorrecting] = useState(false);
  const clock = clockIn(detail.timezone ?? timezone);
  const time = detail.time;
  if (!time || !detail.checkedInAt) return null;
  const work = time.entries.filter((entry) => entry.kind === "work");
  const lastWork = work[work.length - 1];
  const submitted = detail.completion !== null;
  return (
    <Card title="Your time">
      <p className="text-sm" data-testid="time-status">
        {time.openBreak ? `On a break since ${clock(time.entries.filter((e) => e.kind === "break").at(-1)!.startedAt)}.` : time.openWork ? `On the clock since ${clock(lastWork.startedAt)}.` : lastWork?.endedAt ? `Checked out at ${clock(lastWork.endedAt)}.` : "No time recorded yet."}
      </p>
      <p className="text-xs text-muted-foreground">
        Worked {minutesWords(time.netMinutes)}
        {time.breakMinutes ? `, breaks ${minutesWords(time.breakMinutes)}` : ""}. This is your time record, not pay: the office reviews pay separately, and nothing is deducted automatically.
      </p>
      {time.entries.some((entry) => entry.flag === "checkout_missing") ? (
        <Notice tone="warn" title="Your check-out is missing">
          Check out now if you are still here, or ask the office to correct the time you left.
        </Notice>
      ) : null}
      <div className="grid gap-2">
        {time.openWork ? (
          <>
            <Action kind="secondary" busy={busy === "break"} testId="break" onPress={() => void act("break", () => actions.setBreak(!time.openBreak))}>
              {time.openBreak ? "End break" : "Start break"}
            </Action>
          </>
        ) : !submitted ? (
          <Action kind="secondary" busy={busy === "back"} testId="back-on-site" onPress={() => void act("back", async () => actions.backOnSite(await position()))}>
            Back on site
          </Action>
        ) : null}
      </div>
      {time.corrections.length > 0 ? (
        <ul className="flex flex-col gap-1 text-xs" data-testid="corrections">
          {time.corrections.map((row) => (
            <li key={row.id} className="rounded-lg border border-border px-3 py-2">
              <span className="font-medium">{CORRECTION_STATUS[row.status]}</span>: {row.reason}
              {row.note ? <span className="text-muted-foreground"> · Office: {row.note}</span> : null}
            </li>
          ))}
        </ul>
      ) : null}
      {correcting ? (
        <CorrectionForm detail={detail} timezone={timezone} onDone={() => setCorrecting(false)} />
      ) : (
        <button type="button" className="self-start text-sm font-semibold text-brand-300" onClick={() => setCorrecting(true)} data-testid="ask-correction">
          A time is wrong? Ask the office to correct it
        </button>
      )}
      <Problem message={problem} />
    </Card>
  );
}

function CorrectionForm({ detail, timezone, onDone }: { detail: Detail; timezone?: string; onDone: () => void }) {
  const actions = useVisitActions();
  const { busy, problem, act } = useAct();
  const entries = detail.time?.entries ?? [];
  const [target, setTarget] = useState<string>(entries[0]?.id ?? "missing_work");
  const chosen = entries.find((entry) => entry.id === target) ?? null;
  const tz = detail.timezone ?? timezone ?? Intl.DateTimeFormat().resolvedOptions().timeZone;
  const clock = clockIn(tz);
  const startDefault = localParts(chosen?.startedAt ?? detail.startsAt, tz);
  const endDefault = localParts(chosen?.endedAt ?? chosen?.startedAt ?? detail.startsAt, tz);
  const [startDate, setStartDate] = useState(startDefault.date);
  const [startTime, setStartTime] = useState(startDefault.time);
  const [endDate, setEndDate] = useState(endDefault.date);
  const [endTime, setEndTime] = useState(endDefault.time);
  const [changeStart, setChangeStart] = useState(false);
  const [changeEnd, setChangeEnd] = useState(true);
  const [reason, setReason] = useState("");
  const missing = target === "missing_work" || target === "missing_break";
  return (
    <div className="flex flex-col gap-2 rounded-xl border border-border p-3">
      <label className="flex flex-col gap-1 text-sm">
        <span className="font-medium">Which time?</span>
        <select value={target} onChange={(event) => setTarget(event.target.value)} className="min-h-10 rounded-lg border border-border bg-background px-2" data-testid="correction-target">
          {entries.map((entry) => (
            <option key={entry.id} value={entry.id}>
              {entry.kind === "work" ? "Work" : "Break"} from {clock(entry.startedAt)}
              {entry.endedAt ? ` to ${clock(entry.endedAt)}` : " (still open)"}
            </option>
          ))}
          <option value="missing_work">Work that was never recorded</option>
          <option value="missing_break">A break that was never recorded</option>
        </select>
      </label>
      {!missing ? (
        <div className="flex gap-4 text-sm">
          <label className="flex items-center gap-2">
            <input type="checkbox" checked={changeStart} onChange={(event) => setChangeStart(event.target.checked)} /> Change the start
          </label>
          <label className="flex items-center gap-2">
            <input type="checkbox" checked={changeEnd} onChange={(event) => setChangeEnd(event.target.checked)} /> Change the end
          </label>
        </div>
      ) : null}
      {missing || changeStart ? (
        <div className="grid grid-cols-2 gap-2 text-sm">
          <label className="flex flex-col gap-1">
            <span>Start date</span>
            <input type="date" value={startDate} onChange={(event) => setStartDate(event.target.value)} className="min-h-10 rounded-lg border border-border bg-background px-2" />
          </label>
          <label className="flex flex-col gap-1">
            <span>Start time</span>
            <input type="time" value={startTime} onChange={(event) => setStartTime(event.target.value)} className="min-h-10 rounded-lg border border-border bg-background px-2" />
          </label>
        </div>
      ) : null}
      {missing || changeEnd ? (
        <div className="grid grid-cols-2 gap-2 text-sm">
          <label className="flex flex-col gap-1">
            <span>End date</span>
            <input type="date" value={endDate} onChange={(event) => setEndDate(event.target.value)} className="min-h-10 rounded-lg border border-border bg-background px-2" />
          </label>
          <label className="flex flex-col gap-1">
            <span>End time</span>
            <input type="time" value={endTime} onChange={(event) => setEndTime(event.target.value)} className="min-h-10 rounded-lg border border-border bg-background px-2" />
          </label>
        </div>
      ) : null}
      <TextBox label="What happened?" value={reason} onChange={setReason} placeholder="I forgot to check out when I left at 3:10." testId="correction-reason" />
      <div className="flex gap-2">
        <Action kind="secondary" onPress={onDone}>
          Cancel
        </Action>
        <Action
          busy={busy === "correct"}
          disabled={reason.trim().length < 3}
          testId="send-correction"
          onPress={() =>
            void act("correct", async () => {
              const startedAt = missing || changeStart ? (zoned(startDate, startTime, tz) ?? undefined) : undefined;
              const endedAt = missing || changeEnd ? (zoned(endDate, endTime, tz) ?? undefined) : undefined;
              await actions.requestCorrection({ entryId: missing ? undefined : (chosen?.id as Id<"timeEntries">), kind: target === "missing_break" ? "break" : chosen?.kind === "break" ? "break" : "work", startedAt, endedAt, reason });
              onDone();
            })
          }
        >
          Send to the office
        </Action>
      </div>
      <Problem message={problem} />
    </div>
  );
}

// ── Issues ────────────────────────────────────────────────────────────────────────────────────────

const CATEGORIES: { id: IssueCategory; label: string }[] = [
  { id: "no_access", label: "Can't get in" },
  { id: "extra_work", label: "Customer wants more work" },
  { id: "condition_differs", label: "Not as booked" },
  { id: "supplies", label: "Missing supplies" },
  { id: "damage_safety", label: "Damage or safety" },
  { id: "running_late", label: "Running late" },
  { id: "unable_to_finish", label: "Can't finish" },
  { id: "other", label: "Something else" },
];

/**
 * "Report an issue": always on the page, before check-in and after submission. The cleaner sees who owns the
 * response, what to do meanwhile, and the status a person actually set. "Received" is never "resolved".
 */
export function IssueCard({ detail }: { detail: Detail }) {
  const actions = useVisitActions();
  const { busy, problem, act } = useAct();
  const [open, setOpen] = useState(false);
  const [category, setCategory] = useState<IssueCategory | null>(null);
  const [urgency, setUrgency] = useState<Urgency>("routine");
  const [canContinue, setCanContinue] = useState<boolean | null>(null);
  const [text, setText, clearText] = useDraft(`issue.${actions.draftKey}`);
  const [sent, setSent] = useState<{ owner: string; meanwhile: string } | null>(null);
  const safety = detail.safety;
  const reports = detail.reports;
  const forcedUrgent = category === "damage_safety";
  return (
    <Card title="Report an issue">
      {safety ? (
        <div className="rounded-xl border border-red-500/30 bg-red-500/5 p-3 text-sm" data-testid="emergency">
          <p className="font-semibold">In an emergency</p>
          <p className="whitespace-pre-line text-muted-foreground">{safety.guidance}</p>
          {safety.phone ? (
            <a href={`tel:${safety.phone.replace(/[^\d+]/g, "")}`} className="mt-1 inline-block font-semibold text-brand-300">
              Call {phoneWords(safety.phone)}
            </a>
          ) : null}
        </div>
      ) : null}
      {reports.length > 0 ? (
        <ul className="flex flex-col gap-2">
          {reports.map((entry) => (
            <li key={entry.id} className="rounded-xl border border-border p-3 text-sm" data-testid="report">
              <p className="font-medium">{entry.categoryLabel ?? (entry.kind === "addon_request" ? "Add-on request" : entry.kind === "incomplete" ? "Left incomplete" : "Reported condition")}</p>
              <p className="whitespace-pre-line">{entry.text}</p>
              <p className="mt-1 text-xs text-muted-foreground">
                {entry.statusWords}
                {entry.decisionNote ? ` “${entry.decisionNote}”` : ""}
              </p>
              {entry.status === "awaiting_decision" && entry.meanwhile ? <p className="mt-1 text-xs text-muted-foreground">Meanwhile: {entry.meanwhile}</p> : null}
            </li>
          ))}
        </ul>
      ) : null}
      {sent ? (
        <Notice tone="neutral" title={`Received. ${sent.owner} owns the response.`} testId="issue-sent">
          <p>Nobody has answered yet. You will see their decision here.</p>
          <p className="mt-1">Meanwhile: {sent.meanwhile}</p>
        </Notice>
      ) : null}
      {open ? (
        <div className="flex flex-col gap-3">
          <fieldset className="flex flex-col gap-2">
            <legend className="mb-1 text-sm font-medium">What is it?</legend>
            <div className="grid grid-cols-2 gap-2">
              {CATEGORIES.map((option) => (
                <button key={option.id} type="button" aria-pressed={category === option.id} onClick={() => setCategory(option.id)} className={`min-h-11 rounded-lg border px-2 text-sm font-medium ${category === option.id ? "border-brand-500 bg-brand-500 text-white" : "border-border bg-background"}`} data-testid={`issue-${option.id}`}>
                  {option.label}
                </button>
              ))}
            </div>
          </fieldset>
          {category === "running_late" ? (
            <Notice tone="neutral" title="Send your ETA instead">
              <Link href={actions.delayHref} className="font-semibold text-brand-300">
                Running late or can&apos;t make it →
              </Link>
            </Notice>
          ) : category ? (
            <>
              <fieldset className="flex flex-col gap-2">
                <legend className="mb-1 text-sm font-medium">How urgent?</legend>
                <div className="grid grid-cols-3 gap-2">
                  {(["routine", "soon", "urgent"] as const).map((option) => (
                    <button key={option} type="button" disabled={forcedUrgent} aria-pressed={(forcedUrgent ? "urgent" : urgency) === option} onClick={() => setUrgency(option)} className={`min-h-10 rounded-lg border text-sm capitalize ${(forcedUrgent ? "urgent" : urgency) === option ? "border-brand-500 bg-brand-500 text-white" : "border-border bg-background"}`}>
                      {option === "routine" ? "When you can" : option === "soon" ? "Soon" : "Urgent"}
                    </button>
                  ))}
                </div>
                {forcedUrgent ? <p className="text-xs text-muted-foreground">Damage and safety reports are always urgent.</p> : null}
              </fieldset>
              <fieldset className="flex flex-col gap-2">
                <legend className="mb-1 text-sm font-medium">Can you keep working?</legend>
                <div className="grid grid-cols-2 gap-2">
                  {[true, false].map((option) => (
                    <button key={String(option)} type="button" aria-pressed={canContinue === option} onClick={() => setCanContinue(option)} className={`min-h-10 rounded-lg border text-sm ${canContinue === option ? "border-brand-500 bg-brand-500 text-white" : "border-border bg-background"}`}>
                      {option ? "Yes" : "No"}
                    </button>
                  ))}
                </div>
              </fieldset>
              <TextBox label="What happened?" value={text} onChange={setText} testId="issue-text" />
              {category === "extra_work" ? <p className="text-xs text-muted-foreground">Nothing is added or charged until the customer accepts a price and the office updates your visit. Keep to the booked scope.</p> : null}
              {detail.checkedInAt !== null || category === "no_access" || category === "damage_safety" ? <Photos kind="issue" photos={detail.photos.issue} locked={false} title="Photos of the issue (optional)" /> : null}
              <div className="flex gap-2">
                <Action kind="secondary" onPress={() => setOpen(false)}>
                  Cancel
                </Action>
                <Action
                  busy={busy === "issue"}
                  disabled={text.trim().length < 3}
                  testId="send-issue"
                  onPress={() =>
                    void act("issue", async () => {
                      const result = await actions.reportIssue({ category, text, urgency: forcedUrgent ? "urgent" : urgency, canContinue: canContinue ?? undefined });
                      setSent({ owner: result.owner, meanwhile: result.meanwhile });
                      clearText();
                      setOpen(false);
                      setCategory(null);
                      setCanContinue(null);
                      setUrgency("routine");
                    })
                  }
                >
                  Send
                </Action>
              </div>
            </>
          ) : null}
        </div>
      ) : (
        <Action kind="secondary" onPress={() => setOpen(true)} testId="open-issue">
          Report an issue
        </Action>
      )}
      <Problem message={problem} />
    </Card>
  );
}

// ── Finish ────────────────────────────────────────────────────────────────────────────────────────

/** "Suggest an instruction": something the crew should know next time, for the office to check before it is used. */
export function SuggestCard() {
  const actions = useVisitActions();
  const { busy, problem, act } = useAct();
  const [open, setOpen] = useState(false);
  const [sent, setSent] = useState(false);
  const [text, setText, clearText] = useDraft(`suggest.${actions.draftKey}`);
  return (
    <Card title="Suggest an instruction">
      {sent ? (
        <Notice tone="neutral" title="Sent to the office." testId="suggestion-sent">
          <p>They check it before it becomes an instruction for any crew.</p>
        </Notice>
      ) : null}
      {open ? (
        <div className="flex flex-col gap-3">
          <TextBox label="What should the crew know next time?" value={text} onChange={setText} placeholder="For example: the side gate sticks, lift it while you open it." testId="suggestion-text" />
          <Problem message={problem} />
          <Action
            busy={busy === "suggest"}
            disabled={text.trim().length < 8}
            testId="suggestion-send"
            onPress={() =>
              void act("suggest", () => actions.suggest(text)).then((ok) => {
                if (!ok) return;
                clearText();
                setOpen(false);
                setSent(true);
              })
            }
          >
            Send to the office
          </Action>
        </div>
      ) : (
        <>
          <p className="text-sm text-muted-foreground">Know something that would help the next visit here? The office reviews it before anyone uses it.</p>
          <Action kind="secondary" onPress={() => setOpen(true)} testId="suggestion-open">
            Suggest an instruction
          </Action>
        </>
      )}
    </Card>
  );
}

/** Where a cleaner on a focused link adds what that link can't. Nothing here is broader than the link they were sent. */
function elsewhere(detail: Detail, focus: VisitData["focus"]): string[] {
  if (!focus || focus.purpose === "job") return [];
  const codes = new Set((detail.gaps ?? []).map((gap) => gap.code));
  const out: string[] = [];
  if (focus.purpose === "checklist" && (codes.has("before") || codes.has("after"))) out.push("Before and after photos are added from your job link, or from the photo link we text you.");
  // A room's own photos are never texted for: only the job page has every room's.
  else if (focus.purpose === "checklist" && codes.has("area_photos")) out.push("Before and after photos of a room are added from your job link.");
  if (focus.purpose === "photos" && (codes.has("tasks") || codes.has("item_photo") || codes.has("area_outcome"))) out.push("The checklist is worked from your job link, or from the checklist link we texted you.");
  if (focus.purpose === "photos" && codes.has("before")) out.push("Before photos are added from your job link.");
  return out;
}

export function Finish({ detail, focus }: { detail: Detail; focus?: VisitData["focus"] }) {
  const actions = useVisitActions();
  const { busy, problem, act } = useAct();
  const [incomplete, setIncomplete] = useState(false);
  const [note, setNote, clearNote] = useDraft(`finish.${actions.draftKey}`);
  const ready = detail.beforeSubmit.length === 0;
  const hints = elsewhere(detail, focus);
  const waiting = detail.crew.filter((member) => !member.you && !member.submitted);
  return (
    <Card title="Finish the job">
      {ready ? (
        <p className="text-sm text-muted-foreground">Everything needed is in. Submit when you are done.</p>
      ) : (
        <>
          <p className="text-sm font-medium" id="before-submit">
            Before you can submit
          </p>
          <ul aria-labelledby="before-submit" className="list-disc pl-5 text-sm text-muted-foreground" data-testid="before-submit">
            {detail.beforeSubmit.map((gap, index) => (
              <li key={index}>{gap}</li>
            ))}
          </ul>
          {hints.map((hint) => (
            <p key={hint} className="text-sm text-muted-foreground" data-testid="finish-elsewhere">
              {hint}
            </p>
          ))}
        </>
      )}
      {incomplete ? <TextBox label="What could not be finished, and why?" value={note} onChange={setNote} testId="incomplete-note" /> : null}
      <Action
        busy={busy === "submit"}
        disabled={incomplete ? note.trim().length < 3 : !ready}
        testId="submit"
        onPress={() =>
          void act("submit", async () => {
            await actions.submit({ incomplete, note: incomplete ? note : undefined });
            clearNote();
          })
        }
      >
        {incomplete ? "Submit as incomplete" : "Submit job"}
      </Action>
      <button type="button" className="min-h-11 text-sm font-medium text-brand-300" onClick={() => setIncomplete((value) => !value)} data-testid="toggle-incomplete">
        {incomplete ? "Everything was finished after all" : "Something could not be finished"}
      </button>
      <p className="text-xs text-muted-foreground">
        Submitting also checks you out if you are still on the clock.{waiting.length ? ` ${names(waiting)} ${waiting.length === 1 ? "reports" : "report"} their own part.` : ""}
      </p>
      <Problem message={problem} />
    </Card>
  );
}

const names = (crew: Detail["crew"]) => new Intl.ListFormat("en-US").format(crew.map((member) => member.name));

/** What happens now that this cleaner has reported: waiting on a teammate, or with the office. Never an approval or a payment. */
function Submitted({ data, detail, children }: { data: VisitData; detail: Detail; children?: ReactNode }) {
  const waiting = detail.crew.filter((member) => !member.you && !member.submitted);
  if (waiting.length)
    return (
      <Notice tone="good" title={`Your part is submitted. Waiting for ${names(waiting)}`} testId="state-submitted">
        Thanks, {data.cleanerFirstName}. The office reviews the visit once everyone on it has reported. {children}
      </Notice>
    );
  return (
    <Notice tone="good" title="Submitted for review" testId="state-submitted">
      Thanks, {data.cleanerFirstName}. {children ?? "The office will review the visit."}
    </Notice>
  );
}

/**
 * Arriving, and on the full job leaving: the two things a cleaner does on the clock. `clock` adds the check-out, which a
 * focused link has no part in.
 */
export function CheckIn({ detail, clock = false, children }: { detail: Detail; clock?: boolean; children?: ReactNode }) {
  const actions = useVisitActions();
  const { busy, problem, act } = useAct();
  const still = useStill();
  const Section = still ? "div" : "section";
  const Title = still ? "p" : "h2";
  const arrived = detail.checkedInAt !== null;
  const button = "min-h-12 w-full rounded-xl px-4 text-base font-semibold text-white disabled:opacity-60 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-500";
  return (
    <Section className="grid gap-3 rounded-2xl border border-success/45 bg-success/[0.09] px-5 py-4">
      <div className="grid gap-1">
        <Title className="text-sm font-semibold text-strong">{clock ? "Check in and check out" : "Check in"}</Title>
        <p className="text-xs leading-snug text-success-foreground">
          {arrived ? (clock ? "Check out when you leave. Submitting the job checks you out too." : "You’re checked in. Submitting the job checks you out.") : "Check in when you arrive. Your phone may ask to share your location once, for this check-in. It is not tracked, and check-in works either way."}
        </p>
      </div>
      {arrived ? (
        <p className="flex min-h-12 items-center justify-center gap-2 rounded-xl bg-success/25 px-4 text-base font-semibold text-success-foreground" data-testid="checked-in">
          <Check aria-hidden className="size-5" />
          Checked in at {clockIn(detail.timezone)(detail.checkedInAt!)}
        </p>
      ) : (
        <button type="button" aria-busy={busy === "check-in"} disabled={busy !== null} data-testid="check-in" onClick={() => void act("check-in", async () => actions.checkIn(await position()))} className={cn(button, "bg-[#047857] active:bg-[#065f46]")}>
          {busy === "check-in" ? "Working…" : "Check in"}
        </button>
      )}
      {clock && arrived && detail.time?.openWork ? (
        <button type="button" aria-busy={busy === "out"} disabled={busy !== null} data-testid="check-out" onClick={() => void act("out", async () => actions.checkOut(await position()))} className={cn(button, "bg-brand-500 active:bg-brand-600")}>
          {busy === "out" ? "Working…" : "Check out"}
        </button>
      ) : null}
      {arrived ? null : children}
      <Problem message={problem} />
    </Section>
  );
}

const FOCUS_TITLE = { checklist: "Your checklist", before: "Before photos", after: "After photos" } as const;

/**
 * The visit's card: a violet band with whose job this is and which service, then the facts. How far the checklist is
 * closes it (ProgressStrip). `title` says which page this is; the service is the page's one heading.
 */
function VisitHeader({ data, detail, title }: { data: VisitData; detail: Detail; title: string }) {
  // As the page's plain header does: inside a still it is drawn without a landmark or a heading.
  const still = useStill();
  const Header = still ? "div" : "header";
  const Title = still ? "p" : "h1";
  const address = detail.address;
  const works = detail.checklist.length > 0;
  const hello = data.state === "submitted" ? null : detail.checkedInAt === null ? `check in when you arrive${works ? ", then work through every line" : ""}` : works ? "work through every line below" : null;
  return (
    <Header>
      <div className="grid gap-1.5 bg-gradient-to-br from-[#5a2bdc] via-[#6838ef] to-[#8557ff] px-5 py-4 text-white">
        <p className="text-xs font-semibold text-white/85">
          <span data-testid="company">{data.company}</span> · {title}
        </p>
        <Title className="flex items-start gap-2 text-xl leading-tight font-bold tracking-tight">
          <Sparkles aria-hidden className="mt-0.5 size-5 shrink-0" />
          <span className="min-w-0 break-words">{detail.serviceType}</span>
        </Title>
        {hello ? (
          <p className="text-sm leading-snug text-white/90">
            Hi {data.cleanerFirstName}, {hello}.
          </p>
        ) : null}
      </div>
      <div className={cn("grid gap-2 border-x border-brand-500/25 bg-card px-5 pt-4 text-sm text-strong", works ? "pb-2" : "rounded-b-2xl border-b pb-4")}>
        <p className="flex items-start gap-2">
          <Clock aria-hidden className="mt-0.5 size-4 shrink-0 text-brand-300" />
          <span className="min-w-0">
            <span className="sr-only">When: </span>
            {detail.when} · {detail.duration}
          </span>
        </p>
        {address ? (
          <p className="flex items-start gap-2">
            <MapPin aria-hidden className="mt-0.5 size-4 shrink-0 text-brand-300" />
            <span className="min-w-0 break-words">
              <span className="sr-only">Where: </span>
              {`${address.line1}${address.line2 ? `, ${address.line2}` : ""}, ${address.city}`}
            </span>
          </p>
        ) : null}
        {detail.customerFirstName ? <p className="text-muted-foreground">Customer: {detail.customerFirstName}</p> : null}
        {detail.place?.length ? <p className="text-xs text-muted-foreground">{detail.place.join(" · ")}</p> : null}
        {detail.extras?.length ? <p className="text-xs break-words text-muted-foreground">Added to this visit: {detail.extras.join(", ")}</p> : null}
      </div>
    </Header>
  );
}

/** Whoever opens the page sees the visit first, then how far its checklist is, which stays in view as they work. */
function VisitPage({ data, detail, title, children }: { data: VisitData; detail: Detail; title: string; children: ReactNode }) {
  return (
    <Page company={data.company} title={title} header={<VisitHeader data={data} detail={detail} title={title} />} strip={detail.checklist.length ? <ProgressStrip totals={totalsOf(detail.checklist)} service={detail.serviceType} /> : null}>
      {children}
    </Page>
  );
}

/**
 * A page for one task, opened from its own text: the checklist, before photos or after photos. It shows when
 * and where the job is, the check-in, and that task. The way in and the pay stay on the job link.
 */
function Focused({ data, detail }: { data: VisitData & { focus: NonNullable<VisitData["focus"]> }; detail: Detail }) {
  const which = data.focus.purpose === "checklist" ? "checklist" : data.focus.photoKind === "after" ? "after" : "before";
  const submitted = data.state === "submitted";
  const checkedIn = detail.checkedInAt !== null;
  const canFinish = data.focus.allowed.includes("complete");
  return (
    <VisitPage data={data} detail={detail} title={FOCUS_TITLE[which]}>
      {detail.returned && !submitted ? <SentBack note={detail.returned.note} here={canFinish} /> : null}
      {submitted ? <Submitted data={data} detail={detail} /> : <CheckIn detail={detail} />}
      {checkedIn ? (
        which === "checklist" ? (
          <Checklist detail={detail} locked={submitted} areaKinds={[]} />
        ) : (
          <>
            <Photos kind={which} photos={detail.photos[which]} required={detail.required[which]} each={detail.required.each} locked={submitted} title={FOCUS_TITLE[which]} />
            <AreaPhotos detail={detail} kind={which} locked={submitted} />
          </>
        )
      ) : (
        <Notice tone="neutral" title={which === "checklist" ? "The checklist opens when you check in" : "Photos open when you check in"} testId="focus-locked" />
      )}
      {checkedIn && canFinish && !submitted ? <Finish detail={detail} focus={data.focus} /> : null}
    </VisitPage>
  );
}

/** Why the visit is open again: the office's own words, on every page the cleaner may open it from. */
function SentBack({ note, here }: { note: string; here: boolean }) {
  return (
    <Notice tone="warn" title="The office sent your report back" testId="report-returned">
      <p className="whitespace-pre-line text-strong">“{note}”</p>
      <p className="mt-1">Fix what it describes, then report the job done again {here ? "below" : "from your job link"}.</p>
    </Notice>
  );
}

/** The visit page. `view` picks the part a text linked to; the full page has all of it. */
export function VisitView({ data, view, back, timezone }: { data: VisitData; view: "job" | "delay" | "photos"; back?: ReactNode; timezone?: string }) {
  const actions = useVisitActions();
  const detail = data.detail;
  if (!detail) {
    const closed = CLOSED[data.state] ?? CLOSED.ended;
    return (
      <Page company={data.company} title="Your job">
        <Notice tone="neutral" title={closed.title} testId={`state-${data.state}`}>
          {closed.body}
        </Notice>
        {back}
      </Page>
    );
  }
  // A checklist or photos link opens only its own task, whichever address it was opened at.
  if (data.focus && data.focus.purpose !== "job") return <Focused data={{ ...data, focus: data.focus }} detail={detail} />;
  const submitted = data.state === "submitted";
  const checkedIn = detail.checkedInAt !== null;
  const toVisit = (
    <Link href={actions.visitHref} className="text-sm font-semibold text-brand-300" data-testid="back-to-job">
      ← Back to your job
    </Link>
  );

  if (view === "delay") {
    return (
      <Page company={data.company} title="Running late or can't make it">
        <p className="text-sm text-muted-foreground">Your job: {detail.when}.</p>
        <Delay detail={detail} />
        {toVisit}
      </Page>
    );
  }
  if (view === "photos") {
    return (
      <Page company={data.company} title="Job photos">
        <p className="text-sm text-muted-foreground">Your job: {detail.when}.</p>
        {checkedIn ? (
          <>
            <Photos kind="before" photos={detail.photos.before} required={detail.required.before} each={detail.required.each} locked={submitted} title="Before photos" />
            <Photos kind="after" photos={detail.photos.after} required={detail.required.after} each={detail.required.each} locked={submitted} title="After photos" />
            <AreaPhotos detail={detail} kind="both" locked={submitted} />
          </>
        ) : (
          <Notice tone="warn" title="Check in first">
            Photos open once you have checked in on your job page.
          </Notice>
        )}
        {toVisit}
      </Page>
    );
  }

  const address = detail.address;
  const mapQuery = address ? encodeURIComponent(`${address.line1}, ${address.city}, ${address.region} ${address.postalCode}`) : "";
  return (
    <VisitPage data={data} detail={detail} title={`Your job${detail.customerFirstName ? ` for ${detail.customerFirstName}` : ""}`}>
      {back}
      {detail.returned && !submitted ? <SentBack note={detail.returned.note} here /> : null}
      {submitted ? (
        <Submitted data={data} detail={detail}>
          This is not an approval and does not mean payment has been made. If the office or Quality asks for more photos, add them below.
        </Submitted>
      ) : (
        <>
          <BeforeArrival detail={detail} />
          <CheckIn detail={detail} clock>
            <Link href={actions.delayHref} className="text-sm font-semibold text-brand-300" data-testid="to-delay">
              Running late or can&apos;t make it?
            </Link>
          </CheckIn>
        </>
      )}
      <Card>
        {detail.mustFinishBy ? <Row label="Must finish by">{detail.mustFinishBy}</Row> : null}
        <Row label="Your role">{detail.role}</Row>
        {detail.estimatedPay ? <Row label="Estimated pay">{detail.estimatedPay}</Row> : null}
        {detail.crew.length > 1 ? <Row label="Crew">{detail.crew.map((member) => `${member.name}${member.you ? " (you)" : ""}`).join(", ")}</Row> : null}
      </Card>
      <Card title="Where">
        {address ? (
          <>
            <p className="text-sm font-medium" data-testid="address">
              {address.line1}
              {address.line2 ? `, ${address.line2}` : ""}
              <br />
              {address.city}, {address.region} {address.postalCode}
            </p>
            <a className="text-sm font-semibold text-brand-300" href={`https://www.google.com/maps/search/?api=1&query=${mapQuery}`} target="_blank" rel="noreferrer noopener">
              Open in maps
            </a>
          </>
        ) : (
          <p className="text-sm text-muted-foreground">No address is on file. Contact the office.</p>
        )}
        <p className="text-sm">
          <span className="text-muted-foreground">Getting in: </span>
          {detail.accessInstructions ?? "No access instructions on file."}
        </p>
        {detail.customerAccess ? (
          <p className="text-sm whitespace-pre-line" data-testid="customer-access">
            <span className="text-muted-foreground">From the customer: </span>
            {detail.customerAccess}
          </p>
        ) : null}
        {detail.parking ? (
          <p className="text-sm">
            <span className="text-muted-foreground">Parking: </span>
            {detail.parking}
          </p>
        ) : null}
        {(
          [
            ["Entry rules", detail.site?.entryRules],
            ["Storage", detail.site?.storage],
            ["Equipment", detail.site?.equipment],
            ["Safety", detail.site?.safety],
          ] as const
        ).map(([label, words]) =>
          words ? (
            <p key={label} className="text-sm whitespace-pre-line">
              <span className="text-muted-foreground">{label}: </span>
              {words}
            </p>
          ) : null,
        )}
      </Card>
      <Card title={`${detail.serviceType} · scope`}>
        <p className="text-sm whitespace-pre-line">{detail.scope}</p>
        {detail.instructions ? (
          <p className="text-sm whitespace-pre-line">
            <span className="text-muted-foreground">Instructions: </span>
            {detail.instructions}
          </p>
        ) : null}
        {detail.crewNotes ? (
          <p className="text-sm whitespace-pre-line">
            <span className="text-muted-foreground">Notes for the crew: </span>
            {detail.crewNotes}
          </p>
        ) : null}
      </Card>
      {detail.guidance?.length ? (
        <Card title="Company standards for this visit">
          {detail.guidance.map((item) => (
            <div key={item.title} className="grid gap-0.5">
              <p className="text-sm font-semibold text-strong">{item.title}</p>
              <p className="text-sm whitespace-pre-line">{item.text}</p>
            </div>
          ))}
        </Card>
      ) : null}

      <TimeCard detail={detail} timezone={timezone} />

      {checkedIn ? (
        <>
          <Photos kind="before" photos={detail.photos.before} required={detail.required.before} each={detail.required.each} locked={submitted} title="Before photos" />
          <Checklist detail={detail} locked={submitted} areaKinds={["before", "after"]} />
          <Photos kind="after" photos={detail.photos.after} required={detail.required.after} each={detail.required.each} locked={false} title="After photos" />
          {submitted ? null : <Finish detail={detail} />}
        </>
      ) : null}
      <IssueCard detail={detail} />
      <SuggestCard />
    </VisitPage>
  );
}

export { fmt };
