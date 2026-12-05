/**
 * Checklist templates per service. A visit's checklist is a copy taken when the visit is created, so a
 * template change never alters a checklist a cleaner was already given.
 */
import type { Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../_generated/server";

export const serviceKey = (serviceType: string) => serviceType.trim().toLowerCase().replace(/\s+/g, " ");

/**
 * A published service's own checklist, filed under the service's key rather than its name, so two services that
 * share a name (a home and a rental "Deep clean") never replace each other's (platform review P3-038).
 */
export const serviceTemplateKey = (key: string) => `svc:${key}`;

async function latestFor(ctx: QueryCtx | MutationCtx, companyId: Id<"companies">, key: string): Promise<Doc<"checklistTemplates"> | null> {
  const latest = await ctx.db
    .query("checklistTemplates")
    .withIndex("by_company_service_version", (q) => q.eq("companyId", companyId).eq("serviceKey", key))
    .order("desc")
    .first();
  return latest && latest.retiredAt === undefined ? latest : null;
}

/**
 * The newest version for a service, if it is still in use: the service's own (when the visit names a published
 * service) or the one saved by name in the checklist editor, whichever was saved last.
 */
export async function currentTemplate(ctx: QueryCtx | MutationCtx, companyId: Id<"companies">, serviceType: string, serviceRef?: string): Promise<Doc<"checklistTemplates"> | null> {
  const byName = await latestFor(ctx, companyId, serviceKey(serviceType));
  const own = serviceRef ? await latestFor(ctx, companyId, serviceTemplateKey(serviceRef)) : null;
  if (!own) return byName;
  if (!byName) return own;
  return byName.createdAt > own.createdAt ? byName : own;
}

/** Copies the service's current template onto a new visit. Answers with the version used, or null. */
export async function applyTemplate(ctx: MutationCtx, job: Doc<"jobs">): Promise<{ templateId: Id<"checklistTemplates">; version: number } | null> {
  const template = await currentTemplate(ctx, job.companyId, job.serviceType, job.serviceSnapshot?.serviceId);
  if (!template || template.items.length === 0) return null;
  let order = 0;
  for (const item of template.items) {
    await ctx.db.insert("checklistItems", { companyId: job.companyId, jobId: job._id, order: order++, section: item.section, label: item.label, requiresPhoto: item.requiresPhoto, state: "pending" });
  }
  const used = { templateId: template._id, version: template.version };
  await ctx.db.patch(job._id, { checklistTemplate: used });
  return used;
}

/** A service's own checklist is filed under `svc:<service key>`; anything else was saved by name in the checklist editor. */
export const isServiceTemplateKey = (key: string) => key.startsWith("svc:");

type Listed = Pick<Doc<"checklistTemplates">, "_id" | "serviceKey" | "serviceType" | "createdAt" | "retiredAt">;

/**
 * Where each listed checklist comes from and whether new visits use it, decided exactly as `currentTemplate` decides
 * for a visit: between a service's own checklist and one saved by the same name, the one saved last is used.
 *
 * - A service checklist follows the service's published "What's included". It is in use unless a checklist saved by
 *   the same name in Dispatch is newer (a customization).
 * - A checklist saved by name customizes every service of that name whose own checklist is older. Retiring it
 *   restores the services' own checklists for new visits. When a service's included tasks are published again, the
 *   service's checklist is newer and is used again for visits booked from it; the customization is kept, not
 *   deleted, and still applies to visits of that name that were not booked from a service.
 *
 * `rows` are the latest version per key (retired ones included). Pure: no database reads.
 */
export function templateSources(rows: readonly Listed[]): Map<string, { source: "service" | "custom"; nameKey: string; serviceRef: string | null; inUse: boolean; customizedBy: string | null; customizes: number; customizing: number }> {
  const nameOf = (row: Listed) => (isServiceTemplateKey(row.serviceKey) ? serviceKey(row.serviceType) : row.serviceKey);
  const live = rows.filter((row) => row.retiredAt === undefined);
  const out = new Map<string, { source: "service" | "custom"; nameKey: string; serviceRef: string | null; inUse: boolean; customizedBy: string | null; customizes: number; customizing: number }>();
  for (const row of rows) {
    const nameKey = nameOf(row);
    const retired = row.retiredAt !== undefined;
    if (isServiceTemplateKey(row.serviceKey)) {
      const custom = live.find((other) => !isServiceTemplateKey(other.serviceKey) && other.serviceKey === nameKey);
      const customWins = custom !== undefined && custom.createdAt > row.createdAt;
      out.set(String(row._id), { source: "service", nameKey, serviceRef: row.serviceKey.slice(4), inUse: !retired && !customWins, customizedBy: customWins ? String(custom._id) : null, customizes: 0, customizing: 0 });
    } else {
      const services = live.filter((other) => isServiceTemplateKey(other.serviceKey) && nameOf(other) === nameKey);
      const customizing = retired ? 0 : services.filter((service) => row.createdAt > service.createdAt).length;
      out.set(String(row._id), { source: "custom", nameKey, serviceRef: null, inUse: !retired, customizedBy: null, customizes: services.length, customizing });
    }
  }
  return out;
}
