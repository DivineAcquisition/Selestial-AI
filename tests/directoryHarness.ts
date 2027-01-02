/**
 * A made-up directory for Prospector's five views: places around Austin and public notices, on `.example` domains and with invented
 * names. Nothing here is a real business or agency, and no test reaches Overture or SAM.gov.
 */
import { vi } from "vitest";

import { api, internal } from "../convex/_generated/api";
import type { Id } from "../convex/_generated/dataModel";
import { placeOf, withoutRepeats, type DirectoryPlace, type OvertureRecord } from "../convex/lib/directory/overture";
import { blankSpec } from "../convex/lib/services/spec";
import { company, type T } from "./harness";
import { homeSpec, publish } from "./salesHarness";
import { billing } from "./setupBilling";

/** The middle of the made-up company's area. */
export const HOME = { lat: 30.267, lng: -97.743 };
export const RELEASE = "2026-12-16.0";

let n = 0;
/** One Overture record as its release files hold it. */
export function record(change: { name: string; kind?: string; primary?: string; lat?: number; lng?: number; street?: string; city?: string; zip?: string; state?: string; site?: string | null; phone?: string | null; status?: string; confidence?: number; id?: string; license?: string; dataset?: string }): OvertureRecord {
  n += 1;
  return {
    id: change.id ?? `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`,
    confidence: change.confidence ?? 0.92,
    websites: change.site === null ? null : [change.site ?? `https://${change.name.toLowerCase().replace(/[^a-z0-9]+/g, "-")}.example`],
    phones: change.phone === null ? null : [change.phone ?? "+15125550100"],
    addresses: [{ freeform: change.street ?? `${100 + n} Test St`, locality: change.city ?? "Austin", postcode: change.zip ?? "78701", region: `US-${change.state ?? "TX"}`, country: "US" }],
    names: { primary: change.name },
    sources: [{ dataset: change.dataset ?? "meta", license: change.license ?? "CDLA-Permissive-2.0", update_time: "2026-12-07T00:00:00.000Z" }, { dataset: "Overture", license: "CDLA-Permissive-2.0", update_time: "2026-12-11T00:00:00Z" }],
    operating_status: change.status ?? "open",
    basic_category: change.kind ?? "dental_clinic",
    taxonomy: { primary: change.primary ?? change.kind ?? "dental_clinic" },
    bbox: { xmin: change.lng ?? HOME.lng, ymin: change.lat ?? HOME.lat },
  };
}

/** The records a loader would keep, judged by the same rules. */
export function places(records: OvertureRecord[]): DirectoryPlace[] {
  return withoutRepeats(records.flatMap((row) => {
    const answer = placeOf(row);
    return answer.ok ? [answer.place] : [];
  })).places;
}

/** Loads them the way the loader does: everything in the areas they fall in, then each area marked loaded. */
export async function load(t: T, found: DirectoryPlace[], release = RELEASE, also: string[] = []) {
  const loadId = await t.mutation(internal.directory.startLoad, { release });
  for (let i = 0; i < found.length; i += 200) await t.mutation(internal.directory.putPlaces, { loadId, places: found.slice(i, i + 200) });
  const zips = new Set(found.flatMap((place) => (place.postalCode ? [`z:${place.postalCode}`] : [])));
  for (const key of new Set([...found.map((place) => place.area), ...zips, ...also])) {
    const mine = found.filter((place) => place.area === key || `z:${place.postalCode}` === key);
    const counts: Record<string, number> = {};
    for (const place of mine) counts[place.segment] = (counts[place.segment] ?? 0) + 1;
    await t.mutation(internal.directory.finishArea, { loadId, key, counts, regions: [...new Set(mine.map((place) => place.region))] });
  }
  await t.mutation(internal.directory.finishLoad, { loadId, received: found.length, kept: found.length, rejected: {} });
  await t.finishAllScheduledFunctions(vi.runAllTimers);
  return loadId;
}

/** A cleaning company on a plan with Prospector, working 12 miles around the middle, with the views on. */
export async function cleaner(t: T, subject = "owner-views", name = "Juniper Commercial Cleaning", area: { zips?: string[]; miles?: number; excluded?: string[] } = { miles: 12 }) {
  const owner = await company(t, subject, name);
  billing.seed(owner.companyId, { plan: "operate", grant: 1000 });
  await t.action(internal.billing.syncCompany, { companyId: owner.companyId });
  await t.run(async (ctx) => {
    const row = (await ctx.db.get(owner.companyId))!;
    await ctx.db.patch(owner.companyId, { businessSettings: { ...(row.businessSettings ?? {}), serviceAreas: area.zips ?? [], excludedAreas: area.excluded ?? [], radii: area.miles ? [{ id: "base", label: "Austin, TX", ...HOME, miles: area.miles }] : [] } as never });
  });
  await owner.as.mutation(api.compliance.updateIdentity, { companyId: owner.companyId, tradingName: name, address: { line1: "100 Congress Ave", city: "Austin", region: "TX", postalCode: "78701", country: "US" } });
  await publish(owner.as, owner.companyId, homeSpec({ ...blankSpec("commercial"), name: "Office cleaning", summary: "Offices and clinics.", category: "commercial", pricing: { method: "custom_quote", fromCents: 25000, laborMinutes: null } }));
  return { t, ...owner };
}
export type Cleaner = Awaited<ReturnType<typeof cleaner>>;

/** Everything that says money was spent or an outside source was asked, as it stands. */
export async function ledger(t: T, companyId: Id<"companies">) {
  return t.run(async (ctx) => ({
    receipts: (await ctx.db.query("prospectorReceipts").collect()).filter((row) => row.companyId === companyId).length,
    executions: (await ctx.db.query("aiExecutions").collect()).filter((row) => row.companyId === companyId).length,
    spend: (await ctx.db.query("prospectorSpend").collect()).filter((row) => row.companyId === companyId),
    messages: (await ctx.db.query("prospectorMessages").collect()).filter((row) => row.companyId === companyId).length,
    runs: (await ctx.db.query("prospectorRuns").collect()).filter((row) => row.companyId === companyId).length,
  }));
}

/** One SAM.gov record as its feed returns it. */
export function samRow(change: Record<string, unknown> & { noticeId: string; title?: string }): Record<string, unknown> {
  return {
    title: "Janitorial services, Federal Building",
    solicitationNumber: `W-${change.noticeId.toUpperCase()}`,
    fullParentPathName: "GENERAL SERVICES ADMINISTRATION.PUBLIC BUILDINGS SERVICE.R7 TEST OFFICE",
    postedDate: "2027-02-10",
    type: "Solicitation",
    typeOfSetAsideDescription: "Total Small Business Set-Aside (FAR 19.5)",
    responseDeadLine: "2027-03-20T14:00:00-05:00",
    naicsCode: "561720",
    classificationCode: "S201",
    active: "Yes",
    placeOfPerformance: { city: { code: "05000", name: "Austin" }, state: { code: "TX", name: "Texas" }, zip: "78701", country: { code: "USA", name: "UNITED STATES" } },
    uiLink: `https://sam.gov/opp/${change.noticeId}/view`,
    ...change,
  };
}
