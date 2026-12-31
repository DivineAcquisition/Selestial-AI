"use client";

/**
 * What More holds on a phone: the sidebar's own list, laid out for a thumb. The agents by face, all eight at once; pressing
 * one shows its pages under them. Then the company's records, then help, referrals and settings. The company switch and
 * the branch are at the top. Who sees what, badges and locks are the sidebar's (sidebar.tsx hands them over).
 */
import Image from "next/image";
import Link from "next/link";
import { useId, useState, type ReactNode } from "react";

import { agentPortrait } from "@/components/app/agent";
import { isLocked, lockLabel, useUpgrade, type AgentAccess } from "@/components/app/billing/entitlements";
import { useHelp } from "@/components/app/help/context";
import { BadgeCount, badgeWords, ITEM_ICON, NavBadge, NEWS_WORDS, NewsDot, NotBuilt, overviewOf } from "@/components/app/sidebar-parts";
import { Lock, X } from "@/components/icons";
import { SheetClose } from "@/components/ui/sheet";
import { agentBadge, tabBadge, type SidebarFacts } from "@/lib/app/badges";
import { HOME_ITEMS, PHONE_BAR, type AgentId, type AgentNav, type NavItem } from "@/lib/app/navigation";
import { disclosedTabs, hrefFor, type activeFor } from "@/lib/app/navigation-helpers";
import { cn } from "@/lib/utils";

const focus = "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-500";
const label = "mb-2 text-xs font-semibold text-muted-foreground";
const pill = cn("inline-flex min-h-10 items-center gap-1.5 rounded-full px-3.5 text-[13px] font-medium", focus);

type Access = AgentAccess | null | undefined | "loading";

function Face({ agent, access, facts, chosen, controls, onPress }: { agent: AgentNav; access: Access; facts?: SidebarFacts; chosen: boolean; controls: string; onPress: () => void }) {
  const upgrade = useUpgrade();
  const loading = access === "loading";
  const locked = access && access !== "loading" && isLocked(access) ? access : null;
  const built = agent.workflow === "built";
  const badge = !loading && !locked && built ? agentBadge(agent.id, facts) : null;
  const status = locked ? lockLabel(locked) : access && access !== "loading" && access.state === "awaiting_setup" ? "Finish setup" : built || loading ? null : "Coming soon";
  const quiet = loading || locked !== null || !built;
  return (
    <button
      type="button"
      disabled={loading}
      // A locked agent has no pages to show: pressing it explains the plan that adds it.
      onClick={() => (locked ? upgrade(locked) : onPress())}
      aria-expanded={locked ? undefined : chosen}
      aria-controls={locked ? undefined : controls}
      aria-label={[agent.label, status, badge ? badgeWords(badge) : null].filter(Boolean).join(", ")}
      className={cn("grid w-full justify-items-center gap-1 rounded-xl py-1 text-center", focus)}
    >
      <span className={cn("relative rounded-full", chosen && "ring-2 ring-brand-500 ring-offset-2 ring-offset-(--background)")}>
        <Image src={agentPortrait(agent.id)} alt="" width={88} height={88} aria-hidden className={cn("size-11 rounded-full object-cover ring-1", quiet ? "opacity-55 ring-border grayscale" : "ring-brand-500/30")} />
        {badge ? <BadgeCount badge={badge} agent={agent.id} /> : null}
        {locked ? (
          <span aria-hidden className="absolute -right-1 -bottom-0.5 grid size-5 place-items-center rounded-full border border-border bg-card text-muted-foreground">
            <Lock className="size-3" />
          </span>
        ) : null}
      </span>
      <span className="max-w-full truncate text-xs font-medium text-strong">{agent.label}</span>
      {status && !locked ? <span className="max-w-full truncate text-2xs leading-none font-medium text-state-selected-ink">{status}</span> : null}
    </button>
  );
}

function AgentPages({ id, agent, facts, tab, here, onNavigate }: { id: string; agent: AgentNav; facts?: SidebarFacts; tab: string | null; here: boolean; onNavigate?: () => void }) {
  const overview = overviewOf(agent);
  const badge = agent.workflow === "built" ? agentBadge(agent.id, facts) : null;
  return (
    <div id={id} className="mt-3 rounded-2xl bg-brand-soft p-2.5">
      {badge ? (
        <p className="mb-2 flex px-1">
          <NavBadge badge={badge} agent={agent.id} />
        </p>
      ) : null}
      <ul aria-label={`${agent.label}’s pages`} className="flex flex-wrap gap-1.5">
        {overview ? (
          <li>
            <Link href={overview} onClick={onNavigate} aria-current={here && tab === null ? "page" : undefined} className={cn(pill, "bg-brand-500 text-white")}>
              Open {agent.label}
            </Link>
          </li>
        ) : null}
        {disclosedTabs(agent).map((row) => {
          const href = hrefFor(row);
          const mark = tabBadge(agent.id, row.id, facts);
          const on = here && tab === row.id;
          return (
            <li key={row.id}>
              {href === null ? (
                <span className={cn(pill, "bg-card/60 text-muted-foreground")}>
                  {row.label} <NotBuilt />
                </span>
              ) : (
                <Link href={href} onClick={onNavigate} aria-current={on ? "page" : undefined} className={cn(pill, "bg-card text-strong", on && "ring-2 ring-brand-500 ring-inset")}>
                  {row.label}
                  {mark ? <NavBadge badge={mark} agent={agent.id} /> : null}
                </Link>
              )}
            </li>
          );
        })}
      </ul>
    </div>
  );
}

function Tile({ item, on, onNavigate }: { item: NavItem; on: boolean; onNavigate?: () => void }) {
  const Icon = ITEM_ICON[item.id];
  const href = hrefFor(item);
  const look = cn("flex min-h-11 min-w-0 items-center gap-2.5 rounded-xl border px-3 text-sm font-medium", focus);
  const inner = (
    <>
      <Icon className="size-[18px] shrink-0 text-brand-300" aria-hidden />
      <span className="min-w-0 truncate">{item.label}</span>
    </>
  );
  if (href === null)
    return (
      <span className={cn(look, "border-dashed border-border text-muted-foreground")}>
        {inner}
        <NotBuilt quiet />
      </span>
    );
  return (
    <Link href={href} onClick={onNavigate} aria-current={on ? "page" : undefined} className={cn(look, on ? "border-brand-500 bg-state-selected text-state-selected-ink" : "border-border bg-card text-strong")}>
      {inner}
    </Link>
  );
}

export function PhoneMenu({ business, branch, agents, persistent, shared, footer, active, facts, agentAccess, helpAttention, helpNews, onNavigate }: {
  business: ReactNode;
  branch?: ReactNode;
  agents: readonly AgentNav[];
  persistent: readonly NavItem[];
  shared: readonly NavItem[];
  footer: readonly NavItem[];
  active: ReturnType<typeof activeFor>;
  facts?: SidebarFacts;
  agentAccess?: AgentAccess[] | "loading";
  helpAttention: number;
  helpNews: boolean;
  onNavigate?: () => void;
}) {
  const help = useHelp();
  const pages = useId();
  // On an agent's page the menu opens at that agent.
  const [chosen, setChosen] = useState<AgentId | null>(active.agent);
  const agent = agents.find((row) => row.id === chosen) ?? null;
  const accessOf = (id: AgentId): Access => (agentAccess === undefined || agentAccess === "loading" ? agentAccess : (agentAccess.find((row) => row.agent === id) ?? null));
  const chosenAccess = agent ? accessOf(agent.id) : null;
  const open = agent && chosenAccess !== "loading" && !(chosenAccess && isLocked(chosenAccess)) ? agent : null;
  // What the bar already has isn't said twice.
  const company = [...persistent.filter((item) => !PHONE_BAR.some((id) => id === item.id)), ...shared];
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex shrink-0 items-center border-b border-border pr-2">
        <div className="min-w-0 flex-1 [&>*]:border-b-0">{business}</div>
        <SheetClose aria-label="Close menu" className={cn("grid size-11 shrink-0 place-items-center rounded-xl text-muted-foreground hover:bg-muted hover:text-strong", focus)}>
          <X className="size-5" aria-hidden />
        </SheetClose>
      </div>
      {branch}
      <nav aria-label="Main" className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 pt-3.5 pb-3">
        <h2 className={label}>Your agents</h2>
        <ul className="grid grid-cols-4 gap-x-1 gap-y-1.5">
          {agents.map((row) => (
            <li key={row.id} className="min-w-0">
              <Face agent={row} access={accessOf(row.id)} facts={facts} chosen={open?.id === row.id} controls={pages} onPress={() => setChosen((before) => (before === row.id ? null : row.id))} />
            </li>
          ))}
        </ul>
        {open ? <AgentPages id={pages} agent={open} facts={facts} here={active.agent === open.id} tab={active.tab} onNavigate={onNavigate} /> : null}

        <h2 className={cn(label, "mt-4")}>Company</h2>
        <ul className="grid grid-cols-2 gap-2">
          {company.map((item) => (
            <li key={item.id} className="min-w-0">
              <Tile item={item} on={active.item === item.id && !HOME_ITEMS.some((home) => home.id === item.id)} onNavigate={onNavigate} />
            </li>
          ))}
        </ul>

        <ul className="mt-4 flex flex-wrap justify-between gap-x-3 border-t border-border pt-1.5">
          {footer.map((item) => (
            <li key={item.id}>
              <Link
                href={hrefFor(item)!}
                onClick={(event) => {
                  // Help opens beside the page, as it does from the sidebar. A new-tab press still follows the link.
                  if (item.id === "help" && help && !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey && event.button === 0) {
                    event.preventDefault();
                    help.openHelp();
                  }
                  onNavigate?.();
                }}
                aria-current={active.item === item.id ? "page" : undefined}
                className={cn("inline-flex min-h-11 items-center gap-1.5 rounded-lg px-1 text-sm font-medium", active.item === item.id ? "text-state-selected-ink" : "text-strong", focus)}
              >
                {item.label}
                {item.id === "help" ? helpAttention > 0 ? <NavBadge badge={{ kind: "attention", label: `${helpAttention} new`, count: helpAttention }} /> : helpNews ? <NewsDot words={NEWS_WORDS} /> : null : null}
              </Link>
            </li>
          ))}
        </ul>
      </nav>
    </div>
  );
}
