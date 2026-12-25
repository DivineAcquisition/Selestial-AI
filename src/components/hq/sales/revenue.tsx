"use client";

/**
 * HQ › Sales › Revenue: Selestial's own subscription business, read from billing records. Subscription MRR and
 * its movements, variable messaging and credit revenue, one-time revenue, cash collected and refunds, and known
 * provider costs are separate lines; cash is never relabelled as MRR. Production and sandbox are never mixed. CAC
 * is shown only when spend is recorded. Every gap and cap is said out loud.
 */
import { useMutation, useQuery } from "convex/react";
import { useState } from "react";

import { Field, FormError, useRun } from "@/components/app/form";
import { PageHeader, Panel } from "@/components/app/shell";
import { useNow } from "@/components/app/use-now";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { EmptyState, FilterTabs, ListSkeleton, StatTile, formatWhen } from "@/components/staff/ui";

import { api } from "../../../../convex/_generated/api";
import { money, selectClass } from "./shared";

const DAY = 86_400_000;

function perCurrency(bucket: Record<string, number>) {
  const entries = Object.entries(bucket);
  if (!entries.length) return money(0);
  return entries.map(([currency, cents]) => money(cents, currency)).join(" + ");
}

function Spend() {
  const rows = useQuery(api.growthRevenue.spend, {});
  const campaigns = useQuery(api.growthCampaigns.options, {});
  const add = useMutation(api.growthRevenue.addSpend);
  const { run, busy, error } = useRun();
  const [form, setForm] = useState(() => ({ channel: "meta", campaignId: "", from: new Date(Date.now() - 30 * DAY).toISOString().slice(0, 10), to: new Date().toISOString().slice(0, 10), amount: "", currency: "USD", note: "" }));
  return (
    <Panel flush title="Acquisition spend">
      <div className="grid gap-3 p-4 sm:p-5">
        <p className="text-xs text-muted-foreground">Entered by hand until an ads account is connected. CAC uses only what is recorded here.</p>
        <form
          className="grid gap-2 sm:grid-cols-[repeat(3,minmax(0,1fr))]"
          onSubmit={(e) => {
            e.preventDefault();
            void run(async () => {
              await add({ channel: form.channel, ...(form.campaignId ? { campaignId: form.campaignId as never } : {}), periodStart: new Date(form.from).getTime(), periodEnd: new Date(form.to).getTime() + DAY - 1, amountCents: Math.round(Number(form.amount) * 100), currency: form.currency, note: form.note || undefined });
              setForm({ ...form, amount: "", note: "" });
            });
          }}
        >
          <Field label="Channel">
            <select className={selectClass} value={form.channel} onChange={(e) => setForm({ ...form, channel: e.target.value })}>
              <option value="meta">Meta ads</option>
              <option value="loom">Loom outreach</option>
              <option value="referral">Referral rewards</option>
              <option value="direct_outreach">Direct outreach</option>
              <option value="other">Other</option>
            </select>
          </Field>
          <Field label="Campaign">
            <select className={selectClass} value={form.campaignId} onChange={(e) => setForm({ ...form, campaignId: e.target.value })}>
              <option value="">None</option>
              {(campaigns ?? []).map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Amount">
            <div className="flex gap-2">
              <Input type="number" min={0} step="0.01" value={form.amount} onChange={(e) => setForm({ ...form, amount: e.target.value })} />
              <Input aria-label="Currency" value={form.currency} onChange={(e) => setForm({ ...form, currency: e.target.value })} className="w-20" />
            </div>
          </Field>
          <Field label="From">
            <Input type="date" value={form.from} onChange={(e) => setForm({ ...form, from: e.target.value })} />
          </Field>
          <Field label="To">
            <Input type="date" value={form.to} onChange={(e) => setForm({ ...form, to: e.target.value })} />
          </Field>
          <Field label="Note">
            <Input value={form.note} onChange={(e) => setForm({ ...form, note: e.target.value })} />
          </Field>
          <Button size="sm" type="submit" disabled={busy || !form.amount} className="w-fit">
            Record spend
          </Button>
        </form>
        <FormError message={error} />
        {rows?.length ? (
          <ul className="grid gap-1 text-xs">
            {rows.map((r) => (
              <li key={r.id} className="flex flex-wrap justify-between gap-2 border-t border-border pt-1">
                <span>
                  {SPEND_CHANNELS[r.channel] ?? r.channel}
                  {r.campaign ? ` · ${r.campaign}` : ""} · {new Date(r.periodStart).toLocaleDateString()}–{new Date(r.periodEnd).toLocaleDateString()}
                  {r.note ? ` · ${r.note}` : ""}
                </span>
                <span className="tabular-nums">{money(r.amountCents, r.currency)}</span>
              </li>
            ))}
          </ul>
        ) : null}
      </div>
    </Panel>
  );
}

function Report({ env, days }: { env: "production" | "sandbox"; days: number }) {
  const now = useNow();
  const data = useQuery(api.growthRevenue.summary, now ? { env, from: now - days * DAY, to: now } : "skip");
  if (data === undefined) return <ListSkeleton rows={3} />;
  const m = data.movements;
  const net = m.new.cents + m.expansion.cents + m.contraction.cents + m.churn.cents + m.reactivation.cents;
  return (
    <div className="grid gap-5">
      {data.notes.length ? (
        <ul className="grid gap-1 rounded-xl border border-warning/45 bg-warning/6 px-4 py-3 text-sm">
          {data.notes.map((n, i) => (
            <li key={i}>{n}</li>
          ))}
        </ul>
      ) : null}
      <Panel title="Subscription MRR (now)" action={<span className="text-xs text-muted-foreground">Computed {formatWhen(data.freshness.computedAt)}</span>}>
        <div className="grid gap-3 p-4 sm:grid-cols-2 lg:grid-cols-4">
          <StatTile label="MRR" value={money(data.mrr.cents)} tone="brand" />
          <StatTile label="Paying subscriptions" value={data.mrr.paying} />
          <StatTile label="Past due" value={data.mrr.pastDue} tone={data.mrr.pastDue ? "warning" : "neutral"} />
          <StatTile label="Set to end" value={data.mrr.ending} tone={data.mrr.ending ? "warning" : "neutral"} />
        </div>
        {Object.keys(data.mrr.byPlan).length ? (
          <ul className="grid gap-1 border-t border-border px-5 py-3 text-sm">
            {Object.entries(data.mrr.byPlan).map(([plan, v]) => (
              <li key={plan} className="flex justify-between gap-2">
                <span>{plan}</span>
                <span className="tabular-nums">
                  {v.count} · {money(v.cents)}
                </span>
              </li>
            ))}
          </ul>
        ) : null}
        <p className="border-t border-border px-5 py-2.5 text-xs text-muted-foreground">{data.mrr.basis}</p>
      </Panel>
      <Panel flush title={`MRR movements, last ${days} days`}>
        <div className="grid gap-3 p-4 sm:grid-cols-3 lg:grid-cols-6 sm:p-5">
          <StatTile label="New" value={money(m.new.cents)} hint={`${m.new.count} accounts`} tone="success" />
          <StatTile label="Expansion" value={money(m.expansion.cents)} hint={`${m.expansion.count}`} tone="success" />
          <StatTile label="Reactivation" value={money(m.reactivation.cents)} hint={`${m.reactivation.count}`} />
          <StatTile label="Contraction" value={money(m.contraction.cents)} hint={`${m.contraction.count}`} tone={m.contraction.count ? "warning" : "neutral"} />
          <StatTile label="Churned" value={money(m.churn.cents)} hint={`${m.churn.count}`} tone={m.churn.count ? "danger" : "neutral"} />
          <StatTile label="Net new MRR" value={money(net)} />
        </div>
        <p className="border-t border-border px-5 py-2.5 text-xs text-muted-foreground">
          {m.ledgerSince ? `From the MRR ledger, recording since ${formatWhen(m.ledgerSince)}. A subscription first seen by the ledger counts as its starting point (${m.baseline.count} so far), not as new.` : "The MRR ledger hasn't recorded anything yet; it runs daily."}
        </p>
      </Panel>
      <Panel flush title={`Cash, last ${days} days`}>
        <dl className="grid gap-3 p-4 text-sm sm:grid-cols-2 lg:grid-cols-5 sm:p-5">
          <div>
            <dt className="text-xs text-muted-foreground">Subscription payments</dt>
            <dd className="font-heading text-lg text-strong tabular-nums">{perCurrency(data.cash.subscription)}</dd>
          </div>
          <div>
            <dt className="text-xs text-muted-foreground">Messaging and credits (variable)</dt>
            <dd className="font-heading text-lg text-strong tabular-nums">{perCurrency(data.cash.variable)}</dd>
          </div>
          <div>
            <dt className="text-xs text-muted-foreground">One-time</dt>
            <dd className="font-heading text-lg text-strong tabular-nums">{perCurrency(data.cash.oneTime)}</dd>
          </div>
          <div>
            <dt className="text-xs text-muted-foreground">Collected</dt>
            <dd className="font-heading text-lg text-strong tabular-nums">{perCurrency(data.cash.collected)}</dd>
          </div>
          <div>
            <dt className="text-xs text-muted-foreground">Refunds</dt>
            <dd className="font-heading text-lg text-strong tabular-nums">{perCurrency(data.cash.refunds)}</dd>
          </div>
        </dl>
        <p className="border-t border-border px-5 py-2.5 text-xs text-muted-foreground">Cash collected in the window, from billing&apos;s revenue events. It is not MRR: annual payments, top-ups and timing all differ. {data.cash.cancellations} cancellation{data.cash.cancellations === 1 ? "" : "s"} recorded.</p>
      </Panel>
      <Panel flush title="Known costs and contribution">
        <div className="grid gap-3 p-4 sm:grid-cols-2 lg:grid-cols-4 sm:p-5">
          <StatTile label="Serving customers (AI + messaging)" value={data.costs.servingCents === null ? "Unavailable" : money(data.costs.servingCents)} />
          <StatTile label="Sales messages" value={money(data.costs.growthMessagingCents)} hint={data.costs.uncostedMessages ? `${data.costs.uncostedMessages} sent without a cost from the provider yet` : "Selestial's own cost"} />
          <StatTile label="Sales AI" value={money(data.costs.growthAiCents)} hint="Selestial's own cost" />
          <StatTile label="Contribution (USD)" value={data.costs.contributionCents === null ? "Unavailable" : money(data.costs.contributionCents)} tone="brand" />
        </div>
        <p className="border-t border-border px-5 py-2.5 text-xs text-muted-foreground">{data.costs.basis} Sales activity is never charged to any customer&apos;s messaging balance.</p>
      </Panel>
      <Panel flush title="Acquisition cost">
        <div className="grid gap-3 p-4 sm:grid-cols-3 sm:p-5">
          <StatTile label="Recorded spend (USD)" value={data.spend.cents === null ? "None recorded" : money(data.spend.cents)} hint={`${data.spend.entries} ${data.spend.entries === 1 ? "entry" : "entries"}`} />
          <StatTile label="New paying customers" value={data.newCustomers} />
          <StatTile label="CAC" value={data.spend.cac.cents === null ? "—" : money(data.spend.cac.cents)} hint={data.spend.cac.why ?? "Recorded spend over new paying customers in the window"} />
        </div>
      </Panel>
    </div>
  );
}

const SPEND_CHANNELS: Record<string, string> = { meta: "Meta ads", loom: "Loom outreach", referral: "Referral rewards", direct_outreach: "Direct outreach", other: "Other" };

export function GrowthRevenue() {
  const status = useQuery(api.growthSettings.status, {});
  const [env, setEnv] = useState<"production" | "sandbox">("production");
  const [days, setDays] = useState<"30" | "90" | "365">("30");
  return (
    <div className="grid gap-5">
      <PageHeader
        title="Revenue"
        lead="Selestial’s subscription business, from billing records."
        actions={
          <div className="flex flex-wrap gap-2">
            <FilterTabs label="Environment" value={env} onChange={setEnv} options={[{ value: "production", label: "Production" }, { value: "sandbox", label: "Sandbox" }]} />
            <FilterTabs label="Window" value={days} onChange={setDays} options={[{ value: "30", label: "30 days" }, { value: "90", label: "90 days" }, { value: "365", label: "12 months" }]} />
          </div>
        }
      />
      {status === undefined ? (
        <ListSkeleton rows={3} />
      ) : !status.can.finance ? (
        <EmptyState title="Revenue needs the Growth finance permission" body="Ask an admin under Admin console › Staff." />
      ) : (
        <>
          {env === "sandbox" ? <Badge variant="warning" className="w-fit">Sandbox: test payments only</Badge> : null}
          <Report env={env} days={Number(days)} />
          <Spend />
        </>
      )}
    </div>
  );
}
