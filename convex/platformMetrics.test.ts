/**
 * Staff metrics across companies (convex/platformMetrics.ts): staff only, counts only, and no provider cost
 * reaches the customer's own usage view (see also convex/aiCostPrivacy.test.ts).
 *
 * @vitest-environment edge-runtime
 */
import { describe, expect, it } from "vitest";

import { company, person, refusal, start } from "../tests/harness";
import { api } from "./_generated/api";

const ADMIN = { email: "ops-admin@selestial.example", name: "Ops Admin" };

describe("platform metrics", () => {
  it("are staff only, and a company member is told they don't exist", async () => {
    const t = start();
    const { as: owner } = await company(t, "owner_m", "Metric Co");
    await t.run((ctx) => ctx.db.insert("staff", { userId: "user_ops_admin", email: ADMIN.email, name: ADMIN.name, role: "admin", status: "active", addedAt: 0, addedBy: "console" }));
    const metrics = await t.withIdentity(person("user_ops_admin", ADMIN)).query(api.platformMetrics.overview, {});
    expect(metrics.companies).toMatchObject({ live: 1, capped: false });
    expect(metrics.activation.definition).toMatch(/14 to 90 days/);
    expect(JSON.stringify(metrics)).not.toMatch(/cost|margin|cents/i);
    expect(await refusal(owner.query(api.platformMetrics.overview, {}))).toMatch(/not found/i);
  });
});
