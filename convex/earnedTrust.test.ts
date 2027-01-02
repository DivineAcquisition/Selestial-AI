/**
 * @vitest-environment edge-runtime
 *
 * Learning from people's decisions (convex/lib/controls/trust.ts): what an agent is told before it works, and when the
 * Owner is offered to let it stop asking. It never raises its own permission.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { addMember, company, start } from "../tests/harness";
import { api } from "./_generated/api";
import { requestApproval } from "./lib/approvalQueue";
import { decisionLessons } from "./lib/controls/trust";

const NOW = Date.UTC(2026, 10, 18, 17, 0);
const REPLY = "sales.reply_and_quote";

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
});
afterEach(() => vi.useRealTimers());

async function setup() {
  const t = start();
  const { as, companyId } = await company(t, "owner-a", "Alpha Cleaning");
  const decide = async (decision: "approved" | "changed" | "skipped", action = REPLY, note?: string) => {
    vi.advanceTimersByTime(60_000);
    const approvalId = await t.run((ctx) => requestApproval(ctx, { companyId, action, summary: "Text Karen at +14195550123", reason: "She wrote.", decideBy: Date.now() + 3_600_000 }));
    vi.advanceTimersByTime(60_000);
    await as.mutation(api.approvals.decide, { companyId, approvalId, decision, ...(note ? { note } : {}) });
  };
  const trusted = () => as.query(api.approvals.trusted, { companyId, asOf: Date.now() });
  const level = async () => (await as.query(api.permissions.list, { companyId })).actions.find((row) => row.key === REPLY)!.level;
  return { t, as, companyId, decide, trusted, level };
}

describe("offering to stop asking", () => {
  it("offers after eight in a row approved as written, and changes nothing by itself", async () => {
    const s = await setup();
    for (let i = 0; i < 7; i += 1) await s.decide("approved");
    expect(await s.trusted()).toEqual([]);
    await s.decide("approved");
    expect(await s.trusted()).toMatchObject([{ action: REPLY, agent: "sales", approvedInARow: 8 }]);
    expect(await s.level()).toBe("propose");
    await s.as.mutation(api.permissions.set, { companyId: s.companyId, action: REPLY, level: "execute_and_report" });
    expect(await s.trusted()).toEqual([]);
  });

  it("starts again after one no, and after the Owner chooses to be asked", async () => {
    const s = await setup();
    for (let i = 0; i < 8; i += 1) await s.decide("approved");
    await s.decide("skipped");
    expect(await s.trusted()).toEqual([]);
    for (let i = 0; i < 8; i += 1) await s.decide("approved");
    expect(await s.trusted()).toHaveLength(1);
    await s.as.mutation(api.permissions.set, { companyId: s.companyId, action: REPLY, level: "execute_and_report" });
    await s.as.mutation(api.permissions.set, { companyId: s.companyId, action: REPLY, level: "propose" });
    expect(await s.trusted()).toEqual([]);
  });

  it("never offers what moves money or always needs a person", async () => {
    const s = await setup();
    for (const action of ["retention.recover_payment", "recruiter.send_offer"]) for (let i = 0; i < 9; i += 1) await s.decide("approved", action);
    expect(await s.trusted()).toEqual([]);
  });

  it("only the Owner can act on it", async () => {
    const s = await setup();
    for (let i = 0; i < 8; i += 1) await s.decide("approved");
    const manager = await addMember(s.t, s.as, s.companyId, "manny", "manager");
    expect(await manager.query(api.approvals.trusted, { companyId: s.companyId, asOf: Date.now() })).toHaveLength(1);
    await expect(manager.mutation(api.permissions.set, { companyId: s.companyId, action: REPLY, level: "execute_and_report" })).rejects.toThrow();
  });
});

describe("what an agent learns", () => {
  it("is told how its own proposals were decided and why, without phone numbers or the proposal's words", async () => {
    const s = await setup();
    await s.decide("approved");
    await s.decide("skipped", REPLY, "Too long. Call her on 419-555-0123 instead.");
    await s.decide("skipped", "care.send_update", "Care's own reason");
    const lines = (await s.t.run((ctx) => decisionLessons(ctx, s.companyId, "sales", Date.now()))).join("\n");
    expect(lines).toContain("1 of the last 2 approved as proposed");
    expect(lines).toContain("Too long.");
    expect(lines).not.toMatch(/555|Karen|Care's own reason/);
    expect(await s.t.run((ctx) => decisionLessons(ctx, s.companyId, "dispatch", Date.now()))).toEqual([]);
  });
});
