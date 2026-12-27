/**
 * Who may do what with workflows (the Owner's choice, December 21, 2026: custom permissions). An Owner may do
 * everything, always. Everyone else starts with exactly what their role could do before this existed, so nobody's
 * access changed: Managers look, draft, test and stop things; Office has none of it. The Owner may then set a
 * member's own list (convex/members.ts setWorkflowPowers), which replaces the role's.
 *
 * A power is about the workflow, never about what the workflow may do: each step still runs under its agent's own
 * permission, the plan, and the company's rules, whoever published it. Checked on every call by `workflowBuilders`
 * (lib/builders.ts) and by the chat actions (lib/actions/contract.ts). Pure, and safe to load in the browser.
 */
import { literals } from "../statuses";
import type { Role } from "../roles";

export const WORKFLOW_POWERS = ["view", "draft", "test", "publish", "control", "resume", "delete"] as const;
export type WorkflowPower = (typeof WORKFLOW_POWERS)[number];
export const workflowPowerValidator = literals(WORKFLOW_POWERS);

export const POWER_WORDS: Record<WorkflowPower, { label: string; detail: string; refused: string }> = {
  view: { label: "See workflows", detail: "Open Workflows, run history and what needs attention.", refused: "You don't have access to Workflows. Ask the Owner if you need it." },
  draft: { label: "Create and edit drafts", detail: "Build and change drafts, by hand or with AI. Nothing is live.", refused: "You can look at workflows but not change drafts. Ask the Owner if you need to." },
  test: { label: "Run tests", detail: "Run the free test, which sends nothing.", refused: "You can't run workflow tests. Ask the Owner if you need to." },
  publish: { label: "Publish", detail: "Make a tested draft live, including asking AI to build and publish one.", refused: "You can't publish workflows. The Owner can, or can let you." },
  control: { label: "Pause, hold and stop", detail: "Send new work back to the Playbook, hold active runs, or stop them.", refused: "You can't pause, hold or stop workflows. Ask the Owner if you need to." },
  resume: { label: "Resume", detail: "Turn a paused or held workflow back on.", refused: "You can't resume a workflow. The Owner can, or can let you." },
  delete: { label: "Delete", detail: "Take a workflow down for good. Its history stays.", refused: "You can't delete workflows. The Owner can, or can let you." },
};

/** What each role could do before the Owner chose anything. */
export const ROLE_POWERS: Record<Role, readonly WorkflowPower[]> = {
  owner: WORKFLOW_POWERS,
  manager: ["view", "draft", "test", "control"],
  office: [],
  supervisor: [],
};

type Holder = { workflowPowers?: readonly WorkflowPower[] };

export function powersOf(member: Holder, role: Role): readonly WorkflowPower[] {
  if (role === "owner") return WORKFLOW_POWERS;
  const own = member.workflowPowers;
  if (!own) return ROLE_POWERS[role];
  // Anything beyond looking needs looking too.
  return own.length ? WORKFLOW_POWERS.filter((power) => power === "view" || own.includes(power)) : [];
}

export function mayWorkflow(member: Holder, role: Role, power: WorkflowPower): boolean {
  return powersOf(member, role).includes(power);
}
