/**
 * Services were once a list under Settings (until November 16, 2026). Nothing reads that list any more: this copies what a
 * company still had there into the one catalog, and is the only code that knows its shape (convex/services.ts
 * `moveOldLists` finds the companies; lib/jobs/visits.ts asks for it when a visit names a service not copied yet).
 */
import type { Doc } from "../../_generated/dataModel";
import type { MutationCtx } from "../../_generated/server";
import { recordEvent, type Actor } from "../events";
import { blankSpec } from "./spec";
import { normalizeSpec, specHash } from "./store";

/**
 * Once per company. Each service becomes version 1, live, with the same key, so visits that name it still find it. The
 * Settings copy is left as it was, as a record.
 */
export async function moveOldList(ctx: MutationCtx, company: Doc<"companies">, actor: Actor): Promise<{ moved: number }> {
  if (company.servicesMigratedAt !== undefined) return { moved: 0 };
  const now = Date.now();
  let moved = 0;
  for (const old of company.businessSettings?.services ?? []) {
    const existing = await ctx.db
      .query("services")
      .withIndex("by_company_key", (q) => q.eq("companyId", company._id).eq("key", old.id))
      .first();
    if (existing) continue;
    const base = blankSpec("residential");
    const spec = normalizeSpec({
      ...base,
      name: old.name,
      summary: old.scope,
      pricing: old.startingPriceCents === undefined ? { method: "custom_quote", fromCents: null, laborMinutes: old.durationMinutes * old.defaultCrew } : { method: "fixed", amountCents: old.startingPriceCents, laborMinutes: old.durationMinutes * old.defaultCrew },
      team: { ...base.team, crewSize: old.defaultCrew, maxCrew: Math.max(old.defaultCrew, base.team.maxCrew), skills: old.skills, maxVisitMinutes: Math.max(old.durationMinutes, base.team.maxVisitMinutes) },
    });
    const status = old.status === "archived" ? "archived" : "active";
    const serviceId = await ctx.db.insert("services", { companyId: company._id, key: old.id, name: spec.name, category: spec.category, status, latestVersion: 1, origin: "settings", createdBy: actor, createdAt: now, updatedAt: now });
    const versionId = await ctx.db.insert("serviceVersions", { companyId: company._id, serviceId, version: 1, spec, hash: specHash(spec), source: "settings", note: "Copied from Settings › Services & pricing", author: actor, createdAt: now });
    await ctx.db.patch(serviceId, { publishedVersion: 1, publishedVersionId: versionId, publishedAt: now });
    moved += 1;
  }
  await ctx.db.patch(company._id, { servicesMigratedAt: now });
  if (moved) await recordEvent(ctx, { companyId: company._id, type: "service.migrated", actor, subject: { table: "companies", id: company._id }, data: { services: moved } });
  return { moved };
}
