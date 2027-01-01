"use client";

import { ConnectArt } from "@/components/brand/illustrations";
import { useMutation, useQuery } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useEffect, useMemo, useState } from "react";

import { AgentAvatar } from "@/components/app/agent";
import { AskAbout } from "@/components/app/agentic";
import { useCompany } from "@/components/app/company";
import { IntegrationMark } from "@/components/app/integration-mark";
import { GoogleToolPanel, useConnectGoogle, type Feature } from "@/components/app/integrations/google-tool";
import { InboxesPanel } from "@/components/app/integrations/inboxes";
import { PageHeader, PageSection, Panel } from "@/components/app/shell";
import { Sheet, SheetHeader, SheetPanel, SheetPopup, SheetTitle } from "@/components/ui/sheet";
import { messageOf } from "@/components/app/form";
import { ArrowLeft, ArrowRight, CheckCircle2, ChevronRight, Lock, Plug, Search, Sparkles, X } from "@/components/icons";
import { IntegrationRecoveryCard } from "@/components/app/integration-recovery";
import { CAUSE_FIX, checkSearch, mapsKey, type SearchHealth } from "@/lib/app/address";
import { CATEGORIES, INTEGRATIONS, integrationsFor, type Integration } from "@/lib/app/integrations";
import { AGENTS, type AgentId } from "@/lib/app/navigation";
import { cn } from "@/lib/utils";

import { api } from "../../../../convex/_generated/api";
import { copiedLabel, useCopy } from "@/lib/app/clipboard";

const AGENT_LABEL = Object.fromEntries(AGENTS.map((agent) => [agent.id, agent.label])) as Record<AgentId, string>;

type Overview = FunctionReturnType<typeof api.integrations.overview>;
type Live = {
  state: "connected" | "in_progress" | "ready" | "not_set_up";
  detail: string | null;
  /** One health vocabulary over every integration (convex/lib/integrationHealth.ts). */
  health?: string;
  /** For one that needs the Owner: what keeps working and what waits. */
  notice?: { title: string; body: string; pauses: string } | null;
  /** How much is proven: signed in is not the same as working. */
  evidence?: { evidence: string; words: string };
};

/** A connected card whose last read failed, is overdue or never happened: the words beside its dot. Absent: it works. */
const UNPROVEN: Record<string, { dot: string; word: string } | undefined> = {
  degraded: { dot: "bg-warning", word: "Having trouble" },
  stale: { dot: "bg-warning", word: "Not checked lately" },
  untested: { dot: "bg-muted-foreground/50", word: "Connected, not used yet" },
};

function liveOf(integration: Integration, overview: Overview | undefined): Live | null {
  if (integration.status.kind !== "available" || !overview) return null;
  return (overview.live as Record<string, Live | undefined>)[integration.id] ?? null;
}

// One real request per page load, shared by every card that asks: a key existing is not the same as working.
let searchHealth: Promise<SearchHealth> | null = null;

/** Whether address search answers from this browser on this site. Undefined while it is checked. */
function useSearchHealth(enabled: boolean): SearchHealth | undefined {
  const [health, setHealth] = useState<SearchHealth>();
  useEffect(() => {
    if (!enabled || !mapsKey()) return;
    let live = true;
    searchHealth ??= checkSearch();
    void searchHealth.then((result) => {
      if (live) setHealth(result);
    });
    return () => {
      live = false;
    };
  }, [enabled]);
  return health;
}

/** Where an integration stands, as a dot and words, the same way an agent's state is shown. */
function Status({ integration, live, requested, explain = false }: { integration: Integration; live: Live | null; requested: boolean; /** Show the reason as text, not only on hover. */ explain?: boolean }) {
  const { status } = integration;
  const health = useSearchHealth(status.kind === "built_in");
  const look =
    status.kind === "available"
      ? live?.state === "connected" && live.evidence && UNPROVEN[live.evidence.evidence]
        ? { ...UNPROVEN[live.evidence.evidence]!, pulse: false, title: live.evidence.words }
        : live?.state === "connected"
        ? { dot: "bg-success", word: live.detail ? (live.detail.startsWith("Ready") ? live.detail : `Connected · ${live.detail}`) : "Connected", pulse: false, title: undefined }
        : live?.state === "in_progress"
          ? live.detail === "Needs reconnection"
            ? { dot: "bg-destructive", word: "Needs reconnection", pulse: true, title: "Access ended. Reconnect to accept new payments." }
            : live.detail === "Setup incomplete"
              ? { dot: "bg-warning", word: "Setup incomplete", pulse: false, title: "Choose a location for payments." }
              : live.detail === "Access removed"
                ? { dot: "bg-warning", word: "Access removed", pulse: false, title: "A spreadsheet Selestial was given was deleted, trashed or unshared. Choose it again, or remove it." }
              : live.detail === "Reconnect needed"
            ? { dot: "bg-destructive", word: "Needs attention", pulse: true, title: "Access ended. Reconnect to keep it working." }
            : live.detail?.toLowerCase().endsWith("choose what selestial may use")
              ? { dot: "bg-warning", word: "Setup needed", pulse: false, title: "Choose what Selestial may use." }
              : live.detail === "Needs attention"
                ? { dot: "bg-destructive", word: "Needs attention", pulse: false, title: "It stopped working as expected. Open it to see what to fix." }
                : { dot: "bg-warning", word: "Being set up", pulse: true, title: undefined }
          : live?.state === "not_set_up"
            ? live.detail === "Unavailable"
              ? { dot: "bg-muted-foreground/50", word: "Unavailable", pulse: false, title: "Selestial's team is finishing this setup. You can't connect it yet." }
              : { dot: "bg-warning", word: "Setup needed", pulse: false, title: "Selestial's team needs to finish setting this up for your account." }
            : { dot: "bg-muted-foreground/50", word: "Not connected", pulse: false, title: undefined }
      : status.kind === "built_in"
        ? !mapsKey()
          ? { dot: "bg-warning", word: "Setup needed", pulse: false, title: "Selestial's team needs to finish setting this up for your account." }
          : health === undefined
            ? { dot: "bg-muted-foreground/50", word: "Checking…", pulse: true, title: "Trying one address search from this browser." }
            : health.state === "working"
              ? { dot: "bg-success", word: "Built in · Working", pulse: false, title: "An address search from this browser just worked." }
              : { dot: "bg-destructive", word: "Not working", pulse: false, title: `Address search failed from this site. ${CAUSE_FIX[health.cause]}${health.reason ? ` (Google said: ${health.reason})` : ""} Addresses can still be typed in full.` }
        : requested
          ? { dot: "bg-brand-500/70", word: "Requested", pulse: false, title: "Your company asked for this. Selestial builds the most-requested first." }
          : { dot: "bg-muted-foreground/50", word: "Not built yet", pulse: false, title: undefined };
  return (
    <span className="grid gap-1">
      <span className="inline-flex min-w-0 items-center gap-1.5 text-xs font-medium text-muted-foreground" title={look.title}>
        <span className={cn("size-2 shrink-0 rounded-full", look.dot, look.pulse && "live-pulse")} aria-hidden />
        <span className="truncate">{look.word}</span>
      </span>
      {explain && look.title ? <span className="text-xs text-muted-foreground">{look.title}</span> : null}
    </span>
  );
}

const action = "inline-flex h-8 items-center justify-center gap-1.5 rounded-lg px-3 text-xs font-semibold focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-500 disabled:opacity-50";
const primary = cn(action, "ui-btn-primary bg-brand-500 text-white shadow-[var(--primary-shadow,0_1px_2px_rgba(33,26,53,0.12))]");
const secondary = cn(action, "border border-border bg-card text-strong hover:bg-muted");

/**
 * What a person can do from the card. Built: go to where it is set up. Planned: the Owner asks for it.
 * Built in: nothing to do. The server checks the Owner again, so the button only saves a trip.
 */
/** Google cards connect their own tool: Drive, Calendar, Business Profile, or Ads (Local Services leads come through Ads). */
const GOOGLE_FEATURE: Record<string, Feature | undefined> = { "google-drive": "drive", "google-calendar": "calendar", "google-business-profile": "business_profile", "google-ads": "ads", "google-local-services-ads": "ads" };
const CARD_OF_FEATURE: Record<string, string> = { drive: "google-drive", sheets: "google-sheets", calendar: "google-calendar", business_profile: "google-business-profile", ads: "google-ads", conversions: "google-ads" };

/** A Google card's button: Connect goes straight to Google for that tool; once connected, Manage opens it. */
function GoogleCardAction({ feature, live, owner, onOpen, name }: { feature: Feature; live: Live | null; owner: boolean; onOpen: () => void; name: string }) {
  const { busy, error, connect } = useConnectGoogle(feature);
  const fresh = live?.state === "ready";
  if (fresh && !owner) return <p className="text-xs text-muted-foreground">Not connected yet. Your Owner can connect it.</p>;
  return (
    <div className="grid min-w-0 grid-cols-1 gap-1.5">
      <div className="flex flex-wrap items-center gap-2">
        {fresh ? (
          <button type="button" disabled={busy} onClick={() => connect()} className={primary}>
            <Plug className="size-3.5" aria-hidden />
            {busy ? "Opening Google…" : `Connect ${name}`}
          </button>
        ) : (
          <button type="button" onClick={onOpen} className={live?.state === "in_progress" && owner ? primary : secondary}>
            {live?.state === "in_progress" && owner ? "Finish setup" : owner ? "Manage" : "View"}
            <ArrowRight className="size-3.5" aria-hidden />
          </button>
        )}
      </div>
      {error ? (
        <p role="alert" className="text-xs text-destructive-foreground">
          {error}
        </p>
      ) : null}
    </div>
  );
}

function CardAction({ integration, live, requested, onOpen }: { integration: Integration; live: Live | null; requested: { requestedAt: number } | null; onOpen: () => void }) {
  const { companyId, role } = useCompany();
  const ask = useMutation(api.integrations.request);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const owner = role === "owner";
  const { status } = integration;

  if (status.kind === "built_in") return <p className="text-xs text-muted-foreground">Nothing to connect. It works on every address field.</p>;

  if (status.kind === "available") {
    if (live?.state === "not_set_up") return <p className="text-xs text-muted-foreground">Selestial still has to switch this on for your account.</p>;
    const feature = GOOGLE_FEATURE[integration.id];
    if (feature) return <GoogleCardAction feature={feature} live={live} owner={owner} onOpen={onOpen} name={integration.name} />;
    // Gmail: connected inboxes are managed right here, with their purposes (convex/inboxes.ts).
    if (integration.id === "gmail") {
      const label = live?.state === "connected" || live?.state === "in_progress" ? (owner ? "Manage inboxes" : "View inboxes") : owner ? "Connect Gmail" : "View";
      return (
        <button type="button" onClick={onOpen} className={live?.state === "in_progress" && owner ? primary : live?.state === "ready" && owner ? primary : secondary}>
          {live?.state === "ready" && owner ? <Plug className="size-3.5" aria-hidden /> : null}
          {label}
          <ArrowRight className="size-3.5" aria-hidden />
        </button>
      );
    }
    const label = live?.state === "connected" ? "Manage" : live?.state === "in_progress" ? "See progress" : owner ? `Connect ${integration.name.replace(/^Business /, "")}` : "See setup";
    return (
      <div className="flex flex-wrap items-center gap-2">
        <Link href={status.href} className={live?.state === "ready" && owner ? primary : secondary}>
          {live?.state === "ready" && owner ? <Plug className="size-3.5" aria-hidden /> : null}
          {label}
          <ArrowRight className="size-3.5" aria-hidden />
        </Link>
        <span className="text-2xs text-muted-foreground">In {status.setUpWhere}</span>
      </div>
    );
  }

  // Meta is set up in Marketing, each part on its own. What is open there now, and what still waits for Meta, is said there.
  if (integration.id === "meta-lead-ads")
    return (
      <Link href="/app/agents/marketing/results?view=connections" className={secondary}>
        See what&apos;s ready in Marketing
        <ArrowRight className="size-3.5" aria-hidden />
      </Link>
    );

  if (requested) {
    return (
      <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
        <CheckCircle2 className="size-3.5 text-success" aria-hidden />
        Requested {new Date(requested.requestedAt).toLocaleDateString(undefined, { month: "short", day: "numeric" })}. Selestial builds the most-requested first.
      </p>
    );
  }
  if (!owner) return <p className="text-xs text-muted-foreground">Your Owner can ask Selestial for it.</p>;
  return (
    <div className="grid min-w-0 grid-cols-1 gap-1.5">
      <button
        type="button"
        disabled={busy}
        onClick={() => {
          setBusy(true);
          setError(null);
          ask({ companyId, integrationId: integration.id })
            .catch((caught: unknown) => setError(messageOf(caught)))
            .finally(() => setBusy(false));
        }}
        className={cn(secondary, "w-fit")}
      >
        <Sparkles className="size-3.5 text-brand-300" aria-hidden />
        {busy ? "Requesting…" : "Request"}
      </button>
      {error ? (
        <p role="alert" className="text-xs text-destructive-foreground">
          {error}
        </p>
      ) : null}
    </div>
  );
}

/** What the tool lets an agent do, written like the commands an agent is given. */
function Abilities({ can }: { can: string[] }) {
  return (
    <ul className="flex flex-wrap gap-1.5" aria-label="What agents can do with it">
      {can.map((ability) => (
        <li key={ability} className="rounded-md border border-border bg-muted/60 px-2 py-0.5 text-xs leading-snug text-muted-foreground">
          {ability}
        </li>
      ))}
    </ul>
  );
}

function UsedBy({ agents, highlight }: { agents: AgentId[]; highlight: AgentId | null }) {
  if (agents.length === 0) return <p className="text-xs text-muted-foreground">Works in the background. No agent needed.</p>;
  const names = agents.map((agent) => AGENT_LABEL[agent]).join(", ");
  return (
    <div className="flex items-center gap-2">
      <span className="flex shrink-0 -space-x-1.5" aria-hidden>
        {agents.map((agent) => (
          <span key={agent} className={cn("rounded-full ring-2 ring-card", highlight === agent && "z-10 ring-brand-500")}>
            <AgentAvatar agent={agent} size="xs" />
          </span>
        ))}
      </span>
      <span className="min-w-0 truncate text-xs text-muted-foreground">
        <span className="sr-only">Used by </span>
        {names}
      </span>
    </div>
  );
}

/** The agents' faces, small, for the condensed card. */
function Faces({ agents, highlight }: { agents: AgentId[]; highlight: AgentId | null }) {
  if (agents.length === 0) return null;
  const shown = agents.slice(0, 4);
  return (
    <span className="flex shrink-0 -space-x-1.5" aria-hidden>
      {shown.map((agent) => (
        <span key={agent} className={cn("rounded-full ring-2 ring-card", highlight === agent && "z-10 ring-brand-500")}>
          <AgentAvatar agent={agent} size="xs" />
        </span>
      ))}
      {agents.length > shown.length ? <span className="z-10 flex size-5 items-center justify-center rounded-full bg-muted text-[9px] font-semibold text-muted-foreground ring-2 ring-card">+{agents.length - shown.length}</span> : null}
    </span>
  );
}

/**
 * The condensed card: logo, name, where it stands and a few words on what it does. Opening it shows the full
 * detail (what it does, what agents can do with it, who uses it) and the way to connect or manage it.
 */
function IntegrationCard({ integration, highlight, overview, onOpen }: { integration: Integration; highlight: AgentId | null; overview: Overview | undefined; onOpen: () => void }) {
  const live = liveOf(integration, overview);
  const requested = overview?.requested.find((row) => row.integrationId === integration.id) ?? null;
  return (
    <li>
      <button
        type="button"
        onClick={onOpen}
        aria-haspopup="dialog"
        className={cn(
          "group flex h-full w-full items-start gap-3 rounded-xl border bg-card p-3 text-left transition-colors hover:border-brand-500/40 hover:bg-[#f8f9fc] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-500 dark:hover:bg-muted/40",
          live?.state === "connected" ? "border-success/40" : "border-border",
        )}
      >
        <IntegrationMark id={integration.id} size="md" />
        <span className="grid min-w-0 flex-1 gap-0.5">
          <span className="flex min-w-0 items-center justify-between gap-2">
            <span className="truncate text-sm font-medium text-strong">{integration.name}</span>
            <ChevronRight className="size-4 shrink-0 text-muted-foreground transition-transform group-hover:translate-x-0.5 group-hover:text-brand-500 dark:group-hover:text-brand-300" aria-hidden />
          </span>
          <span className="line-clamp-2 text-xs leading-snug text-muted-foreground">{connectsOnly(integration, overview) ? ONLY_CONNECTS : integration.brief}</span>
          <span className="mt-1 flex min-w-0 flex-wrap items-center justify-between gap-x-2 gap-y-1 [&>:first-child]:max-w-full">
            <Status integration={integration} live={live} requested={Boolean(requested)} />
            <Faces agents={integration.agents} highlight={highlight} />
          </span>
        </span>
      </button>
    </li>
  );
}

/** What a connected QuickBooks can't do yet, said before anyone signs in to Intuit and wherever the card is shown. */
const connectsOnly = (integration: Integration, overview: Overview | undefined) => integration.id === "quickbooks-online" && overview?.quickbooksCopies === false;
const ONLY_CONNECTS = "Connection only. Nothing is copied to your books yet.";

/** The ones that aren't built: one short list of what an Owner can ask for, apart from the tools that work. */
function RequestList({ integrations, overview }: { integrations: readonly Integration[]; overview: Overview | undefined }) {
  return (
    <PageSection title="Request an integration" lead="Selestial doesn't work with these yet. Ask for the ones you use: the most-requested are built first, and there are no dates to promise.">
      <ul className="divide-y divide-line-subtle rounded-xl border border-line-subtle bg-card">
        {integrations.map((integration) => (
          <li key={integration.id} className="flex flex-wrap items-center gap-x-3 gap-y-2 px-3 py-2.5">
            <IntegrationMark id={integration.id} size="sm" />
            <span className="min-w-48 flex-1">
              <span className="block text-sm font-medium text-strong">{integration.name}</span>
              <span className="block text-xs text-muted-foreground">{integration.brief}</span>
            </span>
            <CardAction integration={integration} live={null} requested={overview?.requested.find((row) => row.integrationId === integration.id) ?? null} onOpen={() => undefined} />
          </li>
        ))}
      </ul>
    </PageSection>
  );
}

const JOBBER: Record<NonNullable<Overview["jobber"]>, { dot: string; word: string }> = {
  connected: { dot: "bg-success", word: "Connected" },
  importing: { dot: "bg-brand-500", word: "Importing your records" },
  partially_synced: { dot: "bg-warning", word: "Partly synced" },
  needs_attention: { dot: "bg-warning", word: "Needs your attention" },
  reconnect_required: { dot: "bg-destructive", word: "Reconnect required" },
};

/** For a company that connected Jobber before new connections closed. Nobody else is shown it, because nobody else can connect it. */
function JobberRow({ health }: { health: NonNullable<Overview["jobber"]> }) {
  return (
    <PageSection title="Your Jobber connection" lead="Open to companies that already have it. New ones bring their records in under Import & Migration.">
      <Link href="/app/settings/jobber" className="group flex items-center gap-3 rounded-xl white-box p-3 hover:border-brand-500/40 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-500">
        <IntegrationMark id="jobber" size="md" />
        <span className="grid min-w-0 flex-1 gap-0.5">
          <span className="text-sm font-medium text-strong">Jobber</span>
          <span className="inline-flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
            <span className={cn("size-2 shrink-0 rounded-full", JOBBER[health].dot)} aria-hidden />
            {JOBBER[health].word}
          </span>
        </span>
        <ChevronRight className="size-4 shrink-0 text-muted-foreground" aria-hidden />
      </Link>
    </PageSection>
  );
}

/** The full detail of one integration, in the side sheet: everything the condensed card leaves out. */
export function IntegrationDetail({ integration, overview, onManage }: { integration: Integration; overview: Overview | undefined; onManage: () => void }) {
  const live = liveOf(integration, overview);
  const requested = overview?.requested.find((row) => row.integrationId === integration.id) ?? null;
  return (
    <div className="grid gap-5">
      <Status integration={integration} live={live} requested={Boolean(requested)} explain />
      {live?.notice ? (
        // Needs someone to act: what stands, what waits, and the same connect control the sheet ends with, moved up here.
        <IntegrationRecoveryCard
          id={integration.id}
          name={integration.name}
          status={live.notice.title}
          explanation={live.notice.body}
          affected={live.notice.pauses}
          action={<CardAction integration={integration} live={live} requested={requested} onOpen={onManage} />}
        />
      ) : null}
      {connectsOnly(integration, overview) ? <p className="rounded-lg bg-brand-500/[.06] dark:bg-brand-500/15 p-3 text-sm font-medium text-strong">{ONLY_CONNECTS}</p> : null}
      <p className="text-sm leading-relaxed text-strong">{integration.does}</p>
      <section className="grid gap-2">
        <h3 className="text-xs font-semibold text-[#5126c7] dark:text-brand-300">What agents can do with it</h3>
        <Abilities can={integration.can} />
      </section>
      <section className="grid gap-2">
        <h3 className="text-xs font-semibold text-muted-foreground">Used by</h3>
        <UsedBy agents={integration.agents} highlight={null} />
      </section>
      {integration.note ? <p className="rounded-lg bg-[#f8f9fc] p-3 text-xs leading-relaxed text-muted-foreground dark:bg-muted/40">{integration.note}</p> : null}
      {live?.notice ? null : (
        <div className="border-t border-border pt-4">
          <CardAction integration={integration} live={live} requested={requested} onOpen={onManage} />
        </div>
      )}
    </div>
  );
}

/** Built: it can be connected and used today. */
const works = (integration: Integration) => integration.status.kind !== "planned";

/** One agent as a button: its face, how many tools it works with, and their logos. Picking it filters the page. */
function AgentTools({ agent, selected, onSelect }: { agent: AgentId; selected: boolean; onSelect: () => void }) {
  const tools = integrationsFor(agent).filter(works);
  return (
    <li>
      <button
        type="button"
        aria-pressed={selected}
        onClick={onSelect}
        className={cn(
          "inline-flex min-h-control-sm items-center gap-2 rounded-full border py-1 pr-3 pl-1 text-left type-ui transition-colors duration-(--duration-fast) ease-standard focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-500",
          selected ? "border-brand-500/50 bg-brand-soft text-brand-pressed dark:text-brand-200" : "border-line-subtle bg-card text-strong hover:bg-state-hover",
        )}
      >
        <AgentAvatar agent={agent} size="xs" />
        <span className="font-medium">{AGENT_LABEL[agent]}</span>
        <span className="type-meta text-fg-tertiary">{tools.length === 1 ? "1 tool" : `${tools.length} tools`}</span>
      </button>
    </li>
  );
}

/**
 * Where the company's connections stand, counted from the overview query's cards: connected, waiting on someone
 * (a notice from the health vocabulary), and being set up. Nothing is shown until the query answers.
 */
function ConnectionSummary({ overview }: { overview: Overview | undefined }) {
  if (!overview) return <div className="mb-5 h-[4.5rem] animate-pulse rounded-xl bg-muted/60" aria-hidden />;
  const cards = Object.values(overview.live) as Live[];
  const connected = cards.filter((card) => card.state === "connected").length;
  const needYou = cards.filter((card) => card.notice).length;
  const settingUp = cards.filter((card) => card.state === "in_progress" && !card.notice).length;
  // Nothing connected or under way yet: a welcome with Selestial's connect illustration, not a row of zeros.
  if (connected === 0 && needYou === 0 && settingUp === 0)
    return (
      <div className="mb-5 flex flex-wrap items-center gap-4 rounded-2xl border border-line-subtle bg-card px-5 py-4 shadow-(--elevation-xs)">
        <ConnectArt className="size-20 shrink-0" />
        <div className="min-w-0 flex-1">
          <p className="font-heading text-lg font-semibold tracking-tight text-strong">Connect your first tool</p>
          <p className="mt-0.5 text-sm text-muted-foreground">Your agents work from what you connect: your inbox, your phone line, your calendar and your accounting. Pick one below to start.</p>
        </div>
      </div>
    );
  const figures = [
    { label: "Connected", value: connected, tone: "bg-success" },
    { label: "Need you", value: needYou, tone: needYou ? "bg-destructive" : "bg-muted-foreground/40" },
    { label: "Being set up", value: settingUp, tone: settingUp ? "bg-warning" : "bg-muted-foreground/40" },
  ];
  return (
    <dl className="mb-5 grid grid-cols-3 divide-x divide-line-subtle rounded-xl border border-line-subtle bg-card shadow-(--elevation-xs)">
      {figures.map((figure) => (
        <div key={figure.label} className="min-w-0 px-4 py-3">
          <dt className="flex items-center gap-1.5 type-meta text-fg-secondary">
            <span className={cn("size-2 shrink-0 rounded-full", figure.tone)} aria-hidden />
            <span className="truncate">{figure.label}</span>
          </dt>
          <dd className="mt-0.5 font-heading text-xl font-semibold tabular-nums text-strong">{figure.value}</dd>
        </div>
      ))}
    </dl>
  );
}

export function IntegrationsScreen({ embedded = false }: { embedded?: boolean }) {
  const { companyId, role } = useCompany();
  const overview = useQuery(api.integrations.overview, { companyId });
  const params = useSearchParams();
  // Coming back from Google (?tool=<feature>&result=…) opens that tool with the outcome.
  const returned = params.get("tool");
  const [openCard, setOpenCard] = useState<string | null>(() => (returned ? (returned === "gmail" ? "gmail" : (CARD_OF_FEATURE[returned] ?? null)) : null));
  // An opened card shows its detail; Google tools and Gmail also have a "manage" view in the same sheet.
  // Coming back from Google lands straight on that view.
  const [managing, setManaging] = useState<boolean>(() => returned !== null);
  const [result, setResult] = useState<string | null>(() => params.get("result"));
  const openFeature = openCard ? GOOGLE_FEATURE[openCard] : undefined;
  const opened = INTEGRATIONS.find((row) => row.id === openCard) ?? null;
  const canManage = openFeature !== undefined || openCard === "gmail";
  const showManage = managing && canManage;
  const [agent, setAgent] = useState<AgentId | null>(null);
  const [query, setQuery] = useState("");

  const visible = useMemo(() => {
    const words = query.trim().toLowerCase();
    return INTEGRATIONS.filter((integration) => (!agent || integration.agents.includes(agent)) && (!words || `${integration.name} ${integration.does} ${integration.can.join(" ")}`.toLowerCase().includes(words)));
  }, [agent, query]);
  const working = visible.filter(works);
  const notBuilt = visible.filter((integration) => !works(integration));
  const filtered = agent !== null || query.trim() !== "";
  const summary = agent
    ? `${AGENT_LABEL[agent]} works with ${working.length === 1 ? "1 tool" : `${working.length} tools`}${query.trim() ? " that match" : ""}.`
    : query.trim()
      ? `${working.length === 1 ? "1 tool matches" : `${working.length} tools match`}.`
      : `${working.length} tools your team can use.`;

  return (
    <>
      {embedded ? null : <PageHeader title="Connected apps" lead="The accounts and services Selestial works with on your behalf, what each one lets your agents do, and which agents use it." actions={<AskAbout prompt="Which of my connections need attention, and what does each one affect?" />} />}

      {/*
        A working page, not a landing page: where the connections stand (from the overview query only), then the
        filters, then the catalogue. The agent chips are the same filter the larger cards were.
      */}
      <ConnectionSummary overview={overview} />

      <div className="mb-4 grid gap-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <label className="relative block w-full sm:max-w-xs">
            <span className="sr-only">Find an integration</span>
            <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
            <input
              type="search"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Find a tool, like Drive or reviews"
              className="block min-h-control w-full rounded-lg border border-field bg-(--field-bg) py-2 pl-9 pr-3 text-base sm:text-sm text-strong placeholder:text-placeholder focus-visible:border-brand-500/60 focus-visible:outline-2 focus-visible:outline-brand-500/30"
            />
          </label>
          <p className="flex items-center gap-2 type-support text-fg-secondary" aria-live="polite">
            {summary}
            {filtered ? (
              <button
                type="button"
                onClick={() => {
                  setAgent(null);
                  setQuery("");
                }}
                className="inline-flex items-center gap-1 rounded-md border border-border px-2 py-1 text-xs font-medium text-strong hover:bg-state-hover focus-visible:outline-2 focus-visible:outline-brand-500"
              >
                <X className="size-3" aria-hidden />
                Show all
              </button>
            ) : null}
          </p>
        </div>
        <ul className="flex flex-wrap gap-1.5" aria-label="Filter by agent">
          {AGENTS.map((item) => (
            <AgentTools key={item.id} agent={item.id} selected={agent === item.id} onSelect={() => setAgent((current) => (current === item.id ? null : item.id))} />
          ))}
        </ul>
        <p className="flex items-start gap-2 type-meta text-fg-tertiary">
          <Lock className="mt-0.5 size-3.5 shrink-0" aria-hidden />
          <span>
            {role === "owner" ? "Only you, as the Owner, can connect, disconnect or request an integration. Everyone in your company can see what is connected." : "Only the Owner can connect, disconnect or request an integration. You can see what is connected."}{" "}
            What each agent may do with a tool is set action by action in{" "}
            <Link href="/app/settings/agents" className="font-medium text-brand-300 underline-offset-4 hover:underline">
              Agent permissions
            </Link>
            , and anything that moves money starts on review.
          </span>
        </p>
      </div>

      {overview?.jobber && !filtered ? (
        <div className="mb-8">
          <JobberRow health={overview.jobber} />
        </div>
      ) : null}
      {visible.length === 0 ? (
        <Panel>
          <p className="py-6 text-center text-sm text-muted-foreground">No tool matches that. Try another word, or show all.</p>
        </Panel>
      ) : (
        <div className="grid grid-cols-1 gap-8">
          {CATEGORIES.map((category) => {
            const inGroup = working.filter((integration) => integration.category === category.id);
            if (inGroup.length === 0) return null;
            return (
              <PageSection key={category.id} title={category.label} meta={inGroup.length === 1 ? "1 tool" : `${inGroup.length} tools`} lead={category.lead}>
                <ul className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4">
                  {inGroup.map((integration) => (
                    <IntegrationCard key={integration.id} integration={integration} highlight={agent} overview={overview} onOpen={() => { setResult(null); setManaging(false); setOpenCard(integration.id); }} />
                  ))}
                </ul>
              </PageSection>
            );
          })}
          {notBuilt.length ? <RequestList integrations={notBuilt} overview={overview} /> : null}
        </div>
      )}
      {overview?.publicApi ? <SelestialAddress origin={overview.publicApi} /> : null}
      <Sheet open={opened !== null} onOpenChange={(next) => (next ? undefined : setOpenCard(null))}>
        <SheetPopup side="right" className="max-w-xl bg-card">
          <SheetHeader>
            {showManage ? (
              <button type="button" onClick={() => setManaging(false)} className="mb-2 inline-flex w-fit items-center gap-1 text-xs font-medium text-brand-500 dark:text-brand-300 hover:underline focus-visible:outline-2 focus-visible:outline-brand-500">
                <ArrowLeft className="size-3.5" aria-hidden />
                About {opened?.name}
              </button>
            ) : null}
            <SheetTitle className="flex items-center gap-2.5">
              {openCard ? <IntegrationMark id={openCard} size="sm" /> : null}
              {showManage && openCard === "gmail" ? "Connected inboxes" : (opened?.name ?? "")}
            </SheetTitle>
          </SheetHeader>
          <SheetPanel>
            {opened && showManage ? (openCard === "gmail" ? <InboxesPanel result={result} /> : openFeature ? <GoogleToolPanel feature={openFeature} result={result} /> : null) : opened ? <IntegrationDetail integration={opened} overview={overview} onManage={() => setManaging(true)} /> : null}
          </SheetPanel>
        </SheetPopup>
      </Sheet>
    </>
  );
}

/**
 * The address other services use to reach Selestial's integration webhooks (Google Ads lead forms). The API and
 * outside assistants have addresses of their own, on Developer access and Assistants.
 */
function SelestialAddress({ origin }: { origin: string }) {
  const { state, copy } = useCopy();
  return (
    <Panel className="mt-5">
      <div className="flex flex-wrap items-start justify-between gap-3 text-sm">
        <div className="grid min-w-0 gap-1">
          <p className="font-semibold text-strong">Your Selestial address for connections</p>
          <code className="w-fit max-w-full break-all rounded bg-muted px-2 py-1 text-xs text-strong">{origin}</code>
          <p className="text-xs text-muted-foreground">Services that send Selestial information, like Google Ads lead forms, use this address.</p>
        </div>
        <button
          type="button"
          onClick={() => void copy(origin)}
          className="shrink-0 rounded-lg border border-border px-3 py-1.5 text-xs font-medium text-strong hover:bg-muted focus-visible:outline-2 focus-visible:outline-brand-500"
        >
          {copiedLabel(state, "Copy address")}
        </button>
      </div>
    </Panel>
  );
}
