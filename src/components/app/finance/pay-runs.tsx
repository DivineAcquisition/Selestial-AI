"use client";

/**
 * What a pay run is, and what an Owner can be asked about it: that a payment arrived, which Stripe payout it was, stopping one
 * for good, canceling the run, and what Stripe charged. "Receipt confirmed" is only ever the Owner's word, and nothing here can
 * send a transfer a second time.
 */
import { useMutation } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { useState } from "react";

import { useCompany } from "@/components/app/company";
import { Field, FormError, TextInput, useRun } from "@/components/app/form";
import { Modal } from "@/components/app/modal";
import { Button } from "@/components/ui/button";
import { CentsField } from "@/components/ui/fields";
import { Checkbox } from "@/components/ui/selection";
import { todayKey, usd } from "@/lib/app/finance";

import { api } from "../../../../convex/_generated/api";
import type { Id } from "../../../../convex/_generated/dataModel";

export type Batch = FunctionReturnType<typeof api.payRelease.batches>[number];
export type Asking = { kind: "receipt" | "link" | "stop"; paymentId: Id<"teamPayments">; name: string; amountCents: number } | { kind: "cancel" | "fees"; batch: Batch } | null;

export function Ask({ asking, onClose }: { asking: NonNullable<Asking>; onClose: () => void }) {
  const { companyId, timezone } = useCompany();
  const today = todayKey(timezone);
  const confirmPaid = useMutation(api.teamPay.confirmPaid);
  const link = useMutation(api.payRelease.linkPayout);
  const stop = useMutation(api.payRelease.stopFailedPayout);
  const cancel = useMutation(api.payRelease.cancelScheduled);
  const fees = useMutation(api.payAch.recordFees);
  const { busy, error, run } = useRun();
  const [sure, setSure] = useState(false);
  const [paidOn, setPaidOn] = useState(today);
  const [text, setText] = useState("");
  const [cents, setCents] = useState<number | null>(asking.kind === "fees" ? asking.batch.run?.actualFees?.cents ?? null : null);
  const done = (work: () => Promise<unknown>) => void run(async () => { await work(); onClose(); });
  const who = "name" in asking ? `${usd(asking.amountCents)} to ${asking.name}` : "";
  const look = {
    receipt: { title: `Confirm ${who}`, description: "Only once they tell you it is in their bank. Stripe can't confirm that.", action: "They received it", go: () => confirmPaid({ companyId, paymentId: (asking as { paymentId: Id<"teamPayments"> }).paymentId, paidOn, confirmedPaid: sure }) },
    link: { title: `Match ${who}`, description: "Copy the payout ID from your Stripe Dashboard. Selestial links it only if the account, person, bank, amount and reference all match.", action: "Match it", go: () => link({ companyId, paymentId: (asking as { paymentId: Id<"teamPayments"> }).paymentId, ref: text }) },
    stop: { title: `Stop ${who} for good`, description: "Stripe cancels this failed transfer so it can't be retried. No money moves. Their pay is owed again, and paused until you review it.", action: "Stop this transfer", go: () => stop({ companyId, paymentId: (asking as { paymentId: Id<"teamPayments"> }).paymentId, confirmed: sure }) },
    cancel: { title: asking.kind === "cancel" && asking.batch.run?.collection ? "Cancel this run?" : "Cancel what hasn't been sent?", description: asking.kind === "cancel" && asking.batch.run?.collection ? "Anyone not paid yet is owed again. If your bank was already charged, what isn't paid out goes back to it after the money clears." : "Everyone whose transfer Stripe hasn't been asked for is owed again. Anything already requested carries on, and its status shows here.", action: asking.kind === "cancel" && asking.batch.run?.collection ? "Cancel the run" : "Cancel unsent transfers", go: () => cancel({ companyId, batchId: (asking as { batch: Batch }).batch.batchId, reason: text || "Canceled before it was sent." }) },
    fees: { title: "What Stripe charged", description: "Copy the fees for this run from your Stripe statement. This is a record only: it changes no pay and moves no money.", action: "Save", go: () => fees({ companyId, batchId: (asking as { batch: Batch }).batch.batchId, cents: cents!, reference: text }) },
  }[asking.kind];
  const needsSure = asking.kind === "receipt" || asking.kind === "stop";
  const ready = needsSure ? sure : asking.kind === "link" ? text.trim().length > 4 : asking.kind === "fees" ? cents !== null && text.trim().length >= 3 : true;
  return (
    <Modal open onClose={onClose} title={look.title} description={look.description}>
      <form className="grid gap-4" onSubmit={(e) => (e.preventDefault(), done(look.go))}>
        {asking.kind === "receipt" ? <Field label="Day it arrived"><TextInput type="date" value={paidOn} max={today} onChange={(e) => setPaidOn(e.target.value)} /></Field> : null}
        {asking.kind === "link" ? <Field label="Stripe payout ID" hint="It starts with poi_."><TextInput value={text} autoComplete="off" spellCheck={false} onChange={(e) => setText(e.target.value)} /></Field> : null}
        {asking.kind === "cancel" ? <Field label="Reason (optional)"><TextInput value={text} onChange={(e) => setText(e.target.value)} /></Field> : null}
        {asking.kind === "fees" ? (
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Stripe fees"><CentsField cents={cents} onCents={setCents} /></Field>
            <Field label="From"><TextInput value={text} placeholder="March 2027 statement" onChange={(e) => setText(e.target.value)} /></Field>
          </div>
        ) : null}
        {needsSure ? (
          <label className="flex min-h-11 items-start gap-2 text-sm">
            <Checkbox className="mt-0.5" checked={sure} onCheckedChange={(next) => setSure(next === true)} />
            <span>{asking.kind === "receipt" ? "They told me the money is in their bank account." : "Cancel this transfer in Stripe. I'll find out what went wrong before paying them again."}</span>
          </label>
        ) : null}
        <FormError message={error} />
        <div className="flex flex-wrap justify-end gap-2">
          <Button variant="ghost" onClick={onClose}>Back</Button>
          <Button type="submit" variant="primary" loading={busy} disabled={!ready}>{look.action}</Button>
        </div>
      </form>
    </Modal>
  );
}
