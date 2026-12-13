/**
 * Server drafts (convex/drafts.ts): kept per person, company and record; private to the person who wrote them;
 * size-capped; expired after 14 days.
 *
 * @vitest-environment edge-runtime
 */
import { afterEach, describe, expect, it, vi } from "vitest";

import { addMember, company, refusal, start, TERMS } from "../tests/harness";
import { api, internal } from "./_generated/api";

const patch = (value: object) => JSON.stringify(value);

describe("server drafts", () => {
  afterEach(() => vi.useRealTimers());

  it("keeps a person's unsaved edits for a record, and gives them back only to that person", async () => {
    const t = start();
    const { as, companyId } = await company(t, "owner|drafts", "Sparkle Drafts");
    const manager = await addMember(t, as, companyId, "manager|drafts", "manager");
    await as.mutation(api.drafts.save, { companyId, scope: "setup", recordKey: "setup", base: 4, patch: patch({ company: { name: "Sparkle & Co" } }) });
    expect(await as.query(api.drafts.mine, { companyId, scope: "setup", recordKey: "setup" })).toMatchObject({ base: 4, patch: { company: { name: "Sparkle & Co" } } });
    expect(await manager.query(api.drafts.mine, { companyId, scope: "setup", recordKey: "setup" })).toBeNull();
    // Saving again replaces the one draft; it never piles up.
    await as.mutation(api.drafts.save, { companyId, scope: "setup", recordKey: "setup", base: 5, patch: patch({ priority: "bookings" }) });
    expect(await t.run((ctx) => ctx.db.query("drafts").collect())).toHaveLength(1);
    await manager.mutation(api.drafts.clear, { companyId, scope: "setup", recordKey: "setup" });
    expect(await as.query(api.drafts.mine, { companyId, scope: "setup", recordKey: "setup" })).toMatchObject({ base: 5 });
    await as.mutation(api.drafts.clear, { companyId, scope: "setup", recordKey: "setup" });
    expect(await as.query(api.drafts.mine, { companyId, scope: "setup", recordKey: "setup" })).toBeNull();
  });

  it("never shows a draft in another company", async () => {
    const t = start();
    const first = await company(t, "owner|two-companies", "First Co");
    await first.as.mutation(api.drafts.save, { companyId: first.companyId, scope: "setup", recordKey: "setup", base: 1, patch: patch({ priority: "bookings" }) });
    const second = await first.as.mutation(api.companies.create, { name: "Second Co", timezone: "America/Chicago", acceptTerms: TERMS });
    expect(await first.as.query(api.drafts.mine, { companyId: second, scope: "setup", recordKey: "setup" })).toBeNull();
  });

  it("refuses a draft that is too large or isn't a form's fields", async () => {
    const t = start();
    const { as, companyId } = await company(t, "owner|big-draft", "Big Drafts");
    expect(await refusal(as.mutation(api.drafts.save, { companyId, scope: "setup", recordKey: "setup", base: 1, patch: patch({ note: "x".repeat(40 * 1024) }) }))).toMatch(/too large/);
    expect(await refusal(as.mutation(api.drafts.save, { companyId, scope: "setup", recordKey: "setup", base: 1, patch: "[1,2]" }))).toMatch(/couldn't be read/);
    expect(await refusal(as.mutation(api.drafts.save, { companyId, scope: "setup", recordKey: "setup", base: 1, patch: "{" }))).toMatch(/couldn't be read/);
  });

  it("deletes drafts after fourteen days", async () => {
    vi.useFakeTimers();
    const t = start();
    const { as, companyId } = await company(t, "owner|old-draft", "Old Drafts");
    await as.mutation(api.drafts.save, { companyId, scope: "setup", recordKey: "setup", base: 1, patch: patch({ priority: "bookings" }) });
    vi.advanceTimersByTime(13 * 24 * 60 * 60 * 1000);
    expect(await t.mutation(internal.drafts.purge, {})).toEqual({ deleted: 0 });
    vi.advanceTimersByTime(2 * 24 * 60 * 60 * 1000);
    expect(await as.query(api.drafts.mine, { companyId, scope: "setup", recordKey: "setup" })).toBeNull();
    expect(await t.mutation(internal.drafts.purge, {})).toEqual({ deleted: 1 });
  });
});
