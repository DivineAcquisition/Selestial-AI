"use client";

/**
 * Finance › Team Pay › Pay run › Bank transfers, over Stripe Connect. Two things to set up: the company's bank, chosen on
 * Stripe's own page, and each contractor's payout account, which only they can set up. Nothing here moves money, and nobody
 * types a bank number into Selestial.
 */
import { useMutation, useQuery } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { useSearchParams } from "next/navigation";
import { useEffect, useRef, useState } from "react";

import { useCompany } from "@/components/app/company";
import { FormError, useRun } from "@/components/app/form";
import { GLASS } from "@/components/app/glass";
import { Modal } from "@/components/app/modal";
import { useNow } from "@/components/app/use-now";
import { ExternalLink, RefreshCw, Wallet } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { usd } from "@/lib/app/finance";
import { useQuietly } from "@/lib/app/report-failure";
import { cn } from "@/lib/utils";

import { api } from "../../../../convex/_generated/api";
import { FEE_RATE_WORDS, PAYOUT_RATE_WORDS } from "../../../../convex/lib/finance/connectFees";
import { Chip, PayNote } from "./ach-parts";
import { PayFace } from "./pay-shared";

type Answer = FunctionReturnType<typeof api.connectPay.setup>;
export type ConnectView = Extract<Answer, { open: true }>;

/** What a company's bank and contractors look like to Stripe now. Null where bank transfers aren't open to it. Coming back from Stripe asks again. */
export function useConnectSetup(): ConnectView | null | undefined {
  const { companyId } = useCompany();
  const quietly = useQuietly();
  const now = useNow();
  const data = useQuery(api.connectPay.setup, now ? { companyId, asOf: now } : "skip");
  const check = useMutation(api.connectPay.checkBank);
  const asked = useRef(false);
  const open = data?.open === true;
  useEffect(() => {
    if (!open || asked.current) return;
    asked.current = true;
    quietly(check({ companyId }), "finance.connect.check");
  }, [open, check, companyId, quietly]);
  return data === undefined ? undefined : data.open ? data : null;
}
/** Whether the page was opened by Stripe's own "return": the part to show first. It says nothing about what was finished there. */
export const useBackFromBank = (): boolean => useSearchParams().get("bank") === "returned";

const readyOf = (data: ConnectView) => data.contractors.filter((c) => c.ready).length;
export const connectNote = (data: ConnectView): { note: string; flag: boolean } =>
  !data.bank.ok ? { note: data.bank.code === "bank_none" ? "not set up" : "needs you", flag: data.bank.code !== "bank_none" } : { note: data.contractors.length ? `${readyOf(data)} of ${data.contractors.length} ready` : "ready", flag: false };

export function ConnectSetup({ data }: { data: ConnectView }) {
  const { companyId } = useCompany();
  const check = useMutation(api.connectPay.checkBank);
  const { busy, error, run } = useRun();
  const { bank } = data;
  return (
    <div className="grid gap-5">
      {!bank.ok && bank.code === "bank_owed" ? <PayNote alert title={`${bank.owedCents ? `${usd(bank.owedCents)} is` : "Money is"} owed for an earlier run`}>{bank.words} {bank.next}</PayNote> : null}
      <section aria-labelledby="pay-bank" className="grid gap-2.5">
        <h3 id="pay-bank" className="text-[15px] font-semibold text-strong">Your bank</h3>
        <div className={cn(GLASS, "flex flex-wrap items-center gap-x-4 gap-y-3 rounded-[1.25rem] px-4 py-4")}>
          <span aria-hidden className="grid size-11 shrink-0 place-items-center rounded-2xl bg-brand-soft text-brand-300"><Wallet className="size-5" /></span>
          <div className="min-w-0 flex-1 basis-48">
            <p className="text-[15px] font-semibold text-strong">{bank.ok ? `${bank.name} ending ${bank.last4}` : bank.code === "bank_none" ? "Connect the bank your team is paid from" : bank.code === "bank_owed" ? "New runs are paused" : bank.words}</p>
            <p className="text-[13px] leading-snug text-muted-foreground">{bank.ok ? "Charged only for a pay run you approve." : bank.code === "bank_none" ? "A business account, chosen on Stripe's own page. Selestial never sees your bank login or account number." : bank.code === "bank_owed" ? "Once it's settled, connect the bank your next run is paid from." : bank.next}</p>
          </div>
          <BankPage data={data} />
        </div>
      </section>
      <section aria-labelledby="pay-people" className="grid gap-2.5">
        <div className="flex flex-wrap items-end justify-between gap-2">
          <div>
            <h3 id="pay-people" className="text-[15px] font-semibold text-strong">Your contractors</h3>
            <p className="text-[13px] leading-snug text-muted-foreground">Each one sets up their own payout account with Stripe, from Pay on their Selestial link.</p>
          </div>
          <Button size="sm" variant="secondary" loading={busy} onClick={() => void run(() => check({ companyId }))}><RefreshCw aria-hidden /> Check with Stripe</Button>
        </div>
        <FormError message={error} />
        {data.contractors.length ? (
          <ul className="divide-y divide-border overflow-hidden rounded-[1.25rem] border border-border bg-card">
            {data.contractors.map((c) => (
              <li key={c.cleanerId} className="flex flex-wrap items-center gap-x-3 gap-y-1.5 px-4 py-3">
                <PayFace name={c.name} />
                <span className="min-w-0 flex-1 basis-40">
                  <span className="block text-sm font-semibold text-strong">{c.name}</span>
                  <span className="block text-[13px] leading-snug text-muted-foreground">{c.words} {c.next}</span>
                </span>
                <Chip tone={c.ready ? "success" : "warning"}>{c.ready ? c.bank : "Not ready"}</Chip>
              </li>
            ))}
          </ul>
        ) : <p className="rounded-[1.25rem] border border-dashed border-border px-4 py-5 text-center text-sm text-muted-foreground">No independent contractors yet. Employees are paid through payroll.</p>}
      </section>
      <p className="text-[13px] leading-snug text-muted-foreground">
        Each run has a transfer fee of {FEE_RATE_WORDS}. What Stripe charges to pay your contractors is added as it is: {PAYOUT_RATE_WORDS}.{data.feesDueCents ? ` Your next run also has ${usd(data.feesDueCents)} that Stripe charged for an earlier one.` : ""} One run can be up to {usd(data.runLimitCents)}. {data.sandbox ? "This is Stripe's test mode: no real money moves." : data.sending ? "Nothing is taken from contractor pay." : "Bank transfers are turned off right now, so nothing can be charged."}
      </p>
    </div>
  );
}

/** Opens Stripe's page. It takes a moment to make, so the button waits and then leads there. */
function BankPage({ data }: { data: ConnectView }) {
  const { companyId } = useCompany();
  const open = useMutation(api.connectPay.openBank);
  const remove = useMutation(api.connectPay.removeBank);
  const { busy, error, run } = useRun();
  const [sure, setSure] = useState(false);
  const { bank, page, opening } = data;
  return (
    <div className="flex flex-wrap items-center gap-2 max-sm:w-full max-sm:[&>*]:flex-1">
      {page ? (
        <Button variant="primary" render={<a href={page.url} />}>Continue on Stripe <ExternalLink aria-hidden /></Button>
      ) : (
        <Button variant={bank.ok || bank.code === "bank_owed" ? "outline" : "primary"} loading={busy || opening} onClick={() => void run(() => open({ companyId }))}>{bank.ok ? "Change" : bank.code === "bank_none" || bank.code === "bank_owed" ? "Connect bank" : "Connect again"}</Button>
      )}
      {bank.ok && !page ? <Button variant="ghost" onClick={() => setSure(true)}>Remove</Button> : null}
      <span className="basis-full empty:hidden"><FormError message={error} /></span>
      {sure && bank.ok ? (
        <Modal open onClose={() => setSure(false)} title={`Stop using ${bank.name} ending ${bank.last4}?`} description="Runs already charged carry on. A scheduled run that hasn't been charged yet stops, and that pay stays owed.">
          <div className="flex flex-wrap justify-end gap-2">
            <Button variant="ghost" onClick={() => setSure(false)}>Keep it</Button>
            <Button variant="primary" loading={busy} onClick={() => void run(async () => { await remove({ companyId }); setSure(false); })}>Remove it</Button>
          </div>
        </Modal>
      ) : null}
    </div>
  );
}
