/**
 * Who an internal backend (the demo or the sandbox) answers, and in which role (lib/presenter/roles.ts).
 *
 * On any other backend (production, the test backend, a developer's own) this answers at once, reads nothing and
 * changes nothing. On the demo or the sandbox a person gets in only with a confirmed email that is either a
 * bootstrap Founder named by the backend's own settings, or on its internalAccess list, invited or active, in a role
 * allowed on this environment. Suspended and revoked people are refused like strangers. An unsafe backend answers
 * nobody.
 */
import type { QueryCtx } from "../../_generated/server";
import { internalEnvironment, presenterEmails, sandboxFounderEmails } from "./identity";
import { roleAllowedOn, type InternalKind, type InternalRole } from "./roles";

export type Person = { email?: string; emailVerified?: boolean } | null;

export type InternalGate =
  /** Not an internal backend: nothing changes. */
  | { gate: null; kind: "off"; role: null }
  /** In, with this role. `bootstrap` when the backend's own settings name them. */
  | { gate: null; kind: InternalKind; role: InternalRole; bootstrap: boolean }
  | { gate: "closed" | "not_member"; kind: InternalKind | "unsafe"; role: null };

const normal = (email: string | undefined) => (email ?? "").trim().toLowerCase();

/** The bootstrap Founders this backend's own settings name. */
export function bootstrapFounders(kind: InternalKind): string[] {
  return kind === "demo" ? presenterEmails() : sandboxFounderEmails();
}

export async function internalGate(db: QueryCtx["db"], person: Person): Promise<InternalGate> {
  const current = internalEnvironment();
  if (current.kind === "off") return { gate: null, kind: "off", role: null };
  if (current.kind === "unsafe") return { gate: "closed", kind: "unsafe", role: null };
  const kind = current.kind;
  if (!person?.email || person.emailVerified !== true) return { gate: "not_member", kind, role: null };
  const email = normal(person.email);
  if (bootstrapFounders(kind).includes(email)) return { gate: null, kind, role: "founder", bootstrap: true };
  const row = await db
    .query("internalAccess")
    .withIndex("by_email", (q) => q.eq("email", email))
    .unique();
  if (!row || (row.status !== "active" && row.status !== "invited") || !roleAllowedOn(row.role, kind)) return { gate: "not_member", kind, role: null };
  return { gate: null, kind, role: row.role, bootstrap: false };
}
