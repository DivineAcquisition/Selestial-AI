"use client";

import { agentTint } from "@/components/app/agent-panel";
import { BookOpen, BroomIcon, BuildingsIcon, ChatIcon, CircleDashed, DashboardIcon, FileText, GearIcon, GiftIcon, Hand, HouseIcon, InsightsIcon, LifeBuoy, LightningIcon, PriceTagIcon, RepeatIcon, ScheduleIcon, SirenIcon, Sparkles, Wallet, Workflow, type LucideIcon } from "@/components/icons";
import { NAV_GROUPS, type AgentNav, type Badge, type NavGroupId, type NavItem, type NavItemId } from "@/lib/app/navigation";
import { hrefFor } from "@/lib/app/navigation-helpers";
import { cn } from "@/lib/utils";

// What the full sidebar (sidebar.tsx) and the collapsed one (sidebar-rail.tsx) share, so they never disagree.

export const ITEM_ICON: Record<NavItemId, LucideIcon> = {
  home: DashboardIcon,
  approvals: Hand,
  calendar: ScheduleIcon,
  inbox: ChatIcon,
  chat: Sparkles,
  services: PriceTagIcon,
  customers: HouseIcon,
  recurring: RepeatIcon,
  buildings: BuildingsIcon,
  agreements: FileText,
  knowledge: BookOpen,
  cleaners: BroomIcon,
  finance: Wallet,
  workflows: Workflow,
  reports: InsightsIcon,
  help: LifeBuoy,
  referrals: GiftIcon,
  settings: GearIcon,
};

export const GROUP_ICON: Record<NavGroupId, LucideIcon> = { library: BookOpen };

export type BusinessOption = { companyId: string; name: string };

export { current, linked } from "@/components/app/nav-row";

const BADGE: Record<Badge["kind"], { icon: LucideIcon; tone: string; word: string }> = {
  urgent: { icon: SirenIcon, tone: "bg-status-danger-soft text-status-danger", word: "Urgent" },
  // Violet, with an edge so it still reads as a badge on the chosen row, which is violet too.
  decision: { icon: Hand, tone: "bg-brand-500/14 text-state-selected-ink ring-1 ring-brand-500/25 ring-inset", word: "Needs your decision" },
  attention: { icon: CircleDashed, tone: "bg-status-info-soft text-status-info", word: "To look at" },
  working: { icon: LightningIcon, tone: "bg-surface-secondary text-fg-secondary", word: "In progress" },
};

/** An agent's badge is the agent's colour, stronger when it waits on a person. Something urgent is red whoever it is about. */
const inColours = (badge: Badge, agent: string | undefined) => (agent && badge.kind !== "urgent" ? agentTint(agent, badge.kind === "decision") : undefined);

/** The same badge on the collapsed sidebar: a count on the icon's corner. Its words are in the row's name and tooltip. */
export function BadgeCount({ badge, agent }: { badge: Badge; agent?: string }) {
  const counted = badge.count !== undefined && badge.count > 0;
  return (
    // On a solid base: the soft colours are see-through in the dark theme, and a portrait behind a number hides it.
    <span aria-hidden data-testid="badge-count" className="absolute -top-0.5 right-0 rounded-full bg-card ring-2 ring-card">
      <span className={cn("flex h-4 min-w-4 items-center justify-center rounded-full px-1 text-2xs leading-none font-semibold tabular-nums", BADGE[badge.kind].tone)} style={inColours(badge, agent)}>
        {counted ? (badge.count! > 99 ? "99+" : badge.count) : <span className="size-1.5 rounded-full bg-current" />}
      </span>
    </span>
  );
}

/** What the quiet dot on Help & Support says to a screen reader. */
export const NEWS_WORDS = "What’s new has an update";

/** Something to read when there's time. It counts nothing and asks for nothing, so it is a dot and never a badge. */
export function NewsDot({ words, className }: { words: string; className?: string }) {
  return (
    <span data-testid="news-dot" className={cn("inline-flex shrink-0", className)}>
      <span aria-hidden className="size-1.5 rounded-full bg-brand-500" />
      <span className="sr-only">{words}</span>
    </span>
  );
}

/** What a badge says in full: "Needs your decision: 3 for you". */
export const badgeWords = (badge: Badge): string => `${BADGE[badge.kind].word}: ${badge.label}`;

/**
 * A badge is words with an icon. The color only reinforces what the words already say. It never grows
 * past its row: a long label is cut short on screen, and the whole label stays in its accessible name and
 * its tooltip. One about an agent (`agent`) is in that agent's own colours, as on its portrait.
 */
export function NavBadge({ badge, agent }: { badge: Badge; agent?: string }) {
  const look = BADGE[badge.kind];
  const Icon = look.icon;
  return (
    <span title={badge.label} className={cn("inline-flex max-w-full min-w-0 items-center gap-1 rounded-full px-2 py-1 text-2xs leading-none font-medium", look.tone)} style={inColours(badge, agent)}>
      <Icon className="size-3 shrink-0" aria-hidden />
      <span className="sr-only">{look.word}: </span>
      <span className="min-w-0 truncate">{badge.label}</span>
    </span>
  );
}

export function NotBuilt({ quiet }: { quiet?: boolean }) {
  return quiet ? <span className="sr-only"> (not built yet)</span> : <span className="shrink-0 rounded-full border border-dashed border-border px-1.5 py-0.5 text-2xs leading-none font-medium whitespace-nowrap text-muted-foreground">Not built yet</span>;
}

/**
 * Where an agent's name leads: its overview, or its coming-soon page while it is not released. Null when it has
 * neither, and then its name is not a link.
 */
export function overviewOf(agent: AgentNav): string | null {
  const { availability, path } = agent.overview;
  return hrefFor(agent.overview) ?? (availability.status === "planned" && availability.notice === true ? path : null);
}

export type CompanyRow = { kind: "item"; item: NavItem } | { kind: "group"; group: (typeof NAV_GROUPS)[number]; items: NavItem[] };

/** The company-wide items in their order, with grouped items drawn once, under their group, where the first of them stands. */
export function companyRows(items: readonly NavItem[]): CompanyRow[] {
  const rows: CompanyRow[] = [];
  for (const item of items) {
    const group = NAV_GROUPS.find((row) => row.id === item.group);
    if (!group) {
      rows.push({ kind: "item", item });
      continue;
    }
    const existing = rows.find((row) => row.kind === "group" && row.group.id === group.id);
    if (existing && existing.kind === "group") existing.items.push(item);
    else rows.push({ kind: "group", group, items: [item] });
  }
  return rows;
}
