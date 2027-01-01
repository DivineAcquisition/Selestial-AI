/**
 * Copied into convex/ as `customerLinksSeed.ts` on the throwaway backend only (../customer-links.mjs, which also points its
 * imports there), never deployed with the product. One made-up company with a quote, an invoice, an agreement and a cleaner's
 * portal, each behind a link made by the product's own code, and the ways to break them: really break them, so that the
 * product's own functions fail inside Convex.
 */
import { getDocumentSize, v, type Value } from "convex/values";

import type { Id, TableNames } from "../../../convex/_generated/dataModel";
import { internalMutation } from "../../../convex/_generated/server";
import { PORTAL_ACTIONS, portalTokenFor } from "../../../convex/lib/cleaners/portal";
import { deploymentName, environment } from "../../../convex/lib/environment";
import { payToken } from "../../../convex/lib/finance/payLinks";
import { linkToken } from "../../../convex/lib/sales/links";
import { blankSpec } from "../../../convex/lib/services/spec";

/** Convex gives every hosted deployment its address. One on this machine has a local address, or none when it was started without (CI). */
function throwaway() {
  const name = deploymentName();
  if (environment() === "production" || (name !== null && !/^http:\/\/(127\.0\.0\.1|localhost):/.test(name))) throw new Error("Only a backend on this machine.");
}
const DAY = 24 * 60 * 60_000;
/** The most one document may hold in Convex. */
const FULL = 1024 * 1024;

export const make = internalMutation({
  args: { customer: v.string(), email: v.string(), phone: v.string(), street: v.string() },
  handler: async (ctx, { customer, email, phone, street }) => {
    throwaway();
    const now = Date.now();
    const at = { createdAt: now, updatedAt: now };
    const system = { kind: "system" as const };
    const secretId = () => crypto.randomUUID().replaceAll("-", "").slice(0, 22);
    const companyId = await ctx.db.insert("companies", { name: "Juniper Home Cleaning", timezone: "America/Chicago", pausedAgents: [], createdAt: now });
    const memberId = await ctx.db.insert("members", { companyId, email: "owner@example.test", name: "Owner", role: "owner", status: "active", createdAt: now });
    const customerId = await ctx.db.insert("customers", { companyId, name: customer, email, phone, kind: "home", status: "active", createdAt: now });
    const propertyId = await ctx.db.insert("properties", { companyId, customerId, kind: "home", address: { line1: street, city: "Austin", region: "TX", postalCode: "78701" }, status: "active", createdAt: now });

    const serviceId = await ctx.db.insert("services", { companyId, key: "standard", name: "Standard clean", category: "residential", status: "active", latestVersion: 1, origin: "manual", createdBy: system, ...at });
    const versionId = await ctx.db.insert("serviceVersions", { companyId, serviceId, version: 1, spec: { ...blankSpec("residential"), name: "Standard clean" }, hash: "h", source: "draft", author: system, createdAt: now });
    const serviceQuoteId = await ctx.db.insert("serviceQuotes", { companyId, serviceId, versionId, version: 1, engineVersion: 1, input: "{}", inputHash: "h", outcome: "firm", totalCents: 16000, per: "visit", lines: [], purpose: "sales", createdBy: system, createdAt: now });
    const draftId = await ctx.db.insert("salesDrafts", { companyId, mode: "booking", segment: "residential", bookingKind: "one_time", body: {}, revision: 1, status: "quoted", ...at });
    const opportunityId = await ctx.db.insert("salesOpportunities", { companyId, title: "Standard clean", segment: "residential", customerId, stage: "quoting", followUps: "on", ...at });
    const quoteId = await ctx.db.insert("salesQuotes", { companyId, draftId, opportunityId, customerId, propertyId, kind: "one_time", visit: { serviceKey: "standard", versionId, serviceQuoteId, totalCents: 16000, outcome: "firm" }, snapshot: { service: "Standard clean", lines: [{ label: "Standard clean", amountCents: 16000 }] }, status: "sent", expiresAt: now + 7 * DAY, sentAt: now, createdAt: now, publicId: secretId(), hash: "h" });

    const stripe = { accountId: "acct_standin", livemode: false };
    await ctx.db.insert("stripeAccounts", { companyId, ...stripe, status: "active", chargesEnabled: true, payoutsEnabled: true, detailsSubmitted: true, requirementsDue: 0, createAttempt: 1, connectedBy: memberId, ...at });
    const invoiceId = await ctx.db.insert("invoices", {
      companyId, customerId, propertyId, number: "INV-1001", status: "open", lines: [{ id: "a", kind: "service", description: "Standard clean", quantity: 1, unitCents: 16000, amountCents: 16000, taxable: false }], taxRateBps: 0,
      totals: { subtotalCents: 16000, discountCents: 0, taxCents: 0, totalCents: 16000, paidCents: 0, refundedCents: 0, creditedCents: 0, balanceCents: 16000, processingCents: 0 },
      revision: 1, publicId: secretId(), issuedAt: now, issuedBy: memberId, dueAt: now + 7 * DAY, createdBy: memberId, ...at,
    });
    const paymentId = await ctx.db.insert("payments", { companyId, invoiceId, customerId, amountCents: 16000, method: "card", source: "stripe", status: "awaiting_customer", clientKey: "stand-in-key", stripe: { ...stripe, paymentIntentId: "pi_standin", clientSecret: "pi_standin_secret_private", createTries: 1 }, refundedCents: 0, ...at });

    const party = { role: "customer", name: customer, email };
    const agreementId = await ctx.db.insert("agreements", { companyId, title: "Cleaning agreement", docType: "one_time_residential", category: "customer", access: "company", workflow: "sent", lifecycle: {}, currentVersion: 1, terms: {}, skipped: [], sources: {}, parties: [{ ...party, signer: true }], origin: "manual", provenance: "unsigned", searchText: "", assumptions: [], kit: { clauses: [] }, createdBy: memberId, ...at });
    await ctx.db.insert("agreementVersions", { companyId, agreementId, version: 1, title: "Cleaning agreement", markdown: `# Cleaning agreement\n\nBetween Juniper Home Cleaning and ${customer}.`, hash: "abcdef0123456789", clauses: [], terms: {}, unresolved: [], author: system, createdAt: now });
    const requestId = await ctx.db.insert("agreementSignatureRequests", { companyId, agreementId, version: 1, hash: "abcdef0123456789", provider: "selestial", providerRequestId: "stand-in-request", status: "sent", signers: [{ ...party, order: 1, status: "delivered" }], expiresAt: now + 7 * DAY, sentBy: memberId, createdAt: now, reminders: 0 });
    const signId = await ctx.db.insert("agreementSigningLinks", { companyId, requestId, agreementId, signerEmail: email, signerName: customer, publicId: secretId(), createdAt: now });

    const cleanerId = await ctx.db.insert("cleaners", { companyId, name: customer, email, phone, engagement: "contractor", status: "ready", skills: [], serviceAreas: ["78701"], createdAt: now });
    const portalId = await ctx.db.insert("portalLinks", { companyId, publicId: secretId(), holder: "cleaner", cleanerId, purpose: "portal", allowed: [...PORTAL_ACTIONS], expiresAt: now + 7 * DAY, issuedAt: now, issuedBy: system });

    const [quote, invoice, sign, portal] = [(await ctx.db.get(quoteId))!, (await ctx.db.get(invoiceId))!, (await ctx.db.get(signId))!, (await ctx.db.get(portalId))!];
    return {
      paymentId,
      quote: { token: (await linkToken("quote", quote.publicId))!, row: quoteId, full: quoteId },
      pay: { token: (await payToken(invoice))!, row: invoiceId, count: `pay-start:${invoiceId}` },
      sign: { token: (await linkToken("sign", sign.publicId))!, row: signId, full: signId },
      portal: { token: (await portalTokenFor(portal))!, row: portalId, full: portalId },
    };
  },
});

type Made = { table: TableNames; id: string };
/** A second record with the same private id: the product asks Convex for the one it names, and Convex refuses. */
export const breakPage = internalMutation({
  args: { row: v.string() },
  handler: async (ctx, { row }): Promise<Made> => {
    throwaway();
    for (const table of ["salesQuotes", "invoices", "agreementSigningLinks", "portalLinks"] as const) {
      const id = ctx.db.normalizeId(table, row);
      const found = id && (await ctx.db.get(id));
      if (!found) continue;
      const { _id, _creationTime, ...copy } = found;
      void [_id, _creationTime];
      return { table, id: await ctx.db.insert(table, copy as never) };
    }
    throw new Error("No such link.");
  },
});
/** The page still opens, and what a press writes no longer fits: in a record that is full, or a count kept twice. */
export const breakPress = internalMutation({
  args: { full: v.optional(v.string()), count: v.optional(v.string()) },
  handler: async (ctx, { full, count }) => {
    throwaway();
    if (count) for (let i = 0; i < 2; i += 1) await ctx.db.insert("rateLimits", { key: count, windowStart: Date.now(), count: 0 });
    for (const [table, field] of [["salesQuotes", "snapshot"], ["agreementSigningLinks", "signerEmail"], ["portalLinks", "revokeReason"]] as const) {
      const id = full ? ctx.db.normalizeId(table, full) : null;
      const row = id && ((await ctx.db.get(id)) as Record<string, Value> | null);
      if (!id || !row) continue;
      const padded = (padding: string) => ({ [field]: field === "snapshot" ? { ...(row.snapshot as object), padding } : field === "signerEmail" ? `${row.signerEmail} ${padding}` : padding });
      const room = FULL - getDocumentSize({ ...row, ...padded("") } as never);
      await ctx.db.patch(id as Id<"portalLinks">, padded("x".repeat(room)) as never);
    }
    return null;
  },
});
export const mend = internalMutation({
  args: { made: v.optional(v.object({ table: v.string(), id: v.string() })), full: v.optional(v.string()), count: v.optional(v.string()) },
  handler: async (ctx, { made, full, count }) => {
    throwaway();
    if (made) await ctx.db.delete(ctx.db.normalizeId(made.table as TableNames, made.id)!);
    if (count) for (const row of await ctx.db.query("rateLimits").withIndex("by_key", (q) => q.eq("key", count)).collect()) await ctx.db.delete(row._id);
    for (const [table, field] of [["salesQuotes", "snapshot"], ["agreementSigningLinks", "signerEmail"], ["portalLinks", "revokeReason"]] as const) {
      const id = full ? ctx.db.normalizeId(table, full) : null;
      const row = id && ((await ctx.db.get(id)) as Record<string, Value> | null);
      if (id && row) await ctx.db.patch(id as Id<"portalLinks">, { [field]: field === "snapshot" ? { ...(row.snapshot as object), padding: "" } : field === "signerEmail" ? String(row.signerEmail).split(" ")[0] : undefined } as never);
    }
    return null;
  },
});
