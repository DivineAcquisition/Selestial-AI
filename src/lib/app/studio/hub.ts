/**
 * The Workflows page's list: what the company made and the five Selestial built, as one list that is searched and
 * filtered the same way, and the page's state in its address. Pure.
 */
import type { FunctionReturnType } from "convex/server";

import type { api } from "../../../../convex/_generated/api";
import type { Id } from "../../../../convex/_generated/dataModel";
import { insideOf, stateLook, type Counts, type WorkflowState } from "./status";

export type StudioList = FunctionReturnType<typeof api.workflowStudio.list>;
export type Overview = FunctionReturnType<typeof api.workflowsActivity.overview>;

export type HubRow = {
  key: string;
  name: string;
  /** Null: Selestial built it, and it is edited in its agent's Playbook. */
  id: Id<"customWorkflows"> | null;
  href: string;
  state: WorkflowState | "playbook";
  status: { label: string; tone: "success" | "warning" | "outline" | "info"; more: string | null };
  trigger: string;
  /** What a filter by trigger uses. */
  triggerKey: string;
  agents: { key: string; name: string }[];
  inside: number;
  insideMore: boolean;
  needsPerson: number;
  runs: Counts;
  /** The last time a record moved or the draft changed, and which. Null when neither is known. */
  last: { at: number; what: "ran" | "edited" } | null;
};

const AGENT_IN = /^\/app\/agents\/([^/?#]+)/;

export function builtInRow(row: Overview["workflows"][number]): HubRow {
  const state: HubRow["state"] = row.liveRevision === 0 ? (row.draftVersion ? "draft" : "playbook") : row.stopped ? "stopped" : row.held ? "held" : row.paused ? "paused" : "live";
  const count = row.inFlight.count;
  return {
    key: `built:${row.name}`,
    name: row.title,
    id: null,
    href: row.href,
    state,
    status: state === "playbook" ? { label: "Follows the Playbook", tone: "outline", more: null } : stateLook(state, state !== "draft" && Boolean(row.draftVersion)),
    trigger: row.reaches,
    triggerKey: `built:${row.name}`,
    agents: [{ key: AGENT_IN.exec(row.href)?.[1] ?? row.agent, name: row.agent }],
    inside: count,
    insideMore: false,
    needsPerson: row.running.filter((one) => one.withPerson).length,
    runs: { active: count, held: 0, needsPerson: 0, more: false },
    last: null,
  };
}

export function customRow(row: StudioList["workflows"][number], href: string): HubRow {
  const last = row.lastRunAt && row.lastRunAt >= row.updatedAt ? { at: row.lastRunAt, what: "ran" as const } : { at: row.updatedAt, what: "edited" as const };
  return {
    key: row.id,
    name: row.name,
    id: row.id,
    href,
    state: row.state,
    status: stateLook(row.state, row.unpublished),
    trigger: row.trigger?.label ?? "Nothing starts it yet",
    triggerKey: row.trigger?.key ?? "none",
    agents: row.agents,
    inside: insideOf(row.runs),
    insideMore: row.runs.more,
    needsPerson: row.runs.needsPerson,
    runs: row.runs,
    last,
  };
}

export type ListFilters = { q: string; agent: string; status: string; trigger: string };
export const STATUS_FILTERS = [
  { value: "live", label: "Live" },
  { value: "changed", label: "Live, with unpublished changes" },
  { value: "draft", label: "Draft" },
  { value: "paused", label: "Paused" },
  { value: "held", label: "On hold" },
  { value: "stopped", label: "Stopped" },
  { value: "playbook", label: "Follows the Playbook" },
] as const;

export function filterRows(rows: readonly HubRow[], filters: ListFilters): HubRow[] {
  const words = filters.q.toLowerCase().split(/\s+/).filter(Boolean);
  return rows.filter(
    (row) =>
      words.every((word) => `${row.name} ${row.trigger} ${row.agents.map((agent) => agent.name).join(" ")}`.toLowerCase().includes(word)) &&
      (!filters.agent || row.agents.some((agent) => agent.key === filters.agent)) &&
      (!filters.status || (filters.status === "changed" ? row.state === "live" && row.status.more !== null : row.state === filters.status)) &&
      (!filters.trigger || row.triggerKey === filters.trigger),
  );
}

/** What can be chosen in a filter, from what is really there. */
export function choicesIn(rows: readonly HubRow[]): { agents: { value: string; label: string }[]; triggers: { value: string; label: string }[] } {
  const unique = (all: { value: string; label: string }[]) => [...new Map(all.map((one) => [one.value, one])).values()].sort((a, b) => a.label.localeCompare(b.label));
  return { agents: unique(rows.flatMap((row) => row.agents.map((agent) => ({ value: agent.key, label: agent.name })))), triggers: unique(rows.map((row) => ({ value: row.triggerKey, label: row.trigger }))) };
}

export const VIEWS = ["mine", "templates", "runs", "attention"] as const;
export type View = (typeof VIEWS)[number];
export const viewOf = (value: string | null): View => VIEWS.find((view) => view === value) ?? "mine";

/** The page's address with some of its state changed. What is empty leaves the address. */
export function withQuery(search: string, patch: Record<string, string | null>): string {
  const params = new URLSearchParams(search);
  for (const [key, value] of Object.entries(patch)) if (value) params.set(key, value);
    else params.delete(key);
  const text = params.toString();
  return text ? `?${text}` : "";
}

/** The first and last moment of a calendar day where the company is, for a date field's "2027-03-14". */
export function dayBounds(date: string, startOf: (date: string) => number | null): { from: number; until: number } | null {
  const from = /^\d{4}-\d{2}-\d{2}$/.test(date) ? startOf(date) : null;
  if (from === null) return null;
  // The next day begins 23, 24 or 25 hours later, by the clocks.
  const next = new Date(`${date}T12:00:00Z`);
  next.setUTCDate(next.getUTCDate() + 1);
  const until = startOf(next.toISOString().slice(0, 10));
  return until === null ? null : { from, until: until - 1 };
}
