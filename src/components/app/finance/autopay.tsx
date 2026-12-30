"use client";

/**
 * Finance › Team Pay › Pay run › Autopay. A standing authorization to pay named contractors on a schedule, kept apart from
 * the review reminder, which never pays. It is off until an Owner reviews it and agrees, and every change or resume is a
 * new review. What was agreed to, word for word, stays listed.
 */
import { useMutation, useQuery } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { useState } from "react";

import { useCompany } from "@/components/app/company";
import { Field, FormError, TextInput, useRun } from "@/components/app/form";
import { Modal } from "@/components/app/modal";
import { useNow } from "@/components/app/use-now";
import { Clock, Pause, RefreshCw } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { CentsField, Disclosure, TimezoneNote, useConfirm } from "@/components/ui/fields";
import { Checkbox, RadioGroup, SegmentedControl } from "@/components/ui/selection";
import { Skeleton } from "@/components/ui/skeleton";
import { clientKey, moment, usd } from "@/lib/app/finance";
import { useStableQuery } from "@/lib/app/stable-query";
import { cn } from "@/lib/utils";

import { api } from "../../../../convex/_generated/api";
import type { Id } from "../../../../convex/_generated/dataModel";
import { Chip, PayNote, Sandbox, STAGE_LOOK, type Tone } from "./ach-parts";
import { useAchRefresh } from "./ach-setup";

type Panel = FunctionReturnType<typeof api.payAutopay.panel>;
type Plan = NonNullable<Panel["plan"]>;
type Cadence = Plan["cadence"];

const STATUS: Record<Plan["status"], { label: string; tone: Tone }> = { active: { label: "On", tone: "success" }, paused: { label: "Paused", tone: "warning" }, canceled: { label: "Canceled", tone: "muted" }, ended: { label: "Finished", tone: "muted" } };
const OUTCOME: Record<Panel["history"][number]["outcome"], { label: string; tone: Tone }> = { released: { label: "Sent", tone: "info" }, empty: { label: "Nothing owed", tone: "muted" }, skipped: { label: "Skipped", tone: "muted" }, blocked: { label: "Not sent", tone: "danger" }, missed: { label: "Missed", tone: "danger" } };

const addDays = (date: string, days: number) => {
  const [y, m, d] = date.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d + days, 12)).toISOString().slice(0, 10);
};

export function Autopay() {
  const { companyId, timezone } = useCompany();
  const now = useNow();
  const data = useStableQuery(api.payAutopay.panel, now ? { companyId, asOf: now } : "skip");
  const pause = useMutation(api.payAutopay.pause);
  const cancel = useMutation(api.payAutopay.cancel);
  const skip = useMutation(api.payAutopay.skipNext);
  const { ask, element } = useConfirm();
  const { busy, error, run } = useRun();
  const [editing, setEditing] = useState(false);
  if (!data) return <Skeleton className="h-20 rounded-2xl" />;
  // Nothing to automate until the company's own account is connected; setup above says how.
  if (!data.connected && !data.plan) return null;
  const { plan } = data;
  const active = plan?.status === "active";
  const next = plan?.next[0];
  return (
    <section aria-label="Autopay" className="rounded-2xl border border-border bg-card">
      <div className="flex flex-wrap items-start justify-between gap-3 px-4 py-4 sm:px-5">
        <div className="min-w-0 flex-1 basis-64">
          <h2 className="flex flex-wrap items-center gap-2 font-heading text-base tracking-tight text-strong">
            <RefreshCw className="size-4 text-brand-600" aria-hidden /> Autopay
            {plan ? <Chip tone={STATUS[plan.status].tone}>{STATUS[plan.status].label}</Chip> : <Chip tone="muted">Off</Chip>}
            {data.sandbox ? <Sandbox /> : null}
          </h2>
          <p className="mt-0.5 text-sm text-muted-foreground">
            {active && next ? <>Next payday <span className="font-medium text-strong">{next.words}</span>{next.skipped ? ", skipped" : ""}. {next.covers}.</> : plan?.paused ? `${plan.paused.words} ${plan.paused.next}` : "Pay the contractors you choose on a schedule, with approved pay only. You still approve each job. Separate from the reminder, which never pays."}
          </p>
        </div>
        <span className="flex flex-wrap gap-2">
          {active && next ? (
            <Button size="sm" variant="outline" loading={busy} onClick={() => void run(() => skip({ companyId, payOn: next.on, skip: !next.skipped }))}>
              {next.skipped ? "Don't skip it" : "Skip next payday"}
            </Button>
          ) : null}
          {active ? (
            <Button size="sm" variant="secondary" onClick={() => void ask({ title: "Pause autopay?", body: "Nothing more is sent from this moment, including any transfer Stripe hasn't been asked for yet. Starting again needs your review.", confirmLabel: "Pause autopay", cancelLabel: "Keep it on", action: () => pause({ companyId }) })}>
              <Pause aria-hidden /> Pause
            </Button>
          ) : null}
          <Button size="sm" variant={plan && active ? "ghost" : "secondary"} disabled={!data.on || !data.connected} onClick={() => setEditing(true)}>
            {active ? "Edit" : plan?.status === "paused" ? "Review and resume" : "Set up autopay"}
          </Button>
          {plan && (active || plan.status === "paused") ? (
            <Button size="sm" variant="ghost" onClick={() => void ask({ title: "Cancel autopay?", body: "The authorization ends now. Transfers Stripe hasn't been asked for are canceled and stay owed. The history is kept.", confirmLabel: "Cancel autopay", cancelLabel: "Keep autopay", tone: "danger", action: () => cancel({ companyId }) })}>
              Cancel
            </Button>
          ) : null}
        </span>
      </div>
      <div className="grid gap-3 px-4 pb-4 empty:hidden sm:px-5">
        <FormError message={error} />
        {!data.on ? <p className="text-sm text-muted-foreground">Autopay is turned off here. You can still send or schedule each run yourself.</p> : null}
        {active && plan.warning ? <PayNote alert title="The next payday would not be sent as things are">{plan.warning.words} {plan.warning.next}</PayNote> : null}
        {active && data.candidates.some((c) => c.changed) ? <PayNote alert title="Someone's bank details changed">{data.candidates.filter((c) => c.changed).map((c) => c.name).join(", ")} won&apos;t be paid by autopay until you review it. Choose Edit.</PayNote> : null}
        {active ? (
          <ol className="grid gap-2 sm:grid-cols-3" aria-label="Next paydays">
            {plan.next.map((p) => (
              <li key={p.on} className={cn("rounded-xl border px-3 py-2 text-sm", p.skipped ? "border-dashed border-border text-muted-foreground" : "border-brand-500/20 bg-brand-500/5")}>
                <span className="block font-medium text-strong">{p.words}{p.skipped ? " · skipped" : ""}</span>
                <span className="block text-xs text-muted-foreground">{p.covers}</span>
              </li>
            ))}
          </ol>
        ) : null}
        {data.history.length ? (
          <Disclosure variant="plain" title="What happened" summary={`Last ${data.history.length} payday${data.history.length === 1 ? "" : "s"}`} defaultOpen={data.history[0].outcome === "blocked" || data.history[0].outcome === "missed"}>
            <ul className="grid gap-0">
              {data.history.map((h, i) => {
                const look = h.stage ? STAGE_LOOK[h.stage] : OUTCOME[h.outcome];
                return (
                  <li key={`${h.payOn}-${i}`} className="border-t border-border py-2 text-sm first:border-t-0">
                    <span className="flex flex-wrap items-center gap-2">
                      <span className="font-medium text-strong">{h.day}</span>
                      <Chip tone={look.tone}>{look.label}</Chip>
                      {h.totalCents ? <span className="tabular-nums text-strong">{usd(h.totalCents)}</span> : null}
                    </span>
                    <span className="block text-xs text-muted-foreground">{h.words}</span>
                    {h.next ? <span className="block text-xs text-strong">{h.next}</span> : null}
                    {h.leftOut.map((l, n) => <span key={n} className="block text-xs text-muted-foreground"><span className="text-strong">{l.name}, <span className="tabular-nums">{usd(l.cents)}</span> not sent:</span> {l.words}</span>)}
                  </li>
                );
              })}
            </ul>
          </Disclosure>
        ) : null}
        {data.agreements.length ? (
          <Disclosure variant="plain" title="What you authorized" summary={`${data.agreements.length} version${data.agreements.length === 1 ? "" : "s"}`}>
            <ul className="grid gap-3">
              {data.agreements.map((a) => (
                <li key={a.revision} className="text-xs text-muted-foreground">
                  <p className="font-medium text-strong">Version {a.revision}, {a.by}, {moment(a.at, timezone, true)}</p>
                  <ul className="list-disc pl-4">{a.words.map((line) => <li key={line}>{line}</li>)}</ul>
                  <p className="mt-0.5">{a.contractors.map((c) => `${c.name}, bank ending ${c.last4}, up to ${usd(c.capCents)}`).join("; ")}.</p>
                </li>
              ))}
            </ul>
          </Disclosure>
        ) : null}
      </div>
      {editing ? <AutopayDialog data={data} onClose={() => setEditing(false)} /> : null}
      {element}
    </section>
  );
}

function AutopayDialog({ data, onClose }: { data: Panel; onClose: () => void }) {
  const { companyId, timezone } = useCompany();
  const plan = data.plan && data.plan.status !== "canceled" ? data.plan : null;
  const [asOf] = useState(() => Date.now());
  const [cadence, setCadence] = useState<Cadence>(plan?.cadence ?? "weekly");
  const [firstOn, setFirstOn] = useState(plan?.next[0]?.on ?? addDays(data.today, 7));
  const [time, setTime] = useState(plan?.time ?? "09:00");
  const [endOn, setEndOn] = useState<string | null>(plan?.endOn ?? null);
  // Nobody is chosen for the Owner: a first authorization starts empty, and a later one with who was already in it.
  const [caps, setCaps] = useState<Record<string, number | null>>(() => Object.fromEntries((plan?.contractors ?? []).filter((c) => data.candidates.some((x) => x.cleanerId === c.cleanerId && x.ready)).map((c) => [c.cleanerId, c.capCents])));
  const [limit, setLimit] = useState<number | null>(plan?.runLimitCents ?? null);
  const [consent, setConsent] = useState<string | null>(null);
  const [key] = useState(() => clientKey());
  const contractors = Object.entries(caps).map(([id, capCents]) => ({ cleanerId: id as Id<"cleaners">, capCents: capCents ?? 0 }));
  const args = { companyId, cadence, firstOn, time, endOn, contractors, runLimitCents: limit ?? 0 };
  const review = useQuery(api.payAutopay.review, { ...args, asOf });
  const authorize = useMutation(api.payAutopay.authorize);
  const again = useAchRefresh();
  const { busy, error, run } = useRun();
  // Agreed to exactly these words and choices: anything changed unticks it.
  const agreed = Boolean(review?.ok) && consent === review?.bindsTo;
  const toggle = (id: string, on: boolean) => setCaps(({ [id]: had, ...rest }) => (on ? { ...rest, [id]: had ?? null } : rest));
  return (
    <Modal open onClose={onClose} title={plan ? "Review autopay" : "Set up autopay"} description="You authorize it once, for these people and limits. Nothing is sent until you do, and you can pause or cancel any time.">
      <form className="grid gap-4" onSubmit={(e) => (e.preventDefault(), void run(async () => { await authorize({ ...args, bindsTo: review!.bindsTo, clientKey: key, confirmed: agreed }); onClose(); }))}>
        <SegmentedControl label="How often" value={cadence} options={[{ id: "weekly", label: "Weekly" }, { id: "biweekly", label: "Every two weeks" }, { id: "monthly", label: "Monthly" }]} onChange={setCadence} />
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="First payday"><TextInput type="date" value={firstOn} min={data.today} onChange={(e) => setFirstOn(e.target.value)} required /></Field>
          <Field label="Time"><TextInput type="time" value={time} onChange={(e) => setTime(e.target.value)} required /></Field>
          <TimezoneNote timezone={timezone} className="sm:col-span-2" />
        </div>
        <Field label="Until">
          <RadioGroup value={endOn === null ? "always" : "date"} onValueChange={(v) => setEndOn(v === "date" ? addDays(firstOn || data.today, 84) : null)} options={[{ value: "always", label: "Continue until canceled" }, { value: "date", label: "A last payday" }]} />
        </Field>
        {endOn !== null ? <Field label="Last payday on or before"><TextInput type="date" value={endOn} min={firstOn} onChange={(e) => setEndOn(e.target.value)} required /></Field> : null}
        <fieldset className="grid gap-2">
          <legend className="mb-1 text-sm font-medium text-strong">Who, and the most for each payday</legend>
          {data.candidates.length === 0 ? <p className="text-sm text-muted-foreground">No independent contractors yet.</p> : null}
          {data.candidates.map((c) => {
            const on = c.cleanerId in caps;
            return (
              <div key={c.cleanerId} className={cn("grid items-center gap-2 rounded-xl border px-3 py-2 sm:grid-cols-[minmax(0,1fr)_9rem]", on ? "border-brand-500/40 bg-brand-500/5" : "border-border")}>
                <label className="flex min-h-11 items-center gap-2.5 text-sm">
                  <Checkbox checked={on} disabled={!c.ready && !on} onCheckedChange={(next) => toggle(c.cleanerId, next === true)} />
                  <span className="min-w-0">
                    <span className="font-medium text-strong">{c.name}</span>
                    <span className="block text-xs text-muted-foreground">{c.ready ? `Bank ending ${c.last4}${c.changed ? ", changed since you authorized it" : ""}` : c.why}</span>
                  </span>
                </label>
                {on ? <CentsField aria-label={`Most for ${c.name} on one payday`} cents={caps[c.cleanerId]} onCents={(cents) => setCaps({ ...caps, [c.cleanerId]: cents })} /> : null}
              </div>
            );
          })}
          <p className="text-xs text-muted-foreground">Someone you hire later is never added by itself.</p>
        </fieldset>
        <Field label="Most one payday can need" hint={data.limits ? `Including a ${usd(data.limits.bufferPerTransferCents)} fee buffer for each transfer. Up to ${usd(data.limits.runCents)}.` : undefined}>
          <CentsField cents={limit} onCents={setLimit} />
        </Field>
        {!review ? <Skeleton className="h-32" /> : (
          <>
            {review.next.length ? (
              <div className="rounded-2xl border border-brand-500/20 bg-brand-500/5 px-4 py-3">
                <h3 className="flex items-center gap-1.5 text-sm font-medium text-strong"><Clock className="size-4 text-brand-600" aria-hidden /> Next paydays</h3>
                <ol className="mt-1.5 grid gap-1.5">
                  {review.next.map((p) => <li key={p.on} className="text-sm text-strong">{p.words}<span className="block text-xs text-muted-foreground">{p.covers}</span></li>)}
                </ol>
              </div>
            ) : null}
            {review.problems.length ? (
              <PayNote alert title="Before you can authorize this" action={<Button size="sm" variant="outline" loading={again.busy} onClick={() => void again.check()}><RefreshCw aria-hidden /> Check with Stripe</Button>}>
                <ul className="list-disc pl-4">{review.problems.map((p) => <li key={p}>{p}</li>)}</ul>
                <FormError message={again.error} />
              </PayNote>
            ) : (
              <div className="grid gap-3 rounded-xl border border-border px-3.5 py-3">
                <h3 className="text-sm font-medium text-strong">What you authorize</h3>
                <ul className="grid list-disc gap-1.5 pl-4 text-sm text-strong">{review.words.map((line) => <li key={line}>{line}</li>)}</ul>
                <label className="flex min-h-11 items-start gap-2.5 border-t border-border pt-3 text-sm font-medium text-strong">
                  <Checkbox className="mt-0.5" checked={agreed} onCheckedChange={(next) => setConsent(next === true ? review.bindsTo : null)} />
                  <span>I authorize these recurring transfers on our company&apos;s behalf.</span>
                </label>
              </div>
            )}
          </>
        )}
        <FormError message={error} />
        <div className="flex flex-wrap justify-end gap-2">
          <Button variant="ghost" onClick={onClose}>Back</Button>
          <Button type="submit" variant="primary" loading={busy} disabled={!agreed}>{plan?.status === "active" ? "Authorize changes" : plan ? "Authorize and resume" : "Turn on autopay"}</Button>
        </div>
      </form>
    </Modal>
  );
}
