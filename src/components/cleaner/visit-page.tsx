"use client";

/**
 * One visit for the cleaner doing it, the same page whether they came by a task link or signed in to My Work:
 * Accept → Instructions → Check in → Complete → Submit. Everything it does goes through `useVisitActions()`.
 *
 * Nothing here claims to work offline. A photo is "Received" only once the server has recorded it; until then it
 * says what it is doing, and a failed one can be sent again without being recorded twice.
 */
import type { FunctionReturnType } from "convex/server";
import Link from "next/link";
import { useRef, useState, type ReactNode } from "react";

import { InputNotice } from "@/lib/app/request-error";

import type { api } from "../../../convex/_generated/api";
import type { Id } from "../../../convex/_generated/dataModel";
import { Action, Card, Notice, Page, Problem, problemWords, Row, TextBox, useDraft } from "./shell";
import { fmt, zoned } from "./time";
import { useVisitActions, type IssueCategory, type PhotoKind, type Urgency } from "./visit-actions";

export type Detail = NonNullable<FunctionReturnType<typeof api.links.job>["detail"]>;
export type VisitData = { company: string; cleanerFirstName: string; state: string; detail: Detail | null; focus?: { purpose: "job" | "checklist" | "photos"; photoKind: "before" | "after" | null; allowed: string[] } };

export const CLOSED: Record<string, { title: string; body: string }> = {
  ended: { title: "You are no longer on this job", body: "This link has been closed. If you think that is a mistake, contact the office." },
  expired: { title: "This link has run out", body: "The job's time has passed. Contact the office if you still need to add something." },
  job_cancelled: { title: "This job was cancelled", body: "The visit is no longer happening." },
  closed: { title: "This job is closed", body: "Nothing more is needed from you here." },
};

/** Runs one action, shows why if it is refused, and never runs two at once. */
export function useAct() {
  const [busy, setBusy] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const act = async (name: string, run: () => Promise<unknown>): Promise<boolean> => {
    if (busy) return false;
    setBusy(name);
    setProblem(null);
    try {
      await run();
      return true;
    } catch (error) {
      setProblem(problemWords(error));
      return false;
    } finally {
      setBusy(null);
    }
  };
  return { busy, problem, act, setProblem };
}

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

// ── Photos ────────────────────────────────────────────────────────────────────────────────────────

type Upload = { key: string; name: string; state: "uploading" | "recording" | "failed"; percent: number; file: File; problem?: string };

/** Sends a file with progress. fetch has none, so this is the one place XMLHttpRequest is used. */
function sendFile(url: string, file: File, progress: (percent: number) => void): Promise<Id<"_storage">> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("POST", url);
    xhr.setRequestHeader("Content-Type", file.type || "image/jpeg");
    xhr.upload.onprogress = (event) => {
      if (event.lengthComputable) progress(Math.round((event.loaded / event.total) * 100));
    };
    xhr.onload = () => {
      if (xhr.status < 200 || xhr.status >= 300) return reject(new InputNotice("The photo didn’t upload. Try again."));
      try {
        resolve((JSON.parse(xhr.responseText) as { storageId: Id<"_storage"> }).storageId);
      } catch {
        reject(new InputNotice("The photo didn’t upload. Try again."));
      }
    };
    xhr.onerror = () => reject(new InputNotice("The photo didn’t upload: no connection. Try again when you have signal."));
    xhr.send(file);
  });
}

/**
 * Photo upload. Each photo gets a key from the file itself, so a retry after a dropped connection, or choosing
 * the same photo again after reopening the page, is recorded once. A photo shows "Received" only when it comes
 * back from the server.
 */
export function Photos({ kind, itemId, photos, required, locked, title }: { kind: PhotoKind; itemId?: Id<"checklistItems">; photos: Detail["photos"]["before"]; required?: number; locked: boolean; title: string }) {
  const actions = useVisitActions();
  const [uploads, setUploads] = useState<Upload[]>([]);
  const [removeProblem, setRemoveProblem] = useState<string | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const patch = (key: string, change: Partial<Upload>) => setUploads((list) => list.map((row) => (row.key === key ? { ...row, ...change } : row)));

  const send = async (entry: Upload) => {
    setUploads((list) => [...list.filter((row) => row.key !== entry.key), { ...entry, state: "uploading", percent: 0, problem: undefined }]);
    try {
      const url = await actions.uploadUrl(kind);
      const storageId = await sendFile(url, entry.file, (percent) => patch(entry.key, { percent }));
      patch(entry.key, { state: "recording", percent: 100 });
      await actions.attach({ storageId, kind, clientKey: entry.key, itemId });
      setUploads((list) => list.filter((row) => row.key !== entry.key));
    } catch (error) {
      patch(entry.key, { state: "failed", problem: problemWords(error) });
    }
  };

  const choose = (files: FileList | null) => {
    for (const file of Array.from(files ?? [])) {
      void send({ key: `${kind}:${itemId ?? ""}:${file.name}:${file.size}:${file.lastModified}`.slice(0, 80), name: file.name, state: "uploading", percent: 0, file });
    }
    if (input.current) input.current.value = "";
  };

  const short = required ? Math.max(0, required - photos.length) : 0;
  return (
    <Card title={title}>
      {required ? (
        <p className="text-sm text-muted-foreground" data-testid={`${kind}-count`}>
          {photos.length} received{short > 0 ? `, ${short} more needed` : ""}
        </p>
      ) : null}
      {photos.length > 0 ? (
        <ul className="grid grid-cols-3 gap-2">
          {photos.map((entry) => (
            <li key={entry.id} className="relative aspect-square overflow-hidden rounded-xl border border-border bg-muted">
              {/* A stored upload at an address the app does not control, so the image optimizer is not used. */}
              {/* eslint-disable-next-line @next/next/no-img-element */}
              {entry.url ? <img src={entry.url} alt={`${kind} photo by ${entry.by}`} className="h-full w-full object-cover" /> : null}
              <span className="absolute bottom-1 left-1 rounded-full bg-black/70 px-2 py-0.5 text-[11px] text-white">Received</span>
              {entry.mine && !locked ? (
                <button type="button" onClick={() => {
                    setRemoveProblem(null);
                    void actions.remove(entry.id).catch((error: unknown) => setRemoveProblem(problemWords(error)));
                  }} className="absolute top-1 right-1 rounded-full bg-black/70 px-2 py-0.5 text-xs text-white" aria-label="Remove photo">
                  Remove
                </button>
              ) : null}
            </li>
          ))}
        </ul>
      ) : null}
      {removeProblem ? (
        <p role="alert" className="text-sm text-destructive-foreground">
          {removeProblem}
        </p>
      ) : null}
      {uploads.length > 0 ? (
        <ul className="flex flex-col gap-1" aria-live="polite">
          {uploads.map((entry) => (
            <li key={entry.key} className="flex flex-col gap-1 rounded-lg border border-border px-3 py-2 text-sm" data-testid="upload">
              <div className="flex items-center justify-between gap-2">
                <span className="truncate">{entry.name}</span>
                {entry.state === "uploading" ? (
                  <span className="shrink-0 text-muted-foreground">Sending {entry.percent}%</span>
                ) : entry.state === "recording" ? (
                  <span className="shrink-0 text-muted-foreground">Sent, recording…</span>
                ) : (
                  <button type="button" className="shrink-0 font-semibold text-brand-600" onClick={() => void send(entry)}>
                    Not received. Try again
                  </button>
                )}
              </div>
              {entry.state === "uploading" ? (
                <div className="h-1 overflow-hidden rounded bg-muted" role="progressbar" aria-valuenow={entry.percent} aria-valuemin={0} aria-valuemax={100} aria-label={`Sending ${entry.name}`}>
                  <div className="h-full bg-brand-500" style={{ width: `${entry.percent}%` }} />
                </div>
              ) : null}
              {entry.problem ? <span className="text-xs text-red-600">{entry.problem}</span> : null}
            </li>
          ))}
        </ul>
      ) : null}
      {uploads.length > 0 ? <p className="text-xs text-muted-foreground">Photos need a connection. Keep this page open until each one says Received.</p> : null}
      {locked ? null : (
        <label className="flex min-h-12 w-full cursor-pointer items-center justify-center rounded-xl border border-border bg-background px-4 text-base font-semibold active:bg-muted">
          Add photos
          <input ref={input} data-testid={`${kind}-input`} type="file" accept="image/*" multiple className="sr-only" onChange={(event) => choose(event.target.files)} />
        </label>
      )}
    </Card>
  );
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

// ── Checklist ─────────────────────────────────────────────────────────────────────────────────────

/**
 * The visit's checklist, as it was copied for this visit. Every item is done, skipped with a reason, or left; the
 * screen's last known state goes with each change, so a teammate's newer answer is reported, never overwritten.
 */
export function Checklist({ detail, locked }: { detail: Detail; locked: boolean }) {
  const actions = useVisitActions();
  const { busy, problem, act } = useAct();
  const [skipping, setSkipping] = useState<string | null>(null);
  const [reason, setReason] = useState("");
  if (detail.checklist.length === 0) {
    return (
      <Card title="Checklist">
        <p className="text-sm text-muted-foreground">No checklist was set for this job. Work from the scope above.</p>
      </Card>
    );
  }
  const answered = detail.checklist.filter((item) => item.state !== "pending").length;
  return (
    <Card title={`Checklist · ${answered} of ${detail.checklist.length}`}>
      <ul className="flex flex-col divide-y divide-border">
        {detail.checklist.map((item, index) => {
          const itemPhotos = detail.photos.item.filter((entry) => entry.itemId === item.id);
          return (
            <li key={item.id} className="flex flex-col gap-2 py-3" data-testid={`item-${index}`}>
              {item.section && detail.checklist[index - 1]?.section !== item.section ? <p className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">{item.section}</p> : null}
              <div className="flex items-start justify-between gap-3">
                <div className="flex flex-col">
                  <span className={`text-sm font-medium ${item.state === "skipped" ? "line-through" : ""}`}>{item.label}</span>
                  {item.instruction ? <span className="text-xs text-muted-foreground">{item.instruction}</span> : null}
                  {item.state === "done" ? <span className="text-xs text-muted-foreground">Done by {item.by}</span> : null}
                  {item.state === "skipped" ? (
                    <span className="text-xs text-muted-foreground">
                      Not applicable or skipped by {item.by}: {item.skipReason}
                    </span>
                  ) : null}
                  {item.requiresPhoto && item.state === "pending" ? <span className="text-xs text-muted-foreground">Needs a photo</span> : null}
                </div>
                {locked ? null : item.state === "pending" ? (
                  <div className="flex shrink-0 gap-2">
                    <button
                      type="button"
                      className="min-h-10 rounded-lg border border-border px-3 text-sm"
                      onClick={() => {
                        setSkipping(item.id);
                        setReason("");
                      }}
                      data-testid={`skip-${index}`}
                    >
                      N/A
                    </button>
                    <button type="button" disabled={busy !== null} className="min-h-10 rounded-lg bg-brand-500 px-3 text-sm font-semibold text-white disabled:opacity-50" onClick={() => void act(item.id, () => actions.setItem({ itemId: item.id, state: "done", expected: item.state }))} data-testid={`done-${index}`}>
                      Done
                    </button>
                  </div>
                ) : (
                  <button type="button" disabled={busy !== null} className="min-h-10 shrink-0 rounded-lg border border-border px-3 text-sm" onClick={() => void act(item.id, () => actions.setItem({ itemId: item.id, state: "pending", expected: item.state }))}>
                    Undo
                  </button>
                )}
              </div>
              {item.requiresPhoto ? <Photos kind="item" itemId={item.id} photos={itemPhotos} locked={locked} title="Photo for this item" /> : null}
              {skipping === item.id ? (
                <div className="flex flex-col gap-2">
                  <TextBox label="Why doesn't this apply, or why is it skipped?" value={reason} onChange={setReason} testId="skip-reason" />
                  <div className="flex gap-2">
                    <Action kind="secondary" onPress={() => setSkipping(null)}>
                      Cancel
                    </Action>
                    <Action
                      busy={busy === item.id}
                      testId="confirm-skip"
                      onPress={() =>
                        void act(item.id, async () => {
                          await actions.setItem({ itemId: item.id, state: "skipped", skipReason: reason, expected: item.state });
                          setSkipping(null);
                        })
                      }
                    >
                      Save
                    </Action>
                  </div>
                </div>
              ) : null}
            </li>
          );
        })}
      </ul>
      <Problem message={problem} />
    </Card>
  );
}

// ── Time ──────────────────────────────────────────────────────────────────────────────────────────

const clock = (at: number) => new Intl.DateTimeFormat("en-US", { hour: "numeric", minute: "2-digit" }).format(new Date(at));
const minutesWords = (minutes: number) => (minutes >= 60 ? `${Math.floor(minutes / 60)} h ${minutes % 60} min` : `${minutes} min`);
const CORRECTION_STATUS = { pending: "Waiting for the office", approved: "Approved", declined: "Declined", withdrawn: "Withdrawn" } as const;

/** Local date and time inputs for a moment, on the phone's own clock. */
function localParts(at: number) {
  const d = new Date(at);
  const pad = (n: number) => String(n).padStart(2, "0");
  return { date: `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`, time: `${pad(d.getHours())}:${pad(d.getMinutes())}` };
}

/**
 * The cleaner's own time on this visit: check-out, breaks, back on site, and asking the office to correct a time.
 * A time record is not pay. Nothing is deducted automatically and nothing changes without the office.
 */
export function TimeCard({ detail, timezone }: { detail: Detail; timezone?: string }) {
  const actions = useVisitActions();
  const { busy, problem, act } = useAct();
  const [correcting, setCorrecting] = useState(false);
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
      <div className="grid grid-cols-2 gap-2">
        {time.openWork ? (
          <>
            <Action kind="secondary" busy={busy === "break"} testId="break" onPress={() => void act("break", () => actions.setBreak(!time.openBreak))}>
              {time.openBreak ? "End break" : "Start break"}
            </Action>
            <Action kind="secondary" busy={busy === "out"} testId="check-out" onPress={() => void act("out", async () => actions.checkOut(await position()))}>
              Check out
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
        <button type="button" className="self-start text-sm font-semibold text-brand-600" onClick={() => setCorrecting(true)} data-testid="ask-correction">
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
  const startDefault = localParts(chosen?.startedAt ?? detail.startsAt);
  const endDefault = localParts(chosen?.endedAt ?? chosen?.startedAt ?? detail.startsAt);
  const [startDate, setStartDate] = useState(startDefault.date);
  const [startTime, setStartTime] = useState(startDefault.time);
  const [endDate, setEndDate] = useState(endDefault.date);
  const [endTime, setEndTime] = useState(endDefault.time);
  const [changeStart, setChangeStart] = useState(false);
  const [changeEnd, setChangeEnd] = useState(true);
  const [reason, setReason] = useState("");
  const tz = timezone ?? Intl.DateTimeFormat().resolvedOptions().timeZone;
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
            <a href={`tel:${safety.phone.replace(/[^\d+]/g, "")}`} className="mt-1 inline-block font-semibold text-brand-600">
              Call {safety.phone}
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
              <Link href={actions.delayHref} className="font-semibold text-brand-600">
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

export function Finish({ detail }: { detail: Detail }) {
  const actions = useVisitActions();
  const { busy, problem, act } = useAct();
  const [incomplete, setIncomplete] = useState(false);
  const [note, setNote, clearNote] = useDraft(`finish.${actions.draftKey}`);
  const ready = detail.beforeSubmit.length === 0;
  return (
    <Card title="Finish the job">
      {ready ? (
        <p className="text-sm text-muted-foreground">Everything needed is in. Submit when you are done.</p>
      ) : (
        <ul className="list-disc pl-5 text-sm text-muted-foreground" data-testid="before-submit">
          {detail.beforeSubmit.map((gap) => (
            <li key={gap}>{gap}</li>
          ))}
        </ul>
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
      <button type="button" className="text-sm font-medium text-brand-600" onClick={() => setIncomplete((value) => !value)} data-testid="toggle-incomplete">
        {incomplete ? "Everything was finished after all" : "Something could not be finished"}
      </button>
      <p className="text-xs text-muted-foreground">Submitting also checks you out if you are still on the clock.</p>
      <Problem message={problem} />
    </Card>
  );
}

export function CheckIn({ detail, children }: { detail: Detail; children?: ReactNode }) {
  const actions = useVisitActions();
  const { busy, problem, act } = useAct();
  if (detail.checkedInAt !== null) return <Notice tone="good" title="Checked in" testId="checked-in" />;
  return (
    <Card title="When you arrive">
      <Action busy={busy === "check-in"} testId="check-in" onPress={() => void act("check-in", async () => actions.checkIn(await position()))}>
        Check in
      </Action>
      <p className="text-xs text-muted-foreground">Your phone may ask to share your location once, for this check-in. It is not tracked, and check-in works either way.</p>
      {children}
      <Problem message={problem} />
    </Card>
  );
}

const FOCUS_TITLE = { checklist: "Your checklist", before: "Before photos", after: "After photos" } as const;

/**
 * A page for one task, opened from its own text: the checklist, before photos or after photos. It shows when
 * and where the job is, the check-in, and that task. The way in and the pay stay on the job link.
 */
function Focused({ data, detail }: { data: VisitData & { focus: NonNullable<VisitData["focus"]> }; detail: Detail }) {
  const which = data.focus.purpose === "checklist" ? "checklist" : data.focus.photoKind === "after" ? "after" : "before";
  const submitted = data.state === "submitted";
  const checkedIn = detail.checkedInAt !== null;
  const canFinish = data.focus.allowed.includes("complete");
  const address = detail.address;
  return (
    <Page company={data.company} title={FOCUS_TITLE[which]}>
      {submitted ? (
        <Notice tone="good" title="Submitted for review" testId="state-submitted">
          Thanks, {data.cleanerFirstName}. The office will review the visit.
        </Notice>
      ) : null}
      <Card>
        <Row label="When">{detail.when}</Row>
        {address ? <Row label="Where">{`${address.line1}${address.line2 ? `, ${address.line2}` : ""}, ${address.city}`}</Row> : null}
        {detail.place?.length ? <Row label="The place">{detail.place.join(" · ")}</Row> : null}
      </Card>
      {submitted ? null : <CheckIn detail={detail} />}
      {checkedIn ? (
        which === "checklist" ? (
          <Checklist detail={detail} locked={submitted} />
        ) : (
          <Photos kind={which} photos={detail.photos[which]} required={detail.required[which]} locked={submitted} title={FOCUS_TITLE[which]} />
        )
      ) : (
        <Notice tone="neutral" title={which === "checklist" ? "The checklist opens when you check in" : "Photos open when you check in"} testId="focus-locked" />
      )}
      {checkedIn && canFinish && !submitted ? <Finish detail={detail} /> : null}
    </Page>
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
    <Link href={actions.visitHref} className="text-sm font-semibold text-brand-600" data-testid="back-to-job">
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
            <Photos kind="before" photos={detail.photos.before} required={detail.required.before} locked={submitted} title="Before photos" />
            <Photos kind="after" photos={detail.photos.after} required={detail.required.after} locked={submitted} title="After photos" />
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
    <Page company={data.company} title={`Your job${detail.customerFirstName ? ` for ${detail.customerFirstName}` : ""}`}>
      {back}
      {detail.returned && !submitted ? (
        <Notice tone="warn" title="The office sent your report back" testId="report-returned">
          <p className="whitespace-pre-line text-strong">“{detail.returned.note}”</p>
          <p className="mt-1">Fix what it describes, then report the job done again below.</p>
        </Notice>
      ) : null}
      {submitted ? (
        <Notice tone="good" title="Submitted for review" testId="state-submitted">
          Thanks, {data.cleanerFirstName}. The visit is reviewed next. This is not an approval and does not mean payment has been made. If the office or Quality asks for more photos, add them below.
        </Notice>
      ) : null}
      <Card>
        <Row label="When">{detail.when}</Row>
        <Row label="How long">{detail.duration}</Row>
        {detail.mustFinishBy ? <Row label="Must finish by">{detail.mustFinishBy}</Row> : null}
        {detail.place?.length ? <Row label="The place">{detail.place.join(" · ")}</Row> : null}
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
            <a className="text-sm font-semibold text-brand-600" href={`https://www.google.com/maps/search/?api=1&query=${mapQuery}`} target="_blank" rel="noreferrer noopener">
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

      {submitted ? null : (
        <CheckIn detail={detail}>
          <Link href={actions.delayHref} className="text-sm font-semibold text-brand-600" data-testid="to-delay">
            Running late or can&apos;t make it?
          </Link>
        </CheckIn>
      )}
      <TimeCard detail={detail} timezone={timezone} />

      {checkedIn ? (
        <>
          <Photos kind="before" photos={detail.photos.before} required={detail.required.before} locked={submitted} title="Before photos" />
          <Checklist detail={detail} locked={submitted} />
          <Photos kind="after" photos={detail.photos.after} required={detail.required.after} locked={false} title="After photos" />
          {submitted ? null : <Finish detail={detail} />}
        </>
      ) : null}
      <IssueCard detail={detail} />
      <SuggestCard />
    </Page>
  );
}

export { fmt };
