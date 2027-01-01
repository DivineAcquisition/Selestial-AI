/**
 * An agent's permissions summarised as a mode, from the effective levels api.permissions.list returns. Shared by the
 * agent's Controls (./controls.tsx) and the team list in Settings › Agent permissions. Nothing here reads or writes the server.
 */
import type { Action } from "@/components/app/screens/agent-permissions";

import { MODE_WORDS, type DerivedMode, type ModeAction } from "../../../../convex/lib/controls/agentModes";

/** The one-line summary of a derived mode. Custom and all-off say so; nothing is guessed. */
export function modeSentence(mode: DerivedMode, name: string): { label: string; words: string } {
  if (mode === "custom") return { label: "Custom", words: `Some of ${name}'s actions ask you first and some don't. Each one is listed below.` };
  if (mode === "all_off") return { label: "Everything off", words: `Every action is switched off, so ${name} only keeps records.` };
  if (mode === "none") return { label: "Nothing to set", words: `${name} has no actions to set yet.` };
  return MODE_WORDS[mode];
}

export function toModeActions(actions: readonly Action[]): ModeAction[] {
  return actions.map((a) => ({ key: a.key, label: a.label, level: a.level, ceiling: a.ceiling, money: a.money, implemented: a.implemented !== false }));
}

