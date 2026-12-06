/** Review dates and expiry: knowledge is asked about when it is due, and leaves the index when it expires. */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { company, NOW, runSteps, start } from "../tests/harness";
import { teach } from "../tests/knowledgeHarness";
import { api, internal } from "./_generated/api";

const DAY = 86_400_000;

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
});
afterEach(() => vi.useRealTimers());

describe("knowledge maintenance", () => {
  it("opens one Due for review item when a review date passes, keeps the words working, and 'Still right' sets the next date", async () => {
    const t = start();
    const { as, companyId } = await company(t, "owner-m", "Maint Cleaning");
    const entryId = await teach(as, companyId, { collection: "policies", title: "Keys", body: "We keep client keys in a locked box, coded, never labelled with an address." });
    await as.mutation(api.knowledgeBase.settings, { companyId, entryId, reviewEveryDays: 30 });

    await t.mutation(internal.knowledgeMaintenance.company, { companyId });
    expect(await as.query(api.knowledgeBase.reviews, { companyId })).toHaveLength(0);

    vi.setSystemTime(NOW + 31 * DAY);
    await t.mutation(internal.knowledgeMaintenance.company, { companyId });
    await t.mutation(internal.knowledgeMaintenance.company, { companyId });
    let items = (await as.query(api.knowledgeBase.reviews, { companyId })).filter((i) => i.kind === "review_due");
    expect(items).toHaveLength(1);
    expect(items[0].line).toMatch(/Agents still use it/);
    const passages = await t.run(async (ctx) => (await ctx.db.query("knowledgePassages").collect()).filter((p) => p.entryId === entryId));
    expect(passages.length).toBeGreaterThan(0);

    await as.mutation(api.knowledgeBase.resolveReview, { companyId, reviewId: items[0].id, outcome: "resolved" });
    const entry = await t.run(async (ctx) => ctx.db.get(entryId));
    expect(entry!.reviewDueAt! - (NOW + 61 * DAY)).toBeLessThan(1000);
    expect(entry!.reviewDueAt).toBeGreaterThanOrEqual(NOW + 61 * DAY);
    await t.mutation(internal.knowledgeMaintenance.company, { companyId });
    items = (await as.query(api.knowledgeBase.reviews, { companyId })).filter((i) => i.kind === "review_due");
    expect(items).toHaveLength(0);
  });

  it("takes an expired entry out of the index and says so", async () => {
    const t = start();
    const { as, companyId } = await company(t, "owner-n", "Expiry Cleaning");
    const entryId = await teach(as, companyId, { collection: "policies", title: "Holiday promo", body: "Book before January 5 for a free fridge clean with any deep clean." });
    await as.mutation(api.knowledgeBase.settings, { companyId, entryId, effectiveUntil: NOW + 2 * DAY });

    vi.setSystemTime(NOW + 3 * DAY);
    await t.mutation(internal.knowledgeMaintenance.company, { companyId });
    const passages = await t.run(async (ctx) => (await ctx.db.query("knowledgePassages").collect()).filter((p) => p.entryId === entryId));
    expect(passages).toHaveLength(0);
    const items = (await as.query(api.knowledgeBase.reviews, { companyId })).filter((i) => i.kind === "review_due");
    expect(items).toMatchObject([{ line: expect.stringMatching(/agents stopped using it/) }]);
  });
  it("reaches every due entry, however many, a page at a time", async () => {
    const t = start();
    const { as, companyId } = await company(t, "owner-p", "Many Entries Cleaning");
    const entryId = await teach(as, companyId, { collection: "policies", title: "Keys", body: "We keep client keys in a locked box, coded, never labelled with an address." });
    await as.mutation(api.knowledgeBase.settings, { companyId, entryId, reviewEveryDays: 30 });
    await t.run(async (ctx) => {
      const { _id, _creationTime, ...entry } = (await ctx.db.get(entryId))!;
      void _id;
      void _creationTime;
      for (let i = 0; i < 449; i += 1) await ctx.db.insert("knowledgeEntries", { ...entry, title: `Keys ${i}` });
    });

    vi.setSystemTime(NOW + 31 * DAY);
    await t.mutation(internal.knowledgeMaintenance.company, { companyId });
    await runSteps(t, { "knowledgeMaintenance:moreEntries": internal.knowledgeMaintenance.moreEntries });
    const due = await t.run(async (ctx) => (await ctx.db.query("knowledgeReviews").collect()).filter((r) => r.companyId === companyId && r.detail.kind === "review_due").length);
    expect(due).toBe(450);
  });
});
