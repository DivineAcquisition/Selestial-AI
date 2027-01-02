"use client";

/**
 * Staff › Platform Economics › Companies (convex/platformEconomics.ts companies, convex/aiBudget.ts). One line per company
 * for a month: what it paid, what its AI cost against the monthly limit, and what was left. Admins only; the server refuses
 * everyone else. Amounts no record holds (fees, support time) are planning figures and are marked with "est.".
 */
import { useMutation, useQuery } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { useMemo, useState, type ReactNode } from "react";

import { FormError, messageOf, TextInput } from "@/components/app/form";
import { Panel } from "@/components/app/shell";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Sheet, SheetPanel, SheetPopup, SheetTitle } from "@/components/ui/sheet";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";

import { api } from "../../../convex/_generated/api";
import type { Id } from "../../../convex/_generated/dataModel";

type Data = FunctionReturnType<typeof api.platformEconomics.companies>;
type Row = Data["rows"][number];
type Ceiling = FunctionReturnType<typeof api.aiBudget.overview>;

export const money = (value: number | null | undefined) => (value === null || value === undefined ? "Not known" : new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(value));
export const share = (value: number | null | undefined) => (value === null || value === undefined ? "Not known" : `${(Math.round(value * 1_000) / 10 || 0).toFixed(1)}%`);
const micros = (value: number) => money(value / 1_000_000);
const day = (at: number) => new Date(at).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });
const when = (at: number) => new Date(at).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
const words = (id: string) => id.replaceAll(/[._-]/g, " ");
const PLAN: Record<string, string> = { essentials: "Launch", operate: "Operate", recruiter: "Recruiter", expand: "Expand" };
const KIND: Record<Row["kind"], string> = { paying: "Paying", trial: "Trial", free: "Free", none: "No plan", internal: "Selestial's own" };
const BANDS: Record<Row["band"], { label: string; tone: "success" | "warning" | "error" | "secondary" }> = {
  aim: { label: "80% or more", tone: "success" },
  target: { label: "75 to 80%", tone: "success" },
  watch: { label: "65 to 75%", tone: "warning" },
  problem: { label: "Under 65%", tone: "error" },
  subsidy: { label: "No revenue", tone: "secondary" },
  unknown: { label: "Not known", tone: "secondary" },
};
const field = "h-8 rounded-lg border border-border bg-background px-2 text-sm max-sm:h-11 max-sm:text-base";

function Figure({ label, value, note, bad }: { label: string; value: string; note?: string; bad?: boolean }) {
  return (
    <div className="min-w-0">
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className={cn("text-sm font-semibold tabular-nums", bad ? "text-destructive-foreground" : "text-strong")}>{value}</dd>
      {note ? <dd className="text-xs text-muted-foreground">{note}</dd> : null}
    </div>
  );
}

/** How much of the month's AI room is used. The words carry it; the bar only repeats them. */
function Room({ row }: { row: Row }) {
  const used = row.limit - row.remaining;
  const part = row.limit > 0 ? Math.min(1, used / row.limit) : 1;
  return (
    <div className="min-w-24">
      <span className="tabular-nums">
        {money(used)} <span className="text-muted-foreground">of {money(row.limit)}</span>
      </span>
      <span aria-hidden className="mt-1 block h-1 overflow-hidden rounded-full bg-overlay/10">
        <span className={cn("block h-full rounded-full", part >= 0.95 ? "bg-destructive" : part >= 0.85 ? "bg-warning" : "bg-brand-500")} style={{ width: `${part * 100}%` }} />
      </span>
    </div>
  );
}

function ReasonForm({ label, action, onSend, danger }: { label: string; action: string; onSend: (reason: string) => Promise<unknown>; danger?: boolean }) {
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  return (
    <form
      className="mt-2 flex flex-wrap items-end gap-2"
      onSubmit={async (event) => {
        event.preventDefault();
        setBusy(true);
        setError(null);
        try {
          await onSend(reason);
          setReason("");
        } catch (cause) {
          setError(messageOf(cause));
        } finally {
          setBusy(false);
        }
      }}
    >
      <label className="grid min-w-0 flex-1 gap-1 text-xs text-muted-foreground">
        {label}
        <TextInput value={reason} onChange={(event) => setReason(event.target.value)} required minLength={5} />
      </label>
      <Button type="submit" size="sm" variant={danger ? "destructive" : "outline"} disabled={busy}>
        {action}
      </Button>
      <FormError message={error} />
    </form>
  );
}

const scopeWords = (stop: Ceiling["stops"][number]) => (stop.scope === "all" ? "All paid AI is stopped" : stop.scope.startsWith("company:") ? `AI is stopped for ${stop.company ?? "one company"}` : stop.scope.startsWith("model:") ? `${stop.scope.split(":").slice(1).join(" ")} is stopped` : `${words(stop.scope.replace("provider:", ""))} is stopped`);

function Alerts({ data }: { data: Ceiling }) {
  const resume = useMutation(api.aiBudget.resume);
  const resolve = useMutation(api.aiBudget.resolveIncident);
  const stop = useMutation(api.aiBudget.stop);
  const [open, setOpen] = useState<string | null>(null);
  const allStopped = data.stops.some((row) => row.scope === "all");
  const stale = data.tariffs.filter((row) => !row.fresh);
  return (
    <Panel
      title={data.incidents.length || data.stops.length ? "Needs someone" : "AI limit"}
      action={
        allStopped ? null : (
          <Button size="sm" variant="outline" aria-expanded={open === "stop"} onClick={() => setOpen(open === "stop" ? null : "stop")}>
            Stop all AI
          </Button>
        )
      }
    >
      {open === "stop" && !allStopped ? <ReasonForm danger label="Why. Calls already sent finish, and everything that isn't AI goes on." action="Stop all AI now" onSend={async (reason) => (await stop({ scope: "all", reason }), setOpen(null))} /> : null}
      <ul className="grid gap-3 text-sm">
        {data.stops.map((row) => (
          <li key={row.stopId} className="rounded-xl border border-destructive/45 px-3 py-2">
            <p className="font-semibold text-strong">{scopeWords(row)}</p>
            <p className="text-xs text-muted-foreground">
              {row.reason} Since {when(row.at)}
              {row.bySystem ? ", by the system." : "."}
            </p>
            <ReasonForm label="Why it is safe to start again" action="Start again" onSend={(reason) => resume({ stopId: row.stopId, reason })} />
          </li>
        ))}
        {data.incidents.map((row) => (
          <li key={row.incidentId} className="rounded-xl border border-border px-3 py-2">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <p className="min-w-0 font-semibold text-strong">
                {row.company ? `${row.company}: ` : ""}
                {row.title}
              </p>
              <Badge variant={row.severity === "urgent" ? "error" : row.severity === "warning" ? "warning" : "secondary"}>{row.severity === "urgent" ? "Urgent" : row.severity === "warning" ? "Soon" : "For information"}</Badge>
            </div>
            <p className="text-xs text-muted-foreground">
              {row.detail} {row.amountMicros !== null ? `${micros(row.amountMicros)}. ` : ""}
              {row.count > 1 ? `Seen ${row.count} times, last ${when(row.lastAt)}.` : when(row.lastAt)}
            </p>
            <p className="mt-1 text-sm">{row.next}</p>
            {open === row.incidentId ? <ReasonForm label="What was done" action="Mark as handled" onSend={async (resolution) => (await resolve({ incidentId: row.incidentId, resolution }), setOpen(null))} /> : (
              <Button size="sm" variant="ghost" className="mt-1 -ml-2" onClick={() => setOpen(row.incidentId)}>
                Mark as handled
              </Button>
            )}
          </li>
        ))}
      </ul>
      {!data.incidents.length && !data.stops.length ? <p className="text-sm text-muted-foreground">Nothing is stopped and nothing needs looking at. No company can have more than {micros(data.operatingLimitMicros)} of AI in a month.</p> : null}
      {stale.length ? <p className="mt-2 text-sm text-destructive-foreground">Out-of-date prices, so this work is refused: {stale.map((row) => row.id).join(", ")}.</p> : null}
    </Panel>
  );
}

const ALL = "all";
export function CompanyEconomics({ month }: { month: string }) {
  const data = useQuery(api.platformEconomics.companies, { month });
  const ceiling = useQuery(api.aiBudget.overview, { month });
  const [filters, setFilters] = useState({ text: "", plan: ALL, kind: ALL, cohort: ALL, agent: ALL, band: ALL, dearest: false });
  const [openId, setOpenId] = useState<Id<"companies"> | null>(null);
  const rows = useMemo(
    () =>
      (data?.rows ?? []).filter(
        (row) =>
          (!filters.text || row.name.toLowerCase().includes(filters.text.trim().toLowerCase())) &&
          (filters.plan === ALL || (row.plan ?? "none") === filters.plan) &&
          (filters.kind === ALL || row.kind === filters.kind) &&
          (filters.cohort === ALL || row.cohort === filters.cohort) &&
          (filters.agent === ALL || (row.byAgent[filters.agent] ?? 0) > 0) &&
          (filters.band === ALL || row.band === filters.band) &&
          (!filters.dearest || row.dearest),
      ),
    [data, filters],
  );
  if (!data || !ceiling) return <Skeleton className="h-96 rounded-2xl" />;
  const { totals } = data;
  const set = (patch: Partial<typeof filters>) => setFilters((now) => ({ ...now, ...patch }));
  const pick = (key: "plan" | "kind" | "cohort" | "agent" | "band", label: string, options: readonly [string, string][]) => (
    <select className={field} aria-label={label} value={filters[key]} onChange={(event) => set({ [key]: event.target.value })}>
      <option value={ALL}>{label}: all</option>
      {options.map(([value, text]) => (
        <option key={value} value={value}>
          {text}
        </option>
      ))}
    </select>
  );
  const unique = (values: readonly string[]) => [...new Set(values)].sort();
  const open = data.rows.find((row) => row.id === openId) ?? null;
  return (
    <div className="grid gap-4">
      <Alerts data={ceiling} />
      <Panel title="All companies">
        <dl className="grid grid-cols-2 gap-x-4 gap-y-3 sm:grid-cols-3 lg:grid-cols-5">
          <Figure label="Monthly plans now" value={data.connected ? money(totals.mrr) : "Not known"} note="Recurring, today" />
          <Figure label="Collected" value={data.connected ? money(totals.revenue) : "Not known"} note={totals.unknownRevenue ? `${totals.unknownRevenue} not known` : "Less refunds"} />
          <Figure label="AI cost" value={money(totals.aiSettled)} note={totals.aiOutstanding ? `+ ${money(totals.aiOutstanding)} still open` : "Nothing open"} />
          <Figure label="Support (est.)" value={money(totals.support)} />
          <Figure label="All costs" value={money(totals.cost)} note={`${share(totals.recordedShare)} from records`} />
          <Figure label="Delivery margin" value={share(totals.deliveryMargin)} bad={totals.deliveryMargin !== null && totals.deliveryMargin < 0.65} note="After every cost" />
          <Figure label="Gross margin" value={share(totals.grossMargin)} note="After AI and messages" />
          <Figure label="Contribution" value={money(totals.contribution)} note="Before shared bills" />
          <Figure label="Losses" value={money(totals.losses)} bad={totals.losses > 0} note={`${totals.losing} ${totals.losing === 1 ? "company costs" : "companies cost"} more than ${totals.losing === 1 ? "it pays" : "they pay"}`} />
          <Figure label="Calls with no cost" value={totals.uncostedCalls.toLocaleString("en-US")} bad={totals.uncostedCalls > 0} />
        </dl>
      </Panel>

      <Panel flush>
        <div className="flex flex-wrap gap-2 border-b border-border px-4 py-3">
          <input type="search" className={cn(field, "min-w-40 flex-1")} placeholder="Find a company" aria-label="Find a company" value={filters.text} onChange={(event) => set({ text: event.target.value })} />
          {pick("plan", "Plan", unique(data.rows.map((row) => row.plan ?? "none")).map((plan) => [plan, PLAN[plan] ?? "No plan"]))}
          {pick("kind", "Type", (unique(data.rows.map((row) => row.kind)) as Row["kind"][]).map((kind) => [kind, KIND[kind]]))}
          {pick("band", "Margin", (Object.keys(BANDS) as Row["band"][]).map((band) => [band, BANDS[band].label]))}
          {pick("agent", "Agent", unique(data.rows.flatMap((row) => Object.keys(row.byAgent))).map((agent) => [agent, words(agent)]))}
          {pick("cohort", "Joined", unique(data.rows.map((row) => row.cohort)).reverse().map((cohort) => [cohort, cohort]))}
          <Button size="sm" variant={filters.dearest ? "default" : "outline"} aria-pressed={filters.dearest} onClick={() => set({ dearest: !filters.dearest })}>
            Dearest 10%
          </Button>
        </div>
        {rows.length === 0 ? (
          <p className="px-4 py-8 text-center text-sm text-muted-foreground">{data.rows.length ? "No company matches." : "No company did anything this month."}</p>
        ) : (
          <>
            <table className="w-full text-sm max-md:hidden">
              <thead className="text-left text-xs text-muted-foreground">
                <tr className="border-b border-border">
                  <th className="px-4 py-2 font-medium">Company</th>
                  <th className="px-2 py-2 text-right font-medium">Collected</th>
                  <th className="px-2 py-2 font-medium">AI used</th>
                  <th className="px-2 py-2 font-medium">Runs out</th>
                  <th className="px-2 py-2 text-right font-medium">Contribution</th>
                  <th className="px-2 py-2 text-right font-medium">Delivery margin</th>
                  <th className="px-4 py-2 font-medium">Band</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((row) => (
                  <tr key={row.id} className="border-b border-border/60 last:border-b-0">
                    <td className="px-4 py-2">
                      <button type="button" className="rounded text-left font-medium text-strong hover:underline focus-visible:outline-2 focus-visible:outline-brand-500" onClick={() => setOpenId(row.id)}>
                        {row.name}
                      </button>
                      <Under row={row} />
                    </td>
                    <td className="px-2 py-2 text-right tabular-nums">{money(row.revenue)}</td>
                    <td className="px-2 py-2">
                      <Room row={row} />
                    </td>
                    <td className="px-2 py-2 tabular-nums">{row.runsOutAt === null ? <span className="text-muted-foreground">Not this month</span> : day(row.runsOutAt)}</td>
                    <td className={cn("px-2 py-2 text-right tabular-nums", (row.contribution ?? 0) < 0 && "text-destructive-foreground")}>{money(row.contribution)}</td>
                    <td className="px-2 py-2 text-right font-medium tabular-nums">{row.band === "subsidy" ? `Costs ${money(row.cost)}` : share(row.deliveryMargin)}</td>
                    <td className="px-4 py-2">
                      <Badge variant={BANDS[row.band].tone}>{BANDS[row.band].label}</Badge>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            <ul className="md:hidden">
              {rows.map((row) => (
                <li key={row.id} className="border-b border-border/60 last:border-b-0">
                  <button type="button" className="grid w-full gap-1 px-4 py-3 text-left text-sm focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-brand-500" onClick={() => setOpenId(row.id)}>
                    <span className="flex items-start justify-between gap-2">
                      <span className="min-w-0 font-medium text-strong">{row.name}</span>
                      <Badge variant={BANDS[row.band].tone}>{BANDS[row.band].label}</Badge>
                    </span>
                    <Under row={row} />
                    <span className="flex justify-between gap-2 text-xs text-muted-foreground">
                      <span>{money(row.revenue)} collected</span>
                      <span>{row.band === "subsidy" ? `costs ${money(row.cost)}` : `${share(row.deliveryMargin)} margin`}</span>
                    </span>
                    <Room row={row} />
                  </button>
                </li>
              ))}
            </ul>
          </>
        )}
        <div className="border-t border-border px-4 py-3 text-xs text-muted-foreground">
          <p>Selestial&apos;s own test companies are listed and left out of every total.{data.complete ? "" : " There are more companies than one read holds, so the totals are short."}</p>
          <ul className="mt-1 list-disc pl-4">
            {data.assumptions.map((line) => (
              <li key={line}>{line}</li>
            ))}
          </ul>
        </div>
      </Panel>
      <Controls data={ceiling} month={month} />
      <Sheet open={open !== null} onOpenChange={(on) => (on ? null : setOpenId(null))}>
        <SheetPopup side="right" className="sm:max-w-xl">
          {open ? <CompanyDetail row={open} month={month} ceiling={ceiling} /> : null}
        </SheetPopup>
      </Sheet>
    </div>
  );
}

function Under({ row }: { row: Row }) {
  return (
    <span className="block text-xs text-muted-foreground">
      {[row.plan ? (PLAN[row.plan] ?? row.plan) : null, row.kind === "none" && row.plan ? null : KIND[row.kind], row.workspaces > 1 ? `${row.workspaces} workspaces, one AI limit` : null, row.dearest ? "dearest 10%" : null, row.state === "held" ? "month held for staff" : null].filter(Boolean).join(" · ")}
    </span>
  );
}

function Lines({ title, rows, empty }: { title: string; rows: readonly [string, ReactNode][]; empty: string }) {
  return (
    <section>
      <h3 className="text-xs font-semibold text-strong">{title}</h3>
      {rows.length ? (
        <ul className="mt-1 divide-y divide-border/60 text-sm">
          {rows.map(([label, value], index) => (
            <li key={index} className="flex items-baseline justify-between gap-3 py-1.5">
              <span className="min-w-0 [overflow-wrap:anywhere]">{label}</span>
              <span className="shrink-0 tabular-nums">{value}</span>
            </li>
          ))}
        </ul>
      ) : (
        <p className="mt-1 text-sm text-muted-foreground">{empty}</p>
      )}
    </section>
  );
}

const DENIED: Record<string, string> = { exhausted: "no room left", busy: "room was held by other calls", too_large: "could have cost more than was left", stopped: "AI was stopped", paused: "saved for later in the month", blocked: "its highest price isn't known", duplicate: "already sent once", reconciling: "the month was being checked", unavailable: "the ledger couldn't be asked" };

function CompanyDetail({ row, month, ceiling }: { row: Row; month: string; ceiling: Ceiling }) {
  const more = useQuery(api.aiBudget.company, { companyId: row.id, month });
  const stop = useMutation(api.aiBudget.stop);
  const settle = useMutation(api.aiBudget.reconcileAttempt);
  const setLimit = useMutation(api.aiBudget.setLimit);
  const stopped = ceiling.stops.some((one) => one.scope === `company:${row.id}`);
  const [act, setAct] = useState<"stop" | "limit" | null>(null);
  const [limit, setLimitText] = useState("");
  const sorted = (values: Record<string, number>): [string, ReactNode][] => Object.entries(values).sort(([, a], [, b]) => b - a).map(([key, value]) => [words(key), money(value)]);
  return (
    <>
      <div className="border-b border-border px-5 py-4 pr-14">
        <SheetTitle className="text-base">{row.name}</SheetTitle>
        <Under row={row} />
      </div>
      <SheetPanel className="grid content-start gap-5 p-5">
        <dl className="grid grid-cols-2 gap-3 sm:grid-cols-3">
          <Figure label="Collected" value={money(row.revenue)} />
          <Figure label="Delivery margin" value={row.band === "subsidy" ? "No revenue" : share(row.deliveryMargin)} bad={row.band === "problem"} />
          <Figure label="Gross margin" value={share(row.grossMargin)} />
          <Figure label="Contribution" value={money(row.contribution)} bad={(row.contribution ?? 0) < 0} />
          <Figure label="AI room left" value={money(row.remaining)} note={row.runsOutAt === null ? "Lasts the month at this pace" : `Runs out ${day(row.runsOutAt)}`} />
          <Figure label="Credits left" value={row.credits ? (row.credits.included + row.credits.purchased).toLocaleString("en-US") : "Not known"} note={row.credits ? `${row.credits.used.toLocaleString("en-US")} used, ${row.credits.purchased.toLocaleString("en-US")} of those left were bought` : undefined} />
        </dl>
        <Lines
          title="Where the money went"
          empty=""
          rows={[
            [row.aiFrom === "ledger" ? "AI, from the ledger" : "AI, from the older record (some work isn't in it)", money(row.aiSettled)],
            ["AI still open", money(row.aiOutstanding)],
            ["Messages", money(row.messaging)],
            ["Card and billing fees (est.)", money(row.fees)],
            [`Support (est.), ${row.supportRequests} ${row.supportRequests === 1 ? "request" : "requests"}`, money(row.support)],
            ["Hosting it uses (est.)", money(row.usage)],
            ["Its share of shared bills", money(row.shared)],
          ]}
        />
        <Lines title="AI by agent" rows={sorted(row.byAgent)} empty="Nothing in the ledger this month." />
        <Lines title="AI by provider" rows={sorted(row.byProvider)} empty="Nothing in the ledger this month." />
        {more === undefined ? (
          <Skeleton className="h-40" />
        ) : more === null ? null : (
          <>
            <Lines title="By kind of work" rows={more.work.slice(0, 12).map((one) => [`${words(one.what)}, ${one.sends} ${one.sends === 1 ? "call" : "calls"}`, `${micros(one.micros)}, ${new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", minimumFractionDigits: 4 }).format(one.micros / one.sends / 1_000_000)} each`])} empty="None." />
            <Lines title="Dearest single pieces of work" rows={more.dearest.map((one) => [`${words(one.what)}, ${one.sends} ${one.sends === 1 ? "call" : "calls"}`, micros(one.micros)])} empty="None." />
            {more.repeated.length ? <Lines title="Work sent again and again" rows={more.repeated.map((one) => [words(one.what), `${one.sends} calls, ${micros(one.micros)}`])} empty="" /> : null}
            <Lines title="Didn't start" rows={more.denied.slice(0, 20).map((one) => [`${words(one.what)}: ${DENIED[one.reason] ?? words(one.reason)}`, when(one.at)])} empty="Nothing was refused." />
            {more.unresolved.length ? (
              <section>
                <h3 className="text-xs font-semibold text-strong">Calls whose cost nobody knows</h3>
                <p className="text-xs text-muted-foreground">Each is counted at the most it could have cost. Enter the cost from the provider&apos;s own records.</p>
                <ul className="mt-1 divide-y divide-border/60">
                  {more.unresolved.map((one) => (
                    <Unknown key={one.attemptId} label={`${words(one.what)}, ${one.model}`} detail={`${micros(one.heldMicros)} held, ${when(one.at)}${one.requestId ? `, request ${one.requestId}` : ""}`} onSend={(amount, evidence) => settle({ attemptId: one.attemptId, micros: amount, evidence })} />
                  ))}
                </ul>
              </section>
            ) : null}
          </>
        )}
        {row.state === "held" ? <Held periodId={ceiling.owners.find((one) => one.companyId === row.id)?.periodId ?? null} /> : null}
        <p className="text-xs text-muted-foreground">{row.reconciledAt ? `Compared with the usage record ${when(row.reconciledAt)}.` : "Not compared with the usage record yet."}</p>
        <div className="flex flex-wrap gap-2">
          <Button size="sm" variant="outline" aria-expanded={act === "limit"} onClick={() => setAct(act === "limit" ? null : "limit")}>
            Lower its limit
          </Button>
          {stopped ? null : (
            <Button size="sm" variant="outline" aria-expanded={act === "stop"} onClick={() => setAct(act === "stop" ? null : "stop")}>
              Stop its AI
            </Button>
          )}
        </div>
        {act === "stop" && !stopped ? <ReasonForm danger label="Why" action="Stop its AI now" onSend={async (reason) => (await stop({ scope: `company:${row.id}`, reason }), setAct(null))} /> : null}
        {act === "limit" ? (
          <div>
            <label className="grid gap-1 text-xs text-muted-foreground">
              Dollars a month, up to {micros(ceiling.operatingLimitMicros)}
              <TextInput inputMode="decimal" value={limit} onChange={(event) => setLimitText(event.target.value)} />
            </label>
            <ReasonForm label="Why" action="Save limit" onSend={async (note) => (await setLimit({ scope: `company:${row.id}`, limitMicros: Math.round(Number(limit || "NaN") * 1_000_000), note }), setAct(null))} />
          </div>
        ) : null}
      </SheetPanel>
    </>
  );
}

/** Earlier calls this month had no known cost, so nothing starts until someone says what to count for them. */
function Held({ periodId }: { periodId: Id<"aiBudgetPeriods"> | null }) {
  const settle = useMutation(api.aiBudget.settleStart);
  const [amount, setAmount] = useState("");
  if (!periodId) return null;
  return (
    <section className="rounded-xl border border-warning/50 px-3 py-2">
      <h3 className="text-sm font-semibold text-strong">Its AI waits for you</h3>
      <p className="text-xs text-muted-foreground">Some of its calls from before the limit began have no known cost. Enter what they cost together, from the provider&apos;s usage report.</p>
      <Dollars label="What they cost, in dollars" value={amount} onChange={setAmount} />
      <ReasonForm label="Where that figure is from" action="Count it and start" onSend={(evidence) => settle({ periodId, micros: Math.ceil(Number(amount || "NaN") * 1_000_000), evidence })} />
    </section>
  );
}

function Dollars({ label, value, onChange }: { label: string; value: string; onChange: (value: string) => void }) {
  return (
    <label className="mt-2 grid gap-1 text-xs text-muted-foreground">
      {label}
      <TextInput inputMode="decimal" value={value} onChange={(event) => onChange(event.target.value)} />
    </label>
  );
}

const SCOPES: [string, string][] = [["offer:trial", "Trials"], ["offer:free", "Recruiter Free"], ["offer:partner", "Founding Partners"], ["plan:recruiter", "Recruiter"], ["plan:essentials", "Launch"], ["plan:operate", "Operate"], ["plan:expand", "Expand"]];

/** Limits for a whole plan or offer, providers' invoices, and people with several workspaces. Rarely needed, so closed until asked for. */
function Controls({ data, month }: { data: Ceiling; month: string }) {
  const [open, setOpen] = useState(false);
  return (
    <Panel
      title="Limits, invoices and shared workspaces"
      action={
        <Button size="sm" variant="ghost" aria-expanded={open} onClick={() => setOpen(!open)}>
          {open ? "Close" : "Open"}
        </Button>
      }
    >
      {open ? <ControlsBody data={data} month={month} /> : <p className="text-sm text-muted-foreground">Lower limits for a plan or an offer, check a provider&apos;s invoice, and link the workspaces of one business.</p>}
    </Panel>
  );
}

function ControlsBody({ data, month }: { data: Ceiling; month: string }) {
  const setLimit = useMutation(api.aiBudget.setLimit);
  const enter = useMutation(api.aiBudget.enterInvoice);
  const share = useMutation(api.aiBudget.shareBudget);
  const owners = useQuery(api.aiBudget.sharedOwners, {});
  const [scope, setScope] = useState(SCOPES[0]![0]);
  const [limit, setLimitText] = useState("");
  const providers = Object.keys(data.byProvider).sort();
  const [provider, setProvider] = useState("");
  const [billed, setBilled] = useState("");
  const named = (id: string) => SCOPES.find(([value]) => value === id)?.[1] ?? id;
  return (
    <div className="grid gap-6 lg:grid-cols-3">
      <section className="min-w-0">
        <Lines title="Lower limits" rows={[...(data.planLimits ?? []).filter((row) => !data.limits.some((set) => set.scope === row.scope)), ...data.limits].map((row) => [named(row.scope), `${micros(row.limitMicros)} a month`])} empty="None." />
        <p className="mt-1 text-xs text-muted-foreground">Everyone else has {micros(data.operatingLimitMicros)} a month.</p>
        <label className="mt-2 grid gap-1 text-xs text-muted-foreground">
          For
          <select className={field} value={scope} onChange={(event) => setScope(event.target.value)}>
            {SCOPES.map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </select>
        </label>
        <Dollars label={`Dollars a month, up to ${micros(data.operatingLimitMicros)}`} value={limit} onChange={setLimitText} />
        <ReasonForm label="Who approved it" action="Save limit" onSend={(note) => setLimit({ scope, limitMicros: Math.round(Number(limit || "NaN") * 1_000_000), note })} />
      </section>
      <section className="min-w-0">
        <Lines title={`Counted in ${month}`} rows={providers.map((name) => { const bill = data.invoices.filter((row) => row.provider === name).at(-1); return [words(name), bill ? `${micros(data.byProvider[name]!)}, billed ${micros(bill.micros)}` : micros(data.byProvider[name]!)]; })} empty="Nothing yet." />
        {providers.length ? (
          <>
            <label className="mt-2 grid gap-1 text-xs text-muted-foreground">
              Provider
              <select className={field} value={provider || providers[0]} onChange={(event) => setProvider(event.target.value)}>
                {providers.map((name) => (
                  <option key={name} value={name}>
                    {words(name)}
                  </option>
                ))}
              </select>
            </label>
            <Dollars label="What its invoice says, in dollars" value={billed} onChange={setBilled} />
            <ReasonForm label="Invoice number or link" action="Compare" onSend={(source) => enter({ provider: provider || providers[0]!, month, micros: Math.round(Number(billed || "NaN") * 1_000_000), source })} />
          </>
        ) : null}
      </section>
      <section className="min-w-0">
        <h3 className="text-xs font-semibold text-strong">People with several workspaces</h3>
        <p className="text-xs text-muted-foreground">New ones share one limit by themselves. These were made before that.</p>
        {owners === undefined ? <Skeleton className="mt-2 h-16" /> : null}
        {owners?.length === 0 ? <p className="mt-1 text-sm text-muted-foreground">None.</p> : null}
        <ul className="mt-1 divide-y divide-border/60 text-sm">
          {owners?.flatMap(([first, ...rest]) =>
            rest.map((row) => (
              <li key={row.companyId} className="py-2">
                {row.name} <span className="text-muted-foreground">{row.shares ? `shares ${first!.name}'s limit` : `after ${first!.name}, with a limit of its own`}</span>
                {row.shares ? null : <ReasonForm label="Why they are one business" action="Share one limit" onSend={(reason) => share({ companyId: row.companyId, rootId: first!.companyId, reason })} />}
              </li>
            )),
          )}
        </ul>
      </section>
    </div>
  );
}

function Unknown({ label, detail, onSend }: { label: string; detail: string; onSend: (micros: number, evidence: string) => Promise<unknown> }) {
  const [open, setOpen] = useState(false);
  const [amount, setAmount] = useState("");
  return (
    <li className="py-2 text-sm">
      <div className="flex items-start justify-between gap-2">
        <span className="min-w-0">
          {label}
          <span className="block text-xs text-muted-foreground">{detail}</span>
        </span>
        <Button size="sm" variant="ghost" aria-expanded={open} onClick={() => setOpen(!open)}>
          Enter cost
        </Button>
      </div>
      {open ? (
        <>
          <label className="grid gap-1 text-xs text-muted-foreground">
            What it cost, in dollars
            <TextInput inputMode="decimal" value={amount} onChange={(event) => setAmount(event.target.value)} />
          </label>
          <ReasonForm label="Where that figure is from" action="Save cost" onSend={(evidence) => onSend(Math.ceil(Number(amount || "NaN") * 1_000_000), evidence)} />
        </>
      ) : null}
    </li>
  );
}
