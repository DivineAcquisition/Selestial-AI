/**
 * Which HighLevel contacts have their notes, tags, opportunities and appointments read, and when (convex/highlevelRecords.ts).
 */
import type { Doc } from "../../_generated/dataModel";
import type { MutationCtx } from "../../_generated/server";
import { findingsOf } from "../imports/findings";

type Connection = Doc<"highlevelConnections">;
type Contact = Pick<Doc<"highlevelContacts">, "state" | "customerId" | "applicantId" | "cleanerId" | "contactId" | "recordsReadAt" | "recordsDueAt">;
/** Not read twice within this, however much they write. */
const SETTLE_MS = 60 * 60_000;

/** HighLevel's notices that one of these changed (Marketplace app events). The contact is read again; the notice itself is never trusted. */
export const RECORD_EVENTS: ReadonlySet<string> = new Set([
  "NoteCreate", "NoteUpdate", "NoteDelete", "ContactTagUpdate",
  "OpportunityCreate", "OpportunityUpdate", "OpportunityDelete", "OpportunityStageUpdate", "OpportunityStatusUpdate", "OpportunityMonetaryValueUpdate",
  "AppointmentCreate", "AppointmentUpdate", "AppointmentDelete",
]);

export const readsRecords = (connection: Connection): boolean => connection.setup.records === true && connection.setup.activatedAt !== undefined && connection.status !== "disconnected" && connection.status !== "reconnect_required";

/** A client's own card. Someone who is also an applicant or a cleaner isn't read: their card mixes hiring with service. */
export const readable = (contact: Omit<Contact, "recordsReadAt" | "recordsDueAt">) => contact.state === "matched" && contact.customerId !== undefined && contact.applicantId === undefined && contact.cleanerId === undefined && !contact.contactId.startsWith("address:");

/** When this contact is read next, given what is known about it now. Undefined when it isn't to be read. */
export function recordsDue(connection: Connection, contact: Contact, now: number): number | undefined {
  if (!readsRecords(connection) || !readable(contact)) return undefined;
  const soon = contact.recordsReadAt === undefined ? now : Math.max(now, contact.recordsReadAt + SETTLE_MS);
  return Math.min(contact.recordsDueAt ?? Infinity, soon);
}

/** One record read from HighLevel goes, and with a note what was read from it that nobody decided on. */
export async function dropRecord(ctx: MutationCtx, row: Doc<"highlevelRecords">): Promise<void> {
  if (row.kind === "note") for (const found of await findingsOf(ctx, row.companyId, row.customerId)) if (found.noteId === row.remoteId && found.state === "suggested") await ctx.db.delete(found._id);
  await ctx.db.delete(row._id);
}

/** What was read for a contact belongs to whoever the contact is. It goes when a person says the contact is someone else, or nobody. */
export async function forgetRecords(ctx: MutationCtx, contact: Pick<Doc<"highlevelContacts">, "connectionId" | "contactId">): Promise<void> {
  const rows = await ctx.db
    .query("highlevelRecords")
    .withIndex("by_connection_contact", (q) => q.eq("connectionId", contact.connectionId).eq("contactId", contact.contactId))
    .take(300);
  for (const row of rows) await dropRecord(ctx, row);
}
