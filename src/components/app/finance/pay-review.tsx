"use client";

/**
 * Finance › Team Pay › Pay run › the review. The one place pay is approved: who, how, when, whether the company's own money
 * covers it, and a confirmation in words that starts unchecked. Any change unchecks it, and the server refuses a review that
 * no longer matches. Leaving someone out here leaves their pay owed.
 */
import { useMutation, useQuery } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { useState } from "react";

import { useCompany } from "@/components/app/company";
import { Field, FormError, TextInput, useRun } from "@/components/app/form";
import { CheckCircle2, ChevronDown, Plus, RotateCcw, X } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { TimezoneNote } from "@/components/ui/fields";
import { Checkbox, SegmentedControl, Select } from "@/components/ui/selection";
import { Skeleton } from "@/components/ui/skeleton";
import { clientKey, moment, todayKey, usd } from "@/lib/app/finance";
import { cn } from "@/lib/utils";

import { api } from "../../../../convex/_generated/api";
import type { Id } from "../../../../convex/_generated/dataModel";
import { FundingLine, JobLines, PayNote, Sandbox } from "./ach-parts";
import { useAchRefresh } from "./ach-setup";
import { addDays, jobs, PayFace, PaySheet, periodWords, quiet, type PayView, type Period } from "./pay-shared";

export type Route = "outside" | "test_provider" | "live_provider";
export type Chosen = { cleanerId: Id<"cleaners">; name: string };

const HOW: Record<Route, string> = {
  live_provider: "Sent from your company's own Stripe balance, now or at a time you choose.",
  outside: "Selestial records each payment as started; you confirm each one when it arrives.",
  test_provider: "Development only. No real money moves.",
};

export function PayReview({ period, people, routes, methods, start, onSetup, onClose, onDone }: { period: Period; people: Chosen[]; routes: PayView["routes"]; methods: PayView["methods"]; /** Paying one person yourself, where Stripe can't yet. */ start?: Route; onSetup: () => void; onClose: () => void; onDone: () => void }) {
  const { companyId, timezone } = useCompany();
  const [asOf] = useState(() => Date.now());
  const [out, setOut] = useState<Id<"cleaners">[]>([]);
  const [route, setRoute] = useState<Route>(start ?? (routes.live.ok ? "live_provider" : "outside"));
  const [method, setMethod] = useState<(typeof methods)[number]>("zelle");
  const [later, setLater] = useState(false);
  const today = todayKey(timezone);
  const [on, setOn] = useState(addDays(today, 1));
  const [time, setTime] = useState("09:00");
  // The confirmation belongs to exactly what was on screen: anything that changes it unchecks it.
  const [consent, setConsent] = useState<string | null>(null);
  const [key] = useState(() => clientKey());
  const live = route === "live_provider";
  const cleanerIds = people.filter((p) => !out.includes(p.cleanerId)).map((p) => p.cleanerId);
  const preview = useQuery(api.payRelease.preview, { companyId, cleanerIds, ...period, route, asOf, ...(live && later && on && time ? { scheduledLocal: { on, time } } : {}) });
  const confirmed = !!preview && consent === preview.bindsTo;
  const release = useMutation(api.payRelease.release);
  const { busy, error, run } = useRun();
  const again = useAchRefresh();
  const [done, setDone] = useState<{ recipients: number; totalCents: number; when: string | null } | null>(null);
  const ways: { id: Route; label: string }[] = [
    ...(routes.live.ok ? [{ id: "live_provider" as const, label: "Bank transfer (ACH)" }] : []),
    { id: "outside", label: "I'll pay them myself" },
    ...(routes.test.ok ? [{ id: "test_provider" as const, label: "Test mode provider" }] : []),
  ];
  const change = (what: () => void) => { setConsent(null); what(); };
  const approve = () => run(async () => {
    const p = preview!;
    const sent = await release({ companyId, cleanerIds, ...period, route, asOf, ...(p.when.scheduled ? { scheduledFor: p.when.scheduledFor } : {}), method: route === "outside" ? method : undefined, bindsTo: p.bindsTo, clientKey: key, confirmed });
    setDone({ recipients: sent.recipients, totalCents: sent.totalCents, when: p.when.scheduled ? p.when.words : null });
  });
  const over = <>Pay run, {periodWords(period)} {live && routes.sandbox ? <Sandbox words="Stripe sandbox" /> : route === "test_provider" ? <Sandbox words="Test mode" /> : null}</>;

  if (done) {
    const to = `${done.recipients} contractor${done.recipients === 1 ? "" : "s"}`;
    return (
      <PaySheet over={over} title={`${usd(done.totalCents)} to ${to} ${live ? (done.when ? "scheduled" : "approved") : "started"}`} onClose={onDone}>
        <p role="status" className="flex items-start gap-2.5 text-sm text-foreground">
          <CheckCircle2 aria-hidden className="mt-0.5 size-4 shrink-0 text-brand-300" />
          <span>
            {live
              ? `${done.when ? `Sends ${done.when}. Your balance is checked again then, and you can cancel until it goes.` : "Selestial is checking your balance and then asks Stripe to send each one."} Follow each transfer on this page, and confirm it when the contractor says it arrived.${routes.sandbox ? " Sandbox: no real money moves." : ""}`
              : route === "test_provider" ? "Sent to the test provider at the time shown. No real money moves." : "Pay them now. Each payment counts as paid only once you confirm it arrived."}
          </span>
        </p>
        <Button variant="primary" size="lg" onClick={onDone}>Done</Button>
      </PaySheet>
    );
  }
  return (
    <PaySheet over={over} title={preview ? `Pay ${usd(preview.totalCents)}?` : "Pay"} onClose={onClose}>
      {!preview ? <Skeleton className="h-40 rounded-xl" /> : preview.recipients.length ? (
        <ul className="divide-y divide-border overflow-hidden rounded-xl border border-border bg-card" aria-label="Contractors in this run">
          {preview.recipients.map((r) => <PersonLine key={r.cleanerId} person={r} onLeave={cleanerIds.length > 1 ? () => change(() => setOut([...out, r.cleanerId])) : undefined} />)}
        </ul>
      ) : null}
      {out.length ? (
        <p className="flex flex-wrap items-center gap-1.5 text-[13px] text-muted-foreground">
          Left out by you, still owed:
          {people.filter((p) => out.includes(p.cleanerId)).map((p) => (
            <button key={p.cleanerId} type="button" aria-label={`Put ${p.name} back`} onClick={() => change(() => setOut(out.filter((id) => id !== p.cleanerId)))} className="inline-flex min-h-8 items-center gap-1 rounded-lg border border-border bg-card px-2 font-medium text-strong hover:border-brand-500/45 focus-visible:outline-2 focus-visible:outline-brand-500">
              <Plus aria-hidden className="size-3.5" /> {p.name}
            </button>
          ))}
        </p>
      ) : null}
      {preview?.excluded.length ? (
        <PayNote title="Can't be in this run">
          {preview.excluded.map((x) => <p key={`${x.cleanerId}-${x.name}`}><span className="font-medium text-strong">{x.name}:</span> {x.words} {x.resolve ?? ""}</p>)}
        </PayNote>
      ) : null}

      <div className="grid gap-1.5">
        {ways.length > 1 ? <SegmentedControl label="How they're paid" value={route} options={ways} onChange={(next) => change(() => setRoute(next))} /> : null}
        <p className="text-[13px] leading-snug text-muted-foreground">
          {ways.length > 1 ? null : <span className="font-medium text-strong">You pay them yourself. </span>}
          {live && routes.sandbox ? "Practice with Stripe's test money. No real money moves." : HOW[route]}
          {routes.live.ok ? null : <> <button type="button" className={quiet} onClick={onSetup}>Set up bank transfers</button></>}
        </p>
      </div>
      {route === "outside" ? (
        <Field label="Method">
          <Select value={method} options={methods.filter((m) => m !== "payroll").map((m) => ({ value: m, label: m.replace("_", " ") }))} onValueChange={(next) => next && setMethod(next)} />
        </Field>
      ) : null}
      {live ? (
        <div className="grid gap-3">
          <SegmentedControl label="When to send" value={later ? "later" : "now"} options={[{ id: "now", label: "Send ACH now" }, { id: "later", label: "Schedule ACH" }]} onChange={(next) => change(() => setLater(next === "later"))} />
          {later ? (
            <div className="grid grid-cols-2 gap-3">
              <Field label="Day"><TextInput type="date" value={on} min={today} max={addDays(today, 30)} onChange={(e) => change(() => setOn(e.target.value))} /></Field>
              <Field label="Time"><TextInput type="time" value={time} onChange={(e) => change(() => setTime(e.target.value))} /></Field>
              <TimezoneNote timezone={timezone} className="col-span-2" />
            </div>
          ) : null}
        </div>
      ) : null}
      {!preview ? null : (
        <>
          {preview.plan ? <FundingLine plan={preview.plan} transfers={preview.recipients.length} checked={preview.plan.checkedAt ? moment(preview.plan.checkedAt, timezone, true) : null} fees={preview.feesWords} /> : null}
          <dl className="grid gap-x-4 gap-y-1.5 text-[13px] leading-snug sm:grid-cols-[auto_minmax(0,1fr)]">
            <dt className="text-muted-foreground">Paid from</dt>
            <dd className="text-strong">{preview.funding}</dd>
            <dt className="text-muted-foreground">{live ? "Sends" : "When"}</dt>
            <dd className="text-strong">{live && !preview.when.scheduled ? "As soon as you approve" : preview.when.words}. <span className="text-muted-foreground">{preview.when.arrival}</span></dd>
            {preview.plan ? null : (
              <>
                <dt className="text-muted-foreground">Fees</dt>
                <dd className="text-muted-foreground">{preview.feesWords}</dd>
              </>
            )}
          </dl>
          {!preview.gate.ok ? (
            <PayNote alert title="This run can't be approved yet" action={live && routes.live.ok ? <Button size="sm" variant="outline" loading={again.busy} onClick={() => void again.check()}><RotateCcw aria-hidden /> Check with Stripe</Button> : undefined}>
              {preview.gate.words}
              <FormError message={again.error} />
            </PayNote>
          ) : null}
          <label className={cn("flex items-start gap-2.5 rounded-xl border bg-card px-3.5 py-3 text-sm leading-snug text-strong", confirmed ? "border-brand-500" : "border-border")}>
            <Checkbox className="mt-0.5" checked={confirmed} disabled={!preview.gate.ok || preview.recipients.length === 0} onCheckedChange={(checked) => setConsent(checked === true ? preview.bindsTo : null)} />
            <span>{preview.lines.join(" ")}</span>
          </label>
        </>
      )}
      <FormError message={error} />
      <div className="grid gap-2">
        <Button variant="primary" size="xl" loading={busy} disabled={!preview || !confirmed || !preview.gate.ok} onClick={() => void approve()}>
          {live ? (later ? "Schedule ACH" : "Send ACH now") : "Approve"}{preview ? ` · ${usd(preview.totalCents)}` : ""}
        </Button>
        <p className="text-center text-xs text-muted-foreground">Approving sets these jobs aside. If anything changes before you approve, it asks you to look again.</p>
      </div>
    </PaySheet>
  );
}

type Recipient = FunctionReturnType<typeof api.payRelease.preview>["recipients"][number];

function PersonLine({ person: r, onLeave }: { person: Recipient; onLeave?: () => void }) {
  const [open, setOpen] = useState(false);
  return (
    <li>
      <div className="flex items-center gap-3 px-3.5 py-2.5">
        <PayFace name={r.name} />
        <button type="button" aria-expanded={open} onClick={() => setOpen(!open)} className="min-w-0 flex-1 rounded-md text-left focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-500">
          <span className="block text-sm font-semibold text-strong">{r.name}</span>
          <span className="block text-xs text-muted-foreground">{r.blocked ? null : r.method ?? "No method"}</span>
          <span className="flex items-center gap-1 text-xs text-muted-foreground">{jobs(r.lines.length)} <ChevronDown aria-hidden className={cn("size-3 transition-transform motion-reduce:transition-none", open && "rotate-180")} /></span>
        </button>
        <span className="text-sm font-semibold text-strong tabular-nums">{usd(r.amountCents)}</span>
        {onLeave ? <button type="button" aria-label={`Leave ${r.name} out`} onClick={onLeave} className="grid size-9 shrink-0 place-items-center rounded-lg text-muted-foreground hover:bg-muted hover:text-strong focus-visible:outline-2 focus-visible:outline-brand-500"><X aria-hidden className="size-4" /></button> : null}
      </div>
      {r.blocked ? <p className="px-3.5 pb-2.5 text-[13px] leading-snug text-muted-foreground"><span className="font-medium text-destructive-foreground">{r.blocked.words}</span> {r.blocked.next}</p> : null}
      {open ? <div className="bg-muted/40 px-3.5 pb-3"><JobLines lines={r.lines} /></div> : null}
    </li>
  );
}
