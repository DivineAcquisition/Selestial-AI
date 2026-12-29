/**
 * A company Selestial suspended, or one that is closing, in the middle of an ordinary week: a quote waiting for an answer, a
 * lead to check back with, a visit tomorrow with its cleaner, one with nobody yet, and an unpaid invoice. Every scheduled job
 * runs past all of it, and nobody outside the company hears anything (docs/reliability/44-stress-pass.md).
 *
 * @vitest-environment edge-runtime
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { linkFor } from "../tests/dispatchHarness";
import { runEveryCron } from "../tests/everyCron";
import { AREA, dispatchJob, dispatchPlace, HOUR } from "../tests/harness";
import { agentSetup, agentTestEnv, flush, PROSPECT } from "../tests/salesHarness";
import { api } from "./_generated/api";
import { mockEmails } from "./lib/messaging/email";
import { mockOutbox } from "./lib/messaging/provider";

const DAY = 24 * HOUR;
const LATER = "+15550107071";
const CLEANERS = ["+15550101010", "+15550102020"];

describe("while every scheduled job runs", () => {
  let undo: () => void;
  beforeEach(() => {
    undo = agentTestEnv();
    // Addresses are looked up at the Census geocoder: it answers that it knows none. Anything else is still refused.
    const guarded = globalThis.fetch;
    vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => String(input instanceof Request ? input.url : input).startsWith("https://geocoding.geo.census.gov/") ? Response.json({ result: { addressMatches: [] } }) : guarded(input, init));
  });
  afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); undo(); });

  async function week(change: "open" | "suspended" | "closing") {
    const s = await agentSetup({ autonomous: true, cleaners: 2 });
    const { t, as, companyId } = s;
    await s.text(PROSPECT.phone, `House cleaning please, 3 bed 2 bath, ${AREA}`, "evt-1");
    await s.text(LATER, `House cleaning please, 2 bed 1 bath, ${AREA}`, "evt-2");
    await flush(t);
    vi.setSystemTime(Date.now() + HOUR);
    await s.text(LATER, "next month maybe", "evt-3");
    await flush(t);
    for (const action of ["dispatch.request_acceptance", "dispatch.send_replacement_offer", "dispatch.run_backup_coverage", "dispatch.send_reminder"]) await as.mutation(api.permissions.set, { companyId, action, level: "execute" });
    // Both cleaners can be texted. One accepts the first visit from their link; the second visit's offer is still unanswered.
    for (const [i, cleaner] of (await t.run((ctx) => ctx.db.query("cleaners").collect())).entries()) await as.mutation(api.cleaners.update, { companyId, cleanerId: cleaner._id, phone: CLEANERS[i]! });
    const place = await dispatchPlace(as, companyId);
    const visit = await dispatchJob(as, companyId, place, { priceCents: 24000 });
    await flush(t);
    const asked = CLEANERS.find((phone) => mockOutbox.some((row) => row.to === phone))!;
    await t.mutation(api.links.acceptOffer, { token: linkFor(asked, "offer") });
    await flush(t);
    await dispatchJob(as, companyId, place, { priceCents: 24000 });
    await flush(t);
    expect((await t.run((ctx) => ctx.db.query("assignments").collect())).map((row) => row.status)).toEqual(["accepted", "offered"]);
    const { invoiceId } = await as.mutation(api.finance.createInvoice, { companyId, jobId: visit });
    await as.mutation(api.finance.issueInvoice, { companyId, invoiceId, revision: 0, dueDate: null });
    await flush(t);
    const at = Date.now();
    if (change !== "open") await t.run(async (ctx) => { const row = (await ctx.db.get(companyId))!; await ctx.db.patch(companyId, { suspendedAt: at, ...(change === "closing" ? { closingAt: at, pausedAgents: ["sales", "recruiter", "dispatch", "retention", "marketing", "customer-care", "quality"] as typeof row.pausedAgents } : {}) }); });
    const before = { texts: mockOutbox.length, emails: mockEmails.length, offers: (await t.run((ctx) => ctx.db.query("assignments").collect())).length };
    const failed: { name: string; why: string }[] = [];
    for (const step of [3 * HOUR, 12 * HOUR, 9 * HOUR, 2 * HOUR, HOUR, DAY, 2 * DAY, 3 * DAY, 7 * DAY, 20 * DAY]) {
      vi.advanceTimersByTime(step);
      failed.push(...(await runEveryCron(t)).failed);
    }
    return {
      failed,
      texts: mockOutbox.slice(before.texts).map((row) => row.to),
      emails: mockEmails.slice(before.emails).map((row) => JSON.stringify(row)),
      offers: (await t.run((ctx) => ctx.db.query("assignments").collect())).length - before.offers,
      charged: (await t.run((ctx) => ctx.db.query("payments").collect())).length,
    };
  }

  it("writes to the customers and cleaners of an open company, so the jobs below did reach this work", async () => {
    const got = await week("open");
    expect(got.failed).toEqual([]);
    expect(got.texts).toEqual(expect.arrayContaining([PROSPECT.phone, LATER]));
    expect(got.texts.filter((to) => CLEANERS.includes(to))).not.toEqual([]);
  }, 240_000);

  it.each(["suspended", "closing"] as const)("sends nothing to anybody outside a company that is %s, offers no work and charges nothing", async (change) => {
    const got = await week(change);
    expect(got.failed).toEqual([]);
    expect(got).toMatchObject({ texts: [], offers: 0, charged: 0 });
    expect(got.emails.filter((row) => row.includes(PROSPECT.email) || !row.includes("owner"))).toEqual([]);
  }, 240_000);
});
