/**
 * @vitest-environment edge-runtime
 *
 * Platform review (P3-092): deleting a company ends its HighLevel connection as a disconnect does, so an agency's
 * token that no other company uses is forgotten with it (convex/companyDeletion.ts, convex/highlevel.ts).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { dispatchTestEnv } from "../tests/dispatchHarness";
import { staffWith } from "../tests/harness";
import { fakeHighLevel, highLevelEnv, install } from "../tests/highlevelHarness";
import { qualitySetup } from "../tests/qualityHarness";
import { api } from "./_generated/api";

let undoDispatch: () => void;
let env: Awaited<ReturnType<typeof highLevelEnv>>;

beforeEach(async () => {
  undoDispatch = dispatchTestEnv();
  env = await highLevelEnv();
});
afterEach(() => {
  env.undo();
  undoDispatch();
});

const DESTROYER = { subject: "user_destroyer", email: "destroyer@selestial.example", name: "Dee Stroyer", emailVerified: true, fva: [1, 1] };

describe("HighLevel agency token and company deletion", () => {
  // P3-092. Before the repair: the company's credential rows were deleted, but the agency's sealed token stayed with no company using it.
  // A whole company deletion runs every scheduled step; it takes 4–5 s alone, so the 5 s default timed out under CI load.
  it("deleting the only company an agency install serves forgets the agency's token", { timeout: 30_000 }, async () => {
    const s = await qualitySetup();
    fakeHighLevel();
    await install(s, "agency-code");
    const agencies = () => s.t.run(async (ctx) => ctx.db.query("highlevelAgencies").collect());
    expect(await agencies()).toHaveLength(1);
    await s.t.run((ctx) => ctx.db.patch(s.companyId, { plan: undefined }));
    const company = await s.t.run((ctx) => ctx.db.get(s.companyId));
    const { reference } = await s.as.mutation(api.dataRights.requestCompanyDeletion, { companyId: s.companyId });
    const requestId = await s.t.run(async (ctx) => (await ctx.db.query("trustRequests").withIndex("by_reference", (q) => q.eq("reference", reference)).unique())!._id);
    await staffWith(s.t, DESTROYER, ["records.destroy"]);
    const { deletionId } = await s.t.withIdentity(DESTROYER).mutation(api.companyDeletion.start, { requestId, confirmName: company!.name });
    await s.t.finishAllScheduledFunctions(vi.runAllTimers);
    expect((await s.t.run((ctx) => ctx.db.get(deletionId)))!.status).toBe("completed");
    expect(await s.t.run(async (ctx) => ctx.db.query("highlevelCredentials").collect())).toEqual([]);
    expect(await agencies()).toEqual([]);
  });
});
