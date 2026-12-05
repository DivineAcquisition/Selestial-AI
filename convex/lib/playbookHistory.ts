/**
 * Which recorded events are saves of an agent's Playbook, and what each one says. Saves are already
 * recorded as events (who, when, and for most agents which settings); this reads them back for the
 * Playbook's change history. Earlier values are not stored, so nothing here can restore one.
 */
import type { Doc } from "../_generated/dataModel";

export const PLAYBOOK_AGENTS = ["sales", "retention", "quality", "care", "dispatch", "recruiter"] as const;
export type PlaybookAgent = (typeof PLAYBOOK_AGENTS)[number];

/** Each Playbook's save events. Every one has the company as its subject. */
export const PLAYBOOK_EVENTS: Record<PlaybookAgent, readonly string[]> = {
  sales: ["sales.playbook_changed"],
  retention: ["retention.settings_changed"],
  quality: ["quality.settings_changed"],
  care: ["care.setup_saved"],
  dispatch: ["company.dispatch_policy_changed", "company.dispatch_settings_changed"],
  recruiter: ["recruiter.playbook_changed"],
};

/** `changed`: the settings the save sent. */
export type HistoryEntry = { revision: number | null; changed: string[]; proposal: string | null };

/**
 * The settings a save sent, from the comma list some saves record (`changed` or `fields`). Some screens
 * send every setting on each save, so this is what the save carried, not proof that each one changed.
 * A save that records no list (or records the whole settings object) names none.
 */
export function historyEntry(event: Pick<Doc<"events">, "type" | "data">): HistoryEntry {
  const data = event.data ?? {};
  const list = typeof data.changed === "string" ? data.changed : typeof data.fields === "string" ? data.fields : "";
  const changed = list.split(",").map((key) => key.trim()).filter(Boolean);
  return {
    revision: typeof data.revision === "number" ? data.revision : null,
    changed: [...new Set(changed)],
    proposal: typeof data.proposal === "string" ? data.proposal : null,
  };
}
