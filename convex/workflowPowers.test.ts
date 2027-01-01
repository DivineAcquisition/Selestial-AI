/** Who may do what with workflows: today's roles until the Owner chooses, then exactly the Owner's list, everywhere. */
import { describe, expect, it } from "vitest";

import { api } from "./_generated/api";
import { addMember, company, person, refusal, start } from "../tests/harness";

import { mayWorkflow, powersOf, ROLE_POWERS, WORKFLOW_POWERS } from "./lib/workflows/powers";
import { areaBlock, toolsFor } from "./lib/chat/tools";

const plan = { plan: undefined } as never;

describe("workflow powers", () => {
  it("starts everyone at what their role already could do", () => {
    expect(powersOf({}, "owner")).toEqual(WORKFLOW_POWERS);
    expect(powersOf({}, "manager")).toEqual(["view", "draft", "test", "control"]);
    expect(powersOf({}, "office")).toEqual([]);
    expect(ROLE_POWERS.manager).not.toContain("publish");
  });

  it("uses the Owner's list instead of the role, in both directions, and never limits the Owner", () => {
    expect(powersOf({ workflowPowers: ["publish"] }, "office")).toEqual(["view", "publish"]);
    expect(mayWorkflow({ workflowPowers: [] }, "manager", "view")).toBe(false);
    expect(mayWorkflow({ workflowPowers: [] }, "owner", "delete")).toBe(true);
  });

  it("offers a chat tool only to someone with its permission", () => {
    const names = (role: "manager" | "office", member?: { workflowPowers?: ("view" | "draft" | "publish")[] }) => toolsFor(role, plan, undefined, member).filter((tool) => tool.power).map((tool) => tool.power);
    expect(names("office")).toEqual([]);
    expect(names("office", {})).toEqual([]);
    expect(names("manager", {})).not.toContain("publish");
    expect(areaBlock({ workflowPowers: ["publish"] }, "manager", { kind: "write", power: "publish" })).toBeNull();
    expect(areaBlock({}, "manager", { kind: "write", power: "publish" })).toMatch(/can't publish workflows/);
  });

  it("lets only the Owner change them, applies them at once, and asks for a recent sign-in only to widen", async () => {
    const t = start();
    const { as, companyId } = await company(t, "powers-owner", "Powers Cleaning");
    const office = await addMember(t, as, companyId, "powers-office", "office");
    const row = (await as.query(api.members.list, { companyId })).find((one) => one.role === "office")!;
    expect(row).toMatchObject({ workflowPowers: [], workflowPowersSet: false });
    await expect(office.query(api.workflowsActivity.overview, { companyId })).rejects.toThrow();
    const stale = t.withIdentity(person("powers-owner", { fva: [600, -1] }));
    expect(await refusal(stale.mutation(api.members.setWorkflowPowers, { companyId, memberId: row.id, powers: ["draft"] }))).toMatch(/confirm it's you/);
    await as.mutation(api.members.setWorkflowPowers, { companyId, memberId: row.id, powers: ["draft"] });
    expect((await office.query(api.workflowsActivity.overview, { companyId })).workflows).toBeDefined();
    expect(await refusal(office.mutation(api.members.setWorkflowPowers, { companyId, memberId: row.id, powers: ["publish"] }))).toMatch(/not allowed|Owner/i);
    await stale.mutation(api.members.setWorkflowPowers, { companyId, memberId: row.id, powers: null });
    await expect(office.query(api.workflowsActivity.overview, { companyId })).rejects.toThrow();
  });
});
