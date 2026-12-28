/**
 * Checklist templates per service. A visit's checklist is a copy taken when the visit is created, so a
 * template change never alters a checklist a cleaner was already given.
 */
import type { Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../_generated/server";
import { issueAreas, jobChecklist } from "../checklist/records";

export const serviceKey = (serviceType: string) => serviceType.trim().toLowerCase().replace(/\s+/g, " ");

/**
 * A published service's own checklist, filed under the service's key rather than its name, so two services that
 * share a name (a home and a rental "Deep clean") never replace each other's (platform review P3-038).
 */
export const serviceTemplateKey = (key: string) => `svc:${key}`;

/** The newest version filed under a key, in use or not. The key names the family: every version of one checklist. */
export async function newest(ctx: QueryCtx | MutationCtx, companyId: Id<"companies">, key: string): Promise<Doc<"checklistTemplates"> | null> {
  return ctx.db
    .query("checklistTemplates")
    .withIndex("by_company_service_version", (q) => q.eq("companyId", companyId).eq("serviceKey", key))
    .order("desc")
    .first();
}

/** The published service a checklist is filed under, or null for one saved by name. */
export const serviceRefOf = (key: string): string | null => (key.startsWith("svc:") ? key.slice(4) : null);

/**
 * The newest version for a service, if it is still in use: the service's own (when the visit names a published
 * service) or the one saved by name in the checklist editor, whichever was saved last.
 */
export async function currentTemplate(ctx: QueryCtx | MutationCtx, companyId: Id<"companies">, serviceType: string, serviceRef?: string): Promise<Doc<"checklistTemplates"> | null> {
  const named = await newest(ctx, companyId, serviceKey(serviceType));
  const byName = named && named.retiredAt === undefined ? named : null;
  const owned = serviceRef ? await newest(ctx, companyId, serviceTemplateKey(serviceRef)) : null;
  // A person stopped using the service's own checklist: an older one saved under its name doesn't come back for it.
  if (owned?.retiredAt !== undefined && byName && byName.createdAt <= owned.retiredAt) return null;
  const own = owned && owned.retiredAt === undefined ? owned : null;
  if (!own) return byName;
  if (!byName) return own;
  return byName.createdAt > own.createdAt ? byName : own;
}

/** Copies the service's current template onto a new visit. Answers with the version used, or null. */
export async function applyTemplate(ctx: MutationCtx, job: Doc<"jobs">): Promise<{ templateId: Id<"checklistTemplates">; version: number } | null> {
  const template = await currentTemplate(ctx, job.companyId, job.serviceType, job.serviceSnapshot?.serviceId);
  if (!template || template.items.length === 0) return null;
  // Run again for a visit that already has its checklist, it adds nothing.
  if ((await jobChecklist(ctx, job)).length > 0) return job.checklistTemplate ?? null;
  await issueAreas(ctx, job, template.areas ?? []);
  let order = 0;
  for (const item of template.items) {
    await ctx.db.insert("checklistItems", { companyId: job.companyId, jobId: job._id, order: order++, section: item.section, label: item.label, requiresPhoto: item.requiresPhoto, state: "pending", ...(item.areaId ? { areaKey: item.areaId } : {}) });
  }
  const used = { templateId: template._id, version: template.version };
  await ctx.db.patch(job._id, { checklistTemplate: used });
  return used;
}
