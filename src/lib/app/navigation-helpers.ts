/**
 * Everything the sidebar, breadcrumbs and deep links need, derived from the one definition in
 * navigation.ts. These are pure functions: no React, no storage, no network. The future sidebar
 * component calls them; it does not re-implement them.
 */
import { holds } from "../../../convex/lib/finance/authority";
import {
  AGENT_IDS,
  AGENTS,
  BADGE_KINDS,
  DEFAULT_DEPARTMENT,
  DEPARTMENT_IDS,
  DEPARTMENTS,
  LANDING_PATH,
  NAV_GROUPS,
  NAV_ITEMS,
  type AgentId,
  type AgentNav,
  type Badge,
  type DepartmentId,
  type Destination,
  type NavItem,
  type Role,
  type WorkTab,
} from "./navigation";

// ── Lookups ─────────────────────────────────────────────────────────────────────────────────────────

export function agentsIn(department: DepartmentId): AgentNav[] {
  return AGENTS.filter((agent) => agent.department === department);
}

export function agentById(id: string): AgentNav | undefined {
  return AGENTS.find((agent) => agent.id === id);
}

export function departmentOf(agent: AgentId): DepartmentId {
  return AGENTS.find((row) => row.id === agent)!.department;
}

export function departmentLabel(id: DepartmentId): string {
  return DEPARTMENTS.find((department) => department.id === id)!.label;
}

/** Every destination in the plan, with a stable id: "home", "dispatch", "dispatch.schedule". */
export function allDestinations(): { id: string; label: string; destination: Destination }[] {
  return [
    ...NAV_ITEMS.map((item) => ({ id: item.id as string, label: item.label, destination: item as Destination })),
    ...AGENTS.flatMap((agent) => [
      { id: agent.id as string, label: agent.label, destination: agent.overview },
      ...agent.tabs.map((tab) => ({ id: `${agent.id}.${tab.id}`, label: `${agent.label} › ${tab.label}`, destination: tab as Destination })),
    ]),
  ];
}

/**
 * The work tabs listed beneath an agent in the sidebar. A released agent lists all of them, and marks any
 * not built yet. An agent that is not released lists only the tabs that really open a page: every other
 * tab would lead to the same coming-soon page its name already opens, so they are left out. An empty
 * list means the agent has nothing to expand. Where Prospector's five views are on (`views`), its conversations have the name their tab has.
 */
export function disclosedTabs(agent: AgentNav, views = false): WorkTab[] {
  if (agent.workflow === "built") return agent.tabs.map((tab) => (views && agent.id === "prospector" && tab.id === "conversations" ? { ...tab, label: "Replies" } : tab));
  return agent.tabs.filter((tab) => hrefFor(tab) !== null);
}

// ── Availability and access ─────────────────────────────────────────────────────────────────────────

/**
 * Where a link to this destination should go today. Null means it is not built and must not be linked
 * as if it worked: the sidebar shows it as "not built yet" instead.
 */
export function hrefFor(destination: Destination): string | null {
  const { availability } = destination;
  if (availability.status === "live") return destination.path;
  if (availability.status === "interim") return availability.servedBy;
  return null;
}

/**
 * The link for a destination named by its id ("approvals", "dispatch.schedule"). Every link in the app
 * to a navigation destination comes through here, so a page that moves is changed in one place.
 */
export function linkTo(id: string): string | null {
  const found = allDestinations().find((row) => row.id === id);
  return found ? hrefFor(found.destination) : null;
}

const ROLE_RANK: Record<Role, number> = { office: 0, manager: 1, owner: 2 };

/**
 * Whether to show a destination to someone with this role. Showing or hiding a link is a courtesy.
 * It is not authorization: Convex checks every read and write, whatever the sidebar shows.
 * An undecided destination is shown to the Owner only until the owner decides.
 *
 * A paused agent is deliberately not an input: its records stay reachable while it is paused.
 */
/** Whether this person's menu and search hold the destination. Revenue is the Owner's and whoever they gave it to by name. */
export function maySee(destination: Destination & { id: string }, viewer: { role: Role; areas?: readonly string[]; limited?: boolean }): boolean {
  if (destination.id === "finance") return holds({ role: viewer.role, member: { areas: viewer.areas, scope: viewer.limited } }, "read");
  return mayShow(destination, viewer.role);
}

export function mayShow(destination: Destination, role: Role): boolean {
  if (destination.minimumRole === "undecided") return role === "owner";
  return ROLE_RANK[role] >= ROLE_RANK[destination.minimumRole];
}

// ── Resolving a path ────────────────────────────────────────────────────────────────────────────────

export type Resolved =
  | { kind: "item"; item: NavItem }
  | { kind: "agent"; agent: AgentNav; tab: null }
  | { kind: "agent"; agent: AgentNav; tab: WorkTab };

const clean = (pathname: string) => {
  const path = pathname.split(/[?#]/)[0].replace(/\/+$/, "");
  return path === "" ? "/" : path;
};
const under = (path: string, base: string) => path === base || path.startsWith(`${base}/`);

/**
 * What a path is, according to the definition. A destination's own path is tried first, most specific
 * first, so a record page beneath a tab still highlights that tab. An existing page that serves exactly
 * one destination in the meantime resolves to that destination. A page that serves several (Records
 * serves both Customers & Properties and Cleaners) resolves to nothing, so neither is wrongly highlighted.
 */
export function resolvePath(pathname: string): Resolved | null {
  const path = clean(pathname);
  const candidates: { base: string; resolved: Resolved }[] = [];
  for (const agent of AGENTS) {
    candidates.push({ base: agent.overview.path, resolved: { kind: "agent", agent, tab: null } });
    for (const tab of agent.tabs) candidates.push({ base: tab.path, resolved: { kind: "agent", agent, tab } });
  }
  for (const item of NAV_ITEMS) {
    candidates.push({ base: item.path, resolved: { kind: "item", item } });
    for (const also of item.alsoAt ?? []) candidates.push({ base: also, resolved: { kind: "item", item } });
  }

  const own = candidates.filter((candidate) => (candidate.base === "/app" ? path === "/app" : under(path, candidate.base))).sort((a, b) => b.base.length - a.base.length)[0];
  if (own) return own.resolved;

  const serving = candidates.filter(({ resolved }) => {
    const destination: Destination = resolved.kind === "item" ? resolved.item : (resolved.tab ?? resolved.agent.overview);
    return destination.availability.status === "interim" && under(path, destination.availability.servedBy);
  });
  return serving.length === 1 ? serving[0].resolved : null;
}

/**
 * What a page says it belongs to when its address cannot: the Sales workspace serves both Internal Booking
 * and Quotes & Proposals from one route, and only the draft knows which. It is a hint, never an override: it
 * counts only on a page that already resolves to that agent with no tab of its own, and only for a tab the
 * agent has. Anywhere else it is ignored, so a stale hint can never highlight the wrong place.
 */
export type NavOwner = { agent: AgentId; tab: string };

function withOwner(resolved: Resolved | null, owner: NavOwner | null | undefined): Resolved | null {
  if (!resolved || !owner || resolved.kind !== "agent" || resolved.tab !== null || resolved.agent.id !== owner.agent) return resolved;
  const tab = resolved.agent.tabs.find((row) => row.id === owner.tab);
  return tab ? { kind: "agent", agent: resolved.agent, tab } : resolved;
}

/** The exact thing to highlight for a path: one company-wide item, or one agent and at most one of its tabs. */
export function activeFor(pathname: string, owner?: NavOwner | null): { item: NavItem["id"] | null; agent: AgentId | null; tab: string | null; department: DepartmentId | null } {
  const resolved = withOwner(resolvePath(pathname), owner);
  if (!resolved) return { item: null, agent: null, tab: null, department: null };
  if (resolved.kind === "item") return { item: resolved.item.id, agent: null, tab: null, department: null };
  return { item: null, agent: resolved.agent.id, tab: resolved.tab?.id ?? null, department: resolved.agent.department };
}

export type Crumb = { label: string; href: string | null };

/**
 * The trail for a path: "Operations › Dispatch › Schedule", or just "Approvals". A department has no
 * page of its own, so its crumb is never a link.
 */
export function breadcrumbsFor(pathname: string, owner?: NavOwner | null): Crumb[] {
  const resolved = withOwner(resolvePath(pathname), owner);
  if (!resolved) return [];
  if (resolved.kind === "item") {
    const item = { label: resolved.item.label, href: hrefFor(resolved.item) };
    // A grouped item sits under its group's name, which has no page; one reached from Home sits under Home.
    const group = NAV_GROUPS.find((row) => row.id === resolved.item.group);
    if (group) return [{ label: group.label, href: null }, item];
    if (resolved.item.section === "home") return [{ label: "Home", href: LANDING_PATH }, item];
    return [item];
  }
  const trail: Crumb[] = [
    { label: departmentLabel(resolved.agent.department), href: null },
    { label: resolved.agent.label, href: hrefFor(resolved.agent.overview) },
  ];
  if (resolved.tab) trail.push({ label: resolved.tab.label, href: hrefFor(resolved.tab) });
  return trail;
}

// ── Sidebar state ───────────────────────────────────────────────────────────────────────────────────

/** What the sidebar remembers. Kept per person and per company. */
export type SidebarState = {
  /** The department tab that is selected. It only chooses which agents are listed. */
  department: DepartmentId;
  /** The agents whose tabs are open. Any number may be open at once. */
  expanded: AgentId[];
  /** The department was picked by the person, or by a page they opened, rather than left at the default. */
  chosen?: true;
  /** The sidebar is folded to its strip of icons. Only on a desk: the phone's drawer is always the full list. */
  collapsed?: true;
};

export function initialSidebarState(): SidebarState {
  return { department: DEFAULT_DEPARTMENT, expanded: [] };
}

/** Where the state is kept in the browser: one entry for each person in each company. */
export function sidebarStorageKey(userId: string, companyId: string): string {
  return `selestial.sidebar:${userId}:${companyId}`;
}

/** Reads stored state. Anything missing, malformed or naming something that no longer exists falls back safely. */
export function parseSidebarState(raw: string | null | undefined): SidebarState {
  const fallback = initialSidebarState();
  if (!raw) return fallback;
  try {
    const value = JSON.parse(raw) as { department?: unknown; expanded?: unknown; chosen?: unknown; collapsed?: unknown };
    const department = (DEPARTMENT_IDS as readonly unknown[]).includes(value.department) ? (value.department as DepartmentId) : fallback.department;
    const expanded = Array.isArray(value.expanded) ? AGENT_IDS.filter((id) => (value.expanded as unknown[]).includes(id)) : [];
    return { department, expanded, ...(value.chosen === true ? { chosen: true as const } : {}), ...(value.collapsed === true ? { collapsed: true as const } : {}) };
  } catch {
    return fallback;
  }
}

export function serializeSidebarState(state: SidebarState): string {
  return JSON.stringify(state);
}

/**
 * Choosing a department tab. It changes which agents are listed and nothing else: the page the person
 * is on stays where it is, and the caller must not navigate.
 */
export function selectDepartment(state: SidebarState, department: DepartmentId): SidebarState {
  return { ...state, department, chosen: true };
}

/**
 * The department tab to show. A company whose plan opens Recruiter alone starts on Team, where Recruiter
 * is, until the person picks another tab or opens another department's page.
 */
export function shownDepartment(state: SidebarState, recruiterOnly: boolean): DepartmentId {
  return recruiterOnly && !state.chosen ? "team" : state.department;
}

/**
 * The arrow beside an agent's name. It opens or closes that agent's tabs and never navigates. Opening
 * one agent leaves the others as they are.
 */
export function toggleAgent(state: SidebarState, agent: AgentId): SidebarState {
  const open = state.expanded.includes(agent);
  return { ...state, expanded: open ? state.expanded.filter((id) => id !== agent) : AGENT_IDS.filter((id) => id === agent || state.expanded.includes(id)) };
}

/** Folding the sidebar to its strip of icons, or opening it again. The department and the open agents are kept. */
export function toggleCollapsed(state: SidebarState): SidebarState {
  const { collapsed, ...rest } = state;
  return collapsed ? rest : { ...rest, collapsed: true };
}

/**
 * Arriving at a page, by a click or a deep link. If the page belongs to an agent, that agent's
 * department is selected and the agent is opened, so the active tab is on screen. Any other page leaves
 * the sidebar as the person left it.
 */
export function syncToPath(state: SidebarState, pathname: string): SidebarState {
  const { agent, department } = activeFor(pathname);
  if (!agent || !department) return state;
  if (state.department === department && state.expanded.includes(agent)) return state;
  return { ...state, department, expanded: AGENT_IDS.filter((id) => id === agent || state.expanded.includes(id)), chosen: true };
}

// ── Badges ──────────────────────────────────────────────────────────────────────────────────────────

/**
 * The one badge to show when several apply. Something urgent, then a decision that is needed, then
 * something to look at, and only then "working". A general working indicator never hides a problem.
 */
export function topBadge(badges: readonly Badge[]): Badge | null {
  const shown = badges.filter((badge) => badge.label.trim() !== "");
  if (shown.length === 0) return null;
  return [...shown].sort((a, b) => BADGE_KINDS.indexOf(a.kind) - BADGE_KINDS.indexOf(b.kind))[0];
}

/**
 * What someone limited to some branches or sites isn't shown, because it covers every branch and Convex refuses them there
 * (docs/commercial/06-branches.md). Leaving it out is a courtesy.
 */
const WHOLE_COMPANY = new Set(["chat", "workflows", "marketing", "prospector", "recruiter"]);
export const forLimited = <T extends { id: string }>(rows: readonly T[], limited: boolean | undefined): readonly T[] => (limited ? rows.filter((row) => !WHOLE_COMPANY.has(row.id)) : rows);

/** What is for doing day-to-day work. Someone who may only look at it keeps the records (clients, cleaners, the calendar) and not these. */
const DOES_WORK = new Set<string>(["inbox", "workflows", "knowledge", ...AGENTS.map((agent) => agent.id).filter((id) => id !== "recruiter")]);
/** What the areas the Owner gave someone leave out of their menu and search (convex/lib/areas.ts). No areas set: nothing. */
export const forAreas = <T extends { id: string }>(rows: readonly T[], areas: readonly string[] | undefined): readonly T[] =>
  areas ? rows.filter((row) => (row.id === "recruiter" ? areas.includes("recruiting") : row.id === "reports" ? areas.includes("reporting") : areas.includes("operations") || !DOES_WORK.has(row.id))) : rows;

/** The area a page is in, when it is one that can be left out: its reads are refused, so the page says so instead of failing. */
export function areaOfPath(pathname: string): "recruiting" | "reporting" | null {
  const under = (base: string) => pathname === base || pathname.startsWith(`${base}/`);
  if (["/app/agents/recruiter", "/app/recruiter-setup", "/app/settings/recruiting"].some(under)) return "recruiting";
  return under("/app/reports") ? "reporting" : null;
}

/** Pages of day-to-day work, where someone who may only look is told so. */
export function isWorkPath(pathname: string): boolean {
  return areaOfPath(pathname) === null && ["/app/agents", "/app/agreements", "/app/buildings", "/app/calendar", "/app/cleaners", "/app/clients", "/app/inbox", "/app/knowledge", "/app/services", "/app/workflows"].some((base) => pathname === base || pathname.startsWith(`${base}/`));
}
