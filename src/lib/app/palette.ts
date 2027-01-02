/**
 * What the command palette (components/app/command-palette.tsx) may offer this person: the destinations the sidebar
 * shows them, and nothing it does not. Pure, so what is hidden can be tested without a page. Hiding is a courtesy, as
 * everywhere in navigation: Convex checks every read and write whatever is listed here.
 */
import type { WorkflowPower } from "../../../convex/lib/workflows/powers";
import { AGENTS, NAV_ITEMS, type AgentId, type Role } from "./navigation";
import { departmentLabel, disclosedTabs, forAreas, forLimited, maySee, hrefFor, mayShow } from "./navigation-helpers";
import { searchSections, sectionsFor } from "./settings";

export type Viewer = {
  role: Role;
  /** Limited to some branches or sites: what covers the whole company is left out. */
  limited?: boolean;
  /** The areas the Owner gave them; absent, every one. */
  areas?: readonly string[];
  workflowPowers?: readonly WorkflowPower[];
  /** What the plan includes. Undefined while it isn't known: until then no agent is offered. */
  access?: readonly { agent: string; state: string }[];
  /** Prospector's five views are on for this company, so its pages have the names their tabs have. */
  prospectorViews?: boolean;
};
export type PaletteDestination = { key: string; label: string; hint: string; href: string; agent: AgentId | null; words: string };

const OUTSIDE_PLAN = new Set(["upgrade", "waitlist", "unavailable", "needs_plan"]);

/** The agents this company's plan runs. One outside it has its own place, the sidebar's lock, and is left out here. */
export function agentsFor(viewer: Viewer): typeof AGENTS[number][] {
  if (!viewer.access) return [];
  return forAreas(forLimited(AGENTS, viewer.limited), viewer.areas).filter((agent) => {
    const row = viewer.access!.find((each) => each.agent === agent.id);
    return row !== undefined && !OUTSIDE_PLAN.has(row.state);
  });
}

/** Whether every word typed is somewhere in the text, in any order. */
export function matchesWords(query: string, text: string): boolean {
  const haystack = text.toLowerCase();
  return query.toLowerCase().split(/\s+/).filter(Boolean).every((word) => haystack.includes(word));
}

/** Every page this person can open by name, in the sidebar's order. A page that isn't built is never listed. */
export function destinationsFor(viewer: Viewer, mayViewWorkflows: boolean): PaletteDestination[] {
  const company = forAreas(forLimited(NAV_ITEMS, viewer.limited), viewer.areas).flatMap((item): PaletteDestination[] => {
    const href = hrefFor(item);
    const allowed = item.id === "workflows" ? mayViewWorkflows : maySee(item, viewer);
    return href && allowed ? [{ key: item.id, label: item.label, hint: "", href, agent: null, words: `${item.label} ${item.purpose}` }] : [];
  });
  const agents = agentsFor(viewer).flatMap((agent): PaletteDestination[] => {
    const home = hrefFor(agent.overview);
    const place = departmentLabel(agent.department);
    return [
      ...(home && mayShow(agent.overview, viewer.role) ? [{ key: agent.id, label: agent.label, hint: place, href: home, agent: agent.id, words: `${agent.label} ${place} agent` }] : []),
      ...disclosedTabs(agent, viewer.prospectorViews).flatMap((tab) => {
        const href = hrefFor(tab);
        return href && mayShow(tab, viewer.role) ? [{ key: `${agent.id}.${tab.id}`, label: tab.label, hint: agent.label, href, agent: agent.id, words: `${tab.label} ${agent.label} ${place}` }] : [];
      }),
    ];
  });
  return [...company, ...agents];
}

/** The best matches first: a name that starts with what was typed, then a name that holds it, then its description. */
export function findDestinations(all: readonly PaletteDestination[], query: string, limit = 8): PaletteDestination[] {
  const typed = query.trim().toLowerCase();
  if (!typed) return all.filter((row) => !row.key.includes(".")).slice(0, limit);
  const rank = (row: PaletteDestination) => (row.label.toLowerCase().startsWith(typed) ? 0 : matchesWords(typed, `${row.label} ${row.hint}`) ? 1 : 2);
  return all
    .filter((row) => matchesWords(typed, row.words))
    .map((row, index) => ({ row, index, rank: rank(row) }))
    .sort((a, b) => a.rank - b.rank || a.index - b.index)
    .slice(0, limit)
    .map(({ row }) => row);
}

/** Settings sections by name or keyword, only once something is typed. */
export function findSettings(viewer: Viewer, query: string, limit = 3): PaletteDestination[] {
  if (query.trim().length < 2) return [];
  return searchSections(query, sectionsFor(viewer.role))
    .slice(0, limit)
    .map((section) => ({ key: `settings.${section.id}`, label: section.label, hint: "Settings", href: section.path, agent: null, words: "" }));
}

/** A request for who is free: "available cleaners", "who's free tomorrow". */
export function asksWhoIsFree(query: string): "today" | "tomorrow" | null {
  const typed = query.toLowerCase();
  if (!/\b(free|available|availability)\b/.test(typed) || !/\b(cleaner|cleaners|team|who|whos|who's|anyone|crew)\b/.test(typed)) return null;
  return /\btoday\b/.test(typed) ? "today" : "tomorrow";
}

/** The window the "who is free" link opens on. It is a filter the page shows and the person can change. */
export const FREE_WINDOW = { from: "09:00", to: "13:00", words: "9 AM–1 PM" } as const;
/** The Cleaners page's own availability filter (cleaners/directory.tsx `avail`), for a local date. */
export const dayAfter = (date: string) => new Date(Date.parse(`${date}T12:00:00Z`) + 86_400_000).toISOString().slice(0, 10);
export const freeCleanersHref = (date: string) => `/app/cleaners?avail=${encodeURIComponent(`${date},${FREE_WINDOW.from},${FREE_WINDOW.to}`)}`;

/**
 * Whether a key press is the palette's. It is left alone while a word is being composed, where another handler took it,
 * in rich text (where it makes a link), and for a Mac's Control-K, which cuts to the end of a line.
 */
export function isPaletteKey(event: { key: string; metaKey: boolean; ctrlKey: boolean; shiftKey: boolean; altKey: boolean; isComposing?: boolean; defaultPrevented: boolean }, mac: boolean, richText: boolean): boolean {
  if (event.key.toLowerCase() !== "k" || event.shiftKey || event.altKey || event.isComposing || event.defaultPrevented || richText) return false;
  return mac ? event.metaKey && !event.ctrlKey : event.ctrlKey && !event.metaKey;
}
