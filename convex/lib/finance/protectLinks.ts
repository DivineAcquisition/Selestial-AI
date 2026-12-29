/**
 * Private links for one visit's Payment Protection: where a customer agrees to a hold, gives another card, or stops it
 * (convex/protect.ts). Like a pay link, the token is `<public id>.<signature>` under words of its own, and is never stored.
 * Unlike a pay link it ends by itself, soon after the visit, and can be taken back.
 */
import type { Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../_generated/server";
import { siteOrigin } from "../dispatch/links";
import { newPublicId, signLink, sameSignature } from "./payLinks";

const DAY = 86_400_000;
const WORDS = "selestial.protect.v1";
/** How long a link works: a week at most, and never past two days after the visit. */
const LIFE = 7 * DAY;

export const protectUrl = (token: string) => `${siteOrigin()}/c/protect/${token}`;

export async function issueProtectLink(ctx: MutationCtx, invoice: Doc<"invoices">, endsAt: number, by?: Id<"members">): Promise<string | null> {
  const publicId = newPublicId();
  const signature = await signLink(WORDS, publicId);
  if (!signature) return null;
  const now = Date.now();
  await ctx.db.insert("protectionLinks", { companyId: invoice.companyId, customerId: invoice.customerId, invoiceId: invoice._id, publicId, expiresAt: Math.max(now + DAY, Math.min(now + LIFE, endsAt + 2 * DAY)), ...(by ? { createdBy: by } : {}), createdAt: now });
  return `${publicId}.${signature}`;
}

export async function protectUrlFor(ctx: MutationCtx, invoice: Doc<"invoices">, endsAt: number): Promise<string | null> {
  const token = await issueProtectLink(ctx, invoice, endsAt);
  return token ? protectUrl(token) : null;
}

/** The link a token names while it works, or null. A wrong, unknown, ended or taken-back one all look the same. */
export async function linkForProtectToken(ctx: QueryCtx | MutationCtx, token: string): Promise<Doc<"protectionLinks"> | null> {
  if (token.length > 200) return null;
  const dot = token.indexOf(".");
  if (dot <= 0) return null;
  const publicId = token.slice(0, dot);
  const signature = await signLink(WORDS, publicId);
  if (!signature || !sameSignature(token.slice(dot + 1), signature)) return null;
  const link = await ctx.db
    .query("protectionLinks")
    .withIndex("by_publicId", (q) => q.eq("publicId", publicId))
    .unique();
  return link && link.revokedAt === undefined && link.expiresAt > Date.now() ? link : null;
}

/** Ends every link for an invoice: the office sent a new one, or there is nothing left to do on it. */
export async function revokeProtectLinks(ctx: MutationCtx, invoice: Pick<Doc<"invoices">, "_id" | "companyId">): Promise<void> {
  const rows = await ctx.db
    .query("protectionLinks")
    .withIndex("by_company_invoice", (q) => q.eq("companyId", invoice.companyId).eq("invoiceId", invoice._id))
    .order("desc")
    .take(50);
  const now = Date.now();
  for (const row of rows) if (row.revokedAt === undefined && row.expiresAt > now) await ctx.db.patch(row._id, { revokedAt: now });
}
