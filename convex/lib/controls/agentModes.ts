/**
 * How one agent works, in the Owner's words, derived from its actions' effective levels, and what choosing a mode
 * would change. Pure: the server's preview and apply (convex/permissions.ts agentPresetPreview/applyAgentPreset) and
 * the screens' summary (src/components/app/agent-operations/controls.tsx) use this same function, so the summary,
 * the preview and the write always agree.
 *
 * - "ask_first": every action that is on sends its work to Approvals first.
 * - "act_and_notify": allowed actions are carried out and reported in one daily recap.
 * - "automatic": allowed actions are carried out within existing rules and limits (each action's own ceiling).
 * - "custom": the current combination matches none of these. Derived, never stored, never chosen on load.
 *
 * A mode never broadens past what an Owner already decided, action by action:
 * - an action switched Off stays Off (it is the Owner's explicit choice);
 * - an action whose ceiling is Ask me first always asks (a mandatory review);
 * - an action that moves money is never raised by a mode (its limits and level are set by themselves), though
 *   "Ask me first" does lower it;
 * - an action the code cannot carry out stays as it is.
 * These are listed as exceptions in the preview, with the reason.
 */
import { rank, type Level } from "../permissionCatalog";

export type AgentMode = "ask_first" | "act_and_notify" | "automatic";
export type DerivedMode = AgentMode | "custom" | "all_off" | "none";

export const MODE_WORDS: Record<AgentMode, { label: string; words: string }> = {
  ask_first: { label: "Ask me first", words: "Send work to Approvals before taking the actions listed below." },
  act_and_notify: { label: "Act and notify me", words: "Complete allowed actions and tell me what happened." },
  automatic: { label: "Work automatically", words: "Handle allowed tasks within your existing rules and limits." },
};

/** What a mode needs to know about one action: its current level and what bounds it. */
export type ModeAction = { key: string; label: string; level: Level; ceiling: Level; money: boolean; implemented: boolean };

export type ModeChange = { action: string; label: string; from: Level; to: Level; newlyAutomatic: boolean };
export type ModeKept = { action: string; label: string; level: Level; why: string };

const ABOVE_ASKING = rank("propose");
const min = (a: Level, b: Level): Level => (rank(a) <= rank(b) ? a : b);

/** Why a mode leaves this action as it is when it would raise it, or null if a mode may raise it. */
export function exceptionOf(action: ModeAction): string | null {
  if (!action.implemented) return "Not something this agent can do yet.";
  if (action.level === "off") return "You switched this off. Turn it on by itself if you want it.";
  if (rank(action.ceiling) <= ABOVE_ASKING) return "Always needs your approval. That can't be changed.";
  if (action.money) return "Moves money, so it is never raised by a mode. Set its limits and level by itself.";
  return null;
}

/** The level a mode would give one action. */
export function targetOf(mode: AgentMode, action: ModeAction): Level {
  // An action the code can't carry out is never set by a mode, up or down: the server refuses any level for it.
  if (!action.implemented) return action.level;
  if (mode === "ask_first") return rank(action.level) > ABOVE_ASKING ? "propose" : action.level;
  if (exceptionOf(action)) return action.level;
  return mode === "act_and_notify" ? min("execute_and_report", action.ceiling) : min("execute", action.ceiling);
}

/** True when a mode could raise at least one of these actions: "Act and notify me" is only offered then. */
export function modeAvailable(mode: AgentMode, actions: readonly ModeAction[]): boolean {
  if (mode === "ask_first") return actions.some((a) => a.implemented);
  return actions.some((a) => !exceptionOf(a));
}

/** Which mode the current levels match. Never infers a mode the levels don't already match exactly. */
export function modeOf(actions: readonly ModeAction[]): DerivedMode {
  const real = actions.filter((a) => a.implemented);
  if (real.length === 0) return "none";
  const on = real.filter((a) => a.level !== "off");
  if (on.length === 0) return "all_off";
  if (on.every((a) => rank(a.level) <= ABOVE_ASKING)) return "ask_first";
  const governed = real.filter((a) => !exceptionOf(a));
  if (governed.length === 0) return "custom";
  if (governed.every((a) => a.level === targetOf("act_and_notify", a))) return "act_and_notify";
  if (governed.every((a) => a.level === targetOf("automatic", a))) return "automatic";
  return "custom";
}

/** What choosing a mode would change, and what it leaves as it is and why. */
export function modePlan(mode: AgentMode, actions: readonly ModeAction[]): { changes: ModeChange[]; kept: ModeKept[] } {
  const changes: ModeChange[] = [];
  const kept: ModeKept[] = [];
  for (const action of actions) {
    const to = targetOf(mode, action);
    if (to !== action.level) {
      changes.push({ action: action.key, label: action.label, from: action.level, to, newlyAutomatic: rank(action.level) <= ABOVE_ASKING && rank(to) > ABOVE_ASKING });
      continue;
    }
    // Only an action the mode would otherwise have moved is an exception worth naming.
    const why = mode === "ask_first" ? (action.implemented ? null : exceptionOf(action)) : exceptionOf(action);
    if (why) kept.push({ action: action.key, label: action.label, level: action.level, why });
  }
  return { changes, kept };
}

/** Counts by effective level, for the one-line summary. */
export function levelCounts(actions: readonly ModeAction[]) {
  const real = actions.filter((a) => a.implemented);
  return {
    total: real.length,
    off: real.filter((a) => a.level === "off").length,
    asking: real.filter((a) => a.level === "propose").length,
    notifying: real.filter((a) => a.level === "execute_and_report").length,
    automatic: real.filter((a) => a.level === "execute").length,
    unavailable: actions.length - real.length,
  };
}
