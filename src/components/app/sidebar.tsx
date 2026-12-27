"use client";

import { isLocked, LockMark, lockLabel, useUpgrade, type AgentAccess } from "@/components/app/billing/entitlements";
import Image from "next/image";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useId, useRef, useState } from "react";

import { mayDo, useOptionalCompany } from "@/components/app/company";
import { useCommandPalette } from "@/components/app/command-palette";
import { useHelp } from "@/components/app/help/context";
import { useNavOwner } from "@/components/app/nav-owner";

import { agentPortrait } from "@/components/app/agent";
import { LogoMark } from "@/components/brand/logo";
import { heading, MARK, row } from "@/components/app/nav-row";
import { companyRows, current, GROUP_ICON, ITEM_ICON, linked, NavBadge, NotBuilt, overviewOf, type BusinessOption } from "@/components/app/sidebar-parts";
import { SidebarRail } from "@/components/app/sidebar-rail";
import { useSidebarStore } from "@/components/app/sidebar-state";
import { Check, ChevronDown, ChevronRight, Sparkles } from "@/components/icons";
import { trayGroup, trayOn } from "@/components/ui/selection/tokens";
import { agentBadge, approvalsBadge, tabBadge, type SidebarFacts } from "@/lib/app/badges";
import { DEPARTMENTS, FOOTER_ITEMS, HOME_ITEMS, NAV_GROUPS, PERSISTENT_ITEMS, SHARED_ITEMS, type AgentId, type AgentNav, type Badge, type DepartmentId, type NavItem, type NavItemId, type Role } from "@/lib/app/navigation";
import {
  activeFor,
  agentsIn,
  disclosedTabs,
  hrefFor,
  mayShow,
  selectDepartment,
  shownDepartment,
  toggleAgent,
  forLimited,
} from "@/lib/app/navigation-helpers";
import { cn } from "@/lib/utils";

export { SidebarStateProvider } from "@/components/app/sidebar-state";
export type { BusinessOption };

// Everything below is drawn from src/lib/app/navigation.ts. This file adds only icons and markup.

// ── Rows ────────────────────────────────────────────────────────────────────────────────────────────

/*
 * Every row in the sidebar sits on the same columns, so icons, avatars, names, badges and arrows line up
 * whichever section or department they are in:
 *
 *   | 8px | 24px mark | 10px | name (and status beneath it) ……… | trailing: badge or 32px arrow |
 *
 * A work tab sits on a guide line drawn through the centre of the mark column, and its name starts where
 * an agent's name starts. The row and the mark column (row, MARK) are nav-row.ts, shared with HQ; INSET is the child inset.
 * A row's height is the density's navigation row (--density-nav: 36px comfortable, 32px compact), its label the
 * navigation type (14/20 at 520).
 */
/** The guide line sits under the middle of the mark column (8px padding + 12px). */
const GUIDE = "ml-5 border-l border-border";
/** A work tab's name starts in the name column: 8 + 24 + 10 = 42px from the row's edge, less the 21px guide. */
const INSET = "pl-[1.3125rem]";
const arrow =
  "inline-flex size-8 shrink-0 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-strong focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-brand-500";

/** The arrow that opens and closes a group. One icon, turned, so open and closed read as one control. */
function Disclosure({ open, controls, label, onToggle }: { open: boolean; controls: string; label: string; onToggle: () => void }) {
  return (
    <button type="button" onClick={onToggle} aria-expanded={open} aria-controls={controls} aria-label={label} className={arrow}>
      <ChevronRight className={cn("size-3.5 transition-transform duration-150 motion-reduce:transition-none", open && "rotate-90")} aria-hidden />
    </button>
  );
}

/**
 * A company-wide destination. One that is not built is listed and says so; it is not a link. `onOpen` makes a
 * plain click open a panel instead (Help & Support); a new-tab click still follows the link to the full page.
 */
function ItemRow({ item, active, badge, onNavigate, onOpen, expanded, launcher }: { item: NavItem; active: boolean; badge?: Badge | null; onNavigate?: () => void; onOpen?: () => void; expanded?: boolean; launcher?: React.Ref<HTMLAnchorElement> }) {
  const Icon = ITEM_ICON[item.id];
  const palette = useCommandPalette();
  const href = hrefFor(item);
  const inner = (
    <>
      <span className={MARK}>
        <Icon className={cn("size-[18px]", active && "text-state-selected-ink")} aria-hidden />
      </span>
      <span className="min-w-0 flex-1 truncate">{item.label}</span>
      {href === null ? <NotBuilt /> : badge ? <span className="flex max-w-[55%] min-w-0 justify-end">{<NavBadge badge={badge} />}</span> : null}
    </>
  );
  // Search has no page of its own; inside the workspace its row opens the command palette.
  if (item.id === "search" && palette && href === null)
    return (
      <button
        type="button"
        onClick={() => {
          onNavigate?.();
          palette.show();
        }}
        aria-haspopup="dialog"
        aria-keyshortcuts="Meta+K Control+K"
        className={cn(row, "w-full text-left", linked)}
      >
        <span className={MARK}>
          <Icon className="size-[18px]" aria-hidden />
        </span>
        <span className="min-w-0 flex-1 truncate">{item.label}</span>
      </button>
    );
  if (href === null) {
    return (
      <span className={cn(row, "text-muted-foreground/70")} aria-disabled="true">
        {inner}
      </span>
    );
  }
  return (
    <Link
      ref={launcher}
      href={href}
      onClick={(event) => {
        if (onOpen && !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey && event.button === 0) {
          event.preventDefault();
          onOpen();
        }
        onNavigate?.();
      }}
      aria-current={active ? "page" : undefined}
      aria-expanded={onOpen ? Boolean(expanded) : undefined}
      aria-controls={onOpen ? "help-support" : undefined}
      className={cn(row, active || expanded ? current : linked)}
    >
      {inner}
    </Link>
  );
}

/** A work tab, or any link listed inside a group. Same height, same inset, everywhere. */
function ChildRow({ href, label, on, onNavigate, trailing, ariaLabel, muted }: { href: string | null; label: string; on?: boolean; onNavigate?: () => void; trailing?: React.ReactNode; ariaLabel?: string; muted?: boolean }) {
  const classes = cn("relative flex min-h-8 min-w-0 items-center gap-2 rounded-md py-1.5 pr-2 text-xs", INSET);
  if (href === null) {
    return (
      <span className={cn(classes, "text-muted-foreground/70")} aria-disabled="true">
        <span className="min-w-0 flex-1 truncate">{label}</span>
        {trailing}
      </span>
    );
  }
  return (
    <Link
      href={href}
      onClick={onNavigate}
      aria-current={on ? "page" : undefined}
      aria-label={ariaLabel}
      className={cn(
        classes,
        "font-medium",
        // The active tab is marked on the guide line as well as by its fill, so it is found at a glance.
        on ? cn(current, "before:absolute before:inset-y-1.5 before:-left-px before:w-0.5 before:rounded-full before:bg-brand-500") : muted ? cn(linked, "text-muted-foreground/80") : linked,
      )}
    >
      {/* A long name wraps to a second line beside its badge instead of being cut; past two lines the tooltip has it. */}
      <span title={label} className="line-clamp-2 min-w-0 flex-1 leading-[1.125rem] break-words">{label}</span>
      {trailing}
    </Link>
  );
}

/**
 * One agent: a name that opens its overview, a separate arrow that only opens and closes its work tabs,
 * the tabs themselves, and one status beneath the name. The two controls never do each other's job, and
 * neither sits inside the other.
 */
function AgentRow({ agent, open, active, facts, access, onToggle, onNavigate }: { agent: AgentNav; open: boolean; active: { agent: AgentId | null; tab: string | null }; facts?: SidebarFacts; access?: AgentAccess | null | "loading"; onToggle: () => void; onNavigate?: () => void }) {
  const panel = useId();
  const upgrade = useUpgrade();
  // While the plan's answer loads, no agent is shown as available: a quiet row, not a link.
  if (access === "loading") {
    return (
      <li aria-busy="true">
        <span className={cn(row, "text-muted-foreground/70")}>
          <span className={MARK}>
            <Image src={agentPortrait(agent.id)} alt="" width={48} height={48} aria-hidden className="size-6 rounded-full object-cover opacity-50 ring-1 ring-border grayscale" />
          </span>
          <span className="truncate">{agent.label}</span>
        </span>
      </li>
    );
  }
  // Outside the plan: visible, greyed, with a lock and the plan that adds it. No activity, no tabs; opening it explains the upgrade.
  if (access && isLocked(access)) {
    return (
      <li>
        <button type="button" onClick={() => upgrade(access)} aria-label={`${agent.label}: ${lockLabel(access)}. Learn more`} className={cn(row, "w-full text-left text-muted-foreground hover:bg-state-hover focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-brand-500")}>
          <span className={MARK}>
            <Image src={agentPortrait(agent.id)} alt="" width={48} height={48} aria-hidden className="size-6 rounded-full object-cover opacity-55 ring-1 ring-border grayscale" />
          </span>
          <span className="grid min-w-0 flex-1 gap-1">
            <span className="truncate">{agent.label}</span>
            <span className="flex min-w-0">
              <LockMark access={access} />
            </span>
          </span>
          <span className="size-8 shrink-0" aria-hidden />
        </button>
      </li>
    );
  }
  const built = agent.workflow === "built";
  const overview = overviewOf(agent);
  const here = active.agent === agent.id;
  const onOverview = here && active.tab === null;
  const badge = built ? agentBadge(agent.id, facts) : null;
  const tabs = disclosedTabs(agent);
  const expandable = tabs.length > 0;
  // Included but not set up yet (Recruiter before its guided setup is finished): say so, never "active".
  const status = access?.state === "awaiting_setup" ? <span className="text-2xs leading-none font-medium text-state-selected-ink">Finish setup</span> : built ? badge ? <NavBadge badge={badge} /> : null : <span className="text-2xs leading-none font-medium text-state-selected-ink">Coming soon</span>;
  const name = (
    <>
      <span className={MARK}>
        <Image src={agentPortrait(agent.id)} alt="" width={48} height={48} aria-hidden className={cn("size-6 rounded-full object-cover ring-1", built ? "ring-brand-500/30" : "opacity-50 grayscale ring-border")} />
      </span>
      <span className="grid min-w-0 flex-1 gap-1">
        <span title={agent.description} className={cn("truncate", here && !onOverview && "font-semibold text-strong")}>{agent.label}</span>
        {status ? <span className="flex min-w-0">{status}</span> : null}
      </span>
    </>
  );
  return (
    <li>
      {/* The open overview fills the whole row, arrow column included, so the highlight reads as one line. */}
      <div className={cn("flex items-center gap-0.5 rounded-lg", onOverview && current)}>
        {overview ? (
          <Link href={overview} onClick={onNavigate} aria-current={onOverview ? "page" : undefined} className={cn(row, "flex-1", onOverview ? "text-state-selected-ink focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-brand-500" : linked)}>
            {name}
          </Link>
        ) : (
          // No overview page exists for this agent yet, so its name is not a link. It does not toggle the tabs either.
          <span className={cn(row, "flex-1", built ? "text-strong" : "text-muted-foreground/80")}>{name}</span>
        )}
        {expandable ? <Disclosure open={open} controls={panel} label={`${agent.label}’s work tabs`} onToggle={onToggle} /> : <span className="size-8 shrink-0" aria-hidden />}
      </div>
      {expandable && open ? (
        <ul id={panel} aria-label={`${agent.label}’s work tabs`} className={cn("mt-0.5 mb-1.5 grid gap-0.5", GUIDE)}>
          {tabs.map((tab) => {
            const href = hrefFor(tab);
            const mark = tabBadge(agent.id, tab.id, facts);
            return (
              <li key={tab.id}>
                <ChildRow
                  href={href}
                  label={tab.label}
                  on={here && active.tab === tab.id}
                  onNavigate={onNavigate}
                  muted={!built}
                  trailing={href === null ? <NotBuilt quiet={!built} /> : mark ? <span className="flex max-w-[60%] min-w-0 justify-end"><NavBadge badge={mark} /></span> : null}
                />
              </li>
            );
          })}
        </ul>
      ) : null}
    </li>
  );
}

/**
 * A sidebar group, such as Library: a name with no page of its own, holding company-wide items that keep their
 * own addresses. It opens by itself while one of its items is the current page, and closes only when asked.
 */
function GroupRow({ group, items, active, onNavigate }: { group: (typeof NAV_GROUPS)[number]; items: readonly NavItem[]; active: NavItemId | null; onNavigate?: () => void }) {
  const holds = items.some((item) => item.id === active);
  const [open, setOpen] = useState(holds);
  const [held, setHeld] = useState(holds);
  // Opening one of its items opens the group (adjusted while rendering, not in an effect).
  if (holds !== held) {
    setHeld(holds);
    if (holds) setOpen(true);
  }
  const panel = useId();
  const Icon = GROUP_ICON[group.id];
  return (
    <li>
      <button type="button" onClick={() => setOpen((before) => !before)} aria-expanded={open} aria-controls={panel} className={cn(row, "text-left", holds && !open ? current : linked)}>
        <span className={MARK}>
          <Icon className={cn("size-[18px]", holds && "text-state-selected-ink")} aria-hidden />
        </span>
        <span className="min-w-0 flex-1 truncate">{group.label}</span>
        <ChevronRight className={cn("size-3.5 shrink-0 transition-transform duration-150 motion-reduce:transition-none", open && "rotate-90")} aria-hidden />
      </button>
      {open ? (
        <ul id={panel} aria-label={group.label} className={cn("mt-0.5 mb-1.5 grid gap-0.5", GUIDE)}>
          {items.map((item) => (
            <li key={item.id}>
              <ChildRow href={hrefFor(item)} label={item.label} on={item.id === active} onNavigate={onNavigate} trailing={hrefFor(item) === null ? <NotBuilt /> : null} />
            </li>
          ))}
        </ul>
      ) : null}
    </li>
  );
}

/**
 * Chat, beside Inbox in the company-wide items. The name opens the conversation workspace; the separate arrow only shows and
 * hides previous chats, and never starts a new one. The list itself comes from the live record.
 */
function ChatRow({ item, active, onNavigate, sessions }: { item: NavItem; active: boolean; onNavigate?: () => void; sessions?: (onNavigate?: () => void) => React.ReactNode }) {
  const [open, setOpen] = useState(false);
  const panel = useId();
  const href = hrefFor(item) ?? item.path;
  return (
    <li>
      <div className={cn("flex items-center gap-0.5 rounded-lg", active && current)}>
        <Link href={href} onClick={onNavigate} aria-current={active ? "page" : undefined} className={cn(row, "flex-1", active ? "text-state-selected-ink focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-brand-500" : linked)}>
          <span className={MARK}>
            <Sparkles className={cn("size-[18px]", active && "text-state-selected-ink")} aria-hidden />
          </span>
          <span className="min-w-0 flex-1 truncate">{item.label}</span>
        </Link>
        {sessions ? <Disclosure open={open} controls={panel} label="Previous chats" onToggle={() => setOpen((before) => !before)} /> : null}
      </div>
      {open && sessions ? (
        <div id={panel} className={cn("mt-0.5 mb-1.5 py-0.5", GUIDE, INSET)}>
          {sessions(onNavigate)}
        </div>
      ) : null}
    </li>
  );
}

// ── Business selector ───────────────────────────────────────────────────────────────────────────────

/** The active cleaning company. Choosing another changes the whole workspace and its data. */
function BusinessSelector({ company, businesses, activeId, onSwitch }: { company: string; businesses: BusinessOption[]; activeId: string; onSwitch: (companyId: string) => void }) {
  const [open, setOpen] = useState(false);
  const menu = useId();
  const shell = useRef<HTMLDivElement>(null);
  const label = (
    <>
      <LogoMark className="size-7 shrink-0" />
      <span className="min-w-0 flex-1 text-left">
        {/* Two lines before it is cut short, and the full name in the tooltip: a long company name stays readable. */}
        <span title={company} className="line-clamp-2 text-sm leading-snug font-semibold break-words text-strong">
          {company}
        </span>
        <span className="block text-2xs text-muted-foreground">Selestial</span>
      </span>
    </>
  );
  // With one company there is nothing to choose, so it is shown and not offered as a control.
  if (businesses.length < 2) return <div className="flex min-h-16 items-center gap-2.5 border-b border-border px-[1.125rem] py-3">{label}</div>;
  return (
    <div
      ref={shell}
      className="relative border-b border-border px-3 py-2"
      onKeyDown={(event) => {
        if (event.key === "Escape") setOpen(false);
      }}
      onBlur={(event) => {
        if (!shell.current?.contains(event.relatedTarget as Node | null)) setOpen(false);
      }}
    >
      <button
        type="button"
        onClick={() => setOpen((before) => !before)}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={menu}
        className="flex min-h-12 w-full items-center gap-2.5 rounded-xl px-1.5 py-1.5 hover:bg-muted focus-visible:outline-2 focus-visible:outline-brand-500"
      >
        {label}
        <ChevronDown className="size-4 shrink-0 text-muted-foreground" aria-hidden />
      </button>
      {open ? (
        <ul id={menu} role="menu" aria-label="Switch company" className="absolute inset-x-3 top-full z-popover mt-1 grid max-h-[min(20rem,60dvh)] gap-0.5 overflow-y-auto rounded-xl border border-border bg-card p-1 shadow-lg">
          {businesses.map((business) => {
            const active = business.companyId === activeId;
            return (
              <li key={business.companyId} role="none">
                <button
                  type="button"
                  role="menuitemradio"
                  aria-checked={active}
                  onClick={() => {
                    setOpen(false);
                    if (!active) onSwitch(business.companyId);
                  }}
                  className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-sm text-strong hover:bg-muted focus-visible:outline-2 focus-visible:outline-brand-500"
                >
                  <span className="min-w-0 flex-1 break-words">{business.name}</span>
                  {active ? <Check className="size-4 shrink-0 text-state-selected-ink" aria-label="Current company" /> : null}
                </button>
              </li>
            );
          })}
        </ul>
      ) : null}
    </div>
  );
}

// ── Department tabs ─────────────────────────────────────────────────────────────────────────────────

/**
 * Choosing a department changes which agents are listed. It goes nowhere and filters nothing else. A
 * small mark shows which department holds the page that is open, so it can be found again after
 * browsing another department.
 */
function DepartmentTabs({ selected, onSelect, panelId, tabId, holdsCurrent }: { selected: DepartmentId; onSelect: (department: DepartmentId) => void; panelId: string; tabId: (department: DepartmentId) => string; holdsCurrent: DepartmentId | null }) {
  const refs = useRef<Record<string, HTMLButtonElement | null>>({});
  const go = (index: number) => {
    const next = DEPARTMENTS[(index + DEPARTMENTS.length) % DEPARTMENTS.length];
    onSelect(next.id);
    refs.current[next.id]?.focus();
  };
  const at = DEPARTMENTS.findIndex((department) => department.id === selected);
  return (
    <div
      role="tablist"
      aria-label="Department"
      className={cn(trayGroup, "flex flex-nowrap justify-self-stretch")}
      onKeyDown={(event) => {
        const keys: Record<string, number> = { ArrowRight: at + 1, ArrowLeft: at - 1, Home: 0, End: DEPARTMENTS.length - 1 };
        if (!(event.key in keys)) return;
        event.preventDefault();
        go(keys[event.key]);
      }}
    >
      {DEPARTMENTS.map((department) => {
        const on = department.id === selected;
        const here = holdsCurrent === department.id && !on;
        return (
          <button
            key={department.id}
            id={tabId(department.id)}
            ref={(node) => {
              refs.current[department.id] = node;
            }}
            type="button"
            role="tab"
            aria-selected={on}
            aria-controls={panelId}
            tabIndex={on ? 0 : -1}
            onClick={() => onSelect(department.id)}
            className={cn(
              "relative min-h-8 min-w-0 flex-auto truncate rounded-[var(--tray-item-radius)] px-2 text-xs font-medium focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-brand-500",
              on ? trayOn : "text-muted-foreground hover:text-strong",
            )}
          >
            {department.label}
            {here ? (
              <>
                <span className="absolute top-1 right-1 size-1.5 rounded-full bg-brand-500" aria-hidden />
                <span className="sr-only"> (the open page is here)</span>
              </>
            ) : null}
          </button>
        );
      })}
    </div>
  );
}

// ── The sidebar ─────────────────────────────────────────────────────────────────────────────────────

/**
 * Keeps the open page's link on screen. It scrolls only when that link is out of view, and only when
 * the page changes or the sidebar is collapsed or opened, so browsing the list never jumps back.
 */
function useActiveInView(container: React.RefObject<HTMLElement | null>, pathname: string, collapsed: boolean) {
  useEffect(() => {
    const frame = requestAnimationFrame(() => {
      const box = container.current;
      const link = box?.querySelector<HTMLElement>('[aria-current="page"], [aria-current="true"]');
      if (!box || !link) return;
      const outer = box.getBoundingClientRect();
      const inner = link.getBoundingClientRect();
      if (inner.top < outer.top || inner.bottom > outer.bottom) link.scrollIntoView({ block: "nearest" });
    });
    return () => cancelAnimationFrame(frame);
  }, [container, pathname, collapsed]);
}

/**
 * The sidebar, in its fixed order (SIDEBAR_SECTIONS): business, the company-wide shortcuts, the
 * department tabs with the agents they list directly beneath them, the shared records, and Settings.
 *
 * `onNavigate` is called when a destination is chosen, so a phone's drawer can close. Choosing a
 * department or pressing an agent's arrow does not call it.
 *
 * Collapsed, it is the strip of icons in sidebar-rail.tsx. The button that collapses it is in the page
 * header (shell.tsx), where a phone has its menu button.
 */
export function Sidebar({
  company,
  companyId,
  branch,
  businesses,
  onSwitchBusiness,
  role,
  facts,
  onNavigate,
  chatSessions,
  helpAttention = 0,
  recruiterOnly = false,
  agentAccess,
}: {
  company: string;
  companyId: string;
  /** Which branch is being looked at, in a company with several (branch-switch.tsx). */
  branch?: React.ReactNode;
  businesses: BusinessOption[];
  onSwitchBusiness: (companyId: string) => void;
  role: Role;
  /** The record's facts behind the badges. Undefined while loading: no badge is shown, never a guessed one. */
  facts?: SidebarFacts;
  onNavigate?: () => void;
  /** Previous chats under Chat, drawn by the caller from the live record. */
  chatSessions?: (onNavigate?: () => void) => React.ReactNode;
  /** Help & Support requests that need this person: a reply not yet read, or a question waiting on them. */
  helpAttention?: number;
  /** The plan opens Recruiter alone: start on Team, and say which agents need Operate. */
  recruiterOnly?: boolean;
  /** Each agent's state from the one entitlement policy (billing.entitlements). Undefined while it loads. */
  agentAccess?: AgentAccess[] | "loading";
}) {
  const pathname = usePathname();
  const help = useHelp();
  const { state, update } = useSidebarStore();
  // A page whose address serves two tabs (the Sales workspace) says which one it is.
  const owner = useNavOwner();
  const active = activeFor(pathname, owner);
  const ids = useId();
  const panelId = `${ids}-agents`;
  const tabId = (department: DepartmentId) => `${ids}-tab-${department}`;
  const department = shownDepartment(state, recruiterOnly);
  const scroller = useRef<HTMLDivElement>(null);
  // Collapsing is for the sidebar beside the page. In the phone's drawer (which closes when a destination is
  // chosen, so it passes onNavigate) the whole list is always shown.
  const collapsed = state.collapsed === true && !onNavigate;
  useActiveInView(scroller, pathname, collapsed);
  // Showing a link is a courtesy. Whether a person may read or change anything is decided in Convex.
  const { workflowPowers: powers, limited } = useOptionalCompany() ?? {};
  // Workflows follows what the Owner let this person do with them, which may differ from their role.
  const shown = (items: readonly NavItem[]) => forLimited(items, limited).filter((item) => (item.id === "workflows" ? mayDo({ role, workflowPowers: powers }, "view") : mayShow(item, role)));

  if (collapsed) {
    return (
      <SidebarRail
        company={company}
        companyId={companyId}
        businesses={businesses}
        onSwitchBusiness={onSwitchBusiness}
        persistent={shown(PERSISTENT_ITEMS)}
        shared={shown(SHARED_ITEMS)}
        footer={shown(FOOTER_ITEMS)}
        active={active}
        facts={facts}
        agentAccess={agentAccess}
        helpAttention={helpAttention}
        scroller={scroller}
      />
    );
  }
  return (
    <div className="flex h-full min-h-0 flex-col">
      <BusinessSelector company={company} businesses={businesses} activeId={companyId} onSwitch={onSwitchBusiness} />
      {branch}

      <nav aria-label="Main" className="flex min-h-0 flex-1 flex-col">
        <div ref={scroller} className="flex min-h-0 flex-1 flex-col gap-5 overflow-y-auto overscroll-contain px-3 pt-3 pb-3">
          <ul className="grid gap-0.5" aria-label="Company-wide">
            {shown(PERSISTENT_ITEMS).map((item) =>
              item.id === "chat" ? (
                <ChatRow key={item.id} item={item} active={active.item === item.id} onNavigate={onNavigate} sessions={chatSessions} />
              ) : (
                <li key={item.id}>
                  {/* Reports and anything else reached from Home highlight Home. */}
                  <ItemRow item={item} active={active.item === item.id || (item.id === "home" && HOME_ITEMS.some((home) => home.id === active.item))} badge={item.id === "approvals" ? approvalsBadge(facts) : null} onNavigate={onNavigate} />
                </li>
              ),
            )}
          </ul>

          <section aria-labelledby={`${ids}-agents-heading`} className="grid gap-2">
            <h2 id={`${ids}-agents-heading`} className={heading}>
              Agents
            </h2>
            <DepartmentTabs selected={department} onSelect={(next) => update((before) => selectDepartment(before, next))} panelId={panelId} tabId={tabId} holdsCurrent={active.department} />
            <ul id={panelId} role="tabpanel" aria-labelledby={tabId(department)} className="grid gap-0.5">
              {forLimited(agentsIn(department), limited).map((agent) => (
                <AgentRow
                  key={agent.id}
                  agent={agent}
                  open={state.expanded.includes(agent.id)}
                  active={active}
                  facts={facts}
                  access={agentAccess === undefined ? undefined : agentAccess === "loading" ? "loading" : (agentAccess.find((row) => row.agent === agent.id) ?? null)}
                  onToggle={() => update((before) => toggleAgent(before, agent.id))}
                  onNavigate={onNavigate}
                />
              ))}
            </ul>
          </section>

          <section aria-labelledby={`${ids}-company-heading`} className="grid gap-2">
            <h2 id={`${ids}-company-heading`} className={heading}>
              Company
            </h2>
            <ul className="grid gap-0.5">
              {companyRows(shown(SHARED_ITEMS)).map((entry) =>
                entry.kind === "group" ? (
                  <GroupRow key={entry.group.id} group={entry.group} items={entry.items} active={active.item} onNavigate={onNavigate} />
                ) : (
                  <li key={entry.item.id}>
                    <ItemRow item={entry.item} active={active.item === entry.item.id} onNavigate={onNavigate} />
                  </li>
                ),
              )}
            </ul>
          </section>
        </div>

        {/* Help & Support and Settings stay in reach at the bottom, whatever is open above them. */}
        <ul className="grid gap-0.5 border-t border-border px-3 py-2.5">
          {shown(FOOTER_ITEMS).map((item) => (
            <li key={item.id}>
              {item.id === "help" && help ? (
                <ItemRow
                  item={item}
                  active={active.item === item.id}
                  badge={helpAttention > 0 ? { kind: "attention", label: `${helpAttention} new`, count: helpAttention } : null}
                  onOpen={() => (help.open ? help.closeHelp() : help.openHelp())}
                  expanded={help.open}
                  launcher={help.launcher as React.Ref<HTMLAnchorElement>}
                  onNavigate={onNavigate}
                />
              ) : (
                <ItemRow item={item} active={active.item === item.id} badge={item.id === "help" && helpAttention > 0 ? { kind: "attention", label: `${helpAttention} new`, count: helpAttention } : null} onNavigate={onNavigate} />
              )}
            </li>
          ))}
        </ul>
      </nav>
    </div>
  );
}
