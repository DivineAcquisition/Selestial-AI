/**
 * The Oak Street callout (docs/workflows/03-callout-cover.md), shared by the tests that run it end to end
 * (convex/workflowsOakStreet.test.ts) and with the agent runtime on (convex/workflowsRuntimeOwnership.test.ts).
 *
 * 12 Oak Street, Thursday March 4, 2027 at 9:00 AM in Chicago. Jo drops out on Wednesday at 4:00 PM. Priya has
 * cleaned the home four times, Mia twice, Sam never. Fictional people only.
 */
import { expect, vi } from "vitest";

import { api } from "../convex/_generated/api";
import type { Doc, Id } from "../convex/_generated/dataModel";
import type { CalloutSettings } from "../convex/lib/workflows/callout";
import { flush, linkFor } from "./dispatchHarness";
import { AREA, company, dispatchCleaner, HOUR, person, PRICE, readyMessaging, staffWith, start, type T } from "./harness";

export const MINUTE = 60_000;
export const THURSDAY = 4;
/** Thursday March 4, 2027, 9:00 AM in Chicago (UTC-6 that day). */
export const VISIT = Date.UTC(2027, 2, 4, 15, 0);
export const VISIT_END = VISIT + 2 * HOUR;
/** Wednesday March 3, 4:00 PM in Chicago. */
export const DROP = Date.UTC(2027, 2, 3, 22, 0);

export const PHONE = { Jo: "+15550301010", Priya: "+15550302020", Mia: "+15550303030", Sam: "+15550304040", Noor: "+15550305050", Alex: "+15550306060" } as const;
export type Name = keyof typeof PHONE;

/** The owner's first words, then "make that five minutes and have Care draft a message for the customer". */
export const FIRST: CalloutSettings = { offerMinutes: 10, withinHours: 24, maxAttempts: 3, careUpdate: false };
export const SECOND: CalloutSettings = { offerMinutes: 5, withinHours: 24, maxAttempts: 3, careUpdate: true };

export async function publish(as: ReturnType<T["withIdentity"]>, companyId: Id<"companies">, settings: CalloutSettings) {
  const view = await as.query(api.workflows.callout, { companyId });
  const { version } = await as.mutation(api.workflows.saveDraft, { companyId, settings, expectedVersion: view.draft?.version ?? null });
  const run = await as.mutation(api.workflows.testRun, { companyId, draftVersion: version });
  expect(run.runs.filter((row) => !row.passed).map((row) => `${row.scenario}: ${row.broken.join(" ")}`)).toEqual([]);
  return as.mutation(api.workflows.publish, { companyId, draftVersion: version });
}

/**
 * Oak Street Cleaning (fictional): Jo has accepted the Thursday visit; the other cleaners are hired after, so Jo
 * was the one first offered it. Workflows are switched on by Selestial staff and the owner's rule is published,
 * unless `rule` is false.
 */
export async function oakStreet(options: { others?: Name[]; rule?: boolean; quietForWork?: boolean } = {}) {
  const t = start();
  const { as, companyId } = await company(t, "owner-oak", "Oak Street Cleaning");
  await readyMessaging(t, companyId, "Oak Street Cleaning");
  for (const action of ["dispatch.request_acceptance", "dispatch.send_replacement_offer", "dispatch.run_backup_coverage", "dispatch.send_reminder"]) {
    await as.mutation(api.permissions.set, { companyId, action, level: "execute" });
  }
  const customerId = await as.mutation(api.customers.create, { companyId, name: "Dana Reyes", kind: "home" });
  const propertyId = await as.mutation(api.properties.create, { companyId, customerId, kind: "home", address: { line1: "12 Oak Street", city: "Austin", region: "TX", postalCode: AREA } });
  const cleaners = {} as Record<Name, Id<"cleaners">>;
  const hire = async (name: Name) => {
    const cleanerId = await dispatchCleaner(as, companyId, name);
    await as.mutation(api.cleaners.update, { companyId, cleanerId, phone: PHONE[name] });
    await as.mutation(api.availability.setWeek, { companyId, cleanerId, windows: [{ weekday: THURSDAY, startMinute: 7 * 60, endMinute: 17 * 60 }] });
    cleaners[name] = cleanerId;
    return cleanerId;
  };
  await hire("Jo");
  const jobId = await as.mutation(api.jobs.create, { companyId, customerId, propertyId, serviceType: "standard", scope: "3 bed, 2 bath standard clean", startsAt: VISIT, endsAt: VISIT_END, priceCents: PRICE });
  await flush(t);
  const jo = await t.mutation(api.links.acceptOffer, { token: linkFor(PHONE.Jo, "offer") });
  expect(jo.status).toBe("accepted");
  await flush(t);
  for (const name of options.others ?? (["Priya", "Mia", "Sam"] as Name[])) await hire(name);
  // Earlier visits to the same home: Priya four, Mia two. Recorded directly, as finished work would leave them.
  await t.run(async (ctx) => {
    const job = (await ctx.db.get(jobId))!;
    const joRow = (await ctx.db.query("assignments").withIndex("by_company_job", (q) => q.eq("companyId", companyId).eq("jobId", jobId)).collect()).find((row) => row.status === "accepted")!;
    // The stored fields without the system ones, to copy into earlier rows.
    const fieldsOf = (row: object) => Object.fromEntries(Object.entries(row).filter(([key]) => !key.startsWith("_")));
    const jobFields = fieldsOf(job);
    const rowFields = fieldsOf(joRow);
    for (let week = 1; week <= 4; week += 1) {
      const startsAt = VISIT - week * 7 * 24 * HOUR;
      const earlier = await ctx.db.insert("jobs", { ...jobFields, startsAt, endsAt: startsAt + 2 * HOUR, status: "completed" } as Omit<Doc<"jobs">, "_id" | "_creationTime">);
      for (const name of week <= 2 ? (["Priya", "Mia"] as const) : (["Priya"] as const)) {
        if (!cleaners[name]) continue;
        await ctx.db.insert("assignments", { ...rowFields, jobId: earlier, cleanerId: cleaners[name], jobStartsAt: startsAt, offeredAt: startsAt - 48 * HOUR, respondBy: startsAt - 47 * HOUR } as Omit<Doc<"assignments">, "_id" | "_creationTime">);
      }
    }
  });
  if (options.quietForWork) {
    await t.run(async (ctx) => {
      const profile = (await ctx.db.query("complianceProfiles").withIndex("by_company", (q) => q.eq("companyId", companyId)).first())!;
      await ctx.db.patch(profile._id, { messaging: { ...profile.messaging, quietHours: { start: "21:00", end: "08:00", appliesToOperational: true } } });
    });
  }
  const staff = person("staff-ada");
  await staffWith(t, staff, []);
  const staffAs = t.withIdentity(staff);
  if (options.rule !== false) {
    await staffAs.mutation(api.workflows.setEnabled, { companyId, enabled: true, note: "Pilot company for the callout workflow (test)." });
    expect(await publish(as, companyId, FIRST)).toEqual({ revision: 1 });
    expect(await publish(as, companyId, SECOND)).toEqual({ revision: 2 });
  }

  const offers = async () =>
    t.run(async (ctx) =>
      (await ctx.db.query("assignments").withIndex("by_company_job", (q) => q.eq("companyId", companyId).eq("jobId", jobId)).collect())
        .filter((row) => row.coverageRequestId !== undefined || row.cleanerId !== cleaners.Jo)
        .sort((a, b) => a.offeredAt - b.offeredAt),
    );
  const nameOf = (cleanerId: Id<"cleaners">) => (Object.entries(cleaners) as [Name, Id<"cleaners">][]).find(([, id]) => id === cleanerId)?.[0];
  const requests = () => t.run(async (ctx) => ctx.db.query("coverageRequests").withIndex("by_company_job", (q) => q.eq("companyId", companyId).eq("jobId", jobId)).collect());
  const events = (type: string) => t.run(async (ctx) => (await ctx.db.query("events").withIndex("by_company_at", (q) => q.eq("companyId", companyId)).collect()).filter((row) => row.type === type));
  /** Jo drops out through her own job link, at `at`. */
  const drop = async (at = DROP) => {
    vi.setSystemTime(at);
    await t.mutation(api.links.cannotAttendJob, { token: jo.jobToken!, reason: "Family emergency" });
    await flush(t);
  };
  /** Moves the clock and lets every deadline that passes run, as the scheduler would. */
  const advance = async (ms: number) => {
    vi.advanceTimersByTime(ms);
    await t.finishInProgressScheduledFunctions();
    await flush(t);
  };
  return { t, as, staffAs, companyId, jobId, cleaners, jo, offers, nameOf, requests, events, drop, advance };
}
