/**
 * Builds Juniper Cleaning Co. (dataset.ts) into a fresh demo company, for a reset (convex/presenter.ts).
 *
 * As much as possible goes through the product's own functions, called as the presenter, who is the company's
 * Owner: the business settings, the published services, cleaners with their pay and hours, clients and their
 * properties, permission to text them, every visit, and invoices with their recorded payments. That way the
 * records are exactly what the product itself would have made, and every check the product applies is applied.
 * Only what has no function of its own (a past visit that already happened: the cleaner's acceptance, check-in
 * and report, the Owner's review) is written by convex/presenter.ts `recordHistory`, in the same shape the
 * product writes it.
 */
import { api, internal } from "../../_generated/api";
import type { Id } from "../../_generated/dataModel";
import { blankSpec, type Spec } from "../services/spec";
import { addLocalDays, atLocalMinute } from "../time";
import { CLEANERS, CLIENTS, COMPANY, HISTORY_DAYS, payOf, priceOf, serviceOf, SERVICES, UPCOMING_DAYS, visitOn, windowsOf, type ServiceSeed } from "./dataset";
import type { Kit } from "./kit";

const notice = { required: false, note: "" };

function specOf(service: ServiceSeed): Spec {
  const base = blankSpec(service.category);
  const pricing: Spec["pricing"] =
    service.perBedroomCents !== undefined
      ? { method: "bed_bath", baseCents: service.baseCents, includedBedrooms: 1, includedBathrooms: 1, perBedroomCents: service.perBedroomCents, perBathroomCents: service.perBathroomCents ?? 0, perHalfBathCents: 1000, baseLaborMinutes: service.minutes - 30, perBedroomMinutes: 20, perBathroomMinutes: 20, perHalfBathMinutes: 10 }
      : { method: "fixed", amountCents: service.baseCents, laborMinutes: service.minutes };
  return {
    ...base,
    name: service.name,
    summary: service.summary,
    included: [
      { id: "kitchen", label: "Kitchen counters, sink and appliance fronts", section: "Kitchen", requiresPhoto: false },
      { id: "bathrooms", label: "Bathrooms cleaned and disinfected", section: "Bathrooms", requiresPhoto: false },
      { id: "floors", label: "Floors vacuumed and mopped", section: "Floors", requiresPhoto: false },
    ],
    excluded: ["Inside the oven", "Exterior windows"],
    pricing,
    team: { ...base.team, skills: service.skills },
  };
}

/** Publishes a service through Services, as the Owner would: a draft, submitted, approved and published. */
async function publishService(kit: Kit, service: ServiceSeed): Promise<string> {
  const { ctx, companyId } = kit;
  const spec = specOf(service);
  const { serviceId } = await ctx.runMutation(api.services.startDraft, { companyId, category: spec.category, spec, origin: "manual" });
  const { changeId } = await ctx.runMutation(api.services.submit, { companyId, serviceId, expectedRevision: 1, reason: "Juniper's published price list (demo data).", customerNotice: notice, contractReview: notice });
  const change = await ctx.runQuery(api.services.change, { companyId, changeId });
  await ctx.runMutation(api.services.approve, { companyId, changeId, hash: change.hash, publish: true });
  const published = await ctx.runQuery(api.services.service, { companyId, serviceId });
  return published.service.key;
}

export type BaseSeed = {
  cleaners: Record<string, Id<"cleaners">>;
  clients: Record<string, { customerId: Id<"customers">; propertyId: Id<"properties"> }>;
  services: Record<string, string>;
  counts: Record<string, number>;
};

export async function seedBase(kit: Kit): Promise<BaseSeed> {
  const { ctx, companyId, timezone, anchorDay } = kit;
  const counts: Record<string, number> = {};
  const count = (kind: string, n = 1) => (counts[kind] = (counts[kind] ?? 0) + n);

  // The business: where and when Juniper works.
  const revision = await ctx.runQuery(internal.presenter.settingsRevision, { companyId });
  await ctx.runMutation(api.settings.saveBusiness, { companyId, expectedRevision: revision, name: COMPANY.name, timezone: COMPANY.timezone, serviceAreas: [...COMPANY.serviceAreas], hours: [...COMPANY.hours], services: [] });

  // The price list, published through Services.
  const services: Record<string, string> = {};
  for (const service of SERVICES) {
    services[service.key] = await publishService(kit, service);
    count("services");
  }

  // The team: ready to work, with their hours, their pay and permission for work texts.
  const cleaners: Record<string, Id<"cleaners">> = {};
  for (const row of CLEANERS) {
    const cleanerId = await ctx.runMutation(api.cleaners.create, { companyId, name: row.name, engagement: row.engagement, phone: row.phone, skills: row.skills, serviceAreas: row.areas });
    await ctx.runMutation(api.cleaners.setStatus, { companyId, cleanerId, status: "ready" });
    await ctx.runMutation(api.availability.setWeek, { companyId, cleanerId, windows: windowsOf(row) });
    await ctx.runMutation(api.cleaners.setPay, { companyId, cleanerId, pay: row.pay });
    await ctx.runMutation(api.consent.record, { companyId, recipient: { kind: "cleaner", id: cleanerId }, channel: "sms", category: "operational", status: "granted", source: "onboarding", evidence: "Signed onboarding form (fictional demo record)." });
    cleaners[row.name] = cleanerId;
    count("cleaners");
  }

  // The clients, each with the place Juniper cleans and permission to text them about their visits.
  const clients: BaseSeed["clients"] = {};
  for (const row of CLIENTS) {
    const customerId = await ctx.runMutation(api.customers.create, { companyId, name: row.name, kind: row.kind, email: row.email, phone: row.phone, ...(row.notes ? { preferences: row.notes } : {}) });
    const propertyId = await ctx.runMutation(api.properties.create, { companyId, customerId, kind: row.propertyKind, address: { line1: row.line1, city: "Austin", region: "TX", postalCode: row.postalCode } });
    await ctx.runMutation(api.consent.record, { companyId, recipient: { kind: "customer", id: customerId }, channel: "sms", category: "operational", status: "granted", source: "web_form", evidence: "Booking form (fictional demo record)." });
    clients[row.name] = { customerId, propertyId };
    count("clients");
    count("properties");
  }

  // The schedule: four weeks of history and two weeks ahead, each visit with its regular cleaner. Visits are made
  // through the product (jobs.create); a visit already past is then completed as it would have been.
  const now = Date.now();
  const history: { jobId: Id<"jobs">; cleanerId: Id<"cleaners">; payCents: number; startsAt: number; endsAt: number; scope: string; reviewed: boolean }[] = [];
  const upcoming: { jobId: Id<"jobs">; cleanerId: Id<"cleaners">; payCents: number; startsAt: number; scope: string }[] = [];
  for (let offset = -HISTORY_DAYS; offset <= UPCOMING_DAYS; offset += 1) {
    const day = addLocalDays(anchorDay, offset, timezone);
    const weekday = new Date(atLocalMinute(day, 12 * 60, timezone)).getUTCDay();
    for (const client of CLIENTS) {
      if (!visitOn(client, offset, weekday)) continue;
      const service = serviceOf(client);
      const cleaner = CLEANERS[client.usual];
      const startsAt = atLocalMinute(day, client.startMinute, timezone);
      const endsAt = atLocalMinute(day, client.startMinute + service.minutes, timezone);
      const priceCents = priceOf(client);
      const scope = client.bedrooms ? `${client.bedrooms} bed, ${client.bathrooms} bath ${service.name.toLowerCase()}` : service.name;
      const jobId = await ctx.runMutation(api.jobs.create, {
        companyId,
        ...clients[client.name],
        serviceType: service.name,
        scope,
        requiredSkills: service.skills,
        priceCents,
        startsAt,
        endsAt,
      });
      count("visits");
      const payCents = payOf(cleaner, priceCents, service.minutes);
      if (endsAt <= now) history.push({ jobId, cleanerId: cleaners[cleaner.name], payCents, startsAt, endsAt, scope, reviewed: offset < -1 });
      else upcoming.push({ jobId, cleanerId: cleaners[cleaner.name], payCents, startsAt, scope });
    }
  }
  // Written in slices, so a long history never makes one oversized transaction.
  for (let i = 0; i < history.length; i += 40) await ctx.runMutation(internal.presenter.recordHistory, { companyId, runId: kit.runId, visits: history.slice(i, i + 40), upcoming: [] });
  for (let i = 0; i < upcoming.length; i += 40) await ctx.runMutation(internal.presenter.recordHistory, { companyId, runId: kit.runId, visits: [], upcoming: upcoming.slice(i, i + 40) });
  count("completedVisits", history.length);
  count("upcomingVisits", upcoming.length);

  // Money: an invoice for each reviewed visit in the last two weeks. Most are paid (a payment the Owner recorded,
  // simulated: no card was charged); the newest are still open.
  const twoWeeksAgo = addLocalDays(anchorDay, -14, timezone);
  const billable = history.filter((row) => row.reviewed && row.startsAt >= twoWeeksAgo);
  for (const [index, visit] of billable.entries()) {
    const { invoiceId } = await ctx.runMutation(api.finance.createInvoice, { companyId, jobId: visit.jobId });
    const detail = await ctx.runQuery(api.finance.invoice, { companyId, invoiceId });
    await ctx.runMutation(api.finance.issueInvoice, { companyId, invoiceId, revision: detail.revision, dueDate: null });
    count("invoices");
    if (index < billable.length - 6) {
      const issued = await ctx.runQuery(api.finance.invoice, { companyId, invoiceId });
      const date = new Date(visit.endsAt + 86_400_000).toISOString().slice(0, 10);
      await ctx.runMutation(api.finance.recordPayment, { companyId, invoiceId, amountCents: issued.totals.totalCents, method: index % 3 === 0 ? "check" : "zelle", receivedOn: date, reference: "Demo data: simulated payment", note: "Example payment in the presenter demo. No money moved.", confirmedReceived: true, clientKey: `demo-payment-${index}-${String(invoiceId).slice(-8)}` });
      count("payments");
    }
  }
  return { cleaners, clients, services, counts };
}
