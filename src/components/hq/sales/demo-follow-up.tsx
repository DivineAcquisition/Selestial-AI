"use client";

/**
 * HQ › Sales › Booked calls: the emails and appointment texts around demo calls (convex/demoFollowUp.ts, docs/sales/demo-follow-up.md).
 * What needs a person, how calls turn out, and the switches, each of which says what it is still waiting for.
 */
import { useMutation, useQuery } from "convex/react";
import { useState } from "react";

import { Field, FormError, TextInput, useRun } from "@/components/app/form";
import { Panel } from "@/components/app/shell";
import { AlertTriangle, Check } from "@/components/icons";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";

import { api } from "../../../../convex/_generated/api";
import { whenIn } from "./demo-call";
import { selectClass } from "./shared";

type Data = NonNullable<ReturnType<typeof useQuery<typeof api.demoFollowUp.overview>>>;
type Settings = Data["settings"];

const percent = (value: number | null) => (value === null ? "Not known yet" : `${Math.round(value * 100)}%`);

export function DemoFollowUpPanel() {
  const data = useQuery(api.demoFollowUp.overview, {});
  if (data === undefined) return <Skeleton className="h-40 rounded-2xl" />;
  const { mode, audience } = data.settings;
  return (
    <Panel title="Emails and texts around calls" action={<Badge variant={mode === "live" ? "success" : "outline"}>{mode === "off" ? "Off" : mode === "dry_run" ? "Dry run, nothing is sent" : audience === "test" ? "Live to the test inbox only" : "Live"}</Badge>}>
      <div className="grid gap-8">
        <Waiting data={data} />
        <Results data={data} />
        <Switches data={data} />
      </div>
    </Panel>
  );
}

const Heading = ({ children }: { children: React.ReactNode }) => <h3 className="text-sm font-semibold text-strong">{children}</h3>;

function Waiting({ data }: { data: Data }) {
  const finish = useMutation(api.demoFollowUp.finishTask);
  const assign = useMutation(api.demoFollowUp.assignReply);
  const { run, busy, error } = useRun();
  if (!data.tasks.length && !data.unresolved.length) return <p className="text-sm text-muted-foreground">Nothing needs you right now.</p>;
  return (
    <section className="grid gap-2">
      <Heading>Needs a person</Heading>
      <ul className="grid gap-2">
        {data.unresolved.map((text) => (
          <li key={text.id} className="grid gap-2 rounded-lg border border-border p-3 text-sm">
            <p className="text-strong">Which booking is this text about?</p>
            <p className="whitespace-pre-wrap text-muted-foreground">“{text.body}” from {text.from}</p>
            {data.can.edit ? (
              <div className="flex flex-wrap gap-2">
                {text.candidates.map((candidate) => (
                  <Button key={candidate.chainId} size="xs" variant="outline" disabled={busy} onClick={() => void run(() => assign({ replyId: text.id, chainId: candidate.chainId }))}>
                    {candidate.who}, {whenIn(candidate.startTime, candidate.timeZone)}
                  </Button>
                ))}
                <Button size="xs" variant="ghost" disabled={busy} onClick={() => void run(() => assign({ replyId: text.id, chainId: null }))}>
                  None of these
                </Button>
              </div>
            ) : null}
          </li>
        ))}
        {data.tasks
          .filter((task) => !task.title.startsWith("A text could be about"))
          .map((task) => (
            <li key={task.id} className="flex flex-wrap items-start gap-x-3 gap-y-1 rounded-lg border border-border p-3 text-sm">
              <div className="min-w-0 flex-1">
                <p className="text-strong">
                  {task.title}
                  {task.who ? <span className="text-muted-foreground"> · {task.who}</span> : null}
                </p>
                {task.detail ? <p className="text-xs text-muted-foreground">{task.detail}</p> : null}
              </div>
              {data.can.edit ? (
                <Button size="xs" variant="ghost" disabled={busy} onClick={() => void run(() => finish({ taskId: task.id }))}>
                  Done
                </Button>
              ) : null}
            </li>
          ))}
      </ul>
      <FormError message={error} />
    </section>
  );
}

function Results({ data }: { data: Data }) {
  const m = data.metrics;
  if (!m.all.booked) return null;
  const groups = [
    { title: "Wants help with", rows: m.byFocus },
    { title: "Came from", rows: m.bySource },
    { title: "15-minute reminder", rows: m.byReminder },
  ];
  return (
    <section className="grid gap-3">
      <Heading>The last 90 days</Heading>
      <p className="text-sm text-muted-foreground">
        {m.all.booked} booked, {m.all.attended} attended, {m.all.noShows} didn’t come, {m.all.canceled} canceled, {m.reschedules} moved, {m.all.replied} replied, {m.all.customers} became customers. {m.all.showRate === null ? "No outcomes are recorded yet, so there’s no show rate." : `Show rate ${percent(m.all.showRate)}, from the calls whose outcome was recorded (${percent(m.attendanceRecorded)} of calls held).`} Groups differ in more than one way, so a gap between them isn’t a cause.
      </p>
      <div className="overflow-x-auto">
        <table className="w-full min-w-[40rem] text-sm">
          <thead className="text-left text-xs text-muted-foreground">
            <tr>
              <th className="py-1.5 font-medium">Group</th>
              <th className="py-1.5 font-medium">Booked</th>
              <th className="py-1.5 font-medium">Attended</th>
              <th className="py-1.5 font-medium">Didn’t come</th>
              <th className="py-1.5 font-medium">Not recorded</th>
              <th className="py-1.5 font-medium">Show rate</th>
              <th className="py-1.5 font-medium">Customers</th>
            </tr>
          </thead>
          {groups.map((group) => (
            <tbody key={group.title}>
              <tr>
                <th colSpan={7} scope="rowgroup" className="pt-3 text-left text-xs font-medium text-muted-foreground">
                  {group.title}
                </th>
              </tr>
              {group.rows.map((row) => (
                <tr key={row.label} className="border-t border-border tabular-nums">
                  <td className="py-1.5">{row.label}</td>
                  <td>{row.booked}</td>
                  <td>{row.attended}</td>
                  <td>{row.noShows}</td>
                  <td>{row.unrecorded}</td>
                  <td>{percent(row.showRate)}</td>
                  <td>{row.customers}</td>
                </tr>
              ))}
            </tbody>
          ))}
        </table>
      </div>
    </section>
  );
}

// ── The switches ─────────────────────────────────────────────────────────────────────────────────

function Checks({ items }: { items: { id: string; ok: boolean; words: string }[] }) {
  return (
    <ul className="grid gap-1.5 text-sm">
      {items.map((item) => (
        <li key={item.id} className="flex items-start gap-2">
          {item.ok ? <Check className="mt-0.5 size-4 shrink-0 text-success-foreground" aria-label="Ready" /> : <AlertTriangle className="mt-0.5 size-4 shrink-0 text-warning-foreground" aria-label="Not ready" />}
          <span className={item.ok ? "text-muted-foreground" : "text-strong"}>{item.words}</span>
        </li>
      ))}
    </ul>
  );
}

const OWNED: { name: keyof Settings["owners"]; label: string }[] = [
  { name: "confirmation", label: "Confirmation" },
  { name: "changes", label: "New time" },
  { name: "cancellation", label: "Cancellation" },
  { name: "reminder_day", label: "Day-before reminder" },
  { name: "join", label: "15-minute reminder" },
];
const NOTES: { name: keyof Settings["founder"]; label: string }[] = [
  { name: "prep", label: "Prep note" },
  { name: "no_show", label: "Missed-call note" },
  { name: "recap", label: "Recap, always approved first" },
  { name: "check_in", label: "One check-in after the recap" },
];
const TEXTS = [
  { name: "join", label: "15-minute reminder by text instead of email" },
  { name: "confirmation", label: "Confirmation text" },
  { name: "changes", label: "New-time and cancellation texts" },
  { name: "linksAllowed", label: "The registered use case allows the meeting link in the text" },
  { name: "inviteVerified", label: "The meeting link was checked in the calendar invite" },
] as const;

function Toggle({ label, checked, disabled, onChange }: { label: string; checked: boolean; disabled: boolean; onChange: (on: boolean) => void }) {
  return (
    <label className="flex items-start gap-2 text-sm">
      <input type="checkbox" className="mt-0.5 size-4 accent-brand-600" checked={checked} disabled={disabled} onChange={(event) => onChange(event.target.checked)} />
      <span>{label}</span>
    </label>
  );
}

function Switches({ data }: { data: Data }) {
  const s = data.settings;
  const save = useMutation(api.demoFollowUp.save);
  const setMode = useMutation(api.demoFollowUp.setMode);
  const setVideo = useMutation(api.demoFollowUp.setVideo);
  const confirmReplies = useMutation(api.demoFollowUp.confirmReplies);
  const checkTelnyx = useMutation(api.demoTexts.checkTelnyx);
  const confirmUseCase = useMutation(api.demoTexts.confirmUseCase);
  const { run, busy, error } = useRun();
  const [calcomOff, setCalcomOff] = useState(false);
  const [video, setVideoUrl] = useState(s.video.url ?? "");
  const locked = busy || !data.can.senders;
  const { useCaseConfirmedAt } = s.sms;
  const sms = { join: s.sms.join, confirmation: s.sms.confirmation, changes: s.sms.changes, linksAllowed: s.sms.linksAllowed, inviteVerified: s.sms.inviteVerified, monthlyTexts: s.sms.monthlyTexts };
  return (
    <details>
      <summary className="cursor-pointer text-sm font-semibold text-strong">Switches and checks</summary>
      <div className="mt-4 grid gap-6">
        <FormError message={error} />
        <section className="grid gap-3">
          <Heading>Before anything is sent</Heading>
          <Checks items={data.readiness} />
          {data.can.senders ? (
            <div>
              <Button size="xs" variant="outline" disabled={busy} onClick={() => void run(() => confirmReplies({ confirmed: s.repliesVerifiedAt === null }))}>
                {s.repliesVerifiedAt === null ? "I saw a reply arrive here" : "Take back the reply confirmation"}
              </Button>
            </div>
          ) : null}
        </section>
        {data.can.publish ? (
          <section className="grid gap-2">
            <Heading>Turn it on</Heading>
            <p className="text-sm text-muted-foreground">Only bookings made afterwards are followed. People who already booked are never written to on their own.</p>
            <div className="flex flex-wrap gap-2">
              {(
                [
                  ["off", "test", "Off"],
                  ["dry_run", "everyone", "Dry run"],
                  ["live", "test", "Live to the test inbox"],
                  ["live", "everyone", "Live to everyone who books"],
                ] as const
              ).map(([mode, audience, label]) => {
                const on = s.mode === mode && (mode !== "live" || s.audience === audience);
                return (
                  <Button key={label} size="sm" variant={on ? "secondary" : "outline"} aria-pressed={on} disabled={busy} onClick={() => void run(() => setMode({ mode, audience }))}>
                    {label}
                  </Button>
                );
              })}
            </div>
          </section>
        ) : null}
        <section className="grid gap-3">
          <Heading>Who sends each appointment email</Heading>
          <p className="text-sm text-muted-foreground">Cal.com sends them today. Turn its copy off in Cal.com before Selestial takes one over.</p>
          <div className="grid gap-3 sm:grid-cols-3 lg:grid-cols-5">
            {OWNED.map(({ name, label }) => (
              <Field key={name} label={label}>
                <select className={selectClass} value={s.owners[name]} disabled={locked} onChange={(e) => void run(() => save({ owners: { ...s.owners, [name]: e.target.value as "cal" | "selestial" | "none" }, calcomOff }))}>
                  <option value="cal">Cal.com</option>
                  <option value="selestial">Selestial</option>
                  <option value="none">Nobody</option>
                </select>
              </Field>
            ))}
          </div>
          <Toggle label="I checked that Cal.com no longer sends the one I’m moving" checked={calcomOff} disabled={locked} onChange={setCalcomOff} />
        </section>
        <section className="grid gap-3">
          <Heading>Malik’s notes</Heading>
          <div className="grid gap-2 sm:grid-cols-2">
            {NOTES.map(({ name, label }) => (
              <Toggle key={name} label={label} checked={s.founder[name]} disabled={locked} onChange={(on) => void run(() => save({ founder: { ...s.founder, [name]: on } }))} />
            ))}
            <Toggle label="Approve every prep note before it goes" checked={s.prepReview} disabled={locked} onChange={(on) => void run(() => save({ prepReview: on }))} />
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Prep note for people hiring">
              <select className={selectClass} value={s.hiringVersion} disabled={locked} onChange={(e) => void run(() => save({ hiringVersion: e.target.value as Settings["hiringVersion"] }))}>
                <option value="preferred">What slows hiring down</option>
                <option value="tools">What they use today</option>
                <option value="role">The role they’re filling</option>
              </select>
            </Field>
            <Field label="Their company website" hint="One checked fact can replace the standard question in the prep note.">
              <select className={selectClass} value={s.research.mode} disabled={locked} onChange={(e) => void run(() => save({ research: { ...s.research, mode: e.target.value as Settings["research"]["mode"] } }))}>
                <option value="off">Not read</option>
                <option value="review">Read, and used only once approved</option>
                <option value="approved_sentences">Read, and used with approved sentences</option>
              </select>
            </Field>
          </div>
          <form
            className="flex flex-wrap items-end gap-2"
            onSubmit={(event) => {
              event.preventDefault();
              void run(() => setVideo({ url: video || null, enabled: true }));
            }}
          >
            <Field label="Recruiting video link" className="w-80" hint={s.video.url ? (s.video.problem ? `Left out of notes: ${s.video.problem}` : s.video.checkedAt ? `Opened without signing in, ${whenIn(s.video.checkedAt, null)}. ${s.video.enabled ? "In hiring notes." : "Switched off."}` : "Checking that anyone can open it") : "Without one, hiring notes leave the video line out."}>
              <TextInput value={video} disabled={locked} placeholder="https://" onChange={(e) => setVideoUrl(e.target.value)} />
            </Field>
            <Button size="sm" type="submit" variant="outline" disabled={locked}>
              Save link
            </Button>
          </form>
        </section>
        <section className="grid gap-3">
          <Heading>Appointment texts</Heading>
          <Checks items={data.texting.items} />
          <div className="grid gap-2 sm:grid-cols-2">
            {TEXTS.map(({ name, label }) => (
              <Toggle key={name} label={label} checked={sms[name]} disabled={locked || (!data.texting.ready && !sms[name] && name !== "linksAllowed" && name !== "inviteVerified")} onChange={(on) => void run(() => save({ sms: { ...sms, [name]: on } }))} />
            ))}
          </div>
          {data.can.senders ? (
            <div className="flex flex-wrap gap-2">
              <Button size="xs" variant="outline" disabled={busy} onClick={() => void run(() => checkTelnyx({}))}>
                Check Telnyx
              </Button>
              <Button size="xs" variant="outline" disabled={busy} onClick={() => void run(() => confirmUseCase({ confirmed: useCaseConfirmedAt === undefined }))}>
                {useCaseConfirmedAt === undefined ? "The registered use case covers these texts" : "Take back the use case confirmation"}
              </Button>
            </div>
          ) : null}
        </section>
        <Changes />
      </div>
    </details>
  );
}

function Changes() {
  const rows = useQuery(api.demoFollowUp.settingsHistory, {});
  if (!rows?.length) return null;
  return (
    <section className="grid gap-1 text-xs text-muted-foreground">
      <Heading>Recent changes</Heading>
      {rows.map((row) => (
        <p key={row.id}>
          {whenIn(row.at, null)}: {row.words}
          {row.by ? `, ${row.by}` : ""}
        </p>
      ))}
    </section>
  );
}
