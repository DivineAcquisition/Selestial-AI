"use client";

/**
 * The hold on a customer's card, on its invoice (docs/finance/payment-protection.md): what is paid, held and still owed, kept
 * apart; how long the hold lasts; what the customer agreed to; what happened; and what the Owner may do now. The server says
 * which actions there are, and refuses one that no longer fits. Anything that moves or lets go of money is confirmed first.
 */
import { useMutation } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { useState } from "react";

import { useCompany } from "@/components/app/company";
import { Field, FormError, TextInput, useRun } from "@/components/app/form";
import { Button } from "@/components/ui/button";
import { StatusBadge } from "@/components/app/payment-badge";
import { moment, usd } from "@/lib/app/finance";
import { copyText } from "@/lib/app/clipboard";

import { api } from "../../../../convex/_generated/api";

type Detail = NonNullable<FunctionReturnType<typeof api.finance.invoice>>;
type Hold = NonNullable<Detail["hold"]>;
type Step = null | "collect" | "release" | "ask_by_link" | "go_ahead";

export function HoldPanel({ detail, hold }: { detail: Detail; hold: Hold }) {
  const { companyId, timezone } = useCompany();
  const collect = useMutation(api.financeAutopay.chargeNow);
  const release = useMutation(api.paymentHolds.release);
  const ask = useMutation(api.paymentHolds.askByLink);
  const check = useMutation(api.paymentHolds.checkNow);
  const goAhead = useMutation(api.paymentHolds.goAhead);
  const { busy, error, run } = useRun();
  const [step, setStep] = useState<Step>(null);
  const [reason, setReason] = useState("");
  const [byLink, setByLink] = useState(true);
  const [said, setSaid] = useState<string | null>(null);
  const can = (action: string) => (hold.actions as string[]).includes(action);
  const close = () => {
    setStep(null);
    setReason("");
  };
  const act = (what: () => Promise<string>) =>
    void run(async () => {
      setSaid(await what());
      close();
    });
  const collectable = Math.min(hold.owedCents, hold.capCents, hold.heldCents);
  return (
    <section aria-label="Payment Protection" className="grid gap-3 rounded-2xl border border-border p-4 text-sm">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="font-medium text-strong">Payment Protection</h3>
        <StatusBadge label={hold.label} tone={hold.tone} />
      </div>
      <p className="text-muted-foreground">{hold.next}</p>
      <dl className="grid grid-cols-3 gap-2">
        <Amount label="Paid" cents={Math.max(0, detail.totals.paidCents - detail.totals.refundedCents)} />
        <Amount label="Held, not received" cents={hold.heldCents} dashed />
        <Amount label="Still owed" cents={hold.owedCents} />
      </dl>
      <dl className="grid gap-1">
        {hold.method ? <Fact label="Card" value={hold.method} /> : null}
        {hold.dueAt ? <Fact label={hold.state === "scheduled" ? "Hold placed" : "Tried again"} value={moment(hold.dueAt, timezone, true)} /> : null}
        {hold.heldCents > 0 ? <Fact label="Hold ends" value={hold.captureBefore ? moment(hold.captureBefore, timezone, true) : "Not known"} /> : null}
        {hold.attempts ? <Fact label="Tries" value={`${hold.attempts} of 3`} /> : null}
        {hold.checkedAt ? <Fact label={`Read from ${hold.provider}`} value={moment(hold.checkedAt, timezone, true)} /> : null}
        <Fact label="Customer's permission" value={hold.permission === "active" ? `Given ${hold.agreedAt ? moment(hold.agreedAt, timezone) : ""}` : "Taken back or ended"} />
        {hold.problem ? <Fact label="What went wrong" value={hold.problem} /> : null}
        {hold.goAhead ? <Fact label="Goes ahead without a hold" value={`${hold.goAhead.reason} ${hold.goAhead.risk}`} /> : null}
        {!hold.livemode ? <Fact label="Mode" value="Test. No real money moves" /> : null}
      </dl>
      {step === null ? (
        <div className="flex flex-wrap gap-2">
          {can("collect") ? <Button size="sm" disabled={busy || collectable <= 0} onClick={() => setStep("collect")}>Collect {usd(collectable)}</Button> : null}
          {can("release") ? <Button size="sm" variant="outline" disabled={busy} onClick={() => setStep("release")}>{hold.heldCents > 0 ? "Release the hold" : "Don't place a hold"}</Button> : null}
          {can("ask_by_link") && hold.owedCents > 0 ? <Button size="sm" variant="outline" disabled={busy} onClick={() => setStep("ask_by_link")}>Ask by pay link</Button> : null}
          {can("go_ahead") && !hold.goAhead && hold.owedCents > 0 ? <Button size="sm" variant="outline" disabled={busy} onClick={() => setStep("go_ahead")}>Visit goes ahead</Button> : null}
          {can("check") ? <Button size="sm" variant="ghost" disabled={busy} onClick={() => act(async () => ((await check({ companyId, holdId: hold.id })).ok ? "Reading it again. This updates by itself." : "It was read a moment ago. Wait a little and try again."))}>Check with {hold.provider}</Button> : null}
          {can("send_link") ? <CardLink detail={detail} label="Send the card link" /> : null}
        </div>
      ) : (
        <div role="group" aria-label="Confirm" className="grid gap-3 rounded-xl bg-muted/40 p-3">
          {step === "collect" ? <p>Collect {usd(collectable)} from the held card now. It is written on this invoice, and anything held beyond it is let go. A visit that isn&apos;t finished, or has an open concern, stays as it is.</p> : null}
          {step === "release" ? (
            <>
              <p>{hold.heldCents > 0 ? `${usd(hold.heldCents)} goes back to the customer. It can't be held again for this visit unless they agree again.` : "No hold is placed for this visit."} {usd(hold.owedCents)} is still owed.</p>
              <label className="flex items-center gap-2"><input type="checkbox" checked={byLink} onChange={(event) => setByLink(event.target.checked)} /> Ask for it with the invoice&apos;s pay link</label>
            </>
          ) : null}
          {step === "ask_by_link" ? <p>The invoice&apos;s pay link asks for {usd(hold.owedCents)}. No hold is placed or collected for this visit after that.</p> : null}
          {step === "go_ahead" ? <p>The crew goes with {usd(hold.owedCents)} owed and not held. Your name and reason are kept. No money moves.</p> : null}
          {step === "release" || step === "go_ahead" ? <Field label="Why"><TextInput value={reason} maxLength={300} onChange={(event) => setReason(event.target.value)} /></Field> : null}
          <div className="flex flex-wrap gap-2">
            <Button
              size="sm"
              disabled={busy || ((step === "release" || step === "go_ahead") && reason.trim().length < 5)}
              onClick={() =>
                act(async () => {
                  if (step === "collect") return (await collect({ companyId, invoiceId: detail.id })).ok ? `${hold.provider} is being asked to collect it. This updates by itself.` : hold.next;
                  if (step === "release") return (await release({ companyId, holdId: hold.id, reason: reason.trim(), askByLink: byLink })).state === "release_pending" ? `${hold.provider} is being asked to release it. This updates by itself.` : "No hold will be placed.";
                  if (step === "ask_by_link") {
                    await ask({ companyId, holdId: hold.id });
                    return "The pay link asks for the balance now. Send it from below.";
                  }
                  await goAhead({ companyId, holdId: hold.id, reason: reason.trim() });
                  return "Written down. The visit stays as it is.";
                })
              }
            >
              {step === "collect" ? `Collect ${usd(collectable)}` : step === "release" ? (hold.heldCents > 0 ? "Release it" : "Don't place it") : step === "ask_by_link" ? "Ask by pay link" : "Go ahead without a hold"}
            </Button>
            <Button size="sm" variant="ghost" disabled={busy} onClick={close}>Back</Button>
          </div>
        </div>
      )}
      {said ? <p role="status">{said}</p> : null}
      <FormError message={error} />
      {hold.words ? <details className="text-muted-foreground"><summary className="cursor-pointer">What the customer agreed to</summary><p className="mt-1 [overflow-wrap:anywhere]">{hold.words}</p></details> : null}
      <details className="text-muted-foreground">
        <summary className="cursor-pointer">History</summary>
        <ol className="mt-2 grid gap-1.5">
          {hold.history.map((row) => (
            <li key={row.id} className="flex flex-wrap items-baseline justify-between gap-x-3">
              <span className="text-strong">{row.title}{row.amountCents !== null ? ` · ${usd(row.amountCents)}` : ""}</span>
              <span className="text-xs">{moment(row.at, timezone, true)}</span>
              {row.detail ? <span className="w-full text-xs">{row.detail}</span> : null}
            </li>
          ))}
        </ol>
        {hold.reference ? <p className="mt-2 text-xs [overflow-wrap:anywhere]">In {hold.provider}: {hold.reference.payment} on {hold.reference.account}</p> : null}
      </details>
    </section>
  );
}

/** Makes a private page for this customer. Sending it agrees to nothing: only they can tick the box there. */
export function CardLink({ detail, label }: { detail: Detail; label: string }) {
  const { companyId } = useCompany();
  const make = useMutation(api.paymentHolds.sendLink);
  const { busy, error, run } = useRun();
  const [said, setSaid] = useState<string | null>(null);
  const go = (send: boolean) =>
    void run(async () => {
      const answer = await make({ companyId, invoiceId: detail.id, send });
      if (send) setSaid(answer.sent.ok ? "Sent. Only the customer can agree on it." : `Not sent: ${answer.sent.why ?? "it couldn't be sent."} Copy the link instead.`);
      else setSaid((await copyText(answer.url)) ? "Copied. Earlier links for this invoice stopped working." : answer.url);
    });
  return (
    <span className="contents">
      <Button size="sm" variant="outline" disabled={busy} onClick={() => go(true)}>{label}</Button>
      <Button size="sm" variant="ghost" disabled={busy} onClick={() => go(false)}>Copy card link</Button>
      {said ? <span role="status" className="w-full [overflow-wrap:anywhere]">{said}</span> : null}
      <FormError message={error} />
    </span>
  );
}

const Amount = ({ label, cents, dashed = false }: { label: string; cents: number; dashed?: boolean }) => (
  <div className={`rounded-xl border p-2.5 ${dashed ? "border-dashed border-border" : "border-border"}`}>
    <dt className="text-xs text-muted-foreground">{label}</dt>
    <dd className="mt-0.5 font-semibold tabular-nums text-strong">{usd(cents)}</dd>
  </div>
);
const Fact = ({ label, value }: { label: string; value: string }) => (
  <div className="flex items-baseline justify-between gap-4">
    <dt className="shrink-0 text-muted-foreground">{label}</dt>
    <dd className="text-right text-strong [overflow-wrap:anywhere]">{value}</dd>
  </div>
);
