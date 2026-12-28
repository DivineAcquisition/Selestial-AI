"use client";

/**
 * Settings › Jobber: everything about the Jobber connection in one place (docs/integrations/jobber/phase-3.md).
 *
 * Before syncing, the guided setup. Once syncing: where it stands (the seven states owners see, with counts
 * and progress only from real records), what agents noticed, the records themselves, anything waiting for a
 * person, and the settings, including disconnecting with the keep-or-remove choice.
 */
import { useMutation, useQuery } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import Link from "next/link";
import { useEffect, useState } from "react";

import { useCompany } from "@/components/app/company";
import { messageOf } from "@/components/app/form";
import { IntegrationMark } from "@/components/app/integration-mark";
import { Modal } from "@/components/app/modal";
import { CalendarIcon, Check, ExternalLink, Loader2, RefreshCw, TriangleAlert, Unplug } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { trayGroup, trayOn } from "@/components/ui/selection/tokens";
import { cn } from "@/lib/utils";

import { api } from "../../../../convex/_generated/api";
import { ActionsPanel } from "./actions";
import { FindingsPanel } from "./findings";
import { RecordsPanel, ReviewPanel } from "./records";
import { AGENT_CHOICES, KIND_CHOICES, SetupFlow, type JobberAgent, type Kind } from "./setup-flow";

export type JobberStatus = FunctionReturnType<typeof api.jobberSync.status>;

const RETURN_WORDS: Record<string, string> = {
  connected: "Jobber is connected. A few choices and you're done.",
  declined: "Jobber wasn't connected: access was declined in Jobber.",
  expired: "That Jobber sign-in took too long or was already used. Try again.",
  failed: "Jobber couldn't be connected. Try again in a moment.",
  elsewhere: "That Jobber account is already connected to another Selestial company, so it wasn't connected here.",
  not_invited: "Live Jobber sync is open to a small number of businesses for now, so Jobber wasn't connected. A Jobber export works in Setup.",
  different_account: "That's a different Jobber account from the one your records came from. Disconnect first, choosing what happens to those records, then connect the other account.",
};

/** The states owners see, in words and a dot. Color is never the only sign. */
const HEALTH: Record<JobberStatus["health"], { word: string; dot: string; lead: string }> = {
  not_connected: { word: "Not connected", dot: "bg-muted-foreground/50", lead: "Connect Jobber to get started." },
  importing: { word: "Importing your records", dot: "bg-brand-500 live-pulse", lead: "Bringing your Jobber records in. You can leave this page." },
  connected: { word: "Connected", dot: "bg-success", lead: "Changes in Jobber come over within minutes." },
  partially_synced: { word: "Partly synced", dot: "bg-warning", lead: "Most records came over. Some couldn't be read; the reason is below." },
  needs_attention: { word: "Needs your attention", dot: "bg-warning live-pulse", lead: "Something is waiting for you before everything is in sync." },
  reconnect_required: { word: "Reconnect required", dot: "bg-destructive live-pulse", lead: "Jobber ended Selestial's access. Reconnect to keep your records current." },
  disconnected: { word: "Disconnected", dot: "bg-muted-foreground/50", lead: "Jobber isn't connected. Records you kept are a snapshot and no longer change." },
};

const KIND_WORDS: Record<string, string> = { user: "Team members", client: "Clients", property: "Properties", request: "Requests", quote: "Quotes", job: "Jobs", visit: "Visits", invoice: "Invoices" };

const TABS = [
  { id: "findings", label: "What agents noticed" },
  { id: "actions", label: "Actions" },
  { id: "records", label: "Records" },
  { id: "review", label: "Waiting for you" },
  { id: "settings", label: "Settings" },
] as const;
type Tab = (typeof TABS)[number]["id"];

function ago(at: number) {
  const minutes = Math.round((Date.now() - at) / 60_000);
  if (minutes < 1) return "just now";
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.round(minutes / 60);
  return hours < 48 ? `${hours} h ago` : `${Math.round(hours / 24)} days ago`;
}

export function JobberWorkspace() {
  const { companyId } = useCompany();
  const status = useQuery(api.jobberSync.status, { companyId });
  const [returned] = useState<string | null>(() => {
    if (typeof window === "undefined") return null;
    const params = new URLSearchParams(window.location.search);
    return params.get("connector") === "jobber" ? (RETURN_WORDS[params.get("result") ?? ""] ?? RETURN_WORDS.failed) : null;
  });
  const [tab, setTab] = useState<Tab>(() => {
    if (typeof window === "undefined") return "findings";
    const wanted = new URLSearchParams(window.location.search).get("tab");
    return TABS.some((t) => t.id === wanted) ? (wanted as Tab) : "findings";
  });
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    if (params.get("connector") !== "jobber") return;
    params.delete("connector");
    params.delete("result");
    window.history.replaceState(null, "", `${window.location.pathname}${params.size ? `?${params}` : ""}`);
  }, []);

  if (!status) return <Skeleton className="h-96 rounded-2xl" />;
  const settingUp = !status.syncing && status.health !== "disconnected" && status.health !== "needs_attention" && status.health !== "reconnect_required";

  return (
    <div className="grid gap-5">
      {returned ? (
        <p role="status" className="rounded-xl border border-brand-500/20 bg-brand-soft/60 px-3.5 py-2.5 text-sm text-strong">
          {returned}
        </p>
      ) : null}
      {settingUp ? (
        <SetupFlow status={status} />
      ) : (
        <>
          <Overview status={status} />
          <div>
            <div role="tablist" aria-label="Jobber" className={cn(trayGroup, "mb-4")}>
              {TABS.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  role="tab"
                  aria-selected={tab === item.id}
                  onClick={() => setTab(item.id)}
                  className={cn("rounded-[var(--tray-item-radius,calc(var(--radius)*0.8))] px-3 py-1.5 text-sm font-medium transition-colors focus-visible:outline-2 focus-visible:outline-brand-500", tab === item.id ? trayOn : "text-muted-foreground hover:text-strong")}
                >
                  {item.label}
                  {item.id === "review" && status.toReview > 0 ? <span className="ml-1.5 rounded-full bg-brand-500 px-1.5 text-2xs font-semibold text-white">{status.toReview}</span> : null}
                </button>
              ))}
            </div>
            {tab === "findings" ? <FindingsPanel /> : tab === "actions" ? <ActionsPanel /> : tab === "records" ? <RecordsPanel /> : tab === "review" ? <ReviewPanel /> : <SettingsPanel status={status} />}
          </div>
        </>
      )}
    </div>
  );
}

function Overview({ status }: { status: JobberStatus }) {
  const { companyId } = useCompany();
  const connect = useMutation(api.connectors.startJobber);
  const start = useMutation(api.jobberSync.start);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const health = HEALTH[status.health];
  const counts = status.counts ? Object.entries(status.counts).filter(([, n]) => n > 0) : [];

  async function act(run: () => Promise<unknown>) {
    setBusy(true);
    setError(null);
    try {
      await run();
    } catch (caught) {
      setError(messageOf(caught));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="relative overflow-hidden rounded-2xl border border-border bg-[radial-gradient(110%_130%_at_0%_0%,var(--brand-soft),transparent_50%),var(--card)] p-5 sm:p-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="flex items-center gap-3">
          <IntegrationMark id="jobber" size="md" />
          <div>
            <p className="flex items-center gap-2 text-sm font-medium text-strong">
              <span className={cn("size-2 rounded-full", health.dot)} aria-hidden />
              {health.word}
            </p>
            <h2 className="font-heading text-xl tracking-tight text-strong">{status.account ?? "Jobber"}</h2>
            <p className="text-sm text-muted-foreground">{health.lead}</p>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {status.lastSyncAt ? <span className="text-xs text-muted-foreground">Last full check {ago(status.lastSyncAt)}</span> : null}
          {status.canManage && (status.health === "reconnect_required" || (status.health === "disconnected" && status.available && status.invited)) ? (
            <Button
              variant="primary"
              size="sm"
              loading={busy}
              onClick={() =>
                void act(async () => {
                  const { url } = await connect({ companyId, returnTo: window.location.origin, page: "jobber" });
                  window.location.assign(url);
                })
              }
            >
              <ExternalLink className="size-3.5" aria-hidden />
              {status.health === "disconnected" ? "Connect Jobber" : "Reconnect Jobber"}
            </Button>
          ) : null}
          {status.canManage && status.connected && status.syncing && (status.health === "partially_synced" || (status.health === "needs_attention" && status.problem)) ? (
            <Button variant="outline" size="sm" loading={busy} onClick={() => void act(() => start({ companyId }))}>
              <RefreshCw className="size-3.5" aria-hidden />
              Try again
            </Button>
          ) : null}
        </div>
      </div>

      {status.problem && status.health !== "connected" ? (
        <p className="mt-4 flex items-start gap-2 rounded-xl border border-warning/40 bg-warning/8 p-3 text-sm text-strong">
          <TriangleAlert className="mt-0.5 size-4 shrink-0 text-warning-foreground" aria-hidden />
          {status.problem}
        </p>
      ) : null}

      {status.progress ? (
        <ul className="mt-5 grid gap-2 sm:grid-cols-2 lg:grid-cols-4" aria-label="Import progress">
          {status.progress.map((step) => (
            <li key={step.kind} className="flex items-center gap-2.5 rounded-xl border border-border bg-card/80 px-3 py-2.5 text-sm">
              {step.problem ? <TriangleAlert className="size-4 text-warning-foreground" aria-hidden /> : step.done ? <Check className="size-4 text-success" aria-hidden /> : <Loader2 className="size-4 animate-spin text-brand-500 dark:text-brand-300" aria-hidden />}
              <span className="min-w-0 flex-1 truncate text-strong">{KIND_WORDS[step.kind]}</span>
              <span className="tabular-nums text-xs text-muted-foreground">{step.fetched.toLocaleString()}</span>
            </li>
          ))}
        </ul>
      ) : counts.length ? (
        <dl className="mt-5 grid grid-cols-2 gap-2 sm:grid-cols-4">
          {counts.map(([kind, n]) => (
            <div key={kind} className="rounded-xl border border-border bg-card/80 px-3 py-2.5">
              <dt className="text-xs text-muted-foreground">{KIND_WORDS[kind] ?? kind}</dt>
              <dd className="font-heading text-lg tabular-nums text-strong">{n.toLocaleString()}</dd>
            </div>
          ))}
        </dl>
      ) : null}

      {status.syncing && status.connected ? (
        <p className="mt-4 flex items-center gap-1.5 text-xs text-muted-foreground">
          <CalendarIcon className="size-3.5 shrink-0" aria-hidden />
          <span>
            Jobber visits show in the{" "}
            <Link href="/app/calendar" className="font-medium text-brand-500 dark:text-brand-300 underline-offset-4 hover:underline">
              Calendar
            </Link>
            . Jobber still owns them: change them there.
          </span>
        </p>
      ) : null}
      {error ? (
        <p role="alert" className="mt-3 text-sm text-destructive-foreground">
          {error}
        </p>
      ) : null}
    </section>
  );
}

function SettingsPanel({ status }: { status: JobberStatus }) {
  const { companyId } = useCompany();
  const update = useMutation(api.jobberSync.updateSetup);
  const disconnectSync = useMutation(api.jobberSync.disconnect);
  const disconnectPlain = useMutation(api.connectors.disconnect);
  const choose = useMutation(api.jobberSync.chooseRecords);
  const current = { kinds: (status.setup?.kinds ?? KIND_CHOICES.map((k) => k.id)) as Kind[], agents: (status.setup?.agents ?? AGENT_CHOICES.map((a) => a.id)) as JobberAgent[] };
  const [kinds, setKinds] = useState<Kind[]>(current.kinds);
  const [agents, setAgents] = useState<JobberAgent[]>(current.agents);
  const [leaving, setLeaving] = useState(false);
  const [records, setRecords] = useState<"keep" | "remove">("keep");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const pending = status.recordChoice === "pending";
  const changed = kinds.join() !== current.kinds.join() || agents.join() !== current.agents.join();

  async function act(run: () => Promise<unknown>, after?: () => void) {
    setBusy(true);
    setError(null);
    try {
      await run();
      after?.();
    } catch (caught) {
      setError(messageOf(caught));
    } finally {
      setBusy(false);
    }
  }

  const row = "flex items-start gap-3 rounded-xl border p-3 text-left text-sm transition-colors disabled:cursor-not-allowed";
  return (
    <div className="grid gap-4">
      {pending ? (
        <section className="rounded-2xl border border-warning/40 bg-warning/8 p-5">
          <h3 className="font-heading text-base text-strong">Jobber was disconnected in Jobber</h3>
          <p className="mt-1 text-sm text-muted-foreground">Selestial stopped syncing. Choose what happens to the records that came over.</p>
          <RecordChoice value={records} onChange={setRecords} />
          <Button variant="primary" size="sm" className="mt-3" loading={busy} disabled={!status.canManage} onClick={() => void act(() => choose({ companyId, records }))}>
            Confirm
          </Button>
        </section>
      ) : null}

      {status.connected && status.syncing ? (
        <section className="rounded-2xl border border-border bg-card p-5">
          <h3 className="font-heading text-base text-strong">What comes over, and who uses it</h3>
          <p className="mt-1 text-sm text-muted-foreground">Adding a record type brings its last 12 months in. Turning one off means disconnecting, so nothing goes stale without saying so.</p>
          <div className="mt-4 grid gap-2 sm:grid-cols-2">
            {KIND_CHOICES.map((item) => {
              const locked = current.kinds.includes(item.id);
              const on = kinds.includes(item.id);
              return (
                <button key={item.id} type="button" role="checkbox" aria-checked={on} disabled={!status.canManage || locked} onClick={() => setKinds((list) => (on ? list.filter((k) => k !== item.id) : [...list, item.id]))} className={cn(row, on ? "border-brand-500/40 bg-brand-soft/40" : "border-border hover:bg-muted/50")}>
                  <span className={cn("mt-0.5 grid size-4.5 shrink-0 place-items-center rounded border", on ? "border-brand-500 bg-brand-500 text-white" : "border-border")}>{on ? <Check className="size-3" aria-hidden /> : null}</span>
                  <span>
                    <span className="block font-medium text-strong">{item.label}</span>
                    {locked ? <span className="block text-xs text-muted-foreground">Syncing</span> : null}
                  </span>
                </button>
              );
            })}
          </div>
          <div className="mt-3 grid gap-2 sm:grid-cols-2">
            {AGENT_CHOICES.map((agent) => {
              const on = agents.includes(agent.id);
              return (
                <button key={agent.id} type="button" role="checkbox" aria-checked={on} disabled={!status.canManage} onClick={() => setAgents((list) => (on ? list.filter((a) => a !== agent.id) : [...list, agent.id]))} className={cn(row, on ? "border-brand-500/40 bg-brand-soft/40" : "border-border hover:bg-muted/50")}>
                  <span className={cn("mt-0.5 grid size-4.5 shrink-0 place-items-center rounded border", on ? "border-brand-500 bg-brand-500 text-white" : "border-border")}>{on ? <Check className="size-3" aria-hidden /> : null}</span>
                  <span>
                    <span className="block font-medium text-strong">{agent.name} uses Jobber</span>
                    <span className="block text-xs text-muted-foreground">{agent.uses}</span>
                  </span>
                </button>
              );
            })}
          </div>
          {status.canManage ? (
            <div className="mt-4 flex items-center gap-3">
              <Button variant="primary" size="sm" disabled={!changed} loading={busy} onClick={() => void act(() => update({ companyId, kinds, agents }), () => setSaved(true))}>
                Save
              </Button>
              {saved && !changed ? <span className="text-xs text-success-foreground">Saved</span> : null}
            </div>
          ) : null}
        </section>
      ) : null}

      {status.canManage && status.connected ? (
        <section className="rounded-2xl border border-border bg-card p-5">
          <h3 className="font-heading text-base text-strong">Disconnect Jobber</h3>
          <p className="mt-1 text-sm text-muted-foreground">Selestial stops at once and removes itself from your Jobber account. Nothing in Jobber is deleted.</p>
          <Button variant="destructive-outline" size="sm" className="mt-3" onClick={() => setLeaving(true)}>
            <Unplug className="size-3.5" aria-hidden />
            Disconnect
          </Button>
        </section>
      ) : null}

      {error ? (
        <p role="alert" className="text-sm text-destructive-foreground">
          {error}
        </p>
      ) : null}

      <Modal open={leaving} onClose={() => setLeaving(false)} title="Disconnect Jobber?" description="Syncing stops straight away. Anything queued is cancelled.">
        {status.syncing ? <RecordChoice value={records} onChange={setRecords} /> : null}
        <div className="mt-4 flex justify-end gap-2">
          <Button variant="ghost" size="sm" onClick={() => setLeaving(false)}>
            Cancel
          </Button>
          <Button variant="destructive" size="sm" loading={busy} onClick={() => void act(() => (status.syncing ? disconnectSync({ companyId, records }) : disconnectPlain({ companyId, system: "jobber" })), () => setLeaving(false))}>
            Disconnect
          </Button>
        </div>
      </Modal>
    </div>
  );
}

function RecordChoice({ value, onChange }: { value: "keep" | "remove"; onChange: (next: "keep" | "remove") => void }) {
  const options = [
    { id: "keep" as const, title: "Keep the records", body: "Clients stay in Selestial. Jobber's work stays as a snapshot that no longer changes." },
    { id: "remove" as const, title: "Remove the records", body: "Jobber's work is removed. Clients that came from Jobber are archived, unless you've booked work for them in Selestial." },
  ];
  return (
    <div role="radiogroup" aria-label="What happens to the records" className="mt-3 grid gap-2">
      {options.map((option) => (
        <button key={option.id} type="button" role="radio" aria-checked={value === option.id} onClick={() => onChange(option.id)} className={cn("flex items-start gap-3 rounded-xl border p-3 text-left text-sm", value === option.id ? "border-brand-500/50 bg-brand-soft/50" : "border-border hover:bg-muted/50")}>
          <span className={cn("mt-0.5 size-4 shrink-0 rounded-full border-2", value === option.id ? "border-brand-500 bg-[radial-gradient(circle,#6838ef_40%,transparent_45%)]" : "border-border")} aria-hidden />
          <span>
            <span className="block font-medium text-strong">{option.title}</span>
            <span className="block text-xs text-muted-foreground">{option.body}</span>
          </span>
        </button>
      ))}
    </div>
  );
}
