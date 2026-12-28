"use client";

/**
 * Results › Tell Meta what worked (docs/marketing/04-meta-ads.md): the company's own dataset, a test, the Owner's agreement word for
 * word, which outcomes go, and what became of each event. Optional, and off until the Owner turns it on here.
 */
import { useMutation } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import Link from "next/link";
import { useState } from "react";

import { IntegrationMark } from "@/components/app/integration-mark";
import { EmptyState } from "@/components/app/agentic";
import { StatusPill, type StatusTone } from "@/components/app/agentic/status";
import { useCompany } from "@/components/app/company";
import { Field, FormError, TextInput, useRun } from "@/components/app/form";
import { useNow } from "@/components/app/use-now";
import { ExternalLink } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/selection";
import { Skeleton } from "@/components/ui/skeleton";
import { whenLabel } from "@/lib/app/format";
import { useStableQuery } from "@/lib/app/stable-query";

import { api } from "../../../../convex/_generated/api";
import { CONNECTIONS_PATH } from "./meta-card";
import { dollars, plural } from "./shared";

type Status = FunctionReturnType<typeof api.marketingConversions.status>;
type Stage = Status["stages"][number]["id"];
const EVENT: Record<Status["events"][number]["state"], { tone: StatusTone; words: string }> = {
  queued: { tone: "neutral", words: "Waiting" },
  sending: { tone: "working", words: "Sending" },
  sent: { tone: "done", words: "Meta took it" },
  rejected: { tone: "failed", words: "Meta refused it" },
  skipped: { tone: "neutral", words: "Not sent" },
};

export function FeedbackView() {
  const { companyId } = useCompany();
  const data = useStableQuery(api.marketingConversions.status, { companyId });
  if (!data) return <Skeleton className="h-80 rounded-[1.75rem]" aria-label="Loading" />;
  if (!data.connected || !data.dataset)
    return <EmptyState art="megaphone" title="No dataset is connected" detail="This is optional. It tells your own Meta dataset which leads became customers, so Meta can look for more like them. Everything else works without it." action={<Button render={<Link href={CONNECTIONS_PATH} />}>Open Ad accounts</Button>} />;
  return <Connected key={`${data.sending?.on}`} data={data} dataset={data.dataset} />;
}

function Connected({ data, dataset }: { data: Status; dataset: { id: string; name: string } }) {
  const { companyId, timezone } = useCompany();
  const now = useNow();
  const test = useMutation(api.marketingConversions.startTest);
  const set = useMutation(api.marketingConversions.setSending);
  const { busy, error, run } = useRun();
  const [code, setCode] = useState("");
  const [asked, setAsked] = useState(false);
  const on = data.sending?.on ?? false;
  const [stages, setStages] = useState<Stage[]>(data.sending?.stages.length ? [...data.sending.stages] : data.stages.map((s) => s.id));
  const [agreed, setAgreed] = useState(false);
  return (
    <div className="grid min-w-0 gap-5">
      <section aria-label="Your dataset" className="rounded-[1.75rem] border border-border bg-card p-4 shadow-(--elevation-xs) sm:p-5">
        <div className="flex flex-wrap items-center gap-3">
          <IntegrationMark id="meta" />
          <div className="min-w-0 flex-1">
            <p className="text-base font-semibold text-strong [overflow-wrap:anywhere]">{dataset.name || "Your dataset"}</p>
            <p className="text-sm text-muted-foreground">…{dataset.id.slice(-4)}{data.testedAt && now ? `. Tested ${whenLabel(data.testedAt, now, timezone)}` : ". Not tested yet"}</p>
          </div>
          <StatusPill tone={on ? "done" : "neutral"} label={on ? "Sending" : "Off"} />
        </div>
        {data.problem ? <p className="mt-2 text-sm font-medium text-strong">{data.problem}</p> : null}
      </section>
      <section aria-labelledby="feedback-test" className="grid gap-3 rounded-[1.75rem] border border-border bg-card p-4 shadow-(--elevation-xs) sm:p-5">
        <div>
          <h3 id="feedback-test" className="text-base font-semibold text-strong">1. Send a test event</h3>
          <p className="text-sm text-muted-foreground">In Meta Events Manager open your dataset, then Test events. Copy the code there. The test names nobody.</p>
        </div>
        {data.canChange ? (
          <form className="flex flex-wrap items-end gap-2.5" onSubmit={(event) => { event.preventDefault(); void run(async () => { await test({ companyId, testCode: code }); setAsked(true); }); }}>
            <Field label="Test code">
              <TextInput value={code} autoCapitalize="characters" autoComplete="off" placeholder="TEST12345" onChange={(event) => setCode(event.target.value)} className="w-44" />
            </Field>
            <Button type="submit" variant={data.testedAt ? "outline" : "primary"} className="max-sm:h-11" disabled={!code.trim()} loading={busy}>Send the test</Button>
            <Button variant="ghost" className="max-sm:h-11" render={<a href="https://business.facebook.com/events_manager2" target="_blank" rel="noreferrer noopener" />}>
              <ExternalLink className="size-4" aria-hidden /> Events Manager
            </Button>
          </form>
        ) : null}
        {asked ? <p role="status" className="text-sm text-muted-foreground">Sent. It should show in Meta&apos;s Test events within a minute, and here as tested.</p> : null}
      </section>
      <section aria-labelledby="feedback-on" className="grid gap-4 rounded-[1.75rem] border border-border bg-card p-4 shadow-(--elevation-xs) sm:p-5">
        <div>
          <h3 id="feedback-on" className="text-base font-semibold text-strong">2. {on ? "What is sent" : "Turn it on"}</h3>
          <p className="text-sm text-muted-foreground">Only for people who came through your Meta forms, and only what happens from now on. Website bookings are not sent.</p>
        </div>
        <fieldset disabled={!data.canChange || busy} className="grid gap-1">
          {data.stages.map((s) => (
            <label key={s.id} className="flex min-h-11 items-center gap-3 text-sm">
              <Checkbox checked={stages.includes(s.id)} disabled={!data.canChange} onCheckedChange={(yes) => setStages((prev) => (yes ? [...prev, s.id] : prev.filter((x) => x !== s.id)))} />
              <span><b className="font-semibold text-strong">{s.label}</b> <span className="text-muted-foreground">{s.when}</span></span>
            </label>
          ))}
        </fieldset>
        {data.canChange && !on ? (
          <label className="flex items-start gap-3 rounded-xl bg-muted/60 p-3.5 text-sm text-strong">
            <Checkbox className="mt-0.5" checked={agreed} onCheckedChange={setAgreed} />
            <span>{data.agreement}</span>
          </label>
        ) : (
          <p className="text-sm text-muted-foreground">{data.agreement}</p>
        )}
        {!data.delivers ? <p className="text-sm text-strong">This deployment sends test events only.</p> : null}
        {data.canChange ? (
          <div className="flex flex-wrap gap-2.5">
            {on ? (
              <>
                <Button variant="outline" size="lg" loading={busy} disabled={!stages.length} onClick={() => void run(() => set({ companyId, on: true, stages, agreed: data.agreement }))}>Save what is sent</Button>
                <Button variant="outline" size="lg" loading={busy} onClick={() => void run(() => set({ companyId, on: false, stages }))}>Turn it off</Button>
              </>
            ) : (
              <Button variant="primary" size="lg" loading={busy} disabled={!agreed || !stages.length || !data.testedAt || !data.delivers} onClick={() => void run(() => set({ companyId, on: true, stages, agreed: data.agreement }))}>Turn it on</Button>
            )}
            {!on && !data.testedAt ? <p className="self-center text-sm text-muted-foreground">After a test arrives.</p> : null}
          </div>
        ) : (
          <p className="text-sm text-muted-foreground">Only the Owner decides what is sent.</p>
        )}
        <FormError message={error} />
      </section>
      {data.events.length ? (
        <section aria-labelledby="feedback-log" className="min-w-0 rounded-[1.75rem] border border-border bg-card shadow-(--elevation-xs)">
          <h3 id="feedback-log" className="p-4 text-base font-semibold text-strong sm:px-5">The last {plural(data.events.length, "event")}</h3>
          <ul className="divide-y divide-line-subtle border-t border-line-subtle">
            {data.events.map((e) => (
              <li key={e.id} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 px-4 py-3 text-sm sm:px-5">
                <span className="min-w-0 flex-1 text-strong">
                  {data.stages.find((s) => s.id === e.stage)?.label ?? e.stage}
                  {e.valueCents !== null ? `, ${dollars(e.valueCents)}` : ""}
                  <span className="block text-xs text-muted-foreground">{now ? whenLabel(e.occurredAt, now, timezone) : ""}{e.problem ? `. ${e.problem}` : ""}</span>
                </span>
                <StatusPill tone={EVENT[e.state].tone} label={EVENT[e.state].words} />
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </div>
  );
}
