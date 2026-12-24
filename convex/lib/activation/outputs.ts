/**
 * What an output is, so counts say the truth: a draft or record the Owner can open (asset), a choice only they can make
 * (decision), or what was found while checking (finding). Only assets and decisions make work "usable"; a finding, a
 * playbook still on its defaults, or an empty review never does. Pure, shared by the worker, the recap and the screens.
 */
import type { Output } from "./schema";

export type OutputRole = "asset" | "decision" | "finding";

const ROLES: Record<string, OutputRole> = {
  // Drafts and records in an agent's own workspace.
  service_draft: "asset",
  booking_page: "asset",
  agreement_draft: "asset",
  proposed_answers: "asset",
  follow_up_drafts: "asset",
  hiring_role: "asset",
  role_document: "asset",
  follow_up_plan: "asset",
  campaign_draft: "asset",
  strategy_draft: "asset",
  quality_standard: "asset",
  // One choice each.
  checklist_item: "decision",
  retention_cases: "decision",
  // What a check found.
  coverage_plan: "finding",
  applicants: "finding",
  follow_ups_sent: "finding",
  care_playbook: "finding",
  feedback_request: "finding",
};

/** An output kind nobody classified is a finding: it is shown, and never counted as finished work. */
export function outputRole(kind: string): OutputRole {
  return ROLES[kind] ?? "finding";
}
export const OUTPUT_KINDS_KNOWN = Object.keys(ROLES);

/** Uncovered visits and people who applied are something to act on, once there is at least one. */
export function isUseful(output: Pick<Output, "kind" | "count">): boolean {
  const role = outputRole(output.kind);
  return role !== "finding" || ((output.kind === "coverage_plan" || output.kind === "applicants") && (output.count ?? 0) > 0);
}

/** The record itself, however many outcomes list it: one booking form serving two outcomes is one asset. */
export const outputKey = (output: { ref: { table: string; id: string }; kind: string }) => (output.ref.table === "companies" ? `${output.kind}:${output.ref.id}` : `${output.ref.table}:${output.ref.id}`);

export function countOutputs(outputs: readonly Output[]): { assets: number; created: number; reused: number; decisions: number } {
  const seen = new Map<string, Output>();
  for (const output of outputs) if (!seen.has(outputKey(output))) seen.set(outputKey(output), output);
  const rows = [...seen.values()];
  const assets = rows.filter((row) => outputRole(row.kind) === "asset");
  return { assets: assets.length, created: assets.filter((row) => row.created).length, reused: assets.filter((row) => !row.created).length, decisions: rows.filter((row) => outputRole(row.kind) === "decision").length };
}

/** "3 drafts ready · 2 decisions needed", or what is true instead. Never a success over nothing. */
export function countWords(input: { assets: number; decisions: number; waiting?: number; failed?: number; running?: number }): string {
  const parts = [
    input.assets ? `${input.assets} ${input.assets === 1 ? "draft" : "drafts"} ready` : null,
    input.decisions ? `${input.decisions} ${input.decisions === 1 ? "decision" : "decisions"} needed` : null,
    input.waiting ? `${input.waiting} waiting on you` : null,
    input.failed ? `${input.failed} couldn't be prepared` : null,
    input.running ? `${input.running} in progress` : null,
  ].filter(Boolean);
  return parts.length ? parts.join(" · ") : "Nothing is ready yet";
}
