"use client";

/**
 * The sidebar, collapsed: a strip of icons and agents' portraits that leaves the page the room. Everything the full
 * sidebar reaches is reached from here too, in the same order and from the same definition (navigation.ts). What is not
 * built yet has nowhere to go, so only the full sidebar lists it.
 *
 *  - An icon is a link. Its name, and what its badge says, are in its accessible name and in a tooltip.
 *  - An agent's portrait is a link to its overview. Pointing at it, or the down arrow on a keyboard, opens its work
 *    tabs beside the strip. Every department's agents are listed, a thin line between departments, since there is no
 *    room for the department tabs.
 *  - Previous chats are on the Chat page.
 */
import { Menu } from "@base-ui/react/menu";
import Image from "next/image";
import Link from "next/link";
import { useState } from "react";

import { agentPortrait } from "@/components/app/agent";
import { useOptionalCompany } from "@/components/app/company";
import { isLocked, lockLabel, useUpgrade, type AgentAccess } from "@/components/app/billing/entitlements";
import { useHelp } from "@/components/app/help/context";
import { BadgeCount, badgeWords, companyRows, current, GROUP_ICON, ITEM_ICON, linked, NavBadge, NEWS_WORDS, NewsDot, NotBuilt, overviewOf, type BusinessOption, type CompanyRow } from "@/components/app/sidebar-parts";
import { LogoMark } from "@/components/brand/logo";
import { Check, Lock } from "@/components/icons";
import { Tooltip, TooltipProvider } from "@/components/ui/tooltip";
import { overlayCollisionPadding } from "@/components/ui/selection/tokens";
import { agentBadge, approvalsBadge, tabBadge, type SidebarFacts } from "@/lib/app/badges";
import { DEPARTMENTS, HOME_ITEMS, type AgentId, type AgentNav, type Badge, type NavItem, type NavItemId } from "@/lib/app/navigation";
import { agentsIn, disclosedTabs, forAreas, forLimited, hrefFor } from "@/lib/app/navigation-helpers";
import { cn } from "@/lib/utils";

type Active = { item: NavItemId | null; agent: AgentId | null; tab: string | null };

/** One place on the strip. As tall as a row of the full sidebar, so little moves when it is collapsed. */
const cell = "flex h-(--density-nav) w-10 items-center justify-center rounded-lg";
/** From the edge of a place on the strip to just past the strip, so what opens beside it never covers it. */
const BESIDE = 14;
const ring = "focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-brand-500";
const flyoutItem = "flex min-h-8 w-full cursor-pointer items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-sm text-strong outline-none data-[highlighted]:bg-muted";
const flyoutCurrent = "bg-state-selected font-semibold text-state-selected-ink";

/** The panel that opens beside the strip. */
function Flyout({ children }: { children: React.ReactNode }) {
  return (
    <Menu.Portal>
      <Menu.Positioner side="right" align="start" sideOffset={BESIDE} collisionPadding={overlayCollisionPadding()} className="z-popover">
        <Menu.Popup className="max-h-(--available-height) w-60 origin-[var(--transform-origin)] overflow-y-auto overscroll-contain rounded-xl border border-border bg-popover p-1 text-popover-foreground shadow-lg shadow-black/10 outline-none transition-[opacity,scale] duration-(--duration-fast) data-[ending-style]:scale-95 data-[ending-style]:opacity-0 data-[starting-style]:scale-95 data-[starting-style]:opacity-0 motion-reduce:transition-none">
          {children}
        </Menu.Popup>
      </Menu.Positioner>
    </Menu.Portal>
  );
}

/** A destination in a flyout. One that is not built is listed and says so; it cannot be chosen. */
function FlyoutLink({ href, label, on, badge, agent }: { href: string | null; label: string; on: boolean; badge?: Badge | null; agent?: string }) {
  const inner = (
    <>
      <span className="min-w-0 flex-1 break-words">{label}</span>
      {href === null ? <NotBuilt /> : badge ? <NavBadge badge={badge} agent={agent} /> : null}
    </>
  );
  if (href === null) {
    return (
      <Menu.Item disabled className={cn(flyoutItem, "cursor-default text-muted-foreground")}>
        {inner}
      </Menu.Item>
    );
  }
  return (
    <Menu.LinkItem closeOnClick render={<Link href={href} />} aria-current={on ? "page" : undefined} className={cn(flyoutItem, on && flyoutCurrent)}>
      {inner}
    </Menu.LinkItem>
  );
}

function RailItem({ item, on, badge, news, onOpen, expanded, launcher }: { item: NavItem; on: boolean; badge?: Badge | null; news?: string | null; onOpen?: () => void; expanded?: boolean; launcher?: React.Ref<HTMLAnchorElement> }) {
  const Icon = ITEM_ICON[item.id];
  const href = hrefFor(item);
  if (href === null) return null;
  return (
    <Tooltip label={badge ? `${item.label} · ${badge.label}` : item.label} offset={BESIDE}>
      <Link
        ref={launcher}
        href={href}
        onClick={(event) => {
          if (onOpen && !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey && event.button === 0) {
            event.preventDefault();
            onOpen();
          }
        }}
        aria-label={badge ? `${item.label}. ${badgeWords(badge)}` : news ? `${item.label}. ${news}` : item.label}
        aria-current={on ? "page" : undefined}
        aria-expanded={onOpen ? Boolean(expanded) : undefined}
        aria-controls={onOpen ? "help-support" : undefined}
        className={cn("relative", cell, on || expanded ? current : linked, ring)}
      >
        <Icon className={cn("size-[18px]", on && "text-state-selected-ink")} aria-hidden />
        {badge ? <BadgeCount badge={badge} /> : news ? <NewsDot words="" className="absolute top-1.5 right-1.5" /> : null}
      </Link>
    </Tooltip>
  );
}

function Portrait({ agent, className }: { agent: AgentId; className?: string }) {
  return <Image src={agentPortrait(agent)} alt="" width={56} height={56} aria-hidden className={cn("size-7 rounded-full object-cover ring-1", className)} />;
}

function RailAgent({ agent, active, facts, access }: { agent: AgentNav; active: Active; facts?: SidebarFacts; access?: AgentAccess | null | "loading" }) {
  const [open, setOpen] = useState(false);
  const upgrade = useUpgrade();
  const views = useOptionalCompany()?.prospectorViews;
  // While the plan's answer loads, no agent is shown as available: a quiet portrait, not a link.
  if (access === "loading") {
    return (
      <span role="img" aria-label={agent.label} aria-busy="true" className={cell}>
        <Portrait agent={agent.id} className="opacity-50 ring-border grayscale" />
      </span>
    );
  }
  // Outside the plan: visible, greyed, with a lock. Opening it explains the upgrade, as in the full sidebar.
  if (access && isLocked(access)) {
    return (
      <Tooltip label={`${agent.label}: ${lockLabel(access)}`} offset={BESIDE}>
        <button type="button" onClick={() => upgrade(access)} aria-label={`${agent.label}: ${lockLabel(access)}. Learn more`} className={cn("relative hover:bg-state-hover", cell, ring)}>
          <Portrait agent={agent.id} className="opacity-55 ring-border grayscale" />
          <span className="absolute right-0.5 bottom-0 grid size-4 place-items-center rounded-full bg-card text-muted-foreground ring-1 ring-border">
            <Lock className="size-2.5" weight="bold" aria-hidden />
          </span>
        </button>
      </Tooltip>
    );
  }
  const built = agent.workflow === "built";
  const overview = overviewOf(agent);
  const here = active.agent === agent.id;
  const badge = built ? agentBadge(agent.id, facts) : null;
  const status = access?.state === "awaiting_setup" ? "Finish setup" : built ? null : "Coming soon";
  const words = [agent.label, status, badge && badgeWords(badge)].filter(Boolean).join(". ");
  const face = (
    <>
      <Portrait agent={agent.id} className={built ? "ring-brand-500/30" : "opacity-50 ring-border grayscale"} />
      {badge ? <BadgeCount badge={badge} agent={agent.id} /> : null}
    </>
  );
  const look = cn("relative", cell, here ? current : linked, ring);
  return (
    <Menu.Root
      modal={false}
      open={open}
      // A press on a portrait that is a link goes to the overview. Only pointing at it, or an arrow key, opens the tabs.
      onOpenChange={(next, details) => {
        if (overview && details.reason === "trigger-press") return;
        setOpen(next);
      }}
    >
      {overview ? (
        <Menu.Trigger
          openOnHover
          delay={120}
          closeDelay={120}
          nativeButton={false}
          aria-label={words}
          // The portrait stands for the agent's tabs too, which have no row of their own here: "true" on those, "page" on its own page.
          aria-current={here ? (active.tab === null ? "page" : "true") : undefined}
          render={<Link href={overview} role="link" onClick={() => setOpen(false)} />}
          className={look}
        >
          {face}
        </Menu.Trigger>
      ) : (
        <Menu.Trigger openOnHover delay={120} closeDelay={120} aria-label={words} aria-current={here ? "true" : undefined} className={look}>
          {face}
        </Menu.Trigger>
      )}
      <Flyout>
        <Menu.Group>
          <Menu.GroupLabel className="grid gap-1 px-2.5 pt-1.5 pb-2">
            <span className="text-sm font-semibold text-strong">{agent.label}</span>
            {status ? <span className="text-2xs leading-none font-medium text-state-selected-ink">{status}</span> : badge ? <span className="flex min-w-0"><NavBadge badge={badge} agent={agent.id} /></span> : null}
          </Menu.GroupLabel>
          {overview ? <FlyoutLink href={overview} label={built ? "Overview" : "What’s coming"} on={here && active.tab === null} /> : null}
          {disclosedTabs(agent, views).map((tab) => (
            <FlyoutLink key={tab.id} href={hrefFor(tab)} label={tab.label} on={here && active.tab === tab.id} badge={tabBadge(agent.id, tab.id, facts)} agent={agent.id} />
          ))}
        </Menu.Group>
      </Flyout>
    </Menu.Root>
  );
}

/** A group, such as Library: it has no page of its own, so its icon opens the list of what it holds. */
function RailGroup({ row, active }: { row: Extract<CompanyRow, { kind: "group" }>; active: NavItemId | null }) {
  const Icon = GROUP_ICON[row.group.id];
  const holds = row.items.some((item) => item.id === active);
  return (
    <Menu.Root modal={false}>
      <Menu.Trigger openOnHover delay={120} closeDelay={120} aria-label={row.group.label} aria-current={holds ? "true" : undefined} className={cn("relative", cell, holds ? current : linked, ring)}>
        <Icon className={cn("size-[18px]", holds && "text-state-selected-ink")} aria-hidden />
      </Menu.Trigger>
      <Flyout>
        <Menu.Group>
          <Menu.GroupLabel className="px-2.5 pt-1.5 pb-2 text-sm font-semibold text-strong">{row.group.label}</Menu.GroupLabel>
          {row.items.map((item) => (
            <FlyoutLink key={item.id} href={hrefFor(item)} label={item.label} on={item.id === active} />
          ))}
        </Menu.Group>
      </Flyout>
    </Menu.Root>
  );
}

/** The active company, by its mark. With more than one, it opens the list to switch, as the full sidebar does. */
function RailBusiness({ company, companyId, businesses, onSwitch }: { company: string; companyId: string; businesses: BusinessOption[]; onSwitch: (companyId: string) => void }) {
  const frame = "flex min-h-16 items-center justify-center border-b border-border";
  if (businesses.length < 2) {
    return (
      <div className={frame}>
        <Tooltip label={company} offset={BESIDE}>
          <span role="img" aria-label={company} className={cell}>
            <LogoMark className="size-7 shrink-0" />
          </span>
        </Tooltip>
      </div>
    );
  }
  return (
    <div className={frame}>
      <Menu.Root modal={false}>
        <Menu.Trigger aria-label={`${company}. Switch company`} className={cn("hover:bg-muted", cell, ring)}>
          <LogoMark className="size-7 shrink-0" />
        </Menu.Trigger>
        <Flyout>
          <Menu.RadioGroup value={companyId} onValueChange={(next: string) => next !== companyId && onSwitch(next)}>
            {businesses.map((business) => (
              <Menu.RadioItem key={business.companyId} value={business.companyId} closeOnClick className={flyoutItem}>
                <span className="min-w-0 flex-1 break-words">{business.name}</span>
                {business.companyId === companyId ? <Check className="size-4 shrink-0 text-state-selected-ink" aria-hidden /> : null}
              </Menu.RadioItem>
            ))}
          </Menu.RadioGroup>
        </Flyout>
      </Menu.Root>
    </div>
  );
}

export function SidebarRail({
  company,
  companyId,
  businesses,
  onSwitchBusiness,
  persistent,
  shared,
  footer,
  active,
  facts,
  agentAccess,
  helpAttention,
  helpNews,
  scroller,
}: {
  company: string;
  companyId: string;
  businesses: BusinessOption[];
  onSwitchBusiness: (companyId: string) => void;
  /** What this person may see of each part, already decided by the sidebar. */
  persistent: readonly NavItem[];
  shared: readonly NavItem[];
  footer: readonly NavItem[];
  active: Active;
  facts?: SidebarFacts;
  agentAccess?: AgentAccess[] | "loading";
  helpAttention: number;
  helpNews: boolean;
  scroller: React.RefObject<HTMLDivElement | null>;
}) {
  const { limited, areas } = useOptionalCompany() ?? {};
  const help = useHelp();
  const built = (items: readonly NavItem[]) => items.filter((item) => hrefFor(item) !== null);
  const list = "grid justify-items-center gap-0.5";
  const helpBadge: Badge | null = helpAttention > 0 ? { kind: "attention", label: `${helpAttention} new`, count: helpAttention } : null;
  return (
    <TooltipProvider>
      <div data-testid="sidebar-rail" className="flex h-full min-h-0 w-(--app-sidebar-rail-width) flex-col">
        <RailBusiness company={company} companyId={companyId} businesses={businesses} onSwitch={onSwitchBusiness} />
        <nav aria-label="Main" className="flex min-h-0 flex-1 flex-col">
          {/* No scrollbar: it would take a quarter of the strip. The list fades at the bottom edge while there is more below it. */}
          <div ref={scroller} className="flex min-h-0 flex-1 [scrollbar-width:none] flex-col gap-2 overflow-y-auto overscroll-contain [mask-image:linear-gradient(to_bottom,black_calc(100%-1.75rem),transparent)] pt-2.5 pb-7 [&::-webkit-scrollbar]:hidden">
            <ul className={list} aria-label="Company-wide">
              {built(persistent).map((item) => (
                <li key={item.id}>
                  <RailItem item={item} on={active.item === item.id || (item.id === "home" && HOME_ITEMS.some((home) => home.id === active.item))} badge={item.id === "approvals" ? approvalsBadge(facts) : null} />
                </li>
              ))}
            </ul>
            {DEPARTMENTS.filter((department) => !areas || forAreas(agentsIn(department.id), areas).length > 0).map((department) => (
              <ul key={department.id} aria-label={`${department.label} agents`} className={cn(list, "mx-3 border-t border-border pt-2")}>
                {forAreas(forLimited(agentsIn(department.id), limited), areas).map((agent) => (
                  <li key={agent.id}>
                    <RailAgent agent={agent} active={active} facts={facts} access={agentAccess === undefined ? undefined : agentAccess === "loading" ? "loading" : (agentAccess.find((row) => row.agent === agent.id) ?? null)} />
                  </li>
                ))}
              </ul>
            ))}
            <ul className={cn(list, "mx-3 border-t border-border pt-2")} aria-label="Company">
              {companyRows(built(shared)).map((row) => (
                <li key={row.kind === "group" ? row.group.id : row.item.id}>{row.kind === "group" ? <RailGroup row={row} active={active.item} /> : <RailItem item={row.item} on={active.item === row.item.id} />}</li>
              ))}
            </ul>
          </div>
          <ul className={cn(list, "border-t border-border py-2.5")}>
            {built(footer).map((item) => (
              <li key={item.id}>
                {item.id === "help" && help ? (
                  <RailItem item={item} on={active.item === item.id} badge={helpBadge} news={helpNews ? NEWS_WORDS : null} onOpen={() => (help.open ? help.closeHelp() : help.openHelp())} expanded={help.open} launcher={help.launcher as React.Ref<HTMLAnchorElement>} />
                ) : (
                  <RailItem item={item} on={active.item === item.id} badge={item.id === "help" ? helpBadge : null} news={item.id === "help" && helpNews ? NEWS_WORDS : null} />
                )}
              </li>
            ))}
          </ul>
        </nav>
      </div>
    </TooltipProvider>
  );
}
