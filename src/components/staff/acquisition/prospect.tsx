"use client";

/**
 * One prospect, in a side panel (convex/acquisitionWorkspace.ts detail). What they told us, the appointment and its
 * history, the AI call brief (inferences labelled), the commercial record, notes, tasks, the timeline and account
 * status. Every action is checked again on the server.
 */
import { useMutation, useQuery } from "convex/react";
import { useState } from "react";

import { FormError, useRun } from "@/components/app/form";
import { RefreshCw, Sparkles } from "@/components/icons";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Sheet, SheetPopup, SheetTitle } from "@/components/ui/sheet";
import { Textarea } from "@/components/ui/textarea";
import { Detail, formatWhen } from "@/components/staff/ui";
import { cn } from "@/lib/utils";

import { api } from "../../../../convex/_generated/api";
import type { Id } from "../../../../convex/_generated/dataModel";
import { SYNC_WORDS, when } from "./shared";

type DetailData = NonNullable<ReturnType<typeof useQuery<typeof api.acquisitionWorkspace.detail>>>;

const JOB_WORDS: Record<string, string> = { queued: "Queued", working: "Working", completed: "Completed", needs_attention: "Needs attention", failed: "Failed" };
const APPT_WORDS: Record<string, string> = { scheduled: "Scheduled", cancelled: "Cancelled", completed: "Held", no_show: "No-show" };
const select = "h-9 w-full rounded-lg border border-input bg-background px-2.5 text-sm text-strong focus-visible:outline-2 focus-visible:outline-brand-500";
const toInput = (at: number | null) => (at ? new Date(at - new Date(at).getTimezoneOffset() * 60_000).toISOString().slice(0, 16) : "");
const fromInput = (text: string) => (text ? new Date(text).getTime() : null);

function Section({ title, children, action }: { title: string; children: React.ReactNode; action?: React.ReactNode }) {
  return (
    <section className="grid gap-3 border-b border-border px-5 py-5">
      <div className="flex items-center justify-between gap-2">
        <h3 className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">{title}</h3>
        {action}
      </div>
      {children}
    </section>
  );
}

function Brief({ data }: { data: DetailData }) {
  const request = useMutation(api.acquisitionWorkspace.requestBrief);
  const { run, busy, error } = useRun();
  const b = data.brief;
  const working = b?.state === "queued" || b?.state === "working";
  return (
    <Section
      title="Call brief"
      action={
        <Button size="xs" variant="outline" disabled={busy || working} onClick={() => void run(() => request({ prospectId: data.id }))}>
          <Sparkles className="size-3.5" aria-hidden /> {b ? "Refresh" : "Prepare brief"}
        </Button>
      }
    >
      <FormError message={error} />
      {!b ? (
        <p className="text-sm text-muted-foreground">No brief yet. It is prepared from what this prospect told us and what staff recorded.</p>
      ) : (
        <div className="grid gap-3 text-sm">
          <div className="flex items-center gap-2">
            <Badge variant={b.state === "completed" ? "success" : b.state === "failed" ? "error" : b.state === "needs_attention" ? "warning" : "info"}>{JOB_WORDS[b.state]}</Badge>
            {b.generatedAt ? <span className="text-xs text-muted-foreground">{formatWhen(b.generatedAt)}</span> : null}
          </div>
          {b.error ? <p className="text-warning-foreground">{b.error}</p> : null}
          <div>
            <p className="font-medium text-strong">What they actually told us</p>
            {b.facts.length ? (
              <ul className="mt-1 list-disc pl-5 text-muted-foreground">
                {b.facts.map((fact) => (
                  <li key={fact}>{fact}</li>
                ))}
              </ul>
            ) : (
              <p className="text-muted-foreground">Nothing recorded yet.</p>
            )}
          </div>
          {b.priority || b.workflows.length || b.openQuestions.length || b.setup.length ? (
            <div className="rounded-xl border border-dashed border-brand-500/40 bg-brand-500/[0.04] p-3">
              <p className="flex items-center gap-1.5 text-xs font-semibold text-brand-300">
                <Sparkles className="size-3.5" aria-hidden /> AI inference — check on the call
              </p>
              {b.priority ? <p className="mt-2 text-strong">Likely priority: {b.priority}</p> : null}
              {[
                ["Workflows to discuss", b.workflows],
                ["Questions still to answer", b.openQuestions],
                ["Migration or setup considerations", b.setup],
              ].map(([label, items]) =>
                (items as string[]).length ? (
                  <div key={label as string} className="mt-2">
                    <p className="text-xs font-medium text-muted-foreground">{label as string}</p>
                    <ul className="list-disc pl-5 text-strong">
                      {(items as string[]).map((item) => (
                        <li key={item}>{item}</li>
                      ))}
                    </ul>
                  </div>
                ) : null,
              )}
            </div>
          ) : null}
        </div>
      )}
    </Section>
  );
}

function Commercial({ data }: { data: DetailData }) {
  const save = useMutation(api.acquisitionWorkspace.saveOutcome);
  const attendance = useMutation(api.acquisitionWorkspace.recordAttendance);
  const followUp = useMutation(api.acquisitionWorkspace.scheduleFollowUp);
  const checkout = useMutation(api.acquisitionWorkspace.markCheckoutSent);
  const nurture = useMutation(api.acquisitionWorkspace.nurture);
  const lost = useMutation(api.acquisitionWorkspace.closeLost);
  const { run, busy, error } = useRun();
  const c = data.commercial;
  const [outcome, setOutcome] = useState(c.callOutcome ?? "");
  const [objections, setObjections] = useState(c.objections ?? "");
  const [next, setNext] = useState(c.nextAction ?? "");
  const [owner, setOwner] = useState<string>(c.ownerId ?? "");
  const [due, setDue] = useState(toInput(c.dueAt));
  const [ref, setRef] = useState(c.checkoutRef ?? "");
  const [reason, setReason] = useState<string>(data.lostReasons[0].key);
  const current = data.appointments.find((a) => a.current);
  const paid = data.stage === "customer_paid";
  const canRecord = current && current.status === "scheduled" && current.startAt !== null && current.startAt < data.now;
  return (
    <Section title="Outcome and next step">
      <FormError message={error} />
      {canRecord ? (
        <div className="flex flex-wrap items-center gap-2 rounded-xl border border-border bg-muted/40 p-3 text-sm">
          <span className="text-strong">Did the call happen?</span>
          <Button size="xs" variant="outline" disabled={busy} onClick={() => void run(() => attendance({ prospectId: data.id, attended: true }))}>
            Held
          </Button>
          <Button size="xs" variant="outline" disabled={busy} onClick={() => void run(() => attendance({ prospectId: data.id, attended: false }))}>
            No-show
          </Button>
          <span className="text-xs text-muted-foreground">A no-show is never assumed from the clock.</span>
        </div>
      ) : null}
      <label className="grid gap-1 text-sm">
        <span className="text-xs text-muted-foreground">Call outcome</span>
        <Textarea rows={2} value={outcome} onChange={(e) => setOutcome(e.target.value)} />
      </label>
      <label className="grid gap-1 text-sm">
        <span className="text-xs text-muted-foreground">Objections</span>
        <Textarea rows={2} value={objections} onChange={(e) => setObjections(e.target.value)} />
      </label>
      <div className="grid gap-2 sm:grid-cols-3">
        <label className="grid gap-1 text-sm sm:col-span-3">
          <span className="text-xs text-muted-foreground">Agreed next step</span>
          <Input value={next} onChange={(e) => setNext(e.target.value)} />
        </label>
        <label className="grid gap-1 text-sm">
          <span className="text-xs text-muted-foreground">Owner</span>
          <select className={select} value={owner} onChange={(e) => setOwner(e.target.value)}>
            <option value="">Unassigned</option>
            {data.staff.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </select>
        </label>
        <label className="grid gap-1 text-sm sm:col-span-2">
          <span className="text-xs text-muted-foreground">Due</span>
          <Input type="datetime-local" value={due} onChange={(e) => setDue(e.target.value)} />
        </label>
      </div>
      <div className="flex flex-wrap gap-2">
        <Button size="sm" disabled={busy} onClick={() => void run(() => save({ prospectId: data.id, callOutcome: outcome, objections, nextAction: next, ownerStaffId: (owner || null) as Id<"staff"> | null, nextActionDueAt: fromInput(due) }))}>
          Save
        </Button>
        {!paid ? (
          <Button size="sm" variant="outline" disabled={busy || !owner || !due || !next.trim()} onClick={() => void run(() => followUp({ prospectId: data.id, ownerStaffId: owner as Id<"staff">, dueAt: fromInput(due)!, nextAction: next }))}>
            Schedule follow-up
          </Button>
        ) : null}
      </div>
      {!paid ? (
        <div className="grid gap-2 border-t border-border pt-3">
          <div className="flex flex-wrap items-end gap-2">
            <label className="grid min-w-48 flex-1 gap-1 text-sm">
              <span className="text-xs text-muted-foreground">Checkout reference</span>
              <Input value={ref} onChange={(e) => setRef(e.target.value)} placeholder="The checkout link or id you sent" />
            </label>
            <Button size="sm" variant="outline" disabled={busy || !ref.trim()} onClick={() => void run(() => checkout({ prospectId: data.id, checkoutRef: ref }))}>
              Mark checkout sent
            </Button>
          </div>
          <div className="flex flex-wrap items-end gap-2">
            <Button size="sm" variant="outline" disabled={busy || !next.trim() || !due} onClick={() => void run(() => nurture({ prospectId: data.id, reason: next, contactAfter: fromInput(due)! }))}>
              Move to Nurture (reason = next step, date = due)
            </Button>
          </div>
          <div className="flex flex-wrap items-end gap-2">
            <label className="grid gap-1 text-sm">
              <span className="text-xs text-muted-foreground">Lost reason</span>
              <select className={select} value={reason} onChange={(e) => setReason(e.target.value)}>
                {data.lostReasons.map((r) => (
                  <option key={r.key} value={r.key}>
                    {r.label}
                  </option>
                ))}
              </select>
            </label>
            <Button size="sm" variant="ghost" disabled={busy} onClick={() => void run(() => lost({ prospectId: data.id, reason: reason as never, note: outcome }))}>
              Close as lost
            </Button>
          </div>
        </div>
      ) : (
        <p className="text-sm text-muted-foreground">Paid customer: sales sequences are stopped and the stage can’t move backward.</p>
      )}
    </Section>
  );
}

function NotesAndTasks({ data }: { data: DetailData }) {
  const addNote = useMutation(api.acquisitionWorkspace.addNote);
  const addTask = useMutation(api.acquisitionWorkspace.addTask);
  const done = useMutation(api.acquisitionWorkspace.completeTask);
  const { run, busy, error } = useRun();
  const [note, setNote] = useState("");
  const [task, setTask] = useState("");
  const [taskDue, setTaskDue] = useState("");
  return (
    <>
      <Section title="Follow-up tasks">
        <FormError message={error} />
        <ul className="grid gap-1.5 text-sm">
          {data.tasks.length === 0 ? <li className="text-muted-foreground">No tasks.</li> : null}
          {data.tasks.map((t) => (
            <li key={t.id} className="flex items-center gap-2">
              <input type="checkbox" aria-label={`Done: ${t.title}`} checked={t.status === "done"} disabled={t.status === "done" || busy} onChange={() => void run(() => done({ taskId: t.id }))} className="size-4 accent-[var(--color-brand-500)]" />
              <span className={cn("flex-1", t.status === "done" && "text-muted-foreground line-through")}>{t.title}</span>
              <span className="text-xs text-muted-foreground">{t.assignee ?? "Unassigned"} · {formatWhen(t.dueAt)}</span>
            </li>
          ))}
        </ul>
        <div className="flex flex-wrap gap-2">
          <Input className="min-w-40 flex-1" placeholder="New task" value={task} onChange={(e) => setTask(e.target.value)} />
          <Input className="w-auto" type="datetime-local" aria-label="Due" value={taskDue} onChange={(e) => setTaskDue(e.target.value)} />
          <Button size="sm" variant="outline" disabled={busy || !task.trim() || !taskDue} onClick={() => void run(async () => { await addTask({ prospectId: data.id, title: task, dueAt: fromInput(taskDue)! }); setTask(""); setTaskDue(""); })}>
            Add
          </Button>
        </div>
      </Section>
      <Section title="Internal notes">
        <div className="grid gap-2">
          <Textarea rows={2} placeholder="Add a note for the team" value={note} onChange={(e) => setNote(e.target.value)} />
          <Button size="sm" variant="outline" className="w-fit" disabled={busy || !note.trim()} onClick={() => void run(async () => { await addNote({ prospectId: data.id, body: note }); setNote(""); })}>
            Save note
          </Button>
        </div>
        <ul className="grid gap-2 text-sm">
          {data.notes.map((n) => (
            <li key={n.id} className="rounded-lg bg-muted/50 px-3 py-2">
              <p className="whitespace-pre-wrap text-strong">{n.body}</p>
              <p className="mt-1 text-xs text-muted-foreground">{n.by ?? "Staff"} · {formatWhen(n.at)}</p>
            </li>
          ))}
        </ul>
      </Section>
    </>
  );
}

function Account({ data }: { data: DetailData }) {
  const associate = useMutation(api.acquisitionWorkspace.associateAccount);
  const optOut = useMutation(api.acquisitionWorkspace.recordOptOut);
  const retry = useMutation(api.acquisitionWorkspace.retrySync);
  const [search, setSearch] = useState("");
  const found = useQuery(api.acquisitionWorkspace.findAccounts, search.trim().length >= 2 ? { search } : "skip");
  const { run, busy, error } = useRun();
  const sync = data.sync.state ? SYNC_WORDS[data.sync.state] : null;
  return (
    <Section title="Account, consent and sync">
      <FormError message={error} />
      <dl className="grid gap-3 text-sm sm:grid-cols-2">
        <Detail label="Selestial account">{data.account ? `${data.account.name} (${data.account.method === "verified_email" ? "matched by verified email" : data.account.method === "staff" ? "confirmed by staff" : "from booking"})` : "Not associated"}</Detail>
        <Detail label="Subscription (billing)">{data.commercial.subscription ?? "None"}</Detail>
        <Detail label="Email consent">{data.consent.email}</Detail>
        <Detail label="Text consent">{data.consent.sms}</Detail>
        <Detail label="Advertising choice">{data.consent.ads === null ? "Unknown" : data.consent.ads ? "Allowed" : "Not allowed"}</Detail>
        <Detail label="Opted out">{data.consent.unsubscribedAt ? formatWhen(data.consent.unsubscribedAt) : "No"}</Detail>
      </dl>
      {data.suggestedAccount ? (
        <div className="flex flex-wrap items-center gap-2 rounded-xl border border-warning/45 p-3 text-sm">
          <span>
            Possible match: <span className="font-medium text-strong">{data.suggestedAccount.name}</span>
          </span>
          <Button size="xs" variant="outline" disabled={busy} onClick={() => void run(() => associate({ prospectId: data.id, accountId: data.suggestedAccount!.id }))}>
            Confirm association
          </Button>
        </div>
      ) : null}
      {!data.account ? (
        <div className="grid gap-2">
          <Input placeholder="Find an account by name to associate (admins)" value={search} onChange={(e) => setSearch(e.target.value)} />
          {found?.map((row) => (
            <button key={row.id} type="button" disabled={busy} onClick={() => void run(() => associate({ prospectId: data.id, accountId: row.id }))} className="rounded-lg border border-border px-3 py-2 text-left text-sm hover:border-brand-500/45">
              Associate with {row.name}
            </button>
          ))}
        </div>
      ) : null}
      <div className="flex flex-wrap gap-2">
        {data.consent.unsubscribedAt === null ? (
          <Button size="xs" variant="outline" disabled={busy} onClick={() => void run(() => optOut({ prospectId: data.id, channel: "all" }))}>
            Record opt-out
          </Button>
        ) : null}
      </div>
      <div className="flex flex-wrap items-center gap-2 text-sm">
        {sync ? <Badge variant={sync.variant}>{sync.label}</Badge> : <Badge variant="outline">Not synced yet</Badge>}
        {data.sync.lastSyncedAt ? <span className="text-xs text-muted-foreground">Last synced {formatWhen(data.sync.lastSyncedAt)}</span> : null}
        <Button size="xs" variant="ghost" disabled={busy} onClick={() => void run(() => retry({ prospectId: data.id }))}>
          <RefreshCw className="size-3.5" aria-hidden /> Sync now
        </Button>
      </div>
      {data.sync.error ? <p className="text-sm text-warning-foreground">{data.sync.error}</p> : null}
      <p className="text-xs text-muted-foreground">
        iClosed {data.ids.iclosed ?? "—"} · GHL contact {data.ids.ghlContact ?? "—"} · GHL opportunity {data.ids.ghlOpportunity ?? "—"}
      </p>
    </Section>
  );
}

function Body({ data }: { data: DetailData }) {
  const move = useMutation(api.acquisitionWorkspace.moveStage);
  const { run, busy, error } = useRun();
  const title = data.company ?? data.name ?? data.email ?? "Prospect";
  return (
    <div className="min-h-0 flex-1 overflow-y-auto">
      <div className="grid gap-3 border-b border-border px-5 py-5">
        <div className="flex flex-wrap items-center gap-2">
          <Badge variant={data.status === "won" ? "success" : data.status === "lost" ? "error" : "info"}>{data.status === "open" ? "Open" : data.status === "won" ? "Won" : "Lost"}</Badge>
          <Badge variant="outline">{data.stageName}</Badge>
          {data.qualification?.hiring ? <Badge variant="info">Hiring-focused</Badge> : null}
          {data.qualification?.largeTeam ? <Badge variant="info">31+ cleaners</Badge> : null}
        </div>
        <p className="text-sm text-muted-foreground">Next: {data.nextStep}</p>
        <dl className="grid gap-3 text-sm sm:grid-cols-2">
          <Detail label="Contact">{[data.name, data.email, data.phone].filter(Boolean).join(" · ")}</Detail>
          <Detail label="Company">{[data.company, data.website].filter(Boolean).join(" · ") || null}</Detail>
          <Detail label="Time zone">{data.timeZone}</Detail>
          <Detail label="First touch">{data.attribution.first}</Detail>
          <Detail label="Last touch">{data.attribution.last}</Detail>
          <Detail label="Landing page">{data.attribution.landing}</Detail>
        </dl>
        {data.stage !== "customer_paid" ? (
          <label className="grid max-w-xs gap-1 text-sm">
            <span className="text-xs text-muted-foreground">Move to stage</span>
            <select className={select} value={data.stage} disabled={busy} onChange={(e) => void run(() => move({ prospectId: data.id, stage: e.target.value as never }))}>
              {data.stages.map((s) => (
                <option key={s.key} value={s.key}>
                  {s.name}
                </option>
              ))}
            </select>
          </label>
        ) : null}
        <FormError message={error} />
        <span className="sr-only">{title}</span>
      </div>
      <Section title="Qualification (internal)">
        <ul className="grid gap-2 text-sm">
          {data.answers.map((a) => (
            <li key={a.question}>
              <p className="text-xs text-muted-foreground">{a.question}</p>
              <p className={cn("text-strong", !a.answer && "text-muted-foreground")}>
                {a.answer ?? "Not answered"}
                {a.answer && !a.recognised ? " (not one of the listed answers)" : ""}
              </p>
            </li>
          ))}
        </ul>
        {data.qualification ? (
          <p className="text-sm">
            {data.qualification.status === "complete" ? (
              <>
                <span className="font-semibold text-strong">{data.qualification.score}/100</span> · {data.qualification.category}
              </>
            ) : (
              <span className="text-muted-foreground">Incomplete: {data.qualification.missing.length} question(s) unanswered, so no score.</span>
            )}{" "}
            <span className="text-xs text-muted-foreground">Scoring {data.qualification.version}. A starting assumption, not purchase intent.</span>
          </p>
        ) : null}
        {data.recommendedAgents.length ? <p className="text-sm text-muted-foreground">Discuss first: {data.recommendedAgents.join(" → ")}</p> : null}
      </Section>
      <Section title="Appointments">
        {data.appointments.length === 0 ? (
          <p className="text-sm text-muted-foreground">No appointment confirmed by a calendar yet.</p>
        ) : (
          <ul className="grid gap-2 text-sm">
            {data.appointments.map((a) => (
              <li key={a.id} className={cn("rounded-xl border p-3", a.current ? "border-brand-500/40" : "border-border")}>
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-medium text-strong">{when(a.startAt, a.timeZone)}</span>
                  <Badge size="sm" variant={a.status === "scheduled" ? "info" : a.status === "completed" ? "success" : "outline"}>{APPT_WORDS[a.status]}</Badge>
                  {a.current ? <Badge size="sm" variant="outline">Current</Badge> : null}
                </div>
                <p className="mt-1 text-xs text-muted-foreground">
                  {a.provider === "iclosed" ? "iClosed" : "GHL"} {a.providerId}
                  {a.host ? ` · host ${a.host}` : ""} · booked {formatWhen(a.bookedAt)}
                  {a.cancelReason ? ` · ${a.cancelReason}` : ""}
                  {a.attendanceSource ? ` · attendance from ${a.attendanceSource === "host" ? "the host" : "the provider's recorded outcome"}` : ""}
                </p>
              </li>
            ))}
          </ul>
        )}
      </Section>
      <Brief data={data} />
      <Commercial key={`${data.id}-${data.stage}`} data={data} />
      <NotesAndTasks data={data} />
      <Account data={data} />
      <Section title="Messages Selestial would send">
        {data.messages.length === 0 ? (
          <p className="text-sm text-muted-foreground">None. Most follow-up is sent by the calendar or GHL; Selestial sends only what Settings assigns to it.</p>
        ) : (
          <ul className="grid gap-1 text-sm">
            {data.messages.map((m) => (
              <li key={m.id}>
                {m.workflow}: <span className="font-medium text-strong">{m.state.replace("_", " ")}</span> {m.reason ? <span className="text-muted-foreground">({m.reason})</span> : null}
              </li>
            ))}
          </ul>
        )}
      </Section>
      <Section title="Activity">
        <ol className="grid gap-2 text-sm">
          {data.activities.map((a) => (
            <li key={a.id} className="grid grid-cols-[7.5rem_1fr] gap-3">
              <span className="text-xs text-muted-foreground tabular-nums">{formatWhen(a.at)}</span>
              <span>
                {a.words} <span className="text-xs text-muted-foreground">· {a.actor}</span>
              </span>
            </li>
          ))}
        </ol>
      </Section>
    </div>
  );
}

export function ProspectPanel({ prospectId, onClose }: { prospectId: Id<"prospects"> | null; onClose: () => void }) {
  const data = useQuery(api.acquisitionWorkspace.detail, prospectId ? { prospectId } : "skip");
  return (
    <Sheet open={prospectId !== null} onOpenChange={(open) => !open && onClose()}>
      <SheetPopup side="right" className="w-full max-w-[40rem] bg-card p-0">
        <div className="border-b border-border py-4 pr-12 pl-5">
          <SheetTitle className="text-base font-semibold text-strong">{data ? (data.company ?? data.name ?? data.email ?? "Prospect") : "Prospect"}</SheetTitle>
        </div>
        {data === undefined ? <p className="p-5 text-sm text-muted-foreground">Loading…</p> : data === null ? <p className="p-5 text-sm text-muted-foreground">This prospect no longer exists.</p> : <Body data={data} />}
      </SheetPopup>
    </Sheet>
  );
}
