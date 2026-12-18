/**
 * Who may do what on Selestial's internal environments, the demo and the sandbox (docs/environments/03-access.md).
 * These roles exist only on those backends. Production never reads them: its people are a company's members and
 * Selestial staff, exactly as before.
 *
 * Every capability is checked on the backend (convex/internalAccess.ts, convex/presenter.ts). The studio only hides
 * what a role cannot use; hiding is never the control.
 */
import { v } from "convex/values";

export const INTERNAL_ROLES = ["founder", "developer", "editor", "presenter"] as const;
export type InternalRole = (typeof INTERNAL_ROLES)[number];
export const internalRoleValidator = v.union(v.literal("founder"), v.literal("developer"), v.literal("editor"), v.literal("presenter"));

export type InternalKind = "demo" | "sandbox";

/** Where each role may sign in. Production is never listed: these roles grant nothing there. */
export const ROLE_ENVIRONMENTS: Readonly<Record<InternalRole, readonly InternalKind[]>> = {
  founder: ["demo", "sandbox"],
  developer: ["sandbox"],
  editor: ["demo"],
  presenter: ["demo"],
};

export const CAPABILITIES = [
  /** Run scenes, see the outbox and readiness, present. */
  "present",
  /** Rebuild their own fictional workspace. */
  "reset_own",
  /** Simulate a customer's, cleaner's or applicant's reply through the inbound door. */
  "simulate",
  /** Recording presets, hide controls, frame guides, cursor emphasis: the whole Recording panel. */
  "record",
  /** Build a fictional company from a preset or the custom builder. */
  "companies",
  /** Invite, suspend and revoke people; change roles. */
  "manage_access",
  /** Close another person's workspace so it rebuilds fresh. */
  "reset_others",
  /** The audit history of access and resets. */
  "view_audit",
  /** Environment health: versions, modes, counts. */
  "health",
  /** Sandbox: test diagnostics and agent execution traces. */
  "diagnostics",
  /** Sandbox: run a live model within the environment's budget. */
  "live_ai",
  /** Sandbox: switch live AI on or off, change caps, emergency pause. */
  "manage_ai",
] as const;
export type Capability = (typeof CAPABILITIES)[number];

export const ROLE_CAPABILITIES: Readonly<Record<InternalRole, readonly Capability[]>> = {
  founder: CAPABILITIES,
  developer: ["present", "reset_own", "simulate", "record", "health", "diagnostics", "live_ai"],
  editor: ["present", "reset_own", "simulate", "record", "companies"],
  presenter: ["present", "reset_own", "simulate"],
};

export const ROLE_WORDS: Readonly<Record<InternalRole, { name: string; summary: string }>> = {
  founder: { name: "Founder", summary: "Everything on the demo and the sandbox: access, resets, health, live-AI limits." },
  developer: { name: "Developer", summary: "The sandbox: unreleased work, diagnostics, capped live AI. No demo access." },
  editor: { name: "Video editor", summary: "The demo: their own fictional company, scenes, Recording mode and Content Studio. No access management, no live services." },
  presenter: { name: "Sales presenter", summary: "The demo: approved scenes, their own workspace, presentation mode." },
};

export function hasCapability(role: InternalRole | null, capability: Capability): boolean {
  return role !== null && ROLE_CAPABILITIES[role].includes(capability);
}

export function roleAllowedOn(role: InternalRole, kind: InternalKind): boolean {
  return ROLE_ENVIRONMENTS[role].includes(kind);
}
