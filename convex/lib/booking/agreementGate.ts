/**
 * The pay link's agreement gate. When a booking needs a signed service agreement (residential one-time,
 * recurring, deep, move-in/out and short-term-rental turnovers when the company requires one), its invoice
 * cannot be paid until that agreement is signed. "Signed" means the exact version the booking is on: the
 * agreement's current version is the signed version, and the completed signature request names that version
 * with the same hash as the stored text. An agreement edited after signing is not signed any more.
 *
 * The sign link stays separate (convex/agreementSigning.ts): this only refuses the payment and says why.
 * An invoice that belongs to no booking, or a booking with no agreement required, is never gated.
 */
import type { Doc } from "../../_generated/dataModel";
import type { QueryCtx } from "../../_generated/server";

export type AgreementGate = { open: true } | { open: false; reason: string };

/** True when this exact version of the agreement is signed. */
export async function signedAtCurrentVersion(ctx: QueryCtx, agreement: Doc<"agreements">): Promise<boolean> {
  if (agreement.workflow !== "signed" || agreement.signedVersion === undefined || agreement.signedVersion !== agreement.currentVersion) return false;
  // A signed copy the company uploaded and verified has no signature request: its version is what it recorded.
  if (agreement.provenance === "externally_signed") return true;
  const version = await ctx.db
    .query("agreementVersions")
    .withIndex("by_company_agreement_version", (q) => q.eq("companyId", agreement.companyId).eq("agreementId", agreement._id).eq("version", agreement.signedVersion!))
    .unique();
  if (!version) return false;
  const requests = await ctx.db
    .query("agreementSignatureRequests")
    .withIndex("by_company_agreement", (q) => q.eq("companyId", agreement.companyId).eq("agreementId", agreement._id))
    .take(50);
  return requests.some((row) => row.status === "completed" && row.version === version.version && row.hash === version.hash);
}

export async function agreementGate(ctx: QueryCtx, invoice: Pick<Doc<"invoices">, "_id" | "companyId">): Promise<AgreementGate> {
  const bookings = await ctx.db
    .query("bookings")
    .withIndex("by_company_invoice", (q) => q.eq("companyId", invoice.companyId).eq("invoiceId", invoice._id))
    .take(5);
  for (const booking of bookings) {
    if (booking.status === "cancelled") continue;
    const required = booking.requirements.agreement;
    if (required.state === "not_required") continue;
    const agreement = required.agreementId ? await ctx.db.get(required.agreementId) : null;
    if (!agreement || agreement.companyId !== invoice.companyId) return { open: false, reason: "This booking needs a signed service agreement before it can be paid. The company will send it to you." };
    if (agreement.workflow === "declined" || required.state === "declined") return { open: false, reason: "The service agreement for this booking was declined, so it can't be paid. Please contact the company." };
    if (!(await signedAtCurrentVersion(ctx, agreement))) {
      const changed = agreement.workflow === "signed";
      return {
        open: false,
        reason: changed
          ? "The service agreement changed after it was signed. Please sign the new version from the link the company sends, then come back here to pay."
          : "Please sign the service agreement first, from the separate link the company sent you. Then come back here to pay.",
      };
    }
  }
  return { open: true };
}
