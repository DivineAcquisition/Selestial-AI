"use client";

/**
 * Finance › Team Pay › Bank transfers, over Stripe Connect: what is set up, and the press that opens Stripe's page. Where the
 * company pays from its own Stripe account, own-stripe.tsx has its part. The page itself is pay/bank.tsx. Two things to set up: the company's bank, chosen on
 * Stripe's own page, and each contractor's payout account, which only they can set up. Nothing here moves money, and nobody
 * types a bank number into Selestial.
 */
import { useMutation } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { useEffect, useRef, useState } from "react";

import { useCompany } from "@/components/app/company";
import { FormError, useRun } from "@/components/app/form";
import { Modal } from "@/components/app/modal";
import { useNow } from "@/components/app/use-now";
import { ExternalLink } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { useQuietly } from "@/lib/app/report-failure";
import { useStableQuery } from "@/lib/app/stable-query";

import { api } from "../../../../convex/_generated/api";

type Answer = FunctionReturnType<typeof api.connectPay.setup>;
export type ConnectView = Extract<Answer, { open: true }>;

/** What a company's bank and contractors look like to Stripe now. Null where bank transfers aren't open to it. Coming back from Stripe asks again. */
export function useConnectSetup(): ConnectView | null | undefined {
  const { companyId, support } = useCompany();
  const quietly = useQuietly();
  const now = useNow();
  const data = useStableQuery(api.connectPay.setup, now && !support ? { companyId, asOf: now } : "skip");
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

/** Nothing has been connected to pay from yet. */
export const notYet = (data: ConnectView): boolean => !data.bank.ok && (data.bank.code === "bank_none" || data.bank.code === "own_none");
const readyOf = (data: ConnectView) => data.contractors.filter((c) => c.ready).length;
export const connectNote = (data: ConnectView): { note: string; flag: boolean } =>
  !data.bank.ok ? { note: notYet(data) ? "not set up" : data.own?.checking ? "checking" : "needs you", flag: !notYet(data) && !data.own?.checking } : { note: data.contractors.length ? `${readyOf(data)} of ${data.contractors.length} ready` : "ready", flag: false };

/** Opens Stripe's page. It takes a moment to make, so the button waits and then leads there. */
export function BankPage({ data }: { data: ConnectView }) {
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
