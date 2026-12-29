"use client";

/** HQ › Release notes › Settings: whether update emails may go, what that still needs, and the time zone their times are in. */
import { useMutation, useQuery } from "convex/react";
import { useState } from "react";

import { Field, FormError, useRun } from "@/components/app/form";
import { PageHeader, Panel } from "@/components/app/shell";
import { Check, CircleAlertIcon } from "@/components/icons";
import { ListSkeleton } from "@/components/staff/ui";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

import { api } from "../../../../convex/_generated/api";

type Data = NonNullable<ReturnType<typeof useQuery<typeof api.releases.settings>>>;

export function ReleaseSettingsPage() {
  const data = useQuery(api.releases.settings, {});
  return (
    <>
      <PageHeader title="News settings" crumbs={[{ label: "Release notes", href: "/releases" }, { label: "Settings" }]} lead="Update emails stay off until everything it needs is in place and someone turns it on. Turning it on approves nothing by itself." />
      {data === undefined ? (
        <ListSkeleton />
      ) : (
        <div className="grid gap-5">
          <Switch data={data} />
          <Times key={data.timezone} data={data} />
        </div>
      )}
    </>
  );
}

export function Switch({ data }: { data: Data }) {
  const setSending = useMutation(api.releases.setSending);
  const { run, busy, error } = useRun();
  const [typed, setTyped] = useState("");
  return (
    <Panel flush title="Sending" action={<Badge variant={data.sending ? "success" : "outline"}>{data.sending ? "On" : "Off"}</Badge>}>
      <div className="grid gap-4 p-4 text-sm sm:p-5">
        <ul className="grid gap-2.5">
          {data.ready.map((check) => (
            <li key={check.id} className="flex items-start gap-2.5">
              {check.ok ? <Check className="mt-0.5 size-4 shrink-0 text-success-foreground" aria-hidden /> : <CircleAlertIcon className="mt-0.5 size-4 shrink-0 text-warning-foreground" aria-hidden />}
              <span className="min-w-0">
                <span className="font-medium text-strong">{check.label}</span>
                <span className="sr-only">{check.ok ? " (ready)" : " (missing)"}</span>
                <span className="block [overflow-wrap:anywhere] text-muted-foreground">{check.words}</span>
              </span>
            </li>
          ))}
        </ul>
        {!data.can.approve ? (
          <p className="text-muted-foreground">Only someone who may approve release notes can change this.</p>
        ) : data.sending ? (
          <Button size="sm" variant="destructive-outline" className="justify-self-start" disabled={busy} onClick={() => void run(() => setSending({ on: false }))}>
            Turn off sending
          </Button>
        ) : (
          <form
            className="flex flex-wrap items-end gap-2"
            onSubmit={(event) => {
              event.preventDefault();
              void run(async () => {
                await setSending({ on: true, confirm: typed });
                setTyped("");
              });
            }}
          >
            <Field label="Type SEND to let approved update emails go">
              <Input value={typed} onChange={(event) => setTyped(event.target.value)} autoComplete="off" disabled={!data.allReady} className="w-40" />
            </Field>
            <Button type="submit" size="sm" disabled={busy || !data.allReady || typed !== "SEND"}>
              Turn on
            </Button>
          </form>
        )}
        <FormError message={error} />
      </div>
    </Panel>
  );
}

function Times({ data }: { data: Data }) {
  const save = useMutation(api.releases.saveSettings);
  const { run, busy, error } = useRun();
  const [timezone, setTimezone] = useState(data.timezone);
  return (
    <Panel flush title="Time zone">
      <form
        className="grid gap-5 p-4 text-sm sm:p-5"
        onSubmit={(event) => {
          event.preventDefault();
          void run(() => save({ timezone: timezone.trim(), weekly: data.weekly, monthly: data.monthly }));
        }}
      >
        <fieldset disabled={!data.can.approve} className="grid gap-5">
          <Field label="Time zone" hint="For every time shown and chosen here, summer and winter alike." className="max-w-xs">
            <Input value={timezone} onChange={(event) => setTimezone(event.target.value)} spellCheck={false} />
          </Field>
          <Button type="submit" size="sm" className="justify-self-start" disabled={busy}>
            Save time zone
          </Button>
        </fieldset>
        <FormError message={error} />
      </form>
    </Panel>
  );
}
