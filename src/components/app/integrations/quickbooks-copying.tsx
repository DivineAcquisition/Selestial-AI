"use client";

/**
 * Copying invoices, payments and refunds into the company's QuickBooks (convex/quickbooksSync.ts). The Owner chooses the
 * accounts from their own list and the day to start, then turns it on. What QuickBooks refused is listed with its reason.
 */
import { useMutation, useQuery } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { useState } from "react";

import { useCompany } from "@/components/app/company";
import { Field, FormError, TextInput, useRun } from "@/components/app/form";
import { Panel } from "@/components/app/shell";
import { useNow } from "@/components/app/use-now";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { SearchableSelect } from "@/components/ui/selection/combobox";
import { Skeleton } from "@/components/ui/skeleton";
import { whenLabel } from "@/lib/app/format";

import { api } from "../../../../convex/_generated/api";

type View = NonNullable<FunctionReturnType<typeof api.quickbooksSync.status>>;
type Kind = "income" | "deposit" | "tax";

/** "2026-12-01" as "Dec 1, 2026". */
const dayWords = (date: string) => new Date(`${date}T12:00:00Z`).toLocaleDateString("en-US", { timeZone: "UTC", month: "short", day: "numeric", year: "numeric" });
const day = (at: number, timezone: string) => new Intl.DateTimeFormat("en-CA", { timeZone: timezone }).format(at);

export function QuickBooksCopying() {
  const { companyId } = useCompany();
  const view = useQuery(api.quickbooksSync.status, { companyId });
  if (view === undefined) return <Skeleton className="h-40 rounded-2xl" />;
  if (view === null) return null;
  return (
    <Panel title="Copy invoices and payments">
      <Copying view={view} />
    </Panel>
  );
}

function Copying({ view }: { view: View }) {
  const { companyId, timezone } = useCompany();
  const now = useNow();
  const syncNow = useMutation(api.quickbooksSync.syncNow);
  const pause = useMutation(api.quickbooksSync.pause);
  const { busy, error, run } = useRun();
  const [editing, setEditing] = useState(false);
  const { sync } = view;

  if (!view.offered) return <p className="text-sm text-muted-foreground">Selestial is finishing its tests with Intuit before this opens for live QuickBooks companies. Your connection is ready for it, and nothing is written to QuickBooks until you turn it on.</p>;
  if (!view.canManage && !sync?.on) return <p className="text-sm text-muted-foreground">Not turned on. Only the Owner can turn it on.</p>;
  if (!sync?.on || editing) return <Setup view={view} onDone={() => setEditing(false)} />;
  return (
    <div className="grid gap-4 text-sm">
      <div className="flex flex-wrap items-center gap-2">
        <Badge variant={view.problemCount ? "warning" : "success"}>{sync.running ? "Copying now" : view.problemCount ? "Needs a look" : "On"}</Badge>
        <span className="text-muted-foreground">
          {view.waiting ? `${view.waiting >= 100 ? "100 or more" : view.waiting} waiting to be copied` : "Nothing waiting"}
          {sync.lastRunAt && now ? ` · last looked ${whenLabel(sync.lastRunAt, now, timezone)}` : ""}
        </span>
      </div>
      <dl className="grid gap-x-6 gap-y-2 sm:grid-cols-[max-content_1fr]">
        {[["Invoices issued from", dayWords(sync.from)], ["Sales go to", sync.income.name], ["Money received goes to", sync.deposit.name], ["Sales tax goes to", sync.tax?.name ?? "Not chosen. An invoice with tax waits for it."]].map(([label, value]) => (
          <div key={label} className="sm:contents">
            <dt className="text-muted-foreground">{label}</dt>
            <dd className="text-strong">{value}</dd>
          </div>
        ))}
      </dl>
      <Problems view={view} />
      {view.canManage ? (
        <div className="flex flex-wrap gap-2">
          <Button size="sm" variant="outline" loading={busy} disabled={sync.running} onClick={() => void run(() => syncNow({ companyId }))}>
            Copy now
          </Button>
          <Button size="sm" variant="ghost" onClick={() => setEditing(true)}>
            Change accounts
          </Button>
          <Button size="sm" variant="ghost" disabled={busy} onClick={() => void run(() => pause({ companyId }))}>
            Pause
          </Button>
        </div>
      ) : null}
      <FormError message={error} />
      <p className="text-xs text-muted-foreground">Selestial looks every ten minutes. When an invoice changes here, its lines in QuickBooks are written again, so change it here, not there. Tips, card fees, expenses and pay aren&apos;t copied.</p>
    </div>
  );
}

function Problems({ view }: { view: View }) {
  const { companyId } = useCompany();
  const tryAgain = useMutation(api.quickbooksSync.tryAgain);
  const { busy, error, run } = useRun();
  if (!view.problems.length) return null;
  return (
    <section aria-label="Not copied" className="grid gap-2 rounded-xl border border-warning/40 bg-warning/10 p-3">
      <h3 className="font-medium text-strong">{view.problemCount === 1 ? "1 record needs a look" : `${view.problemCount} records need a look`}</h3>
      <ul className="grid gap-2">
        {view.problems.map((row) => (
          <li key={row.id}>
            <span className="font-medium text-strong">{row.label}</span>
            <span className="block text-muted-foreground">{row.words}</span>
          </li>
        ))}
      </ul>
      {view.problemCount > view.problems.length ? <p className="text-xs text-muted-foreground">The latest {view.problems.length} are shown.</p> : null}
      {view.canManage && view.problems.some((row) => row.canRetry) ? (
        <Button size="sm" variant="outline" className="justify-self-start" loading={busy} onClick={() => void run(() => tryAgain({ companyId }))}>
          Try them again
        </Button>
      ) : null}
      <FormError message={error} />
    </section>
  );
}

function Setup({ view, onDone }: { view: View; onDone: () => void }) {
  const { companyId, timezone } = useCompany();
  const now = useNow();
  const readAccounts = useMutation(api.quickbooksSync.readAccounts);
  const turnOn = useMutation(api.quickbooksSync.turnOn);
  const { busy, error, run } = useRun();
  const { accounts, sync } = view;
  const [chosen, setChosen] = useState<Record<Kind, string | null>>({ income: sync?.income.id ?? null, deposit: sync?.deposit.id ?? null, tax: sync?.tax?.id ?? null });
  const [from, setFrom] = useState<string | null>(sync?.from ?? null);
  const today = now ? day(now, timezone) : "";

  if (!view.canManage) return null;
  if (!accounts)
    return (
      <div className="grid justify-items-start gap-3 text-sm">
        <p className="text-muted-foreground">First Selestial reads the list of accounts in your QuickBooks, so you can choose where sales and payments go. Reading writes nothing.</p>
        <Button size="sm" variant="primary" loading={busy} onClick={() => void run(() => readAccounts({ companyId }))}>
          Read my accounts
        </Button>
        <FormError message={error} />
      </div>
    );
  const pick = (kind: Kind, label: string, hint: string, optional = false) => (
    <Field label={label} hint={hint}>
      <SearchableSelect value={chosen[kind]} onValueChange={(id) => setChosen((before) => ({ ...before, [kind]: id }))} options={accounts.filter((row) => row.kind === kind).map((row) => ({ value: row.id, label: row.name }))} placeholder="Choose an account" emptyText="No account of this kind in your QuickBooks." clearable={optional} />
    </Field>
  );
  return (
    <form
      className="grid gap-4 text-sm"
      onSubmit={(event) => {
        event.preventDefault();
        void run(async () => {
          await turnOn({ companyId, incomeId: chosen.income!, depositId: chosen.deposit!, taxId: chosen.tax, from: from ?? today });
          onDone();
        });
      }}
    >
      <div className="grid gap-4 sm:grid-cols-2">
        {pick("income", "Sales go to", "An income account, like Services.")}
        {pick("deposit", "Money received goes to", "Undeposited Funds suits most bookkeepers, so bank deposits can be matched.")}
        {pick("tax", "Sales tax goes to", "Only if you charge it. A liability account, like Sales Tax Payable.", true)}
        <Field label="Copy invoices issued from" hint={sync ? "This can move earlier, never later." : "Leave out what is already in QuickBooks, or it will be there twice."}>
          <TextInput type="date" value={from ?? today} max={sync?.from ?? today} onChange={(event) => setFrom(event.target.value)} />
        </Field>
      </div>
      <p className="rounded-xl bg-muted p-3 text-muted-foreground">Turning this on writes in your books: your clients, every invoice issued from that day, and what was paid and refunded on it. Ask your bookkeeper which accounts to use.</p>
      <FormError message={error} />
      <div className="flex flex-wrap gap-2">
        <Button type="submit" size="sm" variant="primary" loading={busy} disabled={!chosen.income || !chosen.deposit || !(from ?? today)}>
          {sync?.on ? "Save" : "Turn on copying"}
        </Button>
        <Button type="button" size="sm" variant="ghost" disabled={busy} onClick={() => void run(() => readAccounts({ companyId }))}>
          Read my accounts again
        </Button>
        {sync?.on ? (
          <Button type="button" size="sm" variant="ghost" onClick={onDone}>
            Cancel
          </Button>
        ) : null}
      </div>
    </form>
  );
}
