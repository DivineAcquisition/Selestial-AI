"use client";

import { useMutation, useQuery } from "convex/react";

import { OPERATIONS_VIEWS, type OperationsView } from "@/lib/staff/operations-views";
import type { FunctionReturnType } from "convex/server";
import Link from "next/link";
import { useState } from "react";

import { Field, FormError, TextArea, TextInput, useRun } from "@/components/app/form";
import { Modal } from "@/components/app/modal";
import { PageHeader, Panel } from "@/components/app/shell";
import { PageTabs } from "@/components/app/layout";
import { StatTile } from "@/components/staff/ui";
import { SecondFactor } from "@/components/app/support/verify";
import { AgentHealthView } from "@/components/staff/agent-health";
import { TestingCenterView } from "@/components/staff/testing-center";
import { ReliabilityFigures } from "@/components/staff/reliability-figures";
import { AlertSettingsPanel } from "@/components/staff/alert-settings";
import { CancellationsPanel } from "@/components/staff/cancellations";
import { EarlyOfferPanel, TeamSetupPanel } from "@/components/staff/early-offer";
import { useNow } from "@/components/app/use-now";
import { Activity, AlertTriangle, Building2, CheckCircle2, Clock, ExternalLink, Hourglass, RefreshCw, ShieldCheck } from "@/components/icons";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Sheet, SheetDescription, SheetHeader, SheetPanel, SheetPopup, SheetTitle } from "@/components/ui/sheet";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";

import { api } from "../../../convex/_generated/api";
import type { Id } from "../../../convex/_generated/dataModel";
import { Checkbox, Select } from "@/components/ui/selection";
import { openInNewTab } from "@/lib/app/new-tab";

type Overview = FunctionReturnType<typeof api.operations.overview>;
type Row = Overview["needsStaff"][number];
type Area = "agents" | "communications" | "connections" | "billing" | "platform";
type State = Row["state"];


const VIEW_AREA: Partial<Record<OperationsView, Area>> = { agents: "agents", communications: "communications", connections: "connections", billing: "billing" };
const VIEW_LEAD: Record<OperationsView, string> = {
  "": "What is broken, who it affects, whether recovery is running, and who acts next. Every number is a count of open incidents.",
  attention: "Every open incident, worst first. Waiting on the owner or a provider is shown apart from what needs Selestial.",
  agents: "Agent steps that stopped reporting and first work that failed after its retries. Work waiting for an approval is not here: that is normal.",
  "agent-health": "Each agent and Selestial AI over the last week: runs going, finished, failed and interrupted, credit used, and each run's account with audited Cancel and Resume.",
  testing: "What each advertised action and integration has going for it, sandbox checks with every stage they reached, and messages waiting to go. Nothing here sends anything.",
  communications: "Messages whose delivery is not confirmed, failing notices and callbacks, and texting registrations that are stuck or need the owner.",
  connections: "Inboxes and apps whose authorization ended or whose reads keep failing, and Google work that failed or is uncertain.",
  billing: "Charges that could not be settled after every retry, and balances at their floor. The work behind each charge is never run again.",
  activity: "What staff did in support sessions, and incidents that were resolved.",
};

const SEVERITY_BADGE: Record<Row["severity"], { variant: "error" | "warning" | "info" | "outline"; label: string }> = {
  critical: { variant: "error", label: "Critical" },
  high: { variant: "warning", label: "High" },
  medium: { variant: "info", label: "Medium" },
  low: { variant: "outline", label: "Low" },
};
const STATE_BADGE: Record<State, "info" | "warning" | "success" | "outline" | "error"> = {
  investigating: "info",
  recovering: "info",
  waiting_owner: "outline",
  waiting_provider: "outline",
  needs_staff: "warning",
  resolved: "success",
};
const CHECK_LABEL: Record<string, string> = {
  agent_work: "Agent work",
  chat_runs: "Chat responses",
  uncertain_messages: "Uncertain delivery",
  owner_notices: "Owner notices",
  stuck_sends: "Stuck sends",
  inbound_processing: "Provider callbacks",
  mailboxes: "Inboxes",
  google: "Google",
  connectors: "Jobber / Housecall Pro",
  company_accounts: "HighLevel / Quo / Square",
  website: "Selestial's website",
  texting: "Texting registration",
  ai_billing: "AI credit settlement",
  messaging_billing: "Messaging settlement",
  messaging_attention: "Messaging balances",
  contractor_pay: "Contractor pay",
  company_deletion: "Company deletions",
  knowledge_erasure: "Knowledge erasures",
  provider_health: "Provider accounts",
  platform_sms: "Selestial's own texts",
  client_failures: "App failures",
  setup_health: "New companies' setup",
  plan_payments: "Plan payments",
  file_checks: "Upload checks",
};

const time = (at: number) => new Date(at).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
function ago(at: number, now: number) {
  const minutes = Math.max(0, Math.round((now - at) / 60_000));
  if (minutes < 1) return "just now";
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 48) return `${hours} h ago`;
  return `${Math.round(hours / 24)} days ago`;
}

// ── Shell ────────────────────────────────────────────────────────────────────────────────────────

export function OperationsWorkspace({ view }: { view: OperationsView }) {
  const [openId, setOpenId] = useState<Id<"incidents"> | null>(null);
  const title = OPERATIONS_VIEWS.find((item) => item.slug === view)?.label ?? "Operations";
  return (
    <>
      <PageHeader eyebrow="Operate" title={view === "" ? "Operations" : title} lead={VIEW_LEAD[view]} />
      <OperationsTabs current={view} />
      {view === "billing" ? (
        <>
          <EarlyOfferPanel />
          <TeamSetupPanel />
          <CancellationsPanel />
        </>
      ) : null}
      {view === "" ? <OverviewView onOpen={setOpenId} /> : view === "activity" ? <ActivityView onOpen={setOpenId} /> : view === "agent-health" ? <AgentHealthView /> : view === "testing" ? <TestingCenterView /> : <IncidentsView area={VIEW_AREA[view]} onOpen={setOpenId} />}
      <IncidentPanel id={openId} onClose={() => setOpenId(null)} />
    </>
  );
}

const RELATED = [
  { href: "/staff/security", label: "Security events" },
  { href: "/staff/reliability", label: "Screen failures and file intake" },
  { href: "/staff/keys", label: "Key health" },
] as const;

function OperationsTabs({ current }: { current: OperationsView }) {
  const overview = useQuery(api.operations.overview, {});
  const count = (slug: OperationsView) => {
    if (!overview) return null;
    const area = VIEW_AREA[slug];
    const value = slug === "attention" ? overview.openCount : area ? overview.byArea[area] : 0;
    return value ? <span className="rounded-md bg-overlay/[0.06] px-1.5 text-[11px] text-muted-foreground tabular-nums">{value}</span> : null;
  };
  return (
    <div className="mb-5">
      <PageTabs line label="Operations views" activeId={current || "overview"} tabs={OPERATIONS_VIEWS.map((item) => ({ id: item.slug || "overview", label: item.label, href: item.slug ? `/staff/operations/${item.slug}` : "/staff/operations", trailing: count(item.slug) }))} />
      {/* The rest of Reliability & security, kept at their own addresses (section 27: reuse, don't duplicate). */}
      <nav aria-label="Related" className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-sm">
        {RELATED.map((item) => (
          <Link key={item.href} href={item.href} className="text-muted-foreground hover:text-strong hover:underline">
            {item.label}
          </Link>
        ))}
      </nav>
    </div>
  );
}

// ── Overview ─────────────────────────────────────────────────────────────────────────────────────

function OverviewView({ onOpen }: { onOpen: (id: Id<"incidents">) => void }) {
  const data = useQuery(api.operations.overview, {});
  if (data === undefined) return <Loading />;
  const needsStaff = data.byState.needs_staff ?? 0;
  const waitingOwner = data.byState.waiting_owner ?? 0;
  const waitingProvider = data.byState.waiting_provider ?? 0;
  const automatic = (data.byState.recovering ?? 0) + (data.byState.investigating ?? 0);
  return (
    <div className="grid gap-5 [&>*]:min-w-0">
      <MonitoringStrip checks={data.checks} now={data.now} healthy={data.monitoringHealthy} />
      {data.alerts.delivering ? null : <AlertsNotDelivered alerts={data.alerts} now={data.now} />}
      {data.alerts.gap ? (
        <section role="alert" aria-label="Who alerts reach" className="flex items-start gap-2 rounded-2xl border border-warning/40 bg-card px-4 py-3 text-sm sm:px-5">
          <AlertTriangle aria-hidden className="mt-0.5 size-4 shrink-0 text-warning-foreground" />
          <div className="grid gap-0.5">
            <p className="font-medium text-strong">{data.alerts.recipients === 0 ? "Alerts have nobody to go to" : "High incidents don’t alert anyone"}</p>
            <p className="text-muted-foreground">{data.alerts.gap} Change it under Alerts at the bottom of this page.</p>
          </div>
        </section>
      ) : null}
      <ReliabilityFigures />
      <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-5">
        <StatTile label="Open incidents" value={data.openCount} icon={Activity} tone={data.openCount ? "brand" : "neutral"} hint={data.complete ? null : "First 500 shown"} href="/staff/operations/attention" />
        <StatTile label="Need Selestial staff" value={needsStaff} icon={AlertTriangle} tone={needsStaff > 0 ? "warning" : "neutral"} />
        <StatTile label="Recovering automatically" value={automatic} icon={RefreshCw} tone={automatic ? "info" : "neutral"} />
        <StatTile label="Waiting for owners" value={waitingOwner} icon={Hourglass} />
        <StatTile label="Companies affected" value={data.affectedCompanies.length} icon={Building2} hint={waitingProvider ? `${waitingProvider} waiting for a provider` : null} />
      </div>
      {data.platform.length > 0 ? (
        <Panel title="Platform and provider incidents" flush>
          <IncidentTable rows={data.platform} now={data.now} onOpen={onOpen} />
        </Panel>
      ) : null}
      <div className="grid gap-5 xl:grid-cols-[minmax(0,3fr)_minmax(0,2fr)] [&>*]:min-w-0">
        <Panel title="Needs Selestial staff" action={<Link className="text-sm text-brand-600 hover:underline" href="/staff/operations/attention">All open incidents</Link>} flush>
          {data.needsStaff.length ? <IncidentTable rows={data.needsStaff} now={data.now} onOpen={onOpen} /> : <Empty words="Nothing needs staff right now." />}
        </Panel>
        <Panel title="Companies affected" flush>
          {data.affectedCompanies.length ? (
            <ul className="divide-y divide-border">
              {data.affectedCompanies.map((company) => (
                <li key={company.id} className="flex items-center justify-between gap-3 px-4 py-2.5 text-sm sm:px-5">
                  <span className="flex min-w-0 items-center gap-2">
                    <Building2 aria-hidden className="size-4 shrink-0 text-muted-foreground" />
                    <span className="truncate text-strong">{company.name}</span>
                  </span>
                  <span className="flex shrink-0 items-center gap-2">
                    <Badge variant={SEVERITY_BADGE[company.worst].variant} size="sm">{SEVERITY_BADGE[company.worst].label}</Badge>
                    <span className="text-xs text-muted-foreground tabular-nums">{company.open} open</span>
                  </span>
                </li>
              ))}
            </ul>
          ) : (
            <Empty words="No company has an open incident." />
          )}
        </Panel>
      </div>
      <div className="grid gap-5 xl:grid-cols-2 [&>*]:min-w-0">
        <Panel title="Recovering automatically" flush>
          {data.recovering.length ? <IncidentTable rows={data.recovering} now={data.now} onOpen={onOpen} compact /> : <Empty words="No automatic recovery is running for an open incident." />}
        </Panel>
        <Panel title="Waiting for the owner" flush>
          {data.waitingOwner.length ? <IncidentTable rows={data.waitingOwner} now={data.now} onOpen={onOpen} compact /> : <Empty words="No owner has a step to take." />}
        </Panel>
      </div>
      <Panel title="Recently resolved" flush>
        {data.recentlyResolved.length ? <IncidentTable rows={data.recentlyResolved} now={data.now} onOpen={onOpen} compact /> : <Empty words="Nothing resolved in the last day." />}
      </Panel>
      <ReadinessPanel readiness={data.readiness} />
      <AlertSettingsPanel />
    </div>
  );
}

/** Staff alerts that reached nobody. Shown until one is delivered; never reported as sent. */
function AlertsNotDelivered({ alerts, now }: { alerts: Overview["alerts"]; now: number }) {
  return (
    <section role="alert" aria-label="Staff alerts" className="flex items-start gap-2 rounded-2xl border border-destructive/40 bg-card px-4 py-3 text-sm sm:px-5">
      <AlertTriangle aria-hidden className="mt-0.5 size-4 shrink-0 text-destructive-foreground" />
      <div className="grid gap-0.5">
        <p className="font-medium text-strong">Alerts are not being delivered</p>
        <p className="text-muted-foreground">
          {alerts.problem} {alerts.waitingSince ? `The oldest alert has waited since ${time(alerts.waitingSince)} (${ago(alerts.waitingSince, now)}).` : null} Nothing is marked as sent until a person has been reached; this page is the only place these incidents show until then.
        </p>
      </div>
    </section>
  );
}

/** Deployment settings that change what companies are charged, read from this backend. Never a key or a secret. */
function ReadinessPanel({ readiness }: { readiness: Overview["readiness"] }) {
  const charges = readiness.messagingCharges;
  const card = readiness.rateCard;
  return (
    <Panel title="Readiness">
      <dl className="grid gap-4 text-sm">
        <div className="grid gap-1">
          <dt className="flex flex-wrap items-center gap-2 text-strong">
            <span className="font-medium">Messaging charges</span>
            <Badge variant={charges.state === "on" ? "success" : charges.warning ? "warning" : "outline"} size="sm">{charges.state === "on" ? "ON" : "OFF"}</Badge>
          </dt>
          <dd className="text-muted-foreground">
            {charges.state === "on" ? "On: texts and emails are charged to each company’s messaging balance." : charges.words}
            {readiness.environment === "production" ? null : " This is not the production backend."}
          </dd>
          {charges.warning ? (
            <dd className="flex items-start gap-1.5 font-medium text-warning-foreground">
              <AlertTriangle aria-hidden className="mt-0.5 size-4 shrink-0" />
              <span>{charges.warning} Set MESSAGING_BILLING_SUBSIDY_NOTE on the backend to say what was approved, by whom and until when.</span>
            </dd>
          ) : null}
        </div>
        <div className="grid gap-1">
          <dt className="flex flex-wrap items-center gap-2 text-strong">
            <span className="font-medium">AI rate card</span>
            <Badge variant={card.version ? "outline" : "warning"} size="sm">{card.version ?? "None in force"}</Badge>
          </dt>
          {card.version === null ? (
            <dd className="text-muted-foreground">BILLING_RATE_CARD names no rate card, so no AI work can be priced.</dd>
          ) : card.unapproved.length === 0 ? (
            <dd className="text-muted-foreground">Every task on it has an approved rate.</dd>
          ) : (
            <dd className="grid gap-1 text-muted-foreground">
              <span>No approved rate for {card.unapproved.length} {card.unapproved.length === 1 ? "task" : "tasks"}. Each runs without a model (its rules-based path) or is not offered until a rate is approved.</span>
              <ul className="grid gap-0.5">
                {card.unapproved.map((row) => (
                  <li key={row.task}>
                    <span className="font-mono text-xs text-strong">{row.task}</span>: no approved rate ({row.label})
                  </li>
                ))}
              </ul>
            </dd>
          )}
        </div>
        <div className="grid gap-1">
          <dt className="font-medium text-strong">Selestial billing</dt>
          <dd>
            <ul className="grid gap-1.5">
              {readiness.billing.map((check) => (
                <li key={check.id} className="grid gap-0.5">
                  <span className="flex flex-wrap items-center gap-2 text-strong">
                    {check.label}
                    <Badge variant={check.state === "ok" ? "success" : check.state === "off" ? "outline" : "warning"} size="sm">{check.state === "ok" ? "OK" : check.state === "off" ? "OFF" : check.state === "blocking" ? "BLOCKING" : "CHECK"}</Badge>
                  </span>
                  <span className="text-muted-foreground">{check.words}</span>
                </li>
              ))}
            </ul>
          </dd>
        </div>
      </dl>
    </Panel>
  );
}

/** Each check's last finish. A check that stopped is never shown as fine. */
function MonitoringStrip({ checks, now, healthy }: { checks: Overview["checks"]; now: number; healthy: boolean }) {
  const [open, setOpen] = useState(!healthy);
  const bad = checks.filter((check) => check.freshness !== "ok");
  return (
    <section aria-label="Monitoring" className={cn("rounded-2xl border bg-card", healthy ? "border-border" : "border-warning/40")}>
      <button type="button" onClick={() => setOpen(!open)} aria-expanded={open} className="flex w-full items-center gap-2 px-4 py-3 text-left text-sm sm:px-5">
        {healthy ? <CheckCircle2 aria-hidden className="size-4 text-success-foreground" /> : <AlertTriangle aria-hidden className="size-4 text-warning-foreground" />}
        <span className="font-medium text-strong">{healthy ? "Every check is running" : `${bad.length} ${bad.length === 1 ? "check is" : "checks are"} not running normally`}</span>
        <span className="ml-auto text-xs text-muted-foreground">{open ? "Hide" : "Show"} checks</span>
      </button>
      {open ? (
        <ul className="grid border-t border-border sm:grid-cols-2 lg:grid-cols-3">
          {checks.map((check) => (
            <li key={check.check} className="flex items-center justify-between gap-2 border-b border-border px-4 py-2 text-xs last:border-b-0 sm:px-5">
              <span className="text-strong">{CHECK_LABEL[check.check] ?? check.check}</span>
              <span className={cn("flex items-center gap-1.5", check.freshness === "ok" ? "text-muted-foreground" : "font-medium text-warning-foreground")}>
                {check.freshness === "ok" ? `Checked ${ago(check.lastFinishedAt!, now)}` : check.freshness === "stale" ? `Stale: last ${ago(check.lastFinishedAt!, now)}` : check.freshness === "failing" ? "Failing" : "Never run"}
              </span>
            </li>
          ))}
        </ul>
      ) : null}
    </section>
  );
}

/** Incidents about a new company's setup: the panel shows where that company stands. */
const SETUP_KINDS: ReadonlySet<string> = new Set(["setup_build_failed", "setup_access_missing", "setup_no_result", "setup_draft_failed", "agent_task_failed", "agent_task_not_started", "agent_task_lease_expired"]);

/** Where one company stands with setup: states, counts and times only (convex/setupStatus.ts diagnose). It changes nothing. */
function SetupDiagnosis({ companyId }: { companyId: Id<"companies"> }) {
  const found = useQuery(api.setupStatus.diagnose, { companyId });
  if (found === undefined) return <Skeleton className="h-24 rounded-xl" />;
  if (found === null) return null;
  const { setup, plan, purchase, counts } = found;
  return (
    <section className="grid gap-3 rounded-xl border border-border p-3.5" aria-label="Setup diagnosis">
      <h3 className="text-xs font-semibold text-muted-foreground uppercase">Where setup stands</h3>
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
        <Fact label="Last step">{setup ? setup.step : "Not started"}</Fact>
        <Fact label="Last saved">{setup ? time(setup.updatedAt) : "Never"}</Fact>
        <Fact label="Built">{setup?.builtAt ? time(setup.builtAt) : "Not yet"}</Fact>
        <Fact label="Plan">{plan.name ? `${plan.name} (${plan.state})` : plan.state}</Fact>
        <Fact label="Purchase">{purchase ? `${purchase.state}${purchase.tries ? `, ${purchase.tries} tries` : ""}` : "None from setup"}</Fact>
        <Fact label="Drafts and decisions">{`${counts.drafts} drafts, ${counts.decisions} decisions`}</Fact>
      </div>
      {found.stalled.length ? <Fact label="Stopped reporting">{found.stalled.map((row) => `${row.template} (${row.state}, ${row.sinceMinutes} min)`).join(", ")}</Fact> : null}
      {found.steps.length ? (
        <ul className="grid list-disc gap-1 pl-4 text-muted-foreground">
          {found.steps.map((step) => (
            <li key={step}>{step}</li>
          ))}
        </ul>
      ) : null}
    </section>
  );
}

// ── Lists ────────────────────────────────────────────────────────────────────────────────────────

function IncidentsView({ area, onOpen }: { area?: Area; onOpen: (id: Id<"incidents">) => void }) {
  const [state, setState] = useState<"" | State>("");
  const [resolved, setResolved] = useState(false);
  const [search, setSearch] = useState("");
  const rows = useQuery(api.operations.list, { ...(area ? { area } : {}), ...(state && !resolved ? { state } : {}), resolved });
  const now = useNow();
  const shown = (rows ?? []).filter((row) => !search.trim() || `${row.title} ${row.company?.name ?? ""} ${row.label}`.toLowerCase().includes(search.trim().toLowerCase()));
  return (
    <Panel flush>
      <div className="flex flex-wrap items-end gap-3 border-b border-border px-4 py-3 sm:px-5">
        <Field label="Search" className="w-56">
          <TextInput value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Company or incident" type="search" />
        </Field>
        <Field label="State" className="w-52">
          <Select value={state} onValueChange={(next) => setState((next ?? "") as typeof state)} options={[{ value: "needs_staff", label: "Needs staff action" }, { value: "recovering", label: "Recovering automatically" }, { value: "investigating", label: "Investigating" }, { value: "waiting_owner", label: "Waiting for the owner" }, { value: "waiting_provider", label: "Waiting for the provider" }]} emptyLabel="Every open state" placeholder="Every open state" disabled={resolved} />
        </Field>
        <label className="flex min-h-10 items-center gap-2 text-sm text-strong">
          <Checkbox checked={resolved} onCheckedChange={(checked) => setResolved(checked)} />
          Resolved in the last 30 days
        </label>
      </div>
      {rows === undefined ? <Loading /> : shown.length ? <IncidentTable rows={shown} now={now} onOpen={onOpen} /> : <Empty words={resolved ? "Nothing resolved here in the last 30 days." : "No open incidents here."} />}
    </Panel>
  );
}

export function IncidentTable({ rows, now, onOpen, compact = false }: { rows: Row[]; now: number; onOpen: (id: Id<"incidents">) => void; compact?: boolean }) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-left text-sm">
        <thead className="text-xs text-muted-foreground">
          <tr className="border-b border-border">
            <th scope="col" className="px-4 py-2 font-medium sm:px-5">Incident</th>
            {compact ? null : <th scope="col" className="hidden px-3 py-2 font-medium md:table-cell">Company</th>}
            <th scope="col" className="px-3 py-2 font-medium">State</th>
            {compact ? null : <th scope="col" className="hidden px-3 py-2 font-medium lg:table-cell">Next</th>}
            <th scope="col" className="hidden px-3 py-2 text-right font-medium sm:table-cell sm:pr-5">{rows[0]?.resolvedAt ? "Resolved" : "Last seen"}</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-border">
          {rows.map((row) => (
            <tr key={row.id} className="hover:bg-muted/40">
              <td className="max-w-md px-4 py-2.5 sm:px-5">
                <button type="button" onClick={() => onOpen(row.id)} className="group grid gap-0.5 text-left focus-visible:outline-2 focus-visible:outline-brand-500">
                  <span className="flex items-start gap-2">
                    <Badge variant={SEVERITY_BADGE[row.severity].variant} size="sm" className="mt-0.5 shrink-0">{SEVERITY_BADGE[row.severity].label}</Badge>
                    <span className="font-medium text-strong group-hover:underline">{row.title}</span>
                  </span>
                  <span className="line-clamp-1 text-xs text-muted-foreground">
                    {row.company ? <span className={compact ? "" : "md:hidden"}>{row.company.name} · </span> : null}
                    {row.impact}
                  </span>
                </button>
              </td>
              {compact ? null : <td className="hidden px-3 py-2.5 text-strong md:table-cell">{row.company?.name ?? <span className="text-muted-foreground">Platform</span>}</td>}
              <td className="px-3 py-2.5">
                <Badge variant={STATE_BADGE[row.state]} size="sm">{row.stateWords}</Badge>
              </td>
              {compact ? null : <td className="hidden px-3 py-2.5 text-xs text-muted-foreground lg:table-cell">{row.nextActor}</td>}
              <td className="hidden px-3 py-2.5 text-right text-xs whitespace-nowrap text-muted-foreground sm:table-cell sm:pr-5">{ago(row.resolvedAt ?? row.lastSeenAt, now)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

// ── Activity ─────────────────────────────────────────────────────────────────────────────────────

const SUPPORT_KIND: Record<string, string> = { started: "Opened", manage: "Mode", extended: "Extended", revealed: "Revealed content", change: "Changed", ended: "Ended" };

function ActivityView({ onOpen }: { onOpen: (id: Id<"incidents">) => void }) {
  const events = useQuery(api.support.activity, {});
  const resolved = useQuery(api.operations.list, { resolved: true });
  const now = useNow();
  return (
    <div className="grid gap-5 xl:grid-cols-2 [&>*]:min-w-0">
      <Panel title="Staff in company workspaces" flush>
        {events === undefined ? (
          <Loading />
        ) : events.length ? (
          <ol className="divide-y divide-border">
            {events.map((event) => (
              <li key={event.id} className="grid gap-0.5 px-4 py-2.5 text-sm sm:px-5">
                <span className="flex flex-wrap items-center gap-2">
                  <Badge variant={event.kind === "change" || event.kind === "revealed" ? "warning" : "outline"} size="sm">{SUPPORT_KIND[event.kind] ?? event.kind}</Badge>
                  <span className="font-medium text-strong">{event.staff}</span>
                  <span className="text-muted-foreground">in {event.company.name}</span>
                  <span className="ml-auto text-xs text-muted-foreground">{time(event.at)}</span>
                </span>
                <span className="text-muted-foreground">{event.summary}</span>
              </li>
            ))}
          </ol>
        ) : (
          <Empty words="No support sessions yet." />
        )}
      </Panel>
      <Panel title="Resolved incidents" flush>
        {resolved === undefined ? <Loading /> : resolved.length ? <IncidentTable rows={resolved.slice(0, 50)} now={now} onOpen={onOpen} compact /> : <Empty words="Nothing resolved in the last 30 days." />}
      </Panel>
    </div>
  );
}

// ── One incident ─────────────────────────────────────────────────────────────────────────────────

export function IncidentPanel({ id, onClose }: { id: Id<"incidents"> | null; onClose: () => void }) {
  return (
    <Sheet open={id !== null} onOpenChange={(next) => (next ? undefined : onClose())}>
      <SheetPopup side="right" className="max-w-xl bg-card">
        {id ? <IncidentDetail id={id} /> : null}
      </SheetPopup>
    </Sheet>
  );
}

function IncidentDetail({ id }: { id: Id<"incidents"> }) {
  const incident = useQuery(api.operations.incident, { id });
  const me = useQuery(api.staff.me, {});
  const staffList = useQuery(api.staff.list, {});
  const assign = useMutation(api.operations.assign);
  const recheck = useMutation(api.operations.recheck);
  const { busy, error, run } = useRun();
  const [result, setResult] = useState<string | null>(null);
  const [dialog, setDialog] = useState<null | "note" | "resolve" | "open">(null);
  if (incident === undefined) {
    return (
      <SheetPanel>
        <Loading />
      </SheetPanel>
    );
  }
  const myId = staffList?.find((row) => row.email === me?.email)?.id;
  const open = incident.resolvedAt === null;
  return (
    <>
      <SheetHeader>
        <div className="flex flex-wrap items-center gap-2">
          <Badge variant={SEVERITY_BADGE[incident.severity].variant}>{SEVERITY_BADGE[incident.severity].label}</Badge>
          <Badge variant={incident.quiet ? "outline" : STATE_BADGE[incident.state]}>{incident.stateWords}</Badge>
          <Badge variant="outline">{incident.phaseWords}{incident.reopens > 1 ? ` ×${incident.reopens}` : ""}</Badge>
          <span className="text-xs text-muted-foreground">{incident.label} · {incident.reference}</span>
        </div>
        <SheetTitle className="mt-2">{incident.title}</SheetTitle>
        <SheetDescription>{incident.company ? incident.company.name : "Platform"}{incident.provider ? ` · ${incident.provider}` : ""}</SheetDescription>
      </SheetHeader>
      <SheetPanel className="grid gap-5 text-sm">
        <section className="grid gap-3 rounded-xl border border-border bg-muted/40 p-3.5">
          <Fact label="What it blocks">{incident.impact}</Fact>
          <Fact label="Next">{incident.nextAction}</Fact>
          <Fact label="Who acts next">{incident.nextActor}</Fact>
          <Fact label="Reach">
            {incident.scopeWords}
            {incident.affectedCompanies !== null && incident.scope === "widespread" ? ` · ${incident.affectedCompanies} affected` : ""}
          </Fact>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <Fact label="Times seen">{incident.occurrences}</Fact>
            <Fact label="Retries seen">{incident.recoveryAttempts}</Fact>
            <Fact label="First seen">{time(incident.firstSeenAt)}</Fact>
            <Fact label="Last checked">{time(incident.lastCheckedAt)}</Fact>
          </div>
          {incident.assignedName ? <Fact label="Assigned to">{incident.assignedName}</Fact> : null}
          {incident.release ? <Fact label="Release when it opened">{incident.release}</Fact> : null}
          <Fact label="Told">{incident.told.length ? incident.told.join(" · ") : "Nobody yet"}</Fact>
          {!open ? (
            <Fact label={incident.quiet ? "No further reports" : "Resolved"}>
              {time(incident.resolvedAt!)} by {incident.resolvedBy}. {incident.evidence}
            </Fact>
          ) : null}
        </section>

        {open ? (
          <div className="flex flex-wrap gap-2">
            {incident.company ? (
              <Button size="sm" variant="primary" onClick={() => setDialog("open")}>
                <ExternalLink aria-hidden className="size-4" />
                Open company workspace
              </Button>
            ) : null}
            <Button size="sm" variant="outline" loading={busy} onClick={() => void run(async () => setResult((await recheck({ id })).words))}>
              <RefreshCw aria-hidden className="size-4" />
              Check again now
            </Button>
            {myId && incident.assignedTo !== myId ? (
              <Button size="sm" variant="outline" loading={busy} onClick={() => void run(() => assign({ id, staffId: myId }))}>
                Take it
              </Button>
            ) : incident.assignedTo ? (
              <Button size="sm" variant="ghost" loading={busy} onClick={() => void run(() => assign({ id, staffId: null }))}>
                Unassign
              </Button>
            ) : null}
            <Button size="sm" variant="ghost" onClick={() => setDialog("note")}>
              Add note
            </Button>
            <Button size="sm" variant="ghost" onClick={() => setDialog("resolve")}>
              Resolve
            </Button>
          </div>
        ) : null}
        {result ? (
          <p role="status" className="text-sm text-muted-foreground">
            {result}
          </p>
        ) : null}
        <FormError message={error} />
        {incident.company && SETUP_KINDS.has(incident.kind) && me?.capabilities.includes("workspace.view") ? <SetupDiagnosis companyId={incident.company.id} /> : null}

        {incident.parent ? (
          <Fact label="Part of">
            {incident.parent.title} ({incident.parent.stateWords})
          </Fact>
        ) : null}
        {incident.children.length ? (
          <section>
            <h3 className="text-xs font-semibold text-muted-foreground uppercase">Companies affected</h3>
            <ul className="mt-2 divide-y divide-border rounded-xl border border-border">
              {incident.children.map((child) => (
                <li key={child.id} className="flex items-center justify-between gap-2 px-3 py-2">
                  <span className="text-strong">{child.company?.name}</span>
                  <Badge variant={STATE_BADGE[child.state]} size="sm">{child.stateWords}</Badge>
                </li>
              ))}
            </ul>
          </section>
        ) : null}

        <section>
          <h3 className="text-xs font-semibold text-muted-foreground uppercase">History</h3>
          <ol className="mt-2 grid gap-2">
            {incident.updates.map((update) => (
              <li key={update.id} className="grid grid-cols-[auto_1fr] gap-x-3">
                <Clock aria-hidden className="mt-0.5 size-3.5 text-muted-foreground" />
                <div>
                  <p className="text-strong">{update.words}</p>
                  <p className="text-xs text-muted-foreground">
                    {update.by} · {time(update.at)}
                  </p>
                </div>
              </li>
            ))}
          </ol>
        </section>

        <details className="rounded-xl border border-border">
          <summary className="cursor-pointer px-3 py-2 text-xs font-semibold text-muted-foreground uppercase">Diagnostics</summary>
          <div className="grid gap-2 border-t border-border px-3 py-2.5 font-mono text-xs break-all text-strong">
            <p>check {incident.check} · key {incident.key}</p>
            {incident.diagnostics ? <p>{incident.diagnostics}</p> : null}
            {incident.related.map((ref) => (
              <p key={`${ref.table}:${ref.id}`}>
                {ref.table} {ref.id}
              </p>
            ))}
          </div>
        </details>
      </SheetPanel>
      <Modal open={dialog === "note"} onClose={() => setDialog(null)} title="Add a note" description="What you found or did. Never a secret or a customer's message.">
        <NoteForm id={id} onDone={() => setDialog(null)} />
      </Modal>
      <Modal open={dialog === "resolve"} onClose={() => setDialog(null)} title="Resolve this incident" description={incident.closeByHand ? "Its record stays failed, so it closes with your reason once the work is handled." : "It resolves only if its records no longer show the problem. If they still do, this is refused and it stays open."}>
        <ResolveForm id={id} onDone={() => setDialog(null)} />
      </Modal>
      {incident.company ? <OpenWorkspaceDialog open={dialog === "open"} onClose={() => setDialog(null)} company={incident.company} incident={{ id, title: incident.title }} /> : null}
    </>
  );
}

function Fact({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div>
      <p className="text-xs text-muted-foreground">{label}</p>
      <div className="text-strong">{children}</div>
    </div>
  );
}

function NoteForm({ id, onDone }: { id: Id<"incidents">; onDone: () => void }) {
  const addNote = useMutation(api.operations.addNote);
  const [words, setWords] = useState("");
  const { busy, error, run } = useRun();
  return (
    <form className="grid gap-3" onSubmit={(event) => (event.preventDefault(), void run(async () => (await addNote({ id, words }), onDone())))}>
      <Field label="Note">
        <TextArea value={words} onChange={(event) => setWords(event.target.value)} maxLength={1000} autoFocus />
      </Field>
      <FormError message={error} />
      <Button type="submit" variant="primary" size="sm" loading={busy} disabled={!words.trim()}>
        Add note
      </Button>
    </form>
  );
}

function ResolveForm({ id, onDone }: { id: Id<"incidents">; onDone: () => void }) {
  const resolve = useMutation(api.operations.resolve);
  const [reason, setReason] = useState("");
  const { busy, error, run } = useRun();
  return (
    <form className="grid gap-3" onSubmit={(event) => (event.preventDefault(), void run(async () => (await resolve({ id, reason }), onDone())))}>
      <Field label="What was done" hint="The evidence it is handled. The next person reads this.">
        <TextArea value={reason} onChange={(event) => setReason(event.target.value)} maxLength={1000} autoFocus />
      </Field>
      <FormError message={error} />
      <Button type="submit" variant="primary" size="sm" loading={busy} disabled={reason.trim().length < 10}>
        Resolve
      </Button>
    </form>
  );
}

// ── Opening a company's workspace ────────────────────────────────────────────────────────────────

/**
 * Starts an Admin Support Session in View mode and opens it in a new tab. The tab keeps its own company;
 * this tab stays in the staff console.
 */
type SupportRequestLink = { id: Id<"supportRequests">; reference: string; subject: string };

export function OpenWorkspaceDialog({ open, onClose, company, incident, request }: { open: boolean; onClose: () => void; company: { id: Id<"companies">; name: string }; incident?: { id: Id<"incidents">; title: string }; request?: SupportRequestLink }) {
  return (
    <Modal open={open} onClose={onClose} title="Open company workspace" description={`${company.name}. Opens in a new tab, in View mode, for one hour.`}>
      <OpenWorkspaceForm company={company} incident={incident} request={request} onDone={onClose} />
    </Modal>
  );
}

function OpenWorkspaceForm({ company, incident, request, onDone }: { company: { id: Id<"companies">; name: string }; incident?: { id: Id<"incidents">; title: string }; request?: SupportRequestLink; onDone: () => void }) {
  const access = useQuery(api.support.capabilities, {});
  const startSession = useMutation(api.support.start);
  const [reason, setReason] = useState(request ? `Support request ${request.reference}: ${request.subject}`.slice(0, 500) : incident ? `Incident: ${incident.title}` : "");
  const [ticket, setTicket] = useState("");
  const [previewRole, setPreviewRole] = useState<"owner" | "manager" | "office">("owner");
  const { busy, error, run } = useRun();
  if (access === undefined) return <Loading />;
  if (!access.enabled) return <p className="text-sm text-muted-foreground">Support sessions are turned off on this deployment. They are turned on (SUPPORT_ACCESS=on) once the privacy notice describes them.</p>;
  if (!access.capabilities.includes("workspace.view")) return <p className="text-sm text-muted-foreground">Your staff role does not include opening company workspaces. A staff admin can change that.</p>;
  return (
    <div className="grid gap-4">
      <dl className="grid gap-2 rounded-xl border border-border bg-muted/40 p-3 text-sm">
        <div className="flex justify-between gap-3">
          <dt className="text-muted-foreground">Company</dt>
          <dd className="font-medium text-strong">{company.name}</dd>
        </div>
        <div className="flex justify-between gap-3">
          <dt className="text-muted-foreground">Access</dt>
          <dd className="text-right text-strong">View only. Manage is a separate step from the banner, with a reason, and needs the owner&rsquo;s permission or an open incident.</dd>
        </div>
        <div className="flex justify-between gap-3">
          <dt className="text-muted-foreground">Duration</dt>
          <dd className="text-strong">1 hour, extendable</dd>
        </div>
        {incident ? (
          <div className="flex justify-between gap-3">
            <dt className="text-muted-foreground">Incident</dt>
            <dd className="text-right text-strong">{incident.title}</dd>
          </div>
        ) : null}
        {request ? (
          <div className="flex justify-between gap-3">
            <dt className="text-muted-foreground">Support request</dt>
            <dd className="text-right font-mono text-strong">{request.reference}</dd>
          </div>
        ) : null}
      </dl>
      <Field label="Reason for access" hint="The company sees this in its Support access history.">
        <TextArea value={reason} onChange={(event) => setReason(event.target.value)} maxLength={500} />
      </Field>
      <div className="grid gap-3 sm:grid-cols-2">
        {request ? null : (
          <Field label="Support ticket (optional)">
            <TextInput value={ticket} onChange={(event) => setTicket(event.target.value)} maxLength={100} />
          </Field>
        )}
        <Field label="See the workspace as">
          <Select value={previewRole} onValueChange={(next) => setPreviewRole((next ?? "") as typeof previewRole)} options={[{ value: "owner", label: "Owner" }, { value: "manager", label: "Manager" }, { value: "office", label: "Office" }]} />
        </Field>
      </div>
      <p className="flex items-start gap-2 text-xs text-muted-foreground">
        <ShieldCheck aria-hidden className="mt-0.5 size-3.5 shrink-0" />
        Customer message content stays hidden. Passwords, payment details and connection keys are never shown.
      </p>
      <FormError message={error} />
      {reason.trim().length >= 10 ? (
        <SecondFactor
          label="Open workspace"
          busy={busy}
          onVerified={() =>
            void run(async () => {
              await openInNewTab(async () => `/app?support=${await startSession({ companyId: company.id, reason: reason.trim(), ticket: ticket.trim() || undefined, incidentId: incident?.id, requestId: request?.id, previewRole })}`);
              onDone();
            })
          }
        />
      ) : (
        <p className="text-xs text-muted-foreground">Give a reason to continue.</p>
      )}
    </div>
  );
}

// ── Small pieces ─────────────────────────────────────────────────────────────────────────────────

function Loading() {
  return (
    <div className="grid gap-2 p-4" aria-busy="true" aria-label="Loading">
      <Skeleton className="h-6 w-1/3" />
      <Skeleton className="h-16 w-full" />
    </div>
  );
}

function Empty({ words }: { words: string }) {
  return (
    <p className="flex items-center gap-2 px-4 py-6 text-sm text-muted-foreground sm:px-5">
      <Activity aria-hidden className="size-4" />
      {words}
    </p>
  );
}
