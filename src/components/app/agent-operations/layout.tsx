"use client";

/**
 * An agent's operations page: one header, one navigation row, one view at a time.
 *
 * The order is fixed so every agent reads the same way, and each part renders once:
 *   1. A compact way back to the briefing (where the agent has one).
 *   2. One h1: the agent's portrait (its own artwork softly behind it), its name, a truthful status, one sentence.
 *   3. One violet primary task, "Ask <agent>", any action that must stay visible (Stop advertising), and More.
 *      More holds ordinary Pause and the agent's specialist pages. When paused, Resume is shown in place of More's
 *      Pause for the people who may resume.
 *   4. Overview, Activity, Performance and Controls.
 *   5. The chosen view. Only that view is mounted, so the others' data isn't subscribed to.
 *
 * Entitlements are decided outside (billing/entitlements.tsx AgentLockGate); this only presents. The shell owns the
 * page gutters: nothing here adds an outer padding.
 */
import { Menu } from "@base-ui/react/menu";
import { useMutation, useQuery } from "convex/react";
import Image from "next/image";
import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import { createContext, useContext, useLayoutEffect, useEffect, useRef } from "react";

import { agentPortrait } from "@/components/app/agent";
import { OutcomesCard } from "@/components/app/agent-runtime/outcomes";
import { ConversationsLine } from "@/components/app/agent-collab/on-record";
import { AgentRunList } from "@/components/app/agent-runtime/runs";
import { AGENT_CARD } from "@/components/app/billing/agent-card";
import { canManage, mayDo, useCompany, type Role } from "@/components/app/company";
import { workflowsOf } from "@/components/app/workflows/view-workflows";
import { FormError, useRun } from "@/components/app/form";
import { StatusPill, type StatusTone } from "@/components/app/agentic/status";
import { AlertTriangle, ArrowLeft, ArrowRight, MoreHorizontal, PauseCircleIcon, Play } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { overlayCollisionPadding } from "@/components/ui/selection/tokens";
import { agentById, disclosedTabs, hrefFor, mayShow } from "@/lib/app/navigation-helpers";
import { cn } from "@/lib/utils";

import { api } from "../../../../convex/_generated/api";
import type { Agent } from "../../../../convex/lib/statuses";
import { AskAgentButton } from "./ask";
import { AgentControls } from "./controls";
import { OPERATION_VIEWS, permissionsLinkFor, viewHref, viewOf, type OperationView } from "./views";

/** Set by the agent's workspace when it has a briefing to go back to (agent-workspace/workspace.tsx). */
export const BriefingReturn = createContext<string | null>(null);

export type OperationsStatus = { label: string; tone: StatusTone; title?: string };
export type MoreItem = { label: string; hint?: string; href?: string; onSelect?: () => void; disabled?: boolean };

export type AgentOperationsProps = {
  agent: Agent;
  name: string;
  /** One short sentence under the name. */
  lead?: string;
  /** What is true right now, from the agent's own records. Leave out while unknown rather than guess. */
  status?: OperationsStatus | null;
  /** The one violet task. */
  primary?: React.ReactNode;
  /** An action whose scope is distinct and must stay visible (Marketing's Stop advertising). */
  urgent?: React.ReactNode;
  /** Whether the agent is paused, from the record; undefined when unknown. Owners get Pause in More and Resume shown. */
  paused?: boolean;
  /** What pausing does not stop, said beside Pause (Marketing: ads already running). */
  pauseHint?: string;
  /** Extra actions for More. */
  more?: MoreItem[];
  /** The agent's specialist pages, for More's "Go to" list. Defaults to the navigation's tabs. */
  tools?: { label: string; href: string }[];
  /** A genuine plan or access problem, shown above every view. */
  notice?: React.ReactNode;
  /** The Overview's main column: blockers and decisions first, then work in progress, results, recent work. */
  overview: React.ReactNode;
  /** A narrow results column beside the Overview when there is room. */
  aside?: React.ReactNode;
  /** Activity's agent-specific part, above the full run log. */
  activity?: React.ReactNode;
  /** Performance's agent-specific breakdowns. */
  performance?: React.ReactNode;
  /** Controls. Defaults to the agent's scoped Controls (./controls.tsx). */
  controls?: React.ReactNode;
  /** Activity's run log. Defaults to every run of this agent. */
  runs?: React.ReactNode;
  /** Performance's verified outcomes. Defaults to the agent's checked results. */
  outcomes?: React.ReactNode;
  /** Show the agent's setup blocker, if it has one, first on the Overview. Off where the page puts it beside the
   * action it blocks (Marketing's publishing). */
  readiness?: boolean;
  /** The root address has a briefing (the Overview is then `?view=operations`). */
  briefing?: boolean;
};

const scrolls = new Map<string, number>();

/** Each view's scroll position, kept while the page is open, so going back to a view returns to where you were. */
function useViewScroll(key: string) {
  const restored = useRef<string | null>(null);
  useLayoutEffect(() => {
    if (restored.current === key) return;
    restored.current = key;
    const y = scrolls.get(key);
    if (y !== undefined) window.scrollTo({ top: y });
  }, [key]);
  useEffect(() => {
    const save = () => scrolls.set(key, window.scrollY);
    window.addEventListener("scroll", save, { passive: true });
    return () => {
      save();
      window.removeEventListener("scroll", save);
    };
  }, [key]);
}

export function AgentOperations(props: AgentOperationsProps) {
  const { agent, name } = props;
  const pathname = usePathname() ?? `/app/agents/${agent}`;
  const params = useSearchParams();
  const back = useContext(BriefingReturn);
  const { companyId, role, prospectorViews } = useCompany();
  const view = viewOf(params);
  const briefing = props.briefing ?? back !== null;
  useViewScroll(`${companyId}:${pathname}:${view}`);
  return (
    <div data-agent-operations={agent} className="grid min-w-0 gap-5">
      <OperationsHeader {...props} tools={props.tools ?? defaultTools(agent, pathname, role, prospectorViews)} back={back} />
      <ViewNav agent={agent} name={name} view={view} pathname={pathname} params={params} briefing={briefing} />
      {props.notice ? <div className="-mt-1">{props.notice}</div> : null}
      <div id={`${agent}-view`} className="min-w-0">
        {view === "overview" ? (
          props.aside ? (
            <div className="grid min-w-0 items-start gap-6 @5xl/main:grid-cols-[minmax(0,1fr)_minmax(16rem,20rem)]">
              <div className="grid min-w-0 gap-6">
                {props.readiness === false ? null : <SetupBlocker agent={agent} />}
                {props.overview}
              </div>
              <aside aria-label={`${name} results`} className="grid min-w-0 gap-4">
                {props.aside}
              </aside>
            </div>
          ) : (
            <div className="grid min-w-0 gap-6">
              {props.readiness === false ? null : <SetupBlocker agent={agent} />}
              {props.overview}
            </div>
          )
        ) : view === "activity" ? (
          <div className="grid min-w-0 gap-6">
            <ConversationsLine />
            {props.activity}
            {props.runs === undefined ? <AgentRunList agent={agent} /> : props.runs}
          </div>
        ) : view === "performance" ? (
          <div className="grid min-w-0 gap-6">
            {props.performance}
            {props.outcomes === undefined ? <OutcomesCard agent={agent} /> : props.outcomes}
          </div>
        ) : (
          (props.controls ?? <AgentControls agent={agent} name={name} />)
        )}
      </div>
    </div>
  );
}

function Portrait({ agent }: { agent: Agent }) {
  const band = AGENT_CARD[agent]?.band;
  return (
    <span className="relative isolate inline-flex shrink-0">
      {/* The agent's own colours, softly behind the portrait: identity without a separate banner. */}
      {band ? <span aria-hidden className="absolute -inset-1.5 -z-10 rounded-full opacity-60 blur-md dark:opacity-40" style={{ background: band }} /> : null}
      <Image src={agentPortrait(agent)} alt="" width={112} height={112} priority className="size-12 rounded-full bg-white object-cover ring-2 ring-white sm:size-14 dark:bg-[#17142a] dark:ring-[#17142a]" />
    </span>
  );
}

function OperationsHeader({ agent, name, lead, status, primary, urgent, paused, pauseHint, more = [], tools, back }: AgentOperationsProps & { back: string | null }) {
  const company = useCompany();
  const { companyId, role } = company;
  const pause = useMutation(api.companies.pauseAgent);
  const resume = useMutation(api.companies.resumeAgent);
  const { busy, error, run } = useRun();
  const owner = role === "owner";
  const items: MoreItem[] = [...more];
  if (mayDo(company, "view")) items.push({ label: "View workflows", hint: `Workflows that involve ${name}.`, href: workflowsOf(agent) });
  if (owner && paused === false) items.push({ label: `Pause ${name}`, hint: pauseHint ?? "Starts no new work until you resume it.", onSelect: () => void run(() => pause({ companyId, agent })) });
  const goTo = tools ?? [];
  return (
    <header className="grid min-w-0 gap-3">
      {back ? (
        <Link href={back} className="-my-2 inline-flex min-h-11 w-fit items-center gap-1.5 rounded-lg text-sm font-medium text-muted-foreground hover:text-strong focus-visible:outline-2 focus-visible:outline-brand-500">
          <ArrowLeft className="size-4" aria-hidden />
          Back to briefing
        </Link>
      ) : null}
      {/* One grid, so More renders once: on a phone it shares the first row with the name, and the task and Ask fill
          the second; from sm up it follows the actions. */}
      <div className="grid min-w-0 grid-cols-[minmax(0,1fr)_auto] items-start gap-x-3 gap-y-3 sm:grid-cols-[auto_minmax(0,1fr)] sm:items-center">
        <div className="col-start-1 row-start-1 flex min-w-0 items-start gap-3 sm:col-span-2 sm:items-center sm:gap-4">
          <Portrait agent={agent} />
          <div className="min-w-0 flex-1">
            <div className="flex min-w-0 flex-wrap items-center gap-x-2.5 gap-y-1">
              <h1 className="font-heading type-page break-words text-strong">{name}</h1>
              {status ? (
                <span role="status" aria-label={`${name}: ${status.label}`}>
                  <StatusPill tone={status.tone} label={status.label} title={status.title} />
                </span>
              ) : null}
            </div>
            {lead ? <p className="mt-0.5 max-w-2xl text-sm text-pretty text-muted-foreground">{lead}</p> : null}
          </div>
        </div>
        <div className="col-span-2 row-start-2 grid min-w-0 grid-cols-2 gap-2 empty:hidden sm:col-span-1 sm:flex sm:flex-wrap sm:items-center">
          {owner && paused ? (
            <Button variant="primary" loading={busy} onClick={() => void run(() => resume({ companyId, agent }))} className="max-sm:h-11">
              <Play aria-hidden className="size-4" /> Resume {name}
            </Button>
          ) : null}
          {primary}
          <AskAgentButton agent={agent} name={name} />
          {urgent ? <div className="col-span-2 min-w-0 sm:col-auto">{urgent}</div> : null}
        </div>
        <div className="col-start-2 row-start-1 sm:row-start-2 sm:justify-self-start">
          <MoreMenu name={name} items={items} tools={goTo} />
        </div>
      </div>
      {paused && !owner ? <p className="text-sm text-muted-foreground">{name} is paused. Only the company&apos;s Owner can resume it.</p> : null}
      <FormError message={error} />
    </header>
  );
}

const ITEM = "flex min-h-11 w-full cursor-pointer items-center gap-2 rounded-lg px-2.5 text-left text-sm text-strong outline-none data-[highlighted]:bg-muted data-[disabled]:cursor-not-allowed data-[disabled]:opacity-50 sm:min-h-9";

function ItemBody({ item }: { item: MoreItem }) {
  return (
    <>
      {item.label.startsWith("Pause") ? <PauseCircleIcon aria-hidden className="size-4 shrink-0 self-start mt-0.5" /> : null}
      <span className="grid min-w-0 py-1.5">
        <span>{item.label}</span>
        {item.hint ? <span className="max-w-64 text-xs text-muted-foreground">{item.hint}</span> : null}
      </span>
    </>
  );
}

/** More: ordinary actions (Pause) and the agent's specialist pages, as an accessible menu. */
export function MoreMenu({ name, items, tools, className }: { name: string; items: MoreItem[]; tools: { label: string; href: string }[]; className?: string }) {
  if (!items.length && !tools.length) return null;
  return (
    <Menu.Root>
      <Menu.Trigger aria-label={`More for ${name}`} className={cn("inline-flex h-11 min-w-11 shrink-0 items-center justify-center gap-1.5 rounded-lg border border-control bg-card px-3 text-sm font-medium text-strong hover:bg-state-hover focus-visible:outline-2 focus-visible:outline-brand-500 data-[popup-open]:bg-muted sm:h-control-sm", className)}>
        <MoreHorizontal aria-hidden className="size-4" />
        <span className="max-sm:sr-only">More</span>
      </Menu.Trigger>
      <Menu.Portal>
        <Menu.Positioner side="bottom" align="end" sideOffset={4} collisionPadding={overlayCollisionPadding()} className="z-popover">
          <Menu.Popup className="max-h-[min(28rem,70dvh)] min-w-56 overflow-y-auto rounded-xl border border-border bg-popover p-1 text-sm text-popover-foreground shadow-lg shadow-black/10 outline-none">
            {items.map((item) =>
              item.href ? (
                <Menu.Item key={item.label} disabled={item.disabled} className={ITEM} render={<Link href={item.href} />}>
                  <ItemBody item={item} />
                </Menu.Item>
              ) : (
                <Menu.Item key={item.label} disabled={item.disabled} className={ITEM} onClick={item.onSelect}>
                  <ItemBody item={item} />
                </Menu.Item>
              ),
            )}
            {tools.length ? (
              <Menu.Group>
                <Menu.GroupLabel className={cn("px-2.5 pt-2 pb-1 text-xs font-semibold text-muted-foreground", items.length && "mt-1 border-t border-border")}>Go to</Menu.GroupLabel>
                {tools.map((tool) => (
                  <Menu.Item key={tool.href} className={ITEM} render={<Link href={tool.href} />}>
                    {tool.label}
                  </Menu.Item>
                ))}
              </Menu.Group>
            ) : null}
          </Menu.Popup>
        </Menu.Positioner>
      </Menu.Portal>
    </Menu.Root>
  );
}

/** Overview, Activity, Performance and Controls: one row, all four always reachable, even at 320px. */
function ViewNav({ agent, name, view, pathname, params, briefing }: { agent: Agent; name: string; view: OperationView; pathname: string; params: ReturnType<typeof useSearchParams>; briefing: boolean }) {
  return (
    <nav aria-label={`${name} views`} className="-mt-1 border-b border-border">
      <ul className="grid grid-cols-4 gap-1 sm:flex sm:gap-2">
        {OPERATION_VIEWS.map((item) => {
          const current = item.id === view;
          return (
            <li key={item.id} className="min-w-0">
              <Link
                id={`${agent}-tab-${item.id}`}
                aria-current={current ? "page" : undefined}
                href={viewHref(pathname, params, item.id, briefing)}
                scroll={false}
                className={cn(
                  "-mb-px flex min-h-11 items-center justify-center border-b-2 px-1 text-[0.8125rem] font-medium whitespace-nowrap focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-brand-500 sm:px-3 sm:text-sm",
                  current ? "border-brand-500 text-strong" : "border-transparent text-muted-foreground hover:text-strong",
                )}
              >
                {item.label}
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}

/** The agent's specialist pages that are built, for More's "Go to" list; the page being shown is left out. */
export function defaultTools(agent: Agent, pathname: string, role: Role, prospectorViews = false): { label: string; href: string }[] {
  const entry = agentById(agent);
  if (!entry) return [];
  return disclosedTabs(entry, prospectorViews).flatMap((tab) => {
    const href = hrefFor(tab);
    return href && href !== pathname && mayShow(tab, role) ? [{ label: tab.label, href }] : [];
  });
}

/**
 * The one thing stopping this agent, when there is one, first on the Overview: its blocker, the fix, and the full
 * checks in Controls. A deliberate "Ask me first" is not a blocker and isn't shown; nor is anything for people who
 * can't change setup.
 */
function SetupBlocker({ agent }: { agent: Agent }) {
  const { companyId, role } = useCompany();
  const readiness = useQuery(api.agentReadiness.forAgent, canManage(role) ? { companyId, agent } : "skip");
  if (!readiness || readiness.status !== "needs_setup") return null;
  const fix = readiness.checks.find((row) => row.state === "blocked" && row.action)?.action;
  return (
    <section aria-label="Needs setup" className="flex flex-wrap items-start gap-x-3 gap-y-2 rounded-2xl border border-brand-500/25 bg-brand-500/[.06] dark:bg-brand-500/15 px-4 py-3 text-sm">
      <AlertTriangle aria-hidden className="mt-0.5 size-4 shrink-0 text-brand-300" />
      <div className="min-w-0 flex-1">
        <p className="font-medium text-strong">{readiness.headline}</p>
        {readiness.blockers[0] ? <p className="text-muted-foreground">{readiness.blockers[0]}</p> : null}
      </div>
      <div className="flex flex-wrap gap-2">
        {fix ? (
          <Link href={permissionsLinkFor(fix.href, agent)} className="inline-flex min-h-11 items-center gap-1 rounded-lg px-2 font-medium text-brand-600 hover:underline sm:min-h-9 dark:text-brand-300">
            {fix.label} <ArrowRight aria-hidden className="size-3.5" />
          </Link>
        ) : null}
      </div>
    </section>
  );
}
