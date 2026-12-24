"use client";

/**
 * HQ › Sales › Settings › Bookings: the iClosed reconciliation and GoHighLevel setup checks, connection health,
 * and the legacy follow-up workflows (one sender per type) that Growth journeys replace. Admins change; staff read.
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
import { ListSkeleton } from "@/components/staff/ui";

import { api } from "../../../../convex/_generated/api";
import { BookingHealth } from "./booking-health";
import { BookingReconcile } from "./booking-reconcile";

type Settings = NonNullable<ReturnType<typeof useQuery<typeof api.acquisitionWorkspace.settings>>>;
type Workflow = Settings["workflows"][number];

const select = "h-9 rounded-lg border border-input bg-background px-2.5 text-sm text-strong focus-visible:outline-2 focus-visible:outline-brand-500";

function Connections({ data }: { data: Settings }) {
  const reconcile = useMutation(api.acquisitionWorkspace.reconcileNow);
  const check = useMutation(api.acquisitionWorkspace.checkGhl);
  const { run, busy, error } = useRun();
  return (
    <Panel flush title="Calendars and sync">
      <div className="grid gap-4 p-5">
        <p className="text-sm text-muted-foreground">
          Bookings come from Cal.com, on the access site’s /ai-team page and the main site’s Book a call page. Each signed booking is filed on the prospect. {data.highLevel ? "Bookings made earlier on iClosed or the GoHighLevel calendar keep their ids; GHL sync continues only until GoHighLevel is retired in Sales settings." : "Bookings made earlier on other calendars keep their ids. Nothing is sent to GoHighLevel."}
        </p>
        {data.canEdit ? (
          <div className="grid gap-2">
            <FormError message={error} />
            <div className="flex flex-wrap gap-2">
              <Button size="sm" variant="outline" disabled={busy} onClick={() => void run(() => reconcile({}))}>
                Reconcile iClosed now
              </Button>
              {data.highLevel ? (
                <>
                  <Button size="sm" variant="outline" disabled={busy} onClick={() => void run(() => check({ createMissingFields: false }))}>
                    Check GHL pipeline and fields
                  </Button>
                  <Button size="sm" variant="ghost" disabled={busy} onClick={() => void run(() => check({ createMissingFields: true }))}>
                    Create missing GHL fields
                  </Button>
                </>
              ) : null}
            </div>
            <p className="text-xs text-muted-foreground">Results appear under Connection health below.{data.highLevel ? " Existing GHL fields with the same key or name are reused; only missing ones are created." : ""}</p>
          </div>
        ) : null}
        {data.webhook ? <p className="text-xs text-muted-foreground">iClosed webhook address: {data.webhook} (the key is ICLOSED_WEBHOOK_SECRET, kept on the backend).</p> : null}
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
      <PageHeader title="Booking connections" crumbs={[{ label: "Sales", href: "/sales" }, { label: "Settings", href: "/sales/settings" }, { label: "Booking connections" }]} lead="Whether the booking counts agree, how each calendar is connected, and the older follow-ups that sales journeys replace." />
      {!data ? (
        <ListSkeleton rows={3} />
      ) : (
        <>
          <Connections data={data} />
          <BookingReconcile canEdit={data.canEdit} />
          <BookingHealth />
          <Panel title="Follow-up workflows">
            <div className="border-b border-border px-5 py-3 text-sm text-muted-foreground">
              Every workflow starts inactive and can be switched on only after its sender, content and permissions are verified. Selestial-sent messages go out only when ACQUISITION_MESSAGES_LIVE=1 is set:{" "}
              <span className="font-medium text-strong">{data.messagesLive ? "live" : "off — dry runs only, nobody is contacted"}</span>. Once a sales journey is published, these legacy follow-ups stop on their own, and retiring GoHighLevel in{" "}
              <Link href="/sales/settings" className="underline-offset-4 hover:underline">
                Sales settings
              </Link>{" "}
              skips any still scheduled.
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
