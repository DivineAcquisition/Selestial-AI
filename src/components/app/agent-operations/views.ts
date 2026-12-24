/**
 * The four views of an agent's operations page, and their addresses.
 *
 * An agent's root address (/app/agents/<agent>) opens its briefing and chat where it has one
 * (agent-workspace/workspace.tsx). `?view=operations` is the operations Overview, as it always was; the other three
 * views use the same key: `?view=activity`, `?view=performance` and `?view=controls`. No agent's root page reads
 * `view` for anything else (audited: the overview screens read only their record keys, such as `case`, `request` or
 * `thread`), and any other query key keeps landing on the Overview, so old bookmarks still work. Changing view keeps
 * every other key (a selected record or a filter), and the hash is the browser's.
 */

export const OPERATION_VIEWS = [
  { id: "overview", label: "Overview" },
  { id: "activity", label: "Activity" },
  { id: "performance", label: "Performance" },
  { id: "controls", label: "Controls" },
] as const;

export type OperationView = (typeof OPERATION_VIEWS)[number]["id"];

export const VIEW_KEY = "view";
/** The value the Overview has always had, kept so every existing link opens the same page. */
export const OVERVIEW_VALUE = "operations";

type Params = { get(name: string): string | null; forEach(callback: (value: string, key: string) => void): void };

/** Which view an address asks for. Anything unknown is the Overview. */
export function viewOf(params: Params): OperationView {
  const value = params.get(VIEW_KEY);
  return value === "activity" || value === "performance" || value === "controls" ? value : "overview";
}

/** True when the value names an operations view (so the workspace shows operations, not the briefing). */
export function isOperationsValue(value: string | null): boolean {
  return value === OVERVIEW_VALUE || value === "activity" || value === "performance" || value === "controls";
}

/**
 * The address of one view, keeping every other query key. A conversation (`thread`) or the records preview
 * (`work`) belong to the briefing and are left out. `briefing` says whether the root address is a briefing: if it is,
 * the Overview needs `view=operations`; if not (Prospector), the root address is the Overview.
 */
export function viewHref(path: string, params: Params, view: OperationView, briefing: boolean): string {
  const next = new URLSearchParams();
  params.forEach((value, key) => {
    if (key !== VIEW_KEY && key !== "thread" && key !== "work") next.append(key, value);
  });
  if (view !== "overview") next.set(VIEW_KEY, view);
  else if (briefing) next.set(VIEW_KEY, OVERVIEW_VALUE);
  const query = next.toString();
  return query ? `${path}?${query}` : path;
}

/** The scoped controls of one agent, from anywhere: its own Controls view. */
export const controlsHref = (agentPath: string) => `${agentPath}?${VIEW_KEY}=controls`;

/** The company-wide Agent Controls page, optionally opened on one agent's editor. */
export const SETTINGS_AGENTS = "/app/settings/agents";
export const settingsAgentHref = (agent?: string | null) => (agent ? `${SETTINGS_AGENTS}?agent=${encodeURIComponent(agent)}` : SETTINGS_AGENTS);

/**
 * A server-built link to the permissions page (convex/intelligence/readiness.ts sends "/app/settings/agents"), turned
 * into the right agent's own editor. Any other link is returned as it was.
 */
export function permissionsLinkFor(href: string, agent: string): string {
  return href === SETTINGS_AGENTS ? settingsAgentHref(agent) : href;
}
