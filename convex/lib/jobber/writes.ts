/**
 * The changes Selestial may write to Jobber, and whether each one can be offered (docs/integrations/jobber/phase-4.md).
 *
 * A change is offered only when all of these hold:
 *  1. It is **verified**: its mutation and inputs were checked against Jobber's schema and tried on a Jobber
 *     testing account, and `verified` was set here in code after that check. Nothing is verified yet: Phase 1
 *     found no reliable source for the visit mutations' names, so the documents below are candidates only.
 *  2. This account's own schema lists the mutation (jobberSchema.inspect stores it on the connection).
 *  3. Jobber hasn't refused it for this connection (a write scope that wasn't granted comes back as a refusal).
 *
 * Until then the action shows as "not available yet" in Agent permissions and on the finding, and nothing can
 * turn it on. Invoices and payments are never written (the Owner's decision): there is no entry for them.
 */
import type { Doc } from "../../_generated/dataModel";

export type WriteKind = "assign_visit" | "reschedule_visit";
type Change = Doc<"jobberActions">["change"];
type Node = Record<string, unknown>;

export type WriteDef = {
  permission: string;
  /** The mutation's name as Jobber's schema must list it. */
  mutation: string;
  /** Set only after the mutation was checked in the schema and tried on a testing account. */
  verified: boolean;
  /** The request to send. Jobber takes no idempotency key, so an unknown outcome is settled by reading the visit back. */
  request: (jobberId: string, change: Change) => { query: string; variables: Record<string, unknown> };
  /** Whether a visit Jobber returns (from the mutation or read back) shows the change. */
  applied: (visit: Node | null | undefined, change: Change) => boolean;
};

const VISIT_FIELDS = "id title startAt endAt allDay completedAt visitStatus createdAt updatedAt job { id } client { id } property { id } assignedUsers { nodes { id } }";
const ids = (visit: Node | null | undefined) => (((visit?.assignedUsers as Node | undefined)?.nodes as Node[] | undefined) ?? []).map((u) => String(u.id)).sort();
const at = (value: unknown) => (typeof value === "string" ? Date.parse(value) : NaN);

export const WRITES: Record<WriteKind, WriteDef> = {
  assign_visit: {
    permission: "dispatch.jobber_assign_visit",
    // Candidate name: unverified (phase-1.md, Visits row).
    mutation: "visitEditAssignedUsers",
    verified: false,
    request: (jobberId, change) => ({
      query: `mutation SelestialAssignVisit($visitId: EncodedId!, $userIds: [EncodedId!]!) { visitEditAssignedUsers(visitId: $visitId, assignedUserIds: $userIds) { visit { ${VISIT_FIELDS} } userErrors { message path } } }`,
      variables: { visitId: jobberId, userIds: change.kind === "assign_visit" ? change.userIds : [] },
    }),
    applied: (visit, change) => change.kind === "assign_visit" && JSON.stringify(ids(visit)) === JSON.stringify([...change.userIds].sort()),
  },
  reschedule_visit: {
    permission: "dispatch.jobber_reschedule_visit",
    // Candidate name: unverified (phase-1.md, Visits row).
    mutation: "visitEditSchedule",
    verified: false,
    request: (jobberId, change) => ({
      query: `mutation SelestialRescheduleVisit($visitId: EncodedId!, $startAt: ISO8601DateTime!, $endAt: ISO8601DateTime!) { visitEditSchedule(visitId: $visitId, input: { startAt: $startAt, endAt: $endAt }) { visit { ${VISIT_FIELDS} } userErrors { message path } } }`,
      variables: change.kind === "reschedule_visit" ? { visitId: jobberId, startAt: new Date(change.startAt).toISOString(), endAt: new Date(change.endAt).toISOString() } : {},
    }),
    applied: (visit, change) => change.kind === "reschedule_visit" && at(visit?.startAt) === change.startAt && at(visit?.endAt) === change.endAt,
  },
};

export const isWrite = (kind: string): kind is WriteKind => kind in WRITES;

let verifiedForTests: Set<WriteKind> | null = null;
/** Tests only: treat these writes as verified, to exercise the outbox against a mocked Jobber. */
export function setVerifiedWritesForTests(kinds: WriteKind[] | null) {
  verifiedForTests = kinds ? new Set(kinds) : null;
}

export function verified(kind: WriteKind): boolean {
  return WRITES[kind].verified || (verifiedForTests?.has(kind) ?? false);
}

export const NOT_VERIFIED = "Not available yet. Selestial offers a change to Jobber only after checking that Jobber's API supports it, on a Jobber testing account. That check hasn't been done for this one.";

/** Whether this account can take this change now, and if not, why, in the Owner's words. */
export function writeAvailability(connection: Pick<Doc<"connectorConnections">, "jobberWrites"> | null, kind: WriteKind): { ok: true } | { ok: false; why: string } {
  if (!verified(kind)) return { ok: false, why: NOT_VERIFIED };
  const def = WRITES[kind];
  const checked = connection?.jobberWrites;
  if (!checked) return { ok: false, why: "Not available yet. Selestial hasn't checked what your Jobber account allows." };
  if (!checked.mutations.includes(def.mutation)) return { ok: false, why: "Your Jobber account doesn't offer this change to apps." };
  if (checked.refused.includes(def.mutation)) return { ok: false, why: "Jobber didn't allow Selestial to make this change. Reconnecting Jobber may be needed once the permission is added." };
  return { ok: true };
}

/** The mutation names in a schema summary's lines ("visitEdit(input: ...): VisitEditPayload"). */
export function mutationNames(lines: readonly string[]): string[] {
  return lines.map((line) => line.split(/[(:]/)[0].trim()).filter(Boolean);
}
