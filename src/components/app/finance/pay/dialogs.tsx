"use client";

/** What the pay pages open to change something: hours, an adjustment, a tip, a payment made by hand, how someone is paid, and a note sent about pay. */
import { useMutation, useQuery } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { useState } from "react";

import { useCompany } from "@/components/app/company";
import { Field, FormError, TextInput, useRun } from "@/components/app/form";
import { Modal } from "@/components/app/modal";
import { Mail, MessageSquareText, Minus, Plus } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { MoneyField, NumberField, PercentField } from "@/components/ui/fields";
import { Checkbox, RadioButtonGroup, SegmentedControl, Select } from "@/components/ui/selection";
import { Skeleton } from "@/components/ui/skeleton";
import { clientKey, moment, moneyInput, parseMoney, todayKey, usd } from "@/lib/app/finance";
import { inParts } from "@/lib/app/in-parts";
import { useRetryKey } from "@/lib/app/retry-key";
import { cn } from "@/lib/utils";

import { api } from "../../../../../convex/_generated/api";
import type { Id } from "../../../../../convex/_generated/dataModel";
import { PayNote } from "../ach-parts";

export type JobRow = FunctionReturnType<typeof api.teamPay.overview>["rows"][number];
export type Person = NonNullable<FunctionReturnType<typeof api.teamPay.cleaner>>;
type CleanerPayment = Person["payments"][number];

const PAY_METHODS = [
  { id: "zelle", label: "Zelle" },
  { id: "venmo", label: "Venmo" },
  { id: "cash", label: "Cash" },
  { id: "check", label: "Check" },
  { id: "bank_transfer", label: "Bank transfer" },
  { id: "payroll", label: "Through payroll" },
  { id: "other", label: "Other" },
] as const;

export const hours = (minutes: number) => {
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return h === 0 ? `${m} min` : m === 0 ? `${h} h` : `${h} h ${m} min`;
};

export function ApproveAllDialog({ rows, open, onClose }: { rows: JobRow[]; open: boolean; onClose: () => void }) {
  const { companyId } = useCompany();
  const approveMany = useMutation(api.teamPay.approveMany);
  const { busy, error, run } = useRun();
  const [done, setDone] = useState<{ approved: number; total: number } | null>(null);
  const total = rows.reduce((s, r) => s + (r.totalCents ?? 0), 0);
  return (
    <Modal open={open} onClose={() => (setDone(null), onClose())} title={`Approve ${rows.length} jobs`} description="Only jobs with nothing to check are included. Approving agrees the amount; it isn't a payment.">
      {done ? (
        <div className="grid gap-3">
          <PayNote title={`${done.approved} of ${done.total} approved`}>Anything that changed since this list loaded was left for you to review.</PayNote>
          <div className="flex justify-end">
            <Button onClick={() => (setDone(null), onClose())}>Done</Button>
          </div>
        </div>
      ) : (
        <div className="grid gap-4">
          <ul className="max-h-72 divide-y divide-border overflow-y-auto rounded-xl border border-border">
            {rows.map((r) => (
              <li key={r.id} className="flex items-center gap-3 px-3 py-2.5 text-sm">
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-medium text-strong">{r.cleaner}</span>
                  <span className="block truncate text-xs text-muted-foreground">
                    {r.service} · {r.day} · {r.basis}
                  </span>
                </span>
                <span className="tabular-nums text-strong">{usd(r.totalCents ?? 0)}</span>
              </li>
            ))}
          </ul>
          <p className="text-sm text-muted-foreground">{usd(total)} in total.</p>
          <FormError message={error} />
          <div className="flex justify-end gap-2">
            <Button variant="ghost" onClick={onClose}>
              Cancel
            </Button>
            <Button variant="default" disabled={busy || !rows.length} onClick={() => run(async () => {
              const parts = await inParts(rows.map((r) => ({ earningId: r.id, bindsTo: r.bindsTo! })), 100, (items) => approveMany({ companyId, items }));
              setDone({ approved: parts.reduce((sum, part) => sum + part.approved, 0), total: rows.length });
            })}>
              Approve {usd(total)}
            </Button>
          </div>
        </div>
      )}
    </Modal>
  );
}

export function HoursDialog({ open, onClose, earningId, current, corrected }: { open: boolean; onClose: () => void; earningId: Id<"earnings">; current: number; corrected: boolean }) {
  const { companyId } = useCompany();
  const correct = useMutation(api.teamPay.correctHours);
  const { busy, error, run } = useRun();
  const [h, setH] = useState(String(Math.floor(current / 60)));
  const [m, setM] = useState(String(current % 60));
  const [reason, setReason] = useState("");
  const minutes = Number(h) * 60 + Number(m);
  return (
    <Modal open={open} onClose={onClose} title="Correct the hours" description="The cleaner's statement shows your correction and its reason.">
      <form className="grid gap-4" onSubmit={(event) => (event.preventDefault(), void run(async () => (await correct({ companyId, earningId, minutes, reason }), onClose())))}>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Hours">
            <NumberField min={0} max={16} suffix="hours" value={h} onChange={setH} />
          </Field>
          <Field label="Minutes">
            <NumberField min={0} max={59} suffix="minutes" value={m} onChange={setM} />
          </Field>
        </div>
        <Field label="Why">
          <TextInput value={reason} maxLength={300} onChange={(e) => setReason(e.target.value)} placeholder="Forgot to mark complete; left at 2:15" />
        </Field>
        <FormError message={error} />
        <div className="flex justify-end gap-2">
          {corrected ? (
            <Button variant="ghost" disabled={busy} onClick={() => run(async () => (await correct({ companyId, earningId, minutes: null, reason: "" }), onClose()))}>
              Use recorded time
            </Button>
          ) : null}
          <Button type="submit" variant="default" disabled={busy || !reason.trim() || !Number.isFinite(minutes) || minutes < 1}>
            Save {hours(Number.isFinite(minutes) ? minutes : 0)}
          </Button>
        </div>
      </form>
    </Modal>
  );
}

export function AdjustDialog({ open, onClose, earningId }: { open: boolean; onClose: () => void; earningId: Id<"earnings"> }) {
  const { companyId } = useCompany();
  const add = useMutation(api.teamPay.addAdjustment);
  const { busy, error, run } = useRun();
  const [direction, setDirection] = useState<"add" | "take">("add");
  const [amount, setAmount] = useState("");
  const [reason, setReason] = useState("");
  const cents = parseMoney(amount);
  return (
    <Modal open={open} onClose={onClose} title="Adjust pay for this job" description="Each adjustment keeps its reason, and the cleaner sees it on their statement.">
      <form className="grid gap-4" onSubmit={(event) => (event.preventDefault(), cents && void run(async () => (await add({ companyId, earningId, cents: direction === "add" ? cents : -cents, reason }), onClose())))}>
        <RadioButtonGroup className="grid grid-cols-2 gap-2">
          {(["add", "take"] as const).map((d) => (
            <button key={d} type="button" role="radio" aria-checked={direction === d} onClick={() => setDirection(d)} className={cn("inline-flex items-center justify-center gap-1.5 rounded-lg border px-3 py-2 text-sm", direction === d ? "border-brand-500/60 bg-brand-500/8 text-strong" : "border-border text-muted-foreground")}>
              {d === "add" ? <Plus className="size-4" aria-hidden /> : <Minus className="size-4" aria-hidden />}
              {d === "add" ? "Add to pay" : "Take off pay"}
            </button>
          ))}
        </RadioButtonGroup>
        <Field label="Amount">
          <MoneyField value={amount} onChange={(text) => setAmount(text)} placeholder="15.00" />
        </Field>
        <Field label="Reason">
          <TextInput value={reason} maxLength={300} onChange={(e) => setReason(e.target.value)} placeholder="Stayed an extra 30 minutes for the oven" />
        </Field>
        <FormError message={error} />
        <div className="flex justify-end">
          <Button type="submit" variant="default" disabled={busy || !cents || !reason.trim()}>
            {direction === "add" ? "Add" : "Take off"} {cents ? usd(cents) : ""}
          </Button>
        </div>
      </form>
    </Modal>
  );
}

export function TipDialog({ open, onClose, jobId }: { open: boolean; onClose: () => void; jobId: Id<"jobs"> }) {
  const { companyId } = useCompany();
  const record = useMutation(api.teamPay.recordTip);
  const { busy, error, run } = useRun();
  const [amount, setAmount] = useState("");
  const [note, setNote] = useState("");
  const [confirmed, setConfirmed] = useState(false);
  const cents = parseMoney(amount);
  return (
    <Modal open={open} onClose={onClose} title="Record a tip" description="A tip the customer gave outside the pay page. All of it goes to this job's crew, split evenly.">
      <form className="grid gap-4" onSubmit={(event) => (event.preventDefault(), cents && void run(async () => (await record({ companyId, jobId, amountCents: cents, note: note || null, confirmedReceived: confirmed }), onClose())))}>
        <Field label="Tip">
          <MoneyField value={amount} onChange={(text) => setAmount(text)} placeholder="20.00" />
        </Field>
        <Field label="Note" hint="Optional">
          <TextInput value={note} maxLength={300} onChange={(e) => setNote(e.target.value)} placeholder="Cash left on the counter" />
        </Field>
        <label className="flex items-start gap-2.5 rounded-xl border border-border bg-muted/40 px-3.5 py-3 text-sm text-strong">
          <Checkbox checked={confirmed} onCheckedChange={(checked) => setConfirmed(checked)} className="mt-0.5" />
          <span>The customer gave this tip for this job.</span>
        </label>
        <FormError message={error} />
        <div className="flex justify-end">
          <Button type="submit" variant="default" disabled={busy || !cents || !confirmed}>
            Record {cents ? usd(cents) : "tip"}
          </Button>
        </div>
      </form>
    </Modal>
  );
}

export function PaymentDialog({ cleanerId, preselect, open, onClose }: { cleanerId: Id<"cleaners">; preselect?: Id<"earnings">[]; open: boolean; onClose: () => void }) {
  return (
    <Modal open={open} onClose={onClose} title="Record a payment" description="Selestial doesn't send this money. Pay the way you usually do, then record it here.">
      <PaymentForm cleanerId={cleanerId} preselect={preselect} onDone={onClose} />
    </Modal>
  );
}

function PaymentForm({ cleanerId, preselect, onDone }: { cleanerId: Id<"cleaners">; preselect?: Id<"earnings">[]; onDone: () => void }) {
  const { companyId, timezone } = useCompany();
  const data = useQuery(api.teamPay.cleaner, { companyId, cleanerId });
  const owed = (data?.rows ?? []).filter((r) => r.owedCents > 0);
  const [picked, setPicked] = useState<Id<"earnings">[] | null>(preselect ?? null);
  // The oldest first, up to what one payment covers (convex/teamPay.ts PER_PAYMENT).
  const chosen = picked ?? owed.slice(-200).map((r) => r.id);
  const preview = useQuery(api.teamPay.paymentPreview, chosen.length ? { companyId, cleanerId, earningIds: chosen } : "skip");
  const record = useMutation(api.teamPay.recordPayment);
  const { busy, error, run } = useRun();
  const [method, setMethod] = useState<(typeof PAY_METHODS)[number]["id"]>(data?.engagement === "employee" ? "payroll" : "zelle");
  const [stage, setStage] = useState<"paid" | "started">("paid");
  const [paidOn, setPaidOn] = useState(todayKey(timezone));
  const [reference, setReference] = useState("");
  const [confirmed, setConfirmed] = useState(false);
  const [key] = useState(clientKey);
  if (!data) return <Skeleton className="h-48 rounded-xl" />;
  if (!owed.length) return <p className="text-sm text-muted-foreground">Nothing approved is waiting to be paid for {data.name}.</p>;
  return (
    <form
      className="grid gap-4"
      onSubmit={(event) => {
        event.preventDefault();
        if (!preview || preview.blocked) return;
        void run(async () => {
          await record({ companyId, cleanerId, earningIds: chosen, method, stage, paidOn: stage === "paid" ? paidOn : null, reference: reference || null, note: null, confirmedPaid: confirmed, bindsTo: preview.bindsTo, clientKey: key });
          onDone();
        });
      }}
    >
      <fieldset className="grid gap-1.5">
        <legend className="mb-1 text-sm font-medium text-strong">Jobs this pays for · {data.name}</legend>
        <ul className="max-h-48 divide-y divide-border overflow-y-auto rounded-xl border border-border">
          {owed.map((r) => (
            <li key={r.id}>
              <label className="flex items-center gap-3 px-3 py-2 text-sm">
                <Checkbox checked={chosen.includes(r.id)} onCheckedChange={(checked) => setPicked(checked ? [...chosen, r.id] : chosen.filter((id) => id !== r.id))} />
                <span className="min-w-0 flex-1 truncate text-strong">
                  {r.service} · {r.day}
                  {r.lateTipCents ? <span className="text-muted-foreground"> · tip that came later</span> : null}
                </span>
                <span className="tabular-nums text-strong">{usd(r.owedCents)}</span>
              </label>
            </li>
          ))}
        </ul>
      </fieldset>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="How you paid">
          <Select value={method} onValueChange={(next) => setMethod((next ?? "") as typeof method)} options={PAY_METHODS.map((m) => ({ value: m.id, label: m.label }))} />
        </Field>
        <Field label="Reference" hint="Optional: check number, confirmation">
          <TextInput value={reference} maxLength={80} onChange={(e) => setReference(e.target.value)} />
        </Field>
      </div>
      <RadioButtonGroup aria-label="Where it stands" className="grid gap-2 sm:grid-cols-2">
        {(
          [
            { id: "paid", label: "It's paid", body: "The money reached them." },
            { id: "started", label: "Payment started", body: "On its way; confirm it later." },
          ] as const
        ).map((o) => (
          <button key={o.id} type="button" role="radio" aria-checked={stage === o.id} onClick={() => setStage(o.id)} className={cn("rounded-xl border p-3 text-left", stage === o.id ? "border-brand-500/60 bg-brand-500/8" : "border-border")}>
            <span className="block text-sm font-medium text-strong">{o.label}</span>
            <span className="block text-xs text-muted-foreground">{o.body}</span>
          </button>
        ))}
      </RadioButtonGroup>
      {stage === "paid" ? (
        <>
          <Field label="Day paid">
            <TextInput type="date" value={paidOn} max={todayKey(timezone)} onChange={(e) => setPaidOn(e.target.value)} />
          </Field>
          <label className="flex items-start gap-2.5 rounded-xl border border-border bg-muted/40 px-3.5 py-3 text-sm text-strong">
            <Checkbox checked={confirmed} onCheckedChange={(checked) => setConfirmed(checked)} className="mt-0.5" />
            <span>I paid {data.name} this amount. It isn&apos;t only scheduled or promised.</span>
          </label>
        </>
      ) : null}
      {preview ? (
        <ul className="grid gap-1 rounded-xl border border-border bg-muted/40 px-3.5 py-3 text-sm text-strong">
          {preview.blocked ? <li className="text-destructive-foreground">{preview.blocked}</li> : preview.lines.map((l) => <li key={l}>{l}</li>)}
        </ul>
      ) : null}
      <FormError message={error} />
      <div className="flex justify-end gap-2">
        <Button variant="ghost" onClick={onDone}>
          Cancel
        </Button>
        <Button type="submit" variant="default" disabled={busy || !preview || Boolean(preview.blocked) || (stage === "paid" && !confirmed)}>
          {stage === "paid" ? `Record ${usd(preview?.totalCents ?? 0)} paid` : `Record ${usd(preview?.totalCents ?? 0)} started`}
        </Button>
      </div>
    </form>
  );
}

export function ConfirmPaidDialog({ payment, cleaner, onClose }: { payment: CleanerPayment; cleaner: string; onClose: () => void }) {
  const { companyId, timezone } = useCompany();
  const confirm = useMutation(api.teamPay.confirmPaid);
  const { busy, error, run } = useRun();
  const [paidOn, setPaidOn] = useState(todayKey(timezone));
  const [confirmed, setConfirmed] = useState(false);
  return (
    <Modal open onClose={onClose} title={`Confirm ${usd(payment.amountCents)} was paid`} description={`Started ${moment(payment.startedAt, timezone)} by ${payment.method}${payment.reference ? ` · ${payment.reference}` : ""}.`}>
      <form className="grid gap-4" onSubmit={(event) => (event.preventDefault(), void run(async () => (await confirm({ companyId, paymentId: payment.id, paidOn, confirmedPaid: confirmed }), onClose())))}>
        <Field label="Day it arrived">
          <TextInput type="date" value={paidOn} max={todayKey(timezone)} onChange={(e) => setPaidOn(e.target.value)} />
        </Field>
        <label className="flex items-start gap-2.5 rounded-xl border border-border bg-muted/40 px-3.5 py-3 text-sm text-strong">
          <Checkbox checked={confirmed} onCheckedChange={(checked) => setConfirmed(checked)} className="mt-0.5" />
          <span>The money reached {cleaner}.</span>
        </label>
        <FormError message={error} />
        <div className="flex justify-end">
          <Button type="submit" variant="default" disabled={busy || !confirmed}>
            Mark paid
          </Button>
        </div>
      </form>
    </Modal>
  );
}

export function ReasonDialog({ open, onClose, title, description, label, action, onSubmit }: { open: boolean; onClose: () => void; title: string; description?: string; label: string; action: string; onSubmit: (reason: string) => Promise<unknown> }) {
  const { busy, error, run } = useRun();
  const [reason, setReason] = useState("");
  return (
    <Modal open={open} onClose={() => (setReason(""), onClose())} title={title} description={description}>
      <form className="grid gap-4" onSubmit={(event) => (event.preventDefault(), void run(async () => (await onSubmit(reason.trim()), setReason(""), onClose())))}>
        <Field label={label}>
          <TextInput autoFocus value={reason} maxLength={300} onChange={(e) => setReason(e.target.value)} />
        </Field>
        <FormError message={error} />
        <div className="flex justify-end gap-2">
          <Button variant="ghost" onClick={onClose}>
            Keep it
          </Button>
          <Button type="submit" variant="destructive" disabled={busy || !reason.trim()}>
            {action}
          </Button>
        </div>
      </form>
    </Modal>
  );
}

export function PayMethod({ cleaner }: { cleaner: Person }) {
  if (cleaner.engagement === "subcontractor") {
    return (
      <p className="rounded-xl border border-border px-3.5 py-2.5 text-sm text-muted-foreground">
        Supplied by a subcontractor company. Their pay goes to that company, under its arrangement in Cleaners › Subcontractor companies.
      </p>
    );
  }
  return <PayMethodEditor cleaner={cleaner} />;
}

function PayMethodEditor({ cleaner }: { cleaner: Person }) {
  const { companyId } = useCompany();
  const setPay = useMutation(api.cleaners.setPay);
  const { busy, error, run } = useRun();
  const [editing, setEditing] = useState(!cleaner.pay);
  const employee = cleaner.engagement === "employee";
  const initial = cleaner.pay;
  const [kind, setKind] = useState<"tier" | "share" | "fixed" | "hourly">(employee ? "hourly" : initial?.kind === "share" || initial?.kind === "fixed" ? initial.kind : cleaner.tiers.length ? "tier" : "share");
  const [tierId, setTierId] = useState(initial?.kind === "tier" ? initial.tierId : (cleaner.tiers[0]?.id ?? ""));
  const [percent, setPercent] = useState(initial?.kind === "share" ? String(initial.shareBps / 100) : "");
  const [amount, setAmount] = useState(initial?.kind === "fixed" ? moneyInput(initial.perJobCents) : initial?.kind === "hourly" ? moneyInput(initial.hourlyCents) : "");
  if (!editing) {
    return (
      <div className="flex items-center justify-between gap-3 rounded-xl border border-border px-3.5 py-2.5 text-sm">
        <span className="text-muted-foreground">
          Pay method: <span className="text-strong">{cleaner.payWords}</span>
        </span>
        <Button size="xs" variant="ghost" onClick={() => setEditing(true)}>
          Change
        </Button>
      </div>
    );
  }
  const save = () =>
    run(async () => {
      const pay =
        kind === "tier"
          ? { kind, tierId }
          : kind === "share"
            ? { kind, shareBps: Math.round(Number(percent) * 100) }
            : kind === "fixed"
              ? { kind, perJobCents: parseMoney(amount) ?? -1 }
              : { kind, hourlyCents: parseMoney(amount) ?? -1 };
      await setPay({ companyId, cleanerId: cleaner.id, pay });
      setEditing(false);
    });
  return (
    <section aria-label="Pay method" className="grid gap-3 rounded-xl border border-border p-3.5">
      <p className="text-sm font-medium text-strong">How {cleaner.name.split(" ")[0]} is paid</p>
      {employee ? (
        <Field label="Hourly rate">
          <MoneyField value={amount} onChange={(text) => setAmount(text)} placeholder="22.00" />
        </Field>
      ) : (
        <>
          <RadioButtonGroup className="flex flex-wrap gap-2">
            {(
              [
                { id: "tier", label: "Pay tier", disabled: cleaner.tiers.length === 0 },
                { id: "share", label: "Their own %" },
                { id: "fixed", label: "Fixed per job" },
              ] as const
            ).map((o) => (
              <button key={o.id} type="button" role="radio" aria-checked={kind === o.id} disabled={"disabled" in o && o.disabled} onClick={() => setKind(o.id)} className={cn("rounded-lg border px-3 py-1.5 text-sm disabled:opacity-50", kind === o.id ? "border-brand-500/60 bg-brand-500/8 text-strong" : "border-border text-muted-foreground")}>
                {o.label}
              </button>
            ))}
          </RadioButtonGroup>
          {kind === "tier" ? (
            <Field label="Tier" hint="Edit tiers in Payments setup">
              <Select value={tierId} onValueChange={(next) => setTierId(next ?? "")} options={cleaner.tiers.map((t) => ({ value: t.id, label: `${t.name} · ${t.shareBps / 100}%` }))} searchable="auto" />
            </Field>
          ) : kind === "share" ? (
            <Field label="Share of each job" hint="Of the job price before tax">
              <PercentField value={percent} onChange={(text) => setPercent(text)} placeholder="40" precision={2} />
            </Field>
          ) : (
            <Field label="Amount per job">
              <MoneyField value={amount} onChange={(text) => setAmount(text)} placeholder="90.00" />
            </Field>
          )}
        </>
      )}
      <p className="text-xs text-muted-foreground">Jobs already worked keep the pay they were worked out with.</p>
      <FormError message={error} />
      <div className="flex justify-end gap-2">
        {cleaner.pay ? (
          <Button size="sm" variant="ghost" onClick={() => setEditing(false)}>
            Cancel
          </Button>
        ) : null}
        <Button size="sm" variant="default" disabled={busy} onClick={save}>
          Save pay method
        </Button>
      </div>
    </section>
  );
}

export function SendStatementDialog({ cleanerId, channel, onClose }: { cleanerId: Id<"cleaners">; channel: "sms" | "email"; onClose: () => void }) {
  const { companyId } = useCompany();
  const preview = useQuery(api.teamPay.statementPreview, { companyId, cleanerId, channel });
  const send = useMutation(api.teamPay.sendStatement);
  const sendKey = useRetryKey("statement");
  const { busy, error, run } = useRun();
  const [result, setResult] = useState<{ status: string; problem: string | null } | null>(null);
  return (
    <Modal open onClose={onClose} title={channel === "sms" ? "Text the statement link" : "Email the statement link"} description="This is exactly what will be sent. The link is made when it goes, and only opens their own statement.">
      {!preview ? (
        <Skeleton className="h-32 rounded-xl" />
      ) : result ? (
        <div className="grid gap-3">
          <PayNote title={result.status === "not_sent" ? "Not sent" : result.status === "held" ? "Scheduled" : "Sending"}>{result.problem ?? "It\'s on its way."}</PayNote>
          <div className="flex justify-end">
            <Button onClick={onClose}>Done</Button>
          </div>
        </div>
      ) : (
        <div className="grid gap-4">
          <p className="text-sm text-muted-foreground">To {preview.to ?? "no address on file"}</p>
          <div className="rounded-xl border border-border bg-muted/30 px-3.5 py-3 text-sm whitespace-pre-line text-strong">
            {preview.subject ? <p className="mb-2 font-medium">{preview.subject}</p> : null}
            {preview.preview}
          </div>
          {!preview.canSend.ok ? <PayNote alert title="Can't send this yet">{preview.canSend.words}</PayNote> : null}
          <FormError message={error} />
          <div className="flex justify-end gap-2">
            <Button variant="ghost" onClick={onClose}>
              Cancel
            </Button>
            <Button variant="default" disabled={busy || !preview.canSend.ok} onClick={() =>
                run(async () => {
                  setResult(await send({ companyId, cleanerId, channel, bindsTo: preview.bindsTo, clientKey: sendKey.key(`${cleanerId}:${channel}:${preview.bindsTo}`) }));
                  sendKey.done();
                })
              }>
              Approve and send
            </Button>
          </div>
        </div>
      )}
    </Modal>
  );
}

/** A note about being paid, exactly as it will go: a text or an email, sent only when the Owner presses Send. */
export function NoteDialog({ about, title, onClose }: { about: { kind: "bank"; cleanerId: Id<"cleaners"> } | { kind: "receipt"; paymentId: Id<"teamPayments"> }; title: string; onClose: () => void }) {
  const { companyId } = useCompany();
  const [channel, setChannel] = useState<"sms" | "email">("sms");
  const preview = useQuery(api.payTexts.preview, { companyId, about, channel });
  const send = useMutation(api.payTexts.send);
  const key = useRetryKey("pay-text");
  const { busy, error, run } = useRun();
  const [sent, setSent] = useState<{ status: string; problem: string | null } | null>(null);
  return (
    <Modal open onClose={onClose} title={title} description="This is exactly what goes. It is sent once, when you press Send.">
      {sent ? (
        <div className="grid gap-4">
          <PayNote alert={sent.status === "not_sent"} title={sent.status === "not_sent" ? "Not sent" : sent.status === "held" ? "It goes when quiet hours end" : "Sent"}>{sent.problem ?? "Their answer comes back to your messages."}</PayNote>
          <div className="flex justify-end"><Button variant="primary" onClick={onClose}>Done</Button></div>
        </div>
      ) : (
        <div className="grid gap-4">
          <SegmentedControl label="How it goes" hideLabel value={channel} options={[{ id: "sms", label: <><MessageSquareText aria-hidden className="size-4" /> Text</> }, { id: "email", label: <><Mail aria-hidden className="size-4" /> Email</> }]} onChange={setChannel} />
          {!preview ? <Skeleton className="h-32 rounded-xl" /> : (
            <>
              <p className="text-sm text-muted-foreground">To {preview.name}, {preview.to ?? (channel === "sms" ? "no mobile number on file" : "no email on file")}</p>
              <div className="rounded-2xl rounded-bl-md bg-brand-500/[.07] px-4 py-3.5 text-[0.95rem] leading-relaxed whitespace-pre-line text-strong dark:bg-brand-500/20">
                {preview.subject ? <p className="mb-2 font-semibold">{preview.subject}</p> : null}
                {preview.preview}
              </div>
              {preview.problem ? <PayNote alert title="This can't go yet">{preview.problem}</PayNote> : null}
            </>
          )}
          <FormError message={error} />
          <div className="flex justify-end gap-2">
            <Button variant="ghost" onClick={onClose}>Cancel</Button>
            <Button variant="primary" loading={busy} disabled={!preview || Boolean(preview.problem)} onClick={() => void run(async () => { setSent(await send({ companyId, about, channel, bindsTo: preview!.bindsTo, clientKey: key.key(`${channel}:${preview!.bindsTo}`) })); key.done(); })}>Send {channel === "sms" ? "text" : "email"}</Button>
          </div>
        </div>
      )}
    </Modal>
  );
}
