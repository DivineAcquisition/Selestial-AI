/**
 * Identity matching for Growth records. Exact email or phone only: a company name, a domain or a shared household
 * or office line never makes two people the same (lib/growth/importer.ts matchReasons).
 */
import type { Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../_generated/server";
import { findProspect } from "../prospects/records";
import { matchReasons } from "./importer";

/** Exact-identity duplicates for an email or phone, across prospects and their stakeholders. */
export async function duplicatesOf(ctx: QueryCtx | MutationCtx, email: string | null, phone: string | null): Promise<Doc<"prospects">[]> {
  const found = new Map<string, Doc<"prospects">>();
  const add = async (id: Id<"prospects">) => {
    const p = await ctx.db.get(id);
    if (p && !p.mergedInto) found.set(p._id, p);
  };
  if (email) {
    const p = await findProspect(ctx, { email });
    if (p) await add(p._id);
    for (const c of await ctx.db.query("growthContacts").withIndex("by_email", (q) => q.eq("email", email)).take(10)) await add(c.prospectId);
  }
  if (phone) {
    for (const p of await ctx.db.query("prospects").withIndex("by_phone_key", (q) => q.eq("phoneKey", phone)).take(10)) {
      if (matchReasons({ email, phone }, { id: p._id, email: p.email ?? null, phoneKey: p.phoneKey ?? null, company: p.company ?? null }).length) await add(p._id);
    }
    for (const c of await ctx.db.query("growthContacts").withIndex("by_phone", (q) => q.eq("phone", phone)).take(10)) if (!email || !c.email || c.email === email) await add(c.prospectId);
  }
  return [...found.values()];
}

