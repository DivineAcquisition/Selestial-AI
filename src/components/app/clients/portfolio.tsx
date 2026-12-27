"use client";

/** Every commercial site beside the others for a month. A total always says how many sites it is complete for. */
import { useQueries, useQuery } from "convex/react";
import Link from "next/link";
import { useMemo, useState } from "react";

import { EmptyState } from "@/components/app/agentic";
import { useCompany } from "@/components/app/company";
import { Field } from "@/components/app/form";
import { PageHeader } from "@/components/app/shell";
import { ArrowLeft } from "@/components/icons";
import { Badge } from "@/components/ui/badge";
import { Select } from "@/components/ui/selection";
import { Skeleton } from "@/components/ui/skeleton";
import { CLIENTS_PATH } from "@/lib/app/clients";

import { api } from "../../../../convex/_generated/api";
import type { Id } from "../../../../convex/_generated/dataModel";
import { addMonth, monthWords } from "../../../../convex/lib/commercial/fees";
import { exposed, rollUp, type By, type Group, type Partial_, type SiteFigures } from "../../../../convex/lib/commercial/portfolio";
import { money } from "./bits";

const BY = [
  { value: "client", label: "Client" },
  { value: "site", label: "Site" },
  { value: "region", label: "City" },
] as const;
const hours = (value: number) => `${Math.abs(Math.round(value * 10) / 10)} h`;
const some = (part: Partial_ | { known: number; of: number }) => (part.known < part.of ? `${part.known} of ${part.of} sites` : null);

function Figure({ label, value, note }: { label: string; value: React.ReactNode; note?: string | null }) {
  return (
    <div className="min-w-0">
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="text-sm font-medium text-strong tabular-nums">{value}</dd>
      {note ? <dd className="text-xs text-muted-foreground">{note}</dd> : null}
    </div>
  );
}

const over = (value: number, words: string) => (value === 0 ? "As bid" : `${words} ${value > 0 ? "over" : "under"}`);

function Change({ now, before, unit }: { now: number | null; before: number | null; unit: "points" | "money" }) {
  if (now === null || before === null || now === before) return null;
  const change = Math.round((now - before) * 10) / 10;
  return <>{`${change > 0 ? "Up" : "Down"} ${unit === "money" ? money(Math.abs(change)) : `${Math.abs(change)} points`}`}</>;
}

function GroupCard({ group, before, setups, failed }: { group: Group; before: Group | null; setups: Map<string, string>; failed: ReadonlySet<string> }) {
  const out = group.sites.filter((site) => failed.has(`${site.contractId}:${site.siteKey}`)).length;
  const working = group.sites.length - group.loaded - out;
  const covered = group.visits.done ? Math.round((group.inspected / group.visits.done) * 100) : null;
  const value = group.value.value + group.undividedCents;
  const wasValue = before ? before.value.value + before.undividedCents : null;
  const change = before && before.loaded === before.sites.length ? { margin: <Change now={group.margin.percent} before={before.margin.percent} unit="points" />, value: <Change now={value} before={wasValue} unit="money" /> } : null;
  return (
    <li className="grid gap-3 rounded-2xl border border-border bg-card p-4">
      <div className="min-w-0">
        <h2 className="text-sm font-semibold text-strong">{group.name}</h2>
        <p className="text-xs text-muted-foreground">{group.detail ?? `${group.sites.length} ${group.sites.length === 1 ? "site" : "sites"}`}</p>
      </div>
      {working > 0 ? <p className="text-xs text-muted-foreground">Working out {working} more…</p> : null}
      {out ? <p className="text-xs text-warning-foreground">{out} of {group.sites.length} sites not included</p> : null}
      <dl className="grid grid-cols-2 gap-x-4 gap-y-3 sm:grid-cols-3 xl:grid-cols-6">
        <Figure label="Contract value" value={group.value.known || group.undividedCents ? money(value) : "Not divided"} note={group.undividedCents ? "Includes one price for several sites" : (some(group.value) ?? undefined)} />
        <Figure label="Margin" value={group.margin.percent === null ? "Not known" : `${group.margin.percent}%`} note={group.margin.known ? (some(group.margin) ?? undefined) : "Open a site to see what is missing"} />
        <Figure label="Hours against the bid" value={group.hoursOver.known ? over(group.hoursOver.value, hours(group.hoursOver.value)) : "Not known"} note={group.laborOverCents.known && group.laborOverCents.value ? `${money(Math.abs(group.laborOverCents.value))} of labor${some(group.hoursOver) ? `, ${some(group.hoursOver)}` : ""}` : some(group.hoursOver)} />
        <Figure label="Visits done" value={`${group.visits.done} of ${group.visits.scheduled}`} />
        <Figure label="Visits inspected" value={covered === null ? "None done yet" : `${covered}%`} note={covered === null ? null : `${group.inspected} of ${group.visits.done}`} />
        <Figure label="Open issues now" value={group.openIssues} />
      </dl>
      {change && (change.value || change.margin) ? (
        <p className="text-xs text-muted-foreground">
          From the month before: value <span className="text-strong">{wasValue === value ? "the same" : change.value}</span>, margin <span className="text-strong">{group.margin.percent !== null && before!.margin.percent !== null ? (group.margin.percent === before!.margin.percent ? "the same" : change.margin) : "not known for both"}</span>
        </p>
      ) : null}
      <details>
        <summary className="cursor-pointer text-sm font-medium text-strong">Open the records</summary>
        <ul className="mt-2 grid gap-2 text-sm">
          {group.sites.map((site) => (
            <li key={`${site.contractId}:${site.siteKey}`} className="min-w-0">
              <Link href={`/app/agents/sales/setups/${setups.get(site.contractId)}`} className="font-medium text-strong underline-offset-4 hover:underline">
                {site.label}
              </Link>
              <span className="text-muted-foreground">, {site.client}</span>
              {site.figures?.waiting.length ? <span className="block text-xs text-muted-foreground">{site.figures.waiting.join(" ")}</span> : null}
            </li>
          ))}
        </ul>
      </details>
    </li>
  );
}

function useFigures(companyId: Id<"companies">, month: string | null, rows: readonly { contractId: Id<"serviceContracts">; siteKey: string }[] | null) {
  const queries = useMemo(() => Object.fromEntries((month && rows ? rows : []).map((row) => [`${row.contractId}:${row.siteKey}`, { query: api.commercialPortfolio.site, args: { companyId, contractId: row.contractId, siteKey: row.siteKey, month: month! } }])), [companyId, month, rows]);
  return useQueries(queries) as Record<string, SiteFigures | null | undefined | Error>;
}

export function PortfolioScreen() {
  const { companyId } = useCompany();
  const [chosen, setChosen] = useState<string>("");
  const [by, setBy] = useState<By>("client");
  const [compare, setCompare] = useState("");
  const data = useQuery(api.commercialPortfolio.sites, { companyId, ...(chosen ? { month: chosen } : {}) });
  const view = data?.allowed ? data : null;
  const earlier = view && compare === "before" ? addMonth(view.month, -1) : null;
  const past = useQuery(api.commercialPortfolio.sites, earlier ? { companyId, month: earlier } : "skip");
  const pastView = past?.allowed && past.month === earlier ? past : null;
  const figures = useFigures(companyId, view?.month ?? null, view?.rows ?? null);
  const pastFigures = useFigures(companyId, pastView?.month ?? null, pastView?.rows ?? null);
  const fill = <R extends { contractId: string; siteKey: string }>(rows: readonly R[], from: typeof figures) => rows.map((row) => ({ ...row, figures: ((found) => (found && !(found instanceof Error) ? found : null))(from[`${row.contractId}:${row.siteKey}`]) }));
  const groups = view ? rollUp(fill(view.rows, figures), view.contracts, by) : [];
  const pastGroups = pastView ? new Map(rollUp(fill(pastView.rows, pastFigures), pastView.contracts, by).map((group) => [group.key, group])) : null;
  const lost = new Set(Object.keys(figures).filter((key) => figures[key] instanceof Error));
  const failed = lost.size;
  const setups = new Map(view?.contracts.map((row) => [row.contractId, row.setupId]));
  const months = view ? Array.from({ length: 24 }, (_, i) => addMonth(view.now, -i)).filter((month) => month >= view.first) : [];
  const ending = view ? exposed(view.contracts) : [];
  const atRisk = ending.reduce((sum, contract) => sum + (contract.undividedCents ?? groupValue(view!.rows, figures, contract.contractId)), 0);
  return (
    <>
      <Link href={CLIENTS_PATH} className="mb-3 inline-flex w-fit items-center gap-1.5 text-sm font-medium text-muted-foreground hover:text-strong">
        <ArrowLeft aria-hidden className="size-4" /> Clients
      </Link>
      <PageHeader title="Portfolio" lead="Your commercial sites beside each other, from the same records as each contract. Only the Owner sees this." />
      {data === undefined ? (
        <Skeleton className="h-64 rounded-2xl" />
      ) : !view ? (
        <EmptyState art="home" title="Portfolio" detail={data.allowed ? "" : data.why} />
      ) : (
        <div className="grid gap-4">
          <div className="grid gap-3 sm:grid-cols-3">
            <Field label="Month">
              <Select value={view.month} onValueChange={(next) => setChosen(next ?? "")} options={(months.includes(view.month) ? months : [view.month, ...months]).map((month) => ({ value: month, label: monthWords(month) }))} />
            </Field>
            <Field label="Compare by">
              <Select value={by} onValueChange={(next) => setBy((next as By) ?? "client")} options={BY} />
            </Field>
            <Field label="Beside">
              <Select
                value={compare}
                onValueChange={(next) => setCompare(next ?? "")}
                placeholder="Nothing else" emptyLabel="Nothing else"
                options={[{ value: "before", label: "The month before" }]}
              />
            </Field>
          </div>
          {view.month === view.now ? <p className="text-sm text-muted-foreground">This month isn&apos;t over, so its margins aren&apos;t known yet.</p> : null}
          {failed ? <p role="alert" className="text-sm text-warning-foreground">{failed} {failed === 1 ? "site" : "sites"} couldn&apos;t be worked out and {failed === 1 ? "isn't" : "aren't"} in these totals. Reload to try again.</p> : null}
          {ending.length ? (
            <p className="flex flex-wrap items-center gap-2 text-sm">
              <Badge variant="warning" size="sm">
                Renewals
              </Badge>
              {ending.length} {ending.length === 1 ? "contract ends" : "contracts end"} within 90 days with nothing decided, worth {money(atRisk)} this month.
              <Link href={`${CLIENTS_PATH}/contracts`} className="font-medium text-strong underline-offset-4 hover:underline">
                Contracts
              </Link>
            </p>
          ) : null}
          {groups.length ? (
            <ul className="grid gap-3" aria-label={`Sites by ${BY.find((row) => row.value === by)!.label.toLowerCase()}`}>
              {groups.map((group) => (
                <GroupCard key={group.key} group={group} before={pastGroups?.get(group.key) ?? null} setups={setups} failed={lost} />
              ))}
            </ul>
          ) : (
            <EmptyState art="home" title={`No commercial service in ${monthWords(view.month)}`} detail="Sites appear here once a commercial contract's service starts." />
          )}
          {by !== "client" && view.contracts.some((row) => row.undividedCents) ? <p className="text-sm text-muted-foreground">Some contracts have one price for several sites that nobody has divided. It is counted once, under its client.</p> : null}
          {view.more ? <p className="text-sm text-muted-foreground">Only the first 200 contracts are shown.</p> : null}
        </div>
      )}
    </>
  );
}

function groupValue(rows: readonly { contractId: string; siteKey: string }[], figures: ReturnType<typeof useFigures>, contractId: string): number {
  return rows.filter((row) => row.contractId === contractId).reduce((sum, row) => ((found) => sum + (found && !(found instanceof Error) ? (found.valueCents ?? 0) : 0))(figures[`${row.contractId}:${row.siteKey}`]), 0);
}
