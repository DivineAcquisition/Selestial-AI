/**
 * @vitest-environment edge-runtime
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { accepted, dispatchTestEnv, flush, setup } from "../tests/dispatchHarness";
import { addMember, company, JOB_END, JOB_START, refusal, start } from "../tests/harness";
import { api } from "./_generated/api";
import { checkedMinutes, defaultMinutes, estimatedHours, mergedMinutes, paidInPeriod } from "./lib/value/report";

const DAY = 86_400_000;

describe("the value report's arithmetic", () => {
  it("keeps the Owner's minutes in range and refuses a value outside it instead of changing it", () => {
    expect(mergedMinutes({ messages_delivered: 5, unknown: 99, visits_staffed: 9999 })).toMatchObject({ messages_delivered: 5, visits_staffed: 240, bookings_confirmed: 15 });
    expect(checkedMinutes({ visits_staffed: 300 })).toEqual({ ok: false, problem: "Minutes must be a whole number from 0 to 240." });
    expect(checkedMinutes({ visits_staffed: 2.5 })).toMatchObject({ ok: false });
    expect(checkedMinutes({ other: 3 })).toEqual({ ok: false, problem: "That isn't one of the activities in the report." });
    expect(checkedMinutes({ visits_staffed: 20 })).toMatchObject({ ok: true, minutes: { visits_staffed: 20, messages_delivered: 3 } });
  });

  it("works out hours from counts and minutes, and counts only paid US-dollar invoices in the period", () => {
    const hours = estimatedHours({ messages_delivered: 20, visits_staffed: 5, bookings_confirmed: 0, visit_reports: 4 }, defaultMinutes());
    // 20×3 + 5×12 + 4×6 = 144 minutes.
    expect(hours.total).toBe(2.4);
    expect(hours.byActivity).toEqual({ messages_delivered: 1, visits_staffed: 1, bookings_confirmed: 0, visit_reports: 0.4 });
    const invoices = [
      { status: "paid", cents: 9900, createdAt: 10, currency: "usd" },
      { status: "open", cents: 9900, createdAt: 20, currency: "usd" },
      { status: "paid", cents: 5000, createdAt: 200, currency: "usd" },
      { status: "paid", cents: 100, createdAt: 30, currency: "eur" },
    ];
    expect(paidInPeriod(invoices, 0, 100)).toEqual({ cents: 9900, count: 2, otherCurrency: true });
  });
});

describe("Reports → What Selestial did", () => {
  let undo = () => {};
  beforeEach(() => {
    undo = dispatchTestEnv();
  });
  afterEach(() => undo());

  it("is the Owner's alone, and says plainly when there is nothing yet and billing can't be read", async () => {
    const t = start();
    const { as, companyId } = await company(t, "owner-a", "Alpha Cleaning");
    const now = Date.now();
    const report = await as.query(api.valueReport.view, { companyId, from: now - 30 * DAY, to: now });
    expect(report).toMatchObject({ anyWork: false, hours: null, customized: false, cost: { available: false } });
    expect(report.work.every((row) => row.count === 0)).toBe(true);
    const manager = await addMember(t, as, companyId, "manager-a", "manager");
    expect(await refusal(manager.query(api.valueReport.view, { companyId, from: now - 30 * DAY, to: now }))).toBe("Not allowed.");
    expect(await refusal(manager.mutation(api.valueReport.saveMinutes, { companyId, minutes: { visits_staffed: 5 } }))).toBe("Not allowed.");
    const other = await company(t, "owner-b", "Beta Cleaning");
    expect(await refusal(other.as.query(api.valueReport.view, { companyId, from: now - 30 * DAY, to: now }))).toMatch(/Not (found|allowed)/);
    expect(await refusal(as.query(api.valueReport.view, { companyId, from: now, to: now - DAY }))).toBe("Choose a period.");
  });

  it("counts a visit staffed through the cleaner's link and the crew's report, and re-estimates at the Owner's minutes", async () => {
    const s = await setup();
    const a = await accepted(s);
    vi.setSystemTime(JOB_START);
    await s.t.mutation(api.links.checkInJob, { token: a.jobToken });
    vi.setSystemTime(JOB_END - 10 * 60_000);
    await s.t.mutation(api.links.submitJob, { token: a.jobToken, incomplete: false });
    await flush(s.t);
    const range = { companyId: s.companyId, from: JOB_START - 7 * DAY, to: JOB_END + DAY };
    let report = await s.as.query(api.valueReport.view, range);
    const count = (key: string) => report.work.find((row) => row.key === key)!.count;
    expect(report.anyWork).toBe(true);
    expect(count("visits_staffed")).toBe(1);
    expect(count("visit_reports")).toBe(1);
    expect(count("messages_delivered")).toBeGreaterThan(0);
    const minutesAt = (m: Record<string, number>) => Math.round(((count("messages_delivered") * m.messages_delivered + m.visits_staffed + m.visit_reports) / 60) * 10) / 10;
    expect(report.hours).toBe(minutesAt({ messages_delivered: 3, visits_staffed: 12, visit_reports: 6 }));

    expect(await refusal(s.as.mutation(api.valueReport.saveMinutes, { companyId: s.companyId, minutes: { visits_staffed: 500 } }))).toBe("Minutes must be a whole number from 0 to 240.");
    await s.as.mutation(api.valueReport.saveMinutes, { companyId: s.companyId, minutes: { messages_delivered: 0, visits_staffed: 60, visit_reports: 0 } });
    report = await s.as.query(api.valueReport.view, range);
    expect(report).toMatchObject({ customized: true, hours: 1 });
    await s.as.mutation(api.valueReport.saveMinutes, { companyId: s.companyId, minutes: {}, reset: true });
    expect((await s.as.query(api.valueReport.view, range)).customized).toBe(false);

    // A period with no visits has nothing to estimate.
    expect(await s.as.query(api.valueReport.view, { companyId: s.companyId, from: JOB_END + 30 * DAY, to: JOB_END + 60 * DAY })).toMatchObject({ anyWork: false, hours: null });
  });
});
