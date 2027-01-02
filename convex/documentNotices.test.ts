/**
 * @vitest-environment edge-runtime
 *
 * The in-product notice about a changed document (convex/trust.ts documentNotices): the reworded Privacy
 * notice (newest version, December 30, 2026, which carries forward the November 27 retention change) is shown to
 * people who already had an account, once each, until they close it.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { addMember, company, start } from "../tests/harness";
import { api } from "./_generated/api";
import { noticesDue } from "./lib/trust/documents";

const BEFORE = Date.UTC(2026, 11, 1, 15);
const AFTER = Date.UTC(2026, 11, 30, 15);

describe("changed-document notices", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("tells existing members once each, and not people who joined after the change", async () => {
    const t = start();
    vi.setSystemTime(BEFORE);
    const owner = await company(t, "owner-a", "Alpha Cleaning");
    const manager = await addMember(t, owner.as, owner.companyId, "mgr", "manager");
    vi.setSystemTime(AFTER);
    const late = await addMember(t, owner.as, owner.companyId, "office", "office");
    const shown = await owner.as.query(api.trust.documentNotices, { companyId: owner.companyId });
    expect(shown).toHaveLength(2);
    expect(shown).toEqual(expect.arrayContaining([expect.objectContaining({ documentId: "terms-2026-12-28", notice: expect.stringContaining("operated by Divine Agency LLC") }), expect.objectContaining({ documentId: "privacy-2026-12-30", kind: "privacy", title: "Privacy Notice", effectiveOn: "2026-12-30", notice: expect.stringMatching(/Google calendars your Owner chooses.*stay in its workspace after its plan ends/) })]));
    expect(await manager.query(api.trust.documentNotices, { companyId: owner.companyId })).toHaveLength(2);
    expect(await late.query(api.trust.documentNotices, { companyId: owner.companyId })).toEqual([]);
    // Closing it is remembered for that person only, and closing twice changes nothing.
    await owner.as.mutation(api.trust.dismissDocumentNotice, { companyId: owner.companyId, documentId: "privacy-2026-12-30" });
    await owner.as.mutation(api.trust.dismissDocumentNotice, { companyId: owner.companyId, documentId: "privacy-2026-12-30" });
    expect((await owner.as.query(api.trust.documentNotices, { companyId: owner.companyId })).map((row) => row.documentId)).toEqual(["terms-2026-12-28"]);
    expect(await manager.query(api.trust.documentNotices, { companyId: owner.companyId })).toHaveLength(2);
    expect(await t.run(async (ctx) => (await ctx.db.query("documentNoticeDismissals").collect()).length)).toBe(1);
  });

  it("is announced only while in force and recent, and only for versions with a notice", () => {
    const published = [{ documentId: "privacy-2026-12-30", status: "published" }];
    expect(noticesDue(published, AFTER).map((row) => row.id)).toEqual(["terms-2026-12-28", "privacy-2026-12-30"]);
    expect(noticesDue(published, Date.UTC(2026, 11, 23))).toEqual([]);
    expect(noticesDue(published, Date.UTC(2027, 2, 30))).toEqual([]);
    // A superseded version is no longer announced, even while recent.
    expect(noticesDue([{ documentId: "privacy-2026-11-27", status: "published" }], AFTER).map((row) => row.id)).not.toContain("privacy-2026-11-27");
    // Withdrawn by staff: not announced.
    expect(noticesDue([{ documentId: "privacy-2026-12-30", status: "withdrawn" }], AFTER).map((row) => row.id)).toEqual(["terms-2026-12-28"]);
  });
});
