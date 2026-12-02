"use client";

/**
 * Staff › Acquisition › Settings: which calendar new sessions use and when it switches, the authorized override,
 * the GoHighLevel setup check, and who sends each follow-up message (one sender per type). Admins change; staff read.
 */
import { useMutation, useQuery } from "convex/react";
import Link from "next/link";
import { useState } from "react";

import { FormError, useRun } from "@/components/app/form";
import { PageHeader, Panel } from "@/components/app/shell";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Detail, ListSkeleton, formatWhen } from "@/components/staff/ui";

import { api } from "../../../../convex/_generated/api";

type Settings = NonNullable<ReturnType<typeof useQuery<typeof api.acquisitionWorkspace.settings>>>;
type Workflow = Settings["workflows"][number];

const BASIS: Record<string, string> = {
  override: "Set by a staff override",
  not_scheduled: "No launch time is configured, so the switch to GoHighLevel isn’t scheduled",
  iclosed_window: "Within the seven-day iClosed window",
  after_window: "The seven-day iClosed window has ended",
};
const select = "h-9 rounded-lg border border-input bg-background px-2.5 text-sm text-strong focus-visible:outline-2 focus-visible:outline-brand-500";

function Calendar({ data }: { data: Settings }) {
  const set = useMutation(api.acquisitionWorkspace.setOverride);
  const reconcile = useMutation(api.acquisitionWorkspace.reconcileNow);
  const check = useMutation(api.acquisitionWorkspace.checkGhl);
  const { run, busy, error } = useRun();
  const [reason, setReason] = useState("");
  const c = data.calendar;
  return (
    <Panel title="Calendar provider">
      <div className="grid gap-4 p-5">
        <dl className="grid gap-4 text-sm sm:grid-cols-3">
          <Detail label="New booking sessions use">{c.provider === "iclosed" ? "iClosed" : "GoHighLevel"}</Detail>
          <Detail label="Production launch">{c.launchAt ? formatWhen(c.launchAt) : "Not configured"}</Detail>
          <Detail label="Scheduled switch to GHL">{c.switchAt ? formatWhen(c.switchAt) : "Not scheduled"}</Detail>
        </dl>
        <p className="text-sm text-muted-foreground">{BASIS[c.basis]}. A visitor already booking keeps their calendar for up to two hours; iClosed appointments booked before the switch keep their confirmations and links and are still synced.</p>
        {c.override ? (
          <p className="rounded-xl border border-warning/45 p-3 text-sm">
            Override to <span className="font-medium text-strong">{c.override.provider === "iclosed" ? "iClosed" : "GoHighLevel"}</span> by {c.override.by ?? "staff"} on {formatWhen(c.override.at)}: {c.override.reason}
          </p>
        ) : null}
        {data.canEdit ? (
          <div className="grid gap-2">
            <FormError message={error} />
            <Input placeholder="Reason for an override (required)" value={reason} onChange={(e) => setReason(e.target.value)} />
            <div className="flex flex-wrap gap-2">
              <Button size="sm" variant="outline" disabled={busy || !reason.trim()} onClick={() => void run(() => set({ provider: "iclosed", reason }))}>
                Force iClosed
              </Button>
              <Button size="sm" variant="outline" disabled={busy || !reason.trim()} onClick={() => void run(() => set({ provider: "ghl", reason }))}>
                Force GoHighLevel
              </Button>
              {c.override ? (
                <Button size="sm" variant="ghost" disabled={busy} onClick={() => void run(() => set({ provider: null, reason: "" }))}>
                  Return to the schedule
                </Button>
              ) : null}
            </div>
            <div className="flex flex-wrap gap-2 border-t border-border pt-3">
              <Button size="sm" variant="outline" disabled={busy} onClick={() => void run(() => reconcile({}))}>
                Reconcile iClosed now
              </Button>
              <Button size="sm" variant="outline" disabled={busy} onClick={() => void run(() => check({ createMissingFields: false }))}>
                Check GHL pipeline and fields
              </Button>
              <Button size="sm" variant="ghost" disabled={busy} onClick={() => void run(() => check({ createMissingFields: true }))}>
                Create missing GHL fields
              </Button>
            </div>
            <p className="text-xs text-muted-foreground">Results appear under Acquisition › Integration issues. Existing GHL fields with the same key or name are reused; only missing ones are created.</p>
          </div>
        ) : null}
        {data.webhook ? <p className="text-xs text-muted-foreground">iClosed webhook address: {data.webhook} (the token is ICLOSED_WEBHOOK_TOKEN, kept on the backend).</p> : null}
      </div>
    </Panel>
  );
}

function WorkflowRow({ w, data }: { w: Workflow; data: Settings }) {
  const save = useMutation(api.acquisitionWorkspace.saveWorkflow);
  const verify = useMutation(api.acquisitionWorkspace.verifyWorkflow);
  const enable = useMutation(api.acquisitionWorkspace.setWorkflowEnabled);
  const { run, busy, error } = useRun();
  const [edit, setEdit] = useState(false);
  const [sender, setSender] = useState(w.sender);
  const [subject, setSubject] = useState(w.subject);
  const [body, setBody] = useState(w.body);
  const [delay, setDelay] = useState(String(w.delayMinutes));
  const checks = [
    ["sender", "Sender configuration"],
    ["content", "Message content"],
    ["permissions", "Permissions and consent"],
  ] as const;
  return (
    <li className="grid gap-3 px-5 py-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <p className="font-medium text-strong">{w.name}</p>
          <p className="text-xs text-muted-foreground">
            {w.trigger}. Stops when: {w.stopWhen}.
          </p>
        </div>
        <Badge variant={w.enabled ? "success" : "outline"}>{w.enabled ? "Active" : "Inactive"}</Badge>
      </div>
      <p className="text-sm">
        Sent by: <span className="font-medium text-strong">{w.senderWords}</span> · {w.channel}
        {w.delayMinutes ? ` · ${w.delayMinutes} min after trigger` : ""}
      </p>
      <FormError message={error} />
      {data.canEdit ? (
        <div className="flex flex-wrap items-center gap-3 text-sm">
          {checks.map(([key, label]) => (
            <label key={key} className="flex items-center gap-1.5">
              <input type="checkbox" className="size-4" checked={w.verified[key]} disabled={busy} onChange={(e) => void run(() => verify({ key: w.key, check: key, value: e.target.checked }))} />
              {label} verified
            </label>
          ))}
          <Button size="xs" variant={w.enabled ? "ghost" : "outline"} disabled={busy} onClick={() => void run(() => enable({ key: w.key, enabled: !w.enabled }))}>
            {w.enabled ? "Switch off" : "Switch on"}
          </Button>
          <Button size="xs" variant="ghost" onClick={() => setEdit(!edit)}>
            {edit ? "Close" : "Edit"}
          </Button>
        </div>
      ) : null}
      {edit ? (
        <div className="grid gap-2 rounded-xl border border-border p-3">
          <label className="grid gap-1 text-sm">
            <span className="text-xs text-muted-foreground">Sender (one per message type)</span>
            <select className={select} value={sender} onChange={(e) => setSender(e.target.value as never)}>
              {data.senders.map((s) => (
                <option key={s.key} value={s.key}>
                  {s.words}
                </option>
              ))}
            </select>
          </label>
          <Input aria-label="Subject" value={subject} onChange={(e) => setSubject(e.target.value)} />
          <Textarea aria-label="Message" rows={3} value={body} onChange={(e) => setBody(e.target.value)} />
          <Input aria-label="Delay in minutes" type="number" min={0} value={delay} onChange={(e) => setDelay(e.target.value)} className="w-40" />
          <p className="text-xs text-muted-foreground">Saving switches this workflow off and clears its checks: the edited version must be verified again.</p>
          <Button size="sm" className="w-fit" disabled={busy} onClick={() => void run(async () => { await save({ key: w.key, sender, channel: w.channel, subject, body, delayMinutes: Number(delay) || 0 }); setEdit(false); })}>
            Save
          </Button>
        </div>
      ) : null}
    </li>
  );
}

export function AcquisitionSettings() {
  const data = useQuery(api.acquisitionWorkspace.settings, {});
  return (
    <div className="grid gap-5">
      <PageHeader title="Acquisition settings" crumbs={[{ label: "Acquisition", href: "/staff/acquisition" }, { label: "Settings" }]} lead="The calendar transition, GoHighLevel setup and who sends each follow-up message." />
      {!data ? (
        <ListSkeleton rows={3} />
      ) : (
        <>
          <Calendar data={data} />
          <Panel title="Follow-up workflows">
            <div className="border-b border-border px-5 py-3 text-sm text-muted-foreground">
              Every workflow starts inactive and can be switched on only after its sender, content and permissions are verified. Selestial-sent messages go out only when ACQUISITION_MESSAGES_LIVE=1 is set:{" "}
              <span className="font-medium text-strong">{data.messagesLive ? "live" : "off — dry runs only, nobody is contacted"}</span>. GHL-sent messages are built in GHL on the synced stage; see{" "}
              <Link href="/staff/acquisition" className="underline-offset-4 hover:underline">
                the pipeline
              </Link>
              .
            </div>
            <ul className="divide-y divide-border">
              {data.workflows.map((w) => (
                <WorkflowRow key={`${w.key}-${w.enabled}-${w.sender}`} w={w} data={data} />
              ))}
            </ul>
          </Panel>
        </>
      )}
    </div>
  );
}
