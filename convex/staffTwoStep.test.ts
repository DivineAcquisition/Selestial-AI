/**
 * Two-step verification for Selestial staff (convex/lib/support/access.ts requireStaffSecondFactor).
 * Every staff read and write needs a sign-in confirmed with a second factor in the last twelve hours;
 * admin-only and sensitive writes need one in the last ten minutes. A token without the `fva` claim
 * proves nothing and is refused.
 *
 * @vitest-environment edge-runtime
 */
import { describe, expect, it } from "vitest";

import { person, refusal, start } from "../tests/harness";
import { api } from "./_generated/api";
import { requireStaffSecondFactor } from "./lib/support/access";
import { CAPABILITY_LABELS, needsRecentVerification, RECENT_VERIFICATION_MINUTES, STAFF_VERIFIED_SESSION_MINUTES } from "./lib/support/catalog";

const ADMIN = { email: "ops-admin@selestial.example", name: "Ops Admin" };
const admin = (fva?: number[]) => person("user_ops_admin", { ...ADMIN, fva });

async function withAdmin() {
  const t = start();
  await t.run((ctx) => ctx.db.insert("staff", { userId: "user_ops_admin", email: ADMIN.email, name: ADMIN.name, role: "admin", status: "active", addedAt: 0, addedBy: "console" }));
  return t;
}

describe("staff two-step verification", () => {
  it("refuses every staff read from a sign-in with no second factor, or one that doesn't say", async () => {
    const t = await withAdmin();
    expect(await refusal(t.withIdentity(admin(undefined)).query(api.staff.list, {}))).toMatch(/doesn't say when you last used your second factor/);
    expect(await refusal(t.withIdentity(admin([1, -1])).query(api.staff.list, {}))).toMatch(/needs two-step verification/);
    expect(await refusal(t.withIdentity(admin([5, STAFF_VERIFIED_SESSION_MINUTES + 1])).query(api.staff.list, {}))).toMatch(/Confirm it's you/);
    expect(await t.withIdentity(admin([5, STAFF_VERIFIED_SESSION_MINUTES])).query(api.staff.list, {})).toHaveLength(1);
  });

  it("needs a second factor from the last ten minutes for admin-only and sensitive writes", async () => {
    const t = await withAdmin();
    const add = (fva: number[]) => t.withIdentity(admin(fva)).mutation(api.staff.add, { email: "new@selestial.example", name: "New", role: "reviewer" });
    expect(await refusal(add([60, RECENT_VERIFICATION_MINUTES + 1]))).toMatch(`last confirmed ${RECENT_VERIFICATION_MINUTES + 1} minutes ago`);
    await add([1, RECENT_VERIFICATION_MINUTES]);
    const rows = await t.run((ctx) => ctx.db.query("staff").collect());
    expect(rows.map((row) => row.email)).toContain("new@selestial.example");
  });

  it("still answers a non-staff caller 'Not found.', never a two-step prompt", async () => {
    const t = await withAdmin();
    const outsider = t.withIdentity(person("user_outsider", { fva: [1, -1] }));
    expect(await refusal(outsider.query(api.staff.list, {}))).toMatch(/not found/i);
    expect(await refusal(outsider.mutation(api.staff.add, { email: "x@selestial.example", name: "X", role: "reviewer" }))).toMatch(/not found/i);
    expect(await outsider.query(api.staff.me, {})).toBeNull();
  });

  it("does not bind or create a staff row for a sign-in that fails two-step", async () => {
    const t = start();
    // The founding admin may claim the first admin seat, but not without two-step.
    const founder = t.withIdentity(person("user_founder", { email: "malik@divineacquisition.io", fva: [1, -1] }));
    expect(await refusal(founder.mutation(api.staff.add, { email: "x@selestial.example", name: "X", role: "reviewer" }))).toMatch(/two-step/);
    expect(await t.run((ctx) => ctx.db.query("staff").collect())).toHaveLength(0);
  });

  it("tells the console how long ago the second factor was confirmed", async () => {
    const t = await withAdmin();
    expect(await t.withIdentity(admin([3, 7])).query(api.staff.me, {})).toMatchObject({ twoStep: { age: 7, recentMinutes: RECENT_VERIFICATION_MINUTES, sessionMinutes: STAFF_VERIFIED_SESSION_MINUTES } });
    expect(await t.withIdentity(admin(undefined)).query(api.staff.me, {})).toMatchObject({ twoStep: { age: null } });
  });

  it("classes every sensitive capability, and every admin-only write, as needing a recent second factor", () => {
    for (const [capability, { sensitive }] of Object.entries(CAPABILITY_LABELS)) expect(needsRecentVerification(capability as never, false)).toBe(sensitive);
    expect(needsRecentVerification(undefined, true)).toBe(true);
    expect(needsRecentVerification(undefined, false)).toBe(false);
  });

  it("marks a stale confirmation for a sensitive write as recent_sign_in, so the console asks for the code and retries", () => {
    const identity = (fva: unknown) => ({ ...person("x"), fva }) as never;
    const codeOf = (work: () => void) => {
      try {
        work();
      } catch (caught) {
        return (caught as { data?: { code?: string } }).data?.code;
      }
      return null;
    };
    expect(codeOf(() => requireStaffSecondFactor(identity([60, RECENT_VERIFICATION_MINUTES + 1]), "recent"))).toBe("recent_sign_in");
    expect(codeOf(() => requireStaffSecondFactor(identity([RECENT_VERIFICATION_MINUTES + 1, -1]), "recent", "interim_reverify"))).toBe("recent_sign_in");
    expect(codeOf(() => requireStaffSecondFactor(identity([STAFF_VERIFIED_SESSION_MINUTES + 1, -1]), "session", "interim_reverify"))).toBe("not_allowed");
    expect(codeOf(() => requireStaffSecondFactor(identity([2, -1]), "recent"))).toBe("not_allowed");
  });

  it("parses the claim as the sign-in service sends it (an array, or a JSON string)", () => {
    const identity = (fva: unknown) => ({ ...person("x"), fva }) as never;
    expect(() => requireStaffSecondFactor(identity("[2,3]"), "recent")).not.toThrow();
    expect(() => requireStaffSecondFactor(identity("not json"), "session")).toThrow(/doesn't say/);
    expect(() => requireStaffSecondFactor(identity([2]), "session")).toThrow(/doesn't say/);
  });
});

describe("the interim mode for a sign-in plan without second factors", () => {
  it("is off unless the deployment opts in, and then accepts a recently re-confirmed first factor on the same clocks", async () => {
    const before = process.env.STAFF_TWO_STEP;
    const t = await withAdmin();
    try {
      expect(await refusal(t.withIdentity(admin([2, -1])).query(api.staff.list, {}))).toMatch(/needs two-step verification/);
      process.env.STAFF_TWO_STEP = "interim_reverify";
      expect(await t.withIdentity(admin([2, -1])).query(api.staff.list, {})).toHaveLength(1);
      expect(await refusal(t.withIdentity(admin([STAFF_VERIFIED_SESSION_MINUTES + 1, -1])).query(api.staff.list, {}))).toMatch(/code we email you/);
      const add = (fva: number[]) => t.withIdentity(admin(fva)).mutation(api.staff.add, { email: "interim@selestial.example", name: "Interim", role: "reviewer" });
      expect(await refusal(add([RECENT_VERIFICATION_MINUTES + 1, -1]))).toMatch(/last ten minutes/);
      await add([3, -1]);
      // A token that doesn't say is still refused, and a real second factor still follows its own clock.
      expect(await refusal(t.withIdentity(admin(undefined)).query(api.staff.list, {}))).toMatch(/doesn't say/);
      expect(await t.withIdentity(admin([2, -1])).query(api.staff.me, {})).toMatchObject({ twoStep: { mode: "interim_reverify", firstFactorAge: 2 } });
    } finally {
      if (before === undefined) delete process.env.STAFF_TWO_STEP;
      else process.env.STAFF_TWO_STEP = before;
    }
  });

  it("never opens a support session on a re-confirmed first factor alone", async () => {
    const before = process.env.STAFF_TWO_STEP;
    process.env.STAFF_TWO_STEP = "interim_reverify";
    try {
      const { requireRecentVerification } = await import("./lib/support/access");
      expect(() => requireRecentVerification(admin([1, -1]) as never)).toThrow(/two-step verification/);
    } finally {
      if (before === undefined) delete process.env.STAFF_TWO_STEP;
      else process.env.STAFF_TWO_STEP = before;
    }
  });
});
