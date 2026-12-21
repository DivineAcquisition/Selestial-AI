/**
 * The capability matrix (docs/agents/capability-matrix.md), computed from the code that decides each action: the
 * permission catalog, what each permission can actually do, the runtime tools that name it, and which actions the agent
 * runtime takes over from the older workflows. A test holds the document equal to this, so the matrix can never claim
 * more than the code does. Regenerate with `UPDATE_CAPABILITY_MATRIX=1 npx vitest run convex/lib/controls/matrix.test.ts`.
 *
 * What it can't compute (a live provider's behaviour, a production flag) it says is unverified rather than guessing.
 */
import { AGENT_TOOLS } from "../../agents/runtime/registry";
import { RUNTIME_ACTIONS } from "../../agents/runtime/takeover";
import { AGENT_PLAYBOOK, capabilityOf, type Need } from "./capabilities";
import { ACTIONS, initialLevel, PERSON_ONLY, type ActionDef, type Level } from "../permissionCatalog";
import { AGENTS, type Agent } from "../statuses";

/** How an action is carried out today. */
export type Execution = "direct" | "delegated" | "draft_only" | "approval_every_time" | "manual_only" | "unavailable";

export type MatrixRow = {
  action: string;
  agent: Agent | "person";
  label: string;
  execution: Execution;
  /** Where the work happens: the agent runtime's tools, the older workflow, or both depending on takeover. */
  writer: string;
  tools: string[];
  defaultLevel: Level | "-";
  ceiling: Level | "-";
  approval: string;
  needs: Need[];
  entry: string;
  live: string;
};

const LEVEL_WORDS: Record<Level, string> = { off: "Off", propose: "Ask me first", execute_and_report: "Act and notify", execute: "Act" };

/** Actions whose work is handed to another agent or a person to finish, by the capability's own description. */
const DELEGATED = new Set(["quality.customer_clarification", "quality.prepare_correction", "dispatch.notify_running_late", "dispatch.request_urgent_hire", "care.hand_off", "retention.hand_off", "marketing.hand_off", "prospector.hand_off"]);
/** Needs that reach a provider this repository can only simulate: live behaviour is unverified here. */
const LIVE_NEEDS: readonly Need[] = ["sms", "email", "outreach", "google_ads", "google_business", "outreach_inbox", "marketing_publishing"];

function toolsNaming(action: string): string[] {
  const out: string[] = [];
  for (const agent of AGENTS) for (const tool of AGENT_TOOLS[agent]) if (tool.action === action && !out.includes(tool.name)) out.push(tool.name);
  return out.sort();
}

function executionOf(def: ActionDef): Execution {
  const capability = capabilityOf(def.key);
  if (!capability.implemented) return "unavailable";
  if (def.ceiling === "propose") return "approval_every_time";
  if (DELEGATED.has(def.key)) return "delegated";
  if (/\bdraft\b|^Draft/i.test(def.label) || def.key.includes("draft")) return "draft_only";
  return "direct";
}

function approvalOf(def: ActionDef): string {
  const capability = capabilityOf(def.key);
  if (!capability.implemented) return "Nothing to approve: no execution path.";
  if (def.ceiling === "propose") return "A person approves every one.";
  const parts = [`Owner's level; starts at ${LEVEL_WORDS[initialLevel(def)]}.`];
  if (def.money) parts.push("Money over the per-action or per-day limit waits for the Owner.");
  if (def.outsider) parts.push("A recipient not on the record waits for a person.");
  return parts.join(" ");
}

export function capabilityMatrix(): MatrixRow[] {
  const rows: MatrixRow[] = ACTIONS.map((def) => {
    const capability = capabilityOf(def.key);
    const tools = toolsNaming(def.key);
    const runtime = RUNTIME_ACTIONS[def.agent]?.includes(def.key) ?? false;
    const writer = !capability.implemented ? "-" : runtime ? "Agent runtime (older workflow when the runtime can't work)" : tools.length ? "Older workflow; runtime tools also" : "Older workflow";
    const live = !capability.implemented ? "-" : capability.needs.some((need) => LIVE_NEEDS.includes(need)) ? "Simulated providers only (unverified live)" : "Local records only";
    return {
      action: def.key,
      agent: def.agent,
      label: def.label,
      execution: executionOf(def),
      writer,
      tools,
      defaultLevel: initialLevel(def),
      ceiling: def.ceiling,
      approval: approvalOf(def),
      needs: capability.needs,
      entry: AGENT_PLAYBOOK[def.agent],
      live,
    };
  });
  for (const entry of PERSON_ONLY) {
    rows.push({ action: entry.key, agent: "person", label: entry.label, execution: "manual_only", writer: "A person", tools: [], defaultLevel: "-", ceiling: "-", approval: "Never an agent's: not a permission.", needs: [], entry: "-", live: "-" });
  }
  return rows;
}

/** The counts the earlier review reported, recomputed. Each measures a different thing; none is a success rate. */
export function matrixCounts(rows = capabilityMatrix()) {
  const actions = rows.filter((row) => row.agent !== "person");
  const runtimeActions = Object.values(RUNTIME_ACTIONS).reduce((sum, list) => sum + list.length, 0);
  const toolActions = new Set(AGENTS.flatMap((agent) => AGENT_TOOLS[agent].map((tool) => tool.action).filter((action): action is string => Boolean(action))));
  return {
    catalogActions: actions.length,
    implemented: actions.filter((row) => row.execution !== "unavailable").length,
    unavailable: actions.filter((row) => row.execution === "unavailable").map((row) => row.action),
    personOnly: rows.filter((row) => row.agent === "person").length,
    runtimeTakeover: runtimeActions,
    byExecution: Object.fromEntries((["direct", "delegated", "draft_only", "approval_every_time", "unavailable", "manual_only"] as Execution[]).map((kind) => [kind, rows.filter((row) => row.execution === kind).length])),
    /** Runtime takeover entries that no runtime tool carries out: an orphaned takeover. */
    orphanedTakeover: Object.entries(RUNTIME_ACTIONS).flatMap(([, list]) => list.filter((action) => !toolActions.has(action))),
    /** Actions a runtime tool names that are not in the catalog. */
    toolsOutsideCatalog: [...toolActions].filter((action) => !ACTIONS.some((def) => def.key === action)),
    /** Unavailable actions a runtime tool still names: a control claiming less than a tool would try. */
    toolsOnUnavailable: actions.filter((row) => row.execution === "unavailable" && row.tools.length).map((row) => row.action),
  };
}

const cell = (text: string) => text.replace(/\|/g, "\\|").replace(/\n/g, " ");

export function matrixMarkdown(): string {
  const rows = capabilityMatrix();
  const counts = matrixCounts(rows);
  const lines = [
    "# Agent capability matrix",
    "",
    "Generated from the code by `convex/lib/controls/matrix.ts`; `convex/lib/controls/matrix.test.ts` fails when this file",
    "and the code disagree. Regenerate: `UPDATE_CAPABILITY_MATRIX=1 npx vitest run convex/lib/controls/matrix.test.ts`.",
    "",
    "Execution: **direct** the agent carries it out; **delegated** it prepares or hands the work to another agent or a person",
    "who finishes it; **draft_only** it prepares a draft nobody outside sees; **approval_every_time** a person approves every",
    "one whatever the level; **unavailable** no execution path, nothing can switch it on; **manual_only** never an agent's.",
    "\"Live\" says whether a real provider was exercised: this repository runs simulated providers only, so anything that",
    "reaches one is unverified live until it is run against that provider's sandbox.",
    "",
    "## Counts (recomputed; each measures something different, and none is an execution success rate)",
    "",
    `- Catalog actions: ${counts.catalogActions}`,
    `- With an execution path: ${counts.implemented}`,
    `- Unavailable: ${counts.unavailable.length} (${counts.unavailable.join(", ")})`,
    `- Person-only decisions (not permissions): ${counts.personOnly}`,
    `- Actions the agent runtime takes over from the older workflows: ${counts.runtimeTakeover}`,
    `- By execution: ${Object.entries(counts.byExecution).map(([kind, count]) => `${kind} ${count}`).join(", ")}`,
    `- Takeover entries no runtime tool carries out: ${counts.orphanedTakeover.length ? counts.orphanedTakeover.join(", ") : "none"}`,
    `- Runtime tool actions outside the catalog: ${counts.toolsOutsideCatalog.length ? counts.toolsOutsideCatalog.join(", ") : "none"}`,
    `- Unavailable actions a runtime tool still names: ${counts.toolsOnUnavailable.length ? counts.toolsOnUnavailable.join(", ") : "none"}`,
    "",
    "## Actions",
    "",
    "| Action | Agent | What | Execution | Final writer | Runtime tools | Default | Ceiling | Approval | Needs | Entry point | Live |",
    "|---|---|---|---|---|---|---|---|---|---|---|---|",
    ...rows.map((row) =>
      `| \`${row.action}\` | ${row.agent} | ${cell(row.label)} | ${row.execution} | ${row.writer} | ${row.tools.length ? row.tools.map((tool) => `\`${tool}\``).join(", ") : "-"} | ${row.defaultLevel === "-" ? "-" : LEVEL_WORDS[row.defaultLevel]} | ${row.ceiling === "-" ? "-" : LEVEL_WORDS[row.ceiling]} | ${cell(row.approval)} | ${row.needs.join(", ") || "-"} | ${row.entry} | ${row.live} |`,
    ),
    "",
  ];
  return lines.join("\n");
}
