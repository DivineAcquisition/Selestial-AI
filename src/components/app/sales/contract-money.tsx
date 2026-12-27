"use client";

/**
 * One month of a contract, for the Owner: the fee and its invoice, then each site beside its bid. Scheduled, earned, invoiced
 * and collected stay apart, and a margin shows only when the hours and costs behind it are known.
 */
import { useMutation } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import Link from "next/link";
import { useState } from "react";

import { useCompany } from "@/components/app/company";
import { Field, FormError, TextInput, useRun } from "@/components/app/form";
import { Panel } from "@/components/app/shell";
import { Button } from "@/components/ui/button";
import { CentsField } from "@/components/ui/fields";
import { Skeleton } from "@/components/ui/skeleton";
import { useStableQuery } from "@/lib/app/stable-query";

import { api } from "../../../../convex/_generated/api";
import type { Id } from "../../../../convex/_generated/dataModel";
import { addMonth, monthWords } from "../../../../convex/lib/commercial/fees";
import { Chip } from "./kit";

type Month = Extract<FunctionReturnType<typeof api.commercialBilling.month>, { allowed: true }>;
type Site = Month["sites"][number];
type ContractId = Id<"serviceContracts">;

const usd = (cents: number | null) => (cents === null ? "Not known" : new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format(cents / 100));
const hours = (value: number | null) => (value === null ? "Not known" : `${value} h`);
const INVOICE = { draft: "Draft, waiting for you", open: "Issued", paid: "Paid", void: "Voided" } as const;

export function MonthPicker({ month, first, last, onChange }: { month: string; first: string; last: string; onChange: (next: string) => void }) {
  return (
    <span className="flex items-center gap-1">
      <Button size="sm" variant="outline" disabled={month <= first} aria-label="The month before" onClick={() => onChange(addMonth(month, -1))}>
        ‹
      </Button>
      <span className="min-w-28 text-center text-sm font-medium text-strong" aria-live="polite">
        {monthWords(month)}
      </span>
      <Button size="sm" variant="outline" disabled={month >= last} aria-label="The month after" onClick={() => onChange(addMonth(month, 1))}>
        ›
      </Button>
    </span>
  );
}

function SplitFields({ sites, split, onChange }: { sites: Month["siteLabels"]; split: Record<string, number | null>; onChange: (next: Record<string, number | null>) => void }) {
  return (
    <div className="grid gap-3 sm:grid-cols-2">
      {sites.map((site) => (
        <Field key={site.key} label={`${site.label}'s part`}>
          <CentsField cents={split[site.key] ?? null} onCents={(cents) => onChange({ ...split, [site.key]: cents })} />
        </Field>
      ))}
    </div>
  );
}
const splitOf = (sites: Month["siteLabels"], split: Record<string, number | null>) => sites.map((site) => ({ siteKey: site.key, cents: split[site.key] ?? 0 }));

function Divide({ contractId, data, onDone }: { contractId: ContractId; data: Month; onDone: () => void }) {
  const { companyId } = useCompany();
  const divide = useMutation(api.commercialBilling.divideFee);
  const { busy, error, run } = useRun();
  const [split, setSplit] = useState<Record<string, number | null>>({});
  const total = Object.values(split).reduce<number>((sum, cents) => sum + (cents ?? 0), 0);
  return (
    <form
      className="grid gap-3 border-t border-border pt-3"
      onSubmit={(event) => {
        event.preventDefault();
        void run(async () => {
          await divide({ companyId, contractId, version: data.fee!.version, split: splitOf(data.siteLabels, split) });
          onDone();
        });
      }}
    >
      <SplitFields sites={data.siteLabels} split={split} onChange={setSplit} />
      <p className="text-xs text-muted-foreground">
        {usd(total)} of {usd(data.fee!.cents)}. The client&apos;s total doesn&apos;t change. Later invoices show a line for each site.
      </p>
      <FormError message={error} />
      <span className="flex flex-wrap gap-2">
        <Button type="submit" size="sm" variant="primary" loading={busy} disabled={total !== data.fee!.cents}>
          Divide the fee
        </Button>
        <Button size="sm" variant="ghost" onClick={onDone}>
          Cancel
        </Button>
      </span>
    </form>
  );
}

function ChangeFee({ contractId, data, onDone }: { contractId: ContractId; data: Month; onDone: () => void }) {
  const { companyId } = useCompany();
  const change = useMutation(api.commercialBilling.changeFee);
  const { busy, error, run } = useRun();
  const latest = [data.fee!, ...data.later].sort((a, b) => b.version - a.version)[0]!;
  const [cents, setCents] = useState<number | null>(null);
  const [split, setSplit] = useState<Record<string, number | null>>({});
  const [from, setFrom] = useState(addMonth(data.now, 1));
  const [agreed, setAgreed] = useState("");
  const many = data.siteLabels.length > 1;
  const divided = many && Object.values(split).some((value) => value !== null);
  return (
    <form
      className="grid gap-3 border-t border-border pt-3"
      onSubmit={(event) => {
        event.preventDefault();
        void run(async () => {
          await change({ companyId, contractId, version: latest.version, cents: cents ?? 0, from, clientAgreed: agreed, ...(divided ? { split: splitOf(data.siteLabels, split) } : {}) });
          onDone();
        });
      }}
    >
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="New monthly fee">
          <CentsField cents={cents} onCents={setCents} />
        </Field>
        <Field label="First month" hint="A month with an invoice keeps its fee.">
          <TextInput type="month" value={from} min={addMonth(data.now, 1)} onChange={(event) => setFrom(event.target.value)} required />
        </Field>
      </div>
      {many ? <SplitFields sites={data.siteLabels} split={split} onChange={setSplit} /> : null}
      <Field label="How the client agreed" hint="For example, the date of their email. The signed agreement isn't changed by this.">
        <TextInput value={agreed} onChange={(event) => setAgreed(event.target.value)} maxLength={300} required />
      </Field>
      <FormError message={error} />
      <span className="flex flex-wrap gap-2">
        <Button type="submit" size="sm" variant="primary" loading={busy} disabled={!cents || !agreed.trim()}>
          Save the new fee
        </Button>
        <Button size="sm" variant="ghost" onClick={onDone}>
          Cancel
        </Button>
      </span>
    </form>
  );
}

function Fee({ contractId, data }: { contractId: ContractId; data: Month }) {
  const { companyId } = useCompany();
  const again = useMutation(api.commercialBilling.draftAgain);
  const { busy, error, run } = useRun();
  const [editing, setEditing] = useState<"divide" | "change" | null>(null);
  const fee = data.fee!;
  return (
    <div className="grid gap-3 rounded-xl border border-border p-3">
      <p className="text-sm text-strong">{fee.words}</p>
      {data.later.map((row) => (
        <p key={row.version} className="text-sm text-muted-foreground">
          {usd(row.cents)} a month from {monthWords(row.from)}. {row.agreed}
        </p>
      ))}
      <div className="flex flex-wrap items-center gap-2 text-sm">
        {data.invoice ? (
          <>
            <Link href={`/app/finance?tab=invoices&invoice=${data.invoice.invoiceId}`} className="font-medium text-brand-300 underline-offset-4 hover:underline">
              {data.invoice.number ? `Invoice ${data.invoice.number}` : `${monthWords(data.month)}'s invoice`}
            </Link>
            <Chip tone={data.invoice.status === "paid" ? "success" : data.invoice.status === "void" ? "danger" : "brand"}>{INVOICE[data.invoice.status]}</Chip>
            <span className="text-muted-foreground">
              {usd(data.invoice.totalCents)}, {usd(data.invoice.paidCents)} collected
            </span>
            {data.invoice.status === "void" ? (
              <Button size="xs" variant="outline" loading={busy} onClick={() => void run(() => again({ companyId, contractId, month: data.month }))}>
                Draft it again
              </Button>
            ) : null}
          </>
        ) : (
          <span className={data.held ? "text-warning-foreground" : "text-muted-foreground"}>{data.held ?? `No invoice for ${monthWords(data.month)} yet. It is drafted at the ${fee.timing} of the month.`}</span>
        )}
      </div>
      <FormError message={error} />
      {editing === "divide" ? <Divide contractId={contractId} data={data} onDone={() => setEditing(null)} /> : null}
      {editing === "change" ? <ChangeFee contractId={contractId} data={data} onDone={() => setEditing(null)} /> : null}
      {!editing ? (
        <span className="flex flex-wrap gap-2">
          {!fee.split ? (
            <Button size="sm" variant="outline" onClick={() => setEditing("divide")}>
              Divide it between sites
            </Button>
          ) : null}
          <Button size="sm" variant="outline" onClick={() => setEditing("change")}>
            Change the fee
          </Button>
        </span>
      ) : null}
    </div>
  );
}

const Amount = ({ label, value, note }: { label: string; value: string; note?: string }) => (
  <div className="min-w-0">
    <dt className="text-xs text-muted-foreground">{label}</dt>
    <dd className="text-sm font-medium tabular-nums text-strong">{value}</dd>
    {note ? <dd className="text-xs text-muted-foreground">{note}</dd> : null}
  </div>
);

function SiteMonth({ contractId, site, month }: { contractId: ContractId; site: Site; month: string }) {
  const { companyId } = useCompany();
  const confirm = useMutation(api.commercialBilling.confirmCosts);
  const { busy, error, run } = useRun();
  const m = site.money;
  const pending = (cents: number | null) => (m.pending ? "Pending" : usd(cents));
  return (
    <section aria-label={site.label} className="grid gap-4 rounded-xl border border-border p-3 sm:p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-sm font-medium text-strong">{site.label}</h3>
        <span className="text-xs text-muted-foreground">
          {site.visits.done} of {site.visits.scheduled} visits done{site.visits.without ? `, ${site.visits.without} without a visit` : ""}
          {site.paused ? " · paused" : ""}
        </span>
      </div>
      <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <Amount label="Scheduled" value={pending(m.scheduledCents)} />
        <Amount label="Earned" value={pending(m.earnedCents)} note={site.billing === "fixed_monthly" && !site.over && !m.pending ? "Once the month is over" : undefined} />
        <Amount label="Invoiced" value={pending(m.invoicedCents)} note={m.draftedCents ? `${usd(m.draftedCents)} more in a draft` : undefined} />
        <Amount label="Collected" value={m.pending ? "Pending" : m.collectedCents === null ? "On a shared invoice" : usd(m.collectedCents)} />
      </dl>
      <div className="overflow-x-auto">
        <table className="w-full min-w-72 text-sm">
          <caption className="sr-only">{site.label}: the bid beside what happened</caption>
          <thead>
            <tr className="text-left text-xs text-muted-foreground">
              <th className="py-1 font-medium">
                <span className="sr-only">Cost</span>
              </th>
              <th className="py-1 text-right font-medium">Bid</th>
              <th className="py-1 text-right font-medium">Recorded</th>
            </tr>
          </thead>
          <tbody className="tabular-nums">
            <tr className="border-t border-border">
              <th scope="row" className="py-1.5 text-left font-normal text-muted-foreground">Hours on the visits done</th>
              <td className="py-1.5 text-right">{hours(site.hours.bid)}</td>
              <td className="py-1.5 text-right text-strong">{hours(site.hours.actual)}</td>
            </tr>
            <tr className="border-t border-border">
              <th scope="row" className="py-1.5 text-left font-normal text-muted-foreground">Supplies this month</th>
              <td className="py-1.5 text-right">{usd(site.supplies.bidCents)}</td>
              <td className="py-1.5 text-right text-strong">{usd(site.supplies.cents)}</td>
            </tr>
            <tr className="border-t border-border">
              <th scope="row" className="py-1.5 text-left font-normal text-muted-foreground">Other costs this month</th>
              <td className="py-1.5 text-right">{usd(site.other.bidCents)}</td>
              <td className="py-1.5 text-right text-strong">{usd(site.other.cents)}</td>
            </tr>
          </tbody>
        </table>
      </div>
      {site.result ? (
        <p className="text-sm text-strong">
          {site.result.marginPercent}% margin: {usd(site.result.profitCents)} left after {usd(site.result.costCents)} of direct costs.
          {site.bid?.marginPercent !== null && site.bid ? <span className="text-muted-foreground"> The bid expected {site.bid.marginPercent}%.</span> : null}
        </p>
      ) : (
        <div className="text-sm">
          <p className="text-strong">No margin yet</p>
          <ul className="list-disc pl-4 text-muted-foreground">
            {site.waiting.map((words) => (
              <li key={words}>{words}</li>
            ))}
          </ul>
        </div>
      )}
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2 text-xs text-muted-foreground">
        <span>
          {site.laborRateCents !== null ? `Labor is counted at the bid's ${usd(site.laborRateCents)} an hour. ` : ""}
          {site.pay.cents !== null ? `Pay recorded so far: ${usd(site.pay.cents)}, before payroll costs and tips${site.pay.unknown ? `; ${site.pay.unknown} not worked out yet` : ""}.` : ""}
        </span>
        {site.costsConfirmed ? (
          <Button size="xs" variant="ghost" loading={busy} onClick={() => void run(() => confirm({ companyId, contractId, siteKey: site.siteKey, month, complete: false }))}>
            Costs aren&apos;t complete after all
          </Button>
        ) : site.over && site.supplies.cents === null ? (
          <Button size="xs" variant="outline" loading={busy} onClick={() => void run(() => confirm({ companyId, contractId, siteKey: site.siteKey, month, complete: true }))}>
            Nothing else was spent here
          </Button>
        ) : null}
      </div>
      <FormError message={error} />
    </section>
  );
}

export function ContractMoney({ contractId }: { contractId: ContractId }) {
  const { companyId } = useCompany();
  const [month, setMonth] = useState<string | undefined>(undefined);
  const data = useStableQuery(api.commercialBilling.month, { companyId, contractId, ...(month ? { month } : {}) });
  if (data === undefined) return <Skeleton className="h-64 rounded-2xl" />;
  if (!data.allowed)
    return (
      <Panel title="Money">
        <p className="text-sm text-muted-foreground">{data.why} Invoices already made stay as they are.</p>
      </Panel>
    );
  return (
    <Panel title="Money" action={<MonthPicker month={data.month} first={data.first < data.now ? data.first : data.now} last={data.now} onChange={setMonth} />}>
      <div className="grid gap-4">
        <p className="text-xs text-muted-foreground">Only the Owner sees this.</p>
        {data.fee ? <Fee contractId={contractId} data={data} /> : null}
        {data.sites.map((site) => (
          <SiteMonth key={site.siteKey} contractId={contractId} site={site} month={data.month} />
        ))}
      </div>
    </Panel>
  );
}
